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
from .earth import ROTATION_RAD_PER_S, sidereal_angle, sun_direction
from .elements import ElementsError, from_record, parse_tle_text
from .export import steps_csv
from .large_routing import fastest_laser_route
from .routing import fastest_route
from .simulation import ALL_PAIRS_LIMIT, Simulation, SimulationError, simulate, simulate_large

PACKAGE = Path(__file__).resolve().parent
KEPT_SIMULATIONS = 5
KEPT_BYTES = 300_000_000  # of positions

app = Flask(__name__, static_folder=str(PACKAGE / "web"), static_url_path="")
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


def _satellite_index(simulation: Simulation, key: str) -> int:
    index = _number(request.args, key)
    if index not in range(len(simulation.satellites)):
        abort(400, f"'{key}' is not a satellite in this simulation.")
    return int(index)


def _pair(simulation: Simulation) -> tuple[int, int]:
    a, b = _satellite_index(simulation, "a"), _satellite_index(simulation, "b")
    if a == b:
        abort(400, "Choose two different satellites.")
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
    return jsonify(groups=celestrak.GROUPS, all_pairs_limit=ALL_PAIRS_LIMIT)


@app.get("/api/groups/<group>")
def group_satellites(group: str):
    return jsonify(satellites=_with_epochs(celestrak.load_group(group)))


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
        excluded=simulation.excluded,
        earth={
            "sidereal_angle": sidereal_angle(simulation.start),
            "rotation_rad_per_s": ROTATION_RAD_PER_S,
            "sun_start": sun_direction(simulation.start),
            "sun_end": sun_direction(end),
        },
    )


@app.get("/api/simulations/<simulation_id>/positions")
def positions(simulation_id: str):
    return Response(_simulation(simulation_id).positions_km.astype("<f4").tobytes(), mimetype="application/octet-stream")


@app.get("/api/simulations/<simulation_id>/sight")
def sight(simulation_id: str):
    simulation = _simulation(simulation_id)
    return jsonify(windows=simulation.windows_from(_satellite_index(simulation, "a")))


@app.get("/api/simulations/<simulation_id>/pair")
def pair(simulation_id: str):
    simulation = _simulation(simulation_id)
    a, b = _pair(simulation)
    distance = np.linalg.norm(simulation.positions_km[a] - simulation.positions_km[b], axis=-1)
    return jsonify(
        clearance_km=_base64_floats(simulation.clearance_between(a, b)),
        distance_km=_base64_floats(distance),
    )


@app.get("/api/simulations/<simulation_id>/route")
def route(simulation_id: str):
    simulation = _simulation(simulation_id)
    a, b = _pair(simulation)
    transfer_s = _number(request.args, "transfer_s")
    if transfer_s <= 0:
        abort(400, "Transfer time must be above zero.")
    ready_s = max(0.0, _number(request.args, "ready_s"))
    if simulation.pair_windows is None:
        range_km = _number(request.args, "range_km")
        if range_km <= 0:
            abort(400, "Laser range must be above zero.")
        hops = fastest_laser_route(simulation, a, b, transfer_s, ready_s, range_km)
    else:
        hops = fastest_route(simulation, a, b, transfer_s, ready_s)
    return jsonify(hops=None if hops is None else [vars(hop) for hop in hops])


@app.get("/api/simulations/<simulation_id>/windows.csv")
def windows_csv(simulation_id: str):
    simulation = _simulation(simulation_id)
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["satellite_1", "satellite_2", "start_utc", "end_utc", "duration_s"])
    start = simulation.start.astimezone(timezone.utc)
    if simulation.pair_windows is None:
        a = _satellite_index(simulation, "a")
        pairs = [((a, j), spans) for j, spans in enumerate(simulation.windows_from(a))]
    else:
        pairs = simulation.pair_windows.items()
    for (i, j), spans in pairs:
        for opens, closes in spans:
            writer.writerow([
                simulation.satellites[i].name, simulation.satellites[j].name,
                *((start + timedelta(seconds=t)).strftime("%Y-%m-%dT%H:%M:%SZ") for t in (opens, closes)),
                round(closes - opens, 1),
            ])
    return Response(out.getvalue(), mimetype="text/csv", headers={"Content-Disposition": "attachment; filename=interlink-windows.csv"})


@app.get("/api/simulations/<simulation_id>/steps.csv")
def every_step_csv(simulation_id: str):
    simulation = _simulation(simulation_id)
    if not request.args and simulation.pair_windows is None:
        abort(400, "This simulation is too large to export every pair.")
    pairs = [_pair(simulation)] if request.args else list(simulation.pair_windows)
    return Response(steps_csv(simulation, pairs), mimetype="text/csv")
