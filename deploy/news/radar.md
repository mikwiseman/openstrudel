Breaking News & Startup Radar (AI, models, dev tools, startups from HN/PH/Product Radar/YC, major rounds, and all news channels) using the `wai-news` skill. Publish everything in crisp English with multi-image visuals.

1. Read `read_news` (no `storyId`) to see what is already published.
2. If this run includes a "Triggered breaking candidates:" block below, inspect those exact keys first with `queue --detail KEY` and focus on verifying and publishing the genuinely breaking ones fast.
3. Otherwise (scheduled sweep):
   - Run `queue --edition --since <timestamp from "Previous successful run in this chat:" above>` (or `queue --edition` if absent), plus `queue --since <same timestamp>` to catch unreferenced first-party announcements and startup launches (Hacker News / Show HN / Launch HN, Product Hunt, Product Radar, YC Launches, GitHub releases, and all Telegram news channels).
   - Run up to 2 targeted web searches for breaking primary announcements, standout startup launches, or major rounds not yet in the ledger.
4. Open full primary sources ONLY for stories you plan to publish. Verify primary source + one independent signal/context (`queue --detail KEY`).
5. **Create 2 to 3 purposeful visuals for EVERY breaking card (`telegram: "card"` or `"alert"`):**
   - Grab a clean primary HTTPS JPG/PNG/WebP image/screenshot from the source page if one exists (never `.avif`, `.svg`, video, logos, avatars, or Telegram CDN).
   - Use your built-in **`image_gen`** tool (OpenStrudel Bauhaus Editorial style: warm cream `#F7F4EE`, matte black `#141413`, Cobalt `#1543E0` / Vermilion `#E03A1E` / Ochre `#E8B014`, bold Swiss geometric sans, huge readable numbers, zero clutter) to generate:
     - An iconic Bauhaus editorial hero illustration (when no strong source photo exists), AND
     - A crisp **"At-a-Glance" numbers / comparison / architecture diagram** that lets the reader grasp the entire story in 3 seconds!
   - Pass all 2–3 visuals in `publish_story`'s `images: [{ url, path, caption }]` array (pass `image_gen`'s `savedPath` directly in `path`!).
6. Keep `summary` crisp (**450–720 chars**) so the full English card fits Telegram's 1,024-char multi-photo album caption verbatim without truncation.
7. Publish via `publish_story` (`edition: null`, `rank: null`):
   - `telegram: "alert"` ONLY for urgent tool changes (Claude/Codex/Cursor/Grok/Telegram/Apple), frontier model releases, or active security incidents.
   - `telegram: "card"` for major breaking news, standout startup launches, and big rounds (cap at 3 cards per sweep; send extra solid items with `telegram: null` for the Daily Digest).
   - For developments on an already published story, reuse its exact `storyId` and fill `change`.

Reply with exactly `NO_REPLY` on completion, or one line `FAILED: <reason>` only if the check itself could not run.
