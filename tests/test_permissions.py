"""Permissions and access tests against a throwaway PeakCut server.

Alice has no sign-in: this installation belongs to one owner. These tests check that the pages open straight into the
app, that old sign-in addresses land there too, that another website cannot make changes, and that the admin area and
unknown data stay closed to anything that is not this installation's owner.
Usage: test_permissions.py <base url> <project root> <python exe>"""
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


def client():
    return httpx.Client(base_url=BASE, timeout=30, follow_redirects=False)


a = client()

# ---- no sign-in anywhere
check("the app opens with no sign-in", a.get("/app").status_code, 200)
st = a.get("/api/status").json()
check("there is one owner, who may do everything", (st["user"]["is_admin"], st["user"]["name"]), (True, "You"))
check("the page is not told about accounts", "accounts" in st, False)
for path in ("/login", "/signup", "/reset"):
    r = a.get(path)
    check(f"old {path} lands in the app", (r.status_code, r.headers.get("location")), (303, "/app"))
check("there is no sign-up API", a.post("/api/auth/signup", json={"email": "x@example.com", "password": "test-pass-123"}, headers=ORIGIN).status_code, 404)
check("...or sign-in API", a.post("/api/auth/login", json={"email": "x@example.com", "password": "test-pass-123"}, headers=ORIGIN).status_code, 404)
check("...or account details API", a.get("/api/auth/me").status_code, 404)
check("...or delete-account API", a.post("/api/account/delete", json={"confirm": st["user"]["email"]}, headers=ORIGIN).status_code, 404)

# ---- another website cannot make changes
check("cross-site POST refused", a.post("/api/creators", json={"name": "x"}, headers={"Origin": "https://evil.example"}).status_code, 403)
check("cross-site settings save refused", a.put("/api/settings", json={}, headers={"Origin": "https://evil.example"}).status_code, 403)
check("our own page is believed even when the address in between was rewritten",
      a.put("/api/settings", json={}, headers={"Origin": "null", "Sec-Fetch-Site": "same-origin"}).status_code, 200)
check("a made-up name pointing at this machine is refused", a.get("/api/status", headers={"Host": "evil.example:8765"}).status_code, 403)

# ---- the owner can use the app
r = a.post("/api/creators", json={"name": "Alice Secret"}, headers=ORIGIN)
check("a creator can be made", r.status_code, 200)
cid = r.json()["id"]
check("it is listed", [c["name"] for c in a.get("/api/creators").json()], ["Alice Secret"])
check("an unknown creator is not found", a.put("/api/creators/nope", json={"name": "pwned"}, headers=ORIGIN).status_code, 404)
check("an unknown video is not found", a.get("/api/jobs/..%2F..%2Fx").status_code, 404)
check("a guessed media file is not found", a.get("/media/20260101-000000-abcdef1234/clip01.mp4").status_code, 404)
check("notifications open", a.get("/api/notifications").status_code, 200)
check("AI usage opens", a.get("/api/usage").status_code, 200)
check("settings cannot change the owner's role", (a.put("/api/settings", json={"is_admin": False, "role": "user"}, headers=ORIGIN).status_code,
                                                 a.get("/api/status").json()["user"]["is_admin"]), (200, True))

# ---- the owner is the admin: the dashboard opens, and it no longer manages accounts
check("the admin page opens", a.get("/admin").status_code, 200)
ov = a.get("/api/admin/overview")
check("the admin overview opens", ov.status_code, 200)
o = ov.json()
check("it reports the server and its work, not accounts", ("totals" in o, "users" in o, "users" in o["totals"]), (True, False, False))
check("it never includes password material", "password" in ov.text or "scrypt" in ov.text, False)
check("there are no account admin routes", a.get(f"/api/admin/users/{st['user']['id']}").status_code, 404)
check("...to disable", a.post(f"/api/admin/users/{st['user']['id']}/disabled", json={"disabled": True}, headers=ORIGIN).status_code, 404)
check("...or delete", a.post(f"/api/admin/users/{st['user']['id']}/delete", json={"confirm": "you@localhost"}, headers=ORIGIN).status_code, 404)

print("\n%d failed" % len(fails) if fails else "\nALL PASSED")
sys.exit(1 if fails else 0)
