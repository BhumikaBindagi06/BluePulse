"""Generate versioned baseline, sensor, and fault outputs for the four-zone demo."""

from __future__ import annotations

import tempfile
from pathlib import Path

from water_distribution_module.faults import (
    export_fault_scenarios,
    load_fault_scenario_config,
    run_fault_scenarios,
)
from water_distribution_module.network import (
    build_network,
    load_network_config,
    write_inp,
)
from water_distribution_module.sensors import (
    export_sensor_results,
    load_sensor_config,
    run_virtual_sensors,
)
from water_distribution_module.simulation import (
    SimulationConfig,
    export_results,
    run_hydraulic_simulation,
)


def generate_demo_outputs(output_root: Path | None = None) -> Path:
    """Write all committed demo outputs to a new versioned directory."""
    destination = (
        output_root
        if output_root is not None
        else Path(__file__).resolve().parent / "outputs" / "four_zone_v1_1"
    )
    destination = destination.resolve()
    if destination.exists():
        raise FileExistsError(f"Refusing to overwrite demo output directory: {destination}")

    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(
        prefix=f".{destination.name}-",
        dir=destination.parent,
    ) as temporary_directory:
        staging = Path(temporary_directory)
        network_config = load_network_config()
        sensor_config = load_sensor_config()
        scenario_config = load_fault_scenario_config()
        baseline_dir = staging / "baseline"
        baseline_dir.mkdir()
        inp_path = write_inp(build_network(network_config), baseline_dir / "network.inp")
        baseline = run_hydraulic_simulation(
            inp_path,
            SimulationConfig(
                network_id=network_config.network_id,
                model_version=network_config.model_version,
                scenario_id="baseline",
                start_time=scenario_config.simulation_start,
            ),
        )
        export_results(
            baseline,
            baseline_dir / "baseline_simulation.json",
            baseline_dir / "baseline_simulation.csv",
        )
        export_sensor_results(
            run_virtual_sensors(baseline, sensor_config),
            baseline_dir / "sensor_readings.csv",
            baseline_dir / "sensor_metadata.json",
            baseline_dir / "sensor_quality_summary.json",
        )
        batch = run_fault_scenarios(inp_path, scenario_config, sensor_config)
        export_fault_scenarios(batch, staging / "fault_scenarios")
        staging.rename(destination)
    return destination


if __name__ == "__main__":
    print(generate_demo_outputs())
