Morning Daily Digest (AI, models, dev tools, startups, launches, and capital) using the `wai-news` skill. Publish everything in crisp English.

1. Read `wai-news/feedback.md` and `read_news` (no `storyId`). If new reader reactions appear in `read_news`, append one concise dated takeaway line to `wai-news/feedback.md`.
2. Survey the full 24-hour field:
   - Run `queue --edition`, `queue --since <timestamp from "Previous successful run in this chat:" above>` for overnight items, and `reference --hours 24`. Follow `+N more stories` at most once per command.
   - Cover every consensus story in `reference` with ★2+ and every story affecting the team's core tools (Claude Code, Codex, Cursor, Grok, Telegram, Apple). Include new major podcast/interview episodes (Lex Fridman, Dwarkesh Patel, etc.) under `Interviews`.
3. Cover startups, launches, and capital from the last 24 hours:
   - Check Product Hunt top launches, Show HN / Launch HN, YC Launches, open-source breakouts, and fresh rounds/M&A/IPOs (Reuters, Bloomberg, TechCrunch, Crunchbase, Tech.eu, Sifted, 36Kr).
   - Select 3 to 6 standout launches (`Startups & Launches`) and 3 to 6 meaningful deals/rounds (`Funding & Markets`), avoiding generic wrappers and duplicates of AI lead stories.
4. Close blind spots with up to 3 targeted searches (web or native X) across frontier models, dev tools/agents, media/voice, robotics, compute/chips, policy, and China/global releases.
5. Publish each new story via `publish_story` (`edition: null`, `rank: null`, `telegram: null` — the digest delivers them). Fetch clean HTTPS JPG/PNG/WebP hero images in one batch shell command for primary links (especially all top lead stories; never `.avif`, `.svg`, video, or Telegram CDN). Do not rewrite already published stories — reuse their `storyId` from `read_news`.
6. Call `publish_edition` once:
   - `edition`: today's `YYYY-MM-DD` in Europe/Moscow time.
   - `storyIds`: 18 to 28 stories ordered by importance (AI + startups + funding combined, including top breaking cards from yesterday so the digest stands complete). On a genuinely quiet day, keep it shorter — never pad with filler.
   - `title`: `"AI & Startups · Daily Digest"`.
   - `intro`: 1 to 2 sharp English sentences naming the main thread of the day and what deserves attention first (not a list of headlines).
   - `top`: 5 to 7 lead stories shown in full.

Reply with exactly `NO_REPLY`, or one line `FAILED: <reason>` if collectors/sources failed to produce a usable digest.
