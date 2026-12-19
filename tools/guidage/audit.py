"""Guidance audit: checks every turn Ève announces against the road network.

Independent of Valhalla (which produced the maneuvers): the road graph comes
from Overture Maps transportation segments (OpenStreetMap data, ODbL), fetched
by fetch_overture.py into data/raw/overture/. For every leg of every duty
version (dump-days.ts output), it checks:

- turn side: the arm the route leaves on, measured at the real intersection,
  must turn the way Ève says (left / right);
- roundabout exit: arms that let a vehicle out, counted in the ring's driving
  direction from the entry arm, must give the announced exit number;
- missing calls: a roundabout the route drives through, or an intersection
  where the route leaves the straightest road, with no call nearby;
- street name: the announced name against the exit arm's name.

Run with: python3 -I tools/guidage/audit.py data/raw/guidage/days.json data/raw/overture out_dir
"""

import json
import math
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

import pyarrow.parquet as pq
import shapely
from shapely.geometry import LineString, Point
from shapely.strtree import STRtree

LAT0, LON0 = 50.5, 5.7
KX = math.cos(math.radians(LAT0)) * 111195.0
KY = 111195.0

DRIVABLE = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service", "unknown"}
NOT_ROADS = {"sidewalk", "crosswalk", "cycle_crossing"}
# Arms a driver does not count or need to hear about.
MINOR_SUB = {"driveway", "parking_aisle", "alley"}

RIGHT = {9: "slight", 10: "turn", 11: "sharp", 18: "ramp", 20: "exit", 23: "keep"}
LEFT = {16: "slight", 15: "turn", 14: "sharp", 19: "ramp", 21: "exit", 24: "keep"}
TYPE_FR = {9: "légèrement à droite", 10: "à droite", 11: "franchement à droite", 14: "franchement à gauche", 15: "à gauche", 16: "légèrement à gauche",
           18: "bretelle à droite", 19: "bretelle à gauche", 20: "sortie à droite", 21: "sortie à gauche", 23: "garder la droite", 24: "garder la gauche", 26: "rond-point"}


def xy(lat, lon):
    return ((lon - LON0) * KX, (lat - LAT0) * KY)


def latlon(x, y):
    return (LAT0 + y / KY, LON0 + x / KX)


def bearing(a, b):
    """Compass bearing from a to b (planar xy), degrees clockwise from north."""
    return math.degrees(math.atan2(b[0] - a[0], b[1] - a[1])) % 360


def diff(a, b):
    """Signed smallest angle from bearing a to bearing b, in (-180, 180]; positive = clockwise (right)."""
    d = (b - a + 180) % 360 - 180
    return 180.0 if d == -180 else d


def norm_name(s):
    if not s:
        return ""
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    return " ".join(s.replace("'", " ").replace("-", " ").split())


# ---------------------------------------------------------------- road graph

class Edge:
    __slots__ = ("id", "u", "v", "geom", "name", "ref", "cls", "minor", "fwd", "bwd", "length", "seg")

    def __init__(self, **kw):
        for k, v in kw.items():
            setattr(self, k, v)


def motor_access(restrictions):
    """(forward allowed, backward allowed, private) for motor vehicles."""
    fwd = bwd = True
    private = False
    for a in restrictions or []:
        w = a.get("when") or {}
        modes = set(w.get("mode") or [])
        motor = not modes or modes & {"motor_vehicle", "vehicle", "car"}
        if w.get("using") or w.get("during") or w.get("vehicle"):
            continue
        if a["access_type"] == "denied" and motor:
            if w.get("heading") == "backward":
                bwd = False
            elif w.get("heading") == "forward":
                fwd = False
            else:
                fwd = bwd = False
        if a["access_type"] == "allowed" and "as_private" in (w.get("recognized") or []):
            private = True
    return fwd, bwd, private


def load_graph(overture_dir):
    segs = pq.read_table(Path(overture_dir) / "segment.parquet",
                         columns=["id", "subtype", "class", "subclass", "names", "routes", "connectors", "access_restrictions", "geometry"]).to_pylist()
    edges = []
    for s in segs:
        if s["subtype"] != "road" or s["class"] not in DRIVABLE or s["subclass"] in NOT_ROADS:
            continue
        g = shapely.from_wkb(s["geometry"])
        line = LineString([xy(lat, lon) for lon, lat in g.coords])
        if line.length < 0.5:
            continue
        fwd, bwd, private = motor_access(s["access_restrictions"])
        if not fwd and not bwd:
            continue
        name = (s["names"] or {}).get("primary")
        refs = [r["ref"] for r in (s["routes"] or []) if r.get("ref")]
        minor = s["subclass"] in MINOR_SUB or private
        cons = sorted(s["connectors"] or [], key=lambda c: c["at"])
        for c0, c1 in zip(cons, cons[1:]):
            a0, a1 = c0["at"], c1["at"]
            if a1 <= a0:
                continue
            sub = shapely.ops.substring(line, a0, a1, normalized=True)
            if sub.length < 0.5 or sub.geom_type != "LineString":
                continue
            edges.append(Edge(id=len(edges), u=c0["connector_id"], v=c1["connector_id"], geom=sub, name=name, ref=refs[0] if refs else None,
                              cls=s["class"], minor=minor or s["class"] == "service" and s["subclass"] is None and False, fwd=fwd, bwd=bwd, length=sub.length, seg=s["id"]))
    node_xy = {}
    adj = defaultdict(list)
    for e in edges:
        node_xy[e.u] = e.geom.coords[0]
        node_xy[e.v] = e.geom.coords[-1]
        adj[e.u].append(e)
        adj[e.v].append(e)
    return edges, node_xy, adj


import shapely.ops  # noqa: E402  (substring)


class Arm:
    """One road leaving a node."""
    __slots__ = ("edge", "node", "other", "bearing", "out_ok", "in_ok", "minor", "name", "ref")

    def __init__(self, edge, node):
        self.edge = edge
        self.node = node
        at_start = edge.u == node
        self.other = edge.v if at_start else edge.u
        coords = list(edge.geom.coords) if at_start else list(edge.geom.coords)[::-1]
        ls = LineString(coords)
        p = ls.interpolate(min(20.0, ls.length))
        self.bearing = bearing(coords[0], (p.x, p.y))
        self.out_ok = edge.fwd if at_start else edge.bwd  # can drive away from node on it
        self.in_ok = edge.bwd if at_start else edge.fwd   # can drive into node on it
        self.minor = edge.minor
        self.name = edge.name
        self.ref = edge.ref


def arms_of(adj, node):
    return [Arm(e, node) for e in adj[node]]


# ---------------------------------------------------------------- roundabouts

def find_rings(edges, adj, node_xy, max_len=420.0):
    """Roundabouts: short, round cycles of roads.

    Overture does not keep OpenStreetMap's junction=roundabout tag and many
    rings carry no explicit one-way either, so rings are found by shape: a
    cycle under max_len metres whose outline (with the curves of its edges)
    is nearly a circle. Belgium drives on the right: rings turn anticlockwise.
    Returns rings with their nodes in driving order.
    """
    nbr = defaultdict(list)
    for e in edges:
        if e.length > 200 or e.u == e.v:
            continue
        nbr[e.u].append((e.v, e))
        nbr[e.v].append((e.u, e))
    found = {}
    for start in nbr:
        stack = [(start, [start], [], 0.0)]
        while stack:
            n, path, es, length = stack.pop()
            for nxt, e in nbr[n]:
                if es and e.id == es[-1].id:
                    continue
                L = length + e.length
                if L > max_len:
                    continue
                if nxt == start and len(path) >= 3:
                    key = frozenset(x.id for x in es + [e])
                    if key not in found:
                        found[key] = (path[:], es + [e], L)
                    continue
                if nxt in path or nxt < start or len(path) > 10:
                    continue
                stack.append((nxt, path + [nxt], es + [e], L))
    result = []
    for key, (path, es, L) in found.items():
        coords = []
        for i, e in enumerate(es):
            a = path[i]
            c = list(e.geom.coords) if e.u == a else list(e.geom.coords)[::-1]
            coords.extend(c[:-1])
        poly = shapely.Polygon(coords)
        if not poly.is_valid or poly.area <= 0:
            continue
        roundness = 4 * math.pi * poly.area / (L * L)
        if roundness < 0.86:
            continue
        # driving order: anticlockwise (right-hand traffic), unless one-way edges say otherwise
        signed = sum((coords[i][0] * coords[(i + 1) % len(coords)][1] - coords[(i + 1) % len(coords)][0] * coords[i][1]) for i in range(len(coords)))
        order = path if signed > 0 else [path[0]] + path[1:][::-1]
        result.append({"nodes": order, "edges": set(key), "length": L, "centroid": (poly.centroid.x, poly.centroid.y), "radius": L / (2 * math.pi), "roundness": roundness})
    result.sort(key=lambda r: r["length"])
    kept = []
    for r in result:
        if any(len(set(r["nodes"]) & set(k["nodes"])) >= 2 for k in kept):
            continue
        kept.append(r)
    return kept


# ---------------------------------------------------------------- route geometry

def haversine(a, b):
    r, rad = 6371008.8, math.pi / 180
    h = math.sin((b[0] - a[0]) * rad / 2) ** 2 + math.cos(a[0] * rad) * math.cos(b[0] * rad) * math.sin((b[1] - a[1]) * rad / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


class Route:
    """A leg line. Positions along it are haversine metres, the app's own frame."""

    def __init__(self, latlons):
        self.ll = [tuple(p) for p in latlons]
        self.pts = [xy(a, b) for a, b in latlons]
        self.cum = [0.0]
        for i in range(1, len(self.ll)):
            self.cum.append(self.cum[-1] + haversine(self.ll[i - 1], self.ll[i]))
        self.length = self.cum[-1] if self.cum else 0.0
        self.line = LineString(self.pts) if len(self.pts) > 1 else None

    def at(self, s):
        s = max(0.0, min(self.length, s))
        lo, hi = 0, len(self.cum) - 1
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if self.cum[mid] <= s:
                lo = mid
            else:
                hi = mid
        seg = self.cum[hi] - self.cum[lo]
        t = 0.0 if seg <= 0 else (s - self.cum[lo]) / seg
        a, b = self.pts[lo], self.pts[hi]
        return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)

    def heading(self, s0, s1):
        return bearing(self.at(s0), self.at(s1))


def closest_along(route, pt, lo, hi):
    """Along-position on route within [lo, hi] closest to pt."""
    best, best_d = None, 1e18
    s = max(0.0, lo)
    while s <= min(hi, route.length):
        q = route.at(s)
        d = math.dist(q, pt)
        if d < best_d:
            best, best_d = s, d
        s += 2.0
    return best, best_d


def analyse_turn(route, along, node_tree, node_ids, node_xy, adj, ring_nodes, radius, slack=15.0, exclude=()):
    """Finds the intersection of a turn and the arms the route takes there.

    The node must lie within `radius` of the line and within `slack` metres
    (along the line) of the maneuver, so two junctions a few metres apart are
    not mixed up.
    """
    here = route.at(along)
    cand = node_tree.query(Point(here).buffer(radius))
    best = None
    for i in cand:
        n = node_ids[i]
        if n in ring_nodes or n in exclude:
            continue
        arms = arms_of(adj, n)
        if len(arms) < 3:
            continue
        s, d = closest_along(route, node_xy[n], along - radius - 20, along + radius + 20)
        if s is None or abs(s - along) > slack or d > radius:
            continue
        h_in = route.heading(s - 35, s - 3)
        h_out = route.heading(s + 3, s + 35)
        entry = min((a for a in arms if a.in_ok), key=lambda a: abs(diff(a.bearing, (h_in + 180) % 360)), default=None)
        exits = [a for a in arms if a.out_ok and a is not entry]
        if not entry or not exits:
            continue
        ex = min(exits, key=lambda a: abs(diff(a.bearing, h_out)))
        fit = abs(diff(entry.bearing, (h_in + 180) % 360)) + abs(diff(ex.bearing, h_out))
        score = fit + d * 1.5
        if best is None or score < best["score"]:
            straight_in = (entry.bearing + 180) % 360
            best = {"node": n, "score": score, "fit": fit, "dist": d, "s": s, "entry": entry, "exit": ex,
                    "angle": diff(straight_in, ex.bearing), "geom_angle": diff(h_in, h_out),
                    "alts": [(diff(straight_in, a.bearing), a) for a in exits if a is not ex]}
    return best


def analyse_ring(route, along, rings, ring_tree, adj, node_xy):
    here = route.at(along)
    best = None
    for i in ring_tree.query(Point(here).buffer(80)):
        r = rings[i]
        d = math.dist(here, r["centroid"]) - r["radius"]
        if best is None or d < best[0]:
            best = (d, r)
    if not best or best[0] > 45:
        return None
    r = best[1]
    c, R = r["centroid"], r["radius"]
    ringset = set(r["nodes"])
    # where the route is before entering and after leaving the ring
    s_in = along
    while s_in > 0 and math.dist(route.at(s_in), c) < R + 25:
        s_in -= 3
    s_out = along + 3
    while s_out < route.length and math.dist(route.at(s_out), c) < R + 25:
        s_out += 3
    if s_out - along > 2 * math.pi * R + 160:
        return {"ring": r, "error": "route leaves ring too late"}
    b_in = bearing(c, route.at(s_in - 10))
    b_out = bearing(c, route.at(s_out + 10))
    arms = []
    for n in r["nodes"]:
        for e in adj[n]:
            if e.id in r["edges"]:
                continue
            a = Arm(e, n)
            arms.append(a)
    if not arms:
        return {"ring": r, "error": "no arms"}

    def from_centre(a):
        p = LineString(list(a.edge.geom.coords) if a.edge.u == a.node else list(a.edge.geom.coords)[::-1])
        q = p.interpolate(min(25.0, p.length))
        return bearing(c, (q.x, q.y))

    ins = [a for a in arms if a.in_ok]
    outs = [a for a in arms if a.out_ok]
    if not ins or not outs:
        return {"ring": r, "error": "no in/out arms"}
    entry = min(ins, key=lambda a: abs(diff(from_centre(a), b_in)))
    ex = min(outs, key=lambda a: abs(diff(from_centre(a), b_out)))
    order = r["nodes"]
    i0 = order.index(entry.node)
    counted, passed_minor = 0, []
    k = i0
    seen = 0
    # count exits met after the entry node, up to and including the exit arm
    while True:
        node = order[k]
        node_arms = [a for a in outs if a.node == node]
        # arms of the entry node are behind the bus, unless the exit is a full loop
        if seen > 0 or (node == entry.node and False):
            node_arms_sorted = sorted(node_arms, key=lambda a: 0)
            for a in node_arms_sorted:
                if a is ex:
                    counted += 1
                    return {"ring": r, "entry": entry, "exit": ex, "count": counted, "minor": passed_minor,
                            "fit_in": abs(diff(from_centre(entry), b_in)), "fit_out": abs(diff(from_centre(ex), b_out)),
                            "turn": diff((bearing(c, node_xy[entry.node]) + 180) % 360, from_centre(ex))}
                if a.minor:
                    passed_minor.append(a)
                else:
                    counted += 1
        elif node == entry.node and ex.node == entry.node and ex is not entry:
            pass
        seen += 1
        k = (k + 1) % len(order)
        if seen > len(order) + 1:
            return {"ring": r, "error": "exit not met"}


# ---------------------------------------------------------------- main audit

def main(days_path, overture_dir, out_dir):
    days = json.load(open(days_path))["days"]
    edges, node_xy, adj = load_graph(overture_dir)
    rings = find_rings(edges, adj, node_xy)
    ring_nodes = set(n for r in rings for n in r["nodes"])
    ring_tree = STRtree([Point(r["centroid"]) for r in rings])
    node_ids = list(node_xy)
    node_tree = STRtree([Point(node_xy[n]) for n in node_ids])
    edge_tree = STRtree([e.geom for e in edges])
    print(f"{len(edges)} edges, {len(node_xy)} nodes, {len(rings)} roundabouts", file=sys.stderr)

    findings = {}  # leg key -> dict
    for day in days:
        for st in day.get("steps", []):
            if st["kind"] not in ("course", "transfer") or not st.get("line"):
                continue
            key = f"{st['routeId']}:{st['pattern']}" if st["kind"] == "course" else st["key"]
            if key in findings:
                continue
            findings[key] = audit_leg(st, edges, edge_tree, node_tree, node_ids, node_xy, adj, rings, ring_tree, ring_nodes)

    Path(out_dir).mkdir(parents=True, exist_ok=True)
    json.dump(findings, open(Path(out_dir) / "findings.json", "w"), ensure_ascii=False, indent=1)
    print(f"{len(findings)} legs audited", file=sys.stderr)


def audit_leg(st, edges, edge_tree, node_tree, node_ids, node_xy, adj, rings, ring_tree, ring_nodes):
    route = Route(st["line"])
    edges_by_id = edges
    course = st["kind"] == "course"
    radius = 30.0 if course else 15.0
    issues = []
    checks = []
    mans = st.get("maneuvers") or []

    # how far the route strays from roads (GTFS shapes are drawn by hand)
    off = []
    s = 0.0
    while s <= route.length:
        p = Point(route.at(s))
        near = edge_tree.query(p.buffer(40))
        d = min((edges[i].geom.distance(p) for i in near), default=99.0)
        off.append(d)
        s += 10.0
    far = sum(1 for d in off if d > 20)
    if far > 3:
        issues.append({"kind": "tracé", "level": "info", "msg": f"{far * 10} m du tracé à plus de 20 m d'une route (tracé TEC approximatif)"})

    for m in mans:
        t, a = m["type"], m["along"]
        if t == 26:
            res = analyse_ring(route, a, rings, ring_tree, adj, node_xy)
            if res is None:
                issues.append({"kind": "rond-point", "level": "warn", "along": a, "msg": f"aucun rond-point trouvé près de l'annonce « {m.get('exit', '?')}e sortie »", "at": latlon(*route.at(a))})
                continue
            if "error" in res:
                issues.append({"kind": "rond-point", "level": "warn", "along": a, "msg": f"rond-point non analysable ({res['error']})", "at": latlon(*res["ring"]["centroid"])})
                continue
            said = m.get("exit")
            real = res["count"]
            ok = said == real
            checks.append({"kind": "rond-point", "along": a, "said": said, "real": real, "ok": ok})
            if said is None:
                issues.append({"kind": "rond-point", "level": "warn", "along": a, "msg": f"sortie non annoncée (Ève dit « entre dans le rond-point »), c'est la {real}e", "at": latlon(*res["ring"]["centroid"])})
            elif not ok:
                fit = max(res["fit_in"], res["fit_out"])
                issues.append({"kind": "rond-point", "level": "error" if fit < 35 else "warn", "along": a,
                               "msg": f"annonce {said}e sortie, le réseau routier donne la {real}e (sortie vers {res['exit'].name or res['exit'].ref or 'route sans nom'})"
                                      + (f", accès privés/parkings non comptés : {len(res['minor'])}" if res["minor"] else "")
                                      + (" [appariement incertain]" if fit >= 35 else ""),
                               "at": latlon(*res["ring"]["centroid"])})
            continue
        side = "right" if t in RIGHT else "left" if t in LEFT else None
        if side is None:
            continue
        res = analyse_turn(route, a, node_tree, node_ids, node_xy, adj, ring_nodes, radius, slack=25.0 if course else 15.0)
        if res is None:
            g = diff(route.heading(a - 40, a - 3), route.heading(a + 3, a + 40))
            gside = "right" if g > 0 else "left"
            ok = abs(g) >= 20 and gside == side
            checks.append({"kind": "virage", "along": a, "said": TYPE_FR[t], "angle": round(g), "ok": ok, "curve": True})
            if abs(g) >= 20 and gside != side:
                issues.append({"kind": "virage", "level": "error" if not course else "warn", "along": a,
                               "msg": f"Ève dit « {TYPE_FR[t]} » vers {m.get('street') or '?'} ; le tracé tourne à {'droite' if g > 0 else 'gauche'} ({abs(round(g))}°), sans carrefour net", "at": latlon(*route.at(a))})
            elif abs(g) < 20:
                issues.append({"kind": "virage", "level": "warn", "along": a, "msg": f"annonce « {TYPE_FR[t]} » vers {m.get('street') or '?'} sans carrefour ni courbe nette ({round(g)}°)", "at": latlon(*route.at(a))})
            continue
        ang = res["angle"]
        real_side = "right" if ang > 0 else "left"
        checks.append({"kind": "virage", "along": a, "said": TYPE_FR[t], "angle": round(ang), "ok": abs(ang) < 12 or real_side == side})
        uncertain = res["fit"] > 60
        geom_side = "right" if res["geom_angle"] > 0 else "left"
        if abs(ang) >= 20 and real_side != side:
            lvl = "warn" if uncertain or (abs(res["geom_angle"]) > 20 and geom_side == side) else "error"
            issues.append({"kind": "virage", "level": lvl, "along": a,
                           "msg": f"Ève dit « {TYPE_FR[t]} » vers {m.get('street') or '?'} ; au carrefour la route part à {'droite' if ang > 0 else 'gauche'} ({abs(round(ang))}°) vers {res['exit'].name or res['exit'].ref or 'route sans nom'}"
                                  + (" [appariement incertain]" if lvl == "warn" else ""),
                           "at": latlon(*node_xy[res["node"]])})
        elif abs(ang) < 12 and t in (10, 11, 14, 15):
            issues.append({"kind": "virage", "level": "warn", "along": a,
                           "msg": f"Ève dit « {TYPE_FR[t]} » mais la route continue presque tout droit ({round(ang)}°)", "at": latlon(*node_xy[res["node"]])})
        exit_names = {norm_name(res["exit"].name), norm_name(res["exit"].ref)}
        if m.get("street") and norm_name(m["street"]) not in exit_names:
            # the next edge may carry the name (short link edges)
            nxt = [norm_name(e.name) for e in adj[res["exit"].other]] + [norm_name(e.ref) for e in adj[res["exit"].other]]
            if norm_name(m["street"]) not in nxt:
                issues.append({"kind": "nom", "level": "info", "along": a, "msg": f"nom annoncé « {m['street']} », la route prise s'appelle « {res['exit'].name or res['exit'].ref or '—'} »", "at": latlon(*node_xy[res["node"]])})

    # missing calls: roundabouts driven through, deliberate turns
    announced = [m["along"] for m in mans if m["type"] in RIGHT or m["type"] in LEFT or m["type"] == 26]
    near_call = lambda s, w=70: any(abs(s - x) <= w for x in announced)  # noqa: E731
    seen_rings = set()
    s = 20.0
    while s < route.length - 20:
        p = route.at(s)
        for i in ring_tree.query(Point(p).buffer(60)):
            r = rings[i]
            if id(r) in seen_rings:
                continue
            if math.dist(p, r["centroid"]) < r["radius"] + (12 if not course else 20):
                # Driven on, not crossed over or under: the route must run along the ring a while.
                ring_geoms = [edges_by_id[e].geom for e in r["edges"]]
                on = run = 0
                for k in range(-15, 16):
                    q = Point(route.at(s + 3 * k))
                    run = run + 1 if min(g.distance(q) for g in ring_geoms) < (6 if not course else 12) else 0
                    on = max(on, run)
                if on < 6:
                    continue
                seen_rings.add(id(r))
                if not any(abs(s - m["along"]) <= 90 for m in mans if m["type"] == 26):
                    issues.append({"kind": "rond-point", "level": "error" if not course else "warn", "along": round(s),
                                   "msg": f"la route traverse un rond-point (Ø {round(2 * r['radius'])} m) sans annonce", "at": latlon(*r["centroid"])})
        s += 5.0
    s = 25.0
    done_nodes = set()
    while s < route.length - 25:
        p = route.at(s)
        for i in node_tree.query(Point(p).buffer(12 if not course else 20)):
            n = node_ids[i]
            if n in done_nodes or n in ring_nodes:
                continue
            arms = arms_of(adj, n)
            if sum(1 for a in arms if not a.minor) < 3:
                continue
            done_nodes.add(n)
            res = analyse_turn(route, s, node_tree, node_ids, node_xy, adj, ring_nodes, 12 if not course else 20)
            if not res or res["node"] != n or res["fit"] > 50:
                continue
            ang = res["angle"]
            alts = [x for x, arm in res["alts"] if not arm.minor]
            if abs(ang) > 40 and alts and min(abs(x) for x in alts) + 25 < abs(ang) and not near_call(res["s"]):
                straight = min(res["alts"], key=lambda t: abs(t[0]) if not t[1].minor else 999)[1]
                issues.append({"kind": "virage manquant", "level": "error" if not course else "warn", "along": round(res["s"]),
                               "msg": f"la route tourne à {'droite' if ang > 0 else 'gauche'} ({abs(round(ang))}°) vers {res['exit'].name or res['exit'].ref or 'route sans nom'} alors que {straight.name or straight.ref or 'une autre route'} continue plus droit : aucune annonce",
                               "at": latlon(*node_xy[n])})
        s += 5.0
    return {"kind": st["kind"], "label": st.get("course") or f"{st.get('from')} → {st.get('to')}", "status": st.get("status"),
            "length": round(route.length), "maneuvers": len(mans), "checks": checks, "issues": sorted(issues, key=lambda x: x.get("along", -1))}


if __name__ == "__main__":
    main(*sys.argv[1:4])
