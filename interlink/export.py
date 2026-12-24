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
    "x1_km", "y1_km", "z1_km", "x2_km", "y2_km", "z2_km", "distance_km", "clearance_km", "in_sight", "elevation_deg",
]


def steps_csv(simulation: Simulation, pairs: list[tuple[int, int]]) -> str:
    """One row per pair and time step. Positions are in the inertial TEME frame.
    A link with the ground has an elevation instead of a clearance."""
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
    all_names = simulation.names
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(STEP_COLUMNS)
    for a, b in pairs:
        names = all_names[a], all_names[b]
        distances = np.linalg.norm(simulation.positions_km[a] - simulation.positions_km[b], axis=-1).tolist()
        qualities, with_ground = simulation.quality_between(a, b), simulation.is_pin(a) or simulation.is_pin(b)
        writer.writerows(
            (*time, *names, *place_a, *place_b, f"{distance:.3f}", "" if with_ground else f"{quality:.3f}", int(quality > 0),
             f"{quality + simulation.min_elevation_deg:.3f}" if with_ground else "")
            for time, place_a, place_b, distance, quality in zip(times, places[a], places[b], distances, qualities.tolist())
        )
    return out.getvalue()
