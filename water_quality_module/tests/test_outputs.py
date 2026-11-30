from __future__ import annotations

import csv
import json

from jsonschema import Draft202012Validator

from water_quality_module.pipeline import export_json_schemas, write_scenario_outputs


def test_all_scenario_outputs_validate_and_csv_matches(scenario_outputs, tmp_path) -> None:
    schemas_dir = tmp_path / "schemas"
    export_json_schemas(schemas_dir)
    validators = {
        name: Draft202012Validator(
            json.loads((schemas_dir / filename).read_text(encoding="utf-8"))
        )
        for name, filename in (
            ("measurement", "measurement.schema.json"),
            ("alert", "alert.schema.json"),
            ("scenario", "scenario_output.schema.json"),
            ("manifest", "scenario_manifest.schema.json"),
            ("age", "water_age_summary.schema.json"),
            ("virtual", "virtual_sensor_validation.schema.json"),
        )
    }
    output_dir = tmp_path / "outputs"

    for output in scenario_outputs.values():
        scenario_dir = write_scenario_outputs(output, output_dir)
        scenario_json = json.loads((scenario_dir / "scenario.json").read_text(encoding="utf-8"))
        manifest_json = json.loads((scenario_dir / "manifest.json").read_text(encoding="utf-8"))
        age_json = json.loads(
            (scenario_dir / "water_age_summary.json").read_text(encoding="utf-8")
        )
        validation_json = json.loads(
            (scenario_dir / "virtual_sensor_validation.json").read_text(encoding="utf-8")
        )
        validators["scenario"].validate(scenario_json)
        validators["manifest"].validate(manifest_json)
        validators["age"].validate(age_json)
        validators["virtual"].validate(validation_json)
        for measurement in scenario_json["measurements"]:
            validators["measurement"].validate(measurement)
        for alert in scenario_json["alerts"]:
            validators["alert"].validate(alert)

        with (scenario_dir / "measurements.csv").open(
            newline="", encoding="utf-8"
        ) as file:
            measurement_rows = list(csv.DictReader(file))
        with (scenario_dir / "alerts.csv").open(newline="", encoding="utf-8") as file:
            alert_rows = list(csv.DictReader(file))
        with (scenario_dir / "water_age_summary.csv").open(
            newline="", encoding="utf-8"
        ) as file:
            age_rows = list(csv.DictReader(file))
        with (scenario_dir / "virtual_sensor_validation.csv").open(
            newline="", encoding="utf-8"
        ) as file:
            validation_rows = list(csv.DictReader(file))
        assert len(measurement_rows) == len(scenario_json["measurements"])
        assert len(alert_rows) == len(scenario_json["alerts"])
        assert len(age_rows) == len(scenario_json["water_age_summary"])
        assert len(validation_rows) == len(scenario_json["virtual_sensor_validation"])
        first = scenario_json["measurements"][0]
        assert measurement_rows[0]["timestamp"] == first["timestamp"]
        assert float(measurement_rows[0]["value"]) == first["value"]
        assert json.loads(measurement_rows[0]["sensor_provenance"]) == first[
            "sensor_provenance"
        ]
        if alert_rows:
            assert alert_rows[0]["alert_id"] == scenario_json["alerts"][0]["alert_id"]
