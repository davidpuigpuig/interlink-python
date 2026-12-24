"""Propagate a set of satellites and find every pair's visibility windows."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import numpy as np
from sgp4.api import SGP4_ERRORS, SatrecArray

from .elements import Satellite
from .visibility import Window, clearance_km, windows

ALL_PAIRS_LIMIT = 150  # satellites. Beyond this, a simulation is large: windows are calculated from one satellite at a time
MAX_STEPS = 10_001
MAX_SAMPLES = 400_000  # satellites x steps, keeps the page responsive
MAX_LARGE_SAMPLES = 10_000_000  # 120 MB of positions
CHUNK = 1000  # satellites per step of a large calculation, to limit memory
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
    pair_windows: dict[tuple[int, int], list[Window]] | None  # keys have i < j. None in a large simulation
    excluded: tuple[tuple[int, str], ...] = ()  # left out of a large simulation: number in the request, and why

    def windows_between(self, a: int, b: int) -> list[Window]:
        return self.pair_windows[(min(a, b), max(a, b))]

    def clearance_between(self, a: int, b: int) -> np.ndarray:
        return clearance_km(self.positions_km[a], self.positions_km[b], self.margin_km)

    def distances_km(self, a: int, others: np.ndarray | int, seconds: np.ndarray | float) -> np.ndarray:
        """Distance from satellite a to others, each at its own time of the simulation, on straight lines between steps."""
        steps = np.asarray(seconds) / self.times_s[1]
        k = np.minimum(len(self.times_s) - 2, np.floor(steps)).astype(int)
        gaps = [self.positions_km[a, at].astype(float) - self.positions_km[others, at] for at in (k, k + 1)]
        part = (steps - k)[..., None]
        return np.linalg.norm(gaps[0] * (1 - part) + gaps[1] * part, axis=-1)

    def windows_from(self, a: int) -> list[list[Window]]:
        """Windows from satellite a to each satellite, by index. Its own entry is empty."""
        found = []
        for first in range(0, len(self.satellites), CHUNK):
            clearances = clearance_km(self.positions_km[a], self.positions_km[first:first + CHUNK], self.margin_km)
            found += [windows(self.times_s, clearance) for clearance in clearances]
        found[a] = []
        return found

    def stale_satellites(self) -> list[tuple[str, float]]:
        """Satellites whose elements are too old, or too new, to trust for this start time."""
        ages = [(s.name, (self.start - s.epoch) / timedelta(days=1)) for s in self.satellites]
        return [(name, age) for name, age in ages if abs(age) > STALE_DAYS]


def julian_date(when: datetime) -> tuple[float, float]:
    since = when - datetime(1970, 1, 1, tzinfo=timezone.utc)
    return 2440587.5 + since.days, since.seconds / 86400 + since.microseconds / 86400e6


def _sgp4(satellites: list[Satellite], start: datetime, times_s: np.ndarray) -> tuple[np.ndarray, dict[int, str]]:
    """Positions, and why SGP4 failed for each satellite that did, by index."""
    whole, fraction = julian_date(start)
    jd = np.full(times_s.shape, whole)
    # SatrecArray takes absolute dates, so each satellite runs from its own TLE epoch.
    errors, positions, _ = SatrecArray([s.satrec for s in satellites]).sgp4(jd, fraction + times_s / 86400)
    return positions, {
        int(i): f"{satellites[i].name} ({SGP4_ERRORS[int(errors[i][errors[i] != 0][0])]})"
        for i in np.flatnonzero(errors.any(axis=1))
    }


def propagate(satellites: list[Satellite], start: datetime, times_s: np.ndarray) -> np.ndarray:
    positions, failed = _sgp4(satellites, start, times_s)
    if failed:
        raise SimulationError(f"These positions cannot be worked out from the orbit data: {', '.join(satellites[i].name for i in failed)}. Remove them or use newer data.")
    return positions


def _times(satellites: list[Satellite], start: datetime, hours: float, step_s: float, margin_km: float, max_samples: int) -> np.ndarray:
    if start.tzinfo is None:
        raise SimulationError("The start time needs a time zone.")
    if not (hours > 0 and step_s > 0 and margin_km >= 0):
        raise SimulationError("Duration and step must be above zero, and the margin cannot be negative.")
    steps = round(hours * 3600 / step_s) + 1
    if steps < 2 or steps > MAX_STEPS or steps * len(satellites) > max_samples:
        raise SimulationError(f"{steps:,} time steps for {len(satellites):,} satellites is out of range. Change the step or the duration.")

    return np.arange(steps) * float(step_s)


def simulate(satellites: list[Satellite], start: datetime, hours: float, step_s: float, margin_km: float) -> Simulation:
    if not 2 <= len(satellites) <= ALL_PAIRS_LIMIT:
        raise SimulationError(f"Select between 2 and {ALL_PAIRS_LIMIT} satellites, you have {len(satellites)}.")
    times_s = _times(satellites, start, hours, step_s, margin_km, MAX_SAMPLES)
    positions = propagate(satellites, start, times_s)
    pair_windows = {}
    for i in range(len(satellites) - 1):
        clearances = clearance_km(positions[i], positions[i + 1:], margin_km)
        for offset, clearance in enumerate(clearances):
            pair_windows[(i, i + 1 + offset)] = windows(times_s, clearance)
    return Simulation(satellites, start, times_s, positions, margin_km, pair_windows)


def simulate_large(satellites: list[Satellite], start: datetime, hours: float, step_s: float, margin_km: float) -> Simulation:
    """Positions only, for thousands of satellites. Those that SGP4 cannot propagate are left out, and `excluded` says which and why."""
    times_s = _times(satellites, start, hours, step_s, margin_km, MAX_LARGE_SAMPLES)
    parts, kept, excluded = [], [], []
    for first in range(0, len(satellites), CHUNK):
        chunk = satellites[first:first + CHUNK]
        positions, failed = _sgp4(chunk, start, times_s)
        good = [i for i in range(len(chunk)) if i not in failed]
        parts.append(positions[good].astype(np.float32))
        kept += [chunk[i] for i in good]
        excluded += [(first + i, reason) for i, reason in failed.items()]
    if len(kept) < 2:
        raise SimulationError("The positions of these satellites cannot be worked out from their orbit data. Use newer data.")
    return Simulation(kept, start, times_s, np.concatenate(parts), margin_km, None, tuple(excluded))
