# OpenStrudel Design System — Bauspiel

OpenStrudel uses **Bauspiel**, adapted from OpenRamble's Bauhaus system for a multi-agent workspace and prompt-to-ship project control plane across iOS, macOS, Android, and Web.

## Single Source of Truth

All colours, radii, strokes, control sizes, typographic roles, and motion timings live in [design/tokens.json](../design/tokens.json) and are generated into every platform by [scripts/generate-tokens.py](../scripts/generate-tokens.py):

- `native/OpenStrudel/Sources/BauspielTokens.swift` and `native/OpenStrudel/Assets.xcassets/*.colorset` (iOS & macOS)
- `native/Android/app/src/main/java/app/openstrudel/ui/theme/BauspielTokens.kt` (Android)
- `public/bauspiel-tokens.css` (Web)

Run `python3 scripts/generate-tokens.py --check` before every release to confirm every platform is in sync.

## Principles

1. **Flat colour planes on warm paper.** Light paper is `#FBFAF6`, dark is `#161616`. Soft warm blocks (`#E9E5DA` / `#302F2B`) hold cards, surfaces, and secondary controls. Zero blurry drop shadows and zero decorative glass.
2. **Four functional Bauhaus colours only.** Colour always marks state, never brand decoration:
   - **Red** (`#E03A26` / `#F0503A`): voice capture and live microphone input.
   - **Blue** (`#2456C8` / `#4C7BEA`): working agent, active build, live preview, unseen updates.
   - **Green** (`#2F8F5B` / `#45AE74`): completed run, shipped production release, healthy state.
   - **Yellow** (`#F4C21C` / `#F7CD3A` with `#161616` stroke/mark): Needs You cards, plan approvals, ready-to-ship gates.
3. **One crisp block grammar on a 4 pt grid.** Corner radii are strictly `1.5 pt` (small), `3 pt` (blocks/buttons/fields), `6 pt` (cards/bubbles/composer/project rows), and `12 pt` (panes/modals). Selected sidebar rows carry a `3 pt` leading ink bar.
4. **Geologica Bauspiel typography.** `GeologicaBauspiel-Bold` (`ExtraBold` under Bold Text) sets display titles, headlines, section labels, and buttons across every platform; `GeologicaBauspiel-Light` (`Medium` under Bold Text) sets iOS/Android reading text, while macOS and Web use native system sans for dense desktop body copy and monospace for code/logs.
5. **One honest press and accessible contrast.** Every flat block presses down `1 pt` in `90 ms` and springs back in `150 ms`; under Reduce Motion nothing travels. Under Increase Contrast every soft block gains a `1 pt` `edge` border (`#6B6962` / `#A5A29A`).
6. **Strudel characters stay alive.** OpenStrudel's strudel assistants (`Agent-main`, `coil`, `curl`, `fold`, `knot`, `pillow`, `wave`) sit inside crisp `6 pt` tone blocks and keep their proofing motion and plop landing.
