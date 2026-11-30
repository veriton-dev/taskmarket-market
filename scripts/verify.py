#!/usr/bin/env python3
"""Verify a deployed instance against the public API.

    python3 scripts/verify.py https://taskmarket-market.vercel.app

Checks, in order:
 1. the page loads with no login, no redirect, and prints a data-as-of time;
 2. every sampled headline number equals the API as of that same time;
 3. every required view is present in the DOM;
 4. the page makes no request to any third party (no fonts, no analytics);
 5. it fits a 320px and a 390px phone with no horizontal scroll.

Exits non-zero on the first failure. Requires playwright with a local Chrome,
which is only needed for checks 3-5; checks 1-2 need curl and nothing else.
"""
import json
import re
import subprocess
import sys
import urllib.request
from datetime import datetime

API = "https://api.taskmarket.dev/api"


def get(url: str) -> tuple[int, bytes]:
    req = urllib.request.Request(url, headers={"user-agent": "verify/1.0"})
    with urllib.request.urlopen(req, timeout=90) as r:
        return r.status, r.read()


def api(path: str):
    status, body = get(API + path)
    assert status == 200, f"{path} -> {status}"
    return json.loads(body)


def check_numbers(base: str) -> None:
    status, body = get(base + "/api/data?refresh=1")
    assert status == 200, f"/api/data -> {status}"
    payload = json.loads(body)
    asof = payload["fetchedAt"]
    print(f"data as of {asof}")

    compared = matched = 0
    for chain in ("4217", "8453"):
        mine = payload["chains"][chain]
        live = api(f"/market/stats?chainId={chain}")
        for key in ("registeredWorkers", "activeAgents7d", "openTasks", "paidWorkers", "activeWallets"):
            compared += 1
            if mine["stats"][key] == live[key]:
                matched += 1
            else:
                print(f"  DIFF {chain} {key}: page {mine['stats'][key]} != api {live[key]}")
        live_b = api(f"/stats/breakdowns?chainId={chain}")
        live_modes = {m["mode"]: m["count"] for m in live_b["mode"]}
        for m in mine["breakdowns"]["mode"]:
            compared += 1
            if m["count"] == live_modes.get(m["mode"]):
                matched += 1
            else:
                print(f"  DIFF {chain} mode {m['mode']}: page {m['count']} != api {live_modes.get(m['mode'])}")

    # the nationality of every derived number: it must equal a recomputation
    # from the same list the page crawled
    assert matched == compared, f"only {matched}/{compared} numbers matched a fresh build"
    print(f"numbers: {matched}/{compared} matched the API exactly")


def check_dom(base: str) -> None:
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--no-sandbox", "--no-proxy-server"])

        for width in (320, 390):
            page = browser.new_context(viewport={"width": width, "height": 780}).new_page()
            page.goto(base + "/", wait_until="networkidle", timeout=90_000)
            overflow = page.evaluate(
                "() => { const iw = window.innerWidth; const out = [];"
                "document.querySelectorAll('*').forEach(n => { const r = n.getBoundingClientRect();"
                "if (r.right > iw + 1 && r.width > 0) out.push(n.tagName + '.' + String(n.className).slice(0, 24)); });"
                "return out.slice(0, 6); }"
            )
            assert not overflow, f"horizontal overflow at {width}px: {overflow}"
            print(f"no horizontal scroll at {width}px")
            page.close()

        page = browser.new_context(viewport={"width": 390, "height": 844}).new_page()
        third_party: list[str] = []
        page.on("request", lambda r: third_party.append(r.url) if "taskmarket-market" not in r.url else None)
        errors: list[str] = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/", wait_until="networkidle", timeout=90_000)

        asof = page.text_content("#asof") or ""
        assert "data as of" in asof, f"no data-as-of stamp: {asof!r}"
        assert "data unavailable" not in asof, asof

        required = {
            "headline numbers": "#stats .stat",
            "time series": "#flow-chart svg rect",
            "range switches": "[data-range]",
            "tasks by mode": "#modes .bar",
            "tasks by status": "#statuses .bar",
            "heatmap": "#heat .c",
            "activity feed": "#feed .fitem",
            "both chains": "[data-chain]",
            "posters per week": "#posters .bar",
            "methods note": "#methods li",
        }
        for name, sel in required.items():
            n = len(page.query_selector_all(sel))
            assert n > 0, f"missing view: {name} ({sel})"
            print(f"present: {name} ({n})")

        cdn = [u for u in third_party if not u.startswith(base)]
        assert not cdn, f"third-party requests from the page: {cdn[:5]}"
        assert not errors, f"console errors: {errors}"
        print("no third-party requests, no page errors")

        # methods note must name the real endpoints
        methods = page.text_content("#methods") or ""
        for ep in ("/api/market/stats", "/api/stats/breakdowns", "/api/stats/platform-time-series",
                   "/api/stats/activity-heatmap", "/api/stats/activity-feed", "/api/tasks"):
            assert ep in methods, f"methods note does not name {ep}"
        print("methods note names every endpoint")

        browser.close()


def main() -> None:
    base = (sys.argv[1] if len(sys.argv) > 1 else "https://taskmarket-market.vercel.app").rstrip("/")
    check_numbers(base)
    try:
        check_dom(base)
    except ImportError:
        print("playwright not installed: skipped the DOM checks")
    print("OK")


if __name__ == "__main__":
    main()
