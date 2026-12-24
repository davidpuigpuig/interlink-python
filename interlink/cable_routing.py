"""Path from pin to pin that ends by cable: up to a satellite, down to a ground station, and the rest over the ground.

Two ways of choosing the station:
- The first one: a satellite that sees a station sends the message down, and one that sees none passes it on by laser or waits.
  Of all the paths that follow this rule, the search finds the one that arrives first.
- Any: the message stays in space for as long as it helps. This is the fastest path to a place without a dish.
"""

from __future__ import annotations

import heapq
import json
from collections.abc import Collection, Sequence
from dataclasses import replace
from pathlib import Path

import numpy as np

from .ground import Pin, over_ground_km
from .large_routing import SLACK_S
from .links import Links, around_earth_km
from .routing import LIGHT_KM_S, Hop
from .simulation import Simulation

CABLE_KM_S = 204_000  # light inside the fibre
CABLE_DETOUR = 1.4  # cables are longer than the shortest line over the ground. An estimate, not the real layout
HORIZON_GROWTH = 2
# [{name, lat, lon, planned}], from starlink-ground-stations by Julien Simon (CC BY 4.0). Unofficial: see the README.
STARLINK_STATIONS = json.loads(Path(__file__).with_name("starlink-stations.json").read_text(encoding="utf-8"))


def working_stations() -> list[Pin]:
    return [Pin(each["name"], each["lat"], each["lon"]) for each in STARLINK_STATIONS if not each["planned"]]


def fastest_cable_route(
    simulation: Simulation, stations: Sequence[Pin], source: int, target: int, transfer_s: float, ready_s: float, range_km: float | None,
    at_first_station: bool, hidden: Collection[int] = (),
) -> list[Hop] | None:
    """Hops, or None if the message cannot arrive in the period. Stations come after the pins of the simulation, and the last hop has cable_km."""
    if source == target or not (simulation.is_pin(source) and simulation.is_pin(target)):
        raise ValueError("A path by cable needs two different pins.")
    if transfer_s <= 0 or (range_km is not None and range_km <= 0):
        raise ValueError("Transfer time and laser range must be above zero.")
    whole = replace(simulation, pair_windows=None).with_pins([*simulation.pins, *stations], simulation.min_elevation_deg)
    links, positions, count = Links(whole, transfer_s, np.inf if range_km is None else range_km), whole.positions_km, len(simulation.satellites)
    station_ids = np.arange(len(stations)) + count + len(simulation.pins)
    destination = simulation.pins[target - count]
    cable_km = np.array([over_ground_km(station, destination) * CABLE_DETOUR for station in stations])
    cable_s = cable_km / CABLE_KM_S
    fastest = LIGHT_KM_S + links.closing / links.step_s

    def time_left(places: np.ndarray, step: int) -> np.ndarray:
        """The least time from a satellite to the target: down, and never faster than light."""
        return transfer_s + np.maximum(0.0, around_earth_km(places, positions[target, step]) - links.closing) / fastest

    span = 2 * float(time_left(positions[source, links.step_at(ready_s)], links.step_at(ready_s)))
    while True:
        horizon = min(ready_s + span, links.last_s)
        best, last_hops = horizon + SLACK_S, None
        arrival, done = np.full(count, np.inf), np.zeros(count, dtype=bool)
        done[list(hidden)] = True
        came_by: dict[int, Hop] = {}
        queue: list[tuple[float, int]] = []

        def near(node: int, others: np.ndarray, now: float, limits: np.ndarray) -> np.ndarray:
            step = links.step_at(now)
            reach = links.reach(node, others) + links.closing * (np.maximum(0.0, limits - now) / links.step_s + 2)
            return np.linalg.norm(positions[others, step] - positions[node, step], axis=-1) <= reach

        def pass_on(node: int, now: float) -> None:
            others = np.flatnonzero(~done & (arrival > now + transfer_s))
            step = links.step_at(now)
            limits = np.minimum(arrival[others], best - time_left(positions[others, step], step))
            useful = (limits > now + transfer_s) & near(node, others, now, limits)
            others, limits = others[useful], limits[useful]
            if not len(others):
                return
            starts, ends = links.contacts(node, others, now, float(limits.max()))
            for i in np.flatnonzero(ends < limits):
                other, end = int(others[i]), float(ends[i])
                arrival[other] = end
                came_by[other] = Hop(node, other, float(starts[i]), end)
                heapq.heappush(queue, (end + float(time_left(positions[other, links.step_at(end)], links.step_at(end))), other))

        def go_down(node: int, now: float) -> bool:
            """Look for a way down from a satellite. Returns whether it sees a station now."""
            nonlocal best, last_hops
            limits = best - cable_s
            chosen = np.flatnonzero(near(node, station_ids, now, limits))
            if not len(chosen):
                return False
            starts, ends = links.contacts(node, station_ids[chosen], now, max(float(limits[chosen].max()), now + 2 * transfer_s))
            totals = ends + cable_s[chosen]
            i = int(np.argmin(totals))
            if totals[i] < best:
                best, station = float(totals[i]), int(station_ids[chosen[i]])
                last_hops = [Hop(node, station, float(starts[i]), float(ends[i])), Hop(station, target, float(ends[i]), best, float(cable_km[chosen[i]]))]
            return bool((starts == now).any())

        pass_on(source, ready_s)
        while queue:
            estimate, node = heapq.heappop(queue)
            if estimate >= best:
                break
            if done[node]:
                continue
            done[node] = True
            now = float(arrival[node])
            sees_station = go_down(node, now)
            if not (sees_station and at_first_station):
                pass_on(node, now)
        if last_hops:
            hops = last_hops
            while hops[0].sender != source:
                hops.insert(0, came_by[hops[0].sender])
            return hops
        if horizon >= links.last_s:
            return None
        span *= HORIZON_GROWTH
