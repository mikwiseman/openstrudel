#!/usr/bin/env python3
"""Zero-token 5-minute breaking news gate for WAI News on Wolf.

Polls the local `/var/lib/wai-news` collector ledger (1,200+ sources updated every 60s)
using zero LLM tokens when quiet. Only when a genuinely high-signal breaking story lands
(Tier-0 official lab/tool release, multi-source consensus burst, or major wire scoop)
does it wake the existing `WAI News · Breaking` schedule via OpenStrudel's native
`/v1/conversations/:id/schedules/:scheduleId/trigger` endpoint — preserving fresh Grok
sessions, `_x.ai/billing` logging, concurrency locking, and the 70% weekly pool guard.
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

MOSCOW = ZoneInfo("Europe/Moscow")
STATE_DIR = Path(os.environ.get("WAI_NEWS_STATE", "/var/lib/wai-news"))
COLLECTOR_CLI = Path(os.environ.get("WAI_NEWS_CLI", "/opt/wai-news/wai-news.py"))
HOME_DB = Path(os.environ.get("OPENSTRUDEL_DB", "/var/lib/docker/volumes/openstrudel_data/_data/.data/openstrudel.sqlite"))
CONTAINER = os.environ.get("OPENSTRUDEL_CONTAINER", "openstrudel-home-1")
CONVERSATION_ID = os.environ.get("WAI_NEWS_CONVERSATION_ID", "83df5ddd-0b08-4465-905c-413d716fc718")
SCHEDULE_ID = os.environ.get("WAI_NEWS_BREAKING_SCHEDULE_ID", "c73cef53-dc76-4d57-9d92-210941ed15ce")
WAKE_STATE_PATH = STATE_DIR / "breaking-wake-state.json"

POOL_GUARD_PERCENT = float(os.environ.get("WAI_NEWS_POOL_GUARD", "70"))
COOLDOWN_MINUTES = int(os.environ.get("WAI_NEWS_COOLDOWN_MINUTES", "20"))
DAILY_MAX_WAKES = int(os.environ.get("WAI_NEWS_DAILY_MAX_WAKES", "14"))
LOOKBACK_MINUTES = int(os.environ.get("WAI_NEWS_LOOKBACK_MINUTES", "60"))
TELEGRAM_CHAT_ID = os.environ.get("WAI_NEWS_TELEGRAM_CHAT_ID", "-5461206247")
DEFAULT_TELEGRAM_DAILY_CAP = int(os.environ.get("WAI_NEWS_TELEGRAM_DAILY_CAP", "14"))
BULK_EMISSION_CAP = 6

# High-value Tier-0 first-party labs, research blogs, startup launchpads, and top AI Telegram channels.
FAST_OFFICIAL_SOURCES = {
    "openai-news", "openai-developers-changelog", "openai-codex-changelog",
    "anthropic-news", "anthropic-api-release-notes", "anthropic-engineering-blog",
    "anthropic-research-index", "anthropic-sitemap", "claude-code-changelog",
    "deepmind-blog", "google-ai-blog", "google-antigravity-blog",
    "xai-api-release-notes", "deepseek-api-changelog", "deepseek-status",
    "github-openai-codex", "github-anthropics-claude-code", "openai-agents-sdk-releases",
    "hf-org-openai-hub", "hf-org-deepseek-ai", "hf-org-minimaxai", "huggingface-blog",
    "uk-aisi-work", "elevenlabs-blog", "latent-space",
    "apple-newsroom", "apple-developer-news", "cursor-blog", "bfl-blog",
    "physical-intelligence-blog", "unitree-news", "waymo-blog", "microsoft-official-blog",
    # Fast startup launchpads & top breaking Telegram AI/tech channels
    "yc-launches", "producthunt-posts", "productradar-page", "hn-launch-hn", "hn-show-hn", "hnrss-300-points",
    "tg-aihappens-news", "tg-aihappens", "tg-ai-newz", "tg-denissexy", "tg-seeallochnaya",
    "tg-testingcatalog", "tg-tochkinadai", "tg-cryptoessay", "tg-data-secrets", "tg-addmeto",
}

# Curated feeds that legitimately post batches (do not drop them via BULK_EMISSION_CAP).
BATCH_CURATED_SOURCES = {
    "yc-launches", "producthunt-posts", "productradar-page", "hn-launch-hn", "hn-show-hn", "hnrss-300-points",
    "tg-aihappens-news", "tg-aihappens", "tg-ai-newz", "tg-denissexy", "tg-seeallochnaya",
    "tg-testingcatalog", "tg-tochkinadai", "tg-cryptoessay", "tg-data-secrets", "tg-addmeto",
}

REF_LINE_RE = re.compile(
    r"^(?P<key>[0-9a-f]{8})\s+(?P<date>\d{2}-\d{2})\s+(?P<time>\d{2}:\d{2})\s+"
    r"★(?P<refs>\d+)\s+(?P<sources>.+?)\s+·\s+(?P<fp>.+?)\s+·\s+(?P<title>.+?)\s+(?P<url>https?://\S+)$"
)

WIRE_BREAKING_RE = re.compile(
    r"\b(launch(?:es|ed)?|releas(?:es|ed)?|introduc(?:es|ed)?|announc(?:es|ed)?|unveil(?:s|ed)?|"
    r"rais(?:es|ed)\s+\$\d|series\s+[a-f]\b|ipo\b|acquir(?:es|ed|ing)|acquisition|valuation|"
    r"\$\d+(?:\.\d+)?\s*(?:b|bn|billion|m|mn|million|t|trillion)\b|"
    r"open[- ]?(?:source|weight)|outage|breach|vulnerabilit|ban(?:s|ned)?|lawsuit|indict|"
    r"pricing|price\s+cut|free\s+tier|rate\s+limit|gpt-|claude|gemini|grok|deepseek|llama|qwen|codex|cursor)\b",
    re.IGNORECASE,
)

QUEUE_LINE_RE = re.compile(
    r"^(?P<key>[0-9a-f]{8})\s+(?P<date>\d{2}-\d{2})\s+(?P<time>\d{2}:\d{2})\s+"
    r"(?P<pubs>\d+)(?P<star>\s+★)?\s+(?P<title>.+?)\s+(?P<url>https?://\S+)$"
)


def log(event: str, **fields: object) -> None:
    print(json.dumps({"ts": datetime.now(timezone.utc).isoformat(timespec="seconds"), "event": event, **fields}, ensure_ascii=False))


def norm_url(raw: str) -> str:
    try:
        p = urlsplit(raw.strip().rstrip(".,;:!?"))
        return f"{p.netloc.lower().removeprefix('www.')}{p.path.rstrip('/')}"
    except Exception:
        return raw.strip().lower()


def load_state() -> dict:
    if WAKE_STATE_PATH.exists():
        try:
            return json.loads(WAKE_STATE_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"woken": {}, "wakes_by_day": {}, "last_wake_ts": 0}


def save_state(state: dict) -> None:
    # Prune woken keys older than 72 hours.
    cutoff = time.time() - 72 * 3600
    state["woken"] = {k: ts for k, ts in state.get("woken", {}).items() if isinstance(ts, (int, float)) and ts >= cutoff}
    # Keep only last 7 days of counters.
    days = sorted(state.get("wakes_by_day", {}).keys())[-7:]
    state["wakes_by_day"] = {d: state["wakes_by_day"][d] for d in days}
    tmp = WAKE_STATE_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2), encoding="utf-8")
    os.replace(tmp, WAKE_STATE_PATH)


def read_home_guards(now: datetime) -> tuple[str | None, set[str]]:
    """Read-only check against OpenStrudel SQLite: Grok pool %, active runs, recent runs, and already published URLs."""
    if not HOME_DB.exists():
        return None, set()
    db = sqlite3.connect(f"file:{HOME_DB}?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    try:
        # 1. Check active run on News conversation
        active = db.execute(
            "SELECT id FROM schedule_runs WHERE conversation_id=? AND status='running' LIMIT 1",
            (CONVERSATION_ID,),
        ).fetchone()
        if active:
            return "already_running", set()

        # 2. Check cooldown against latest News schedule run
        last_run = db.execute(
            "SELECT created_at FROM schedule_runs WHERE conversation_id=? AND status IN ('running','ready','completed','quiet') ORDER BY created_at DESC LIMIT 1",
            (CONVERSATION_ID,),
        ).fetchone()
        if last_run and last_run["created_at"]:
            try:
                last_dt = datetime.fromisoformat(str(last_run["created_at"]).replace("Z", "+00:00"))
                if (now - last_dt).total_seconds() < COOLDOWN_MINUTES * 60:
                    return f"recent_run_{int((now - last_dt).total_seconds())}s", set()
            except Exception:
                pass

        # 3. Check latest Grok subscription pool % (reset-aware)
        rows = db.execute(
            "SELECT usage_json FROM schedule_runs WHERE usage_json IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT 40"
        ).fetchall()
        for row in rows:
            try:
                parsed = json.loads(row["usage_json"])
            except Exception:
                continue
            cfg = (parsed.get("billing") or {}).get("config") or {}
            pct = cfg.get("creditUsagePercent")
            if not isinstance(pct, (int, float)):
                continue
            end_raw = (cfg.get("currentPeriod") or {}).get("end")
            if end_raw is not None:
                try:
                    if isinstance(end_raw, (int, float)):
                        end_dt = datetime.fromtimestamp(end_raw / 1000 if end_raw >= 1e12 else end_raw, tz=timezone.utc)
                    else:
                        end_dt = datetime.fromisoformat(str(end_raw).replace("Z", "+00:00"))
                    if end_dt <= now:
                        break
                except Exception:
                    pass
            if pct >= POOL_GUARD_PERCENT:
                return f"grok_pool_{pct:.1f}pct", set()
            break

        # 3b. Stop waking the shared desk when today’s Telegram allowance is exhausted.
        cap_row = db.execute("SELECT value FROM settings WHERE key='news.telegramDailyCap'").fetchone()
        daily_cap = DEFAULT_TELEGRAM_DAILY_CAP
        if cap_row and str(cap_row["value"]).isdigit():
            daily_cap = int(cap_row["value"])
        today_msk = now.astimezone(MOSCOW).strftime("%Y-%m-%d")
        prefix = f"{TELEGRAM_CHAT_ID}:news:{CONVERSATION_ID}:"
        since_48h = (now - timedelta(hours=48)).isoformat().replace("+00:00", "Z")
        sent_today_ids: set[str] = set()
        for row in db.execute(
            "SELECT external_id, created_at FROM messages WHERE channel='telegram' AND direction='outbound' AND status='completed' AND external_id>=? AND external_id<? AND created_at>=?",
            (prefix, prefix + "\uffff", since_48h),
        ):
            story_part = str(row["external_id"])[len(prefix):]
            if ":" in story_part:
                continue
            try:
                dt = datetime.fromisoformat(str(row["created_at"]).replace("Z", "+00:00")).astimezone(MOSCOW)
                if dt.strftime("%Y-%m-%d") == today_msk:
                    sent_today_ids.add(story_part)
            except Exception:
                continue
        if len(sent_today_ids) >= daily_cap:
            return f"telegram_daily_cap_{len(sent_today_ids)}of{daily_cap}", set()

        # 4. Only a confirmed delivery counts as coverage, even if an editor attempted a card.
        since_72h = (now - timedelta(hours=72)).isoformat().replace("+00:00", "Z")
        published_urls: set[str] = set()
        for row in db.execute(
            """SELECT m.story_json FROM messages m JOIN messages p
               ON p.channel='telegram' AND p.external_id=? || m.story_id
               WHERE m.conversation_id=? AND m.story_json IS NOT NULL AND m.hidden=0
                 AND p.direction='outbound' AND p.status='completed' AND p.created_at>=?
                 AND m.rowid=(SELECT v.rowid FROM messages v WHERE v.conversation_id=m.conversation_id
                   AND v.story_id=m.story_id AND v.story_json IS NOT NULL AND v.hidden=0
                   AND (v.created_at,v.rowid)<(p.created_at,p.rowid)
                   AND json_extract(v.story_json,'$.telegram') IS NOT NULL ORDER BY v.created_at DESC,v.rowid DESC LIMIT 1)""",
            (prefix, CONVERSATION_ID, since_72h),
        ):
            try:
                story = json.loads(row["story_json"])
                for src in story.get("sources") or []:
                    if src.get("url"):
                        published_urls.add(norm_url(str(src["url"])))
            except Exception:
                continue
        return None, published_urls
    finally:
        db.close()


def recent_official_urls(now: datetime) -> set[str]:
    """Fresh Tier-0 official lab/tool/channel URLs seen in the last LOOKBACK_MINUTES."""
    db_path = STATE_DIR / "items.db"
    if not db_path.exists():
        return set()
    since = (now - timedelta(minutes=LOOKBACK_MINUTES)).strftime("%Y-%m-%dT%H:%M:%SZ")
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        rows = conn.execute(
            "SELECT source_id, url FROM item WHERE seen_at >= ?",
            (since,),
        ).fetchall()
    finally:
        conn.close()
    by_source: dict[str, list[str]] = {}
    for source_id, url in rows:
        if source_id in FAST_OFFICIAL_SOURCES and url:
            by_source.setdefault(source_id, []).append(norm_url(str(url)))
    fresh: set[str] = set()
    for source_id, urls in by_source.items():
        if source_id in BATCH_CURATED_SOURCES or (1 <= len(urls) <= BULK_EMISSION_CAP):
            fresh.update(urls)
    return fresh


def scan_candidates(now: datetime, published_urls: set[str], woken_keys: dict[str, float]) -> list[dict]:
    since_iso = (now - timedelta(minutes=LOOKBACK_MINUTES)).strftime("%Y-%m-%dT%H:%M:%SZ")
    proc = subprocess.run(
        [sys.executable, str(COLLECTOR_CLI), "--state", str(STATE_DIR), "queue", "--edition", "--since", since_iso],
        capture_output=True, text=True, timeout=30, check=False,
    )
    if proc.returncode != 0:
        log("collector_error", code=proc.returncode, stderr=proc.stderr[-300:])
        return []

    official_urls = recent_official_urls(now)
    matches: list[dict] = []
    seen_keys: set[str] = set()

    # 1. Always scan recent reference channels (Techmeme + Telegram AI channels) from the last 3 hours
    ref_proc = subprocess.run(
        [sys.executable, str(COLLECTOR_CLI), "--state", str(STATE_DIR), "reference", "--hours", "3"],
        capture_output=True, text=True, timeout=30, check=False,
    )
    if ref_proc.returncode == 0:
        for line in ref_proc.stdout.splitlines():
            rm = REF_LINE_RE.match(line.strip())
            if not rm:
                continue
            key = rm.group("key")
            refs = int(rm.group("refs"))
            fp = rm.group("fp").strip()
            title = rm.group("title").strip()
            url = rm.group("url").strip()
            nurl = norm_url(url)
            if key in woken_keys or key in seen_keys or nurl in published_urls or fp == "sent":
                continue
            # Wake on multi-reference consensus OR any curated channel story with a real non-t.me external link
            if refs >= 2 or (not url.startswith("https://t.me/") and ("first-party" in fp or nurl in official_urls or WIRE_BREAKING_RE.search(title))):
                seen_keys.add(key)
                matches.append({
                    "key": key, "pubs": refs, "star": True, "title": title, "url": url,
                    "reason": f"reference_channel_{refs}" if refs >= 2 else "reference_channel",
                })

    # 2. Scan the live collector edition queue (first-party labs, startup launchpads, multi-publisher wire bursts)
    for line in proc.stdout.splitlines():
        m = QUEUE_LINE_RE.match(line.strip())
        if not m:
            continue
        key = m.group("key")
        pubs = int(m.group("pubs"))
        star = bool(m.group("star"))
        title = m.group("title").strip()
        url = m.group("url").strip()
        nurl = norm_url(url)
        if key in woken_keys or key in seen_keys or nurl in published_urls:
            continue
        reason = None
        if nurl in official_urls:
            reason = "tier0_official"
        elif star and pubs >= 2:
            reason = f"consensus_star_{pubs}pubs"
        elif pubs >= 3:
            reason = f"multi_publisher_{pubs}"
        elif star and WIRE_BREAKING_RE.search(title):
            reason = "reference_breaking_signal"
        if reason:
            seen_keys.add(key)
            matches.append({"key": key, "pubs": pubs, "star": star, "title": title, "url": url, "reason": reason})
    return matches[:6]


def trigger_schedule(candidates: list[dict]) -> dict:
    summary_lines = [
        f"- {c['key']} ({c['reason']}): {c['title']} — {c['url']}"
        for c in candidates
    ]
    payload = {
        "conversationId": CONVERSATION_ID,
        "scheduleId": SCHEDULE_ID,
        "extraPrompt": "\n".join(summary_lines),
    }
    script = """import fs from 'node:fs';
const job = %s;
const c = JSON.parse(fs.readFileSync('.data/LocalConnection.json', 'utf8'));
const r = await fetch(c.url + '/v1/conversations/' + encodeURIComponent(job.conversationId) + '/schedules/' + encodeURIComponent(job.scheduleId) + '/trigger', {
  method: 'POST',
  headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/json' },
  body: JSON.stringify({ extraPrompt: job.extraPrompt }),
  signal: AbortSignal.timeout(15000),
});
const body = await r.json();
if (!r.ok) throw Error('Home ' + r.status + ': ' + JSON.stringify(body));
console.log(JSON.stringify(body));
""" % json.dumps(payload, ensure_ascii=False)
    proc = subprocess.run(
        ["docker", "exec", "-i", CONTAINER, "node", "--input-type=module"],
        input=script, capture_output=True, text=True, timeout=25, check=True,
    )
    return json.loads(proc.stdout.strip().splitlines()[-1])


def main() -> int:
    now = datetime.now(timezone.utc)
    msk = now.astimezone(MOSCOW)
    # Quiet overnight (01:00–07:00 MSK): breaking news resumes cleanly at 07:00 MSK (no 7 AM digest wall).
    if 1 <= msk.hour < 7 and "--force" not in sys.argv:
        log("skip", reason="quiet_hours_msk", hour=msk.hour)
        return 0

    state = load_state()
    day_key = msk.strftime("%Y-%m-%d")
    today_wakes = int(state.get("wakes_by_day", {}).get(day_key, 0))
    if today_wakes >= DAILY_MAX_WAKES and "--force" not in sys.argv:
        log("skip", reason="daily_cap", count=today_wakes)
        return 0

    if time.time() - float(state.get("last_wake_ts", 0)) < COOLDOWN_MINUTES * 60 and "--force" not in sys.argv:
        log("skip", reason="local_cooldown")
        return 0

    guard_reason, published_urls = read_home_guards(now)
    if guard_reason and "--force" not in sys.argv:
        log("skip", reason=guard_reason)
        return 0

    candidates = scan_candidates(now, published_urls, state.get("woken", {}))
    if not candidates:
        log("quiet", lookback_min=LOOKBACK_MINUTES)
        return 0

    if "--dry-run" in sys.argv:
        log("dry_run_match", count=len(candidates), candidates=candidates)
        return 0

    result = trigger_schedule(candidates)
    if result.get("triggered"):
        now_ts = time.time()
        for c in candidates:
            state.setdefault("woken", {})[c["key"]] = now_ts
        state["last_wake_ts"] = now_ts
        state.setdefault("wakes_by_day", {})[day_key] = today_wakes + 1
        save_state(state)
    log("triggered", result=result, count=len(candidates), keys=[c["key"] for c in candidates])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
