"""Tests for adapters to the shared BluePulse ingestion API."""

from __future__ import annotations

import json
import tempfile
import unittest
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from water_distribution_module.faults import (
    DemandSurgeScenario,
    PipeBurstScenario,
    PipeLeakScenario,
    PumpFailureScenario,
    ScenarioProvenance,
    ValveMalfunctionScenario,
)
from water_distribution_module.integration import (
    DOMAIN,
    HttpResponse,
    IntegrationAdapterError,
    IntegrationService,
    build_fault_event_payload,
    build_hydraulic_reading_payloads,
    build_sensor_reading_payloads,
    build_scenario_payload,
)
from water_distribution_module.network import build_network, write_inp
from water_distribution_module.sensors import (
    SensorRunResult,
    load_sensor_config,
    run_virtual_sensors,
)
from water_distribution_module.simulation import (
    SimulationConfig,
    run_hydraulic_simulation,
)


class QueueTransport:
    def __init__(self, statuses: list[int] | None = None) -> None:
        self.statuses = list(statuses or [])
        self.requests: list[tuple[str, dict[str, Any], float]] = []

    def __call__(
        self,
        url: str,
        payload: dict[str, Any],
        timeout_seconds: float,
    ) -> HttpResponse:
        self.requests.append((url, payload, timeout_seconds))
        status = self.statuses.pop(0) if self.statuses else 200
        if status >= 400:
            return HttpResponse(status, {"detail": "test response"})
        if url.endswith("/ingestion/scenarios"):
            response = {"id": 1, "domain": payload["domain"], "name": payload["name"]}
        else:
            response = {"id": 1, "idempotency_key": payload["idempotency_key"]}
        return HttpResponse(status, response)


class IntegrationAdapterTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_directory = tempfile.TemporaryDirectory(
            prefix="bluepulse-integration-tests-"
        )
        self.addCleanup(self.temp_directory.cleanup)
        inp_path = Path(self.temp_directory.name) / "network.inp"
        write_inp(build_network(), inp_path)
        self.start_time = datetime(2026, 12, 5, 6, 30, tzinfo=timezone.utc)
        self.simulation = run_hydraulic_simulation(
            inp_path,
            SimulationConfig(
                network_id="bluepulse-synthetic-district-v1",
                model_version="0.1.0",
                scenario_id="integration-test",
                start_time=self.start_time,
                duration_seconds=3600,
                hydraulic_timestep_seconds=900,
                reporting_timestep_seconds=900,
            ),
        )
        self.sensor_result = run_virtual_sensors(
            self.simulation,
            load_sensor_config(),
        )

    def test_scenario_and_hydraulic_payloads_preserve_schema_and_provenance(self) -> None:
        scenario = build_scenario_payload(
            self.simulation,
            data_classification="synthetic_example",
            sensors=self.sensor_result,
        )
        self.assertEqual(scenario["domain"], DOMAIN)
        self.assertLessEqual(len(scenario["name"]), 100)
        self.assertEqual(scenario["model_version"], "0.1.0")
        self.assertTrue(scenario["metadata_json"]["synthetic_data"])
        self.assertEqual(
            scenario["metadata_json"]["simulation"]["simulation_id"],
            self.simulation.metadata.simulation_id,
        )
        self.assertIn("virtual_sensor_metadata", scenario["metadata_json"])

        payloads = build_hydraulic_reading_payloads(
            self.simulation,
            data_classification="synthetic_example",
        )
        self.assertEqual(len(payloads), len(self.simulation.records))
        junction = next(item for item in payloads if item["asset_type"] == "junction")
        pipe = next(item for item in payloads if item["asset_type"] == "pipe")
        self.assertEqual(junction["recorded_at"], "2026-12-05T06:30:00Z")
        self.assertEqual(junction["metrics"]["pressure"]["unit"], "m")
        self.assertEqual(junction["metrics"]["demand"]["unit"], "m^3/s")
        self.assertEqual(pipe["metrics"]["flow_rate"]["unit"], "m^3/s")
        self.assertEqual(
            junction["metrics"]["simulation_provenance"]["input_model_provenance"][
                "sha256"
            ],
            self.simulation.metadata.input_model_provenance["sha256"],
        )
        self.assertEqual(len(junction["idempotency_key"]), 73)

    def test_sensor_payload_keeps_ground_truth_and_backend_quality_mapping(self) -> None:
        observation = replace(
            self.sensor_result.observations[0],
            observed_value=None,
            sensor_status="disconnected",
            quality_status="failed",
        )
        sensors = SensorRunResult(
            simulation_metadata=self.sensor_result.simulation_metadata,
            sensor_config=self.sensor_result.sensor_config,
            sensor_seeds=self.sensor_result.sensor_seeds,
            observations=[observation, *self.sensor_result.observations[1:]],
        )
        payloads = build_sensor_reading_payloads(
            self.simulation,
            sensors,
            data_classification="synthetic_example",
        )
        payload = next(
            item
            for item in payloads
            if item["metrics"]["sensor_id"] == observation.sensor_id
            and item["recorded_at"] == observation.timestamp.isoformat().replace(
                "+00:00", "Z"
            )
        )
        self.assertEqual(payload["quality_status"], "suspect")
        self.assertEqual(payload["metrics"]["sensor_quality_status"], "failed")
        self.assertEqual(
            payload["metrics"]["ground_truth_value"],
            observation.ground_truth_value,
        )
        self.assertIsNone(payload["metrics"]["observed_value"])
        self.assertEqual(payload["unit"], observation.unit)

    def test_fault_event_payloads_cover_each_supported_fault_type(self) -> None:
        provenance = ScenarioProvenance(
            origin="synthetic_example",
            description="Integration adapter test fixture.",
        )
        scenarios = [
            PipeLeakScenario(
                **_scenario_fields("leak", "pipe_leak", "PI-02", provenance),
                location_fraction=0.5,
                opening_area_m2=0.001,
                discharge_coefficient=0.75,
            ),
            PipeBurstScenario(
                **_scenario_fields("burst", "pipe_burst", "PI-02", provenance),
                location_fraction=0.5,
                opening_diameter_m=0.1,
                discharge_coefficient=0.75,
            ),
            PumpFailureScenario(
                **_scenario_fields("pump", "pump_failure", "P-01", provenance),
                mode="shutdown",
            ),
            ValveMalfunctionScenario(
                **_scenario_fields("valve", "valve_malfunction", "V-01", provenance),
                mode="unexpected_closure",
            ),
            DemandSurgeScenario(
                **_scenario_fields("surge", "demand_surge", "J-01", provenance),
                demand_multiplier=2.0,
            ),
        ]
        for scenario in scenarios:
            simulation = replace(
                self.simulation,
                metadata=replace(
                    self.simulation.metadata,
                    scenario_id=scenario.scenario_id,
                ),
            )
            payload = build_fault_event_payload(
                scenario,
                simulation,
                {"affected_asset_count": 1},
                data_classification="synthetic_example",
            )
            self.assertEqual(payload["event_type"], scenario.fault_type)
            self.assertEqual(payload["asset_id"], scenario.target_asset_id)
            self.assertEqual(payload["details"]["scenario_id"], scenario.scenario_id)
            self.assertEqual(payload["details"]["event_scope"], "simulation")
            self.assertEqual(payload["severity"], "informational")
            self.assertIn("not an observed", payload["disclaimer"])

    def test_explicit_calibration_and_source_identity_validation(self) -> None:
        with self.assertRaisesRegex(ValueError, "calibration reference"):
            IntegrationService(
                "http://localhost:8000",
                data_classification="field_calibrated",
            )
        with self.assertRaises(IntegrationAdapterError):
            build_sensor_reading_payloads(
                replace(
                    self.simulation,
                    metadata=replace(
                        self.simulation.metadata,
                        simulation_id="different-simulation",
                    ),
                ),
                self.sensor_result,
                data_classification="synthetic_example",
            )

    def test_service_retries_transient_errors_and_marks_local_duplicates(self) -> None:
        transport = QueueTransport([503])
        service = IntegrationService(
            "http://localhost:8000",
            data_classification="synthetic_example",
            timeout_seconds=4.0,
            max_retries=1,
            retry_backoff_seconds=0,
            transport=transport,
            sleep=lambda _: None,
        )
        first = service.ingest_simulation(self.simulation)
        self.assertEqual(first.failed_count, 0)
        self.assertEqual(first.submissions[0].attempts, 2)
        self.assertTrue(
            all(url.startswith("http://localhost:8000/api/v1/") for url, _, _ in transport.requests)
        )
        self.assertEqual(transport.requests[0][2], 4.0)

        request_count = len(transport.requests)
        repeated = service.ingest_simulation(self.simulation)
        self.assertEqual(repeated.duplicate_count, len(first.submissions))
        self.assertEqual(len(transport.requests), request_count)

        changed_record = self.simulation.records[0]
        changed_metric_name = next(iter(changed_record.metrics))
        changed_metric = changed_record.metrics[changed_metric_name]
        changed_record = replace(
            changed_record,
            metrics={
                **changed_record.metrics,
                changed_metric_name: replace(
                    changed_metric,
                    value=float(changed_metric.value) + 1.0,
                ),
            },
        )
        changed = replace(
            self.simulation,
            records=[changed_record, *self.simulation.records[1:]],
        )
        conflict = service.ingest_simulation(changed)
        self.assertGreaterEqual(conflict.failed_count, 1)
        self.assertTrue(
            any(
                item.error
                and "Conflicting payload" in item.error
                for item in conflict.submissions
            )
        )
        self.assertEqual(len(transport.requests), request_count)

    def test_service_reports_permanent_api_errors(self) -> None:
        transport = QueueTransport([409])
        service = IntegrationService(
            "http://localhost:8000",
            data_classification="synthetic_example",
            max_retries=2,
            retry_backoff_seconds=0,
            transport=transport,
            sleep=lambda _: None,
        )
        report = service.ingest_simulation(self.simulation)
        self.assertEqual(report.submissions[0].status, "failed")
        self.assertEqual(report.submissions[0].attempts, 1)
        self.assertEqual(report.submissions[0].error, "HTTP 409: test response")
        self.assertEqual(len(transport.requests), 1)

    def test_service_reads_phase_two_json_export(self) -> None:
        simulation_path = Path(self.temp_directory.name) / "simulation.json"
        simulation_path.write_text(
            json.dumps(self.simulation.to_dict()),
            encoding="utf-8",
        )
        service = IntegrationService(
            "http://localhost:8000",
            data_classification="synthetic_example",
            transport=QueueTransport(),
        )
        report = service.ingest_simulation(simulation_path)
        self.assertEqual(report.failed_count, 0)
        self.assertEqual(report.submissions[0].record_type, "scenario")


def _scenario_fields(
    scenario_id: str,
    fault_type: str,
    asset_id: str,
    provenance: ScenarioProvenance,
) -> dict[str, Any]:
    return {
        "scenario_id": scenario_id,
        "name": f"Test {fault_type}",
        "description": "Scenario used only to test payload mapping.",
        "fault_type": fault_type,
        "target_asset_id": asset_id,
        "start_time_seconds": 0,
        "end_time_seconds": 3600,
        "baseline_network_id": "bluepulse-synthetic-district-v1",
        "provenance": provenance,
    }


if __name__ == "__main__":
    unittest.main()
