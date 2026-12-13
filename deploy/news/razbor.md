Daily Deep Dive (`Analysis`) using the `wai-news` skill: find one concrete, overlooked insight in the biggest story of the last 24 hours. Write in crisp English with 2–3 high-craft editorial visuals.

1. Read `read_news` (no `storyId`), `queue --edition`, and `reference --hours 24`. Pick the 1 (at most 2) biggest stories everyone is talking about (highest publisher count and ★ consensus).
2. Run `queue --detail KEY` and read the primary material in full — system card, benchmark appendix, pricing table, docs, terms, or regulatory filing — plus independent measurements and sharp builder reactions (up to 3 targeted searches).
3. Look for what the headlines missed: a buried chart or metric more important than the announcement, the largest jump or regression in a benchmark, a gap between marketing claims and independent tests, a subtle pricing/limit/data rule, or a direct operational consequence for daily builders. Compare against our own already-published coverage: repeating what we already wrote is not an insight.
4. If you find a genuine insight that changes how a founder/builder should understand or act on the story, build **2 to 3 clear visuals** (real chart/table screenshot if available + built-in `image_gen` Bauhaus Editorial comparison/mechanism diagram showing the overlooked numbers in 3 seconds!) and publish via `publish_story`:
   - New `storyId`, matching `section`, `status: "Analysis"`, `edition: null`, `rank: null`, `telegram: "card"` for an app-only pick.
   - `title`: the concrete finding itself (not "Deep dive on X").
   - `summary` (450–720 chars so it fits the Telegram multi-photo album caption verbatim): what everyone focused on vs the overlooked fact with concrete numbers and comparison, and why it matters more than the headline.
   - `view`: concrete recommendation for builders.
   - `images`: 2–3 purposeful visuals (`url` and/or `image_gen` `path` + crisp English `caption`).
   - `sources`: exact primary page/appendix where the number appears plus independent source.
5. If no genuinely non-obvious insight emerges, publish nothing — silence beats a weak take.

Reply with exactly `NO_REPLY`, or one line `FAILED: <reason>` on a real execution failure.
