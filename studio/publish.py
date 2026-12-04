"""A finished clip as a post: titles, descriptions and a hashtag package for one platform.

The rule this file is built around: a hashtag is only ever marked as a live trend when this server actually
fetched trend data and found that word in it. Everything else is marked as suggested by the AI. With no trend
source set up, nothing is marked live, and the screen says so. Guessing is useful; pretending a guess is a
measurement is not.

Packages are saved per person, so a half-written post survives closing the window.
"""
import json
import re
import threading
import time
from pathlib import Path

import httpx

from . import brain, config, ctx

_lock = threading.RLock()

# What each platform really enforces. `title` 0 means the platform has no separate title field.
PLATFORMS = {
    "youtube": {"label": "YouTube Shorts", "title": 100, "caption": 5000, "hashtags": 15, "tags_chars": 500,
                "privacy": ["public", "unlisted", "private"]},
    "tiktok": {"label": "TikTok", "title": 0, "caption": 2200, "hashtags": 8,
               "privacy": ["public", "unlisted", "private"]},
    "instagram": {"label": "Instagram Reels", "title": 0, "caption": 2200, "hashtags": 30,
                  "privacy": ["public"]},
}

# Where the platform's own upload page is, and the steps for someone who would rather post by hand.
FALLBACK = {
    "youtube": {"url": "https://studio.youtube.com/channel/UC/videos/upload",
                "steps": ["Choose Create, then Upload videos.",
                          "Pick the clip Alice downloaded for you.",
                          "Paste the title, then the description with its hashtags.",
                          "Set it as a Short: keep it vertical and under three minutes.",
                          "Choose visibility, then Publish."]},
    "tiktok": {"url": "https://www.tiktok.com/upload",
               "steps": ["Open TikTok in a browser and sign in.",
                         "Choose Upload, then pick the clip.",
                         "Paste the caption, hashtags included.",
                         "Pick who can see it, then Post."]},
    "instagram": {"url": "https://www.instagram.com/",
                  "steps": ["Instagram posts from the phone app, or from a Business account in a browser.",
                            "Choose Create, then Reel, then pick the clip.",
                            "Paste the caption and its hashtags.",
                            "Share."]},
}

TONES = ["funny", "educational", "dramatic", "professional"]

_LINKS = re.compile(r"https?://\S+|www\.\S+", re.I)
_CTRL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_TAG = re.compile(r"[^\w]", re.U)

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "titles": {"type": "ARRAY", "items": {"type": "STRING"}},
        "descriptions": {"type": "ARRAY", "items": {"type": "STRING"}},
        "hashtags": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "tag": {"type": "STRING"}, "group": {"type": "STRING"}}}},
    },
    "required": ["titles", "descriptions", "hashtags"],
}

GROUPS = ("trending", "niche", "broad")


# ---------------------------------------------------------------- what people have already written
def _file(uid: str | None = None) -> Path:
    return config.user_dir(uid or ctx.uid()) / "publish.json"


def _read(uid: str | None = None) -> dict:
    try:
        got = json.loads(_file(uid).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return got if isinstance(got, dict) else {}


def _write(data: dict, uid: str | None = None):
    f = _file(uid)
    f.parent.mkdir(parents=True, exist_ok=True)
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=1), encoding="utf-8")
    tmp.replace(f)


def _key(job_id: str, clip_id: str, platform: str) -> str:
    return f"{job_id}|{clip_id}|{platform}"


def get(job_id: str, clip_id: str, platform: str):
    return _read().get(_key(job_id, clip_id, platform))


def all_for(job_id: str, clip_id: str) -> dict:
    """Every platform package already written for one clip, keyed by platform."""
    out = {}
    for k, v in _read().items():
        j, c, p = k.split("|")
        if j == job_id and c == clip_id:
            out[p] = v
    return out


def save(pkg: dict) -> dict:
    with _lock:
        data = _read()
        data[_key(pkg["job"], pkg["clip"], pkg["platform"])] = pkg
        _write(data)
    ctx.bump()
    return pkg


def forget(uid: str):
    """A deleted account leaves nothing behind."""
    try:
        _file(uid).unlink()
    except OSError:
        pass


# ---------------------------------------------------------------- real trend data, when it is available
_trends_mem: dict = {}
TRENDS_FOR = 3600          # an hour: charts do not move faster than that


def _youtube_trending(region: str):
    """Hashtags and words from the most-popular chart. None when no API key is set."""
    if not config.YOUTUBE_API_KEY:
        return None
    r = httpx.get("https://www.googleapis.com/youtube/v3/videos",
                  params={"part": "snippet", "chart": "mostPopular", "regionCode": region,
                          "maxResults": 50, "key": config.YOUTUBE_API_KEY}, timeout=15)
    r.raise_for_status()
    tags, words = set(), set()
    for item in r.json().get("items", []):
        snip = item.get("snippet") or {}
        for t in snip.get("tags") or []:
            tags.add(str(t).lower())
        for text in (snip.get("title", ""), snip.get("description", "")):
            tags.update(m.lower() for m in re.findall(r"#(\w{2,30})", text))
            words.update(w.lower() for w in re.findall(r"[A-Za-z]{4,20}", text))
    return tags, words


def _third_party_trends():
    """A service that answers with {"hashtags": [...]}. None when none is configured."""
    if not config.TRENDS_URL:
        return None
    r = httpx.get(config.TRENDS_URL, timeout=15)
    r.raise_for_status()
    data = r.json()
    raw = data.get("hashtags") if isinstance(data, dict) else data
    tags = {str(t).strip().lstrip("#").lower() for t in (raw or []) if str(t).strip()}
    return tags, set()


def trends() -> dict:
    """Real trend data, or an honest note saying there is none. Cached for an hour."""
    region = config.TRENDS_REGION
    hit = _trends_mem.get(region)
    if hit and time.time() - hit["at"] < TRENDS_FOR:
        return hit
    got, source, note = None, "", ""
    for name, fn in (("YouTube most-popular chart", lambda: _youtube_trending(region)),
                     ("your trend service", _third_party_trends)):
        try:
            got = fn()
        except Exception as e:  # noqa: BLE001 - a trend service being down must not stop a post
            note = f"{name} could not be read ({str(e)[:120]}). Hashtags are all AI-suggested."
            got = None
        if got:
            source = name
            break
    if got:
        out = {"live": True, "source": source, "at": time.time(), "tags": got[0], "words": got[1], "note": ""}
    else:
        out = {"live": False, "source": "", "at": None, "tags": set(), "words": set(),
               "note": note or "No trend source is set up on this server, so every hashtag here is AI-suggested."}
    _trends_mem[region] = out
    return out


def trends_public() -> dict:
    """The same, without the word sets, for the screen."""
    t = trends()
    return {"live": t["live"], "source": t["source"], "at": t["at"], "note": t["note"],
            "checked": len(t["tags"]) + len(t["words"])}


# ---------------------------------------------------------------- writing the package
def _said(job: dict, clip: dict, limit: int = 800) -> str:
    """What is actually said in the clip, so the writing is grounded in the video and not just its title."""
    try:
        words = json.loads((Path(job["dir"]) / "words.json").read_text(encoding="utf-8"))
    except (OSError, ValueError, KeyError):
        return ""
    said = " ".join(str(w.get("w", "")) for w in words
                    if clip.get("start", 0) - 0.5 <= float(w.get("s", 0)) <= clip.get("end", 0) + 0.5)
    return brain._safe(said, limit)


def _clean(v, limit: int) -> str:
    """Text the AI wrote, on its way to a post: no links, no control characters, a firm length."""
    s = _LINKS.sub("", _CTRL.sub(" ", str(v or "")))
    return re.sub(r"\s{2,}", " ", s).strip()[:limit]


def _tag(v) -> str:
    return _TAG.sub("", str(v or "").strip().lstrip("#"))[:30]


def build(job: dict, clip: dict, platform: str, tone: str = "funny", language: str = "English") -> dict:
    """Ask the AI for one platform's package and mark every hashtag as live or suggested."""
    if platform not in PLATFORMS:
        raise ValueError("Unknown platform.")
    tone = tone if tone in TONES else "funny"
    language = _clean(language, 40) or "English"
    lim = PLATFORMS[platform]
    tr = trends()

    trending_hint = ""
    if tr["live"]:
        sample = sorted(tr["tags"])[:40]
        if sample:
            trending_hint = ("\nThese hashtags are on the most-popular chart right now: "
                             + ", ".join(sample) + "\nUse them only where they truly fit the clip.")

    prompt = (
        f"You write social posts for short vertical videos on {lim['label']}.\n"
        f"Tone: {tone}. Language: {language}. Write everything in {language}.\n\n"
        f"The video: {brain._safe(job.get('title', ''), 160)}\n"
        f"The clip's hook: {brain._safe(clip.get('hook', ''), 160)}\n"
        f"What is said in the clip: {_said(job, clip)}\n"
        f"The clip already has these tags: {', '.join(clip.get('hashtags') or []) or 'none'}\n"
        f"{trending_hint}\n"
        "Write:\n"
        "- titles: 3 options, each under 60 characters, no emoji at the start, no clickbait that the clip "
        "does not deliver.\n"
        "- descriptions: 3 options. Each starts with the hook in the first sentence, then one line of context, "
        "then a call to action (follow, comment, save, or watch the full video). No links.\n"
        "- hashtags: between 15 and 25, each a single word or short phrase with no spaces, no # sign, and no "
        "duplicates. Group each one: 'trending' for a tag that is genuinely hot now, 'niche' for a tag only "
        "people who care about this topic search, 'broad' for a large general tag.\n"
        "Never invent a trend: if you are not sure a tag is hot, call it niche or broad."
    )

    out, model, _tokens = brain.ask_ai(prompt, SCHEMA, purpose="Post package")
    if not isinstance(out, dict):
        raise RuntimeError("The AI's answer was not the shape we asked for.")

    titles = []
    for t in out.get("titles") or []:
        t = _clean(t, lim["title"] or 100)
        if t and t not in titles:
            titles.append(t)
        if len(titles) == 3:
            break
    descs = []
    for d in out.get("descriptions") or []:
        d = _clean(d, min(lim["caption"], 1200))
        if d and d not in descs:
            descs.append(d)
        if len(descs) == 3:
            break

    seen, tags = set(), []
    for h in out.get("hashtags") or []:
        if not isinstance(h, dict):
            continue
        tag = _tag(h.get("tag"))
        if not tag or tag.lower() in seen:
            continue
        seen.add(tag.lower())
        group = str(h.get("group") or "").lower()
        group = group if group in GROUPS else "niche"
        # Only a word this server really saw in trend data is called live.
        live = tr["live"] and (tag.lower() in tr["tags"] or tag.lower() in tr["words"])
        tags.append({"tag": tag, "group": group, "source": "live" if live else "ai"})
        if len(tags) == 25:
            break

    pkg = {"job": job["id"], "clip": clip["id"], "platform": platform, "tone": tone, "language": language,
           "titles": titles, "descriptions": descs, "hashtags": tags, "at": time.time(), "model": model,
           "trends": {"live": tr["live"], "source": tr["source"], "at": tr["at"], "note": tr["note"]}}
    return save(pkg)


# ---------------------------------------------------------------- checking before posting
def validate(platform: str, title: str, caption: str, tags: list) -> dict:
    """What the platform will refuse, said before the upload starts rather than after it fails."""
    lim = PLATFORMS.get(platform)
    if not lim:
        return {"ok": False, "problems": ["That platform is not supported."], "limits": {}}
    problems = []
    title, caption = str(title or ""), str(caption or "")
    if lim["title"] and len(title) > lim["title"]:
        problems.append(f"The title is {len(title)} characters; {lim['label']} allows {lim['title']}.")
    if lim["title"] and not title.strip():
        problems.append("The title is empty.")
    if len(caption) > lim["caption"]:
        problems.append(f"The caption is {len(caption)} characters; {lim['label']} allows {lim['caption']}.")
    if len(tags) > lim["hashtags"]:
        problems.append(f"{len(tags)} hashtags; {lim['label']} does best with {lim['hashtags']} or fewer.")
    if platform == "youtube" and sum(len(t) + 1 for t in tags) > lim.get("tags_chars", 500):
        problems.append("The tags are longer than YouTube's 500-character tag box.")
    return {"ok": not problems, "problems": problems,
            "limits": {k: lim[k] for k in ("label", "title", "caption", "hashtags", "privacy")}}


def fallback(platform: str) -> dict:
    got = FALLBACK.get(platform)
    if not got:
        raise ValueError("That platform is not supported.")
    return {"platform": platform, "label": PLATFORMS[platform]["label"], **got}


def clean_chosen(raw) -> dict:
    """The part of a post the person wrote by hand, cleaned the same way every time."""
    raw = raw if isinstance(raw, dict) else {}
    out = {"title": _clean(raw.get("title"), 200), "caption": _clean(raw.get("caption"), 5000)}
    privacy = str(raw.get("privacy") or "")
    out["privacy"] = privacy if privacy in ("public", "unlisted", "private") else ""
    try:
        out["at"] = max(0.0, float(raw.get("at") or 0))
    except (TypeError, ValueError):
        out["at"] = 0.0
    tags = raw.get("hashtags")
    if isinstance(tags, list):
        seen = []
        for h in tags[:30]:
            t = _tag(h)
            if t and t.lower() not in {x.lower() for x in seen}:
                seen.append(t)
        out["hashtags"] = seen
    return out


def overview() -> dict:
    """Everything the pre-publish screen needs in one answer."""
    return {"platforms": [{"id": k, "label": v["label"], "title": v["title"], "caption": v["caption"],
                           "hashtags": v["hashtags"], "privacy": v["privacy"]} for k, v in PLATFORMS.items()],
            "tones": TONES, "trends": trends_public()}
