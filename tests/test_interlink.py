import csv
import io
import json
import os
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

from interlink import celestrak
from interlink.cable_routing import CABLE_DETOUR, CABLE_KM_S, fastest_cable_route, working_stations
from interlink.docked import docked_to
from interlink.elements import ElementsError, from_record, parse_tle_text
from interlink.ground import Pin, elevation_deg, over_ground_km, pin_positions_km
from interlink.large_routing import fastest_laser_route
from interlink.relay_routing import ONEWEB_STATIONS, STATION_ELEVATION_DEG, fastest_relay_route
from interlink.routing import LIGHT_KM_S, fastest_route
from interlink.server import app
from interlink.simulation import ALL_PAIRS_LIMIT, Excluded, Simulation, SimulationError, simulate, simulate_large
from interlink.visibility import EARTH_RADIUS_KM, clearance_km, windows

PRESETS = {p["id"]: p for p in json.loads((Path(__file__).with_name("presets.json")).read_text())}
MAY_2019 = datetime(2019, 5, 7, 12, tzinfo=timezone.utc)


def run_preset(name, **changes):
    preset = PRESETS[name]
    start = datetime.fromisoformat(preset["start"]).replace(tzinfo=timezone.utc)
    satellites = [from_record(r) for r in preset["satellites"]]
    options = {"hours": preset["hours"], "step_s": preset["step_s"], "margin_km": 20} | changes
    return simulate(satellites, start, **options)


def index(simulation, name):
    return [s.name for s in simulation.satellites].index(name)


# Geometry

def test_clearance_matches_brute_force_along_the_segment():
    rng = np.random.default_rng(1)
    r1, r2 = (d / np.linalg.norm(d, axis=1, keepdims=True) * rng.uniform(6700, 42000, (300, 1)) for d in rng.normal(size=(2, 300, 3)))
    t = np.linspace(0, 1, 20001)[:, None]
    brute = [np.linalg.norm(p + t * (q - p), axis=1).min() - EARTH_RADIUS_KM - 20 for p, q in zip(r1, r2)]
    assert clearance_km(r1, r2, 20) == pytest.approx(brute, abs=1.0)


def test_satellite_directly_above_another_is_visible():
    # The thesis formula measures to the infinite line and reports this pair as blocked.
    assert clearance_km(np.array([7000.0, 0, 0]), np.array([42164.0, 0, 0]), 20) == pytest.approx(602)


def test_opposite_satellites_are_blocked():
    assert clearance_km(np.array([7000.0, 0, 0]), np.array([-7000.0, 0, 0]), 20) == pytest.approx(-6398)


def test_window_edges_are_interpolated():
    assert windows(np.array([0.0, 10, 20, 30]), np.array([-1.0, 1, 1, -3])) == [(5.0, 22.5)]
    assert windows(np.array([0.0, 10]), np.array([1.0, 1])) == [(0.0, 10.0)]
    assert windows(np.array([0.0, 10]), np.array([-1.0, -1])) == []


# Cases from the thesis

def test_satellite_always_sees_itself():
    twice = [from_record(PRESETS["classic"]["satellites"][0])] * 2
    simulation = simulate(twice, datetime(2008, 5, 22, 12, tzinfo=timezone.utc), 12, 60, 20)
    assert simulation.windows_between(0, 1) == [(0.0, 43200.0)]


def test_geostationary_satellites_always_see_each_other():
    simulation = run_preset("anik")
    assert all(spans == [(0.0, 86400.0)] for spans in simulation.pair_windows.values())


def test_egyptsat_trmm_has_seven_windows():
    simulation = run_preset("classic")
    assert len(simulation.windows_between(index(simulation, "EGYPTSAT 1"), index(simulation, "TRMM"))) == 7


# Routing

def simulation_with(pair_windows, count):
    satellite = from_record(PRESETS["anik"]["satellites"][0])
    every = {(i, j): pair_windows.get((i, j), []) for i in range(count) for j in range(i + 1, count)}
    return Simulation([satellite] * count, MAY_2019, np.array([0.0, 1000.0]), np.zeros((count, 2, 3)), 20, every)


def test_route_waits_for_windows_and_beats_the_direct_link():
    simulation = simulation_with({(0, 2): [(800, 1000)], (0, 1): [(0, 50), (100, 300)], (1, 2): [(150, 260), (400, 600)]}, 3)
    hops = fastest_route(simulation, 0, 2, 100)
    assert [(h.sender, h.receiver, h.start_s, h.end_s) for h in hops] == [(0, 1, 100, 200), (1, 2, 400, 500)]
    assert [(h.sender, h.receiver) for h in fastest_route(simulation, 0, 2, 100, ready_s=250)] == [(0, 2)]


def test_no_route_when_windows_are_too_short():
    assert fastest_route(simulation_with({(0, 1): [(0, 50)]}, 2), 0, 1, 100) is None


def test_iridium_route_hops_fit_inside_windows():
    simulation = run_preset("iridium")
    source, target = index(simulation, "Iridium 7"), index(simulation, "Iridium 2")
    hops = fastest_route(simulation, source, target, 100)
    assert (hops[0].sender, hops[-1].receiver) == (source, target)
    for hop in hops:
        assert any(a <= hop.start_s and hop.end_s <= b for a, b in simulation.windows_between(hop.sender, hop.receiver))
    assert hops[-1].end_s < simulation.windows_between(source, target)[0][0]


# Input

def test_bad_checksum_is_reported_by_name():
    record = PRESETS["anik"]["satellites"][0]
    with pytest.raises(ElementsError, match="Anik G1: line 1 fails its checksum"):
        parse_tle_text(f"{record['name']}\n{record['line1'][:-1]}5\n{record['line2']}")


def test_pasted_text_accepts_names_and_bare_sets():
    first, second = PRESETS["anik"]["satellites"][:2]
    text = f"0 {first['name']}\n{first['line1']}\n{first['line2']}\n\n{second['line1']}\n{second['line2']}\n"
    assert [r["name"] for r in parse_tle_text(text)] == ["Anik G1", "Satellite 28378"]


OMM_CSV = """OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DOT,MEAN_MOTION_DDOT
IRIDIUM 7,1997-020B,2019-05-07T12:00:00.000000,14.34,.0002,86.4,100,90,270,0,U,{number},999,1,.00003,.000001,0
"""


def test_celestrak_csv_supports_six_digit_catalog_numbers():
    satellite = from_record(celestrak.records_from_csv(OMM_CSV.format(number=101750))[0])
    assert satellite.catalog_number == 101750
    assert satellite.epoch - MAY_2019 < timedelta(seconds=1)


def test_celestrak_group_is_downloaded_once(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(celestrak, "CACHE_DIR", tmp_path)
    monkeypatch.setattr(celestrak, "_download", lambda group: calls.append(group) or OMM_CSV.format(number=24793))
    assert celestrak.load_group("starlink") == celestrak.load_group("starlink")
    assert calls == ["starlink"]


def test_the_last_copy_is_used_when_celestrak_fails(tmp_path, monkeypatch):
    def fail(group):
        raise celestrak.CelestrakError("not answering")

    monkeypatch.setattr(celestrak, "CACHE_DIR", tmp_path)
    monkeypatch.setattr(celestrak, "_download", lambda group: OMM_CSV.format(number=24793))
    records, saved_at = celestrak.load_group("geo")
    assert saved_at is None
    monkeypatch.setattr(celestrak, "_download", fail)
    old = time.time() - 5 * 3600
    os.utime(tmp_path / "geo.csv", (old, old))
    assert celestrak.load_group("geo") == (records, pytest.approx(old, abs=1))
    with pytest.raises(celestrak.CelestrakError):
        celestrak.load_group("galileo")


def test_every_group_in_the_list_works():
    """Positions, windows and paths, also between pins, with 8 satellites of each group from 2026-12-24."""
    samples = json.loads(Path(__file__).with_name("groups.json").read_text(encoding="utf-8"))
    assert list(samples) == list(celestrak.GROUPS) == list(json.loads(app.test_client().get("/api/sources").text)["groups"])
    cities = [Pin("Barcelona", 41.39, 2.16), Pin("Madrid", 40.42, -3.7)]
    for group, text in samples.items():
        satellites = [from_record(record) for record in celestrak.records_from_csv(text)]
        found = simulate(satellites, datetime(2026, 12, 24, 12, tzinfo=timezone.utc), 24, 60, 20).with_pins(cities, 0)
        count = len(found.satellites)
        assert count == 8 and np.isfinite(found.positions_km).all(), group
        for start, end in ((0, 1), (count, count + 1)):
            route, same = fastest_route(found, start, end, 0.001, 0), fastest_laser_route(found, start, end, 0.001, 0, None)
            assert route and same and same[-1].end_s == pytest.approx(route[-1].end_s, abs=1e-3), group


def test_celestrak_requests_pause_after_an_error(monkeypatch):
    calls = []

    def refuse(request, timeout):
        calls.append(request)
        raise urllib.error.HTTPError(request.full_url, 403, "Forbidden", {}, None)

    monkeypatch.setattr(celestrak, "_paused_until", 0.0)
    monkeypatch.setattr(urllib.request, "urlopen", refuse)
    for message in ("is not answering now", "tried again in 15 minutes"):
        with pytest.raises(celestrak.CelestrakError, match=message):
            celestrak._download("starlink")
    assert len(calls) == 1


def test_a_group_already_sent_to_this_connection_does_not_stop_the_others(tmp_path, monkeypatch):
    calls = []

    def answer(request, timeout):
        calls.append(request.full_url)
        if "GROUP=weather" in request.full_url:
            text = (b"GP data has not updated since your last successful\ndownload of GROUP=weather at 2026-12-24 18:15:29 UTC.\n"
                    b"Data is updated once every 2 hours.\n")
            raise urllib.error.HTTPError(request.full_url, 403, "Forbidden", {}, io.BytesIO(text))
        return io.BytesIO(OMM_CSV.format(number=24793).encode())

    monkeypatch.setattr(celestrak, "CACHE_DIR", tmp_path)
    monkeypatch.setattr(celestrak, "_paused_until", 0.0)
    monkeypatch.setattr(celestrak, "_already_sent_until", {})
    monkeypatch.setattr(urllib.request, "urlopen", answer)
    for _ in range(2):
        with pytest.raises(celestrak.AlreadySentError, match="already sent this group"):
            celestrak.load_group("weather")
    assert len(calls) == 1
    records, saved_at = celestrak.load_group("geo")
    assert records and saved_at is None
    old = time.time() - 5 * 3600
    (tmp_path / "weather.csv").write_text(OMM_CSV.format(number=24793), encoding="utf-8")
    os.utime(tmp_path / "weather.csv", (old, old))
    assert celestrak.load_group("weather") == (celestrak.records_from_csv(OMM_CSV.format(number=24793)), None)  # it is not a failure


def test_simulation_limits():
    satellites = [from_record(r) for r in PRESETS["anik"]["satellites"]]
    with pytest.raises(SimulationError, match="between 2 and"):
        simulate(satellites[:1], MAY_2019, 1, 60, 20)
    with pytest.raises(SimulationError, match="time steps"):
        simulate(satellites, MAY_2019, 1000, 1, 20)


# API

def test_api_round_trip():
    client = app.test_client()
    body = {"satellites": PRESETS["anik"]["satellites"], "start": "2019-05-07T12:00+00:00", "hours": 2, "step_s": 60, "margin_km": 20}
    created = client.post("/api/simulations", json=body)
    assert created.status_code == 200 and created.json["steps"] == 121
    base = f"/api/simulations/{created.json['id']}"
    assert client.get(f"{base}/pair?a=0&b=1").status_code == 200
    assert client.post(f"{base}/route", json={"a": 0, "b": 1, "transfer_s": 100, "ready_s": 0}).json["hops"][0]["end_s"] == pytest.approx(100, abs=0.3)
    assert client.post(f"{base}/windows.csv", json={}).text.count("\n") == 7
    assert "Anik G1" not in client.post(f"{base}/windows.csv", json={"hidden": [0]}).text
    assert client.post(f"{base}/windows.csv", json={"hidden": [99]}).status_code == 400
    pairs = len(body["satellites"]) * (len(body["satellites"]) - 1) // 2
    assert client.post(f"{base}/steps.csv", json={}).text.count("\n") == 1 + pairs * 121
    header, *rows = csv.reader(client.post(f"{base}/steps.csv", json={"a": 1, "b": 0}).text.splitlines())
    assert len(rows) == 121 and rows[-1][:2] == ["2019-05-07T14:00:00Z", "7200.000"]
    assert dict(zip(header, rows[0]))["satellite_1"] == body["satellites"][1]["name"]
    assert client.post(f"{base}/steps.csv", json={"a": 0}).status_code == 400
    assert client.get(f"{base}/pair?a=0&b=9").status_code == 400
    assert client.post("/api/simulations", json=body | {"satellites": []}).json["error"].startswith("Select between")


def test_large_simulation_agrees_with_a_normal_one():
    preset = PRESETS["iridium"]
    client = app.test_client()
    body = {"satellites": preset["satellites"], "start": preset["start"] + "+00:00", "hours": 6, "step_s": 60, "margin_km": 20}
    satellites = [from_record(r) for r in body["satellites"]]
    normal = simulate(satellites, datetime.fromisoformat(body["start"]), 6, 60, 20)
    copies = ALL_PAIRS_LIMIT // len(satellites) + 1
    created = client.post("/api/simulations", json=body | {"satellites": body["satellites"] * copies}).json
    base = f"/api/simulations/{created['id']}"
    assert created["windows"] is None and created["positions_km"] is None
    assert len(client.get(f"{base}/positions").data) == len(satellites) * copies * created["steps"] * 12
    found = client.get(f"{base}/sight?a=0").json["windows"]
    for j in range(1, len(satellites)):
        assert np.allclose(found[j], normal.windows_between(0, j), atol=0.1)
    assert client.post(f"{base}/windows.csv", json={"a": 0}).text.count("\n") == 1 + sum(map(len, found))
    assert client.post(f"{base}/steps.csv", json={}).status_code == 400


def test_large_simulation_names_what_it_leaves_out():
    good = celestrak.records_from_csv(OMM_CSV.format(number=24793))[0]
    broken = {"name": "Broken", "omm": good["omm"] | {"OBJECT_NAME": "Broken", "ECCENTRICITY": "-0.5"}}
    body = {"satellites": [broken] + [good] * ALL_PAIRS_LIMIT, "start": f"{good['omm']['EPOCH']}+00:00", "hours": 1, "step_s": 60, "margin_km": 0}
    created = app.test_client().post("/api/simulations", json=body).json
    assert len(created["satellites"]) == ALL_PAIRS_LIMIT
    [left_out] = created["excluded"]
    assert left_out["index"] == 0 and left_out["reason"].startswith("Broken")


# A real Starlink on its way down. SGP4 brings it to the ground in about 12 days, and at 60 days puts it at 33,800 km.
FALLING = """OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DOT,MEAN_MOTION_DDOT
STARLINK-5463,2023-021AX,2026-12-23T06:00:02.000160,15.92700026,.00033671,69.9934,141.8245,279.2796,348.1997,0,U,55673,999,592,.31004726E-2,.1060889E-1,.50489509E-3"""


def test_a_satellite_that_would_have_come_down_is_left_out():
    falling = from_record(celestrak.records_from_csv(FALLING)[0])
    satellites = [falling] + [from_record(r) for r in PRESETS["anik"]["satellites"]]
    run = lambda days, how=simulate: how(satellites, falling.epoch + timedelta(days=days), 1, 60, 20)  # noqa: E731
    assert run(3).excluded == ()
    for days in (15, 60, 400):
        simulation = run(days)
        [left_out] = simulation.excluded
        assert left_out == Excluded(0, "STARLINK-5463 (it would have come down by this date)", True)
        assert simulation.satellites == satellites[1:] and len(simulation.positions_km) == len(satellites) - 1
    assert run(60, simulate_large).excluded == run(60).excluded
    with pytest.raises(SimulationError, match="still be in orbit"):
        simulate([falling, falling], falling.epoch + timedelta(days=60), 1, 60, 20)


def test_large_route_arrives_when_the_normal_one_does():
    preset = PRESETS["iridium"]
    satellites = [from_record(r) for r in preset["satellites"]]
    start, last = datetime.fromisoformat(preset["start"]).replace(tzinfo=timezone.utc), len(satellites) - 1
    normal, large = (run(satellites, start, 12, 60, 20) for run in (simulate, simulate_large))
    for a, b, transfer, ready in ((0, last, 100, 0), (last, 1, 100, 5000), (2, 5, 700, 1234)):
        expected = fastest_route(normal, a, b, transfer, ready)
        found = fastest_laser_route(large, a, b, transfer, ready, 1e6)
        assert (found is None) == (expected is None)
        assert found is None or abs(found[-1].end_s - expected[-1].end_s) < 0.1
        for hop in fastest_laser_route(large, a, b, transfer, ready, 5400) or []:
            during = (large.times_s >= hop.start_s) & (large.times_s <= hop.end_s)
            gap = large.positions_km[hop.sender] - large.positions_km[hop.receiver]
            assert (np.linalg.norm(gap, axis=-1)[during] <= 5400).all()


def test_laser_range_is_optional_with_any_number_of_satellites():
    client, records = app.test_client(), PRESETS["iridium"]["satellites"]
    body = {"start": PRESETS["iridium"]["start"] + "+00:00", "hours": 6, "step_s": 60, "margin_km": 20}
    ask = {"a": 0, "b": len(records) - 1, "transfer_s": 100, "ready_s": 0}
    copies = ALL_PAIRS_LIMIT // len(records) + 1
    normal, large = (f"/api/simulations/{client.post('/api/simulations', json=body | {'satellites': chosen}).json['id']}/route"
                     for chosen in (records, records * copies))
    free = client.post(normal, json=ask | {"range_km": None}).json["hops"]
    limited = client.post(normal, json=ask | {"range_km": 5400}).json["hops"]
    assert limited != free
    for range_km, expected in ((None, free), (5400, limited)):
        same = client.post(large, json=ask | {"range_km": range_km}).json["hops"]
        assert (same is None) == (expected is None)
        assert same is None or same[-1]["end_s"] == pytest.approx(expected[-1]["end_s"], abs=1e-3)


def test_hops_last_the_transfer_plus_the_time_light_takes():
    normal = run_preset("iridium")
    checked, count = 0, len(normal.satellites)
    for target in range(1, count):
        routes = [fastest_route(normal, 0, target, 0.01, 1000), fastest_laser_route(normal, 0, target, 0.01, 1000, 1e6)]
        assert (routes[0] is None) == (routes[1] is None)
        if routes[0]:
            assert routes[0][-1].end_s == pytest.approx(routes[1][-1].end_s, abs=1e-6)
        for hop in [hop for hops in routes for hop in hops or []]:
            checked += 1
            light = float(normal.distances_km(hop.sender, hop.receiver, hop.start_s)) / 299792.458
            assert hop.end_s - hop.start_s == pytest.approx(0.01 + light, abs=1e-9)
    assert checked > count


def test_a_route_never_uses_a_hidden_satellite():
    normal = run_preset("iridium")
    last = len(normal.satellites) - 1
    free = fastest_route(normal, 0, last, 100)
    hidden = [free[0].receiver]
    assert len(free) > 1
    found = [fastest_route(normal, 0, last, 100, 0, hidden), fastest_laser_route(normal, 0, last, 100, 0, 1e6, hidden)]
    assert all(hop.receiver not in hidden for hops in found for hop in hops)
    assert abs(found[0][-1].end_s - found[1][-1].end_s) < 0.1


# Pins on the ground

BARCELONA, TOKYO = Pin("Barcelona", 41.39, 2.17), Pin("Tokyo", 35.68, 139.69)


def test_elevation_from_the_ground():
    [[pole], [equator]] = (pin_positions_km(Pin("", lat, 0), MAY_2019, np.array([0.0])) for lat in (90, 0))
    assert elevation_deg(pole, pole * 1.2) == pytest.approx(90)
    assert elevation_deg(pole, pole + np.array([1000.0, 0, 0])) == pytest.approx(0)
    assert elevation_deg(equator, equator + np.array([0, 0, 500.0])) == pytest.approx(0)
    assert elevation_deg(pole, -pole) == pytest.approx(-90)
    [lifted] = pin_positions_km(BARCELONA, MAY_2019, np.array([0.0]))
    assert elevation_deg(lifted, lifted * 1.2) == pytest.approx(89.81, abs=0.01)  # the vertical does not go through the centre


def test_a_geostationary_satellite_stays_at_the_same_elevation():
    simulation = run_preset("anik").with_pins([Pin("Ottawa", 45.42, -75.7), BARCELONA], 5)
    count = len(simulation.satellites)
    heights = simulation.quality_between(count, index(simulation, "Anik G1"))
    assert np.ptp(heights) < 0.5 and heights.min() > 0
    assert simulation.windows_between(0, count) == [(0.0, 86400.0)] and simulation.windows_between(0, count + 1) == []


def test_a_path_goes_up_through_satellites_and_down():
    normal = run_preset("iridium").with_pins([BARCELONA, TOKYO, Pin("Paris", 48.86, 2.35)], 10)
    count = len(normal.satellites)
    for route in (lambda hidden: fastest_route(normal, count, count + 1, 10, 0, hidden),
                  lambda hidden: fastest_laser_route(normal, count, count + 1, 10, 0, 1e6, hidden)):
        hops = route([])
        assert len(hops) >= 2 and all(hop.receiver < count for hop in hops[:-1])
        for hop in hops:
            assert any(a <= hop.start_s and hop.end_s <= b for a, b in normal.windows_between(hop.sender, hop.receiver))
        assert all(hop.receiver != hops[0].receiver for hop in route([hops[0].receiver]))


def test_pins_can_change_and_are_checked():
    first = run_preset("iridium")
    changed = first.with_pins([TOKYO], 30).with_pins([BARCELONA], 10)
    same = first.with_pins([BARCELONA], 10)
    assert changed.pair_windows == same.pair_windows and np.array_equal(changed.positions_km, same.positions_km)
    assert changed.with_pins([], 10).pair_windows == first.pair_windows
    with pytest.raises(SimulationError, match="latitude"):
        first.with_pins([Pin("X", 91, 0)], 10)
    with pytest.raises(SimulationError, match="minimum elevation"):
        first.with_pins([], 90)


def test_pins_through_the_api():
    client, records = app.test_client(), PRESETS["iridium"]["satellites"]
    body = {"start": PRESETS["iridium"]["start"] + "+00:00", "hours": 6, "step_s": 60, "margin_km": 20}
    pins = {"pins": [vars(BARCELONA), vars(TOKYO)], "min_elevation_deg": 10}
    a, arrivals = len(records), []
    for copies in (1, ALL_PAIRS_LIMIT // len(records) + 1):
        base, count = f"/api/simulations/{client.post('/api/simulations', json=body | {'satellites': records * copies}).json['id']}", a * copies
        found = client.post(f"{base}/pins", json=pins).json
        assert (found["windows"] is None) == (copies > 1)
        assert len(client.get(f"{base}/sight?a={count}").json["windows"]) == count + 2
        assert client.get(f"{base}/pair?a={count}&b=0").status_code == 200
        assert client.get(f"{base}/pair?a={count}&b={count + 1}").status_code == 400
        ask = {"a": count, "b": count + 1, "transfer_s": 10, "ready_s": 0, "range_km": 5400}
        arrivals.append(client.post(f"{base}/route", json=ask).json["hops"][-1]["end_s"])
        header, first, *_ = csv.reader(client.post(f"{base}/steps.csv", json={"a": count, "b": 0}).text.splitlines())
        row = dict(zip(header, first))
        assert (row["satellite_1"], row["clearance_km"]) == ("Barcelona", "") and -90 <= float(row["elevation_deg"]) <= 90
        assert "Barcelona" in client.post(f"{base}/windows.csv", json={"a": count}).text
    assert arrivals[0] == pytest.approx(arrivals[1], abs=1e-3)
    assert client.post(f"{base}/pins", json={"pins": [{"name": "X", "lat": 99, "lon": 0}], "min_elevation_deg": 10}).status_code == 400


# Down to a cable

def test_distance_over_the_ground():
    assert over_ground_km(BARCELONA, TOKYO) == pytest.approx(10414, abs=5)
    assert over_ground_km(Pin("", 0, 179), Pin("", 0, -179)) == pytest.approx(222.4, abs=0.1)
    assert over_ground_km(BARCELONA, BARCELONA) == 0


def test_a_path_goes_down_to_a_cable_as_soon_as_a_satellite_sees_a_station():
    normal = run_preset("iridium").with_pins([BARCELONA, TOKYO], 10)
    count, stations = len(normal.satellites), working_stations()
    whole = normal.with_pins([BARCELONA, TOKYO, *stations], 10)
    for ready in range(0, 20000, 2500):
        hops = fastest_cable_route(normal, stations, count, count + 1, 0.001, ready, None, False, "first")
        *passes, down, by_cable = hops
        assert (hops[0].sender, by_cable.receiver, by_cable.sender) == (count, count + 1, down.receiver)
        assert by_cable.end_s - by_cable.start_s == pytest.approx(by_cable.cable_km / CABLE_KM_S)
        assert by_cable.cable_km == pytest.approx(CABLE_DETOUR * over_ground_km(stations[down.receiver - count - 2], TOKYO))
        for hop in hops[:-1]:
            assert any(a <= hop.start_s + 1e-6 and hop.end_s <= b + 1e-6 for a, b in whole.windows_between(hop.sender, hop.receiver))
        for hop in passes[1:]:  # by laser only from a satellite that sees no station
            assert not any(a <= hop.start_s <= b for i in range(len(stations)) for a, b in whole.windows_between(hop.sender, count + 2 + i))
    hidden = [hops[0].receiver]
    assert all(hop.receiver not in hidden for hop in fastest_cable_route(normal, stations, count, count + 1, 0.001, ready, None, False, "first", hidden) or [])


def test_any_station_gives_the_fastest_path_to_a_place_without_a_dish():
    normal = run_preset("iridium").with_pins([BARCELONA, TOKYO], 10)
    count, stations = len(normal.satellites), working_stations()
    whole = normal.with_pins([BARCELONA, TOKYO, *stations], 10)
    for ready in (0, 7000):  # the fastest path to each station, found apart, plus its cable
        by_hand = min(
            hops[-1].end_s + CABLE_DETOUR * over_ground_km(station, TOKYO) / CABLE_KM_S
            for i, station in enumerate(stations)
            if (hops := fastest_route(whole, count, count + 2 + i, 0.001, ready))
        )
        hops = fastest_cable_route(normal, stations, count, count + 1, 0.001, ready, None, False, "any")
        assert hops[-1].end_s == pytest.approx(by_hand, abs=1e-4)
        assert hops[-1].end_s <= fastest_cable_route(normal, stations, count, count + 1, 0.001, ready, None, False, "first")[-1].end_s


@pytest.mark.parametrize("target", ["dish", "internet", "satellite"])
def test_a_place_without_a_dish_starts_from_the_best_station(target):
    normal = run_preset("iridium").with_pins([BARCELONA, TOKYO], 10)
    count, near = len(normal.satellites), [each for each in working_stations() if over_ground_km(each, BARCELONA) < 3000 or over_ground_km(each, TOKYO) < 1500]
    whole = normal.with_pins([BARCELONA, TOKYO, *near], 10)
    cable_s = lambda station, end: CABLE_DETOUR * over_ground_km(station, end) / CABLE_KM_S
    end = 5 if target == "satellite" else count + 1
    ways_down = [(count + 2 + i, cable_s(each, TOKYO)) for i, each in enumerate(near)] if target == "internet" else [(end, 0)]
    by_hand = min(  # every pair of stations, each with its own search
        hops[-1].end_s + down
        for i, each in enumerate(near) for goal, down in ways_down
        if goal != count + 2 + i and (hops := fastest_route(whole, count + 2 + i, goal, 0.001, 3000 + cable_s(each, BARCELONA)))
    )
    hops = fastest_cable_route(normal, near, count, end, 0.001, 3000, None, True, "any" if target == "internet" else None)
    assert hops[-1].end_s == pytest.approx(by_hand, abs=1e-4)
    assert (hops[0].sender, hops[-1].receiver) == (count, end)
    assert hops[0].cable_km > 0 and all(one.receiver == two.sender and one.end_s <= two.start_s for one, two in zip(hops, hops[1:]))


def test_parts_of_the_station_at_an_end_of_a_path_do_not_pass_its_message_on():
    samples = json.loads(Path(__file__).with_name("groups.json").read_text(encoding="utf-8"))
    records = celestrak.records_from_csv(samples["stations"])
    client, body = app.test_client(), {"satellites": records, "start": "2026-12-24T18:30:00+00:00", "hours": 6, "step_s": 30, "margin_km": 20}
    normal = simulate([from_record(record) for record in records], datetime(2026, 12, 24, 18, 30, tzinfo=timezone.utc), 6, 30, 20)
    iss, tianhe = index(normal, "ISS (ZARYA)"), index(normal, "CSS (TIANHE)")
    docked = {normal.names[i] for i in docked_to(normal, iss, tianhe)}
    assert docked == {"CSS (MENGTIAN)", "PROGRESS-MS 34", "SOYUZ-MS 29", "PROGRESS-MS 36", "CYGNUS NG-25"}
    assert docked_to(normal.with_pins([BARCELONA], 10), index(normal, "DUPLEX"), len(records)) == set()

    assert len(fastest_route(normal, iss, tianhe, 0.001, 1500)) == 3  # the detour that the page avoids
    url = f"/api/simulations/{client.post('/api/simulations', json=body).json['id']}/route"
    for range_km in (None, 1e6):
        hops = client.post(url, json={"a": iss, "b": tianhe, "transfer_s": 0.001, "ready_s": 1500, "range_km": range_km}).json["hops"]
        assert [(hop["sender"], hop["receiver"]) for hop in hops] == [(iss, tianhe)]


def test_cable_route_through_the_api():
    client, records = app.test_client(), PRESETS["iridium"]["satellites"]
    body = {"satellites": records, "start": PRESETS["iridium"]["start"] + "+00:00", "hours": 3, "step_s": 60, "margin_km": 20}
    base, count = f"/api/simulations/{client.post('/api/simulations', json=body).json['id']}", len(records)
    client.post(f"{base}/pins", json={"pins": [vars(BARCELONA), vars(TOKYO)], "min_elevation_deg": 10})
    ask = {"a": count, "b": count + 1, "transfer_s": 0.001, "ready_s": 0, "range_km": None, "cable_from": False, "cable_to": "first"}
    assert client.post(f"{base}/cable-route", json=ask).json["hops"][-1]["cable_km"] > 0
    assert client.post(f"{base}/cable-route", json=ask | {"cable_from": True, "cable_to": None, "b": 0}).json["hops"][0]["cable_km"] > 0
    assert client.post(f"{base}/cable-route", json=ask | {"cable_to": "any", "b": 0}).status_code == 400
    assert client.post(f"{base}/cable-route", json=ask | {"cable_from": None}).status_code == 400
    assert client.get("/api/sources").json["cable"] == {"km_s": CABLE_KM_S, "detour": CABLE_DETOUR}


# OneWeb: one satellite, a station and a cable

@pytest.mark.parametrize("name", ["Barcelona", "satellite"])
def test_a_message_through_one_satellite_takes_the_best_station_it_sees(name):
    normal, stations = run_preset("iridium").with_pins([BARCELONA, TOKYO], 30), working_stations(ONEWEB_STATIONS)
    count, step_s = len(normal.satellites), float(normal.times_s[1])
    whole = normal.with_pins([BARCELONA, TOKYO, *stations], 0)
    ids = np.arange(len(stations)) + count + 2
    cable_s = np.array([CABLE_DETOUR * over_ground_km(station, TOKYO) / CABLE_KM_S for station in stations])
    source, at_once, waits = count if name == "Barcelona" else 3, 0, 0
    for k in range(0, len(normal.times_s) - 1, 15):
        best = np.inf  # tried by hand at this moment
        for i in range(count) if source == count else [source]:
            if source == count and whole.link_quality(count, np.array([i]))[0, k] <= 30:
                continue
            up_s = 0.001 + whole.distances_km(count, i, k * step_s) / LIGHT_KM_S if source == count else 0
            sees = whole.link_quality(i, ids)[:, k] > STATION_ELEVATION_DEG
            down_s = 0.001 + whole.distances_km(i, ids, np.full(len(ids), k * step_s)) / LIGHT_KM_S
            best = min(best, float(np.where(sees, up_s + down_s + cable_s, np.inf).min()))
        hops = fastest_relay_route(normal, stations, source, count + 1, 0.001, k * step_s)
        if best < np.inf:
            assert hops[-1].end_s - k * step_s == pytest.approx(best, abs=1e-4)
            at_once += 1
        elif hops:
            assert hops[0].start_s > k * step_s
            waits += 1
        if hops:
            assert len(hops) == (3 if source == count else 2) and (hops[0].sender, hops[-1].receiver) == (source, count + 1)
            assert all(one.receiver == two.sender and one.end_s == two.start_s for one, two in zip(hops, hops[1:]))  # nothing waits in space
    assert at_once > 5 and waits > 5


def test_a_message_without_a_station_in_sight_does_not_arrive():
    normal = run_preset("iridium").with_pins([BARCELONA, TOKYO], 10)
    count, near = len(normal.satellites), [each for each in working_stations(ONEWEB_STATIONS) if over_ground_km(each, BARCELONA) < 3000]
    far = [each for each in working_stations(ONEWEB_STATIONS) if over_ground_km(each, BARCELONA) > 15000]
    ask = (count, count + 1, 0.001, 0)
    assert far and fastest_relay_route(normal, far, *ask) is None
    hops = fastest_relay_route(normal, near, *ask)
    other = fastest_relay_route(normal, near, *ask, hidden=[hops[0].receiver])
    assert other is None or other[0].receiver != hops[0].receiver
    with pytest.raises(ValueError, match="Only a pin"):
        fastest_relay_route(normal, near, count, 0, 0.001, 0)


def test_relay_route_through_the_api():
    client, records = app.test_client(), PRESETS["iridium"]["satellites"]
    body = {"satellites": records, "start": PRESETS["iridium"]["start"] + "+00:00", "hours": 3, "step_s": 60, "margin_km": 20}
    base, count = f"/api/simulations/{client.post('/api/simulations', json=body).json['id']}", len(records)
    client.post(f"{base}/pins", json={"pins": [vars(BARCELONA), vars(TOKYO)], "min_elevation_deg": 10})
    ask = {"a": count, "b": count + 1, "transfer_s": 0.001, "ready_s": 0}
    assert client.post(f"{base}/relay-route", json=ask).json["hops"][-1]["cable_km"] > 0
    assert client.post(f"{base}/relay-route", json=ask | {"b": 0}).status_code == 400
    stations = client.get("/api/sources").json["stations"]
    assert len(stations["starlink"]) > 200 and len(stations["oneweb"]) == 40
