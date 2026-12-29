"""Path through one satellite without links to others, such as OneWeb's: up, straight down to a ground station, and on by cable.

These satellites hold nothing: they reflect what they receive. So a message goes up only while the satellite sees a station too,
and waits on the ground until then. The dish of a user follows satellites high in the sky and a station almost to the horizon,
so each one has its own minimum elevation.
"""

from __future__ import annotations

import json
from collections.abc import Collection, Sequence
from dataclasses import replace
from pathlib import Path

import numpy as np

from .cable_routing import CABLE_DETOUR, CABLE_KM_S
from .ground import Pin, over_ground_km
from .routing import LIGHT_KM_S, Hop
from .simulation import Simulation
from .visibility import windows

STATION_ELEVATION_DEG = 10  # OneWeb gives 5 to 15 degrees for its stations
# [{name, lat, lon, planned}], positions from the University of Victoria. Unofficial, and not under our licence: see the README.
ONEWEB_STATIONS = json.loads(Path(__file__).with_name("oneweb-stations.json").read_text(encoding="utf-8"))


def fastest_relay_route(
    simulation: Simulation, stations: Sequence[Pin], source: int, target: int, transfer_s: float, ready_s: float, hidden: Collection[int] = (),
) -> list[Hop] | None:
    """Hops from a pin or a satellite to a pin, or None if the message cannot arrive in the period.

    Stations come after the pins of the simulation. The last hop, by cable, has cable_km.
    """
    if source == target:
        raise ValueError("Choose two different ends.")
    if not simulation.is_pin(target):
        raise ValueError("Only a pin can be linked by cable.")
    if transfer_s <= 0:
        raise ValueError("Transfer time must be above zero.")
    count, last_s = len(simulation.satellites), float(simulation.times_s[-1])
    whole = replace(simulation, pair_windows=None).with_pins(stations, STATION_ELEVATION_DEG)
    cable_km = [over_ground_km(station, simulation.pins[target - count]) * CABLE_DETOUR for station in stations]
    from_ground = simulation.is_pin(source)
    sight = enumerate(simulation.windows_from(source)[:count]) if from_ground else [(source, [(0.0, last_s)])]
    chances = sorted((max(ready_s, opens), closes, satellite) for satellite, spans in sight if satellite not in hidden for opens, closes in spans if closes > ready_s)

    def flight_s(where: Simulation, one: int, other: int, at: float) -> float:
        return transfer_s + float(where.distances_km(one, other, at)) / LIGHT_KM_S

    ways_down: dict[int, list[list[tuple[float, float]]]] = {}
    best, hops = last_s, None
    for begin, closes, satellite in chances:
        if begin >= best:
            break
        if satellite not in ways_down:
            ways_down[satellite] = [windows(whole.times_s, quality) for quality in whole.link_quality(satellite, np.arange(count, count + len(stations)))]
        up_s = flight_s(simulation, source, satellite, begin) if from_ground else 0.0
        for n, spans in enumerate(ways_down[satellite]):
            for opens, shuts in spans:
                start = max(begin, opens - up_s)
                if start >= min(closes, best):
                    break
                turn = max(opens, start + (flight_s(simulation, source, satellite, start) if from_ground else 0.0))
                if turn > closes:
                    break
                down = turn + flight_s(whole, satellite, count + n, turn)
                if down > shuts:
                    continue
                end = down + cable_km[n] / CABLE_KM_S
                if end < best:
                    station = count + len(simulation.pins) + n
                    best, hops = end, [
                        *([Hop(source, satellite, start, turn)] if from_ground else []),
                        Hop(satellite, station, turn, down), Hop(station, target, down, end, cable_km[n]),
                    ]
                break
    return hops
