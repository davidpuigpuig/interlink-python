"""Points on the ground: where the turning Earth takes them, and how high they see a satellite."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

import numpy as np

from .earth import ROTATION_RAD_PER_S, sidereal_angle

# WGS84, the Earth of maps and GPS. A sphere would tilt the horizon by up to 0.19 degrees.
EQUATOR_KM = 6378.137
POLE_KM = 6356.752314245
_FLATTENING2 = (POLE_KM / EQUATOR_KM) ** 2


@dataclass(frozen=True)
class Pin:
    """A point at sea level. Degrees, north and east positive."""

    name: str
    lat: float
    lon: float


def pin_positions_km(pin: Pin, start: datetime, times_s: np.ndarray) -> np.ndarray:
    """(steps, 3) in the inertial frame of the satellites (TEME), which only turns with respect to the ground."""
    lat = np.radians(pin.lat)
    curvature = EQUATOR_KM / np.sqrt(1 - (1 - _FLATTENING2) * np.sin(lat) ** 2)
    angle = sidereal_angle(start) + np.radians(pin.lon) + ROTATION_RAD_PER_S * times_s
    across = curvature * np.cos(lat)
    return np.stack([across * np.cos(angle), across * np.sin(angle), np.full(len(times_s), _FLATTENING2 * curvature * np.sin(lat))], axis=-1)


def elevation_deg(ground: np.ndarray, satellite: np.ndarray) -> np.ndarray:
    """Angle of a satellite above the horizon of a point at sea level. Both in the inertial frame."""
    up = ground / np.array([1, 1, _FLATTENING2])  # perpendicular to the ellipsoid
    toward = satellite - ground
    sine = np.einsum("...k,...k", up, toward) / (np.linalg.norm(up, axis=-1) * np.linalg.norm(toward, axis=-1))
    return np.degrees(np.arcsin(np.clip(sine, -1, 1)))
