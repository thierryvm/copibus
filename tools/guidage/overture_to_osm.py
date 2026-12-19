"""Builds an OpenStreetMap PBF of the drivable roads from Overture Maps segments.

Fallback when the OpenStreetMap extract itself cannot be downloaded (the cloud
session reaches Overture's S3 bucket, not Geofabrik): Valhalla can then build
its tiles from this file. Overture keeps OSM's geometry, names, refs, classes
and one-way rules, but not junction=roundabout: rings are found by shape
(audit.find_rings) and tagged back, in driving order. Turn restrictions are
not carried over, so routes from these tiles stay "computed, to confirm".

python3 -I tools/guidage/overture_to_osm.py data/raw/overture data/raw/osm/overture-roads.osm.pbf
"""

import sys
from pathlib import Path

import osmium
import pyarrow.parquet as pq
import shapely
import shapely.ops

sys.path.insert(0, str(Path(__file__).resolve().parent))
import audit  # noqa: E402


def main(overture_dir, out_path):
    edges, node_xy, adj = audit.load_graph(overture_dir)
    rings = audit.find_rings(edges, adj, node_xy)
    ring_dir = {}  # edge id -> (u, v) in driving order
    for r in rings:
        order = r["nodes"]
        nxt = {order[i]: order[(i + 1) % len(order)] for i in range(len(order))}
        for eid in r["edges"]:
            e = edges[eid]
            ring_dir[eid] = (e.u, e.v) if nxt.get(e.u) == e.v else (e.v, e.u)
    segs = {s["id"]: s for s in pq.read_table(Path(overture_dir) / "segment.parquet", columns=["id", "class", "subclass", "road_flags"]).to_pylist()}

    node_ids = {}
    next_id = [1]

    def nid(key):
        if key not in node_ids:
            node_ids[key] = next_id[0]
            next_id[0] += 1
        return node_ids[key]

    Path(out_path).unlink(missing_ok=True)
    w = osmium.SimpleWriter(str(out_path))
    nodes = {}
    ways = []
    for e in edges:
        coords = list(e.geom.coords)
        u, v = e.u, e.v
        if e.id in ring_dir and ring_dir[e.id] != (e.u, e.v):
            coords = coords[::-1]
            u, v = v, u
        refs = [nid(("c", u))]
        nodes[refs[0]] = coords[0]
        for i, c in enumerate(coords[1:-1]):
            k = nid(("v", e.id, i))
            nodes[k] = c
            refs.append(k)
        last = nid(("c", v))
        nodes[last] = coords[-1]
        refs.append(last)
        s = segs.get(e.seg, {})
        cls = e.cls if e.cls != "unknown" else "unclassified"
        flags = {f for x in (s.get("road_flags") or []) for f in x["values"]}
        tags = {"highway": f"{cls}_link" if s.get("subclass") == "link" and cls in ("motorway", "trunk", "primary", "secondary", "tertiary") else cls}
        if s.get("subclass") in ("driveway", "parking_aisle", "alley"):
            tags["service"] = s["subclass"]
        if e.name:
            tags["name"] = e.name
        if e.ref:
            tags["ref"] = e.ref
        if e.id in ring_dir:
            tags["junction"] = "roundabout"
        elif e.fwd and not e.bwd:
            tags["oneway"] = "yes"
        elif e.bwd and not e.fwd:
            tags["oneway"] = "-1"
        if e.minor and not s.get("subclass"):
            tags["access"] = "private"
        if "is_bridge" in flags:
            tags["bridge"] = "yes"
            tags["layer"] = "1"
        if "is_tunnel" in flags:
            tags["tunnel"] = "yes"
            tags["layer"] = "-1"
        ways.append((refs, tags))
    for k in sorted(nodes):
        lat, lon = audit.latlon(*nodes[k])
        w.add_node(osmium.osm.mutable.Node(id=k, location=(lon, lat), version=1))
    for i, (refs, tags) in enumerate(ways, start=1):
        w.add_way(osmium.osm.mutable.Way(id=i, nodes=refs, tags=tags, version=1))
    w.close()
    print(f"{len(nodes)} nodes, {len(ways)} ways, {len(rings)} roundabouts -> {out_path}", file=sys.stderr)


if __name__ == "__main__":
    main(*sys.argv[1:3])
