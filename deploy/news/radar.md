Breaking News & Startup Radar (AI, frontier research, models, dev tools, startups from HN/PH/Product Radar/YC, major rounds, and all AI news channels) using the `wai-news` skill. Publish everything in crisp English with multi-image visuals.

1. Read `read_news` (no `storyId`) to see what is already in Telegram vs `not in Telegram`.
2. Survey the full live radar EVERY run (never miss cool stories just because a wake named 1–2 keys!):
   - If this run includes a "Triggered breaking candidates:" block below, inspect those keys first with `queue --detail KEY`.
   - **ALWAYS** run `reference --hours 6` (catches everything trending across `@aihappens_news`, `@tochkinadai`, `@seeallochnaya`, `@denissexy`, `@ai_newz`, `Techmeme`, `Latent Space`, etc.) AND `queue --edition --since <timestamp from "Previous successful run in this chat:" above>` (or `--minutes 180` if absent), plus `queue --since <same timestamp>` for fresh first-party lab blogs and startup launchpads (HN / Show HN / Launch HN, Product Hunt, Product Radar, YC Launches, GitHub releases).
   - Run up to 2 targeted web searches for breaking primary announcements, cool research drops, standout startup launches, or leaks not yet in the ledger.
3. **Editorial Taste (cool, surprising, important, builder-relevant — NEVER boring procedural clutter):**
   - **HIGH PRIORITY (push to Telegram as `telegram: "card"` or `"alert"`):**
     - Frontier lab research & empirical benchmarks with surprising real-world results (e.g., Anthropic multi-agent behavior, Claude Code harness/prompt studies, UK AISI cyber range comparisons, DeepMind AlphaFold/science breakthroughs, OpenAI resource/training findings, Waymo commercial safety studies).
     - Frontier model releases, credible leaks/sightings (e.g., GPT-6.3 Astra), API/pricing/limit/feature launches in daily tools (Claude Code, Codex, Cursor, ChatGPT, Gemini, Grok, Telegram, Apple, XR hardware).
     - Standout startups & product launches (Show HN, Launch HN, Product Hunt, Product Radar, YC Launches, GitHub breakouts) and major deals/rounds/IPOs (e.g., ElevenLabs × UMG, DeepSeek IPO, novel seed/Series A/B rounds).
     - Viral builder/industry debates & data reports (e.g., OpenRouter State of AI, retention comparisons, major creator/founder interviews).
   - **LOW PRIORITY (`telegram: null` for Morning Digest, or skip):**
     - Dry procedural SEC filings (routine 10-Q/S-1 mechanics), local county zoning votes, corporate CSR/charity pledges, generic PR.
   - If an important story in `read_news` is marked `not in Telegram` (previously saved app-only by mistake), republish it under the same `storyId` with `telegram: "card"` and crisp visuals!
4. Open full primary sources ONLY for stories you plan to publish. Verify primary source + one independent signal/context (`queue --detail KEY`).
5. **Create 2 to 3 purposeful visuals for EVERY breaking Telegram card (`telegram: "card"` or `"alert"`):**
   - Grab a clean primary HTTPS JPG/PNG/WebP chart, photo, or product screenshot from the source page if one exists (never `.avif`, `.svg`, video, logos, avatars, or Telegram CDN).
   - Use your built-in **`image_gen`** tool (OpenStrudel Bauhaus Editorial style: warm cream `#F7F4EE`, matte black `#141413`, Cobalt `#1543E0` / Vermilion `#E03A1E` / Ochre `#E8B014`, bold Swiss geometric sans, huge readable numbers, zero clutter) to generate:
     - An iconic Bauhaus editorial hero illustration (when no strong source photo/chart exists), AND
     - A crisp **"At-a-Glance" numbers / comparison / architecture diagram** that lets the reader grasp the entire story in 3 seconds!
   - Pass all 2–3 visuals in `publish_story`'s `images: [{ url, path, caption }]` array (pass `image_gen`'s `savedPath` directly in `path`!).
6. Keep `summary` crisp (**450–720 chars**) so the full English card fits Telegram's 1,024-char multi-photo album caption verbatim without truncation.
7. Publish via `publish_story` (`edition: null`, `rank: null`):
   - `telegram: "alert"` ONLY for urgent tool changes (Claude/Codex/Cursor/Grok/Telegram/Apple), frontier model releases, or active security incidents.
   - `telegram: "card"` for ALL genuinely cool, surprising, or important stories, research drops, standout startups, and major deals (up to **5 cards per sweep**; do NOT bury big stories into `telegram: null`!).
   - For developments on an already published story, reuse its exact `storyId` and fill `change`.

Reply with exactly `NO_REPLY` on completion, or one line `FAILED: <reason>` only if the check itself could not run.
