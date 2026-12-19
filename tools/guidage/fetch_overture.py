"""Downloads the Overture Maps road network around the Banneux depot.

Overture's public S3 bucket is reachable from the cloud session (Geofabrik and
Overpass are not). Roads come from OpenStreetMap (ODbL). Writes
data/raw/overture/segment.parquet and connector.parquet (ignored by git).

python3 -I tools/guidage/fetch_overture.py [release]
"""
import sys
import time
from pathlib import Path

import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as fs
import pyarrow.parquet as pq

RELEASE = sys.argv[1] if len(sys.argv) > 1 else "2026-12-16.0"
# Liège - Spa - Aywaille - Lierneux - Verleumont: every line of the depot.
BBOX = (5.40, 50.20, 6.00, 50.68)
OUT = Path(__file__).resolve().parents[2] / "data" / "raw" / "overture"

s3 = fs.S3FileSystem(anonymous=True, region="us-west-2")
OUT.mkdir(parents=True, exist_ok=True)
for kind in ("segment", "connector"):
    t0 = time.time()
    d = ds.dataset(f"overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type={kind}/", filesystem=s3, format="parquet")
    f = (pc.field("bbox", "xmin") > BBOX[0]) & (pc.field("bbox", "xmax") < BBOX[2]) & (pc.field("bbox", "ymin") > BBOX[1]) & (pc.field("bbox", "ymax") < BBOX[3])
    table = d.to_table(filter=f)
    pq.write_table(table, OUT / f"{kind}.parquet")
    print(f"{kind}: {table.num_rows} rows in {time.time() - t0:.0f} s", file=sys.stderr)
