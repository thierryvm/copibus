"""Draws one announcement on the road network, to judge an audit finding by eye.

python3 -I tools/guidage/plot.py days.json overture_dir "<leg key or course>" <along> out.png [radius_m]
"""
import json
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from shapely.geometry import Point  # noqa: E402
from shapely.strtree import STRtree  # noqa: E402

sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parent))
import audit  # noqa: E402


def main(days_path, overture_dir, key, along, out, radius="150"):
    along, radius = float(along), float(radius)
    days = json.load(open(days_path))["days"]
    leg = None
    for d in days:
        for st in d.get("steps", []):
            if st["kind"] not in ("course", "transfer"):
                continue
            k = f"{st['routeId']}:{st['pattern']}" if st["kind"] == "course" else st["key"]
            if key in (k, st.get("course")):
                leg = st
    if leg is None:
        sys.exit(f"no leg {key}")
    edges, node_xy, adj = audit.load_graph(overture_dir)
    route = audit.Route(leg["line"])
    c = route.at(along)
    tree = STRtree([e.geom for e in edges])
    fig, ax = plt.subplots(figsize=(9, 9))
    for i in tree.query(Point(c).buffer(radius * 1.4)):
        e = edges[i]
        xs, ys = e.geom.xy
        lw = 3 if e.cls in ("primary", "secondary", "trunk") else 1.6 if not e.minor else 0.6
        col = "#999" if e.fwd and e.bwd else "#c66"
        ax.plot(xs, ys, color=col, lw=lw, zorder=1)
        if e.name and e.length > 25:
            m = e.geom.interpolate(0.5, normalized=True)
            if m.distance(Point(c)) < radius:
                ax.text(m.x, m.y, e.name, fontsize=7, color="#333", zorder=3)
        if not (e.fwd and e.bwd):
            m = e.geom.interpolate(0.5, normalized=True)
            a = e.geom.interpolate(0.45, normalized=True)
            b = e.geom.interpolate(0.55, normalized=True)
            if not e.fwd:
                a, b = b, a
            ax.annotate("", xy=(b.x, b.y), xytext=(a.x, a.y), arrowprops=dict(arrowstyle="->", color="#c66"))
    xs = [p[0] for p in route.pts]
    ys = [p[1] for p in route.pts]
    ax.plot(xs, ys, color="#1565c0", lw=2.5, alpha=0.7, zorder=2)
    # direction arrows along the route
    s = max(0.0, along - radius)
    while s < min(route.length, along + radius):
        a, b = route.at(s), route.at(s + 8)
        ax.annotate("", xy=b, xytext=a, arrowprops=dict(arrowstyle="-|>", color="#1565c0"), zorder=4)
        s += 40
    for m in leg.get("maneuvers") or []:
        if abs(m["along"] - along) <= radius:
            p = route.at(m["along"])
            ax.plot(*p, "o", color="#e65100", ms=8, zorder=5)
            txt = audit.TYPE_FR.get(m["type"], str(m["type"])) + (f" {m.get('exit')}e" if m.get("exit") else "") + f"\n{m.get('street') or ''} @{m['along']}"
            ax.text(p[0] + 4, p[1] + 4, txt, fontsize=8, color="#e65100", weight="bold", zorder=6)
    ax.set_xlim(c[0] - radius, c[0] + radius)
    ax.set_ylim(c[1] - radius, c[1] + radius)
    ax.set_aspect("equal")
    lat, lon = audit.latlon(*c)
    ax.set_title(f"{key} @ {int(along)} m  ({lat:.5f}, {lon:.5f})  bleu = trajet, rouge = sens unique")
    fig.savefig(out, dpi=80)


if __name__ == "__main__":
    main(*sys.argv[1:])
