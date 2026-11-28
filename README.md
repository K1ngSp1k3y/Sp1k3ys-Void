# K1ng Sp1k3y's Void — 6-file edition

This is the flat, GitHub-ready edition of Void. The existing application UI and tools are kept, but the project has been condensed to six files in one folder:

```text
index.html   App shell and import map
style.css    All design tokens and UI styles
main.js      Main Void application and Three.js scene
api.js       Shared API client + local scanner browser client
backend.py   Optional localhost-only Python scanner API
README.md    Setup and deployment instructions
```

## Host it on GitHub Pages

1. Create a repository and upload these six files to its **root** (not inside another folder).
2. Open **Settings → Pages**.
3. Under Build and deployment, choose **Deploy from a branch**.
4. Choose branch `main` and folder `/ (root)`, then Save.
5. Wait for GitHub Pages to publish the site.

The frontend is static, so Pages can host it directly without Node, npm, Vite, or a build workflow. Third-party modules (Three.js and Puter.js) load from their official/CDN script URLs, so an internet connection is required.

## Run locally on Linux/macOS

For the website and Puter.js, run a local HTTP server from this folder:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Keep the terminal open. This avoids opening the page as `file://`, which Puter authentication does not support.

## Full public username scan API (local backend required)

The full scan is a real HTTP API served by `backend.py`. A static GitHub Pages site cannot run Python, so the scan button will stay unavailable on Pages unless you separately host a secure backend. For the included six-file setup, run the backend locally:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install maigret
python backend.py
```

The backend automatically serves `index.html`, `style.css`, `main.js`, and `api.js`, opens the site in your browser, and exposes these endpoints on the same localhost origin:

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | API readiness, active site count and database metadata |
| `GET` | `/api/docs` | JSON API reference |
| `POST` | `/api/public-scan/start` | Start an authorized username-presence scan |
| `GET` | `/api/public-scan/status?id=<job_id>` | Read progress or final result |

Example request body for the start endpoint:

```json
{"username":"your_own_handle","authorized":true}
```

The API binds to `localhost` only, requires a same-origin POST and accepts one running scan at a time. The full Maigret site database is refreshed from the upstream project when available and cached locally. Initial setup needs internet access. Stop the backend with Ctrl+C. The full scanner uses Maigret's public site rules with profile parsing disabled; it returns account-presence candidates and public profile URLs, not an identity verdict.

On GitHub Pages, `/api/*` is not provided because Pages only serves static files. The UI includes **Check API** and **API docs** controls. Use `python3 backend.py` for the included local API; a remote deployment must have HTTPS, CORS restricted to your own site, authentication, and server-side rate limits.

## Notes

- The main AI integration uses Puter.js. Open the page from `http://localhost` or HTTPS and complete the Puter sign-in flow. The model dropdown is populated from Puter's live model catalogue (500+ models are available in the current documentation); the UI groups models by family and deliberately hides provider-routing controls. Fast, Balanced, Reasoning, Coding, Creative and Vision presets pick a suitable model automatically. Use the model dropdown for manual selection.
- Chat replies stream into the conversation. Saved recent turns are included as context, and attached binary files are uploaded to the signed-in user's private Puter Drive before the AI request. The **Share Screen** button requests browser permission, captures one still frame, and adds it as an image attachment; it does not record or continuously stream your screen. Each binary attachment is limited to 25 MB and the combined upload to 45 MB. Text files are included inline. Users are responsible for their own Puter usage/quotas; faster service tiers may cost more and model availability changes over time.
- IP intelligence uses multiple public sources where available: ipwho.is, ipapi.co, GeoJS, IPinfo public fallback, optional ip-api.com on HTTP only, plus DNS PTR. Provider conflicts are surfaced as approximate location data instead of being treated as exact. The free ip-api.com endpoint is HTTP-only and is automatically skipped on HTTPS. Public IP services can rate-limit or disagree.
- DNS lookups use Cloudflare DNS-over-HTTPS with Google DNS fallback. Public API results are cached briefly, duplicate GET requests are coalesced, transient rate limits/server errors are retried with bounded backoff, and mutating requests are never automatically replayed.
- Keep API keys and private tokens out of `main.js`, `api.js`, and other browser-delivered files. Anything in the frontend is visible to visitors.
- The public username scanner returns account-presence candidates and public profile URLs only. A matching username or display name is not proof of identity or ownership. Display-name queries (including names containing spaces) are explicitly flagged as unverified same-name search leads. Use scanning only for accounts you own or are authorized to review.
- `api.js` centralizes bounded concurrency, request timeouts, short-lived anonymous GET caching, and safe retries for transient GET errors. Responses marked `private`/`no-store`, wildcard `Vary`, or `Set-Cookie` are not cached. Mutating requests are not automatically replayed.
