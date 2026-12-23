"""Current orbital elements from CelesTrak, cached on disk.

CelesTrak updates every 2 hours and blocks clients that ask more often or keep
asking after an error: https://celestrak.org/usage-policy.php
"""

from __future__ import annotations

import csv
import io
import time
import urllib.error
import urllib.request
from pathlib import Path

from .elements import ElementsError, from_omm

GROUPS = {
    "stations": "Space stations",
    "starlink": "Starlink",
    "oneweb": "OneWeb",
    "iridium-NEXT": "Iridium NEXT",
    "gps-ops": "GPS",
    "galileo": "Galileo",
    "glo-ops": "GLONASS",
    "beidou": "BeiDou",
    "geo": "Geostationary satellites",
    "weather": "Weather satellites",
}
CACHE_DIR = Path(__file__).resolve().parent.parent / "cache"
CACHE_SECONDS = 2 * 3600
PAUSE_AFTER_ERROR_SECONDS = 15 * 60

_paused_until = 0.0


class CelestrakError(RuntimeError):
    """CelesTrak data is unavailable. The message is written for the user."""


def _download(group: str) -> str:
    global _paused_until
    wait = _paused_until - time.time()
    if wait > 0:
        raise CelestrakError(f"CelesTrak refused the last request. Try again in {wait / 60:.0f} minutes.")
    request = urllib.request.Request(
        f"https://celestrak.org/NORAD/elements/gp.php?GROUP={group}&FORMAT=csv",
        headers={"User-Agent": "interlink-local/1.0"},
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            text = response.read().decode("utf-8")
    except urllib.error.HTTPError as error:
        _paused_until = time.time() + PAUSE_AFTER_ERROR_SECONDS
        raise CelestrakError(f"CelesTrak answered with error {error.code}. Requests are paused for 15 minutes.") from error
    except OSError as error:
        raise CelestrakError(f"Cannot reach celestrak.org ({error}). Check the internet connection.") from error
    if not text.startswith("OBJECT_NAME,"):
        _paused_until = time.time() + PAUSE_AFTER_ERROR_SECONDS
        raise CelestrakError(f"CelesTrak did not return satellite data: {text[:120].strip()}")
    return text


def load_group(group: str) -> list[dict]:
    """Satellite records of one group, downloaded at most once every 2 hours."""
    if group not in GROUPS:
        raise CelestrakError(f"Unknown group '{group}'.")
    cached = CACHE_DIR / f"{group}.csv"
    if cached.exists() and time.time() - cached.stat().st_mtime < CACHE_SECONDS:
        text = cached.read_text(encoding="utf-8")
    else:
        text = _download(group)
        CACHE_DIR.mkdir(exist_ok=True)
        cached.write_text(text, encoding="utf-8")
    return records_from_csv(text)


def records_from_csv(text: str) -> list[dict]:
    records = [{"name": row["OBJECT_NAME"], "omm": row} for row in csv.DictReader(io.StringIO(text))]
    if not records:
        raise ElementsError("The file has no satellites.")
    from_omm(records[0]["omm"])
    return records
