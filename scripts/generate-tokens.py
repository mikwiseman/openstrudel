#!/usr/bin/env python3
"""Generate OpenStrudel Bauspiel tokens across Swift (iOS+macOS), Android Kotlin, Web CSS, and Xcode colorsets."""
from __future__ import annotations

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
TOKENS = ROOT / "design" / "tokens.json"
SWIFT_OUT = ROOT / "native/OpenStrudel/Sources/BauspielTokens.swift"
KOTLIN_OUT = ROOT / "native/Android/app/src/main/java/app/openstrudel/ui/theme/BauspielTokens.kt"
CSS_OUT = ROOT / "public/bauspiel-tokens.css"
ASSETS_DIR = ROOT / "native/OpenStrudel/Assets.xcassets"

BANNER = "Generated from design/tokens.json by scripts/generate-tokens.py. Do not edit."


def number(value: float) -> str:
    value = round(float(value), 4)
    return str(int(value)) if value.is_integer() else repr(value)


def entries(group: dict) -> list[tuple[str, dict | float | list]]:
    return [(k, v) for k, v in group.items() if not k.startswith("$")]


def kebab(name: str) -> str:
    return re.sub(r"(?<=[a-z])(?=[A-Z0-9])", "-", name).lower()


def hex_literal(colour: str) -> str:
    return "0x" + colour.lstrip("#").upper()


def hex_to_srgb(hex_str: str) -> dict[str, str]:
    h = hex_str.lstrip("#")
    r, g, b = int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0
    return {"red": f"{r:.6f}", "green": f"{g:.6f}", "blue": f"{b:.6f}", "alpha": "1.000"}


def make_colorset(light: str, dark: str, light_hc: str | None = None, dark_hc: str | None = None) -> str:
    doc = {
        "colors": [
            {"idiom": "universal", "color": {"color-space": "srgb", "components": hex_to_srgb(light)}},
            {
                "idiom": "universal",
                "appearances": [{"appearance": "luminosity", "value": "dark"}],
                "color": {"color-space": "srgb", "components": hex_to_srgb(dark)},
            },
            {
                "idiom": "universal",
                "appearances": [{"appearance": "contrast", "value": "high"}],
                "color": {"color-space": "srgb", "components": hex_to_srgb(light_hc or light)},
            },
            {
                "idiom": "universal",
                "appearances": [
                    {"appearance": "luminosity", "value": "dark"},
                    {"appearance": "contrast", "value": "high"},
                ],
                "color": {"color-space": "srgb", "components": hex_to_srgb(dark_hc or dark)},
            },
        ],
        "info": {"author": "xcode", "version": 1},
    }
    return json.dumps(doc, indent=2) + "\n"


def render_swift(tokens: dict) -> str:
    colours = entries(tokens["colour"])
    motion = tokens["motion"]
    curves = {k: v["value"] for k, v in entries(motion["curves"])}
    faces = tokens["type"]["faces"]
    label = faces["label"]
    iphone_text = faces["text"]["iphone"]

    out: list[str] = []
    w = out.append
    w(f"""import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Bauspiel: OpenStrudel's Bauhaus design system adapted from OpenRamble.
///
/// {BANNER}
enum Bauspiel {{
    /// Every edge sits on a 4 pt grid.
    static let grid: CGFloat = {number(tokens['grid']['value'])}

    /// Four functional colours only ever mark state: red (voice), blue (working/live),
    /// green (done/shipped), yellow (needs you). Everything else is warm paper and ink.
    enum Palette {{
""")
    for name, _ in colours:
        w(f"        static let {name} = PlatformPalette.color(for: PlatformPalette.{name})\n")
    w("    }\n\n")

    w("""    enum PlatformPalette {
        #if os(macOS)
        typealias NativeColor = NSColor
        static func color(for native: NSColor) -> Color { Color(nsColor: native) }
        private static func swatch(
            _ light: UInt32, dark: UInt32, lightContrast: UInt32? = nil, darkContrast: UInt32? = nil
        ) -> NSColor {
            NSColor(name: nil) { appearance in
                let names: [NSAppearance.Name] = [
                    .aqua, .darkAqua, .accessibilityHighContrastAqua, .accessibilityHighContrastDarkAqua,
                ]
                switch appearance.bestMatch(from: names) {
                case .darkAqua?: return rgb(dark)
                case .accessibilityHighContrastAqua?: return rgb(lightContrast ?? light)
                case .accessibilityHighContrastDarkAqua?: return rgb(darkContrast ?? dark)
                default: return rgb(light)
                }
            }
        }
        private static func rgb(_ hex: UInt32) -> NSColor {
            NSColor(
                srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
                green: CGFloat((hex >> 8) & 0xFF) / 255,
                blue: CGFloat(hex & 0xFF) / 255,
                alpha: 1
            )
        }
        #else
        typealias NativeColor = UIColor
        static func color(for native: UIColor) -> Color { Color(uiColor: native) }
        private static func swatch(
            _ light: UInt32, dark: UInt32, lightContrast: UInt32? = nil, darkContrast: UInt32? = nil
        ) -> UIColor {
            UIColor { traits in
                let contrast = traits.accessibilityContrast == .high
                if traits.userInterfaceStyle == .dark {
                    return rgb(contrast ? darkContrast ?? dark : dark)
                }
                return rgb(contrast ? lightContrast ?? light : light)
            }
        }
        private static func rgb(_ hex: UInt32) -> UIColor {
            UIColor(
                red: CGFloat((hex >> 16) & 0xFF) / 255,
                green: CGFloat((hex >> 8) & 0xFF) / 255,
                blue: CGFloat(hex & 0xFF) / 255,
                alpha: 1
            )
        }
        #endif

""")
    for name, c in colours:
        args = [hex_literal(c["light"]), f"dark: {hex_literal(c['dark'])}"]
        if "lightContrast" in c:
            args.append(f"lightContrast: {hex_literal(c['lightContrast'])}")
        if "darkContrast" in c:
            args.append(f"darkContrast: {hex_literal(c['darkContrast'])}")
        w(f"        static var {name}: NativeColor {{ swatch({', '.join(args)}) }}\n")
    w("    }\n\n")

    w("    enum Radius {\n")
    for name, r in entries(tokens["radius"]):
        w(f"        static let {name}: CGFloat = {number(r['value'])}\n")
    w("    }\n\n")

    w("    enum Line {\n")
    for name, l in entries(tokens["line"]):
        w(f"        static let {name}: CGFloat = {number(l['value'])}\n")
    w("    }\n\n")

    w("    enum Size {\n        #if os(macOS)\n")
    for name, value in entries(tokens["size"]["mac"]):
        w(f"        static let {name}: CGFloat = {number(value)}\n")
    w("        #else\n")
    for name, value in entries(tokens["size"]["iphone"]):
        w(f"        static let {name}: CGFloat = {number(value)}\n")
    w("        #endif\n    }\n\n")

    w(f"""    enum Typography {{
        static let labelFace = "{label['postscript']}"
        static let labelFaceBoldText = "{label['postscriptBoldText']}"
        static let textFace = "{iphone_text['postscript']}"
        static let textFaceBoldText = "{iphone_text['postscriptBoldText']}"

        struct Role: Sendable {{
            enum Face: Sendable {{ case label, text }}

            let face: Face
            let size: CGFloat
            let lineHeight: CGFloat
            let tracking: CGFloat
            let tabular: Bool
            let textStyle: Font.TextStyle

            func font(boldText: Bool = false) -> Font {{
                #if os(macOS)
                let font: Font = switch face {{
                case .label: .custom(boldText ? Typography.labelFaceBoldText : Typography.labelFace, size: size)
                case .text: .system(size: size)
                }}
                #else
                let font: Font = switch face {{
                case .label:
                    .custom(boldText ? Typography.labelFaceBoldText : Typography.labelFace, size: size, relativeTo: textStyle)
                case .text:
                    .custom(boldText ? Typography.textFaceBoldText : Typography.textFace, size: size, relativeTo: textStyle)
                }}
                #endif
                return tabular ? font.monospacedDigit() : font
            }}
        }}

        #if os(macOS)
""")
    for name, role in entries(tokens["type"]["roles"]):
        size, line, tracking = role["mac"]
        tab = "true" if role.get("tabular") else "false"
        w(f"        static let {name} = Role(face: .{role['face']}, size: {number(size)}, lineHeight: {number(line)}, tracking: {number(tracking)}, tabular: {tab}, textStyle: .{role['textStyle']})\n")
    w("        #else\n")
    for name, role in entries(tokens["type"]["roles"]):
        size, line, tracking = role["iphone"]
        tab = "true" if role.get("tabular") else "false"
        w(f"        static let {name} = Role(face: .{role['face']}, size: {number(size)}, lineHeight: {number(line)}, tracking: {number(tracking)}, tabular: {tab}, textStyle: .{role['textStyle']})\n")
    w("        #endif\n    }\n\n")

    w("    enum Motion {\n")
    for name, d in entries(motion["durations"]):
        if "curve" not in d:
            continue
        c = curves[d["curve"]]
        w(f"        static let {name} = Animation.timingCurve({', '.join(number(x) for x in c)}, duration: {number(d['ms'] / 1000)})\n")
    w("\n        enum Seconds {\n")
    for name, d in entries(motion["durations"]):
        w(f"            static let {name}: TimeInterval = {number(d['ms'] / 1000)}\n")
    w("        }\n\n")
    for group in ("distances", "scales"):
        for name, v in entries(motion[group]):
            w(f"        static let {name}: CGFloat = {number(v['value'])}\n")
    w("    }\n}\n")
    return "".join(out)


def render_kotlin(tokens: dict) -> str:
    colours = entries(tokens["colour"])
    motion = tokens["motion"]
    curves = {k: v["value"] for k, v in entries(motion["curves"])}

    def kcolor(hex_str: str) -> str:
        return "Color(0xFF" + hex_str.lstrip("#").upper() + ")"

    out: list[str] = []
    w = out.append
    w(f"""package app.openstrudel.ui.theme

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Bauspiel: OpenStrudel's Bauhaus design tokens for Android.
 *
 * {BANNER}
 */
@Immutable
data class BauspielPalette(
""")
    for name, _ in colours:
        w(f"    val {name}: Color,\n")
    w(")\n\nobject Bauspiel {\n")
    w(f"    val grid: Dp = {number(tokens['grid']['value'])}.dp\n\n")

    for variant, label in (
        ("light", "LightPalette"),
        ("dark", "DarkPalette"),
        ("lightContrast", "LightContrastPalette"),
        ("darkContrast", "DarkContrastPalette"),
    ):
        fallback = "dark" if variant.startswith("dark") else "light"
        w(f"    val {label} = BauspielPalette(\n")
        for name, c in colours:
            w(f"        {name} = {kcolor(c.get(variant) or c[fallback])},\n")
        w("    )\n\n")

    w("    object Radius {\n")
    for name, r in entries(tokens["radius"]):
        w(f"        val {name}: Dp = {number(r['value'])}.dp\n")
    w("    }\n\n")

    w("    object Line {\n")
    for name, l in entries(tokens["line"]):
        w(f"        val {name}: Dp = {number(l['value'])}.dp\n")
    w("    }\n\n")

    w("    object Size {\n")
    for name, value in entries(tokens["size"]["iphone"]):
        w(f"        val {name}: Dp = {number(value)}.dp\n")
    w("    }\n\n")

    w("""    object Typography {
        enum class Face { Label, Text }

        @Immutable
        data class Role(
            val face: Face,
            val size: TextUnit,
            val lineHeight: TextUnit,
            val trackingRatio: Float,
            val tabular: Boolean,
        )

""")
    for name, role in entries(tokens["type"]["roles"]):
        size, line, tracking = role["iphone"]
        face_enum = "Face.Label" if role["face"] == "label" else "Face.Text"
        tab = "true" if role.get("tabular") else "false"
        w(f"        val {name} = Role({face_enum}, {number(size)}.sp, {number(line)}.sp, {number(tracking)}f, {tab})\n")
    w("    }\n\n")

    w("    object Motion {\n        object Curves {\n")
    for name, val in curves.items():
        w(f"            val {name}: Easing = CubicBezierEasing({', '.join(f'{number(x)}f' for x in val)})\n")
    w("        }\n\n        object Ms {\n")
    for name, d in entries(motion["durations"]):
        w(f"            const val {name}: Int = {int(d['ms'])}\n")
    w("        }\n\n")
    for name, v in entries(motion["distances"]):
        w(f"        val {name}: Dp = {number(v['value'])}.dp\n")
    for name, v in entries(motion["scales"]):
        w(f"        const val {name}: Float = {number(v['value'])}f\n")
    w("    }\n}\n")
    return "".join(out)


def render_css(tokens: dict) -> str:
    colours = entries(tokens["colour"])
    label = tokens["type"]["faces"]["label"]
    motion = tokens["motion"]
    out: list[str] = []
    w = out.append
    w(f"""/* {BANNER}
 * OpenStrudel Bauspiel design tokens for Web UI and embedded pages.
 */

@font-face {{
  font-family: "{label['family']}";
  src: url("/fonts/{label['postscript']}.woff2") format("woff2");
  font-weight: {label['weight']};
  font-style: normal;
  font-display: swap;
}}
@font-face {{
  font-family: "{label['family']}";
  src: url("/fonts/{label['postscriptBoldText']}.woff2") format("woff2");
  font-weight: {label['boldTextWeight']};
  font-style: normal;
  font-display: swap;
}}

:root {{
""")
    for name, c in colours:
        w(f"  --{kebab(name)}: {c['light']};\n")
    for name, c in colours:
        if "lightContrast" in c:
            w(f"  --{kebab(name)}-hc: {c['lightContrast']};\n")
    w("\n")
    for _, r in entries(tokens["radius"]):
        w(f"  --{r['css']}: {number(r['value'])}px;\n")
    w(f"  --grid: {number(tokens['grid']['value'])}px;\n\n")
    for name, l in entries(tokens["line"]):
        w(f"  --line-{kebab(name)}: {number(l['value'])}px;\n")
    w("\n")
    for face in ("label", "text"):
        f = tokens["type"]["faces"][face]
        w(f"  --{f['css']}: {f['stack']};\n")
    for _, role in entries(tokens["type"]["roles"]):
        size, line, tracking = role["desktop"]
        face = tokens["type"]["faces"][role["face"]]
        w(f"  --{role['css']}: {face['weight']} {number(size / 16)}rem/{number(line / size)} var(--{face['css']});\n")
        w(f"  --{role['css']}-tracking: {number(tracking)}em;\n")
    w("\n")
    for name, c in entries(motion["curves"]):
        w(f"  --{c['css']}: cubic-bezier({', '.join(number(x) for x in c['value'])});\n")
    for name, d in entries(motion["durations"]):
        w(f"  --{d['css']}: {number(d['ms'])}ms;\n")
    for group in ("distances", "scales"):
        for name, v in entries(motion[group]):
            unit = "px" if group == "distances" else ""
            w(f"  --{kebab(name)}: {number(v['value'])}{unit};\n")
    w("}\n\n@media (prefers-color-scheme: dark) {\n  :root {\n")
    for name, c in colours:
        w(f"    --{kebab(name)}: {c['dark']};\n")
    for name, c in colours:
        if "darkContrast" in c:
            w(f"    --{kebab(name)}-hc: {c['darkContrast']};\n")
    w("  }\n}\n\n@media (prefers-contrast: more) {\n  :root {\n")
    for name, c in colours:
        if "lightContrast" in c:
            w(f"    --{kebab(name)}: var(--{kebab(name)}-hc);\n")
    w("  }\n}\n")
    return "".join(out)


def render_colorsets(tokens: dict) -> list[tuple[pathlib.Path, str]]:
    c = tokens["colour"]
    specs = {
        "CanvasColor":     (c["page"]["light"], c["page"]["dark"], "#FFFFFF", "#0C0C0C"),
        "TileColor":       (c["soft"]["light"], "#262522", c["soft"]["light"], "#262522"),
        "SurfaceColor":    (c["soft2"]["light"], c["soft"]["dark"], c["soft3"]["light"], c["soft2"]["dark"]),
        "UserBubbleColor": (c["ink"]["light"], c["ink"]["dark"], "#000000", "#FFFFFF"),
        "SeparatorColor":  (c["edge"]["light"], c["edge"]["dark"], c["edge"]["lightContrast"], c["edge"]["darkContrast"]),
        "AccentColor":     (c["ink"]["light"], c["ink"]["dark"], "#000000", "#FFFFFF"),
        "AccentText":      (c["ink"]["light"], c["ink"]["dark"], "#000000", "#FFFFFF"),
        "SecondaryText":   (c["grey"]["light"], c["grey"]["dark"], c["grey"]["lightContrast"], c["grey"]["darkContrast"]),
        "FaintText":       (c["grey"]["light"], c["grey"]["dark"], c["grey"]["lightContrast"], c["grey"]["darkContrast"]),
        "SignalColor":     (c["blue"]["light"], c["blue"]["dark"], c["blue"]["lightContrast"], c["blue"]["darkContrast"]),
        "SignalText":      (c["blue"]["light"], "#7FA2F2", c["blue"]["lightContrast"], "#9BB7F8"),
        "WarningText":     ("#9E6200", c["yellow"]["dark"], "#734700", "#FFE066"),
        "DestructiveText": ("#C42E1C", "#FF6B57", "#991F11", "#FF8F80"),
    }
    return [(ASSETS_DIR / f"{name}.colorset" / "Contents.json", make_colorset(*vals)) for name, vals in specs.items()]


def main() -> int:
    tokens = json.loads(TOKENS.read_text())
    check = "--check" in sys.argv
    targets: list[tuple[pathlib.Path, str]] = [
        (SWIFT_OUT, render_swift(tokens)),
        (KOTLIN_OUT, render_kotlin(tokens)),
        (CSS_OUT, render_css(tokens)),
        *render_colorsets(tokens),
    ]
    stale = []
    for path, rendered in targets:
        current = path.read_text() if path.exists() else None
        if current == rendered:
            continue
        if check:
            stale.append(path.relative_to(ROOT))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(rendered)
            print(f"wrote {path.relative_to(ROOT)}")

    if stale:
        print("These files no longer match design/tokens.json:", file=sys.stderr)
        for p in stale:
            print(f"  {p}", file=sys.stderr)
        return 1
    if check:
        print("Every platform matches design/tokens.json.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
