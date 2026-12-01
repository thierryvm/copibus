"""Phase 0 spike: link the courses of a parsed planning to TEC GTFS trips.

Usage:
    python -I link_gtfs.py <planning.json> <YYYY-MM-DD> <gtfs_dir> <out.json>

A Keolis course "L-N" is the bus line L (GTFS route_short_name) and the trip
number N (GTFS trip_short_name). The same pair can exist in several regions
and several calendars, so a trip is kept only when:
  - its service runs on the given date (calendar.txt + calendar_dates.txt),
  - its first departure equals the start time of the task.
When several routes still match, the one whose region prefix is in --regions
wins (default "L", Liege-Verviers).

The output holds personal data (it is built from a personal planning): write
it to a git-ignored folder. Only counts are printed.
"""

from __future__ import annotations

import argparse
import csv
import json
from datetime import date
from pathlib import Path

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


def read_csv(path: Path):
    with path.open(newline="", encoding="utf-8-sig") as f:
        yield from csv.DictReader(f)


def to_sec(hhmmss: str) -> int:
    h, m, s = hhmmss.strip().split(":")
    return int(h) * 3600 + int(m) * 60 + int(s)


def active_services(gtfs: Path, day: date) -> set[str]:
    """service_ids running on `day`, exceptions included."""
    ymd = day.strftime("%Y%m%d")
    weekday = WEEKDAYS[day.weekday()]
    active: set[str] = set()
    cal = gtfs / "calendar.txt"
    if cal.exists():
        for r in read_csv(cal):
            if r["start_date"] <= ymd <= r["end_date"] and r[weekday] == "1":
                active.add(r["service_id"])
    for r in read_csv(gtfs / "calendar_dates.txt"):
        if r["date"] != ymd:
            continue
        if r["exception_type"] == "1":
            active.add(r["service_id"])
        elif r["exception_type"] == "2":
            active.discard(r["service_id"])
    return active


def region_of(route_id: str) -> str:
    """Region letter of a TEC route_id ("...:L0064-..." -> "L")."""
    tail = route_id.rsplit(":", 1)[-1]
    return tail[:1]


def link(planning: dict, day: date, gtfs: Path, regions: str = "L") -> dict:
    courses = {}
    for t in planning["tasks"]:
        c = t.get("course")
        if c and "-" in c:
            line, num = c.split("-", 1)
            courses[c] = {"line": line, "num": num, "start": t["start"]}
    if not courses:
        return {"links": [], "unmatched": []}

    lines = {c["line"] for c in courses.values()}
    routes = {}
    for r in read_csv(gtfs / "routes.txt"):
        if r["route_short_name"] in lines:
            routes[r["route_id"]] = r["route_short_name"]

    services = active_services(gtfs, day)
    wanted = {(c["line"], c["num"]) for c in courses.values()}
    candidates = {}  # trip_id -> (line, num, route_id)
    for r in read_csv(gtfs / "trips.txt"):
        line = routes.get(r["route_id"])
        if line is None or r["service_id"] not in services:
            continue
        key = (line, r.get("trip_short_name", ""))
        if key in wanted:
            candidates[r["trip_id"]] = (*key, r["route_id"])

    # Stream stop_times once: first and last stop of each candidate trip.
    ends = {}  # trip_id -> [first_seq, first_dep, first_stop, last_seq, last_arr, last_stop]
    for r in read_csv(gtfs / "stop_times.txt"):
        tid = r["trip_id"]
        if tid not in candidates:
            continue
        seq = int(r["stop_sequence"])
        e = ends.get(tid)
        if e is None:
            ends[tid] = [seq, r["departure_time"], r["stop_id"], seq, r["arrival_time"], r["stop_id"]]
            continue
        if seq < e[0]:
            e[0:3] = [seq, r["departure_time"], r["stop_id"]]
        if seq > e[3]:
            e[3:6] = [seq, r["arrival_time"], r["stop_id"]]

    stop_ids = {e[2] for e in ends.values()} | {e[5] for e in ends.values()}
    stop_names = {r["stop_id"]: r["stop_name"] for r in read_csv(gtfs / "stops.txt") if r["stop_id"] in stop_ids}

    links, unmatched = [], []
    for course, c in courses.items():
        start = int(c["start"][:2]) * 3600 + int(c["start"][3:5]) * 60
        hits = [
            tid
            for tid, (line, num, _) in candidates.items()
            if (line, num) == (c["line"], c["num"]) and tid in ends and to_sec(ends[tid][1]) == start
        ]
        preferred = [t for t in hits if region_of(candidates[t][2]) in regions]
        hits = preferred or hits
        if len(hits) != 1:
            unmatched.append({"course": course, "start": c["start"], "matches": len(hits)})
            continue
        tid = hits[0]
        e = ends[tid]
        links.append(
            {
                "course": course,
                "start": c["start"],
                "route_id": candidates[tid][2],
                "trip_id": tid,
                "first_stop": stop_names.get(e[2], e[2]),
                "departure": e[1],
                "last_stop": stop_names.get(e[5], e[5]),
                "arrival": e[4],
            }
        )
    return {"links": links, "unmatched": unmatched}


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("planning", type=Path)
    p.add_argument("date", type=date.fromisoformat)
    p.add_argument("gtfs", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--regions", default="L", help="preferred TEC region letters")
    a = p.parse_args()
    planning = json.loads(a.planning.read_text(encoding="utf-8"))
    result = link(planning, a.date, a.gtfs, a.regions)
    a.out.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(result['links'])} course(s) linked, {len(result['unmatched'])} unmatched")


if __name__ == "__main__":
    main()
