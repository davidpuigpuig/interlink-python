"""Propagate a set of satellites and find every pair's visibility windows."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone

import numpy as np
from sgp4.api import SGP4_ERRORS, SatrecArray

from .elements import Satellite
from .visibility import EARTH_RADIUS_KM, Window, clearance_km, windows

ALL_PAIRS_LIMIT = 150  # satellites. Beyond this, a simulation is large: windows are calculated from one satellite at a time
MAX_STEPS = 10_001
MAX_SAMPLES = 400_000  # satellites x steps, keeps the page responsive
MAX_LARGE_SAMPLES = 10_000_000  # 120 MB of positions
CHUNK = 1000  # satellites per step of a large calculation, to limit memory
STALE_DAYS = 3
DECAYED = "it would have come down by this date"
LOWEST_KM = 100  # no satellite stays in orbit below this height
PROBE_RATIO = 1.5


class SimulationError(ValueError):
    """The simulation cannot run as asked. The message is written for the user."""


@dataclass(frozen=True)
class Excluded:
    """A satellite left out of a simulation, because it has no real position in that period."""

    index: int  # in the request
    reason: str
    decayed: bool


@dataclass(frozen=True)
class Simulation:
    satellites: list[Satellite]
    start: datetime
    times_s: np.ndarray            # (steps,)
    positions_km: np.ndarray       # (satellites, steps, 3), inertial TEME frame
    margin_km: float
    pair_windows: dict[tuple[int, int], list[Window]] | None  # keys have i < j. None in a large simulation
    excluded: tuple[Excluded, ...] = ()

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


def _problem(satellite: Satellite, start: datetime) -> str | None:
    """Look for a fall between the epoch and the start. Past it, SGP4 can bring a satellite back in an orbit that is not real.

    It stays down for much longer than the gap between two looks, each 1.5 times further from the epoch than the last.
    """
    minutes, found = (start - satellite.epoch) / timedelta(minutes=1), None
    while abs(minutes) > 60:
        error, position, _ = satellite.satrec.sgp4_tsince(minutes)
        problem = _describe(error, np.hypot(np.hypot(position[0], position[1]), position[2]), minutes)
        if problem == DECAYED:
            return problem
        found = found or problem
        minutes /= PROBE_RATIO
    return found


def _describe(error: int, radius_km: float, minutes: float) -> str | None:
    """What is wrong with a place that SGP4 gives some minutes from the epoch, if anything."""
    if error not in (0, 6):
        return SGP4_ERRORS[error]
    if error == 0 and radius_km > EARTH_RADIUS_KM + LOWEST_KM:
        return None
    return DECAYED if minutes > 0 else "the orbit data is too far from this date"


def _propagate(satellites: list[Satellite], start: datetime, times_s: np.ndarray) -> tuple[np.ndarray, dict[int, Excluded]]:
    """Positions, and by index the satellites that have no real position at some moment."""
    whole, fraction = julian_date(start)
    jd = np.full(times_s.shape, whole)
    # SatrecArray takes absolute dates, so each satellite runs from its own TLE epoch.
    errors, positions, _ = SatrecArray([s.satrec for s in satellites]).sgp4(jd, fraction + times_s / 86400)
    radii = np.linalg.norm(positions, axis=-1)
    wrong, excluded = (errors != 0) | ~(radii > EARTH_RADIUS_KM + LOWEST_KM), {}
    for i, satellite in enumerate(satellites):
        problem = _problem(satellite, start)
        if not problem and wrong[i].any():
            k = int(np.argmax(wrong[i]))
            problem = _describe(int(errors[i, k]), radii[i, k], (start - satellite.epoch) / timedelta(minutes=1) + times_s[k] / 60)
        if problem:
            excluded[i] = Excluded(i, f"{satellite.name} ({problem})", problem == DECAYED)
    return positions, excluded


def _check_enough(kept: Sequence, excluded: Iterable[Excluded]) -> None:
    if len(kept) >= 2:
        return
    if all(each.decayed for each in excluded):
        raise SimulationError("Too few of these satellites would still be in orbit on this date. Choose a date closer to their orbit data.")
    raise SimulationError("The positions of these satellites cannot be worked out from their orbit data. Use newer data.")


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
    """Every pair. Satellites without a real position in the period are left out, and `excluded` says which and why."""
    if not 2 <= len(satellites) <= ALL_PAIRS_LIMIT:
        raise SimulationError(f"Select between 2 and {ALL_PAIRS_LIMIT} satellites, you have {len(satellites)}.")
    times_s = _times(satellites, start, hours, step_s, margin_km, MAX_SAMPLES)
    positions, failed = _propagate(satellites, start, times_s)
    kept = [i for i in range(len(satellites)) if i not in failed]
    _check_enough(kept, failed.values())
    satellites, positions = [satellites[i] for i in kept], positions[kept]
    pair_windows = {}
    for i in range(len(satellites) - 1):
        clearances = clearance_km(positions[i], positions[i + 1:], margin_km)
        for offset, clearance in enumerate(clearances):
            pair_windows[(i, i + 1 + offset)] = windows(times_s, clearance)
    return Simulation(satellites, start, times_s, positions, margin_km, pair_windows, tuple(failed.values()))


def simulate_large(satellites: list[Satellite], start: datetime, hours: float, step_s: float, margin_km: float) -> Simulation:
    """Positions only, for thousands of satellites. Leaves out the same ones as simulate."""
    times_s = _times(satellites, start, hours, step_s, margin_km, MAX_LARGE_SAMPLES)
    parts, kept, excluded = [], [], []
    for first in range(0, len(satellites), CHUNK):
        chunk = satellites[first:first + CHUNK]
        positions, failed = _propagate(chunk, start, times_s)
        good = [i for i in range(len(chunk)) if i not in failed]
        parts.append(positions[good].astype(np.float32))
        kept += [chunk[i] for i in good]
        excluded += [replace(each, index=first + i) for i, each in failed.items()]
    _check_enough(kept, excluded)
    return Simulation(kept, start, times_s, np.concatenate(parts), margin_km, None, tuple(excluded))
