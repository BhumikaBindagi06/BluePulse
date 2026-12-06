"""Export scenario results, CSV views, and JSON Schemas."""

from __future__ import annotations

import csv
import json
from pathlib import Path
from typing import Any

from pydantic import TypeAdapter

from water_quality_module.config import MODULE_DIR
from water_quality_module.schemas import (
    AlertRecord,
    MeasurementRecord,
    ScenarioManifest,
    ScenarioOutput,
    VirtualSensorValidation,
    WaterAgeSummary,
)

DEFAULT_OUTPUT_DIR = MODULE_DIR / "outputs"
SCHEMA_DIR = MODULE_DIR / "schemas"


def _write_json(path: Path, payload: Any) -> None:
    path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False, allow_nan=False) + "\n",
        encoding="utf-8",
    )


def _write_csv(path: Path, columns: list[str], rows: list[dict[str, Any]]) -> None:
    with path.open("w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, fieldnames=columns, extrasaction="raise")
        writer.writeheader()
        writer.writerows(rows)


def export_json_schemas(directory: str | Path = SCHEMA_DIR) -> list[Path]:
    schema_dir = Path(directory)
    schema_dir.mkdir(parents=True, exist_ok=True)
    schemas = {
        "measurement.schema.json": TypeAdapter(MeasurementRecord).json_schema(),
        "alert.schema.json": TypeAdapter(AlertRecord).json_schema(),
        "scenario_manifest.schema.json": TypeAdapter(ScenarioManifest).json_schema(),
        "scenario_output.schema.json": TypeAdapter(ScenarioOutput).json_schema(),
        "water_age_summary.schema.json": TypeAdapter(list[WaterAgeSummary]).json_schema(),
        "virtual_sensor_validation.schema.json": TypeAdapter(
            list[VirtualSensorValidation]
        ).json_schema(),
    }
    paths: list[Path] = []
    for filename, schema in schemas.items():
        path = schema_dir / filename
        _write_json(path, schema)
        paths.append(path)
    return paths


def _measurement_row(record: MeasurementRecord) -> dict[str, Any]:
    row = record.model_dump(mode="json")
    row["sensor_provenance"] = json.dumps(row["sensor_provenance"], sort_keys=True)
    return row


def _alert_row(record: AlertRecord) -> dict[str, Any]:
    row = record.model_dump(mode="json")
    row["evidence"] = json.dumps(row["evidence"], sort_keys=True)
    row["sensor_provenance"] = json.dumps(row["sensor_provenance"], sort_keys=True)
    return row


def write_scenario_outputs(
    output: ScenarioOutput,
    output_dir: str | Path = DEFAULT_OUTPUT_DIR,
) -> Path:
    """Write all output artifacts for one real EPANET/detector scenario run."""
    scenario_dir = Path(output_dir) / output.manifest.scenario_id
    scenario_dir.mkdir(parents=True, exist_ok=True)
    _write_json(scenario_dir / "scenario.json", output.model_dump(mode="json"))
    _write_json(scenario_dir / "manifest.json", output.manifest.model_dump(mode="json"))
    _write_json(
        scenario_dir / "water_age_summary.json",
        [item.model_dump(mode="json") for item in output.water_age_summary],
    )
    _write_json(
        scenario_dir / "virtual_sensor_validation.json",
        [item.model_dump(mode="json") for item in output.virtual_sensor_validation],
    )

    measurement_columns = list(MeasurementRecord.model_fields)
    _write_csv(
        scenario_dir / "measurements.csv",
        measurement_columns,
        [_measurement_row(item) for item in output.measurements],
    )
    alert_columns = list(AlertRecord.model_fields)
    _write_csv(
        scenario_dir / "alerts.csv",
        alert_columns,
        [_alert_row(item) for item in output.alerts],
    )
    _write_csv(
        scenario_dir / "water_age_summary.csv",
        list(WaterAgeSummary.model_fields),
        [item.model_dump(mode="json") for item in output.water_age_summary],
    )
    _write_csv(
        scenario_dir / "virtual_sensor_validation.csv",
        list(VirtualSensorValidation.model_fields),
        [item.model_dump(mode="json") for item in output.virtual_sensor_validation],
    )
    return scenario_dir
