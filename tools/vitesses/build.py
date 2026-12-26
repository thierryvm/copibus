"""Speed limits along every course and empty run, from Overture Maps (OpenStreetMap, ODbL).

Follows each drawn road (maneuvers.json, or the TEC shape when a course has
none) on the Overture road network with a small Viterbi matcher, and writes
where the posted limit changes, in metres along the line the app follows.

A limit missing from the map data stays unknown (0): it is never guessed from
the kind of road. Limits that depend on the season, the hour, the weight or a
variable sign are unknown too: Overture drops part of them, so the original
OpenStreetMap tags are read as well (fetch_ways.py).

python3 -I tools/guidage/fetch_overture.py
python3 -I tools/vitesses/build.py [release]   # writes way-ids.json
python3 -I tools/vitesses/fetch_ways.py          # the tags of those ways
python3 -I tools/vitesses/build.py [release]   # again, with them
"""
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path

import pyarrow.parquet as pq
import shapely
from shapely.geometry import LineString, Point
from shapely.ops import substring
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "apps/app/public/data"
RELEASE = sys.argv[1] if len(sys.argv) > 1 else "2026-12-16.0"

STEP_M = 10
"""A road point farther than this from any street has no known limit."""
MAX_OFF_M = 12
MAX_TURN_DEG = 40
"""A stretch shorter than this between two others is a crossing, not a limit."""
MIN_STRETCH_M = 25
DRIVABLE = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service", "unknown"}

LAT0, LON0 = 50.45, 5.7
KX = math.cos(math.radians(LAT0)) * math.pi / 180 * 6371008.8
KY = math.pi / 180 * 6371008.8


def xy(lat, lon):
    return ((lon - LON0) * KX, (lat - LAT0) * KY)


def decode(s, precision):
    f = 10**precision
    pts, i, la, lo = [], 0, 0, 0
    while i < len(s):
        out = []
        for _ in range(2):
            shift = res = 0
            while True:
                b = ord(s[i]) - 63
                i += 1
                res |= (b & 31) << shift
                shift += 5
                if b < 32:
                    break
            out.append(~(res >> 1) if res & 1 else res >> 1)
        la += out[0]
        lo += out[1]
        pts.append((la / f, lo / f))
    return pts


def haversine(a, b):
    la1, la2 = math.radians(a[0]), math.radians(b[0])
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 2 * 6371008.8 * math.asin(math.sqrt(h))


def limit_at(rules, at, forward):
    """Posted limit at a place of a segment, in the driving direction; 0 when unknown or not constant."""
    found = 0
    for r in rules or []:
        lo, hi = r.get("between") or (0, 1)
        if not (lo <= at <= hi):
            continue
        w = r.get("when") or {}
        if w.get("heading") not in (None, "forward" if forward else "backward"):
            continue
        if r.get("is_max_speed_variable") or w.get("during"):
            return 0
        if w.get("mode") or w.get("using") or w.get("recognized") or w.get("vehicle"):
            continue
        m = r.get("max_speed")
        if not m or m["unit"] != "km/h":
            continue
        found = min(found, m["value"]) if found else m["value"]
    return found


"""Limits written in words in OpenStreetMap: town and open road, as the Walloon code sets them."""
NAMED = {"BE:urban": 50, "BE-WAL:urban": 50, "BE:rural": 90, "BE-WAL:rural": 90}


def with_osm(posted, tags):
    """The limit once the way's own tags are known: not constant is unknown, one written in words counts."""
    if any(k.startswith(("maxspeed:conditional", "maxspeed:variable")) for k in tags):
        return 0
    if not posted and "maxspeed" not in tags:
        return NAMED.get(tags.get("maxspeed:type"), 0)
    return posted


def is_wide(segment, tags):
    """Motorway, or four lanes and more: the bus limit is 90 there, not 75 (highway code, article 11)."""
    lanes = tags.get("lanes", "")
    return segment["class"] == "motorway" or (lanes.isdigit() and int(lanes) >= (2 if tags.get("dual_carriageway") == "yes" else 4))


def one_way(restrictions):
    """(forward, backward) allowed for motor vehicles."""
    fwd = bwd = True
    for a in restrictions or []:
        w = a.get("when") or {}
        modes = set(w.get("mode") or [])
        if a["access_type"] != "denied" or w.get("using") or w.get("during") or w.get("vehicle") or w.get("recognized"):
            continue
        if modes and not modes & {"motor_vehicle", "vehicle"}:
            continue
        fwd = fwd and w.get("heading") != "forward"
        bwd = bwd and w.get("heading") != "backward"
    return fwd, bwd


class Net:
    def __init__(self):
        cols = ["id", "subtype", "class", "subclass", "names", "connectors", "access_restrictions", "speed_limits", "sources", "geometry"]
        self.segs, self.geoms, self.used = [], [], set()
        for s in pq.read_table(ROOT / "data/raw/overture/segment.parquet", columns=cols).to_pylist():
            if s["subtype"] != "road" or s["class"] not in DRIVABLE or s["subclass"] in ("driveway", "parking_aisle", "sidewalk", "crosswalk"):
                continue
            s["fwd"], s["bwd"] = one_way(s["access_restrictions"])
            s["way"] = next((r["record_id"].split("@")[0][1:] for r in s["sources"] if r["property"] == "" and (r["record_id"] or "").startswith("w")), None)
            s["cons"] = {c["connector_id"] for c in s["connectors"] or []}
            self.segs.append(s)
            self.geoms.append(LineString([xy(la, lo) for lo, la in shapely.from_wkb(s["geometry"]).coords]))
        osm = ROOT / "data/raw/osm/ways.json"
        self.ways = json.loads(osm.read_text())["ways"] if osm.exists() else {}
        if not self.ways:
            print("ATTENTION : ways.json absent, limites saisonnières ou variables non filtrées", file=sys.stderr)
        self.tree = STRtree(self.geoms)

    def candidates(self, p, brg):
        """[(segment, forward, place on it, distance)] near a point, in the driving direction."""
        out = []
        pt = Point(p)
        for i in self.tree.query(pt.buffer(MAX_OFF_M)):
            i = int(i)
            g, s = self.geoms[i], self.segs[i]
            d = g.distance(pt)
            if d > MAX_OFF_M or g.length < 1:
                continue
            at = g.project(pt)
            a, b = g.interpolate(max(0, at - 4)), g.interpolate(min(g.length, at + 4))
            seg_brg = math.degrees(math.atan2(b.x - a.x, b.y - a.y))
            diff = abs((seg_brg - brg + 180) % 360 - 180)
            if diff <= MAX_TURN_DEG and s["fwd"]:
                out.append((i, True, at / g.length, d))
            elif diff >= 180 - MAX_TURN_DEG and s["bwd"]:
                out.append((i, False, at / g.length, d))
        return out


def match(net, pts, along):
    """[(along, segment or None, forward, at)] every STEP_M of the line."""
    line = LineString([xy(*p) for p in pts])
    # Distance drawn -> distance along the line the app follows.
    drawn = [0.0]
    for a, b in zip(line.coords, line.coords[1:]):
        drawn.append(drawn[-1] + math.dist(a, b))
    samples, k = [], 1
    d = 0.0
    while d <= line.length:
        while k < len(drawn) - 1 and drawn[k] < d:
            k += 1
        span = drawn[k] - drawn[k - 1]
        f = min(1, (d - drawn[k - 1]) / span) if span else 0
        a, b, p = line.interpolate(max(0, d - 6)), line.interpolate(min(line.length, d + 6)), line.interpolate(d)
        brg = math.degrees(math.atan2(b.x - a.x, b.y - a.y))
        samples.append((along[k - 1] + (along[k] - along[k - 1]) * f, net.candidates((p.x, p.y), brg)))
        d += STEP_M
    best, back = [], []
    for m, cands in samples:
        states = [*cands, None]
        prev = best[-1] if best else None
        costs, froms = [], []
        for c in states:
            emit = 12.0 if c is None else (c[3] / 4) ** 2
            if prev is None:
                costs.append(emit)
                froms.append(-1)
                continue
            pick = (math.inf, -1)
            for j, (pc, p) in enumerate(prev):
                if c is None or p is None:
                    t = 0 if c is p else 3
                elif p[0] == c[0]:
                    t = 0 if p[1] == c[1] else 10
                else:
                    t = 0.5 if net.segs[p[0]]["cons"] & net.segs[c[0]]["cons"] else 8
                if pc + t < pick[0]:
                    pick = (pc + t, j)
            costs.append(emit + pick[0])
            froms.append(pick[1])
        best.append(list(zip(costs, states)))
        back.append(froms)
    j = min(range(len(best[-1])), key=lambda n: best[-1][n][0])
    path = []
    for n in range(len(samples) - 1, -1, -1):
        path.append((samples[n][0], best[n][j][1]))
        j = back[n][j]
    return path[::-1]


def stretches(net, pts, along, stats):
    """[[from metre, posted km/h or 0, wide road 0/1]...], one entry per change."""
    rows = []
    prev = None
    for m, c in match(net, pts, along):
        v, mw = 0, 0
        if c:
            s = net.segs[c[0]]
            net.used.add(s["way"])
            tags = net.ways.get(s["way"], {})
            v = with_osm(limit_at(s["speed_limits"], c[2], c[1]), tags)
            mw = int(is_wide(s, tags))
            if v >= 80 and s["class"] != "motorway":
                stats["fast"][(s["class"], (s["names"] or {}).get("primary"), v, not (s["fwd"] and s["bwd"]))] += STEP_M
            if v == 0:
                stats["missing"][(s["class"], (s["names"] or {}).get("primary"))] += STEP_M
        else:
            stats["missing"][("aucune route", None)] += STEP_M
        stats["all"][v] += STEP_M
        if (v, mw) != prev:
            rows.append([round(m) if rows else 0, v, mw])
            prev = (v, mw)
    return tidy(rows, along[-1])


def tidy(rows, end):
    """Drops the very short stretches a crossing street leaves, then joins equal neighbours."""
    changed = True
    while changed:
        changed = False
        for i in range(1, len(rows) - 1):
            if rows[i + 1][0] - rows[i][0] < MIN_STRETCH_M and rows[i - 1][1:] == rows[i + 1][1:]:
                del rows[i : i + 2]
                changed = True
                break
            # The few metres a sample falls on another street, at a change of limit.
            if rows[i + 1][0] - rows[i][0] < MIN_STRETCH_M:
                del rows[i]
                changed = True
                break
    return rows


def cumul(pts):
    out = [0.0]
    for a, b in zip(pts, pts[1:]):
        out.append(out[-1] + haversine(a, b))
    return out


def main():
    net = Net()
    stats = defaultdict(Counter)
    index = json.loads((DATA / "index.json").read_text())
    man = json.loads((DATA / "maneuvers.json").read_text())["lines"]
    lines = {}
    per = {}
    for l in index["lines"]:
        pats = json.loads((DATA / l["file"]).read_text())["patterns"]
        lines[l["route_id"]] = {}
        for i, p in enumerate(pats):
            road = (man.get(l["route_id"], {}).get(str(i)) or {}).get("road")
            if road:
                pts = decode(road["polyline"], 6)
                along, t = [], 0
                for s in road["steps"]:
                    t += s
                    along.append(t)
            else:
                pts = decode(p["shape"], 5)
                along = cumul(pts)
            st = defaultdict(Counter)
            lines[l["route_id"]][str(i)] = stretches(net, pts, along, st)
            for k, v in st.items():
                stats[k].update(v)
            per[f"{l['short_name']}:{i}{'' if road else ' (TEC)'}"] = 1 - st["all"][0] / sum(st["all"].values())
    dead = {}
    for key, d in json.loads((DATA / "deadheads.json").read_text())["deadheads"].items():
        if "polyline" in d and d["polyline"]:
            pts = decode(d["polyline"], 6)
            if len(pts) > 1:
                dead[key] = stretches(net, pts, cumul(pts), stats)
    out = {
        "format": "copibus-speeds/1",
        "source": f"© OpenStreetMap contributors (ODbL), via Overture Maps {RELEASE}",
        "lines": lines,
        "deadheads": dead,
    }
    (DATA / "speeds.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
    osm = ROOT / "data/raw/osm"
    osm.mkdir(parents=True, exist_ok=True)
    (osm / "way-ids.json").write_text(json.dumps(sorted(int(w) for w in net.used if w)))
    total = sum(stats["all"].values())
    print(f"{total / 1000:.0f} km, limite connue {100 * (1 - stats['all'][0] / total):.1f} %")
    print("km par limite", {k: round(v / 1000, 1) for k, v in sorted(stats["all"].items())})
    print("les moins couverts", [(k, f"{v:.0%}") for k, v in sorted(per.items(), key=lambda kv: kv[1])[:12]])
    print("sans limite", [(k, v) for k, v in stats["missing"].most_common(25)])
    print("80 et plus hors autoroute", [(k, v) for k, v in stats["fast"].most_common(40)])


if __name__ == "__main__":
    main()
