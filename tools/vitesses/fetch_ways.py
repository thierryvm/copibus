"""Tags of a few OpenStreetMap ways, read from the public weekly planet file.

Overture drops what this work needs: the number of lanes and the limits that
depend on the hour. The planet file (80 GB) is sorted by type then id, so each
way is found by bisection with small range requests on the public S3 copy.

python3 -I tools/vitesses/fetch_ways.py [YYMMDD of the planet file]
Reads data/raw/osm/way-ids.json (written by build.py), writes ways.json beside it.
"""
import json
import struct
import sys
import urllib.error
import urllib.request
import zlib
from bisect import bisect_right
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

DATE = sys.argv[1] if len(sys.argv) > 1 else "261221"
URL = f"https://osm-planet-eu-central-1.s3.amazonaws.com/planet/pbf/20{DATE[:2]}/planet-{DATE}.osm.pbf"
RAW = Path(__file__).resolve().parents[2] / "data" / "raw" / "osm"
WINDOW = 150_000
WANTED = set()
KEEP = ("maxspeed", "lanes", "source:maxspeed", "zone:", "highway", "oneway", "name", "dual_carriageway", "hazard")


def get(start, length):
    for attempt in range(4):
        try:
            req = urllib.request.Request(URL, headers={"Range": f"bytes={start}-{start + length - 1}"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except (urllib.error.URLError, OSError):
            if attempt == 3:
                raise
    return b""


def varint(b, i):
    r = s = 0
    while True:
        c = b[i]
        i += 1
        r |= (c & 127) << s
        if c < 128:
            return r, i
        s += 7


def fields(b):
    i = 0
    while i < len(b):
        key, i = varint(b, i)
        if key & 7 == 0:
            v, i = varint(b, i)
        elif key & 7 == 2:
            n, i = varint(b, i)
            v = b[i : i + n]
            i += n
        elif key & 7 == 5:
            v, i = b[i : i + 4], i + 4
        else:
            v, i = b[i : i + 8], i + 8
        yield key >> 3, v


def packed(b):
    out, i = [], 0
    while i < len(b):
        v, i = varint(b, i)
        out.append(v)
    return out


def next_blob(offset):
    """(start, end, first way id, {id: tags}) of the first data blob at or after an offset. First id: 0 in nodes, inf in relations."""
    buf = get(offset, WINDOW)
    at = -1
    while True:
        at = buf.find(b"\x0a\x07OSMData", at + 1)
        if at < 0:
            offset += WINDOW - 64
            buf = get(offset, WINDOW)
            continue
        if at < 4:
            continue
        size = struct.unpack(">I", buf[at - 4 : at])[0]
        if 9 < size < 64:
            break
    head = dict(fields(buf[at : at + size]))
    start = offset + at - 4
    end = offset + at + size + head[3]
    body = buf[at + size : at + size + head[3]]
    if len(body) < head[3]:
        body += get(offset + at + size + len(body), head[3] - len(body))
    raw = zlib.decompress(dict(fields(body))[3])
    table, ids, hits, kind = b"", [], {}, 0
    for f, v in fields(raw):
        if f == 1:
            table = v
        elif f == 2:
            for g, w in fields(v):
                if g != 3:
                    kind = float("inf") if g == 4 else 0
                    break
                # A way starts with its id: the rest is read only for the ways asked for.
                way = varint(w, 1)[0]
                ids.append(way)
                if way in WANTED:
                    hits[way] = dict(fields(w))
            else:
                continue
            break
    tags = {}
    if hits:
        strings = [t for _, t in fields(table)]
        for way, d in hits.items():
            pairs = zip(packed(d.get(2, b"")), packed(d.get(3, b"")))
            tags[way] = {strings[k].decode(): strings[v].decode() for k, v in pairs}
    return start, end, ids[0] if ids else kind, tags


def save(out):
    (RAW / "ways.json").write_text(json.dumps({"planet": DATE, "ways": {str(k): out[k] for k in sorted(out)}}, ensure_ascii=False, indent=0))


def main():
    ids = sorted(json.loads((RAW / "way-ids.json").read_text()))
    WANTED.update(ids)
    req = urllib.request.Request(URL, method="HEAD")
    with urllib.request.urlopen(req, timeout=60) as r:
        total = int(r.headers["Content-Length"])
    # Landmarks: first way id of a blob -> (start, end). Ids grow evenly with the
    # offset, so each round guesses between the two nearest landmarks.
    known, out, gone = {}, {}, set()
    first, last = 0, total
    with ProcessPoolExecutor(4, initializer=WANTED.update, initargs=(ids,)) as pool:

        def read(offsets):
            nonlocal first, last
            blobs = pool.map(batch, [offsets[k::16] for k in range(16)])
            for start, end, way, tags in (b for part in blobs for b in part):
                if way == 0:
                    first = max(first, end)
                elif way == float("inf"):
                    last = min(last, start)
                else:
                    known[way] = (start, end)
                for k, v in tags.items():
                    out[k] = {a: b for a, b in v.items() if a.startswith(KEEP)}

        read([total * k // 129 for k in range(64, 129)])
        for turn in range(30):
            todo = [i for i in ids if i not in out and i not in gone]
            print(f"tour {turn}: reste {len(todo)}", file=sys.stderr, flush=True)
            if not todo:
                break
            firsts = sorted(known)
            aims = set()
            for way in todo:
                j = bisect_right(firsts, way) - 1
                lo_id, lo = (firsts[j], known[firsts[j]][1]) if j >= 0 else (0, first)
                hi_id, hi = (firsts[j + 1], known[firsts[j + 1]][0]) if j + 1 < len(firsts) else (lo_id * 1.01 + 1, last)
                if hi - lo < 8:
                    gone.add(way)
                    continue
                share = (way - lo_id) / (hi_id - lo_id) if turn % 3 != 2 else 0.5
                # Aim one blob early: the search reads the first blob after the offset.
                aims.add(max(lo, min(hi - 1, int(lo + (hi - lo) * share) - 2_500_000)) // 200_000 * 200_000 if hi - lo > 3_000_000 else lo)
            read(sorted(aims))
            save(out)
    print(f"{len(out)} / {len(ids)} ways found")


def batch(offsets):
    with ThreadPoolExecutor(4) as threads:
        return list(threads.map(next_blob, offsets))


if __name__ == "__main__":
    main()
