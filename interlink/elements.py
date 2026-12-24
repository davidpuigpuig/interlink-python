"""Satellite orbital elements: TLE text and CelesTrak OMM records in, Satrec out."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sgp4 import omm
from sgp4.api import WGS72, Satrec

OMM_FIELDS = (
    "OBJECT_NAME", "OBJECT_ID", "EPOCH", "MEAN_MOTION", "ECCENTRICITY", "INCLINATION",
    "RA_OF_ASC_NODE", "ARG_OF_PERICENTER", "MEAN_ANOMALY", "EPHEMERIS_TYPE",
    "CLASSIFICATION_TYPE", "NORAD_CAT_ID", "ELEMENT_SET_NO", "REV_AT_EPOCH", "BSTAR",
    "MEAN_MOTION_DOT", "MEAN_MOTION_DDOT",
)


class ElementsError(ValueError):
    """The orbital elements cannot be used. The message is written for the user."""


@dataclass(frozen=True)
class Satellite:
    name: str
    catalog_number: int
    satrec: Satrec

    @property
    def epoch(self) -> datetime:
        days = self.satrec.jdsatepoch - 2440587.5 + self.satrec.jdsatepochF
        return datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(days=days)

    @property
    def period_minutes(self) -> float:
        return 2 * 3.141592653589793 / self.satrec.no_kozai


def julian_date(when: datetime) -> tuple[float, float]:
    since = when - datetime(1970, 1, 1, tzinfo=timezone.utc)
    return 2440587.5 + since.days, since.seconds / 86400 + since.microseconds / 86400e6


def _checksum(line: str) -> int:
    return sum(int(c) if c.isdigit() else c == "-" for c in line[:68]) % 10


def _check_line(line: str, first: str, name: str) -> None:
    if len(line) != 69 or not line.startswith(first + " "):
        raise ElementsError(f"{name}: line {first} should start with '{first} ' and have 69 characters, it has {len(line)}.")
    if not line[68].isdigit() or _checksum(line) != int(line[68]):
        raise ElementsError(f"{name}: line {first} fails its checksum. Copy the element set again from the source.")


def from_tle(name: str, line1: str, line2: str) -> Satellite:
    _check_line(line1, "1", name)
    _check_line(line2, "2", name)
    if line1[2:7] != line2[2:7]:
        raise ElementsError(f"{name}: lines 1 and 2 belong to different satellites ({line1[2:7]} and {line2[2:7]}).")
    try:
        satrec = Satrec.twoline2rv(line1, line2, WGS72)
    except ValueError as error:
        raise ElementsError(f"{name}: {error}") from error
    return Satellite(name, satrec.satnum, satrec)


def from_omm(fields: dict[str, str]) -> Satellite:
    missing = [key for key in OMM_FIELDS if key not in fields]
    if missing:
        raise ElementsError(f"The satellite record is missing {', '.join(missing)}.")
    satrec = Satrec()
    try:
        omm.initialize(satrec, fields)
        number = int(fields["NORAD_CAT_ID"])
    except ValueError as error:
        raise ElementsError(f"{fields['OBJECT_NAME']}: {error}") from error
    return Satellite(fields["OBJECT_NAME"], number, satrec)


def from_record(record: dict) -> Satellite:
    """Build a satellite from the JSON record the web page sends."""
    if "omm" in record:
        return from_omm(record["omm"])
    try:
        return from_tle(record["name"], record["line1"], record["line2"])
    except KeyError as error:
        raise ElementsError(f"The satellite record is missing {error}.") from error


def parse_tle_text(text: str) -> list[dict]:
    """Split pasted text into {name, line1, line2} records. Names are optional."""
    lines = [line.rstrip() for line in text.splitlines() if line.strip()]
    records = []
    name = None
    i = 0
    while i < len(lines):
        line = lines[i]
        if line.startswith("1 ") and len(line) > 24:
            if i + 1 >= len(lines):
                raise ElementsError(f"{name or line[2:7]}: line 2 is missing.")
            record = {"name": name or f"Satellite {line[2:7]}", "line1": line, "line2": lines[i + 1]}
            from_record(record)
            records.append(record)
            name = None
            i += 2
        else:
            if name is not None:
                raise ElementsError(f"'{name}' is not followed by its two element lines.")
            name = line.removeprefix("0 ").strip()
            i += 1
    if name is not None:
        raise ElementsError(f"'{name}' is not followed by its two element lines.")
    if not records:
        raise ElementsError("No element sets found. Paste a name line followed by lines 1 and 2.")
    return records
