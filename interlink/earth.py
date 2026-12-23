"""Earth rotation and Sun direction, used to draw the globe."""

from __future__ import annotations

from datetime import datetime
from math import asin, atan2, cos, radians, sin

from .simulation import julian_date

ROTATION_RAD_PER_S = 7.292115855e-5


def _days_since_j2000(when: datetime) -> float:
    whole, fraction = julian_date(when)
    return whole - 2451545.0 + fraction


def sidereal_angle(when: datetime) -> float:
    """Greenwich mean sidereal time [rad]."""
    return radians((280.46061837 + 360.98564736629 * _days_since_j2000(when)) % 360)


def sun_direction(when: datetime) -> list[float]:
    """Unit vector to the Sun in the inertial frame (Astronomical Almanac, about 0.01 deg)."""
    n = _days_since_j2000(when)
    anomaly = radians(357.528 + 0.9856003 * n)
    longitude = radians(280.460 + 0.9856474 * n + 1.915 * sin(anomaly) + 0.020 * sin(2 * anomaly))
    tilt = radians(23.439 - 4e-7 * n)
    declination = asin(sin(tilt) * sin(longitude))
    ascension = atan2(cos(tilt) * sin(longitude), cos(longitude))
    return [cos(declination) * cos(ascension), cos(declination) * sin(ascension), sin(declination)]
