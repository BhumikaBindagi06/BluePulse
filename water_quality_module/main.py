"""Command-line runner for the standalone Member 2 water-quality module."""

from __future__ import annotations

import argparse
from pathlib import Path

from water_quality_module.config import load_config
from water_quality_module.pipeline import (
    DEFAULT_OUTPUT_DIR,
    export_json_schemas,
    write_scenario_outputs,
)
from water_quality_module.runner import run_scenario


def main() -> None:
    parser = argparse.ArgumentParser(description="Run BluePulse water-quality scenarios.")
    parser.add_argument(
        "--scenario",
        default="all",
        help="Scenario ID or 'all' (default: all configured scenarios).",
    )
    parser.add_argument("--config", type=Path, help="Optional JSON config path.")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DEFAULT_OUTPUT_DIR,
        help="Directory for generated scenario outputs.",
    )
    parser.add_argument(
        "--export-schemas",
        action="store_true",
        help="Also generate the Pydantic JSON Schemas.",
    )
    args = parser.parse_args()

    config = load_config(args.config)
    if args.export_schemas:
        for path in export_json_schemas():
            print(f"Wrote {path}")
    scenario_ids = (
        [item.scenario_id for item in config.scenarios]
        if args.scenario == "all"
        else [args.scenario]
    )
    for scenario_id in scenario_ids:
        output = run_scenario(scenario_id, config=config)
        output_path = write_scenario_outputs(output, args.output_dir)
        print(
            f"{scenario_id}: {len(output.measurements)} measurements, "
            f"{len(output.alerts)} alert episodes; outputs: {output_path}"
        )


if __name__ == "__main__":
    main()
