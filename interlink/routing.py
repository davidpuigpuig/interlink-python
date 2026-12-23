"""Earliest-arrival relay route over visibility windows (Dijkstra on time)."""

from __future__ import annotations

import heapq
from collections.abc import Collection
from dataclasses import dataclass

from .simulation import Simulation


@dataclass(frozen=True)
class Hop:
    sender: int
    receiver: int
    start_s: float
    end_s: float


def fastest_route(simulation: Simulation, source: int, target: int, transfer_s: float, ready_s: float = 0.0, hidden: Collection[int] = ()) -> list[Hop] | None:
    """Hops that deliver the data soonest, or None if it cannot arrive in the period.

    Each hop needs one uninterrupted window of at least transfer_s. A satellite
    can hold the data while it waits. Hidden satellites take no part. Light travel time is neglected.
    """
    if source == target:
        raise ValueError("Sender and receiver must be different satellites.")
    if transfer_s <= 0:
        raise ValueError("Transfer time must be above zero.")
    arrival = {source: ready_s}
    came_by: dict[int, Hop] = {}
    done = set(hidden)
    queue = [(ready_s, source)]
    while queue:
        now, node = heapq.heappop(queue)
        if node == target:
            break
        if node in done:
            continue
        done.add(node)
        for other in range(len(simulation.satellites)):
            if other in done:
                continue
            for opens, closes in simulation.windows_between(node, other):
                begin = max(now, opens)
                if begin + transfer_s <= closes:
                    if begin + transfer_s < arrival.get(other, float("inf")):
                        arrival[other] = begin + transfer_s
                        came_by[other] = Hop(node, other, begin, begin + transfer_s)
                        heapq.heappush(queue, (arrival[other], other))
                    break
    if target not in came_by:
        return None
    hops = [came_by[target]]
    while hops[0].sender != source:
        hops.insert(0, came_by[hops[0].sender])
    return hops
