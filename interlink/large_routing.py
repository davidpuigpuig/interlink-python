"""Earliest-arrival route with a maximum laser range, in a simulation of any size.

Same rules as routing.py, plus the range. Contacts are found while searching instead of being known beforehand.

A* on arrival time. A message advances at most one range per hop, plus the motion of the satellites, and has to go
around the Earth, which gives a lower bound on the time left. Only satellites that can still arrive before the horizon are looked at, and the horizon
grows until the target is reached.

The range does not limit a link with the ground, which reaches as far as the horizon of the highest satellite.
"""

from __future__ import annotations

import heapq
from collections.abc import Collection

import numpy as np

from .links import Links, around_earth_km
from .routing import LIGHT_KM_S, Hop
from .simulation import CHUNK, Simulation

HORIZON_GROWTH = 1.4
SLACK_S = 1e-6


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
    simulation: Simulation, source: int, target: int, transfer_s: float, ready_s: float, range_km: float | None,
    hidden: Collection[int] = (),
) -> list[Hop] | None:
    """Hops that deliver the data soonest, or None if it cannot arrive in the period. range_km can be None for no limit.
    Hidden satellites take no part, nor do pins that are not an end."""
    if source == target:
        raise ValueError("Sender and receiver must be different satellites.")
    range_km = np.inf if range_km is None else range_km
    if transfer_s <= 0 or range_km <= 0:
        raise ValueError("Transfer time and laser range must be above zero.")
    positions = simulation.positions_km
    to_ground, from_ground = simulation.is_pin(target), simulation.is_pin(source)
    if not (from_ground or to_ground or _altitudes_connect(positions, source, target, range_km)):
        return None
    links = Links(simulation, transfer_s, range_km)
    count, step_s, closing, ground_reach, step_at = len(positions), links.step_s, links.closing, links.ground_reach, links.step_at
    speed = 1 / (transfer_s / range_km + 1 / LIGHT_KM_S) + closing / step_s

    def time_left(places: np.ndarray, step: int) -> np.ndarray:
        way = around_earth_km(places, positions[target, step])
        if to_ground:  # the last hop goes down, however long it is, but not faster than light
            return transfer_s + np.maximum(0.0, np.maximum((way - ground_reach - closing) / speed, (way - closing) / (LIGHT_KM_S + closing / step_s)))
        return np.maximum(0.0, way - closing) / speed

    last_s = links.last_s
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
            reach = links.reach(node, others) + closing * ((limits - soonest) / step_s + 2)
            near = (limits > soonest) & (((places - positions[node, step]) ** 2).sum(axis=1) <= np.maximum(reach, 0) ** 2)
            if not near.any():
                continue
            others, limits = others[near], limits[near]
            starts, ends = links.contacts(node, others, now, float(limits.max()))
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
