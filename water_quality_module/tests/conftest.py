from __future__ import annotations

import pytest

from water_quality_module.config import ModuleConfig, load_config
from water_quality_module.runner import run_scenario
from water_quality_module.schemas import ScenarioOutput


@pytest.fixture(scope="session")
def module_config() -> ModuleConfig:
    return load_config()


@pytest.fixture(scope="session")
def scenario_outputs(module_config: ModuleConfig) -> dict[str, ScenarioOutput]:
    scenario_ids = [item.scenario_id for item in module_config.scenarios]
    return {
        scenario_id: run_scenario(scenario_id, config=module_config)
        for scenario_id in scenario_ids
    }
