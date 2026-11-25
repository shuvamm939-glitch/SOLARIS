"""Constants, validation schemas, and cache paths for ISS tracking."""

from __future__ import annotations

from pathlib import Path

ISS_NORAD_ID = 25544
CELESTRAK_GP_URL = "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=JSON"
NASA_LIVE_URL = "https://www.nasa.gov/live/"
NASA_YOUTUBE_LIVE_URL = "https://www.youtube.com/@NASA/live"
NASA_YOUTUBE_CHANNEL_ID = "UCLA_DiR1FfKNvjuUpBHmylQ"

GP_CACHE_TTL_SECONDS = 1800  # 30 minutes per CelesTrak GP update cadence
CAMERA_CACHE_TTL_SECONDS = 600  # 10 minutes
EPOCH_STALE_HOURS = 48.0

WGS84_A_KM = 6378.137
WGS84_F = 1.0 / 298.257223563
WGS84_E2 = WGS84_F * (2.0 - WGS84_F)
EARTH_GM_KM3_S2 = 398600.4418

REQUIRED_GP_FIELDS = (
    "OBJECT_NAME",
    "EPOCH",
    "MEAN_MOTION",
    "ECCENTRICITY",
    "INCLINATION",
    "RA_OF_ASC_NODE",
    "ARG_OF_PERICENTER",
    "MEAN_ANOMALY",
    "NORAD_CAT_ID",
)

INSTANCE_DIR = Path(__file__).resolve().parents[2] / "instance"
GP_CACHE_PATH = INSTANCE_DIR / "iss_gp_cache.json"
