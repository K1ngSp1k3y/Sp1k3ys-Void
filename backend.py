#!/usr/bin/env python3
"""Local-only Maigret API for K1ng Sp1k3y's Void.

Scans only a username supplied with explicit authorization. Profile parsing is
hard-disabled: returned data is limited to site name, public profile URL, HTTP
status and aggregate check counts. No bios, DOB, age, account age, recursive IDs,
login/recovery probes, proxy rotation or CAPTCHA bypass are enabled.
"""
from __future__ import annotations
import asyncio, hashlib, importlib.resources, json, logging, re, threading, time, uuid
import urllib.request, urllib.parse, webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent
SITE_ROOT = PROJECT_ROOT
PAGE = "index.html"
META_URL = "https://raw.githubusercontent.com/soxoj/maigret/main/maigret/resources/db_meta.json"
MAX_DB_BYTES = 30 * 1024 * 1024
SCAN_TIMEOUT_SECONDS = 15
SCAN_MAX_CONNECTIONS = 16
JOB_RETENTION_SECONDS = 3600
logging.basicConfig(level=logging.WARNING, format="[Void API] %(levelname)s: %(message)s")
LOG = logging.getLogger("void-local-api")
LOCK = threading.RLock()
JOBS: dict[str, dict[str, Any]] = {}
ACTIVE_JOB: str | None = None
DB: Any = None
SITES: dict[str, Any] = {}
MAIGRET_SEARCH: Any = None
MAIGRET_VERSION = "unknown"
DB_TOTAL = 0
DB_UPDATED = "bundled"
DB_ERROR = ""


def fetch_bytes(url: str, limit: int, timeout: int = 45) -> bytes:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or parsed.hostname != "raw.githubusercontent.com":
        raise ValueError("Refusing unexpected database source URL")
    request = urllib.request.Request(url, headers={"User-Agent": "K1ng-Spikey-Void/1.0", "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError("Upstream database exceeded the safe download size")
    return data


def bundled_database_path() -> Path:
    package_db = importlib.resources.files("maigret").joinpath("resources", "data.json")
    return Path(str(package_db))


def load_maigret_database() -> None:
    global DB, SITES, MAIGRET_SEARCH, MAIGRET_VERSION, DB_TOTAL, DB_UPDATED, DB_ERROR
    try:
        import maigret
        from maigret import search as maigret_search
        from maigret.sites import MaigretDatabase
        MAIGRET_SEARCH = maigret_search
        MAIGRET_VERSION = str(getattr(maigret, "__version__", "installed"))
        cache_dir = PROJECT_ROOT / ".void-cache"
        cache_dir.mkdir(exist_ok=True)
        cached_db = cache_dir / "maigret-data.json"
        cached_meta = cache_dir / "maigret-db-meta.json"
        data_path: Path | None = None
        try:
            meta_raw = fetch_bytes(META_URL, 64 * 1024, timeout=15)
            meta = json.loads(meta_raw.decode("utf-8"))
            data_url = str(meta.get("data_url") or "")
            parsed = urllib.parse.urlparse(data_url)
            if (parsed.scheme != "https" or parsed.hostname != "raw.githubusercontent.com"
                    or parsed.path != "/soxoj/maigret/main/maigret/resources/data.json"):
                raise ValueError("Maigret metadata contained an unexpected database URL")
            expected = str(meta.get("data_sha256") or "").lower()
            if not re.fullmatch(r"[a-f0-9]{64}", expected):
                raise ValueError("Maigret metadata did not provide a valid SHA-256")
            data_raw = fetch_bytes(data_url, MAX_DB_BYTES, timeout=60)
            if hashlib.sha256(data_raw).hexdigest() != expected:
                raise ValueError("Latest Maigret database checksum did not match metadata")
            tmp = cached_db.with_suffix(".json.tmp")
            tmp.write_bytes(data_raw)
            tmp.replace(cached_db)
            cached_meta.write_text(json.dumps(meta, indent=2), encoding="utf-8")
            data_path = cached_db
            DB_TOTAL = int(meta.get("sites_count") or 0)
            DB_UPDATED = str(meta.get("updated_at") or "latest")
        except Exception as exc:
            LOG.warning("Could not refresh the latest Maigret database: %s", exc)
            if cached_db.exists():
                data_path = cached_db
                try:
                    meta = json.loads(cached_meta.read_text(encoding="utf-8"))
                    DB_TOTAL = int(meta.get("sites_count") or 0)
                    DB_UPDATED = str(meta.get("updated_at") or "cached")
                except Exception:
                    pass
        if data_path is None:
            data_path = bundled_database_path()
            if not data_path.exists():
                raise FileNotFoundError("Maigret bundled database was not found")
            DB_UPDATED = "bundled Maigret package database"
        db = MaigretDatabase().load_from_path(str(data_path))
        # Scan all active username sites. Disabled entries are deliberately omitted.
        SITES = db.ranked_sites_dict(top=1_000_000, disabled=False, id_type="username")
        DB = db
        if not DB_TOTAL:
            DB_TOTAL = len(db.sites_dict)
        if not SITES:
            raise RuntimeError("Maigret loaded, but no active username sites were available")
        DB_ERROR = ""
        LOG.warning("Loaded Maigret %s: %s active checks from %s entries", MAIGRET_VERSION, len(SITES), DB_TOTAL)
    except Exception as exc:
        DB_ERROR = f"Could not initialize Maigret: {exc}"
        LOG.exception(DB_ERROR)


class ProgressNotify:
    """Minimal notifier: keeps aggregate scan progress only."""
    def __init__(self, job_id: str):
        self.job_id = job_id
    def start(self, *args: Any, **kwargs: Any) -> None:
        return None
    def update(self, *args: Any, **kwargs: Any) -> None:
        result = args[0] if args else kwargs.get("result")
        status = getattr(result, "status", result)
        try:
            is_found = bool(status.is_found())
        except Exception:
            is_found = False
        with LOCK:
            job = JOBS.get(self.job_id)
            if job and job.get("state") == "running":
                job["checked"] = min(int(job.get("total") or 0), int(job.get("checked") or 0) + 1)
                if is_found:
                    job["found_so_far"] = int(job.get("found_so_far") or 0) + 1
    def finish(self, *args: Any, **kwargs: Any) -> None:
        return None


def classify_status(status: Any) -> str:
    if status is None:
        return "UNKNOWN"
    try:
        if status.is_found():
            return "FOUND"
    except Exception:
        pass
    normalized = str(getattr(status, "name", None) or status).upper()
    if any(word in normalized for word in ("UNKNOWN", "ERROR", "BLOCK", "CAPTCHA", "RATE", "TIMEOUT", "SERVER")):
        return "UNKNOWN"
    return "NOT_FOUND"


def run_scan(job_id: str, username: str) -> None:
    global ACTIVE_JOB
    try:
        if MAIGRET_SEARCH is None or not SITES:
            raise RuntimeError(DB_ERROR or "Maigret is not ready. Restart the launcher with internet access.")
        result_map = asyncio.run(MAIGRET_SEARCH(
            username=username, site_dict=SITES, logger=LOG,
            timeout=SCAN_TIMEOUT_SECONDS, is_parsing_enabled=False,
            id_type="username", debug=False, forced=False,
            max_connections=SCAN_MAX_CONNECTIONS, no_progressbar=True,
            retries=0, query_notify=ProgressNotify(job_id),
        ))
        found: list[dict[str, Any]] = []
        not_found = unknown = checked = 0
        for site_name, record in result_map.items():
            checked += 1
            status = classify_status(record.get("status"))
            if status == "FOUND":
                profile_url = str(record.get("url_user") or "")
                parsed = urllib.parse.urlparse(profile_url)
                if parsed.scheme not in ("http", "https") or not parsed.hostname:
                    continue
                found.append({
                    "site": str(site_name)[:120], "url": profile_url[:1200],
                    "http_status": record.get("http_status") if isinstance(record.get("http_status"), (int, str)) else None,
                    "evidence": "Maigret site-specific public presence rule matched",
                })
            elif status == "UNKNOWN":
                unknown += 1
            else:
                not_found += 1
        found.sort(key=lambda item: item["site"].casefold())
        summary = {
            "username": username, "database_entries": DB_TOTAL, "database_updated": DB_UPDATED,
            "checked": checked, "total": len(SITES), "found": found,
            "not_found": not_found, "unknown": unknown,
            "privacy_mode": "profile parsing disabled; account presence and public URL only",
            "maigret_version": MAIGRET_VERSION, "scan_connections": SCAN_MAX_CONNECTIONS,
        }
        with LOCK:
            job = JOBS.get(job_id)
            if job:
                job.update({"state": "completed", "checked": checked, "found_so_far": len(found), "result": summary, "finished_at": time.time()})
    except Exception as exc:
        LOG.exception("Username presence scan failed")
        with LOCK:
            job = JOBS.get(job_id)
            if job:
                job.update({"state": "error", "error": str(exc)[:700], "finished_at": time.time()})
    finally:
        with LOCK:
            if ACTIVE_JOB == job_id:
                ACTIVE_JOB = None


def json_bytes(data: dict[str, Any]) -> bytes:
    return json.dumps(data, ensure_ascii=False).encode("utf-8")


class Handler(SimpleHTTPRequestHandler):
    server_version = "VoidLocalAPI/1.1"
    def __init__(self, *args: Any, **kwargs: Any):
        super().__init__(*args, directory=str(SITE_ROOT), **kwargs)
    def log_message(self, fmt: str, *args: Any) -> None:
        if not self.path.startswith("/api/"):
            super().log_message(fmt, *args)
    def list_directory(self, path: str):
        self.send_error(403, "Directory listing is disabled")
        return None
    def send_json(self, status_code: int, payload: dict[str, Any]) -> None:
        body = json_bytes(payload)
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/health":
            self.send_json(200, {
                "ready": bool(MAIGRET_SEARCH and SITES),
                "service": "K1ng Sp1k3y's Void Public Username Presence API",
                "api_version": "1.1",
                "error": DB_ERROR,
                "maigret_version": MAIGRET_VERSION,
                "database_entries": DB_TOTAL,
                "database_updated": DB_UPDATED,
                "active_sites": len(SITES),
                "profile_parsing": False,
                "endpoints": [
                    "GET /api/health",
                    "GET /api/docs",
                    "POST /api/public-scan/start",
                    "GET /api/public-scan/status?id=<job_id>",
                ],
            })
            return
        if parsed.path == "/api/docs":
            self.send_json(200, {
                "openapi": "3.0.3",
                "info": {"title": "Void Public Username Scan API", "version": "1.1", "description": "Local-only authorized public username-presence checks. Profile parsing is disabled."},
                "servers": [{"url": ""}],
                "paths": {
                    "/api/health": {"get": {"summary": "Check scanner readiness", "responses": {"200": {"description": "Readiness and database status"}}}},
                    "/api/public-scan/start": {"post": {"summary": "Start an authorized username-presence scan", "description": "Requires JSON body {username, authorized:true}. Returns HTTP 202 and job_id.", "responses": {"202": {"description": "Scan started"}, "400": {"description": "Invalid username/body"}, "403": {"description": "Authorization or same-origin check failed"}, "409": {"description": "Another scan is running"}, "503": {"description": "Maigret database unavailable"}}}},
                    "/api/public-scan/status": {"get": {"summary": "Get scan job status", "parameters": [{"name": "id", "in": "query", "required": True, "schema": {"type": "string"}}], "responses": {"200": {"description": "Current progress or completed result"}, "404": {"description": "Job not found or expired"}}}},
                },
                "privacy": {"profile_parsing": False, "date_of_birth_collection": False, "account_age_inference": False, "recursive_identity_pivots": False},
                "legacy_aliases": ["POST /api/scan/start", "GET /api/scan/status?id=<job_id>"],
            })
            return
        if parsed.path in ("/api/public-scan/status", "/api/scan/status"):
            params = urllib.parse.parse_qs(parsed.query)
            job_id = (params.get("id") or [""])[0]
            with LOCK:
                job = JOBS.get(job_id)
                if not job:
                    self.send_json(404, {"error": "Scan job not found or expired"})
                    return
                safe = dict(job)
            self.send_json(200, safe)
            return
        if parsed.path.startswith("/api/"):
            self.send_json(404, {"error": "Unknown local API endpoint. Open /api/docs for the API reference."})
            return
        super().do_GET()
    def do_POST(self) -> None:
        global ACTIVE_JOB
        if urllib.parse.urlparse(self.path).path not in ("/api/public-scan/start", "/api/scan/start"):
            self.send_json(404, {"error": "Unknown local API endpoint. Open /api/docs for the API reference."})
            return
        # Do not trust an arbitrary Host header as the origin allowlist.
        try:
            host = urllib.parse.urlsplit("//" + self.headers.get("Host", "")).hostname
            host_port = urllib.parse.urlsplit("//" + self.headers.get("Host", "")).port
            origin = urllib.parse.urlsplit(self.headers.get("Origin", ""))
            bound_port = int(self.server.server_address[1])
            valid_host = host in {"localhost", "127.0.0.1"} and host_port == bound_port
            valid_origin = origin.scheme == "http" and origin.hostname in {"localhost", "127.0.0.1"} and origin.port == bound_port and not origin.username and not origin.password
        except (ValueError, TypeError):
            valid_host = valid_origin = False
        if not (valid_host and valid_origin):
            self.send_json(403, {"error": "Cross-origin request blocked. Use the local page opened by the launcher."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 12_000:
                raise ValueError("Invalid request body size")
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            self.send_json(400, {"error": "Request must contain valid JSON"})
            return
        if not isinstance(payload, dict):
            self.send_json(400, {"error": "Request JSON must be an object."})
            return
        if payload.get("authorized") is not True:
            self.send_json(403, {"error": "Authorization confirmation is required for this scan."})
            return
        username = str(payload.get("username") or "").strip().lstrip("@")
        if not re.fullmatch(r"[A-Za-z0-9._-]{2,64}", username):
            self.send_json(400, {"error": "Enter one username: 2–64 letters, numbers, dots, underscores or hyphens."})
            return
        if not (MAIGRET_SEARCH and SITES):
            self.send_json(503, {"error": DB_ERROR or "Maigret is not ready. Restart the launcher while connected to the internet."})
            return
        now = time.time()
        with LOCK:
            for old_id in list(JOBS):
                job = JOBS[old_id]
                if job.get("state") != "running" and now - float(job.get("finished_at", now)) > JOB_RETENTION_SECONDS:
                    JOBS.pop(old_id, None)
            if ACTIVE_JOB is not None:
                self.send_json(409, {"error": "A full scan is already running. Wait for it to finish before starting another."})
                return
            job_id = uuid.uuid4().hex
            JOBS[job_id] = {"job_id": job_id, "state": "running", "username": username,
                "checked": 0, "total": len(SITES), "found_so_far": 0, "started_at": now}
            ACTIVE_JOB = job_id
            threading.Thread(target=run_scan, args=(job_id, username), daemon=True).start()
        self.send_json(202, {"job_id": job_id, "state": "running", "total": len(SITES)})


def main() -> None:
    if not (SITE_ROOT / PAGE).exists():
        raise SystemExit(f"Missing {SITE_ROOT / PAGE}. Keep backend.py beside index.html.")
    print("Loading the current public-site database…")
    load_maigret_database()
    if DB_ERROR:
        print(DB_ERROR)
    server = ThreadingHTTPServer(("localhost", 0), Handler)
    server.daemon_threads = True
    port = server.server_address[1]
    url = f"http://localhost:{port}/{PAGE}"
    print("K1ng Sp1k3y's Void is running locally.")
    print(f"Open: {url}")
    print("Static site: project root · API docs: /api/docs · Full scan: /api/public-scan/start · Bind: localhost only")
    print(f"Maigret active username checks: {len(SITES):,} · database entries: {DB_TOTAL:,}")
    if DB_ERROR:
        print("The page will load, but full username scanning is unavailable until Maigret loads successfully.")
    print("Only account-presence candidates and public profile URLs are returned. Press Ctrl+C to stop.")
    threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping local API and web server…")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
