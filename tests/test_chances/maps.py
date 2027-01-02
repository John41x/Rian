"""A small hand-made map for the search tests."""

LON, LAT = -111.79, 34.82
BOX = (-111.801, 34.811, -111.779, 34.829)  # about 2 km square


def at(east, north):
    """A vertex roughly this many metres from the middle of the map."""
    return [round(LON + east / 91_400, 7), round(LAT + north / 111_000, 7)]


def section(number, name, official, start, end):
    length = ((end[0] - start[0]) ** 2 + (end[1] - start[1]) ** 2) ** 0.5
    return {"type": "Feature",
            "geometry": {"type": "LineString", "coordinates": [at(*start), at(*end)]},
            "properties": {"id": f"{number:02}", "name": f"section {number}", "way_name": name,
                           "official": official, "length_m": length}}


SECTIONS = [
    section(1, "Main", True, (-600, 0), (-200, 0)),
    section(2, "Main", True, (-200, 0), (200, 0)),
    section(3, "Main", True, (200, 0), (600, 0)),
    section(4, None, False, (200, 0), (200, 300)),  # a spur off an official trail
    section(5, None, False, (-200, 0), (-200, -40)),  # and another, tiny
    section(6, "Creek", True, (-600, -500), (600, -500)),
    section(7, "Creek", True, (600, -500), (600, 400)),
]
