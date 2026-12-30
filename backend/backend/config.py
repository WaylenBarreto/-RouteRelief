"""Central configuration and path constants for RouteRelief."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = Path(os.getenv("ROUTERELIEF_DATA_DIR", str(ROOT / "data")))
RAW_DIR = DATA_DIR / "raw"
DERIVED_DIR = DATA_DIR / "derived"
# Keep git-tracked seed fixtures and demo.json anchored to the bundled app root
# so mounting a persistent disk at ROUTERELIEF_DATA_DIR never hides them.
FIXTURES_DIR = ROOT / "data" / "fixtures"
SNAPSHOTS_DIR = DATA_DIR / "snapshots"
DB_PATH = Path(os.getenv("ROUTERELIEF_DB_PATH", str(DATA_DIR / "routerelief.sqlite")))
DEMO_JSON_PATH = ROOT / "data" / "demo.json"
WEB_DIST_DIR = ROOT / "web" / "dist"

DEFAULT_DATASET_ID = "panjim-osm"

# Default routing and planning parameters (all times in seconds internally)
DEFAULT_WALK_SPEED_MPS = 1.25  # 4.5 km/h conservative urban walk speed
DEFAULT_MAX_WALK_SEC = 1200  # 20 minutes
DEFAULT_TRANSFER_BUFFER_SEC = 180  # 3 minutes minimum transfer
DEFAULT_DEPARTURE_SEC = 8 * 3600  # 08:00 local service day
DEFAULT_VISIT_DURATION_SEC = 30 * 60  # 30 minutes at facility
DEFAULT_RETURN_DEADLINE_SEC = 12 * 3600  # 12:00 local service day
DEFAULT_MAX_OUTBOUND_SEC = 60 * 60  # 60 minutes outbound threshold
DEFAULT_MAX_SNAP_DISTANCE_M = 150.0  # flag connectors longer than 150m
DEFAULT_LIT_PENALTY_FACTOR = 1.0  # 1.0 = no penalty; >1.0 penalizes unlit/unknown in night mode
DEFAULT_NIGHT_UNLIT_PENALTY = 1.8

MAX_CANDIDATE_OPTIONS = 6
MAX_PLAN_RESULTS = 3
