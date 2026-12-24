"""Earliest-arrival route with a maximum laser range, in a simulation of any size.

Same rules as routing.py, plus the range. Contacts are found while searching instead of being known beforehand.

A* on arrival time. A message advances at most one range per hop, plus the motion of the satellites, which gives a
lower bound on the time left. Only satellites that can still arrive before the horizon are looked at, and the horizon
grows until the target is reached.

The range does not limit a link with the ground, which reaches as far as the horizon of the highest satellite.
"""

from __future__ import annotations

import heapq
import math
from collections.abc import Collection

import numpy as np

from .ground import EQUATOR_KM, POLE_KM
from .routing import LIGHT_KM_S, Hop
from .simulation import CHUNK, Simulation
from .visibility import windows

HORIZON_GROWTH = 1.4
SLACK_S = 1e-6
MAX_CELLS = 1_000_000  # satellites x steps examined at once, to limit memory


def _closing_per_step(positions: np.ndarray) -> float:
    """The most that the distance between two satellites can change in one step, km."""
    most = max(np.linalg.norm(np.diff(positions[i:i + CHUNK], axis=1), axis=-1).max() for i in range(0, len(positions), CHUNK))
    return 2 * float(most) * 1.01


def _ground_reach(positions: np.ndarray) -> float:
    """No satellite is seen from the ground at a longer distance, km."""
    highest = max(np.linalg.norm(positions[i:i + CHUNK], axis=-1).max() for i in range(0, len(positions), CHUNK))
    return float(np.sqrt(highest ** 2 - POLE_KM ** 2)) + EQUATOR_KM - POLE_KM


def _altitudes_connect(positions: np.ndarray, source: int, target: int, range_km: float) -> bool:
    """False when no chain of altitudes joins both satellites, such as low orbits and GPS with a short range."""
    parts = [np.linalg.norm(positions[i:i + CHUNK], axis=-1) for i in range(0, len(positions), CHUNK)]
    low = np.concatenate([part.min(axis=1) for part in parts])
    high = np.concatenate([part.max(axis=1) for part in parts])
    order = np.argsort(low)
    tops = np.maximum.accumulate(high[order])
    group = np.empty(len(low), dtype=int)
    group[order] = np.concatenate([[0], np.cumsum(low[order][1:] - tops[:-1] > range_km)])
    return bool(group[source] == group[target])


def fastest_laser_route(
    simulation: Simulation, source: int, target: int, transfer_s: float, ready_s: float, range_km: float,
    hidden: Collection[int] = (),
) -> list[Hop] | None:
    """Hops that deliver the data soonest, or None if it cannot arrive in the period. Hidden satellites take no part,
    nor do pins that are not an end."""
    if source == target:
        raise ValueError("Sender and receiver must be different satellites.")
    if transfer_s <= 0 or range_km <= 0:
        raise ValueError("Transfer time and laser range must be above zero.")
    positions, times = simulation.positions_km, simulation.times_s
    to_ground, from_ground = simulation.is_pin(target), simulation.is_pin(source)
    if not (from_ground or to_ground or _altitudes_connect(positions, source, target, range_km)):
        return None
    count, step_s, last_step = len(positions), float(times[1]), len(times) - 1
    closing = _closing_per_step(positions)
    ground_reach = _ground_reach(positions) if from_ground or to_ground else 0.0
    speed = range_km / (transfer_s + range_km / LIGHT_KM_S) + closing / step_s

    def step_at(time: float) -> int:
        return min(last_step, int(time // step_s))

    def time_left(places: np.ndarray, step: int) -> np.ndarray:
        apart = np.linalg.norm(places - positions[target, step], axis=-1)
        if to_ground:  # the last hop goes down, however long it is
            return transfer_s + np.maximum(0.0, apart - ground_reach - closing) / speed
        return np.maximum(0.0, apart - closing) / speed

    def arrivals(node: int, others: np.ndarray | int, begin: np.ndarray | float) -> np.ndarray:
        return begin + transfer_s + simulation.distances_km(node, others, begin) / LIGHT_KM_S

    def contacts(node: int, others: np.ndarray, ready: float, latest: float) -> tuple[np.ndarray, np.ndarray]:
        """Start and end of the first contact with each satellite that carries the whole message, or infinity."""
        first, stop = step_at(ready), min(last_step, math.ceil(latest / step_s) + 1) + 1
        starts, ends = np.full(len(others), np.inf), np.full(len(others), np.inf)
        at_once = arrivals(node, others, np.full(len(others), ready))  # if the link is open already
        rows = max(1, MAX_CELLS // (stop - first))
        for at in range(0, len(others), rows):
            places = positions[others[at:at + rows], first:stop]
            spare = range_km - np.linalg.norm(places - positions[node, first:stop], axis=-1)
            spare[simulation.is_pin(node) | (others[at:at + rows] >= len(simulation.satellites))] = np.inf
            quality = np.minimum(spare, simulation.link_quality(node, others[at:at + rows], slice(first, stop)))
            enough = math.ceil(at_once[at:at + rows].max() / step_s) - first
            works = quality > 0
            now = works[:, :enough + 1].all(axis=1) if enough < stop - first else np.zeros(len(places), dtype=bool)
            starts[at:at + rows][now] = ready
            ends[at:at + rows][now] = at_once[at:at + rows][now]
            for row in np.flatnonzero(~now & works.any(axis=1)):
                for opens, closes in windows(times[first:stop], quality[row]):
                    begin = max(ready, opens)
                    if begin + transfer_s > closes:
                        continue
                    end = float(arrivals(node, int(others[at + row]), begin))
                    if end <= closes:
                        starts[at + row], ends[at + row] = begin, end
                        break
        return starts, ends

    last_s = float(times[-1])
    span = max(2 * transfer_s, float(time_left(positions[source, step_at(ready_s)], step_at(ready_s))) + transfer_s)
    while True:
        horizon = min(ready_s + span, last_s)
        arrival = np.full(count, np.inf)
        arrival[source] = ready_s
        came_by: dict[int, Hop] = {}
        done = np.zeros(count, dtype=bool)
        done[list(set(hidden) | simulation.other_pins(source, target))] = True
        queue = [(ready_s, source)]
        while queue:
            _, node = heapq.heappop(queue)
            if node == target:
                break
            if done[node]:
                continue
            done[node] = True
            now = float(arrival[node])
            soonest, step = now + transfer_s, step_at(now)
            others = np.flatnonzero(~done & (arrival > soonest))
            places = positions[others, step]
            left = np.where(others == target, 0.0, time_left(places, step))
            limits = np.minimum(arrival[others], min(horizon, arrival[target]) - left + SLACK_S)
            reach = np.where(simulation.is_pin(node) | (others >= len(simulation.satellites)), ground_reach, range_km) + closing * ((limits - soonest) / step_s + 2)
            near = (limits > soonest) & (((places - positions[node, step]) ** 2).sum(axis=1) <= np.maximum(reach, 0) ** 2)
            if not near.any():
                continue
            others, limits = others[near], limits[near]
            starts, ends = contacts(node, others, now, float(limits.max()))
            useful = ends < limits
            for other, begin, end in zip(others[useful].tolist(), starts[useful].tolist(), ends[useful].tolist()):
                arrival[other] = end
                came_by[other] = Hop(node, other, begin, end)
                left = 0.0 if other == target else float(time_left(positions[other, step_at(end)], step_at(end)))
                heapq.heappush(queue, (end + left, other))
        if target in came_by:
            hops = [came_by[target]]
            while hops[0].sender != source:
                hops.insert(0, came_by[hops[0].sender])
            return hops
        if horizon >= last_s:
            return None
        span *= HORIZON_GROWTH
