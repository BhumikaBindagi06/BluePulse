"""Adapters and an HTTP client for the shared BluePulse ingestion API."""

from __future__ import annotations

import hashlib
import json
import math
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit

from water_distribution_module.faults import (
    FaultScenario,
    FaultScenarioBatch,
    FaultScenarioRun,
)
from water_distribution_module.sensors import SensorRunResult, load_simulation_result
from water_distribution_module.simulation import (
    HydraulicRecord,
    SimulationResult,
)

DOMAIN = "water_distribution"
SOURCE_MODULE = "water_distribution_module"
DataClassification = Literal["synthetic_example", "field_calibrated"]
QualityStatus = Literal["valid", "estimated", "missing", "suspect"]
_SENSOR_QUALITY_MAP: dict[str, QualityStatus] = {
    "valid": "valid",
    "noisy": "suspect",
    "missing": "missing",
    "failed": "suspect",
}
_SENSOR_ASSET_TYPES = {
    "pressure": "junction",
    "flow": "pipe",
    "tank_level": "tank",
    "pump_status": "pump",
    "valve_status": "valve",
}


class IntegrationAdapterError(ValueError):
    """Raised when source results cannot be represented safely for ingestion."""


@dataclass(frozen=True)
class HttpResponse:
    status_code: int
    payload: dict[str, Any] | None = None
    text: str = ""


HttpTransport = Callable[[str, dict[str, Any], float], HttpResponse]


@dataclass(frozen=True)
class SubmissionOutcome:
    record_type: Literal["scenario", "reading", "event"]
    record_id: str
    endpoint: str
    status: Literal["success", "duplicate", "failed"]
    attempts: int
    error: str | None = None
    response: dict[str, Any] | None = None


@dataclass(frozen=True)
class IntegrationReport:
    submissions: tuple[SubmissionOutcome, ...]

    @property
    def successful_count(self) -> int:
        return sum(item.status == "success" for item in self.submissions)

    @property
    def duplicate_count(self) -> int:
        return sum(item.status == "duplicate" for item in self.submissions)

    @property
    def failed_count(self) -> int:
        return sum(item.status == "failed" for item in self.submissions)

    def to_dict(self) -> dict[str, object]:
        return {
            "successful": self.successful_count,
            "duplicates": self.duplicate_count,
            "failed": self.failed_count,
            "submissions": [
                {
                    "record_type": item.record_type,
                    "record_id": item.record_id,
                    "endpoint": item.endpoint,
                    "status": item.status,
                    "attempts": item.attempts,
                    "error": item.error,
                    "response": item.response,
                }
                for item in self.submissions
            ],
        }

    @classmethod
    def combine(cls, reports: list[IntegrationReport]) -> IntegrationReport:
        return cls(tuple(item for report in reports for item in report.submissions))


@dataclass(frozen=True)
class _PreparedSubmission:
    record_type: Literal["scenario", "reading", "event"]
    record_id: str
    endpoint: str
    payload: dict[str, Any]
    identity: str


def build_scenario_payload(
    simulation: SimulationResult,
    *,
    data_classification: DataClassification,
    calibration_reference: str | None = None,
    title: str | None = None,
    description: str = "",
    is_baseline: bool | None = None,
    sensors: SensorRunResult | None = None,
    fault_run: FaultScenarioRun | None = None,
) -> dict[str, Any]:
    """Map a simulation to the backend's scenario-upsert request."""
    _validate_classification(data_classification, calibration_reference)
    _validate_sensor_simulation(simulation, sensors)
    metadata = simulation.metadata
    backend_name = _backend_scenario_name(metadata.network_id, metadata.scenario_id)
    scenario_metadata: dict[str, Any] = {
        "network_id": metadata.network_id,
        "scenario_id": metadata.scenario_id,
        "simulation": metadata.to_dict(),
        "data_classification": data_classification,
        "synthetic_data": data_classification == "synthetic_example",
        "calibration_reference": calibration_reference,
    }
    if sensors is not None:
        scenario_metadata["virtual_sensor_metadata"] = sensors.metadata_dict()
        scenario_metadata["virtual_sensor_quality_summary"] = (
            sensors.quality_summary_dict()
        )
    if fault_run is not None:
        if fault_run.simulation.metadata.simulation_id != metadata.simulation_id:
            raise IntegrationAdapterError(
                "fault run and simulation results have different simulation IDs"
            )
        scenario_metadata["fault_scenario"] = fault_run.scenario.model_dump(mode="json")
        scenario_metadata["scenario_metadata"] = fault_run.metadata_dict()
        scenario_metadata["impact_summary"] = fault_run.impact_summary
    if is_baseline is None:
        is_baseline = metadata.scenario_id == "baseline"
    payload = {
        "domain": DOMAIN,
        "name": backend_name,
        "title": metadata.scenario_id if title is None else title,
        "description": description,
        "is_baseline": is_baseline,
        "source_module": SOURCE_MODULE,
        "model_version": metadata.model_version,
        "metadata_json": scenario_metadata,
    }
    _validate_lengths(
        payload,
        {
            "name": 100,
            "title": 200,
            "source_module": 64,
            "model_version": 64,
        },
        required=("name", "title", "source_module"),
    )
    if not payload["title"] or len(payload["title"]) > 200:
        raise IntegrationAdapterError("scenario title must be between 1 and 200 characters")
    _validate_payload_json(payload)
    return payload


def build_hydraulic_reading_payloads(
    simulation: SimulationResult,
    *,
    data_classification: DataClassification,
    calibration_reference: str | None = None,
) -> list[dict[str, Any]]:
    """Map Phase 2 records to asset readings without dropping units or provenance."""
    _validate_classification(data_classification, calibration_reference)
    metadata = simulation.metadata
    scenario_name = _backend_scenario_name(metadata.network_id, metadata.scenario_id)
    provenance = _simulation_provenance(
        simulation, data_classification, calibration_reference
    )
    warning_keys = {
        (warning.timestamp, warning.asset_id)
        for warning in simulation.warnings
        if warning.scope == "timestep" and warning.asset_id != "simulation"
    }
    resolution = f"report-{metadata.reporting_timestep_seconds}s"
    payloads: list[dict[str, Any]] = []
    for record in simulation.records:
        _validate_record(record)
        metrics = {
            name: {"value": metric.value, "unit": metric.unit}
            for name, metric in record.metrics.items()
        }
        metrics["simulation_provenance"] = provenance
        source_id = f"{metadata.simulation_id}:hydraulic"
        payload = {
            "domain": DOMAIN,
            "scenario_name": scenario_name,
            "asset_id": record.asset_id,
            "asset_type": record.asset_type,
            "recorded_at": _timestamp(record.timestamp),
            "source_module": SOURCE_MODULE,
            "resolution": resolution,
            "source_id": source_id,
            "unit": _common_unit(record),
            "quality_status": (
                "suspect"
                if (record.timestamp, record.asset_id) in warning_keys
                else "valid"
            ),
            "model_version": metadata.model_version,
            "metrics": metrics,
        }
        payload["idempotency_key"] = _idempotency_key(
            DOMAIN,
            scenario_name,
            record.asset_id,
            payload["recorded_at"],
            resolution,
            SOURCE_MODULE,
            source_id,
        )
        _validate_reading_payload(payload)
        _validate_payload_json(payload)
        payloads.append(payload)
    return payloads


def build_sensor_reading_payloads(
    simulation: SimulationResult,
    sensors: SensorRunResult,
    *,
    data_classification: DataClassification,
    calibration_reference: str | None = None,
) -> list[dict[str, Any]]:
    """Map Phase 3 observations, retaining ground truth separately from readings."""
    _validate_classification(data_classification, calibration_reference)
    _validate_sensor_simulation(simulation, sensors)
    metadata = simulation.metadata
    scenario_name = _backend_scenario_name(metadata.network_id, metadata.scenario_id)
    provenance = _simulation_provenance(
        simulation, data_classification, calibration_reference
    )
    definitions = {
        sensor.sensor_id: sensor
        for sensor in sensors.sensor_config.sensors
    }
    payloads: list[dict[str, Any]] = []
    for observation in sensors.observations:
        if observation.sensor_id not in definitions:
            raise IntegrationAdapterError(
                f"observation references unknown sensor '{observation.sensor_id}'"
            )
        if observation.quality_status not in _SENSOR_QUALITY_MAP:
            raise IntegrationAdapterError(
                f"unsupported sensor quality status '{observation.quality_status}'"
            )
        sensor = definitions[observation.sensor_id]
        if (
            sensor.asset_id != observation.asset_id
            or sensor.sensor_type != observation.sensor_type
            or sensor.unit != observation.unit
        ):
            raise IntegrationAdapterError(
                f"sensor observation '{observation.sensor_id}' does not match its configuration"
            )
        if (
            observation.scenario_id != metadata.scenario_id
            or observation.model_version != metadata.model_version
        ):
            raise IntegrationAdapterError(
                f"sensor observation '{observation.sensor_id}' has mismatched provenance"
            )
        if (
            observation.random_seed != sensors.sensor_config.random_seed
            or observation.sensor_seed != sensors.sensor_seeds.get(observation.sensor_id)
        ):
            raise IntegrationAdapterError(
                f"sensor observation '{observation.sensor_id}' has mismatched seed metadata"
            )
        actual_record = next(
            (
                record
                for record in simulation.records
                if record.timestamp == observation.timestamp
                and record.asset_id == observation.asset_id
            ),
            None,
        )
        metric_name = {
            "pressure": "pressure",
            "flow": "flow_rate",
            "tank_level": "water_level",
            "pump_status": "status",
            "valve_status": "status",
        }[observation.sensor_type]
        if actual_record is None or metric_name not in actual_record.metrics:
            raise IntegrationAdapterError(
                f"sensor observation '{observation.sensor_id}' has no matching hydraulic result"
            )
        actual_metric = actual_record.metrics[metric_name]
        if (
            observation.ground_truth_value != actual_metric.value
            or observation.unit != actual_metric.unit
        ):
            raise IntegrationAdapterError(
                f"sensor observation '{observation.sensor_id}' does not preserve hydraulic ground truth"
            )
        if not (
            metadata.simulation_start
            <= observation.timestamp
            <= metadata.simulation_end
        ):
            raise IntegrationAdapterError(
                f"sensor observation '{observation.sensor_id}' is outside the simulation window"
            )
        elapsed = int(
            (observation.timestamp - metadata.simulation_start).total_seconds()
        )
        if (
            elapsed != observation.elapsed_seconds
            or elapsed % sensor.sampling_interval_seconds != 0
        ):
            raise IntegrationAdapterError(
                f"sensor observation '{observation.sensor_id}' violates its sampling interval"
            )
        timestamp = _timestamp(observation.timestamp)
        resolution = f"sample-{sensor.sampling_interval_seconds}s"
        source_id = f"{metadata.simulation_id}:sensor:{observation.sensor_id}"
        metrics = {
            "sensor_id": observation.sensor_id,
            "sensor_type": observation.sensor_type,
            "ground_truth_value": observation.ground_truth_value,
            "observed_value": observation.observed_value,
            "measurement_unit": observation.unit,
            "noise_contribution": observation.noise_contribution,
            "drift_contribution": observation.drift_contribution,
            "sensor_status": observation.sensor_status,
            "sensor_quality_status": observation.quality_status,
            "random_seed": observation.random_seed,
            "sensor_seed": observation.sensor_seed,
            "sampling_interval_seconds": sensor.sampling_interval_seconds,
            "simulation_provenance": provenance,
        }
        payload: dict[str, Any] = {
            "domain": DOMAIN,
            "scenario_name": scenario_name,
            "asset_id": observation.asset_id,
            "asset_type": _SENSOR_ASSET_TYPES[observation.sensor_type],
            "recorded_at": timestamp,
            "source_module": SOURCE_MODULE,
            "resolution": resolution,
            "source_id": source_id,
            "unit": observation.unit,
            "quality_status": _SENSOR_QUALITY_MAP[observation.quality_status],
            "model_version": observation.model_version,
            "metrics": metrics,
        }
        payload["idempotency_key"] = _idempotency_key(
            DOMAIN,
            scenario_name,
            observation.asset_id,
            timestamp,
            resolution,
            SOURCE_MODULE,
            source_id,
        )
        _validate_reading_payload(payload)
        _validate_payload_json(payload)
        payloads.append(payload)
    return payloads


def build_fault_event_payload(
    scenario: FaultScenario,
    simulation: SimulationResult,
    impact_summary: dict[str, object],
    *,
    data_classification: DataClassification,
    calibration_reference: str | None = None,
) -> dict[str, Any]:
    """Map an executed fault scenario to a clearly labelled simulation event."""
    _validate_classification(data_classification, calibration_reference)
    metadata = simulation.metadata
    if scenario.baseline_network_id != metadata.network_id:
        raise IntegrationAdapterError(
            "fault scenario baseline network ID does not match simulation network ID"
        )
    if scenario.scenario_id != metadata.scenario_id:
        raise IntegrationAdapterError(
            "fault scenario ID does not match simulation scenario ID"
        )
    if scenario.end_time_seconds > metadata.duration_seconds:
        raise IntegrationAdapterError(
            "fault scenario end time exceeds the simulation duration"
        )
    start = metadata.simulation_start + timedelta(seconds=scenario.start_time_seconds)
    end = metadata.simulation_start + timedelta(seconds=scenario.end_time_seconds)
    scenario_name = _backend_scenario_name(metadata.network_id, metadata.scenario_id)
    source_id = f"{metadata.simulation_id}:fault:{scenario.scenario_id}"
    payload = {
        "domain": DOMAIN,
        "scenario_name": scenario_name,
        "event_type": scenario.fault_type,
        "asset_id": scenario.target_asset_id,
        "severity": "informational",
        "summary": (
            f"Simulated {scenario.fault_type} scenario '{scenario.name}' "
            f"on asset '{scenario.target_asset_id}'"
        ),
        "detected_at": _timestamp(start),
        "source_module": SOURCE_MODULE,
        "status": "resolved",
        "source_id": source_id,
        "model_version": metadata.model_version,
        "disclaimer": (
            "Simulated fault scenario; this is not an observed operational incident."
        ),
        "details": {
            "event_scope": "simulation",
            "scenario_id": scenario.scenario_id,
            "fault_scenario": scenario.model_dump(mode="json"),
            "scenario_window": {
                "start": _timestamp(start),
                "end": _timestamp(end),
            },
            "data_classification": data_classification,
            "synthetic_data": data_classification == "synthetic_example",
            "calibration_reference": calibration_reference,
            "simulation_provenance": _simulation_provenance(
                simulation, data_classification, calibration_reference
            ),
            "impact_summary": impact_summary,
        },
    }
    payload["idempotency_key"] = _idempotency_key(
        DOMAIN,
        scenario_name,
        scenario.target_asset_id,
        payload["detected_at"],
        scenario.fault_type,
        SOURCE_MODULE,
        source_id,
    )
    _validate_lengths(
        payload,
        {
            "event_type": 32,
            "asset_id": 64,
            "scenario_name": 100,
            "severity": 32,
            "source_module": 64,
            "source_id": 128,
            "model_version": 64,
            "idempotency_key": 128,
        },
        required=("event_type", "asset_id", "severity", "summary", "source_module"),
    )
    _validate_payload_json(payload)
    return payload


class IntegrationService:
    """Configurable, retry-safe client for the shared ingestion endpoints."""

    def __init__(
        self,
        backend_url: str,
        *,
        data_classification: DataClassification,
        calibration_reference: str | None = None,
        timeout_seconds: float = 10.0,
        max_retries: int = 2,
        retry_backoff_seconds: float = 0.25,
        api_prefix: str = "/api/v1",
        transport: HttpTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        _validate_classification(data_classification, calibration_reference)
        parsed_url = urlsplit(backend_url)
        if (
            parsed_url.scheme not in {"http", "https"}
            or not parsed_url.netloc
            or parsed_url.query
            or parsed_url.fragment
        ):
            raise ValueError("backend_url must be an absolute HTTP(S) URL without query/fragment")
        if not api_prefix.startswith("/") or api_prefix == "/" or "?" in api_prefix:
            raise ValueError("api_prefix must be an absolute API path")
        if (
            not math.isfinite(timeout_seconds)
            or timeout_seconds <= 0
            or isinstance(max_retries, bool)
            or not isinstance(max_retries, int)
            or max_retries < 0
            or not math.isfinite(retry_backoff_seconds)
            or retry_backoff_seconds < 0
        ):
            raise ValueError("timeout, retry count, and backoff must be non-negative and valid")
        self.api_base = backend_url.rstrip("/")
        if not parsed_url.path.rstrip("/").endswith(api_prefix.rstrip("/")):
            self.api_base += api_prefix.rstrip("/")
        self.data_classification = data_classification
        self.calibration_reference = calibration_reference
        self.timeout_seconds = timeout_seconds
        self.max_retries = max_retries
        self.retry_backoff_seconds = retry_backoff_seconds
        self._transport = transport or _urllib_post_json
        self._sleep = sleep
        self._successful_payloads: dict[tuple[str, str], str] = {}

    def ingest_simulation(
        self,
        simulation: SimulationResult | str | Path,
        *,
        sensors: SensorRunResult | None = None,
        title: str | None = None,
        description: str = "",
        is_baseline: bool | None = None,
    ) -> IntegrationReport:
        """Submit one hydraulic run, optionally including virtual sensor observations."""
        if isinstance(simulation, (str, Path)):
            simulation = load_simulation_result(simulation)
        scenario = build_scenario_payload(
            simulation,
            data_classification=self.data_classification,
            calibration_reference=self.calibration_reference,
            title=title,
            description=description,
            is_baseline=is_baseline,
            sensors=sensors,
        )
        prepared = [
            _PreparedSubmission(
                "scenario",
                scenario["name"],
                "/ingestion/scenarios",
                scenario,
                f"{DOMAIN}:{scenario['name']}",
            )
        ]
        prepared.extend(
            _PreparedSubmission(
                "reading",
                f"{payload['asset_id']}@{payload['recorded_at']}",
                "/ingestion/readings",
                payload,
                payload["idempotency_key"],
            )
            for payload in build_hydraulic_reading_payloads(
                simulation,
                data_classification=self.data_classification,
                calibration_reference=self.calibration_reference,
            )
        )
        if sensors is not None:
            prepared.extend(
                _PreparedSubmission(
                    "reading",
                    f"sensor:{payload['metrics']['sensor_id']}@{payload['recorded_at']}",
                    "/ingestion/readings",
                    payload,
                    payload["idempotency_key"],
                )
                for payload in build_sensor_reading_payloads(
                    simulation,
                    sensors,
                    data_classification=self.data_classification,
                    calibration_reference=self.calibration_reference,
                )
            )
        return self._submit_prepared(prepared)

    def ingest_fault_scenario(self, run: FaultScenarioRun) -> IntegrationReport:
        """Submit a fault run's scenario, real hydraulic/sensor outputs, and event."""
        scenario = build_scenario_payload(
            run.simulation,
            data_classification=self.data_classification,
            calibration_reference=self.calibration_reference,
            title=run.scenario.name,
            description=run.scenario.description,
            is_baseline=False,
            sensors=run.sensors,
            fault_run=run,
        )
        event = build_fault_event_payload(
            run.scenario,
            run.simulation,
            run.impact_summary,
            data_classification=self.data_classification,
            calibration_reference=self.calibration_reference,
        )
        prepared = [
            _PreparedSubmission(
                "scenario",
                scenario["name"],
                "/ingestion/scenarios",
                scenario,
                f"{DOMAIN}:{scenario['name']}",
            )
        ]
        prepared.extend(
            _PreparedSubmission(
                "reading",
                f"{payload['asset_id']}@{payload['recorded_at']}",
                "/ingestion/readings",
                payload,
                payload["idempotency_key"],
            )
            for payload in build_hydraulic_reading_payloads(
                run.simulation,
                data_classification=self.data_classification,
                calibration_reference=self.calibration_reference,
            )
        )
        prepared.extend(
            _PreparedSubmission(
                "reading",
                f"sensor:{payload['metrics']['sensor_id']}@{payload['recorded_at']}",
                "/ingestion/readings",
                payload,
                payload["idempotency_key"],
            )
            for payload in build_sensor_reading_payloads(
                run.simulation,
                run.sensors,
                data_classification=self.data_classification,
                calibration_reference=self.calibration_reference,
            )
        )
        prepared.append(
            _PreparedSubmission(
                "event",
                run.scenario.scenario_id,
                "/ingestion/events",
                event,
                event["idempotency_key"],
            )
        )
        return self._submit_prepared(prepared)

    def ingest_fault_batch(
        self,
        batch: FaultScenarioBatch,
        *,
        baseline_sensors: SensorRunResult | None = None,
    ) -> IntegrationReport:
        """Submit the baseline and each configured fault run; combine their reports."""
        reports = [
            self.ingest_simulation(
                batch.baseline,
                sensors=baseline_sensors,
                title="Baseline hydraulic simulation",
                description="Baseline run for the configured fault scenario batch.",
                is_baseline=True,
            )
        ]
        reports.extend(self.ingest_fault_scenario(run) for run in batch.scenarios)
        return IntegrationReport.combine(reports)

    def _submit_prepared(
        self, prepared: list[_PreparedSubmission]
    ) -> IntegrationReport:
        if not prepared:
            return IntegrationReport(())
        outcomes = [self._submit(prepared[0])]
        if prepared[0].record_type == "scenario" and outcomes[0].status == "failed":
            outcomes.extend(
                SubmissionOutcome(
                    item.record_type,
                    item.record_id,
                    item.endpoint,
                    "failed",
                    0,
                    "Not submitted because the scenario registration failed.",
                )
                for item in prepared[1:]
            )
            return IntegrationReport(tuple(outcomes))
        outcomes.extend(self._submit(item) for item in prepared[1:])
        return IntegrationReport(tuple(outcomes))

    def _submit(self, item: _PreparedSubmission) -> SubmissionOutcome:
        endpoint_url = f"{self.api_base}{item.endpoint}"
        payload_hash = _payload_hash(item.payload)
        cache_key = (item.endpoint, item.identity)
        previous_hash = self._successful_payloads.get(cache_key)
        if previous_hash == payload_hash:
            return SubmissionOutcome(
                item.record_type,
                item.record_id,
                item.endpoint,
                "duplicate",
                0,
            )
        if previous_hash is not None and item.record_type != "scenario":
            return SubmissionOutcome(
                item.record_type,
                item.record_id,
                item.endpoint,
                "failed",
                0,
                "Conflicting payload for an already submitted idempotency key.",
            )

        for attempt in range(self.max_retries + 1):
            try:
                response = self._transport(
                    endpoint_url, item.payload, self.timeout_seconds
                )
            except (TimeoutError, OSError, urllib.error.URLError) as error:
                if attempt < self.max_retries:
                    self._sleep(self.retry_backoff_seconds * (2**attempt))
                    continue
                return SubmissionOutcome(
                    item.record_type,
                    item.record_id,
                    item.endpoint,
                    "failed",
                    attempt + 1,
                    f"Transport error: {error}",
                )

            if response.status_code in {408, 429} or 500 <= response.status_code <= 599:
                if attempt < self.max_retries:
                    self._sleep(self.retry_backoff_seconds * (2**attempt))
                    continue
            if not 200 <= response.status_code < 300:
                detail = _response_detail(response)
                return SubmissionOutcome(
                    item.record_type,
                    item.record_id,
                    item.endpoint,
                    "failed",
                    attempt + 1,
                    f"HTTP {response.status_code}: {detail}",
                    response.payload,
                )
            if not isinstance(response.payload, dict):
                return SubmissionOutcome(
                    item.record_type,
                    item.record_id,
                    item.endpoint,
                    "failed",
                    attempt + 1,
                    "Successful response did not contain a JSON object.",
                    response.payload,
                )
            if item.record_type == "scenario" and (
                response.payload.get("domain") != DOMAIN
                or response.payload.get("name") != item.payload["name"]
            ):
                return SubmissionOutcome(
                    item.record_type,
                    item.record_id,
                    item.endpoint,
                    "failed",
                    attempt + 1,
                    "Scenario response identity does not match the submitted record.",
                    response.payload,
                )
            expected_key = item.payload.get("idempotency_key")
            if (
                expected_key is not None
                and response.payload.get("idempotency_key") != expected_key
            ):
                return SubmissionOutcome(
                    item.record_type,
                    item.record_id,
                    item.endpoint,
                    "failed",
                    attempt + 1,
                    "Response idempotency key does not match the submitted record.",
                    response.payload,
                )
            self._successful_payloads[cache_key] = payload_hash
            return SubmissionOutcome(
                item.record_type,
                item.record_id,
                item.endpoint,
                "success",
                attempt + 1,
                response=response.payload,
            )
        raise AssertionError("retry loop exited unexpectedly")


def _validate_classification(
    data_classification: str,
    calibration_reference: str | None,
) -> None:
    if data_classification not in {"synthetic_example", "field_calibrated"}:
        raise ValueError("data_classification must be explicit and supported")
    if data_classification == "field_calibrated" and not calibration_reference:
        raise ValueError("field-calibrated data requires a calibration reference")
    if data_classification == "synthetic_example" and calibration_reference:
        raise ValueError("synthetic examples cannot have a calibration reference")


def _validate_sensor_simulation(
    simulation: SimulationResult,
    sensors: SensorRunResult | None,
) -> None:
    if sensors is None:
        return
    simulation_metadata = simulation.metadata
    sensor_metadata = sensors.simulation_metadata
    if (
        sensor_metadata.simulation_id != simulation_metadata.simulation_id
        or sensor_metadata.network_id != simulation_metadata.network_id
        or sensor_metadata.scenario_id != simulation_metadata.scenario_id
        or sensor_metadata.model_version != simulation_metadata.model_version
    ):
        raise IntegrationAdapterError(
            "sensor observations do not belong to the supplied simulation"
        )


def _validate_record(record: HydraulicRecord) -> None:
    if not record.asset_id or len(record.asset_id) > 64:
        raise IntegrationAdapterError("hydraulic record has an invalid asset ID")
    if not record.metrics:
        raise IntegrationAdapterError(
            f"hydraulic record '{record.asset_id}' has no metrics"
        )
    for name, metric in record.metrics.items():
        if not name or not metric.unit:
            raise IntegrationAdapterError(
                f"hydraulic record '{record.asset_id}' has an invalid metric"
            )
        if isinstance(metric.value, bool) or not isinstance(
            metric.value, (int, float, str)
        ):
            raise IntegrationAdapterError(
                f"hydraulic metric '{name}' on '{record.asset_id}' is not serializable"
            )
        if isinstance(metric.value, float) and not math.isfinite(metric.value):
            raise IntegrationAdapterError(
                f"hydraulic metric '{name}' on '{record.asset_id}' is non-finite"
            )


def _validate_reading_payload(payload: dict[str, Any]) -> None:
    if not payload.get("metrics"):
        raise IntegrationAdapterError("reading payload requires a non-empty metrics object")
    if payload.get("quality_status") not in {"valid", "estimated", "missing", "suspect"}:
        raise IntegrationAdapterError("reading payload has an unsupported quality status")
    _validate_lengths(
        payload,
        {
            "asset_id": 64,
            "source_module": 64,
            "scenario_name": 100,
            "asset_type": 32,
            "resolution": 32,
            "source_id": 128,
            "unit": 32,
            "model_version": 64,
            "idempotency_key": 128,
        },
        required=(
            "domain",
            "asset_id",
            "recorded_at",
            "source_module",
            "resolution",
        ),
    )


def _validate_lengths(
    payload: dict[str, Any],
    limits: dict[str, int],
    *,
    required: tuple[str, ...],
) -> None:
    for field in required:
        value = payload.get(field)
        if not isinstance(value, str) or not value:
            raise IntegrationAdapterError(
                f"backend payload requires a non-empty '{field}' field"
            )
    for field, maximum in limits.items():
        value = payload.get(field)
        if value is not None and (
            not isinstance(value, str) or len(value) > maximum
        ):
            raise IntegrationAdapterError(
                f"backend field '{field}' must be a string of at most {maximum} characters"
            )


def _common_unit(record: HydraulicRecord) -> str | None:
    units = {metric.unit for metric in record.metrics.values()}
    return next(iter(units)) if len(units) == 1 else None


def _simulation_provenance(
    simulation: SimulationResult,
    data_classification: DataClassification,
    calibration_reference: str | None,
) -> dict[str, Any]:
    metadata = simulation.metadata
    return {
        **metadata.to_dict(),
        "data_classification": data_classification,
        "synthetic_data": data_classification == "synthetic_example",
        "calibration_reference": calibration_reference,
    }


def _backend_scenario_name(network_id: str, scenario_id: str) -> str:
    raw_name = f"{network_id}:{scenario_id}"
    if len(raw_name) <= 100:
        return raw_name
    suffix = hashlib.sha256(raw_name.encode("utf-8")).hexdigest()[:16]
    return f"{raw_name[:83]}:{suffix}"


def _timestamp(value: datetime) -> str:
    if value.tzinfo is None or value.utcoffset() is None:
        raise IntegrationAdapterError("timestamps must include a timezone")
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _idempotency_key(*identity_parts: object) -> str:
    identity = _canonical_json(identity_parts)
    digest = hashlib.sha256(identity.encode("utf-8")).hexdigest()
    return f"bp-water:{digest}"


def _payload_hash(payload: dict[str, Any]) -> str:
    return hashlib.sha256(_canonical_json(payload).encode("utf-8")).hexdigest()


def _canonical_json(value: object) -> str:
    try:
        return json.dumps(
            value,
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        )
    except (TypeError, ValueError) as error:
        raise IntegrationAdapterError(f"payload is not valid JSON: {error}") from error


def _validate_payload_json(payload: dict[str, Any]) -> None:
    _canonical_json(payload)


def _response_detail(response: HttpResponse) -> str:
    if response.payload is not None:
        detail = response.payload.get("detail")
        if detail is not None:
            return str(detail)
        return json.dumps(response.payload, sort_keys=True)
    return response.text or "no response detail"


def _urllib_post_json(
    url: str,
    payload: dict[str, Any],
    timeout_seconds: float,
) -> HttpResponse:
    request = urllib.request.Request(
        url,
        data=json.dumps(payload, allow_nan=False).encode("utf-8"),
        headers={"Accept": "application/json", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout_seconds) as response:
            body = response.read().decode("utf-8")
            return HttpResponse(
                response.status,
                _parse_json_object(body),
                body,
            )
    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")
        return HttpResponse(error.code, _parse_json_object(body), body)


def _parse_json_object(body: str) -> dict[str, Any] | None:
    if not body:
        return None
    try:
        payload = json.loads(body)
    except json.JSONDecodeError:
        return None
    return payload if isinstance(payload, dict) else None
