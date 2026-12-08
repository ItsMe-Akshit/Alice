"""Who Alice is running for.

There is no sign-in. Everything in Alice belongs to one built-in owner, and the pages open straight into the
dashboard. Accounts made by an older copy are kept: a browser that still holds its session cookie keeps owning
its data, and otherwise the oldest account is used, so nothing made before is lost."""
import collections
import hashlib
import threading
import time

import sqlalchemy as sa

from . import config, db

COOKIE = "peakcut_session"
_attempts = collections.defaultdict(collections.deque)
_lock = threading.Lock()


class AuthError(ValueError):
    """Something that is not allowed right now. The message is written for the person reading the page."""


# ---------------------------------------------------------------- rate limiting (per address and per action)
def throttle(key: str, limit: int, window: int):
    """Raise if `key` has been used more than `limit` times in the last `window` seconds."""
    now, key = time.time(), key[:200]
    with _lock:
        if len(_attempts) > 20000:     # never let the store of attempts grow without limit
            for k in [k for k, v in _attempts.items() if not v or v[-1] < now - 3600]:
                del _attempts[k]
        q = _attempts[key]
        while q and q[0] < now - window:
            q.popleft()
        if len(q) >= limit:
            raise AuthError("Too many attempts. Wait a few minutes and try again.")
        q.append(now)


# ---------------------------------------------------------------- the owner
def public(u) -> dict:
    return {"id": u.id, "email": u.email, "name": u.name or u.email.split("@")[0], "is_admin": bool(u.is_admin),
            "role": "admin" if u.is_admin else "user", "created_at": u.created_at, "photo": _photo_stamp(u.id)}


def _photo_stamp(uid: str) -> int:
    p = photo(uid)
    if not p:
        return 0
    if len(_photos[uid]) < 3:
        _photos[uid] = (*_photos[uid], int(p[0].stat().st_mtime))
    return _photos[uid][2]


_photos: dict = {}


def get_user(uid: str):
    with db.engine.connect() as c:
        return c.execute(sa.select(db.users).where(db.users.c.id == uid)).first()


def user_ids() -> list:
    with db.engine.connect() as c:
        return [r[0] for r in c.execute(sa.select(db.users.c.id).where(db.users.c.disabled == sa.false()))]


def _create(email: str, name: str, password_hash=None, google_sub=None):
    """A row in the users table. Only used when moving data from an older copy of Alice."""
    email = email.strip().lower()
    uid = "u_" + __import__("secrets").token_hex(8)
    with db.engine.begin() as c:
        c.execute(db.users.insert().values(id=uid, email=email, name=name.strip()[:120], password_hash=password_hash,
                                           google_sub=google_sub, created_at=time.time()))
    config.user_dir(uid).mkdir(parents=True, exist_ok=True)
    return get_user(uid), False


LOCAL_ID = "u_local"
_local = None


def local_user():
    """The one owner. If an older copy kept accounts here, the oldest one becomes the owner, so nothing is lost."""
    global _local
    if _local is None:
        with db.engine.begin() as c:
            u = c.execute(sa.select(db.users).order_by(db.users.c.created_at).limit(1)).first()
            if not u:
                c.execute(db.users.insert().values(id=LOCAL_ID, email="you@localhost", name="You", is_admin=True,
                                                   email_verified=time.time(), created_at=time.time()))
            elif not u.is_admin or u.disabled:
                c.execute(db.users.update().where(db.users.c.id == u.id).values(is_admin=True, disabled=False))
            uid = u.id if u else LOCAL_ID
        config.user_dir(uid).mkdir(parents=True, exist_ok=True)
        _local = get_user(uid)
    return _local


# ---------------------------------------------------------------- browsers that still hold an old session
def _h(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


_sess: dict = {}        # session -> (looked up at, user): saves a database round trip on almost every request
SESS_FOR = 20           # seconds


def user_for(token: str):
    """The owner a session cookie belongs to. Used so a browser from an older copy keeps its own data."""
    if not token or len(token) > 200:
        return None
    h, now = _h(token), time.time()
    got = _sess.get(h)
    if got and now - got[0] < SESS_FOR:
        return got[1]
    with db.engine.connect() as c:
        row = c.execute(sa.select(db.users).join(db.sessions, db.sessions.c.user_id == db.users.c.id).where(
            db.sessions.c.token_hash == h, db.sessions.c.expires_at > now,
            db.users.c.disabled == sa.false())).first()
    if row:
        if len(_sess) > 50000:
            for k in [k for k, v in list(_sess.items()) if now - v[0] > SESS_FOR]:
                _sess.pop(k, None)
        _sess[h] = (now, row)
    else:
        _sess.pop(h, None)
    return row


def forget(uid: str):
    """This owner's data changed: stop trusting what is remembered about their browser."""
    for k in [k for k, v in list(_sess.items()) if v[1].id == uid]:
        _sess.pop(k, None)


def seen_recently(uid: str) -> bool:
    return time.time() - _seen.get(uid, 0) < 300


_seen: dict = {}


def touch(uid: str):
    """Remember when the owner was last active, at most once every five minutes."""
    now = time.time()
    if now - _seen.get(uid, 0) < 300:
        return
    _seen[uid] = now
    try:
        with db.engine.begin() as c:
            c.execute(db.users.update().where(db.users.c.id == uid).values(last_seen=now))
    except Exception:  # noqa: BLE001 - never fail a request over this
        pass


PHOTO_TYPES = {b"\xff\xd8\xff": "image/jpeg", b"\x89PNG": "image/png", b"RIFF": "image/webp"}


def photo(uid: str):
    """(path, media type) of the saved profile photo, or None. Looked at on disk at most every two minutes."""
    got = _photos.get(uid)
    if got and time.time() - got[0] < 120:
        return got[1]
    f = config.user_dir(uid) / "photo.img"
    out = None
    if f.is_file():
        with f.open("rb") as fh:
            head = fh.read(4)
        kind = next((t for m, t in PHOTO_TYPES.items() if head.startswith(m)), None)
        out = (f, kind) if kind else None
    _photos[uid] = (time.time(), out)
    return out
