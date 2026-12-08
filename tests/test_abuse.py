"""Abuse and limit tests against a throwaway PeakCut server.

Alice has no sign-in, so these tests are about the things that still protect it: oversized bodies, cross-site requests,
bad video options, cache rules and throttles. Usage: test_abuse.py <base url> <project root>"""
import sys

import httpx

BASE = sys.argv[1]
ORIGIN = {"Origin": BASE}
fails = []


def check(name, got, want):
    ok = got == want if not callable(want) else want(got)
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"   got {got!r}"))
    if not ok:
        fails.append(name)


c = httpx.Client(base_url=BASE, timeout=60)

# ---- big bodies are refused before anything reads them
big = b"x" * (300 * 1024)
check("a 300 KB body is refused", c.post("/api/creators", content=big, headers={**ORIGIN, "Content-Type": "application/json"}).status_code, 413)
check("...at an unknown address too", c.post("/api/nothing-here", content=big).status_code, 413)


def chunks():
    for _ in range(40):
        yield b"y" * 16384


check("a chunked 640 KB body with no length is refused", c.post("/api/creators", content=chunks(), headers={**ORIGIN, "Content-Type": "application/json"}).status_code, lambda s: s in (413, 400))
check("a normal request still works", c.post("/api/creators", json={"name": "Fine"}, headers=ORIGIN).status_code, 200)

# ---- the page's cheap check
s1 = c.get("/api/sync").json()
check("first sync sends everything", sorted(s1), ["accounts", "ai", "creators", "jobs", "unread", "v"])
s2 = c.get("/api/sync", params={"v": s1["v"]}).json()
check("second sync says nothing changed", s2, {"v": s1["v"]})
c.post("/api/creators", json={"name": "Sync Test"}, headers=ORIGIN)
s3 = c.get("/api/sync", params={"v": s1["v"]}).json()
check("sync notices a new creator", "Sync Test" in [x["name"] for x in s3.get("creators", [])], True)

# ---- bad options are refused before any work starts
for bad in ({"range_start": -5}, {"range_start": 50, "range_end": 10}, {"quality": "abc"}, {"range_end": "NaN"}):
    check(f"options {bad} refused", c.post("/api/jobs", json={"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "options": bad}, headers=ORIGIN).status_code, 400)
check("non-video site refused", c.post("/api/jobs", json={"url": "http://169.254.169.254/latest/meta-data"}, headers=ORIGIN).status_code, 400)
check("look-alike host refused", c.post("/api/jobs", json={"url": "https://youtube.com.evil.example/watch?v=1"}, headers=ORIGIN).status_code, 400)
check("user@host trick refused", c.post("/api/jobs", json={"url": "https://youtube.com@127.0.0.1/x"}, headers=ORIGIN).status_code, 400)
check("no jobs were created by any of that", c.get("/api/jobs").json(), [])
check("upload of a non-video refused", c.post("/api/upload", files={"file": ("a.exe", b"MZ" + b"0" * 1000, "application/octet-stream")}, headers=ORIGIN).status_code, 400)

# ---- caching: a browser that already has the current copy gets "not modified", never a stale or shared private page
fresh = httpx.Client(base_url=BASE, timeout=60)
for path in ("/app", "/brand/alice-logo-dark.png", "/assets/ascii.js"):
    r1 = fresh.get(path)
    tag = r1.headers.get("etag", "")
    r2 = fresh.get(path, headers={"If-None-Match": tag})
    check(f"{path} is not re-sent when unchanged", (r1.status_code, bool(tag), r2.status_code, len(r2.content)), (200, True, 304, 0))
    check(f"{path} is sent again when the copy is old", fresh.get(path, headers={"If-None-Match": '"something-else"'}).status_code, 200)
check("the app page is never kept by a shared cache", "private" in c.get("/app").headers.get("cache-control", ""), True)
check("API answers are never cached", c.get("/api/status").headers.get("cache-control"), "no-store")
check("a redirect is never cached", fresh.get("/login", follow_redirects=False).headers.get("cache-control"), "private, no-store")
check("the front page goes to the app, uncached", fresh.get("/", follow_redirects=False).headers.get("location"), "/app")
check("a missing file is never cached", fresh.get("/brand/nope.png").headers.get("cache-control"), "private, no-store")

# ---- the visitor address: a header anyone can send must not let them dodge rate limits
import subprocess  # noqa: E402
probe = """
import os
os.environ["PEAKCUT_CLIENT_IP_HEADER"] = "CF-Connecting-IP"; os.environ["PEAKCUT_TRUST_PROXY"] = "1"
from studio import server
from starlette.datastructures import Headers
class R:
    def __init__(s, peer, h): s.headers = Headers(h); s.client = type("C", (), {"host": peer})()
print(server._ip(R("203.0.113.9", {"cf-connecting-ip": "1.2.3.4"})),
      server._ip(R("10.0.0.2", {"x-forwarded-for": "172.67.1.1", "cf-connecting-ip": "1.2.3.4"})),
      server._ip(R("10.0.0.2", {"x-forwarded-for": "198.51.100.7", "cf-connecting-ip": "1.2.3.4"})))
"""
got = subprocess.run([sys.executable, "-c", probe], cwd=sys.argv[2], capture_output=True, text=True).stdout.split()
check("a forged visitor header is ignored, the CDN's is used", got, ["203.0.113.9", "1.2.3.4", "198.51.100.7"])

# ---- throttles
codes = [c.put("/api/creators/sync-test", json={"min_score": 50}, headers=ORIGIN).status_code for _ in range(65)]
check("creator edits are throttled", (codes[0] != 429, codes[-1]), (True, 429))

print("\n%d failed" % len(fails) if fails else "\nALL PASSED")
sys.exit(1 if fails else 0)
