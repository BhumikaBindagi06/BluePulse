# Water-quality module: beginner's explainer

## What this module does

The module runs an example water-distribution network through WNTR and the
EPANET water-quality engine. It generates chlorine residual, water age,
virtual-sensor estimates, alert episodes, and structured JSON/CSV outputs.
Every generated result is labeled synthetic; none is a real water sample.

The data path is:

1. `config/default.json` or `config/sample.json` describes the network, time
   steps, chlorine reactions, screening thresholds, locations, and scenarios.
2. `config.py` validates that configuration with Pydantic.
3. `simulation.py` prepares a WNTR network and runs EPANET once for chemical
   quality and separately for water age.
4. `virtual_sensors.py` estimates configured locations and measures
   leave-one-sensor-out error.
5. `runner.py` converts results into timestamped records and a manifest.
6. `detection.py` creates threshold/z-score alert episodes and fault-window
   metrics.
7. `pipeline.py` writes JSON, CSV, and JSON Schemas. `api.py` exposes generated
   outputs through an optional FastAPI router.

## Important files and libraries

| File/library | Purpose |
| --- | --- |
| `simulation.py` | Configures WNTR and invokes the EPANET quality engine. |
| `runner.py` | Coordinates runs, timestamps, measurement provenance, summaries, and manifests. |
| `config.py`, `schemas.py` | Pydantic validation for input config and output records. |
| `virtual_sensors.py` | NetworkX pipe-distance interpolation and hold-out validation. |
| `detection.py` | Configurable chlorine thresholds, rolling z-scores, and episode evaluation. |
| `pipeline.py`, `main.py` | JSON/CSV/schema export and the standalone CLI. |
| `integration.py`, `api.py` | Pure Member 4 request adapters and an includable FastAPI router. |
| WNTR | Python toolkit for building water networks, configuring sources/reactions, and reading simulation results. |
| EPANET | Hydraulic and water-quality calculation engine called by WNTR; it transports and reacts chemical quality through the network. |
| pandas | WNTR returns node results as DataFrames; the runner reads values by time and node. It is not imported directly. |
| NumPy | A transitive numerical dependency of the WNTR/pandas stack; this module does not call NumPy directly. |
| scikit-learn | Not installed or used. An Isolation Forest was intentionally omitted because there is no representative field baseline for training and evaluating it. |
| Pydantic | Validates strict configuration and measurement, alert, and manifest contracts; generates JSON Schemas. |
| FastAPI | Provides the optional router for a backend app; the module does not create or duplicate the app. |
| pytest | Runs unit, simulation, serialization, adapter, and API tests. |
| jsonschema | Validates generated outputs against exported JSON Schemas in tests. |
| NetworkX | Builds a graph from network pipes for path-distance estimates. |
| six | Explicit compatibility dependency required by the verified WNTR installation. |

WNTR uses a compiled EPANET engine. In the verified WNTR 1.5.0 runtime, the
module configures chemical results in mg/L; it explicitly converts
concentrations between mg/L and kg/m³ at its internal boundary, and converts
EPANET time in seconds to UTC timestamps or water-age hours. Reaction rates
are stored in 1/day and divided by 86,400 to obtain 1/second.

## How chlorine and age are simulated

The hydraulic model represents junctions, pipes, tanks, reservoirs, and
demand patterns. The hydraulic solution determines flow in each link. During
the water-quality calculation, EPANET moves the chemical with that flow
(advection), mixes incoming water at junctions, applies source dosing, and
applies configured reactions. Tank mixing follows the selected INP model.

Chlorine is represented with a first-order bulk reaction:

```text
dC/dt = -k_b C
C(t)  = C_0 exp(-k_b t)
```

In plain language, the remaining concentration falls in proportion to the
amount still present. Bulk decay happens in the water itself. Wall decay
happens at the pipe surface; it depends on material, diameter, roughness, and
water movement, so it cannot be selected reliably without network and
calibration data. The example uses an assumed 0.2/day bulk coefficient and
zero wall coefficient, not fitted values.

Water age is a separate EPANET `AGE` quality run. It is zero at a source and
increases while water travels or remains in pipes/tanks. Older water often has
more time for chlorine loss, but mixing and the flow/source pattern also
matter. Therefore the output reports a chlorine/age association, not a claim
that age caused a chlorine value.

The default simulation is 72 hours with a 24-hour warmup, a five-minute
quality step, and hourly reporting. Warmup measurements remain in outputs but
are excluded from alert-rate and fault-window evaluation.

## Direct and virtual sensors

A direct simulated reading is an EPANET result at a configured node. It is not
a physical sensor reading. For each virtual location, the module:

1. Builds an undirected graph whose edge weights are pipe lengths.
2. Finds shortest path distances to directly simulated sensor nodes.
3. Selects up to the three nearest connected sensor nodes.
4. Uses inverse-distance weights:

```text
w_i = 1 / d_i
estimated concentration = sum(w_i * concentration_i) / sum(w_i)
```

The method is transparent and inexpensive, but it does not model chemical
transport or hydraulic direction. Leave-one-sensor-out MAE/RMSE tests the
method against known simulated node values in warmup and post-warmup phases.
That is not independent field validation. Individual virtual records have
`uncertainty=null` with an explanatory note; validation error is reported
separately rather than mislabeled as a prediction interval.

## Alerts and evaluation

- **Threshold detector:** emits an alert episode when a chlorine series enters
  below its configured minimum or above its configured maximum. It does not
  emit an alert for every sample during the same continuous episode.
- **Rolling z-score:** compares a sample to the previous configured window
  using `(value - window_mean) / window_standard_deviation`. The baseline
  excludes the current sample. A near-zero standard deviation is skipped to
  avoid division by zero and false certainty. A qualifying episode is emitted
  once until the series returns within range.
- **Severity:** values above the upper limit or below 0.05 mg/L are `critical`;
  below 0.1 mg/L is `high`; below the configured lower screening limit is
  `medium`; otherwise a threshold alert is `low`. Rolling z-score alerts are
  `medium`.
- **Isolation Forest:** a possible unsupervised detector that isolates
  outliers in a feature set. It needs a representative baseline and careful
  false-positive evaluation; it is not implemented here because no suitable
  field dataset is available.

For the default dosing-failure run, the configured fault interval is
`[24, 48)` hours. The measured detection delay is one hour and recall is 1.0.
Strict-window precision is 22 in-window alert episodes divided by 49 total
post-warmup chlorine alert episodes (0.449); 27 alerts are outside the fault
window and count against that metric. This synthetic screening score is not
causal proof or operational validation.

## Outputs and Member 4

Each run exports Pydantic records and a manifest containing the scenario ID,
parameters, seed, network ID, model version, UTC start/end, and synthetic
disclaimer. JSON Schemas are available in `../schemas/`. The FastAPI router
under `/api/v1/quality` can be included in Member 4's app. The adapter
functions map module records to backend reading/event request shapes without
performing network or database operations. See [integration.md](../integration.md)
for routes, sample JSON, schemas, and unresolved contract questions.

## Limitations

The example Net1 network is not the BluePulse network and has no actual DMAs.
Nodes 10 and 31 are placeholders. Reaction coefficients are uncalibrated;
temperature is not modeled as a varying input; no physical sensor, field
uncertainty, or actual contamination event is represented. The 0.2 mg/L
screening threshold references BIS IS 10500:2012 and the 5 mg/L upper
screening threshold references the 2022 WHO chlorine fact sheet; neither is
an operational permit or a declaration of safety. The 24-hour age threshold
is an assumption.

This package applies established network simulation, first-order reaction,
rule-based detection, and a simple interpolation baseline. It is an
engineering integration exercise, not a claim of novel algorithms or
validated operational accuracy.

## Likely viva questions and answers

1. **Why use WNTR and EPANET?**
   WNTR provides a Python interface to create/configure water networks, while
   EPANET calculates hydraulics and transports/reacts water quality.

2. **Does a simulated chlorine residual prove that water is safe?**
   No. The output is synthetic model data from an uncalibrated example
   network, not a laboratory or physical sensor result.

3. **What are advection and junction mixing?**
   Advection moves dissolved chemicals with water flow through pipes. EPANET
   mixes incoming flows and their chemical concentrations at junctions
   according to mass balance.

4. **How do bulk and wall decay differ, and why is wall decay zero by default?**
   Bulk decay occurs in the water; wall decay occurs at a pipe surface and
   depends on material and hydraulics. There is no adopted network material
   data or calibration to justify a nonzero wall coefficient.

5. **What does water age tell us?**
   It estimates elapsed time since water entered the network. It can help
   identify slow turnover but does not directly measure water safety.

6. **How does a virtual sensor work here?**
   It averages up to three nearby simulated sensor values with weights
   inversely proportional to pipe-path distance.

7. **Why is virtual uncertainty null?**
   The implementation computes hold-out MAE/RMSE but no per-reading
   prediction interval; it does not invent an uncertainty value.

8. **Why is fault precision lower than recall?**
   The simulated failure was detected, but 27 alert episodes occurred outside
   the configured window and count against strict-window precision.

9. **Why not use Isolation Forest?**
    There is no representative field baseline to train and evaluate it
    responsibly; the current simple detectors are easier to inspect.

10. **What must happen before deployment?**
    Use Member 1's network, verify node and DMA mappings, calibrate reactions
    with field measurements, validate alert thresholds with operations, and
    integrate the real sensor/uncertainty pipeline.
