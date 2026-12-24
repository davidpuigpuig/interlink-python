"""Links of a simulation of any size, looked for while searching a route: when two ends meet, for long enough to pass the message."""

from __future__ import annotations

import math

import numpy as np

from .ground import EQUATOR_KM, POLE_KM
from .routing import LIGHT_KM_S
from .simulation import CHUNK, Simulation
from .visibility import windows

MAX_CELLS = 1_000_000  # satellites x steps examined at once, to limit memory


def _closing_per_step(positions: np.ndarray) -> float:
    """The most that the distance between two satellites can change in one step, km."""
    most = max(np.linalg.norm(np.diff(positions[i:i + CHUNK], axis=1), axis=-1).max() for i in range(0, len(positions), CHUNK))
    return 2 * float(most) * 1.01


def _ground_reach(positions: np.ndarray) -> float:
    """No satellite is seen from the ground at a longer distance, km."""
    highest = max(np.linalg.norm(positions[i:i + CHUNK], axis=-1).max() for i in range(0, len(positions), CHUNK))
    return float(np.sqrt(highest ** 2 - POLE_KM ** 2)) + EQUATOR_KM - POLE_KM


def _horizons(simulation: Simulation) -> np.ndarray:
    """How far each satellite can see before the Earth hides what is beyond, km. Two of them are never in sight at more than the sum."""
    positions, count = simulation.positions_km, len(simulation.satellites)
    highest = np.concatenate([np.linalg.norm(positions[i:min(i + CHUNK, count)], axis=-1).max(axis=1) for i in range(0, count, CHUNK)])
    return np.sqrt(np.maximum(0.0, highest.astype(float) ** 2 - POLE_KM ** 2))


def around_earth_km(places: np.ndarray, target: np.ndarray) -> np.ndarray:
    """Shortest way from each place to the target without going through the Earth. Links never cross it, so no path is shorter.

    The sphere has the polar radius, which is inside the real Earth everywhere.
    """
    places, target = places.astype(float), target.astype(float)
    r, t = (np.maximum(POLE_KM, np.linalg.norm(each, axis=-1)) for each in (places, target))
    angle = np.arccos(np.clip(places @ target / (r * t), -1, 1))
    over_ground = angle - np.arccos(POLE_KM / r) - np.arccos(POLE_KM / t)  # between the points where both horizons touch it
    around = np.sqrt(r ** 2 - POLE_KM ** 2) + np.sqrt(t ** 2 - POLE_KM ** 2) + POLE_KM * over_ground
    return np.where(over_ground <= 0, np.linalg.norm(places - target, axis=-1), around)


class Links:
    """range_km limits the links between satellites, not those with the ground."""

    def __init__(self, simulation: Simulation, transfer_s: float, range_km: float) -> None:
        self.simulation, self.transfer_s, self.range_km = simulation, transfer_s, range_km
        self.step_s, self.last_s, self.last_step = float(simulation.times_s[1]), float(simulation.times_s[-1]), len(simulation.times_s) - 1
        self.closing = _closing_per_step(simulation.positions_km)
        self.ground_reach = _ground_reach(simulation.positions_km) if simulation.pins else 0.0
        self.horizons = np.append(_horizons(simulation), np.zeros(len(simulation.positions_km) - len(simulation.satellites)))  # none for pins

    def step_at(self, time: float) -> int:
        return min(self.last_step, int(time // self.step_s))

    def reach(self, node: int, others: np.ndarray) -> np.ndarray:
        """The longest link from a node to each of the others, km."""
        with_ground = self.simulation.is_pin(node) | (others >= len(self.simulation.satellites))
        return np.where(with_ground, self.ground_reach, np.minimum(self.range_km, self.horizons[node] + self.horizons[others]))

    def arrivals(self, node: int, others: np.ndarray | int, begin: np.ndarray | float) -> np.ndarray:
        return begin + self.transfer_s + self.simulation.distances_km(node, others, begin) / LIGHT_KM_S

    def contacts(self, node: int, others: np.ndarray, ready: float, latest: float) -> tuple[np.ndarray, np.ndarray]:
        """Start and end of the first contact with each satellite that carries the whole message, or infinity."""
        simulation = self.simulation
        first, stop = self.step_at(ready), min(self.last_step, math.ceil(latest / self.step_s) + 1) + 1
        starts, ends = np.full(len(others), np.inf), np.full(len(others), np.inf)
        if not len(others):
            return starts, ends
        at_once = self.arrivals(node, others, np.full(len(others), ready))  # if the link is open already
        rows = max(1, MAX_CELLS // (stop - first))
        for at in range(0, len(others), rows):
            places = simulation.positions_km[others[at:at + rows], first:stop]
            spare = self.range_km - np.linalg.norm(places - simulation.positions_km[node, first:stop], axis=-1)
            spare[simulation.is_pin(node) | (others[at:at + rows] >= len(simulation.satellites))] = np.inf
            quality = np.minimum(spare, simulation.link_quality(node, others[at:at + rows], slice(first, stop)))
            enough = math.ceil(at_once[at:at + rows].max() / self.step_s) - first
            works = quality > 0
            now = works[:, :enough + 1].all(axis=1) if enough < stop - first else np.zeros(len(places), dtype=bool)
            starts[at:at + rows][now] = ready
            ends[at:at + rows][now] = at_once[at:at + rows][now]
            for row in np.flatnonzero(~now & works.any(axis=1)):
                for opens, closes in windows(simulation.times_s[first:stop], quality[row]):
                    begin = max(ready, opens)
                    if begin + self.transfer_s > closes:
                        continue
                    end = float(self.arrivals(node, int(others[at + row]), begin))
                    if end <= closes:
                        starts[at + row], ends[at + row] = begin, end
                        break
        return starts, ends
