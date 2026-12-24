"""Write this engine's answers for the interlink-web tests: python tools/export_reference.py ../interlink-web"""

import json
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from interlink.earth import sidereal_angle, sun_direction  # noqa: E402
from interlink.cable_routing import fastest_cable_route, working_stations  # noqa: E402
from interlink.elements import from_record  # noqa: E402
from interlink.ground import Pin  # noqa: E402
from interlink.large_routing import fastest_laser_route  # noqa: E402
from interlink.routing import fastest_route  # noqa: E402
from interlink.simulation import simulate  # noqa: E402

PINS = [Pin("Barcelona", 41.39, 2.17), Pin("Tokyo", 35.68, 139.69), Pin("Ushuaia", -54.8, -68.3)]
MIN_ELEVATION_DEG = 10
RANGE_KM = 5400

if len(sys.argv) != 2:
    sys.exit(__doc__)
target = Path(sys.argv[1]) / "test" / "reference.json"
cases = json.loads(target.read_text(encoding="utf-8"))  # the inputs stay, the answers are replaced

reference = []
for case in cases:
    records, start, hours, step_s = (case[key] for key in ("records", "start", "hours", "step_s"))
    when = datetime.fromisoformat(start)
    simulation = simulate([from_record(r) for r in records], when, hours, step_s, 20)
    last = len(records) - 1
    routes = []
    for a, b, ready in ((0, last, 0), (last, 0, 5000), (1, last, 9000)):
        if a != b:
            hops = fastest_route(simulation, a, b, 100, ready)
            routes.append({"a": a, "b": b, "ready_s": ready, "arrival_s": hops and hops[-1].end_s, "hops": hops and len(hops)})
    ground = simulation.with_pins(PINS, MIN_ELEVATION_DEG)
    pin_routes = []
    for a, b, ready in ((last + 1, last + 2, 0), (last + 3, last + 1, 4000), (0, last + 2, 1000)):
        free, limited = fastest_route(ground, a, b, 10, ready), fastest_laser_route(ground, a, b, 10, ready, RANGE_KM)
        by_cable = b > last and a > last and fastest_cable_route(ground, working_stations(), a, b, 0.001, ready, RANGE_KM, True)
        by_any = b > last and a > last and fastest_cable_route(ground, working_stations(), a, b, 0.001, ready, RANGE_KM, False)
        pin_routes.append({"a": a, "b": b, "ready_s": ready, "arrival_s": free and free[-1].end_s, "limited_arrival_s": limited and limited[-1].end_s,
                           "cable": [vars(hop) for hop in by_cable] if by_cable else None,
                           "cable_any_station": [vars(hop) for hop in by_any] if by_any else None})
    reference.append({
        "name": case["name"], "records": records, "start": start, "hours": hours, "step_s": step_s,
        "last_positions_km": simulation.positions_km[:, -1].round(6).tolist(),
        "windows": [[i, j, [[round(a, 4), round(b, 4)] for a, b in spans]] for (i, j), spans in simulation.pair_windows.items()],
        "routes": routes,
        "ground": {
            "pins": [vars(pin) for pin in PINS], "min_elevation_deg": MIN_ELEVATION_DEG, "range_km": RANGE_KM, "routes": pin_routes,
            "last_positions_km": ground.positions_km[last + 1:, -1].round(6).tolist(),
            "windows": [[i, j, [[round(a, 4), round(b, 4)] for a, b in spans]] for (i, j), spans in ground.pair_windows.items() if j > last],
        },
        "sidereal_angle": sidereal_angle(when), "sun": sun_direction(when),
    })
target.write_text(json.dumps(reference), encoding="utf-8")
print(f"{len(reference)} cases, {target.stat().st_size / 1e6:.1f} MB")
