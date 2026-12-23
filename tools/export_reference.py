"""Write this engine's answers for the interlink-web tests: python tools/export_reference.py ../interlink-web"""

import json
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from interlink.celestrak import records_from_csv  # noqa: E402
from interlink.earth import sidereal_angle, sun_direction  # noqa: E402
from interlink.elements import from_record  # noqa: E402
from interlink.routing import fastest_route  # noqa: E402
from interlink.simulation import simulate  # noqa: E402

if len(sys.argv) != 2:
    sys.exit(__doc__)
web = Path(sys.argv[1])
presets = json.loads((ROOT / "interlink/data/presets.json").read_text(encoding="utf-8"))
saved = json.loads((web / "data/saved.json").read_text(encoding="utf-8"))
SAVED_COUNT = 25

cases = [(p["id"], p["satellites"], p["start"] + "+00:00", p["hours"], p["step_s"]) for p in presets]
for group in ("stations", "starlink", "geo", "gps-ops"):
    records = records_from_csv(saved["csv"][group])
    every = max(1, len(records) // SAVED_COUNT)
    cases.append((f"saved/{group}", records[::every][:SAVED_COUNT], saved["date"].replace("Z", "+00:00"), 6, 30))

reference = []
for name, records, start, hours, step_s in cases:
    when = datetime.fromisoformat(start)
    simulation = simulate([from_record(r) for r in records], when, hours, step_s, 20)
    last = len(records) - 1
    routes = []
    for a, b, ready in ((0, last, 0), (last, 0, 5000), (1, last, 9000)):
        if a != b:
            hops = fastest_route(simulation, a, b, 100, ready)
            routes.append({"a": a, "b": b, "ready_s": ready, "arrival_s": hops and hops[-1].end_s, "hops": hops and len(hops)})
    reference.append({
        "name": name, "records": records, "start": start, "hours": hours, "step_s": step_s,
        "last_positions_km": simulation.positions_km[:, -1].round(6).tolist(),
        "windows": [[i, j, [[round(a, 4), round(b, 4)] for a, b in spans]] for (i, j), spans in simulation.pair_windows.items()],
        "routes": routes, "sidereal_angle": sidereal_angle(when), "sun": sun_direction(when),
    })
target = web / "test" / "reference.json"
target.write_text(json.dumps(reference), encoding="utf-8")
print(f"{len(reference)} cases, {target.stat().st_size / 1e6:.1f} MB")
