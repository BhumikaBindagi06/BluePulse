"""Unit conversions at the WNTR/EPANET output and configuration boundary."""

from __future__ import annotations

import math


def _finite(value: float, name: str) -> float:
    numeric = float(value)
    if not math.isfinite(numeric):
        raise ValueError(f"{name} must be finite")
    return numeric


def mg_l_to_kg_m3(value: float) -> float:
    """Convert milligrams per litre to kilograms per cubic metre."""
    return _finite(value, "concentration") * 1e-3


def kg_m3_to_mg_l(value: float) -> float:
    """Convert kilograms per cubic metre to milligrams per litre."""
    return _finite(value, "concentration") * 1e3


def per_day_to_per_second(value: float) -> float:
    """Convert a signed first-order reaction coefficient from day⁻¹ to second⁻¹."""
    return _finite(value, "reaction coefficient") / 86_400.0


def seconds_to_hours(value: float) -> float:
    """Convert seconds to hours."""
    return _finite(value, "time") / 3_600.0
