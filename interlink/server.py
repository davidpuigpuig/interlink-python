"""Local web server: serves the page and a small JSON API around the engine."""

from __future__ import annotations

import base64
import csv
import io
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from itertools import count
from pathlib import Path

import numpy as np
from flask import Flask, Response, abort, jsonify, request

from . import celestrak
from .cable_routing import CABLE_DETOUR, CABLE_KM_S, STARLINK_STATIONS, fastest_cable_route, working_stations
from .docked import docked_to
from .earth import ROTATION_RAD_PER_S, sidereal_angle, sun_direction
from .elements import ElementsError, from_record, parse_tle_text
from .export import steps_csv
from .ground import Pin
from .large_routing import fastest_laser_route
from .relay_routing import ONEWEB_STATIONS, fastest_relay_route
from .routing import Hop, fastest_route
from .simulation import ALL_PAIRS_LIMIT, Simulation, SimulationError, simulate, simulate_large

PACKAGE = Path(__file__).resolve().parent
KEPT_SIMULATIONS = 5
KEPT_BYTES = 300_000_000  # of positions

app = Flask(__name__, static_folder=str(PACKAGE / "web"), static_url_path="")
app.json.sort_keys = False  # the groups have an order
simulations: OrderedDict[str, Simulation] = OrderedDict()
_ids = count(1)


def _base64_floats(values: np.ndarray) -> str:
    return base64.b64encode(values.astype("<f4").tobytes()).decode("ascii")


def _with_epochs(records: list[dict]) -> list[dict]:
    return [{**record, "epoch": from_record(record).epoch.isoformat()} for record in records]


def _simulation(simulation_id: str) -> Simulation:
    if simulation_id not in simulations:
        abort(404, "This simulation is no longer in memory. Run it again.")
    return simulations[simulation_id]


def _number(source, key: str) -> float:
    try:
        value = float(source[key])
    except (KeyError, TypeError, ValueError):
        abort(400, f"'{key}' must be a number.")
    if not np.isfinite(value):
        abort(400, f"'{key}' must be a finite number.")
    return value


def _index(simulation: Simulation, source, key: str) -> int:
    index = _number(source, key)
    if index not in range(len(simulation.positions_km)):
        abort(400, f"'{key}' is not a satellite or a pin in this simulation.")
    return int(index)


def _hidden(simulation: Simulation, body: dict) -> set[int]:
    """Satellites that take no part in a route or a file of every pair."""
    hidden = body.get("hidden", [])
    if not isinstance(hidden, list) or not all(isinstance(i, int) and 0 <= i < len(simulation.satellites) for i in hidden):
        abort(400, "'hidden' must be a list of satellites in this simulation.")
    return set(hidden)


def _pair(simulation: Simulation, source) -> tuple[int, int]:
    a, b = _index(simulation, source, "a"), _index(simulation, source, "b")
    if a == b:
        abort(400, "Choose two different ends.")
    return a, b


def _linked_pair(simulation: Simulation, source) -> tuple[int, int]:
    a, b = _pair(simulation, source)
    if simulation.is_pin(a) and simulation.is_pin(b):
        abort(400, "Two pins have no link between them.")
    return a, b


@app.errorhandler(400)
@app.errorhandler(404)
@app.errorhandler(415)
def _http_error(error):
    return jsonify(error=error.description), error.code


@app.errorhandler(ElementsError)
@app.errorhandler(SimulationError)
def _input_error(error):
    return jsonify(error=str(error)), 400


@app.errorhandler(celestrak.CelestrakError)
def _source_error(error):
    return jsonify(error=str(error)), 502


@app.get("/")
def index():
    return app.send_static_file("index.html")


@app.get("/api/sources")
def sources():
    return jsonify(groups=celestrak.GROUPS, all_pairs_limit=ALL_PAIRS_LIMIT, stations={"starlink": STARLINK_STATIONS, "oneweb": ONEWEB_STATIONS},
                   cable={"km_s": CABLE_KM_S, "detour": CABLE_DETOUR})


@app.get("/api/groups/<group>")
def group_satellites(group: str):
    records, saved_at = celestrak.load_group(group)
    return jsonify(satellites=_with_epochs(records), saved_at=saved_at)


@app.post("/api/tle")
def read_tle():
    return jsonify(satellites=_with_epochs(parse_tle_text(str(request.get_json().get("text", "")))))


@app.post("/api/simulations")
def create_simulation():
    body = request.get_json()
    try:
        start = datetime.fromisoformat(body["start"])
    except (KeyError, TypeError, ValueError):
        abort(400, "The start time is not a valid date.")
    satellites = [from_record(record) for record in body.get("satellites", [])]
    large = len(satellites) > ALL_PAIRS_LIMIT
    simulation = (simulate_large if large else simulate)(
        satellites, start, _number(body, "hours"), _number(body, "step_s"), _number(body, "margin_km"),
    )
    simulation_id = str(next(_ids))
    simulations[simulation_id] = simulation
    while len(simulations) > KEPT_SIMULATIONS or (
        len(simulations) > 1 and sum(s.positions_km.nbytes for s in simulations.values()) > KEPT_BYTES
    ):
        simulations.popitem(last=False)

    end = simulation.start + timedelta(seconds=float(simulation.times_s[-1]))
    return jsonify(
        id=simulation_id,
        start=simulation.start.astimezone(timezone.utc).isoformat(),
        step_s=float(simulation.times_s[1]),
        steps=len(simulation.times_s),
        satellites=[
            {"name": s.name, "catalog_number": s.catalog_number, "period_s": s.period_minutes * 60}
            for s in simulation.satellites
        ],
        positions_km=None if large else _base64_floats(simulation.positions_km),  # large ones: /positions
        windows=None if large else [[i, j, spans] for (i, j), spans in simulation.pair_windows.items()],
        stale=simulation.stale_satellites(),
        excluded=[vars(each) for each in simulation.excluded],
        earth={
            "sidereal_angle": sidereal_angle(simulation.start),
            "rotation_rad_per_s": ROTATION_RAD_PER_S,
            "sun_start": sun_direction(simulation.start),
            "sun_end": sun_direction(end),
        },
    )


@app.post("/api/simulations/<simulation_id>/pins")
def set_pins(simulation_id: str):
    simulation, body = _simulation(simulation_id), request.get_json()
    chosen = body.get("pins")
    if not isinstance(chosen, list) or not all(isinstance(each, dict) for each in chosen):
        abort(400, "'pins' must be a list of points.")
    pins = [Pin(str(each.get("name", "")), _number(each, "lat"), _number(each, "lon")) for each in chosen]
    simulation = simulations[simulation_id] = simulation.with_pins(pins, _number(body, "min_elevation_deg"))
    count = len(simulation.satellites)
    return jsonify(
        positions_km=_base64_floats(simulation.positions_km[count:]),
        windows=None if simulation.pair_windows is None else [[i, j, spans] for (i, j), spans in simulation.pair_windows.items() if j >= count],
    )


@app.get("/api/simulations/<simulation_id>/positions")
def positions(simulation_id: str):
    simulation = _simulation(simulation_id)
    return Response(simulation.positions_km[:len(simulation.satellites)].astype("<f4").tobytes(), mimetype="application/octet-stream")


@app.get("/api/simulations/<simulation_id>/sight")
def sight(simulation_id: str):
    simulation = _simulation(simulation_id)
    return jsonify(windows=simulation.windows_from(_index(simulation, request.args, "a")))


@app.get("/api/simulations/<simulation_id>/pair")
def pair(simulation_id: str):
    simulation = _simulation(simulation_id)
    a, b = _linked_pair(simulation, request.args)
    distance = np.linalg.norm(simulation.positions_km[a] - simulation.positions_km[b], axis=-1)
    return jsonify(
        quality=_base64_floats(simulation.quality_between(a, b)),
        distance_km=_base64_floats(distance),
    )


def _route_settings(body: dict) -> tuple[float, float, float | None]:
    """Transfer time, moment of sending and maximum laser range, which can be null."""
    transfer_s, ready_s = _number(body, "transfer_s"), max(0.0, _number(body, "ready_s"))
    if transfer_s <= 0:
        abort(400, "Transfer time must be above zero.")
    range_km = None if body.get("range_km") is None else _number(body, "range_km")
    if range_km is not None and range_km <= 0:
        abort(400, "Laser range must be above zero.")
    return transfer_s, ready_s, range_km


def _hops(hops: list[Hop] | None) -> Response:
    return jsonify(hops=None if hops is None else [vars(hop) for hop in hops])


@app.post("/api/simulations/<simulation_id>/route")
def route(simulation_id: str):
    simulation, body = _simulation(simulation_id), request.get_json()
    a, b = _pair(simulation, body)
    transfer_s, ready_s, range_km = _route_settings(body)
    hidden = _hidden(simulation, body) | docked_to(simulation, a, b)
    if range_km is None and simulation.pair_windows is not None:
        return _hops(fastest_route(simulation, a, b, transfer_s, ready_s, hidden))
    return _hops(fastest_laser_route(simulation, a, b, transfer_s, ready_s, range_km, hidden))


@app.post("/api/simulations/<simulation_id>/cable-route")
def cable_route(simulation_id: str):
    """A path that starts or ends by cable, through Starlink's ground stations. Their indices come after the pins."""
    simulation, body = _simulation(simulation_id), request.get_json()
    a, b = _pair(simulation, body)
    cable_from, cable_to = body.get("cable_from"), body.get("cable_to")
    if not isinstance(cable_from, bool) or cable_to not in ("first", "any", None):
        abort(400, "cable_from must be true or false, and cable_to 'first', 'any' or null.")
    if (cable_from and not simulation.is_pin(a)) or (cable_to and not simulation.is_pin(b)):
        abort(400, "Only a pin can be linked by cable.")
    hidden = _hidden(simulation, body) | docked_to(simulation, a, b)
    return _hops(fastest_cable_route(simulation, working_stations(), a, b, *_route_settings(body), cable_from, cable_to, hidden))


@app.post("/api/simulations/<simulation_id>/relay-route")
def relay_route(simulation_id: str):
    """A path through one satellite, down to one of OneWeb's stations and on by cable. Their indices come after the pins."""
    simulation, body = _simulation(simulation_id), request.get_json()
    a, b = _pair(simulation, body)
    if not simulation.is_pin(b):
        abort(400, "Only a pin can be linked by cable.")
    transfer_s, ready_s, _ = _route_settings(body)
    return _hops(fastest_relay_route(simulation, working_stations(ONEWEB_STATIONS), a, b, transfer_s, ready_s, _hidden(simulation, body)))


@app.post("/api/simulations/<simulation_id>/windows.csv")
def windows_csv(simulation_id: str):
    simulation, body = _simulation(simulation_id), request.get_json()
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["satellite_1", "satellite_2", "start_utc", "end_utc", "duration_s"])
    start = simulation.start.astimezone(timezone.utc)
    if simulation.pair_windows is None:
        a = _index(simulation, body, "a")
        pairs = [((a, j), spans) for j, spans in enumerate(simulation.windows_from(a))]
    else:
        pairs = simulation.pair_windows.items()
    hidden, names = _hidden(simulation, body), simulation.names
    for (i, j), spans in pairs:
        if i in hidden or j in hidden:
            continue
        for opens, closes in spans:
            writer.writerow([
                names[i], names[j],
                *((start + timedelta(seconds=t)).strftime("%Y-%m-%dT%H:%M:%SZ") for t in (opens, closes)),
                round(closes - opens, 1),
            ])
    return Response(out.getvalue(), mimetype="text/csv", headers={"Content-Disposition": "attachment; filename=interlink-windows.csv"})


@app.post("/api/simulations/<simulation_id>/steps.csv")
def every_step_csv(simulation_id: str):
    simulation, body = _simulation(simulation_id), request.get_json()
    if "a" in body:
        pairs = [_linked_pair(simulation, body)]
    elif simulation.pair_windows is None:
        abort(400, "This simulation is too large to export every pair.")
    else:
        hidden = _hidden(simulation, body)
        pairs = [(i, j) for i, j in simulation.pair_windows if i not in hidden and j not in hidden]
    return Response(steps_csv(simulation, pairs), mimetype="text/csv")
