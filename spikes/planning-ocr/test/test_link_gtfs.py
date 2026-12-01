"""Tests for link_gtfs on a tiny synthetic GTFS (invented lines and stops).

Run: python -I -m unittest discover -s spikes/planning-ocr/test
"""

import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from link_gtfs import active_services, link  # noqa: E402

FILES = {
    "routes.txt": "route_id,route_short_name\n"
    "gr:tec:L0900-1,900\n"
    "gr:tec:C0900-1,900\n"
    "gr:tec:L0901-1,901\n"
    "gr:tec:L0902-1,902\n",
    "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
    "WED,0,0,1,0,0,0,0,20260101,20261231\n"
    "OLD,0,0,1,0,0,0,0,20250101,20251231\n"
    "HOL,0,0,1,0,0,0,0,20260101,20261231\n",
    "calendar_dates.txt": "service_id,date,exception_type\n"
    "HOL,20261118,2\n"
    "EXTRA,20261118,1\n",
    "trips.txt": "route_id,service_id,trip_id,trip_short_name\n"
    # the right trip
    "gr:tec:L0900-1,WED,t-good,7\n"
    # same number, calendar not active on the date
    "gr:tec:L0900-1,OLD,t-old,7\n"
    "gr:tec:L0900-1,HOL,t-holiday,7\n"
    # same number, other region (Charleroi)
    "gr:tec:C0900-1,WED,t-other-region,7\n"
    # same number, active, but leaves at another time
    "gr:tec:L0900-1,EXTRA,t-later,7\n"
    # second course, only active through calendar_dates
    "gr:tec:L0901-1,EXTRA,t-901,12\n"
    # night course: GTFS counts past midnight ("24:15:00")
    "gr:tec:L0902-1,WED,t-night,3\n",
    "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
    "t-good,08:00:00,08:00:00,A,1\n"
    "t-good,08:20:00,08:20:00,B,2\n"
    "t-good,08:30:00,08:30:00,C,3\n"
    "t-old,08:00:00,08:00:00,A,1\n"
    "t-old,08:30:00,08:30:00,C,2\n"
    "t-holiday,08:00:00,08:00:00,A,1\n"
    "t-holiday,08:30:00,08:30:00,C,2\n"
    "t-other-region,08:00:00,08:00:00,A,1\n"
    "t-other-region,08:30:00,08:30:00,C,2\n"
    "t-later,09:00:00,09:00:00,A,1\n"
    "t-later,09:30:00,09:30:00,C,2\n"
    # rows out of order: first/last must come from stop_sequence
    "t-901,10:15:00,10:15:00,A,2\n"
    "t-901,10:00:00,10:00:00,C,1\n"
    "t-night,24:15:00,24:15:00,A,1\n"
    "t-night,24:40:00,24:40:00,C,2\n",
    "stops.txt": "stop_id,stop_name\nA,Villeneuve Place\nB,Milieu\nC,Bourg Gare\n",
}

PLANNING = {
    "tasks": [
        {"start": "07:50", "course": None},
        {"start": "08:00", "course": "900-7"},
        {"start": "10:00", "course": "901-12"},
        {"start": "11:00", "course": "901-99"},
        {"start": "24:15", "course": "902-3"},
    ]
}


class LinkGtfsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.gtfs = Path(cls.tmp.name)
        for name, body in FILES.items():
            (cls.gtfs / name).write_text(body, encoding="utf-8")

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_active_services_apply_exceptions(self):
        self.assertEqual(active_services(self.gtfs, date(2026, 11, 18)), {"WED", "EXTRA"})

    def test_link_picks_the_one_trip(self):
        r = link(PLANNING, date(2026, 11, 18), self.gtfs)
        by_course = {x["course"]: x for x in r["links"]}
        self.assertEqual(by_course["900-7"]["trip_id"], "t-good")
        self.assertEqual(by_course["900-7"]["route_id"], "gr:tec:L0900-1")
        self.assertEqual(by_course["900-7"]["first_stop"], "Villeneuve Place")
        self.assertEqual(by_course["900-7"]["last_stop"], "Bourg Gare")
        self.assertEqual(by_course["900-7"]["arrival"], "08:30:00")

    def test_link_uses_stop_sequence_not_row_order(self):
        r = link(PLANNING, date(2026, 11, 18), self.gtfs)
        x = next(x for x in r["links"] if x["course"] == "901-12")
        self.assertEqual((x["first_stop"], x["last_stop"]), ("Bourg Gare", "Villeneuve Place"))

    def test_unknown_course_is_reported(self):
        r = link(PLANNING, date(2026, 11, 18), self.gtfs)
        self.assertEqual(r["unmatched"], [{"course": "901-99", "start": "11:00", "matches": 0}])

    def test_course_after_midnight(self):
        r = link(PLANNING, date(2026, 11, 18), self.gtfs)
        x = next(x for x in r["links"] if x["course"] == "902-3")
        self.assertEqual((x["trip_id"], x["arrival"]), ("t-night", "24:40:00"))

    def test_other_region_kept_when_preferred(self):
        r = link(PLANNING, date(2026, 11, 18), self.gtfs, regions="C")
        x = next(x for x in r["links"] if x["course"] == "900-7")
        self.assertEqual(x["trip_id"], "t-other-region")


if __name__ == "__main__":
    unittest.main()
