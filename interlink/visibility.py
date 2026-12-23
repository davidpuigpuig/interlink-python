"""Line of sight between two satellites past a spherical Earth.

Awad et al. (2012), Eq. 8, measures the distance from the Earth's centre to the
infinite line through both satellites. When the closest point of that line lies
outside the segment joining them (close neighbours, or satellites at different
altitudes), the equation reports "blocked" for a pair with a clear view.
Clearance here is measured to the segment, which is the path the signal takes.
"""

from __future__ import annotations

import numpy as np

EARTH_RADIUS_KM = 6378.0  # value used in the thesis

Window = tuple[float, float]


def clearance_km(r1: np.ndarray, r2: np.ndarray, margin_km: float) -> np.ndarray:
    """Height of the r1-r2 segment above the blocking sphere. Positive means in sight."""
    chord = r2 - r1
    length2 = np.einsum("...k,...k", chord, chord)
    along = -np.einsum("...k,...k", r1, chord)
    fraction = np.divide(along, length2, out=np.zeros_like(length2), where=length2 > 0)
    nearest = r1 + np.clip(fraction, 0.0, 1.0)[..., None] * chord
    return np.linalg.norm(nearest, axis=-1) - (EARTH_RADIUS_KM + margin_km)


def windows(times_s: np.ndarray, clearance: np.ndarray) -> list[Window]:
    """Intervals with positive clearance, edges placed by linear interpolation."""
    visible = clearance > 0
    changes = np.flatnonzero(visible[1:] != visible[:-1])
    c0, c1 = clearance[changes], clearance[changes + 1]
    t0, t1 = times_s[changes], times_s[changes + 1]
    edges = list(t0 + (t1 - t0) * c0 / (c0 - c1))
    if visible[0]:
        edges.insert(0, times_s[0])
    if visible[-1]:
        edges.append(times_s[-1])
    return [(float(a), float(b)) for a, b in zip(edges[::2], edges[1::2])]
