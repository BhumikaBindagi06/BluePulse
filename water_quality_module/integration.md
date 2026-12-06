# Member 4 integration handover

## Scope and dependencies

This module provides WNTR/EPANET scenario outputs, Pydantic contracts, a
FastAPI router, and pure adapters for the Member 4 ingestion request shapes
inspected on backend PR #2. It does not perform HTTP requests, database writes,
authentication, or automatic app registration. Confirm the request models
against Member 4's final branch before posting data.

Member 1's calibrated `.inp` network, node mapping, field data, and actual DMA
definitions are still open dependencies. The checked-in `Net1` model has no
DMAs; node 10/31 DMA labels are placeholders. The input network path is
configurable in JSON, but the configured node list must match the adopted
model.

## Install and run

From the repository root, using Python 3.11+:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r water_quality_module\requirements.txt
python -m water_quality_module.main --config water_quality_module\config\sample.json --scenario all --output-dir water_quality_module\outputs --export-schemas
python -m pytest water_quality_module\tests -q
```

The checked-in sample config runs all four scenarios over six hours and writes
complete sample records. For the 72-hour default run, omit `--config` or pass
`water_quality_module\config\default.json`; use a separate output directory
to avoid replacing the compact examples.

## Measurement and alert contracts

Module measurements always carry `network_type="quality"`, a UTC timestamp,
scenario/location, measurement type, explicit unit, source and quality status,
uncertainty note, model version, provenance, synthetic flag, and disclaimer.

| Measurement type | Unit | Source and notes |
| --- | --- | --- |
| `chlorine_residual` | `mg/L` | Direct EPANET result (`simulation`) or inverse pipe-path-distance estimate (`virtual`). |
| `water_age` | `hours` | Separate EPANET `AGE` run; source is `simulation`. |
| `simulated_contaminant_tracer` | `mg/L` | Separate synthetic tracer run; source is `simulation`, with an explicit not-real-contamination disclaimer. |

Quality statuses use `valid` for direct simulated results and `estimated` for
virtual estimates. No records use `physical`, `benchmark`, or `missing` because
the module has no physical input and emits only values it can compute. Virtual
uncertainty is `null`; hold-out MAE/RMSE is provided separately.

Severity rules in the current detector: `critical` above the configured upper
threshold or below 0.05 mg/L; `high` below 0.1 mg/L; `medium` below the
configured lower threshold or for a rolling z-score; `low` otherwise. Alerts
are emitted with lifecycle `generated`.

## JSON Schemas and samples

The exported Pydantic schemas are:

- [Measurement](schemas/measurement.schema.json)
- [Alert](schemas/alert.schema.json)
- [Scenario manifest](schemas/scenario_manifest.schema.json)
- [Complete scenario output](schemas/scenario_output.schema.json)
- [Water-age summary](schemas/water_age_summary.schema.json)
- [Virtual-sensor validation](schemas/virtual_sensor_validation.schema.json)

The sample input is [sample.json](config/sample.json); the full development
input is [default.json](config/default.json). Real WNTR-generated sample
outputs are in `outputs/<scenario-id>/`, including JSON, CSV, manifests,
water-age summaries, virtual-sensor validation, and alerts.

Example module measurement:

```json
{
  "timestamp": "2026-01-01T00:00:00Z",
  "scenario_id": "wq-normal",
  "network_type": "quality",
  "location_id": "10",
  "measurement_type": "chlorine_residual",
  "value": 0.0,
  "unit": "mg/L",
  "source_type": "simulation",
  "quality_status": "valid",
  "uncertainty": null,
  "uncertainty_note": "No physical uncertainty estimate is available.",
  "model_version": "0.1.0",
  "sensor_provenance": {
    "sensor_id": "simulation-10",
    "location_id": "10",
    "method": "direct_epanet_result",
    "model_version": "0.1.0",
    "scenario_id": "wq-normal",
    "network_id": "wntr-net1",
    "config_sha256": "0f6c8e682ec18368daf7f4dec22202eeaa4dbcd25fa5a7844bf5298165117ebd"
  },
  "synthetic": true,
  "disclaimer": "Synthetic WNTR/EPANET simulation; not a physical sensor observation."
}
```

The zero at hour 0 is an initial-condition result. The default 24-hour warmup
is excluded from detector evaluation; it must not be interpreted as a
physical reading.

## FastAPI router

Include the router in Member 4's app; this module does not create a duplicate
backend application:

```python
from fastapi import FastAPI

from water_quality_module.api import router as quality_router

app = FastAPI()
app.include_router(quality_router)
```

Router prefix: `/api/v1/quality`.

| Method and path | Description |
| --- | --- |
| `GET /api/v1/quality/health` | Module readiness, WNTR version, network ID, scenario IDs. |
| `GET /api/v1/quality/scenarios` | Configured scenario definitions. |
| `POST /api/v1/quality/scenarios/{scenario_id}/run` | Runs a scenario, writes its output, and returns the full `ScenarioOutput`. |
| `GET /api/v1/quality/measurements?scenario_id=wq-normal` | Paged measurements; optional `location_id`, `measurement_type`, `start_time`, `end_time`, `limit`, and `offset`. |
| `GET /api/v1/quality/scenarios/{scenario_id}/water-age` | Water-age summaries and chlorine/age association. |
| `GET /api/v1/quality/alerts?scenario_id=wq-dosing-failure` | Paged alerts; optional location and detection-method filters. |

Example request:

```http
GET /api/v1/quality/measurements?scenario_id=wq-normal&location_id=10&measurement_type=chlorine_residual&limit=1
```

The six-hour sample response has four matching records; the first item is
the hour-0 measurement above:

```json
{
  "scenario_id": "wq-normal",
  "total": 4,
  "limit": 1,
  "offset": 0,
  "items": [
    {
      "timestamp": "2026-01-01T00:00:00Z",
      "scenario_id": "wq-normal",
      "network_type": "quality",
      "location_id": "10",
      "measurement_type": "chlorine_residual",
      "value": 0.0,
      "unit": "mg/L",
      "source_type": "simulation",
      "quality_status": "valid",
      "uncertainty": null,
      "uncertainty_note": "No physical uncertainty estimate is available.",
      "model_version": "0.1.0",
      "sensor_provenance": {
        "sensor_id": "simulation-10",
        "location_id": "10",
        "method": "direct_epanet_result",
        "model_version": "0.1.0",
        "scenario_id": "wq-normal",
        "network_id": "wntr-net1",
        "config_sha256": "0f6c8e682ec18368daf7f4dec22202eeaa4dbcd25fa5a7844bf5298165117ebd"
      },
      "synthetic": true,
      "disclaimer": "Synthetic WNTR/EPANET simulation; not a physical sensor observation."
    }
  ]
}
```

`start_time`/`end_time` filters must include a UTC offset; naive timestamps
return 422. GET endpoints read generated output files and return 404 if the
requested scenario has not been generated. The measurement endpoint limits
each page to 5,000 records.

## Member 4 ingestion adapters

Use `measurement_to_ingestion(record)` and `alert_to_ingestion(record)` from
`water_quality_module.integration`, then validate the dictionaries with the
final backend request models before using the backend's own ingestion service.
For example:

```python
from water_quality_module.integration import measurement_to_ingestion

reading_request = measurement_to_ingestion(measurement_record)
```

A real sample adapter output for the hour-0 node-10 measurement is:

```json
{
  "domain": "water_quality",
  "asset_id": "10",
  "recorded_at": "2026-01-01T00:00:00+00:00",
  "source_module": "water_quality_module",
  "metrics": {
    "chlorine_residual": 0.0,
    "source_type": "simulation",
    "sensor_provenance": {
      "sensor_id": "simulation-10",
      "location_id": "10",
      "method": "direct_epanet_result",
      "model_version": "0.1.0",
      "scenario_id": "wq-normal",
      "network_id": "wntr-net1",
      "config_sha256": "0f6c8e682ec18368daf7f4dec22202eeaa4dbcd25fa5a7844bf5298165117ebd"
    },
    "synthetic": true
  },
  "scenario_name": "wq-normal",
  "scenario_domain": "water_quality",
  "asset_type": "quality_location",
  "unit": "mg/L",
  "quality_status": "valid",
  "model_version": "0.1.0"
}
```

The alert adapter sends `event_type="quality_anomaly"`, maps module status
`generated` to backend status `open`, and keeps the original status in
`details.module_lifecycle_status`. Provenance, evidence, uncertainty, and
synthetic labels are retained in `details`. This mapping matches the backend
contract inspected on PR #2; the adapter test checks mapping shape, not
acceptance by a live API or database.

## Schema decisions and open questions

- Module records use `source_type=simulation|virtual`; Member 4's reading
  contract stores source details in `metrics`. The adapter preserves the type
  and provenance there.
- Module alerts expose lifecycle status `generated`; the inspected backend
  accepts `open`, `acknowledged`, and `resolved`. The adapter maps to `open`
  and preserves the module lifecycle in `details`.
- `scenario_name` carries the scenario ID. IDs follow `wq-<lowercase-kebab-case>`
  and are reusable across modules for a coordinated window. Confirm whether
  the backend also needs a distinct run/window ID for repeated runs.
- Confirm final Member 4 request-model field names/enums, retention of
  `quality_status="estimated"`, and duplicate/idempotency behavior before
  ingestion.
- Confirm Member 1's network path, sensor nodes, units, source location,
  demand patterns, pipe/tank reaction settings, calibration data, and actual
  DMA boundaries before using outputs operationally.

The module owns schema adaptation only. Member 4's service remains responsible
for network transport, auth, persistence, retries, deduplication, and
authorization.
