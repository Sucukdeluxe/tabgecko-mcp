import os
import sys
import urllib.request
import json
from playwright.sync_api import sync_playwright

API_BASE = os.environ.get("TABGECKO_API_URL", "http://127.0.0.1:47300")
API_TOKEN = os.environ.get("TABGECKO_API_TOKEN") or os.environ.get("ADBR_API_TOKEN", "")
PROFILE_ID = os.environ.get("TABGECKO_PROFILE_ID", "")

if not API_TOKEN or not PROFILE_ID:
    sys.exit("Set TABGECKO_API_TOKEN and TABGECKO_PROFILE_ID before running this example.")


def api(method: str, path: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        f"{API_BASE}{path}",
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {API_TOKEN}",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


started = api("POST", f"/api/v1/profiles/{PROFILE_ID}/start", {})
payload = started.get("data", started)
cdp_url = payload.get("cdpUrl") or payload.get("wsEndpoint")
if not cdp_url:
    raise RuntimeError("No CDP endpoint returned by TabGecko start response.")

with sync_playwright() as p:
    browser = p.chromium.connect_over_cdp(cdp_url)
    try:
        context = browser.contexts[0] if browser.contexts else browser.new_context()
        page = context.pages[0] if context.pages else context.new_page()
        page.goto("https://tabgecko.com/tools/fingerprint-checker/", wait_until="networkidle")
        print("Page title:", page.title())
    finally:
        browser.close()
        api("POST", f"/api/v1/profiles/{PROFILE_ID}/stop", {})
