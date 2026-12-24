"""Earliest-arrival relay route over visibility windows (Dijkstra on time)."""

from __future__ import annotations

import heapq
from collections.abc import Collection
from dataclasses import dataclass

from .simulation import Simulation


LIGHT_KM_S = 299792.458


@dataclass(frozen=True)
class Hop:
    sender: int
    receiver: int
    start_s: float
    end_s: float
    cable_km: float | None = None  # only when the hop goes by cable


def fastest_route(simulation: Simulation, source: int, target: int, transfer_s: float, ready_s: float = 0.0, hidden: Collection[int] = ()) -> list[Hop] | None:
    """Hops that deliver the data soonest, or None if it cannot arrive in the period.

    A hop takes transfer_s plus the time light needs for the distance, inside one uninterrupted window.
    A satellite can hold the data while it waits. Hidden satellites take no part, nor do pins that are not an end.
    """
    if source == target:
        raise ValueError("Sender and receiver must be different satellites.")
    if transfer_s <= 0:
        raise ValueError("Transfer time must be above zero.")
    arrival = {source: ready_s}
    came_by: dict[int, Hop] = {}
    done = set(hidden) | simulation.other_pins(source, target)
    queue = [(ready_s, source)]
    while queue:
        now, node = heapq.heappop(queue)
        if node == target:
            break
        if node in done:
            continue
        done.add(node)
        for other in range(len(simulation.positions_km)):
            if other in done:
                continue
            for opens, closes in simulation.windows_between(node, other):
                begin = max(now, opens)
                if begin + transfer_s > closes:
                    continue
                end = begin + transfer_s + float(simulation.distances_km(node, other, begin)) / LIGHT_KM_S
                if end <= closes:
                    if end < arrival.get(other, float("inf")):
                        arrival[other] = end
                        came_by[other] = Hop(node, other, begin, end)
                        heapq.heappush(queue, (arrival[other], other))
                    break
    if target not in came_by:
        return None
    hops = [came_by[target]]
    while hops[0].sender != source:
        hops.insert(0, came_by[hops[0].sender])
    return hops
