"""The numbers on /admin.

Alice runs for one built-in owner, so there are no accounts to manage here: this page shows how the server is doing,
what the AI has been used for, and the feedback people have sent.
"""
import shutil
import time
from collections import defaultdict

import sqlalchemy as sa

from . import config, db


def _day(t):
    return time.strftime("%Y-%m-%d", time.localtime(t))


def overview() -> dict:
    from . import ai, jobs, live, load, transcribe
    now = time.time()
    midnight = time.mktime(time.localtime(now)[:3] + (0, 0, 0, 0, 0, -1))
    g = db.usage.c
    tok = g.tokens_in + g.tokens_out
    with db.engine.connect() as c:
        calls_today = c.execute(sa.select(sa.func.count()).select_from(db.usage).where(g.t >= midnight)).scalar()

        days = [_day(now - 86400 * i) for i in range(29, -1, -1)]
        daily = {d: {"day": d, "tokens": 0, "calls": 0} for d in days}
        # one grouped query, not every call of the month pulled into Python: each day is a [start, next start) window
        starts = [time.mktime(time.strptime(d, "%Y-%m-%d")) for d in days]
        windows = [(sa.and_(g.t >= s, g.t < e) if e else g.t >= s, d) for s, e, d in zip(starts, starts[1:] + [None], days)]
        day_of = sa.case(*windows, else_="")
        for d, n_calls, n_tok in c.execute(sa.select(day_of, sa.func.count(), sa.func.sum(tok)).where(g.t >= starts[0])
                                           .group_by(sa.literal_column("1"))):
            if d in daily:
                daily[d]["tokens"] += int(n_tok or 0); daily[d]["calls"] += int(n_calls)          # noqa: E702
        by_purpose = [[r[0], r[1], int(r[2] or 0)] for r in c.execute(
            sa.select(g.purpose, sa.func.count(), sa.func.sum(tok)).group_by(g.purpose).order_by(sa.func.sum(tok).desc()).limit(12))]

        log = [{"t": r._mapping["t"], "admin": "", "action": r.action, "target": "", "detail": r.detail}
               for r in c.execute(sa.select(db.admin_log).order_by(db.admin_log.c.t.desc()).limit(40))]

    all_jobs = jobs.all_jobs()
    clips = defaultdict(int)
    for j in all_jobs:
        clips[j["user"]] += sum(1 for k in j["clips"] if k.get("status") == "done")
    return {
        "totals": {"ai_calls": sum(int(v["calls"]) for v in daily.values()),  # the last 30 days
                   "ai_calls_today": int(calls_today),
                   "tokens": sum(int(v["tokens"]) for v in daily.values()),
                   "videos": len(all_jobs), "clips": sum(clips.values()), "recording": len(live.active()),
                   "working": sum(1 for j in all_jobs if j["status"] in ("queued", "running"))},
        "daily": list(daily.values()), "by_purpose": by_purpose, "log": log,
        "server": {"speech_model": transcribe.model_ready(), "ai_key": ai.ready(), "ai_provider": ai.label(),
                   "ai_model": (ai.models() or [""])[0],
                   "free_gb": round(shutil.disk_usage(config.DATA_DIR).free / 1e9, 1),
                   "load": load.state(), "running": jobs.running_now(), "waiting": jobs.waiting_total(),
                   "database": config.DATABASE_URL.split(":", 1)[0].split("+")[0]}}
