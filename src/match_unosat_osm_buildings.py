"""Match UNOSAT damage points to OpenStreetMap building footprints (design/demet).

Why: UNOSAT gives one POINT per assessed structure. To colour whole buildings in the
3D map, each point is matched to the OSM building outline it sits in.

Steps
1. Download OSM building outlines for the UNOSAT area from the Overpass API
   (cached in data/raw/osm_buildings_unosat_area.json, so the download runs once).
2. For each UNOSAT point (impact craters skipped: they are not buildings):
   - the building that CONTAINS the point, else
   - the nearest building edge within MAX_SNAP_M metres, else unmatched.
3. A building hit by several points gets the WORST grade (Destroyed > Severe > ...).
4. Height as in OpenMapTiles: OSM 'height', else 'building:levels' x 3.66 m, else 5 m.
5. Write frontend/public/data/unosat_damaged_buildings_osm.geojson.

Only Python's standard library is used. Run from the repository root:
    python src/match_unosat_osm_buildings.py
"""

import json
import math
import time
import urllib.parse
import urllib.request
from pathlib import Path

UNOSAT_PATH = Path("frontend/public/data/unosat_kharkiv_building_damage.geojson")
CACHE_PATH = Path("data/raw/osm_buildings_unosat_area.json")
TILE_DIR = Path("data/raw/osm_building_tiles")
OUT_PATH = Path("frontend/public/data/unosat_damaged_buildings_osm.geojson")
OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

MAX_SNAP_M = 12.0        # max distance from a point to a building edge for a "nearest" match
DEFAULT_HEIGHT_M = 5.0   # same default as the grey OpenMapTiles buildings, so the blocks line up
OUTSET_M = 0.4           # coloured block drawn 0.4 m wider than the grey OSM block, so it covers it cleanly

GRADE_ORDER = ["Destroyed", "Severe Damage", "Moderate Damage", "Possible Damage", "Other Structural Damage"]
GRADE_COLOR = {
    "Destroyed": "#b2182b",
    "Severe Damage": "#e6550d",
    "Moderate Damage": "#fdae6b",
    "Possible Damage": "#fdd0a2",
    "Other Structural Damage": "#bab0ac",
}
SKIP_GRADES = {"Impact Crater / Field"}


def load_unosat():
    feats = json.loads(UNOSAT_PATH.read_text(encoding="utf-8"))["features"]
    return [f for f in feats if f["properties"].get("damage_grade") not in SKIP_GRADES]


def overpass(query):
    last = None
    for attempt in range(4):
        for url in OVERPASS_URLS:
            try:
                req = urllib.request.Request(
                    url,
                    data=urllib.parse.urlencode({"data": query}).encode(),
                    headers={"User-Agent": "geodata-readiness-demonstrator/0.1"},
                )
                with urllib.request.urlopen(req, timeout=240) as r:
                    return json.loads(r.read().decode("utf-8"))
            except Exception as e:  # busy server (429/502/504) -> wait, then retry or try the mirror
                last = e
                time.sleep(10 * (attempt + 1))
    raise RuntimeError(f"All Overpass servers failed: {last}")


def fetch_buildings(points):
    """Download building outlines only for ~1 km tiles that contain UNOSAT points."""
    if CACHE_PATH.exists():
        return json.loads(CACHE_PATH.read_text(encoding="utf-8"))
    step, pad = 0.01, 0.0005
    tiles = sorted({(math.floor(p["geometry"]["coordinates"][1] / step), math.floor(p["geometry"]["coordinates"][0] / step))
                    for p in points})
    elements, seen = [], set()
    TILE_DIR.mkdir(parents=True, exist_ok=True)
    for n, (ty, tx) in enumerate(tiles, 1):
        tile_file = TILE_DIR / f"{ty}_{tx}.json"   # each piece is saved, so a rerun resumes
        if tile_file.exists():
            data = json.loads(tile_file.read_text(encoding="utf-8"))
        else:
            s, w = ty * step - pad, tx * step - pad
            bbox = f"{s},{w},{s + step + 2 * pad},{w + step + 2 * pad}"
            data = overpass(f'[out:json][timeout:120];way["building"]({bbox});out tags geom;')
            tile_file.write_text(json.dumps(data), encoding="utf-8")
            time.sleep(2)
        for el in data.get("elements", []):
            if el["id"] not in seen:
                seen.add(el["id"])
                elements.append(el)
        print(f"  tile {n}/{len(tiles)}: {len(elements)} buildings so far", flush=True)
    data = {"elements": elements}
    CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    CACHE_PATH.write_text(json.dumps(data), encoding="utf-8")
    return data


class LocalProjection:
    """Equirectangular metres around a reference latitude (accurate enough at city scale)."""

    def __init__(self, lat0):
        self.kx = 111320.0 * math.cos(math.radians(lat0))
        self.ky = 110540.0

    def to_m(self, lon, lat):
        return lon * self.kx, lat * self.ky

    def to_deg(self, x, y):
        return x / self.kx, y / self.ky


def point_in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-12) + xi:
            inside = not inside
        j = i
    return inside


def dist_to_ring(x, y, ring):
    best = float("inf")
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        dx, dy = x2 - x1, y2 - y1
        t = max(0.0, min(1.0, ((x - x1) * dx + (y - y1) * dy) / ((dx * dx + dy * dy) or 1e-12)))
        best = min(best, math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)))
    return best


def height_of(tags):
    for key in ("height", "building:height"):
        v = tags.get(key)
        if v:
            try:
                return float(str(v).replace("m", "").strip())
            except ValueError:
                pass
    levels = tags.get("building:levels")
    if levels:
        try:
            return float(levels) * 3.66  # OpenMapTiles rule, matches the grey 3D buildings
        except ValueError:
            pass
    return DEFAULT_HEIGHT_M


def outset(ring, metres):
    """Push every vertex `metres` away from the centroid (simple, fine for building blocks)."""
    cx = sum(p[0] for p in ring[:-1]) / (len(ring) - 1)
    cy = sum(p[1] for p in ring[:-1]) / (len(ring) - 1)
    out = []
    for x, y in ring:
        d = math.hypot(x - cx, y - cy) or 1.0
        out.append((x + (x - cx) / d * metres, y + (y - cy) / d * metres))
    return out


def main():
    points = load_unosat()
    osm = fetch_buildings(points)
    lat0 = sum(p["geometry"]["coordinates"][1] for p in points) / len(points)
    proj = LocalProjection(lat0)

    buildings = []
    for el in osm.get("elements", []):
        geom = el.get("geometry") or []
        if el.get("type") != "way" or len(geom) < 4:
            continue
        ring = [proj.to_m(n["lon"], n["lat"]) for n in geom]
        if ring[0] != ring[-1]:
            ring.append(ring[0])
        xs = [p[0] for p in ring]
        ys = [p[1] for p in ring]
        buildings.append({"id": el["id"], "tags": el.get("tags", {}), "ring": ring,
                          "bbox": (min(xs), min(ys), max(xs), max(ys))})

    # simple grid index so each point only checks nearby buildings
    cell = 100.0
    grid = {}
    for b in buildings:
        x0, y0, x1, y1 = b["bbox"]
        for gx in range(int(x0 // cell), int(x1 // cell) + 1):
            for gy in range(int(y0 // cell), int(y1 // cell) + 1):
                grid.setdefault((gx, gy), []).append(b)

    matched = {}
    stats = {"inside": 0, "nearest": 0, "unmatched": 0}
    for p in points:
        x, y = proj.to_m(*p["geometry"]["coordinates"])
        gx, gy = int(x // cell), int(y // cell)
        near = {id(b): b for dx in (-1, 0, 1) for dy in (-1, 0, 1) for b in grid.get((gx + dx, gy + dy), [])}.values()
        hit, how = None, None
        for b in near:
            x0, y0, x1, y1 = b["bbox"]
            if x0 <= x <= x1 and y0 <= y <= y1 and point_in_ring(x, y, b["ring"]):
                hit, how = b, "inside"
                break
        if hit is None:
            best = min(near, key=lambda b: dist_to_ring(x, y, b["ring"]), default=None)
            if best is not None and dist_to_ring(x, y, best["ring"]) <= MAX_SNAP_M:
                hit, how = best, "nearest"
        if hit is None:
            stats["unmatched"] += 1
            continue
        stats[how] += 1
        rec = matched.setdefault(hit["id"], {"b": hit, "grades": [], "ids": [], "how": set()})
        rec["grades"].append(p["properties"]["damage_grade"])
        rec["ids"].append(p["properties"].get("id"))
        rec["how"].add(how)

    features = []
    for rec in matched.values():
        b = rec["b"]
        grade = min(rec["grades"], key=lambda g: GRADE_ORDER.index(g) if g in GRADE_ORDER else 99)
        ring = [list(proj.to_deg(x, y)) for x, y in outset(b["ring"], OUTSET_M)]
        features.append({
            "type": "Feature",
            "geometry": {"type": "Polygon", "coordinates": [[[round(c, 7) for c in pt] for pt in ring]]},
            "properties": {
                "osm_id": b["id"],
                "damage_grade": grade,
                "damage_color": GRADE_COLOR.get(grade, "#94a3b8"),
                "height": round(height_of(b["tags"]) + 0.4, 1),
                "unosat_points": len(rec["ids"]),
                "unosat_ids": ",".join(str(i) for i in rec["ids"]),
                "match": "inside" if rec["how"] == {"inside"} else "nearest",
                "source": "UNOSAT CE20220223UKR points matched to OpenStreetMap building outlines",
            },
        })

    OUT_PATH.write_text(json.dumps({"type": "FeatureCollection", "features": features}), encoding="utf-8")
    print(f"UNOSAT points (excl. craters): {len(points)}")
    print(f"OSM buildings downloaded: {len(buildings)}")
    print(f"Matched inside a building: {stats['inside']}, to nearest within {MAX_SNAP_M} m: {stats['nearest']}, unmatched: {stats['unmatched']}")
    print(f"Damaged buildings written: {len(features)} -> {OUT_PATH}")


if __name__ == "__main__":
    main()
