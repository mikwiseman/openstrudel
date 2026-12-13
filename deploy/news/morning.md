Morning Daily Digest (AI, models, dev tools, startups from Hacker News / Product Hunt / Product Radar / YC, funding rounds, and news channels) using the `wai-news` skill. Publish everything in crisp English.

1. Read `wai-news/feedback.md` and `read_news` (no `storyId`). If new reader reactions appear in `read_news`, append one concise dated takeaway line to `wai-news/feedback.md`.
2. Survey the full 24-hour field:
   - Run `queue --edition`, `queue --since <timestamp from "Previous successful run in this chat:" above>` for overnight items, and `reference --hours 24`. Follow `+N more stories` at most once per command.
   - Cover every consensus story in `reference` with ★2+ and every story affecting core tools (Claude Code, Codex, Cursor, Grok, Telegram, Apple). Include new major podcast/interview episodes under `Interviews`.
3. Cover startups, launches, and capital from the last 24 hours:
   - Check **Hacker News (Frontpage, Show HN, Launch HN)**, **Product Hunt**, **Product Radar**, **YC Launches**, GitHub breakouts, and fresh rounds/M&A/IPOs (Reuters, Bloomberg, TechCrunch, Crunchbase, Tech.eu, Sifted, 36Kr).
   - Select 3 to 6 standout launches (`Startups & Launches`) and 3 to 6 meaningful deals/rounds (`Funding & Markets`), avoiding generic wrappers and duplicates of AI lead stories.
4. Close blind spots with up to 3 targeted searches across frontier models, dev tools/agents, media/voice, robotics, compute/chips, policy, and global releases.
5. Publish each new story via `publish_story` (`edition: null`, `rank: null`, `telegram: null` — the digest delivers them and fills the App's category tabs):
   - **Every lead and standout story must carry vivid details/fun facts AND a sharp `view` (Editorial Take & cross-source BS-check)** — never sterile PR recaps.
   - For the **top 4–6 lead stories** that do not yet have strong visuals, generate 1–2 crisp **WAI Design System 0.3** visuals via built-in `image_gen` (`#FFFFFF` pure white canvas, `#F0F0F0` soft paper cards, `#191919` ink, restrained `#FAC581` Warm Peach / `#ED9DC4` Soft Pink accents, central 72% safe zone; pass `savedPath` in `images[].path`) so the OpenStrudel app morning paper looks magazine-grade!
   - For all other stories, grab clean HTTPS JPG/PNG/WebP photo/UI screenshot/chart in one batch shell command (reject noisy VC banners, `.avif`, `.svg`, video, or Telegram CDN).
   - Do not rewrite already published stories — reuse their `storyId` from `read_news`.
6. Call `publish_edition` once:
   - `edition`: today's `YYYY-MM-DD` in Europe/Moscow time.
   - `storyIds`: 24 to 36 stories ordered by importance across all categories (Models & Research, Tools & Agents, Startups & Launches, Funding & Markets, Robotics & Media, Deep Dives & Interviews — including top breaking cards from yesterday so the digest stands complete). Shorter on quiet days — never pad.
   - `title`: `"AI & Startups · Daily Digest"`.
   - `intro`: 1 to 2 sharp English sentences naming the main thread of the day and what deserves attention first.
   - `top`: 5 to 7 lead stories shown in full.

Reply with exactly `NO_REPLY`, or one line `FAILED: <reason>` if collectors/sources failed.
