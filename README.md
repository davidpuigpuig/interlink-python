# Interlink

Line-of-sight windows and relay routes between satellites, computed in Python and shown on a local web page.

Python version of the tool from David Puig's bachelor's thesis, *Study of the interlink between small satellites in a constellation* (UPC ESEIAAT, 2019).
`interlink-web` is the same page with the calculations in the browser, for hosting without a server.

## Run

Needs Python 3.10 or newer and a browser with WebGL.

    python -m venv .venv
    source .venv/bin/activate        # Windows: .venv\Scripts\activate
    pip install -r requirements.txt
    python -m interlink

The page opens at http://localhost:8000. Use `--port 8080` if that port is taken.
Only this computer can reach it.

## Use

1. Click a live CelesTrak group in the left panel to bring in all of it, or press Add satellites to choose from the groups, your own TLE text or a file. You can mix several sources. The list on the left keeps them.
2. Set the start, duration, time step and margin, then run the simulation.
3. Click a satellite to make it the first of the pair. Shift-click to make it the second.
4. Click any window, chart or timeline row to jump to that moment. Space plays and pauses, arrow keys step.
5. In Pathfinder, find the fastest path for a message sent at the time shown and watch it travel. Download the results as CSV, or record a video.

## Large simulations

Up to 150 satellites, every pair is calculated. Above 150, all satellites move in the 3D view and windows are calculated from one satellite at a time, the first of the pair. Pathfinder finds contacts while it searches. The limit is 10 million positions (satellites x time steps): all of Starlink, about 11,000 satellites, fits for 6 hours at 30 s per step. Satellites that would have come down by the chosen date, or that SGP4 cannot propagate, are left out in any simulation, and the page names them.

## Laser range

The maximum laser range limits the hops of a path, not the visibility windows. Empty means no limit. It starts at 5,400 km when every satellite is Starlink, the longest link reported for them, and empty for the rest.

## Pins on the ground

Ten cities are always in the list: tick one to use it. For any other place, add a pin, then click on the globe or type the name of a city. The pins you add can be renamed and removed, and any pin can be unticked to hide it. None of this needs a new run. Either end of a path can be a pin or a satellite. From pin to pin, the message goes up, through satellites, and down: it does not use other pins on the way. A satellite links with a pin when it is above the minimum elevation, 10 degrees to start with, or 50 when every satellite is OneWeb. The laser range does not limit these links.

## Space against cable

Between two pins, Find path sends a message **Through space** and another by **Direct cable**, the whole way by cable with no satellites, and compares them. This works with any constellation, supposing a dish at both pins. If the message has to wait more than a second for a satellite, there is no race to show: the cable wins, and the page gives the time through space with the waits included.


With Starlink satellites loaded, the globe shows the known Starlink ground stations: solid when working, hollow when planned. The list is unofficial, compiled by volunteers, and dates from June 2026.

In From and To, each pin has a **Starlink dish** or **Only internet**, such as a data centre. A place with only internet goes by cable to or from the station that makes the whole path fastest.

With only Starlink satellites shown and a pin as the destination, there is one more way: **Down to cable** leaves space at the first satellite that sees a working station and goes on by cable. When the message starts at a place with only internet, there is no Down to cable: it would go up and come straight down.

Cable times are an estimate: 1.4 times the distance over the ground, at 204,000 km/s. Both constants are in `interlink/cable_routing.py`.

## OneWeb

OneWeb's satellites have no links between them, so hops from one to another, **Through space**, are only a theoretical exercise, and the page says so. With only OneWeb shown and a pin as the destination, the real way runs too: **Down to cable** goes up to one satellite, straight down to a ground station that the same satellite sees, and on by cable. Of all the satellites and stations in sight, it takes the fastest. When no satellite sees both the pin and a station there is no service, and the page says when it comes back.

A dish links with satellites at least 50 degrees high, which can be changed in Min elevation. ECC Report 271 gives 50 to 60 for OneWeb. A station links from 10 degrees, inside the 5 to 15 that OneWeb gives. That constant is in `interlink/relay_routing.py`.

The list of stations is unofficial. The positions of the 44 come from the [map of the LEO-NET group](https://onlineacademiccommunity.uvic.ca/oneweb/) of the University of Victoria, as it was on 29 December 2026, rounded to 4 decimals. Three are not in service, so paths do not use them: the two in India, which were built but waiting for permission in September 2026, and the one planned in the Marshall Islands.

## Hiding satellites

Untick a satellite to take it out of the 3D view, the timeline, the paths and the CSV files, without running again. Tick it to bring it back. Keep selected removes every satellite that is not ticked. The expand button of the list opens it whole, to search, filter, hide or remove many at once. The expand button of the timeline opens a large timeline with every satellite, longest in sight first, to pick the few you want to follow.

## Saved simulations

**Save to a file** keeps the satellites with their orbital data, the start, the duration, the step, the margin, the pins, the minimum elevation and the path settings. **Open a saved one** restores them and runs the simulation again, with the same result even after CelesTrak updates its data.

**Copy a link to this path** puts the CelesTrak satellites in use, the pins, both ends and the changed settings after the `#` of the address. A link has no orbits and no date: it opens with those of the moment. Everything in it is checked before use.

## CSV files

- **All windows**: one row per window, with both satellites, start, end and duration.
- **Every step**, for one pair or all pairs: one row per pair and time step. Time, both positions (km, inertial TEME frame), distance, clearance of the link above the Earth plus the margin, and `in_sight` as 1 or 0. A link with a pin has `elevation_deg` instead of a clearance. Up to 1,000,000 rows, so that Excel can open it.

## Method

- SGP4 with the deep-space model, run from each satellite's own element epoch (`sgp4` library).
- Two satellites are in sight when the segment between them stays above a sphere of 6378 km plus the margin (20 km, as in the thesis). `interlink/visibility.py` explains the difference from Eq. 8 of Awad et al. (2012).
- A pin sees a satellite when its angle above the horizon exceeds the minimum elevation. Pins are at sea level on the WGS84 ellipsoid and turn with the Earth (Greenwich mean sidereal time). Terrain and refraction are not modelled.
- Relay routes use Dijkstra on arrival time. A hop takes the delay per hop (1 ms to start with, 100 s in the thesis) plus the time light needs for the distance, inside one uninterrupted window.
- A window or gap shorter than the time step can be missed. Lower the step for short contacts.
- Positions degrade with the age of the elements. The page warns beyond 14 days.

## Layout

| Path | Role |
|---|---|
| `interlink/elements.py` | TLE and CelesTrak records |
| `interlink/simulation.py` | Propagation and all pair windows |
| `interlink/visibility.py` | Clearance and window edges |
| `interlink/ground.py` | Pins: position and elevation |
| `interlink/routing.py` | Fastest relay |
| `interlink/docked.py` | Parts of one station, which do not relay for each other |
| `interlink/links.py` | Links open at a moment, for large simulations |
| `interlink/cable_routing.py` | Fastest path down to a Starlink station and on by cable |
| `interlink/relay_routing.py` | Path through one OneWeb satellite, down to a station and on by cable |
| `interlink/celestrak.py` | Live groups, cached for 2 hours. When CelesTrak fails, the last copy in `cache/` is used, with a warning that says its age. The same, without a warning, when it refuses to send a group again within 2 hours |
| `interlink/export.py` | CSV of every time step |
| `interlink/server.py` | JSON API and static files |
| `interlink/web/scene.js` | 3D view, independent of the server |
| `interlink/web/api.js` | The only file that calls the server |

## Tests

    pip install pytest
    python -m pytest

This engine is the reference for `interlink-web`. After changing a calculation here, write new expected answers for its tests:

    python tools/export_reference.py ../interlink-web

## Licence

The code is under the MIT licence, in `LICENSE`. The data, images, font and libraries below keep their own.

## Credits

Starlink stations: [starlink-ground-stations](https://huggingface.co/datasets/juliensimon/starlink-ground-stations) by Julien Simon (CC BY 4.0). OneWeb stations: positions from the [map of the LEO-NET group](https://onlineacademiccommunity.uvic.ca/oneweb/) of the University of Victoria, which states no licence. They are not covered by the MIT licence of this code. Cities: GeoNames (CC BY 4.0).
Orbital data: CelesTrak. Earth images: NASA Blue Marble and Black Marble, as packaged by three-globe (MIT).
3D library: three.js (MIT). Fonts: Red Hat Display and Red Hat Text (SIL OFL). Licences are next to the files.
