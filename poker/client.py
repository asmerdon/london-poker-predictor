"""Polite HTTP client: global rate limit, retries, and an on-disk cache.

Every response is cached under data/raw/, so re-running any step never
re-downloads what we already have (delete the file to force a refresh).
"""
from __future__ import annotations

import hashlib
import threading
import time
from pathlib import Path

import httpx

from . import config


class RateLimiter:
    def __init__(self, per_second: float):
        self.interval = 1.0 / per_second
        self.lock = threading.Lock()
        self.next_slot = 0.0

    def wait(self):
        with self.lock:
            now = time.monotonic()
            slot = max(now, self.next_slot)
            self.next_slot = slot + self.interval
        delay = slot - time.monotonic()
        if delay > 0:
            time.sleep(delay)


class Client:
    def __init__(self, cache_dir: Path = config.RAW, per_second: float = config.MAX_REQUESTS_PER_SECOND):
        self.cache_dir = cache_dir
        self.limiter = RateLimiter(per_second)
        self.http = httpx.Client(
            base_url=config.BASE_URL,
            headers={"User-Agent": config.USER_AGENT, "X-Requested-With": "XMLHttpRequest"},
            timeout=30,
        )
        self.network_calls = 0

    def get(self, path: str, cache_key: str, refresh: bool = False) -> str | None:
        """GET a page and return its text (None on 404), using the disk cache."""
        cache_file = self.cache_dir / f"{cache_key}.txt"
        if cache_file.exists() and not refresh:
            return cache_file.read_text(encoding="utf-8")
        last_error = None
        for attempt in range(5):
            self.limiter.wait()
            try:
                resp = self.http.get(path, headers={"X-Requested-With": ""})
                self.network_calls += 1
                if resp.status_code == 404:
                    return None
                if resp.status_code in (429, 500, 502, 503, 504):
                    raise httpx.HTTPStatusError(f"HTTP {resp.status_code}", request=resp.request, response=resp)
                resp.raise_for_status()
                cache_file.parent.mkdir(parents=True, exist_ok=True)
                cache_file.write_text(resp.text, encoding="utf-8")
                return resp.text
            except (httpx.TransportError, httpx.HTTPStatusError) as exc:
                last_error = exc
                time.sleep(2 ** attempt)
        raise RuntimeError(f"GET {path} failed after retries: {last_error}")

    def post(self, path: str, data: dict, cache_key: str | None = None, refresh: bool = False) -> str:
        """POST form data and return the body text, using the disk cache."""
        if cache_key is None:
            digest = hashlib.sha1(repr(sorted(data.items())).encode()).hexdigest()[:16]
            cache_key = f"{path.strip('/').replace('/', '_')}/{digest}"
        cache_file = self.cache_dir / f"{cache_key}.txt"
        if cache_file.exists() and not refresh:
            return cache_file.read_text(encoding="utf-8")

        last_error = None
        for attempt in range(5):
            self.limiter.wait()
            try:
                resp = self.http.post(path, data=data)
                self.network_calls += 1
                if resp.status_code in (429, 500, 502, 503, 504):
                    raise httpx.HTTPStatusError(f"HTTP {resp.status_code}", request=resp.request, response=resp)
                resp.raise_for_status()
                cache_file.parent.mkdir(parents=True, exist_ok=True)
                cache_file.write_text(resp.text, encoding="utf-8")
                return resp.text
            except (httpx.TransportError, httpx.HTTPStatusError) as exc:
                last_error = exc
                time.sleep(2 ** attempt)
        raise RuntimeError(f"POST {path} {data} failed after retries: {last_error}")
