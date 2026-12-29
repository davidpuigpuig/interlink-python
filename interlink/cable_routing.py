"""Path that starts or ends by cable, through the ground stations, because a pin there has no dish of its own.

At the start, the message goes by cable to the station that makes the whole path fastest, and up from there.
At the end, there are two ways of choosing the station where it comes down:
- "first": a satellite that sees a station sends the message down, and one that sees none passes it on by laser or waits.
  Of all the paths that follow this rule, the search finds the one that arrives first.
- "any": the message stays in space for as long as it helps. This is the fastest path to a place without a dish.
"""

from __future__ import annotations

import heapq
import json
from collections.abc import Collection, Sequence
from dataclasses import replace
from pathlib import Path
from typing import Literal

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


def working_stations(stations: list[dict] = STARLINK_STATIONS) -> list[Pin]:
    return [Pin(each["name"], each["lat"], each["lon"]) for each in stations if not each["planned"]]


def fastest_cable_route(
    simulation: Simulation, stations: Sequence[Pin], source: int, target: int, transfer_s: float, ready_s: float, range_km: float | None,
    cable_from: bool, cable_to: Literal["first", "any"] | None, hidden: Collection[int] = (),
) -> list[Hop] | None:
    """Hops, or None if the message cannot arrive in the period. Stations come after the pins of the simulation.

    cable_from: whether the source, a pin, starts by cable. cable_to: how the message comes down to end by cable at a pin,
    or None when it goes straight to the target. The hops by cable have cable_km.
    """
    if source == target:
        raise ValueError("Choose two different ends.")
    if (cable_from and not simulation.is_pin(source)) or (cable_to and not simulation.is_pin(target)):
        raise ValueError("Only a pin can be linked by cable.")
    if transfer_s <= 0 or (range_km is not None and range_km <= 0):
        raise ValueError("Transfer time and laser range must be above zero.")
    whole = replace(simulation, pair_windows=None).with_pins([*simulation.pins, *stations], simulation.min_elevation_deg)
    links, positions, count = Links(whole, transfer_s, np.inf if range_km is None else range_km), whole.positions_km, len(simulation.satellites)
    station_ids = np.arange(len(stations)) + count + len(simulation.pins)

    def cables_to(end: int) -> np.ndarray:
        return np.array([over_ground_km(station, simulation.pins[end - count]) * CABLE_DETOUR for station in stations])

    up_km, down_km = cables_to(source) if cable_from else [], cables_to(target) if cable_to else np.empty(0)
    down_s = down_km / CABLE_KM_S
    fastest = LIGHT_KM_S + links.closing / links.step_s

    def time_left(places: np.ndarray, step: int) -> np.ndarray:
        """The least time to the target: one more hop, and never faster than light."""
        return transfer_s + np.maximum(0.0, around_earth_km(places, positions[target, step]) - links.closing) / fastest

    span = 2 * float(time_left(positions[source, links.step_at(ready_s)], links.step_at(ready_s)))
    while True:
        horizon = min(ready_s + span, links.last_s)
        best, last_hops = horizon + SLACK_S, None
        arrival, done = np.full(len(positions), np.inf), np.zeros(count, dtype=bool)
        done[[*hidden, *([] if simulation.is_pin(target) else [target])]] = True  # the target is looked at apart
        came_by: dict[int, Hop] = {}
        queue: list[tuple[float, int]] = []

        def near(node: int, others: np.ndarray, now: float, limits: np.ndarray) -> np.ndarray:
            step = links.step_at(now)
            reach = links.reach(node, others) + links.closing * (np.maximum(0.0, limits - now) / links.step_s + 2)
            return np.linalg.norm(positions[others, step] - positions[node, step], axis=-1) <= reach

        def reach(node: int, time: float, hop: Hop | None) -> None:
            arrival[node] = time
            if hop:
                came_by[node] = hop
            step = links.step_at(time)
            heapq.heappush(queue, (time + float(time_left(positions[node, step], step)), node))

        def pass_on(node: int, now: float) -> None:
            nonlocal best, last_hops
            goal = np.array([target])
            if not cable_to and near(node, goal, now, np.array([best]))[0]:
                starts, ends = links.contacts(node, goal, now, best)
                if ends[0] < best:
                    best, last_hops = float(ends[0]), [Hop(node, target, float(starts[0]), float(ends[0]))]
            others = np.flatnonzero(~done & (arrival[:count] > now + transfer_s))
            step = links.step_at(now)
            limits = np.minimum(arrival[others], best - time_left(positions[others, step], step))
            useful = (limits > now + transfer_s) & near(node, others, now, limits)
            others, limits = others[useful], limits[useful]
            if not len(others):
                return
            starts, ends = links.contacts(node, others, now, float(limits.max()))
            for i in np.flatnonzero(ends < limits):
                other, end = int(others[i]), float(ends[i])
                reach(other, end, Hop(node, other, float(starts[i]), end))

        def go_down(node: int, now: float) -> bool:
            """Look for a way down from a satellite. Returns whether it sees a station now."""
            nonlocal best, last_hops
            limits = best - down_s
            chosen = np.flatnonzero(near(node, station_ids, now, limits))
            if not len(chosen):
                return False
            starts, ends = links.contacts(node, station_ids[chosen], now, max(float(limits[chosen].max()), now + 2 * transfer_s))
            totals = ends + down_s[chosen]
            i = int(np.argmin(totals))
            if totals[i] < best:
                best, station = float(totals[i]), int(station_ids[chosen[i]])
                last_hops = [Hop(node, station, float(starts[i]), float(ends[i])), Hop(station, target, float(ends[i]), best, float(down_km[chosen[i]]))]
            return bool((starts == now).any())

        if not cable_from:
            reach(source, ready_s, None)
        for station, km in zip(station_ids, up_km):
            end = ready_s + float(km) / CABLE_KM_S
            if end < best:
                reach(int(station), end, Hop(source, int(station), ready_s, end, float(km)))
        while queue:
            estimate, node = heapq.heappop(queue)
            if estimate >= best:
                break
            now = float(arrival[node])
            if node < count:
                if done[node]:
                    continue
                done[node] = True
            sees_station = bool(cable_to) and node < count and go_down(node, now)
            if not (sees_station and cable_to == "first"):
                pass_on(node, now)
        if last_hops:
            hops = last_hops
            while hops[0].sender != source:
                hops.insert(0, came_by[hops[0].sender])
            return hops
        if horizon >= links.last_s:
            return None
        span *= HORIZON_GROWTH
