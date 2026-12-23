"""CSV of every time step of some pairs, for Excel, Power BI or pandas."""

from __future__ import annotations

import csv
import io
from datetime import timedelta, timezone

import numpy as np

from .simulation import Simulation, SimulationError

MAX_ROWS = 1_000_000  # Excel opens up to 1,048,576
STEP_COLUMNS = [
    "time_utc", "elapsed_s", "satellite_1", "satellite_2",
    "x1_km", "y1_km", "z1_km", "x2_km", "y2_km", "z2_km", "distance_km", "clearance_km", "in_sight",
]


def steps_csv(simulation: Simulation, pairs: list[tuple[int, int]]) -> str:
    """One row per pair and time step. Positions are in the inertial TEME frame."""
    total = len(pairs) * len(simulation.times_s)
    if total > MAX_ROWS:
        raise SimulationError(
            f"Every step of {len(pairs):,} pairs is {total:,} rows, and the limit is {MAX_ROWS:,}. "
            "Use fewer satellites, fewer hours or a longer step."
        )
    start = simulation.start.astimezone(timezone.utc)
    times = [((start + timedelta(seconds=t)).strftime("%Y-%m-%dT%H:%M:%SZ"), f"{t:.3f}") for t in simulation.times_s.tolist()]
    places = {
        i: [[f"{value:.3f}" for value in position] for position in simulation.positions_km[i].tolist()]
        for i in {i for pair in pairs for i in pair}
    }
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(STEP_COLUMNS)
    for a, b in pairs:
        names = simulation.satellites[a].name, simulation.satellites[b].name
        distances = np.linalg.norm(simulation.positions_km[a] - simulation.positions_km[b], axis=-1).tolist()
        clearances = simulation.clearance_between(a, b).tolist()
        writer.writerows(
            (*time, *names, *place_a, *place_b, f"{distance:.3f}", f"{clearance:.3f}", int(clearance > 0))
            for time, place_a, place_b, distance, clearance in zip(times, places[a], places[b], distances, clearances)
        )
    return out.getvalue()
