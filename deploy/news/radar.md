Breaking News check (AI, models, dev tools, startups, and capital) using the `wai-news` skill. Publish everything in crisp English.

1. Read `read_news` (no `storyId`) to see what is already published.
2. If this run includes a "Triggered breaking candidates:" block below, inspect those exact keys first with `queue --detail KEY` and focus on verifying and publishing the genuinely breaking ones fast (skip broad extra X searches unless needed to confirm a primary source).
3. Otherwise (scheduled sweep):
   - Run `queue --edition --since <timestamp from "Previous successful run in this chat:" above>` (or `queue --edition` if absent). If the output ends with `+N more stories`, fetch one extra page only if page 1 had strong candidates near the bottom.
   - Check breaking AI, dev-tool, and startup news on X using at most 2 targeted native X searches covering the window since the last run (skip memes, engagement bait, and politics; always verify claims against a primary source).
4. Open full pages ONLY for stories you plan to publish. Verify primary source + one independent signal/context (`queue --detail KEY`) and grab a clean HTTPS JPG/PNG/WebP hero image (never `.avif`, `.svg`, video, or Telegram CDN).
5. Publish each worthy breaking story via `publish_story` (`edition: null`, `rank: null`) in English:
   - `telegram: "alert"` ONLY for urgent tool changes (Claude/Codex/Cursor/Grok/Telegram/Apple), frontier model releases, or active security incidents.
   - `telegram: "card"` for major breaking news (typically 1 to 3 strongest stories per run; cap at 3 cards in one sweep, send any extra notable items with `telegram: null` for the morning Daily Digest).
   - `telegram: null` for solid secondary items and routine startup launches that belong in the Daily Digest.
   - For developments on an already published story, reuse its exact `storyId` and fill `change`.

Reply with exactly `NO_REPLY` on completion, or one line `FAILED: <reason>` only if the check itself could not run.
