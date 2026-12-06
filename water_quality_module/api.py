"""FastAPI router for Member 2; include it in Member 4's application."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

import wntr
from fastapi import APIRouter, HTTPException, Query

from water_quality_module.config import (
    find_scenario,
    load_config,
)
from water_quality_module.pipeline import DEFAULT_OUTPUT_DIR, write_scenario_outputs
from water_quality_module.runner import run_scenario
from water_quality_module.schemas import ScenarioOutput

router = APIRouter(prefix="/api/v1/quality", tags=["Member 2 - Water Quality"])


def _read_scenario(scenario_id: str, output_dir: Path = DEFAULT_OUTPUT_DIR) -> ScenarioOutput:
    config = load_config()
    try:
        find_scenario(config, scenario_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    output_path = output_dir / scenario_id / "scenario.json"
    if not output_path.is_file():
        raise HTTPException(
            status_code=404,
            detail=f"Scenario output '{scenario_id}' is not generated; run it first.",
        )
    return ScenarioOutput.model_validate_json(output_path.read_text(encoding="utf-8"))


def _utc_filter(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None or value.utcoffset() is None:
        raise HTTPException(status_code=422, detail="Time filters must include a UTC offset.")
    return value.astimezone(UTC)


@router.get("/health")
def quality_health() -> dict[str, str | list[str]]:
    config = load_config()
    return {
        "module": "BluePulse Member 2 - Water Quality",
        "status": "ready",
        "wntr_version": wntr.__version__,
        "network_id": config.network.network_id,
        "configured_scenarios": [item.scenario_id for item in config.scenarios],
    }


@router.get("/scenarios")
def list_scenarios() -> list[dict[str, object]]:
    config = load_config()
    return [item.model_dump(mode="json") for item in config.scenarios]


@router.post("/scenarios/{scenario_id}/run", response_model=ScenarioOutput)
def run_quality_scenario(scenario_id: str) -> ScenarioOutput:
    config = load_config()
    try:
        find_scenario(config, scenario_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    output = run_scenario(scenario_id, config=config)
    write_scenario_outputs(output)
    return output


@router.get("/measurements")
def get_measurements(
    scenario_id: str = Query(min_length=1),
    location_id: str | None = None,
    measurement_type: Literal[
        "chlorine_residual", "water_age", "simulated_contaminant_tracer"
    ]
    | None = None,
    start_time: datetime | None = None,
    end_time: datetime | None = None,
    limit: int = Query(default=100, ge=1, le=5_000),
    offset: int = Query(default=0, ge=0),
) -> dict[str, object]:
    output = _read_scenario(scenario_id)
    start = _utc_filter(start_time)
    end = _utc_filter(end_time)
    if start is not None and end is not None and start > end:
        raise HTTPException(status_code=422, detail="start_time must not be after end_time.")
    rows = [
        item
        for item in output.measurements
        if (location_id is None or item.location_id == location_id)
        and (measurement_type is None or item.measurement_type == measurement_type)
        and (start is None or item.timestamp >= start)
        and (end is None or item.timestamp <= end)
    ]
    return {
        "scenario_id": scenario_id,
        "total": len(rows),
        "limit": limit,
        "offset": offset,
        "items": [item.model_dump(mode="json") for item in rows[offset : offset + limit]],
    }


@router.get("/scenarios/{scenario_id}/water-age")
def get_water_age_summary(scenario_id: str) -> dict[str, object]:
    output = _read_scenario(scenario_id)
    return {
        "scenario_id": scenario_id,
        "threshold_hours": output.water_age_summary[0].threshold_hours,
        "items": [item.model_dump(mode="json") for item in output.water_age_summary],
        "chlorine_age_association": output.chlorine_age_association,
    }


@router.get("/alerts")
def get_alerts(
    scenario_id: str = Query(min_length=1),
    location_id: str | None = None,
    detection_method: Literal["threshold", "rolling_zscore"] | None = None,
    limit: int = Query(default=100, ge=1, le=5_000),
    offset: int = Query(default=0, ge=0),
) -> dict[str, object]:
    output = _read_scenario(scenario_id)
    rows = [
        item
        for item in output.alerts
        if (location_id is None or item.location_id == location_id)
        and (detection_method is None or item.detection_method == detection_method)
    ]
    return {
        "scenario_id": scenario_id,
        "total": len(rows),
        "limit": limit,
        "offset": offset,
        "items": [item.model_dump(mode="json") for item in rows[offset : offset + limit]],
    }
