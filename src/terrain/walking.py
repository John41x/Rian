"""Walking time over terrain, using Tobler's hiking function.

Slope is positive uphill. A person is fastest on a gentle downhill.
"""

import heapq
import math

import numpy as np

# How many times slower than on a road. Not yet calibrated against real walks.
LAND_COVER_MULTIPLIER = {
    "road_graded": 1.0,
    "two_track": 1.8,
    "pasture": 2.5,
    "scrub": 4.5,
    "timber_rock": 9.0,
    "barrier": np.inf,
}

NEIGHBOURS = [(dr, dc) for dr in (-1, 0, 1) for dc in (-1, 0, 1) if dr or dc]


def tobler_speed_kmh(slope_deg):
    return 6.0 * np.exp(-3.5 * np.abs(np.tan(np.deg2rad(slope_deg)) + 0.05))


def land_cover_multiplier(land_cover):
    """Takes one land cover name or a grid of them."""
    return np.vectorize(LAND_COVER_MULTIPLIER.__getitem__, otypes=[float])(land_cover)


def seconds_per_metre(slope_deg, multiplier=1.0):
    with np.errstate(divide="ignore"):
        return 3.6 / tobler_speed_kmh(slope_deg) * multiplier


def travel_time_grid(elevation: np.ndarray, cell_size_m: float, land_cover) -> np.ndarray:
    """Seconds to walk from the centre cell to every cell, moving in eight directions.

    Cells that can't be reached, or have no elevation (NaN), are infinite.
    """
    rows, cols = elevation.shape
    multiplier = np.broadcast_to(land_cover_multiplier(land_cover), elevation.shape)
    times = np.full(elevation.shape, np.inf)
    centre = (rows // 2, cols // 2)
    times[centre] = 0.0
    queue = [(0.0, *centre)]

    while queue:
        time, row, col = heapq.heappop(queue)
        if time > times[row, col]:
            continue
        for dr, dc in NEIGHBOURS:
            r, c = row + dr, col + dc
            if not (0 <= r < rows and 0 <= c < cols):
                continue
            # A diagonal step can't squeeze between two blocked cells.
            if dr and dc and np.isinf(multiplier[row, c]) and np.isinf(multiplier[r, col]):
                continue
            distance = cell_size_m * math.hypot(dr, dc)
            slope = math.degrees(math.atan2(elevation[r, c] - elevation[row, col], distance))
            arrival = time + distance * seconds_per_metre(slope, multiplier[r, c])
            if arrival < times[r, c]:
                times[r, c] = arrival
                heapq.heappush(queue, (arrival, r, c))

    return times
