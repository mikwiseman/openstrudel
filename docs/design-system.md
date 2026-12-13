# OpenStrudel Design System — WAI 0.3

OpenStrudel follows **WAI Design System 0.3** (`@wai-uni/design`), shared across the Web app, iOS, macOS, Android, Daily Check-In, and WAI News editorial visuals.

Single source of truth: [design/tokens.json](../design/tokens.json) -> `python3 scripts/generate-tokens.py` generates:
- Apple SwiftUI (`native/OpenStrudel/Sources/WAITokens.swift` + `Assets.xcassets/*.colorset`)
- Android Compose (`native/Android/app/src/main/java/app/openstrudel/ui/theme/WaiTokens.kt`)
- Web CSS (`public/wai-tokens.css` alongside `public/wai-glow.css`)

## Core Rules

1. **White canvas, soft paper, deep ink.** Light mode is primary: `#ffffff` canvas, `#fafafa` subtle card, `#f0f0f0` paper fills/tiles, `#eceeed` widget tiles, `#191919` ink (`#5b5b5b` secondary, `#8d8d8d` captions). Dark mode adapts cleanly (`#111111` canvas, `#191919` card, `#222222` paper, `#f0f0f0` ink).
2. **One typeface: `Onest` (SIL OFL 1.1).**
   - `400` Regular: display headlines, H1, H2, lead, body (`15px / 1.5`), chat, hero KPI numbers.
   - `500` Medium: buttons, chips, H3, row titles, eyebrows (`12px` uppercase `+0.08em`), tabs and segments.
   - `700` Bold: reserved strictly for wordmarks (`OpenStrudel`, `-0.05em`).
3. **Clonk tactile pills — zero blurry glass.**
   - Buttons, segmented controls, chips, search fields, switches, and the floating composer are full pills (`999px` / `Capsule`, `28pt` multi-line composer).
   - Elevated controls carry a `1px` ink ring (`rgba(25,25,25,.10)`) and soft offset shadow.
   - One primary dark ink pill per block; secondary controls are ringed white pills or quiet `#f0f0f0` paper pills.
4. **Rounded containers (`13 / 16 / 22 / 24 px`).**
   - `14px` rounded sidebar/list rows with `#f0f0f0` selection fill (no harsh accent strips).
   - `16px` chat cards and media frames.
   - `22px` tiles and panes; `24px` Clonk cards, widgets, and modals.
5. **Three WAI direction colors live in tiles, chips, badges, avatars, and Horizon/Halo — never painting whole screens:**
   - **Warm Peach (`#fac581`, tint `#fdebd6`, ink `#8a5a1b`)**: waiting decisions, Needs You, open questions, warm highlights.
   - **Soft Pink (`#ed9dc4`, tint `#f9e3ee`, ink `#9a4a7a`)**: News editorial Take / Reality Check, learning & insight highlights.
   - **Ink (`#191919`, tint `#e6e6e4`)**: Projects, engineering, primary KPIs, user bubbles.
6. **WAI Light (`WAIHorizon` & `WAIHalo`).** Single-color directional edge wash or focal halo behind one hero element; never behind long body copy; never mixing peach and pink outside the WAI logo.
7. **OpenStrudel Lenses Mark.** Canonical vector marks live in `design/lenses/` and `public/lenses/` (`openstrudel.svg`, `openstrudel-reverse.svg`, `openstrudel-bare.svg`).
8. **Motion.** Wabi ease `cubic-bezier(0.25, 1, 0.5, 1)` (`200ms`, `400ms`, `620ms`) across transitions; spring `pop` `cubic-bezier(0.16, 1.42, 0.4, 1)` for switches and toggles; full support for `Reduce Motion`.
