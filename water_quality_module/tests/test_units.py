from __future__ import annotations

import math
from collections.abc import Callable

import pytest

from water_quality_module.units import (
    kg_m3_to_mg_l,
    mg_l_to_kg_m3,
    per_day_to_per_second,
    seconds_to_hours,
)


def test_concentration_conversions_round_trip() -> None:
    assert mg_l_to_kg_m3(1.0) == pytest.approx(0.001)
    assert kg_m3_to_mg_l(0.001) == pytest.approx(1.0)
    assert kg_m3_to_mg_l(mg_l_to_kg_m3(0.73)) == pytest.approx(0.73)


def test_rate_and_time_conversions() -> None:
    assert per_day_to_per_second(1.0) == pytest.approx(1.0 / 86_400.0)
    assert per_day_to_per_second(-0.5) == pytest.approx(-0.5 / 86_400.0)
    assert seconds_to_hours(7_200.0) == pytest.approx(2.0)


@pytest.mark.parametrize(
    "converter",
    [mg_l_to_kg_m3, kg_m3_to_mg_l, per_day_to_per_second, seconds_to_hours],
)
def test_conversions_reject_non_finite_values(
    converter: Callable[[float], float],
) -> None:
    with pytest.raises(ValueError, match="must be finite"):
        converter(math.inf)
