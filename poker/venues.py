"""Discover every Redtooth venue in Greater London.

The site's "find a venue" page calls POST /venues/find_ajax/ with a lat/lng and
gets back JSON for every venue within ~15 miles (name, address, postcode,
coordinates, game night). We query a grid of points over London, de-duplicate,
then use postcodes.io to keep venues whose postcode is in the London region.
"""
from __future__ import annotations

import json

import httpx
import numpy as np
import pandas as pd

from . import config
from .client import Client


def _clean(s) -> str:
    return " ".join(str(s or "").replace("\u00a0", " ").split())


def grid_points():
    b = config.LONDON_BBOX
    for lat in np.arange(b["lat_min"], b["lat_max"] + 1e-9, config.GRID_STEP_LAT):
        for lng in np.arange(b["lng_min"], b["lng_max"] + 1e-9, config.GRID_STEP_LNG):
            yield round(float(lat), 4), round(float(lng), 4)


def fetch_venues(client: Client) -> pd.DataFrame:
    rows = {}
    for lat, lng in grid_points():
        body = client.post(
            "/venues/find_ajax/",
            {"lat": lat, "lng": lng},
            cache_key=f"find_ajax/{lat}_{lng}",
        )
        for v in json.loads(body)[1:]:  # element 0 is the "You are here" marker
            rows[v["venueid"]] = v
    df = pd.DataFrame(
        {
            "venue_id": int(v["venueid"]),
            "name": _clean(v["venuename"]),
            "address": ", ".join(p for p in (_clean(v.get("venueaddress1")), _clean(v.get("venueaddress2"))) if p),
            "town": _clean(v.get("venuetown")),
            "postcode": _clean(v.get("venuepostcode")).upper(),
            "lat": float(v["lat"]),
            "lng": float(v["longi"]),
            "game_night": _clean(v.get("gamenight")).title(),
            "site_active_flag": int(v.get("active") or 0),
            "url": f"{config.BASE_URL}/league/{v['venueid']}",
        }
        for v in rows.values()
    )
    return df.sort_values("venue_id").reset_index(drop=True)


def _postcodes_io(payload: dict) -> list:
    resp = httpx.post("https://api.postcodes.io/postcodes", json=payload, timeout=30)
    resp.raise_for_status()
    return resp.json()["result"]


def add_region(df: pd.DataFrame) -> pd.DataFrame:
    """Attach ONS region + borough from postcodes.io (cached in data/raw)."""
    cache = config.RAW / "postcodes_io.json"
    known = json.loads(cache.read_text()) if cache.exists() else {}

    todo = [pc for pc in df["postcode"].unique() if pc and pc not in known]
    for i in range(0, len(todo), 100):
        for item in _postcodes_io({"postcodes": todo[i:i + 100]}):
            r = item["result"]
            known[item["query"]] = {"region": r["region"], "borough": r["admin_district"]} if r else None

    # Typo'd / retired postcodes: fall back to reverse-geocoding the coordinates.
    missing = df[df["postcode"].map(lambda pc: known.get(pc) is None)]
    geo_keys = [f"{la:.5f},{ln:.5f}" for la, ln in zip(missing["lat"], missing["lng"])]
    geo_todo = [k for k in dict.fromkeys(geo_keys) if k not in known]
    for i in range(0, len(geo_todo), 100):
        batch = geo_todo[i:i + 100]
        payload = {"geolocations": [
            {"latitude": float(k.split(",")[0]), "longitude": float(k.split(",")[1]), "radius": 1000, "limit": 1}
            for k in batch
        ]}
        for k, item in zip(batch, _postcodes_io(payload)):
            r = (item["result"] or [None])[0]
            known[k] = {"region": r["region"], "borough": r["admin_district"]} if r else None

    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(known, indent=0))

    def lookup(row):
        hit = known.get(row.postcode) or known.get(f"{row.lat:.5f},{row.lng:.5f}") or {}
        return pd.Series({"region": hit.get("region"), "borough": hit.get("borough")})

    return pd.concat([df, df.apply(lookup, axis=1)], axis=1)


def discover(client: Client) -> pd.DataFrame:
    df = add_region(fetch_venues(client))
    return df[df["region"] == "London"].reset_index(drop=True)
