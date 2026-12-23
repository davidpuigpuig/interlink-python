"""Propagate a set of satellites and find every pair's visibility windows."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import numpy as np
from sgp4.api import SGP4_ERRORS, SatrecArray

from .elements import Satellite
from .visibility import Window, clearance_km, windows

MAX_SATELLITES = 150
MAX_STEPS = 10_001
MAX_SAMPLES = 400_000  # satellites x steps, keeps the page responsive
STALE_DAYS = 14


class SimulationError(ValueError):
    """The simulation cannot run as asked. The message is written for the user."""


@dataclass(frozen=True)
class Simulation:
    satellites: list[Satellite]
    start: datetime
    times_s: np.ndarray            # (steps,)
    positions_km: np.ndarray       # (satellites, steps, 3), inertial TEME frame
    margin_km: float
    pair_windows: dict[tuple[int, int], list[Window]]  # keys have i < j

    def windows_between(self, a: int, b: int) -> list[Window]:
        return self.pair_windows[(min(a, b), max(a, b))]

    def clearance_between(self, a: int, b: int) -> np.ndarray:
        return clearance_km(self.positions_km[a], self.positions_km[b], self.margin_km)

    def stale_satellites(self) -> list[tuple[str, float]]:
        """Satellites whose elements are too old, or too new, to trust for this start time."""
        ages = [(s.name, (self.start - s.epoch) / timedelta(days=1)) for s in self.satellites]
        return [(name, age) for name, age in ages if abs(age) > STALE_DAYS]


def julian_date(when: datetime) -> tuple[float, float]:
    since = when - datetime(1970, 1, 1, tzinfo=timezone.utc)
    return 2440587.5 + since.days, since.seconds / 86400 + since.microseconds / 86400e6


def propagate(satellites: list[Satellite], start: datetime, times_s: np.ndarray) -> np.ndarray:
    whole, fraction = julian_date(start)
    jd = np.full(times_s.shape, whole)
    # SatrecArray takes absolute dates, so each satellite runs from its own TLE epoch.
    errors, positions, _ = SatrecArray([s.satrec for s in satellites]).sgp4(jd, fraction + times_s / 86400)
    failed = [
        f"{satellites[i].name} ({SGP4_ERRORS[int(errors[i][errors[i] != 0][0])]})"
        for i in np.flatnonzero(errors.any(axis=1))
    ]
    if failed:
        raise SimulationError(f"SGP4 cannot propagate {', '.join(failed)}. Remove it or use newer elements.")
    return positions


def simulate(satellites: list[Satellite], start: datetime, hours: float, step_s: float, margin_km: float) -> Simulation:
    if start.tzinfo is None:
        raise SimulationError("The start time needs a time zone.")
    if not 2 <= len(satellites) <= MAX_SATELLITES:
        raise SimulationError(f"Select between 2 and {MAX_SATELLITES} satellites, you have {len(satellites)}.")
    if not (hours > 0 and step_s > 0 and margin_km >= 0):
        raise SimulationError("Duration and step must be above zero, and the margin cannot be negative.")
    steps = round(hours * 3600 / step_s) + 1
    if steps < 2 or steps > MAX_STEPS or steps * len(satellites) > MAX_SAMPLES:
        raise SimulationError(f"{steps:,} time steps for {len(satellites)} satellites is out of range. Change the step or the duration.")

    times_s = np.arange(steps) * float(step_s)
    positions = propagate(satellites, start, times_s)
    pair_windows = {}
    for i in range(len(satellites) - 1):
        clearances = clearance_km(positions[i], positions[i + 1:], margin_km)
        for offset, clearance in enumerate(clearances):
            pair_windows[(i, i + 1 + offset)] = windows(times_s, clearance)
    return Simulation(satellites, start, times_s, positions, margin_km, pair_windows)
