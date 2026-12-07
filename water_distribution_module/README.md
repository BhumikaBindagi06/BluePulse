# BluePulse water-distribution network foundation

This water-distribution module defines a configurable four-zone municipal
network and builds it as a WNTR `WaterNetworkModel`. The default topology and
city are designed synthetic examples, not representations of a real
municipality. They are not calibrated to field observations and must not be
used for operational decisions.

## Architecture and demonstration

The workflow is configuration → WNTR/EPANET hydraulics → virtual-sensor
observations and fault runs → optional shared-backend ingestion → React digital
twin. `network.py`, `simulation.py`, `sensors.py`, `faults.py`,
`geospatial.py`, `integration.py`, and `generate_demo.py` keep those
responsibilities separate. The React scene is a designed, non-GIS city view;
hydraulic assets, sensor positions, playback, and displayed values map to the
configured network and solver outputs.

The default model has 30 junctions, four connected demand zones, one reservoir,
one storage tank, 29 pipes, two pumps, six valves, and four time-varying demand
patterns. Fault inputs are in `config/default_fault_scenarios.json`: leakage,
pipe burst, pump failure, valve malfunction, and demand surge. The 23
asset-referenced virtual sensors are configured separately in
`config/default_sensors.json`.

### Evaluator walkthrough

1. Start the backend and frontend using the repository README instructions.
2. Select **Run WNTR simulation**, choose baseline or a configured fault, then
   run and play the returned 24-hour solver results.
3. Select a district to zoom in; inspect its junctions, zone pipes, PRVs,
   sensors, and zone-level demand/pressure summary.
4. Select individual assets or sensors to inspect solver readings, units,
   sensor quality, history, and fault comparisons.
5. Use **Bundled simulation outputs** for offline replay or **Ingested backend
   records** for data previously submitted to the shared ingestion API.

The runtime endpoints `GET /api/v1/water-distribution/network` and
`POST /api/v1/water-distribution/simulations` use the configured WNTR model,
the same hydraulic solver, fault scenarios, and virtual-sensor engine as the
offline generator. They preserve solver warnings and fault comparison rows.
Persisted ingestion remains a separate data source and is not substituted for
runtime simulation output.

### Units and assumptions

Pressure/head, tank level, elevation, and head gain/loss are in metres; flow and
demand are in m³/s; velocity is in m/s; pressure-bar integration values use
`pressure_head_m × 0.0980665`. Timestamps are UTC. The synthetic demand,
roughness, elevations, pump curve, sensor noise, and fault parameters are
illustrative, not calibrated. Pipe-flow magnitude in the map is relative to the
current frame, with its sign/direction available in component details.

The map is a schematic, not GIS. Authoritative node coordinates, pipe routes,
CRS, pipe materials, pressure zones, and DMA boundaries are unavailable. No
WNTR placeholder coordinates are exported or represented as geography.

## Default network

`config/default_network.json` defines:

| Component | Count | Configuration |
| --- | ---: | --- |
| Reservoir | 1 | Fixed source head of 75 m |
| Storage tank | 1 | 12 m diameter; 88 m base elevation; 1–7 m operating levels; 4 m initial level |
| Junction | 30 | Six trunk nodes and six nodes in each zone; 0.040 m³/s combined base demand |
| Pipe | 29 | Shared trunk, zone feeders, and district loops; 0.20–0.30 m diameter; Hazen-Williams C=130 |
| Pump | 2 | Parallel source pumps with shared four-point head-flow curve |
| Valve | 6 | Four zone pressure-reducing valves and two loop throttling valves |

| Hydraulic zone | Junctions | Demand profile | Zone-owned links |
| --- | --- | --- | --- |
| Residential | `J-01`, `J-R02`–`J-R06` | `PAT-RES` | `PI-05`, `R-02`, `R-03`, `R-05`, `R-06`, `V-R`, `V-01` |
| Commercial | `J-02`, `J-C02`–`J-C06` | `PAT-COM` | `FEED-C`, `C-02`–`C-06`, `V-C` |
| Industrial | `J-03`, `J-I02`–`J-I06` | `PAT-IND` | `FEED-I`, `I-02`, `I-03`, `I-05`, `I-06`, `V-I`, `V-02` |
| Mixed-use | `J-04`, `J-M02`–`J-M06` | `PAT-MIX` | `FEED-M`, `M-02`–`M-06`, `V-M` |

Each zone's trunk feed connects it to the shared four-pipe trunk loop. The
central reservoir feeds both pumps; the trunk also connects to the storage
tank. Shared assets are listed separately in the zone configuration so the
visualization can highlight cross-zone trunk links without duplicating
hydraulic assets. Demand patterns use hourly multipliers across a 24-hour
period. The 900-second hydraulic/reporting timestep retains the full extended
period and captures the configured 6-hour fault boundaries.

The source head, tank levels, zone demands, elevations, pipe dimensions,
roughness, pump curve, and valve settings are illustrative assumptions. The
checked-in baseline runs for 24 hours with positive junction pressures, tank
levels inside configured bounds, and no solver diagnostics. Fault scenarios
may produce real operating diagnostics; these are retained and displayed, not
silently corrected. No node coordinates, coordinate reference system, or DMA
boundaries are provided. WNTR's unset coordinates are not used as GIS data.

## Use

The module uses Python, WNTR 1.5.0, and Pydantic 2:

```powershell
python -m pip install -r water_distribution_module\requirements.txt
python -m unittest discover -s water_distribution_module\tests -v
```

Regenerate the checked-in, versioned baseline, sensor, and five fault exports
after changing the model or scenario configuration:

```powershell
python -m water_distribution_module.generate_demo
```

The generator writes a new `outputs/four_zone_v1_1/` directory and refuses to
overwrite it. Update the versioned output directory only as an intentional
model-output refresh.

Build and validate the default WNTR model:

```python
from water_distribution_module import build_network, validate_network

network = build_network()
print(validate_network(network))
```

`validate_network()` checks for at least one reservoir, junction, and pipe;
finite hydraulic values; positive pipe/tank/pump/valve parameters; valid pump
curve references; valid link endpoints and EPANET IDs; and connectivity of
every node to a reservoir. Configured valves support PRV, PSV, PBV, FCV, and
TCV types; GPV is excluded until a separate headloss-curve schema is added.

## EPANET `.inp` interoperability

`load_inp(path)` reads an existing WNTR/EPANET input file and runs the same
structural and hydraulic validation. `write_inp(network, path)` exports a
validated network in LPS units, omits coordinate data, and refuses to overwrite
an existing file. Keep any source `.inp` file separately if its map coordinates
need to be retained; coordinate export requires a separate CRS-aware design.
Member 2 can point its `network.inp_path` configuration at that export and
configure sensor locations to use the adopted network's node IDs. The current
Member 2 configuration uses WNTR `Net1`; its node IDs and quality assumptions
must be reconciled before using this synthetic model.

## Extended-period hydraulic simulation

`simulation.py` runs the EPANET simulator against an existing `.inp` model.
It does not build a parallel network or create simulated values itself. The
caller supplies the model ID/version and scenario ID because those values are
not part of the EPANET INP format:

```python
from datetime import datetime, timezone
from pathlib import Path

from water_distribution_module import (
    SimulationConfig,
    build_network,
    run_hydraulic_simulation,
    write_inp,
)

inp_path = Path("district.inp")
write_inp(build_network(), inp_path)
config = SimulationConfig(
    network_id="bluepulse-synthetic-district-v1",
    model_version="1.0.0",
    scenario_id="baseline",
    start_time=datetime.now(timezone.utc),
    duration_seconds=86400,
    hydraulic_timestep_seconds=3600,
    reporting_timestep_seconds=3600,
)
result = run_hydraulic_simulation(inp_path, config)
```

Unset duration and timestep values are taken from the loaded INP. The engine
requires positive integer time settings, a duration divisible by both
timesteps, and a reporting timestep divisible by the hydraulic timestep.
`start_time` must be timezone-aware and precise to whole seconds. It anchors
the output timestamps and configures EPANET's time-of-day clock for demand
patterns.

Each output record identifies its asset and timestamp, and each metric carries
an explicit unit. Junction results include pressure/head in metres and demand
in m³/s; tank results include water level in metres; pipe results include flow
in m³/s, velocity in m/s, and headloss in metres. Reservoirs are included with
head and demand. Pumps and valves include flow and EPANET operating status;
valves also include headloss, velocity, and setting with a type-appropriate
unit. Values are extracted from WNTR's EPANET result tables. Missing columns,
timesteps, assets, non-finite values, or unknown status codes raise an explicit
`HydraulicSimulationError`; they are never replaced with zero.

Negative junction pressure, tank levels outside configured limits, closed
valves, pumps not reported open, and pump-curve flow violations detected from
the result series are returned as timestep-scoped diagnostics. WNTR runtime
warnings do not include an occurrence time; they are recorded separately with
`scope: "run"`, a null timestamp, an asset ID when identifiable, and an
occurrence count. Neither kind changes the underlying simulation values.

Export both formats without overwriting existing files:

```python
from water_distribution_module import export_results

export_results(result, "results/baseline.json", "results/baseline.csv")
```

JSON stores the metadata, records, units, and warnings. CSV is long-form, with
one row per asset metric and timestamp and includes the network/scenario/model
IDs, simulation interval, time resolution, and input INP path and SHA-256.

The topology and simulation phases remain separate from fault, GIS, and
frontend modules; the FastAPI runtime route composes those existing interfaces
without changing ingestion contracts.

## Virtual sensors

`sensors.py` observes a Phase 2 `SimulationResult` object or its structured JSON
export. It never simulates hydraulic values independently. Manual placements,
units, sampling intervals, calibration metadata, noise/drift settings, missing
intervals, and failure modes are stored separately in
`config/default_sensors.json`. No sensors are randomly placed.

```python
from water_distribution_module import (
    export_sensor_results,
    load_sensor_config,
    load_simulation_result,
    run_virtual_sensors,
)

simulation = load_simulation_result(
    "water_distribution_module/outputs/baseline/baseline_simulation.json"
)
sensors = load_sensor_config()
observations = run_virtual_sensors(simulation, sensors)
export_sensor_results(
    observations,
    "outputs/sensor_readings.csv",
    "outputs/sensor_metadata.json",
    "outputs/sensor_quality_summary.json",
)
```

Sensor types map to existing hydraulic result fields: junction pressure
(metres), pipe flow (m³/s), tank water level (metres), pump status, and valve
status. Sampling intervals must be multiples of the source report interval;
the engine only samples existing reports and does not interpolate.

Each observation retains the hydraulic ground truth separately from its
observed value, plus timestamp, sensor and asset IDs, unit, noise and drift
contributions, sensor/quality status, scenario/model IDs, and master/per-sensor
random seeds. Gaussian and uniform noise use a configured standard deviation.
Drift is a linear bias per elapsed hour. Missingness supports per-sample
probability and elapsed-time intervals. Failure modes include stuck-at,
disconnected, and configured out-of-range readings; failure windows use
elapsed seconds with an exclusive end. Configured valid ranges also flag
out-of-range observations. Failures never alter the source ground truth.
Quality summaries count valid, noisy,
missing, and failed readings and calculate availability as the fraction that
are valid or noisy.

The default sensor placements and behavior are illustrative virtual sensors;
their calibration metadata is explicitly uncalibrated. A fixed master seed
combined with each sensor ID makes noise and missingness reproducible. Sensor
exports refuse to overwrite existing files.

## Hydraulic fault scenarios

`faults.py` loads a fresh copy of the baseline EPANET INP for every configured
scenario, validates it, applies the fault, and runs WNTR's hydraulic simulator.
The baseline and scenario therefore use the same solver. Fault results are
compared with the baseline at each timestamp; the impact rankings are calculated
from observed metric deltas and status changes, not configured scores.

Scenario definitions are separate from implementation in
`config/default_fault_scenarios.json`. It includes five synthetic, illustrative
examples: a pipe leak, pipe burst, pump shutdown, TCV partial closure, and demand
surge. Parameters are not calibrated field values. Configure scenario IDs,
provenance, target IDs, elapsed start/end times, and fault-specific parameters
there. The start is inclusive and the end is exclusive. Fault boundaries must
align with the model's hydraulic and reporting timesteps.
The default burst opening is 75 mm. WNTRSimulator fits multi-point pump curves
to a single head-flow equation; for the configured pump curve, its zero-head
flow limit is about 56.0 L/s. The previous 100 mm burst drove the pump beyond
that fitted limit and to negative head. The 75 mm opening preserves a strong
pressure/tank impact while staying within the WNTR pump curve.
The default valve malfunction changes the residential pressure-reducing valve
setting from 16 m to 10 m during the fault interval, producing a measurable
zone-pressure change while retaining the other zones' shared supply. This is
an illustrative control-setting error, not a calibrated field value.

Pipe openings are represented by splitting the targeted pipe at its configured
length fraction and applying WNTR's timed junction leak emitter. The original
pipe ID remains on the upstream segment and a deterministic new ID identifies
the other segment and leak junction. When endpoint elevations are available,
the leak-junction elevation is linearly interpolated; otherwise,
`leak_elevation_m` is required. This is a hydraulic location parameter, not GIS
coordinate data. Burst diameter must be smaller than the target pipe diameter.
Pump and valve faults use timed WNTR controls that restore the initial state at
the configured end time. Demand surges use a timed demand pattern and add the
configured multiplier's increment to the selected junctions' configured base
demand.

`run_fault_scenarios()` returns actual hydraulic results, baseline comparisons,
impact summaries, and Phase 3 sensor observations for each scenario. Junction
demand includes WNTR leak discharge when present. Since WNTRSimulator does not
provide a link headloss result field, scenario headloss is derived from the
start-node hydraulic head minus the end-node hydraulic head; this derivation
and the input INP SHA-256 are included in simulation provenance. WNTR warnings
and hydraulic diagnostics are retained rather than suppressed.

```python
from pathlib import Path

from water_distribution_module import (
    export_fault_scenarios,
    load_fault_scenario_config,
    run_fault_scenarios,
)

batch = run_fault_scenarios(
    Path("water_distribution_module/outputs/baseline/synthetic_district.inp"),
    load_fault_scenario_config(),
)
export_fault_scenarios(batch, "outputs/fault_scenarios")
```

Each scenario exports metadata JSON, unit-labelled hydraulic and
baseline-comparison CSVs, a calculated impact summary JSON, and the associated
Phase 3 sensor readings, sensor metadata, and quality summary. Existing output
files are not overwritten. The default configuration is only an example and
does not represent a calibrated network or observed real-world fault.

## GIS exports and Member 3 integration

`geospatial.py` uses a separate configuration file,
`config/default_geospatial.json`. It intentionally contains no coordinates or
CRS because the synthetic EPANET network has no authoritative GIS data. WNTR's
default node coordinates and schematic `.inp` map data are never used as
real-world geometry. With the default configuration, the three GeoJSON files
are valid empty `FeatureCollection`s without a CRS, and the validation report
states that geometry export is unavailable. The hydraulic pressure CSV is
still exported from actual Phase 2 simulation records with coordinates left
empty.

To enable spatial layers, supply an explicitly sourced configuration:

- `source_crs` must be a valid geographic CRS (for example `EPSG:4326`) or a
  projected CRS with metre units.
- `node_coordinates` must identify every junction, reservoir, and tank.
- `pipe_geometries` must provide explicit `LineString` or `MultiLineString`
  routes for every pipe. The module does not invent pipe routes by connecting
  node coordinates.
- `pump_coordinates` and `valve_coordinates` provide explicit point locations.
- `pipe_properties`, keyed by pipe ID, supplies observed `material` and
  `pressure_zone`; unknown values remain null and make the Member 3 property
  contract not ready. No DMA boundaries are included or inferred.
- `junction_pressure_zones` is an optional explicit junction-to-zone mapping.
  It is never inferred from nearby pipes or network connectivity.

Set `target_metric_crs` when output geometry must be transformed to a projected
metre-based CRS. Transformations use `pyproj` with longitude/easting as X and
latitude/northing as Y. GeoJSON includes the named CRS member expected by
Member 3's existing proximity API. The water-pipe features contain
`pipe_id`, `diameter_m`, `material`, and `pressure_zone`; missing material or
zone values are represented as null and are listed in
`geospatial_validation.json`.

`hydraulic_pressure_spatial.csv` contains one row per junction and simulation
report timestamp. It preserves actual pressure head in metres and separately
calculates `pressure_bar = pressure_head_m * 0.0980665`. Pressure remains
associated with its junction ID. The exporter only adds a pressure-zone ID
when explicitly configured; it does not assign a junction pressure to a pipe.
Missing source pressures are left blank in CSV and carry an explicit
`pressure_status`.

```python
from water_distribution_module import (
    build_network,
    export_geospatial_data,
    load_geospatial_config,
    load_simulation_result,
)

simulation = load_simulation_result(
    "water_distribution_module/outputs/baseline/baseline_simulation.json"
)
export_geospatial_data(
    build_network(),
    simulation,
    load_geospatial_config(),
    "water_distribution_module/outputs/geospatial",
)
```

The export writes `water_network.geojson`, `junctions.geojson`,
`network_assets.geojson`, `hydraulic_pressure_spatial.csv`,
`geospatial_metadata.json`, and `geospatial_validation.json`; it will not
overwrite existing files. The default network still lacks real GIS coordinates,
pipe material, pressure zones, and DMA boundaries, so its empty geometry
collections must not be sent to Member 3 as spatial input. Once real, complete
geospatial inputs are supplied, the pipe FeatureCollection follows the
existing Member 3 schema and its CRS convention. Member 3's current sewer INP
also uses schematic `Units None` coordinates, so both networks must have
authoritative georeferenced inputs before real proximity distances can be
calculated. For cross-contamination assessment, a consumer must join the
junction pressure rows to its sewer/pipe context using an explicit zone or
asset-mapping rule before sending `water_pressure_bar`; this module does not
assign junction pressures to pipes. The GIS tests use only explicit synthetic
test fixtures and do not write those coordinates into production configuration.

## Shared backend ingestion

`integration.py` adapts Phase 2 hydraulic records, optional Phase 3 sensor
observations, and Phase 4 fault runs to Member 4's existing
`POST /api/v1/ingestion/scenarios`, `/readings`, and `/events` endpoints. It
does not create another API or database. `ingest_simulation()` accepts either a
Phase 2 result object or its JSON export. Configure the shared backend URL and
provide the data classification from the network configuration; classification
cannot be inferred from an EPANET result alone:

```python
from water_distribution_module import (
    IntegrationService,
    load_network_config,
)

network_config = load_network_config()
ingestion = IntegrationService(
    "http://127.0.0.1:8000",
    data_classification=network_config.data_classification,
    calibration_reference=network_config.calibration_reference,
    timeout_seconds=10,
    max_retries=2,
)
report = ingestion.ingest_simulation(simulation, sensors=sensor_results)
if report.failed_count:
    print(report.to_dict())
```

`ingest_fault_scenario(run)` submits its scenario, hydraulic records, virtual
sensor observations, and simulated fault event. `ingest_fault_batch(batch)`
also submits the baseline run and returns a combined report. Callers must inspect
`failed_count` and retain/report failures; non-successful records are not
silently discarded. Retries are limited to transport errors, HTTP 408/429, and
HTTP 5xx responses. Backend 409 conflicts are reported as failures.

Hydraulic metrics are stored as `{value, unit}` objects in the flexible
`metrics` JSON field, with input model and simulation provenance alongside
them. Sensor metrics preserve ground truth, observed value, noise/drift,
sensor and quality statuses, seeds, and units. Since the backend's top-level
quality enum is narrower than Phase 3's, `noisy` and `failed` map to `suspect`;
the original Phase 3 quality status remains in the metric payload. Sensor
metadata and quality summaries are included with scenario metadata.

Scenario names are namespaced by network ID because the backend upserts by
`(domain, name)`. Deterministic idempotency keys identify readings and events;
identical repeats within one client instance are reported as local duplicates.
The backend returns the same success response for a newly inserted record and
an identical replay, so a replay from a separate client instance cannot be
distinguished from a new submission by this API. Conflicting idempotency-key
payloads are reported as failures, including backend 409 responses.

Fault events are marked `informational`, `resolved`, and explicitly labelled
as simulated in their details and disclaimer. They must not be interpreted as
observed operational incidents. The existing ingestion schemas have no
first-class synthetic-data or simulation-provenance columns; those values are
preserved in scenario `metadata_json`, reading `metrics`, and event `details`
without changing shared contracts.
