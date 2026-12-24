"""Current orbital elements from CelesTrak, cached on disk.

CelesTrak updates every 2 hours and blocks clients that ask more often or keep
asking after an error: https://celestrak.org/usage-policy.php
"""

from __future__ import annotations

import csv
import io
import math
import time
import urllib.error
import urllib.request
from pathlib import Path

from .elements import ElementsError, from_omm

# By use: communications, stations with people, navigation and observing the Earth.
GROUPS = {
    "starlink": "Starlink",
    "oneweb": "OneWeb",
    "iridium-NEXT": "Iridium NEXT",
    "stations": "Space stations",
    "gps-ops": "GPS",
    "galileo": "Galileo",
    "glo-ops": "GLONASS",
    "beidou": "BeiDou",
    "weather": "Weather satellites",
    "geo": "Geostationary satellites",
}
CACHE_DIR = Path(__file__).resolve().parent.parent / "cache"
CACHE_SECONDS = 2 * 3600
PAUSE_AFTER_ERROR_SECONDS = 15 * 60

_paused_until = 0.0


class CelestrakError(RuntimeError):
    """CelesTrak data is unavailable. The message is written for the user."""


def _not_answering(minutes: int) -> str:
    """One failed request stops all of them, as CelesTrak asks, but not the groups that are saved already."""
    return (f"CelesTrak, the source of the orbits, is not answering now. Groups you have opened before still work. "
            f"The others can be tried again in {minutes} {'minute' if minutes == 1 else 'minutes'}.")


def _download(group: str) -> str:
    global _paused_until
    wait = _paused_until - time.time()
    if wait > 0:
        raise CelestrakError(_not_answering(math.ceil(wait / 60)))
    request = urllib.request.Request(
        f"https://celestrak.org/NORAD/elements/gp.php?GROUP={group}&FORMAT=csv",
        headers={"User-Agent": "interlink-local/1.0"},
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            text = response.read().decode("utf-8")
    except urllib.error.HTTPError as error:
        _paused_until = time.time() + PAUSE_AFTER_ERROR_SECONDS
        raise CelestrakError(_not_answering(PAUSE_AFTER_ERROR_SECONDS // 60)) from error
    except OSError as error:
        raise CelestrakError("Cannot reach CelesTrak, the source of the orbits. It may be down, or there may be no internet connection.") from error
    if not text.startswith("OBJECT_NAME,"):
        _paused_until = time.time() + PAUSE_AFTER_ERROR_SECONDS
        raise CelestrakError(_not_answering(PAUSE_AFTER_ERROR_SECONDS // 60))
    return text


def load_group(group: str) -> tuple[list[dict], float | None]:
    """Satellite records of one group, downloaded at most once every 2 hours.

    When CelesTrak fails they come from the last copy on disk, if there is one, and the second value is when it was downloaded.
    Otherwise it is None.
    """
    if group not in GROUPS:
        raise CelestrakError(f"Unknown group '{group}'.")
    cached = CACHE_DIR / f"{group}.csv"
    saved_at = cached.stat().st_mtime if cached.exists() else None
    if saved_at is not None and time.time() - saved_at < CACHE_SECONDS:
        return records_from_csv(cached.read_text(encoding="utf-8")), None
    try:
        text = _download(group)
    except CelestrakError:
        if saved_at is None:
            raise
        return records_from_csv(cached.read_text(encoding="utf-8")), saved_at
    CACHE_DIR.mkdir(exist_ok=True)
    cached.write_text(text, encoding="utf-8")
    return records_from_csv(text), None


def records_from_csv(text: str) -> list[dict]:
    records = [{"name": row["OBJECT_NAME"], "omm": row} for row in csv.DictReader(io.StringIO(text))]
    if not records:
        raise ElementsError("The file has no satellites.")
    from_omm(records[0]["omm"])
    return records
