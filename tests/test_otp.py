"""The six-digit code: signing up, signing in, and choosing a new password.

The test server sends no email and is reached on 127.0.0.1, so Alice shows the code in the answer instead of
pretending an email went out. That is exactly the path a local copy uses, and the same rules apply to it.
"""
import sys

import httpx

BASE = sys.argv[1]
ORIGIN = {"Origin": BASE}
fails = []


def check(name, got, want=True):
    ok = want(got) if callable(want) else got == want
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"   got {got!r}"))
    ok or fails.append(name)


def client():
    return httpx.Client(base_url=BASE, timeout=60)


def code_of(r):
    d = r.json()
    return str(d.get("code") or "")


anon = client()
c = client()

# ---- signing up: the account exists, but only the code makes it usable
r = anon.post("/api/auth/signup", json={"email": "otp1@example.com", "password": "test-pass-123", "name": "Otp"},
              headers=ORIGIN)
check("signing up asks for the code", (r.status_code, r.json().get("verify_required")), (202, True))
code = code_of(r)
check("a six-digit code comes back on a local copy", (len(code), code.isdigit()), (6, True))
check("the answer says email is not connected", r.json().get("mail_ready"), False)
check("no session before the code", c.get("/api/status").status_code, 401)
check("an unconfirmed address cannot sign in",
      anon.post("/api/auth/login", json={"email": "otp1@example.com", "password": "test-pass-123"},
                headers=ORIGIN).status_code, 403)

wrong = "000000" if code != "000000" else "111111"
r = c.post("/api/auth/verify-otp", json={"email": "otp1@example.com", "code": wrong}, headers=ORIGIN)
check("a wrong code is refused and counted", (r.status_code, "not right" in r.text), (400, True))
r = c.post("/api/auth/verify-otp", json={"email": "otp1@example.com", "code": code}, headers=ORIGIN)
check("the right code confirms the address and signs in", (r.status_code, r.json()["user"]["verified"]), (200, True))
check("the session works", c.get("/api/status").status_code, 200)
check("the same code cannot be used twice",
      client().post("/api/auth/verify-otp", json={"email": "otp1@example.com", "code": code},
                    headers=ORIGIN).status_code, 400)

# ---- a returning, confirmed person signs in with email and password
c.post("/api/auth/logout", headers=ORIGIN)
r = c.post("/api/auth/login", json={"email": "otp1@example.com", "password": "test-pass-123"}, headers=ORIGIN)
check("a confirmed account signs in with its password", (r.status_code, r.json()["user"]["verified"]), (200, True))
check("a wrong password is refused",
      client().post("/api/auth/login", json={"email": "otp1@example.com", "password": "nope-nope"},
                    headers=ORIGIN).status_code, 400)

# ---- asking again too soon is refused, and the timer says how long is left
r = anon.post("/api/auth/resend-otp", json={"email": "otp1@example.com", "purpose": "signup"}, headers=ORIGIN)
check("a second code within a minute is refused", r.status_code, 429)

# ---- forgotten password: the answer never says whether the account exists
r = anon.post("/api/auth/forgot", json={"email": "nobody@example.com"}, headers=ORIGIN)
check("an unknown address gets the same quiet answer", (r.status_code, r.json().get("code"), r.json().get("ok")),
      (200, "", True))
r = anon.post("/api/auth/forgot", json={"email": "otp1@example.com"}, headers=ORIGIN)
reset_code = code_of(r)
check("a known address gets a reset code", (r.status_code, len(reset_code), reset_code.isdigit()), (200, 6, True))
check("a second reset code within a minute is refused",
      anon.post("/api/auth/resend-otp", json={"email": "otp1@example.com", "purpose": "reset"},
                headers=ORIGIN).status_code, 429)

old = c   # signed in before the reset, and must be signed out by it
check("a signed-in person can still reach the reset page from Settings",
      (old.get("/reset").status_code, old.get("/login?mode=forgot").status_code), (303, 200))
check("but the sign-in page itself still sends them back to the app", old.get("/login").status_code, 303)
r = anon.post("/api/auth/verify-reset", json={"email": "otp1@example.com", "code": wrong}, headers=ORIGIN)
check("a wrong reset code is refused", r.status_code, 400)
r = anon.post("/api/auth/verify-reset", json={"email": "otp1@example.com", "code": reset_code}, headers=ORIGIN)
ticket = r.json().get("ticket") if r.status_code == 200 else ""
check("the right reset code gives a short ticket", (r.status_code, bool(ticket)), (200, True))
check("the reset code itself is used up",
      anon.post("/api/auth/verify-reset", json={"email": "otp1@example.com", "code": reset_code},
                headers=ORIGIN).status_code, 400)
check("a short new password is refused",
      anon.post("/api/auth/reset", json={"token": ticket, "password": "short"}, headers=ORIGIN).status_code, 400)
r = anon.post("/api/auth/reset", json={"token": ticket, "password": "new-test-pass-456"}, headers=ORIGIN)
check("the new password signs the person in", (r.status_code, r.json()["user"]["verified"]), (200, True))
check("every older session is signed out", old.get("/api/status").status_code, 401)
check("the old password no longer works",
      client().post("/api/auth/login", json={"email": "otp1@example.com", "password": "test-pass-123"},
                    headers=ORIGIN).status_code, 400)
check("the new password works",
      client().post("/api/auth/login", json={"email": "otp1@example.com", "password": "new-test-pass-456"},
                    headers=ORIGIN).status_code, 200)

# ---- five wrong guesses use the code up, even for the person who knows it
r = anon.post("/api/auth/signup", json={"email": "otp2@example.com", "password": "test-pass-123"}, headers=ORIGIN)
code2 = code_of(r)
for _ in range(5):
    anon.post("/api/auth/verify-otp", json={"email": "otp2@example.com", "code": wrong}, headers=ORIGIN)
r = anon.post("/api/auth/verify-otp", json={"email": "otp2@example.com", "code": code2}, headers=ORIGIN)
check("after five wrong guesses even the right code is refused", (r.status_code, "Too many" in r.text), (400, True))

print("ALL PASSED" if not fails else f"{len(fails)} failed")
sys.exit(1 if fails else 0)
