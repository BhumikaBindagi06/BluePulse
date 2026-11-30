# BluePulse water-quality module

## Purpose and scope

This package is Member 2's independently runnable water-quality simulation
module. It uses WNTR and the EPANET engine to produce synthetic chlorine
residual and water-age results, virtual chlorine estimates, and detector
alerts. It does not contain physical sensor data, Member 1's network, or a
calibration for an operating water system.

## Quick start

Use Python 3.11 or newer. The module was installed and exercised on Python
3.13.7 with WNTR 1.5.0.

PowerShell, from the repository root:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r water_quality_module\requirements.txt
python -m water_quality_module.main --scenario all --export-schemas
python -m pytest water_quality_module\tests -q
```

Git Bash, from the repository root:

```bash
python -m venv .venv
source .venv/Scripts/activate
python -m pip install -r water_quality_module/requirements.txt
python -m water_quality_module.main --scenario all --export-schemas
python -m pytest water_quality_module/tests -q
```

The default configuration runs a 72-hour simulation. To regenerate the
checked-in compact sample outputs (four complete six-hour WNTR runs):

```powershell
python -m water_quality_module.main --config water_quality_module\config\sample.json --scenario all --output-dir water_quality_module\outputs --export-schemas
```

Run one scenario or select a different output directory:

```powershell
python -m water_quality_module.main --scenario wq-dosing-failure --output-dir C:\tmp\bluepulse-output
```

Scenario IDs are `wq-normal`, `wq-dosing-failure`,
`wq-low-cl-high-age`, and `wq-simulated-contamination`. IDs use the convention
`wq-<lowercase-kebab-case>`; coordinated modules should reuse the scenario ID
and align their manifest time windows. The manifest's UTC `start_time` and
`end_time` identify the actual run window. Ask Member 4 whether the backend
needs a separate unique run ID when the same scenario is run for multiple
windows.

## Files and data flow

```text
water_quality_module/
  api.py                 Optional FastAPI router
  config.py              Strict Pydantic config and scenario lookup
  config/
    default.json         72-hour development configuration
    sample.json          Six-hour configuration used for checked-in outputs
  detection.py           Threshold and rolling z-score alert episodes
  integration.py         Pure adapters to Member 4's ingestion request shapes
  main.py                CLI
  pipeline.py            JSON, CSV, and JSON Schema export
  requirements.txt       Bounded module dependencies
  runner.py               Scenario orchestration and output records
  schemas.py              Pydantic measurement, alert, and manifest contracts
  simulation.py           WNTR network setup and EPANET quality runs
  units.py                Explicit concentration, time, and rate conversions
  virtual_sensors.py      Pipe-distance interpolation and hold-out validation
  outputs/                Compact, real sample runs
  schemas/                Exported JSON Schemas
  tests/                  Unit, simulation, output, API, and adapter tests
  integration.md          Member 4 handover
  docs/EXPLAINER.md       Beginner-friendly technical explainer and viva Q&A
```

The runner loads a validated configuration, runs separate EPANET `CHEMICAL`
and `AGE` simulations, estimates configured virtual locations, validates
those estimates by hiding known sensors, builds measurements and alerts, and
exports a scenario manifest. API GET endpoints read the generated
`scenario.json`; the CLI or POST run endpoint creates it.

Each scenario directory contains `scenario.json`, `manifest.json`,
`measurements.csv`, `alerts.csv`, `water_age_summary.json/.csv`, and
`virtual_sensor_validation.json/.csv`. JSON Schemas live in `schemas/` and are
regenerated with `--export-schemas`. The checked-in `outputs/` are complete
six-hour runs made from `config/sample.json`, not cropped records. They report
every two hours and use two direct nodes, one virtual node, and source/tank
age locations to keep the fixtures small. Running the
CLI with its default 72-hour config writes full outputs to the same directory;
choose another `--output-dir` to retain the compact examples.

## Configuration and assumptions

All model inputs and thresholds are configurable in JSON. Coefficients carry
units, a source/assumption note, and limitations; the Pydantic config rejects
unknown fields and invalid scenario windows.

| Parameter | Default | Basis and limitation |
| --- | --- | --- |
| Example network | WNTR `Net1` | Generic model, not the BluePulse network. Nodes 10 and 31 are explicitly documented DMA placeholders. |
| Chlorine source | 1.0 mg/L `SETPOINT` at node 10 | Synthetic booster input, not a measured plant dose. |
| Bulk decay | 0.2 day⁻¹, first order | Uncalibrated global screening assumption. Temperature-independent and not fitted to field data. |
| Wall decay | 0.0 day⁻¹, first order | Disabled until pipe material and calibration data are known; real wall loss depends on pipe properties. |
| Chlorine lower threshold | 0.2 mg/L | Screening threshold referencing [BIS IS 10500:2012](https://consumerhelpline.gov.in/bis/IS10500-2012.pdf), which specifies free residual chlorine at the consumer end when chlorinated. |
| Chlorine upper threshold | 5.0 mg/L | Screening threshold referencing the [WHO chlorine chemical fact sheet](https://www.who.int/publications/m/item/chemical-fact-sheets--chlorine) (2022). Not a local operating permit. |
| Water-age threshold | 24 hours | Assumed screening threshold; not a regulatory limit. |
| Default run | 72 hours; 24-hour warmup | Five-minute quality step and hourly reporting; measurements are timestamped in UTC. |

These references justify configurable screening values; they do not establish
compliance or water safety for a real jurisdiction or system.

## Simulation and detection method

EPANET transports quality through pipes with the simulated flow, mixes water
at junctions, applies source dosing and configured reactions, and uses each
tank's input-model mixing definition. The separate `AGE` run reports water
age in seconds, converted to hours. The installed WNTR/EPANET runtime reports
the configured `mg/L` chemical values in mg/L; module conversion utilities
make concentration and time conversions explicit at the output boundary.
Reaction rates stored in `1/day` are converted to negative `1/second` values
for EPANET.

The bulk first-order model is `dC/dt = -k_b C`, with solution
`C(t) = C_0 exp(-k_b t)`. Wall reaction is applied at the pipe boundary; its
effective behavior depends on pipe surface/material and hydraulic conditions,
so the global default is zero rather than pretending to be calibrated. Tank
mixing behavior comes from the INP model.

Direct sensor locations contain simulated EPANET results. Virtual locations
use inverse pipe-path-distance weighting from the simulated sensor subset.
Leave-one-sensor-out MAE/RMSE is reported by location and warmup phase; it is
not independent field accuracy and is not used as a prediction interval.
Threshold alerts are emitted on entry into configured limits; rolling
z-scores compare each value with the preceding configured window and skip
near-zero-variance baselines. All alerts are phrased as possible anomalies
and include local evidence and provenance.

## Verified results

The full-run results below came from the default 72-hour configuration and
real WNTR/EPANET runs. They are model outputs, not hardcoded samples.

| Scenario | Measurements | Alert episodes | Verified observation |
| --- | ---: | ---: | --- |
| `wq-normal` | 1,533 | 12 | 12 episodes across 490 post-warmup chlorine readings (2.45 per 100); chlorine/age Pearson *r* = -0.604. |
| `wq-dosing-failure` | 1,533 | 49 | Dose drop detected after 1 hour; recall 1.0. Strict-window precision is 22/49 (0.449), with 27 episodes outside the fault window. |
| `wq-low-cl-high-age` | 1,533 | 30 | Mean post-warmup age is 36.56 h vs. 18.49 h normal; mean chlorine is 0.374 vs. 0.673 mg/L. |
| `wq-simulated-contamination` | 1,898 | 12 | Separate synthetic tracer run at node 22, explicitly disclaimed as non-evidence of contamination. |

The checked-in six-hour sample runs contain 32 measurements per scenario,
except for 40 in the tracer scenario, and one to three alert episodes.
Every sample is generated by EPANET/detector execution. The fault evaluation
counts only alerts timestamped in the half-open configured fault window as
true positives; outside-window alerts count against strict-window precision.
This is a screening metric, not causal proof. Pearson association is not a
causal claim.

The module was tested with Ruff and pytest: 19 tests passed. The run emitted
one upstream Starlette deprecation warning about its `httpx` test client.
Installation and Windows EPANET execution were verified in the venv above.

## Important limitations and research positioning

- Member 1's network, calibration measurements, real DMA boundaries, and
  physical sensor feed are unavailable. The input path is configurable for a
  later `.inp` model, but its node IDs and coefficients must be reviewed.
- Net1 has no actual DMAs; nodes 10 and 31 are placeholders only.
- Synthetic data, virtual estimates, and the simulated tracer are never
  represented as physical measurements or a real contamination event.
- The default bulk decay, zero wall decay, 24-hour age threshold, and scenario
  dose settings are assumptions requiring domain review.
- The current threshold and rolling z-score detectors are simple baselines.
  Isolation Forest was not added because there is no representative,
  calibrated field dataset to justify it.

This is an engineering implementation of established EPANET simulation,
rule-based detectors, and a simple interpolation baseline. It makes no claim
of algorithmic novelty, validated operational accuracy, or regulatory
certification.
