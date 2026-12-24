"""Parts of one station, such as Zarya and Poisk. CelesTrak lists each one with its own orbit, and they differ by some metres."""

from __future__ import annotations

import math
from datetime import timedelta

from .elements import Satellite
from .simulation import Simulation

TOGETHER_KM = 5
TOGETHER_KM_S = 0.01


def _are_docked(one: Satellite, other: Satellite) -> bool:
    """Whether two satellites are at the same place and move together when the newer of their orbits was measured.

    Not at the time of the simulation, because far from it even two orbits of the same station drift apart.
    """
    at = max(one.epoch, other.epoch)
    (error, p, v), (other_error, q, w) = (each.satrec.sgp4_tsince((at - each.epoch) / timedelta(minutes=1)) for each in (one, other))
    return not error and not other_error and math.dist(p, q) < TOGETHER_KM and math.dist(v, w) < TOGETHER_KM_S


def docked_to(simulation: Simulation, *ends: int) -> set[int]:
    """Satellites docked to an end of a route. They take no part in it: passing through them would win a few ms that are not real."""
    crafts = [simulation.satellites[end] for end in ends if not simulation.is_pin(end)]
    return {i for i, satellite in enumerate(simulation.satellites) if any(_are_docked(satellite, craft) for craft in crafts)} - set(ends)
