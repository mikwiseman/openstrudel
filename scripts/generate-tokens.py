#!/usr/bin/env python3
"""Generate OpenStrudel WAI Design System 0.3 tokens across Swift (iOS+macOS), Android Kotlin, Web CSS, and Xcode colorsets."""
from __future__ import annotations

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
TOKENS = ROOT / "design" / "tokens.json"
SWIFT_OUT = ROOT / "native/OpenStrudel/Sources/WAITokens.swift"
KOTLIN_OUT = ROOT / "native/Android/app/src/main/java/app/openstrudel/ui/theme/WaiTokens.kt"
CSS_OUT = ROOT / "public/wai-tokens.css"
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


def swift_weight(weight: int) -> str:
    return {400: ".regular", 500: ".medium", 600: ".semibold", 700: ".bold"}.get(weight, ".regular")


def kotlin_weight(weight: int) -> str:
    return {400: "FontWeight.Normal", 500: "FontWeight.Medium", 600: "FontWeight.SemiBold", 700: "FontWeight.Bold"}.get(weight, "FontWeight.Normal")


def render_swift(tokens: dict) -> str:
    colours = entries(tokens["colour"])
    motion = tokens["motion"]
    curves = {k: v["value"] for k, v in entries(motion["curves"])}
    sh = tokens["shadowApp"]

    out: list[str] = []
    w = out.append
    w(f"""import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// WAI Design System {tokens['version']} tokens for OpenStrudel across iOS and macOS.
/// White canvas (#ffffff), soft paper (#f0f0f0), ink (#191919), Onest typeface,
/// Clonk pill controls with 1 pt rings and soft shadows, and three WAI direction colors.
///
/// {BANNER}
enum WAI {{
    static let version = "{tokens['version']}"
    static let grid: CGFloat = {number(tokens['grid']['value'])}

    enum Palette {{
""")
    for name, _ in colours:
        w(f"        static let {name} = PlatformPalette.color(for: PlatformPalette.{name})\n")
    w("""        static let hair = ink.opacity(0.12)
        static let hairSoft = ink.opacity(0.07)
        static let hairStrong = ink.opacity(0.18)
        static let ring = ink.opacity(0.10)
        static let ringSoft = ink.opacity(0.06)
        static let onDark2 = onDark.opacity(0.60)
    }

    enum PlatformPalette {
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

    w("    enum Space {\n")
    for name, value in entries(tokens["space"]):
        w(f"        static let {name}: CGFloat = {number(value)}\n")
    w("    }\n\n")

    w("    enum Radius {\n")
    for name, r in entries(tokens["radius"]):
        w(f"        static let {name}: CGFloat = {number(r['value'])}\n")
    w("    }\n\n")

    w("    enum Control {\n        #if os(macOS)\n")
    for name, value in entries(tokens["control"]["mac"]):
        w(f"        static let {name}: CGFloat = {number(value)}\n")
    w("        #else\n")
    for name, value in entries(tokens["control"]["iphone"]):
        w(f"        static let {name}: CGFloat = {number(value)}\n")
    w("        #endif\n    }\n\n")

    w(f"""    struct Shadow: Sendable {{
        let opacity: Double
        let radius: CGFloat
        let y: CGFloat
    }}

    enum Shadows {{
        static let control = Shadow(opacity: {number(sh['control']['opacity'])}, radius: {number(sh['control']['radius'])}, y: {number(sh['control']['y'])})
        static let sheet = Shadow(opacity: {number(sh['sheet']['opacity'])}, radius: {number(sh['sheet']['radius'])}, y: {number(sh['sheet']['y'])})
        static let card = Shadow(opacity: {number(sh['card']['opacity'])}, radius: {number(sh['card']['radius'])}, y: {number(sh['card']['y'])})
        static let ringOpacity: Double = {number(sh['ringOpacity'])}
        static let ringSoftOpacity: Double = {number(sh['ringSoftOpacity'])}
    }}

    enum Typography {{
        static let family = "{tokens['type']['family']}"

        static func font(_ size: CGFloat, weight: Font.Weight = .regular, relativeTo style: Font.TextStyle? = nil) -> Font {{
            #if os(macOS)
            return .custom(family, size: size).weight(weight)
            #else
            if let style {{
                return .custom(family, size: size, relativeTo: style).weight(weight)
            }}
            return .custom(family, size: size).weight(weight)
            #endif
        }}

        struct Role: Sendable {{
            let weight: Font.Weight
            let size: CGFloat
            let lineHeight: CGFloat
            let tracking: CGFloat
            let tabular: Bool
            let textStyle: Font.TextStyle

            func font(boldText: Bool = false) -> Font {{
                let resolved: Font.Weight = switch weight {{
                case .regular where boldText: .medium
                case .medium where boldText: .semibold
                default: weight
                }}
                let base = Typography.font(size, weight: resolved, relativeTo: textStyle)
                return tabular ? base.monospacedDigit() : base
            }}
        }}

        #if os(macOS)
""")
    for name, role in entries(tokens["type"]["roles"]):
        size, line, tracking = role["mac"]
        tab = "true" if role.get("tabular") else "false"
        w(f"        static let {name} = Role(weight: {swift_weight(role['weight'])}, size: {number(size)}, lineHeight: {number(line)}, tracking: {number(tracking)}, tabular: {tab}, textStyle: .{role['textStyle']})\n")
    w("        #else\n")
    for name, role in entries(tokens["type"]["roles"]):
        size, line, tracking = role["iphone"]
        tab = "true" if role.get("tabular") else "false"
        w(f"        static let {name} = Role(weight: {swift_weight(role['weight'])}, size: {number(size)}, lineHeight: {number(line)}, tracking: {number(tracking)}, tabular: {tab}, textStyle: .{role['textStyle']})\n")
    w("        #endif\n    }\n\n")

    w("    enum Motion {\n")
    for name, d in entries(motion["durations"]):
        c = curves[d["curve"]]
        w(f"        static let {name} = Animation.timingCurve({', '.join(number(x) for x in c)}, duration: {number(d['ms'] / 1000)})\n")
    w("\n        enum Seconds {\n")
    for name, d in entries(motion["durations"]):
        w(f"            static let {name}: TimeInterval = {number(d['ms'] / 1000)}\n")
    w("        }\n    }\n}\n\n")

    w("""/// WAI Horizon: gentle single-color wash from an edge into the canvas.
/// Max one top and one bottom per screen; never mixes peach + pink.
struct WAIHorizon: View {
    enum Tone { case school, adult, paper }
    enum Edge { case top, bottom }
    let tone: Tone
    var edge: Edge = .top
    var height: CGFloat = 0.55

    private var color: Color {
        switch tone {
        case .school: WAI.Palette.school.opacity(0.45)
        case .adult: WAI.Palette.adult.opacity(0.38)
        case .paper: WAI.Palette.paper
        }
    }

    var body: some View {
        GeometryReader { geo in
            LinearGradient(
                stops: [
                    .init(color: color, location: 0),
                    .init(color: color.opacity(0.36), location: 0.45),
                    .init(color: color.opacity(0), location: 1),
                ],
                startPoint: edge == .top ? .top : .bottom,
                endPoint: edge == .top ? .bottom : .top
            )
            .frame(height: geo.size.height * height)
            .frame(maxHeight: .infinity, alignment: edge == .top ? .top : .bottom)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// WAI Halo: soft single-color spot behind one focal hero element. Max one per screen.
struct WAIHalo: View {
    enum Tone { case school, adult, paper }
    let tone: Tone
    var spread: CGFloat = 0.42

    private var color: Color {
        switch tone {
        case .school: WAI.Palette.school.opacity(0.65)
        case .adult: WAI.Palette.adult.opacity(0.55)
        case .paper: WAI.Palette.paper
        }
    }

    var body: some View {
        GeometryReader { geo in
            EllipticalGradient(
                stops: [
                    .init(color: color, location: 0),
                    .init(color: color.opacity(0.42), location: 0.55),
                    .init(color: color.opacity(0), location: 1),
                ],
                center: .center,
                startRadiusFraction: 0,
                endRadiusFraction: 0.5
            )
            .frame(width: geo.size.width * (1 + 2 * spread), height: geo.size.height * (1 + 2 * spread))
            .position(x: geo.size.width / 2, y: geo.size.height / 2)
            .blur(radius: 22)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// Official OpenStrudel Lenses mark from WAI Design System 0.3 (openstrudel.svg / openstrudel-reverse.svg).
struct OpenStrudelLensesMark: View {
    @Environment(\\.colorScheme) private var scheme
    var size: CGFloat
    var plated: Bool = true

    var body: some View {
        let dark = scheme == .dark
        let plateColor = dark ? Color(red: 25/255, green: 25/255, blue: 25/255) : Color(red: 240/255, green: 240/255, blue: 240/255)
        let lensColor = dark ? Color(red: 240/255, green: 240/255, blue: 240/255) : Color(red: 25/255, green: 25/255, blue: 25/255)
        let coreColor = dark ? Color(red: 25/255, green: 25/255, blue: 25/255) : Color.white
        let bar1 = lensColor
        let bar2 = Color(red: 250/255, green: 197/255, blue: 129/255)
        let bar3 = Color(red: 237/255, green: 157/255, blue: 196/255)

        Canvas { context, canvasSize in
            let s = min(canvasSize.width, canvasSize.height) / 1024.0
            context.scaleBy(x: s, y: s)
            if plated {
                let plate = Path(roundedRect: CGRect(x: 0, y: 0, width: 1024, height: 1024), cornerRadius: 235.52, style: .continuous)
                context.fill(plate, with: .color(plateColor))
            }
            context.translateBy(x: 512, y: 512)
            for deg in [0.0, 60.0, 120.0] {
                var c = context
                c.rotate(by: .degrees(deg))
                let ellipse = Path(ellipseIn: CGRect(x: -149.2, y: -423.53, width: 298.4, height: 847.06))
                c.fill(ellipse, with: .color(lensColor))
            }
            let core = Path(roundedRect: CGRect(x: -168.45, y: -168.45, width: 336.9, height: 336.9), cornerRadius: 101.07, style: .continuous)
            context.fill(core, with: .color(coreColor))

            let r1 = Path(roundedRect: CGRect(x: -90.96, y: -85.91, width: 181.92, height: 34.36), cornerRadius: 17.18)
            let r2 = Path(roundedRect: CGRect(x: -90.96, y: -17.18, width: 181.92, height: 34.36), cornerRadius: 17.18)
            let r3 = Path(roundedRect: CGRect(x: -90.96, y: 51.55, width: 181.92, height: 34.36), cornerRadius: 17.18)
            context.fill(r1, with: .color(bar1))
            context.fill(r2, with: .color(bar2))
            context.fill(r3, with: .color(bar3))
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
""")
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * WAI Design System {tokens['version']} tokens for OpenStrudel Android.
 *
 * {BANNER}
 */
@Immutable
data class WaiPalette(
""")
    for name, _ in colours:
        w(f"    val {name}: Color,\n")
    w(") {\n")
    w("    val hair: Color get() = ink.copy(alpha = 0.12f)\n")
    w("    val hairSoft: Color get() = ink.copy(alpha = 0.07f)\n")
    w("    val ring: Color get() = ink.copy(alpha = 0.10f)\n")
    w("    val ringSoft: Color get() = ink.copy(alpha = 0.06f)\n")
    w("}\n\nobject Wai {\n")
    w(f"    const val version: String = \"{tokens['version']}\"\n")
    w(f"    val grid: Dp = {number(tokens['grid']['value'])}.dp\n\n")

    for variant, label in (
        ("light", "LightPalette"),
        ("dark", "DarkPalette"),
        ("lightContrast", "LightContrastPalette"),
        ("darkContrast", "DarkContrastPalette"),
    ):
        fallback = "dark" if variant.startswith("dark") else "light"
        w(f"    val {label} = WaiPalette(\n")
        for name, c in colours:
            w(f"        {name} = {kcolor(c.get(variant) or c[fallback])},\n")
        w("    )\n\n")

    w("    object Space {\n")
    for name, value in entries(tokens["space"]):
        w(f"        val {name}: Dp = {number(value)}.dp\n")
    w("    }\n\n")

    w("    object Radius {\n")
    for name, r in entries(tokens["radius"]):
        w(f"        val {name}: Dp = {number(r['value'])}.dp\n")
    w("    }\n\n")

    w("    object Control {\n")
    for name, value in entries(tokens["control"]["iphone"]):
        w(f"        val {name}: Dp = {number(value)}.dp\n")
    w("    }\n\n")

    w("""    object Typography {
        @Immutable
        data class Role(
            val weight: FontWeight,
            val size: TextUnit,
            val lineHeight: TextUnit,
            val trackingRatio: Float,
            val tabular: Boolean,
        )

""")
    for name, role in entries(tokens["type"]["roles"]):
        size, line, tracking = role["iphone"]
        tab = "true" if role.get("tabular") else "false"
        w(f"        val {name} = Role({kotlin_weight(role['weight'])}, {number(size)}.sp, {number(line)}.sp, {number(tracking)}f, {tab})\n")
    w("    }\n\n")

    w("    object Motion {\n        object Curves {\n")
    for name, val in curves.items():
        w(f"            val {name}: Easing = CubicBezierEasing({', '.join(f'{number(x)}f' for x in val)})\n")
    w("        }\n\n        object Ms {\n")
    for name, d in entries(motion["durations"]):
        w(f"            const val {name}: Int = {int(d['ms'])}\n")
    w("        }\n    }\n}\n")
    return "".join(out)


def render_css(tokens: dict) -> str:
    colours = entries(tokens["colour"])
    motion = tokens["motion"]
    out: list[str] = []
    w = out.append
    w(f"""/* {BANNER}
 * OpenStrudel — WAI Design System {tokens['version']} tokens & Onest font declarations.
 */

@font-face {{
  font-family: "Onest";
  font-style: normal;
  font-weight: 600 900;
  font-display: swap;
  src: url("/fonts/Onest-Variable.ttf") format("truetype");
}}
@font-face {{
  font-family: "Onest";
  font-style: normal;
  font-weight: 400 500;
  font-display: swap;
  src: url("/fonts/Onest-cyrillic-ext.woff2") format("woff2");
  unicode-range: U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F;
}}
@font-face {{
  font-family: "Onest";
  font-style: normal;
  font-weight: 400 500;
  font-display: swap;
  src: url("/fonts/Onest-cyrillic.woff2") format("woff2");
  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;
}}
@font-face {{
  font-family: "Onest";
  font-style: normal;
  font-weight: 400 500;
  font-display: swap;
  src: url("/fonts/Onest-math.woff2") format("woff2");
  unicode-range: U+0302-0303, U+0305, U+0307-0308, U+0310, U+0312, U+0315, U+031A, U+0326-0327, U+032C, U+032F-0330, U+0332-0333, U+0338, U+033A, U+0346, U+034D, U+0391-03A1, U+03A3-03A9, U+03B1-03C9, U+03D1, U+03D5-03D6, U+03F0-03F1, U+03F4-03F5, U+2016-2017, U+2034-2038, U+203C, U+2040, U+2043, U+2047, U+2050, U+2057, U+205F, U+2070-2071, U+2074-209F, U+20D0-20DC, U+20E1, U+20E5-20EF, U+2100-2112, U+2114-2115, U+2117-2121, U+2123-214F, U+2190, U+2192, U+2194-21AE, U+21B0-21E5, U+21F1-21F2, U+21F4-2211, U+2213-2214, U+2216-22FF, U+2308-230B, U+2310, U+2319, U+231C-2321, U+2336-237A, U+237C, U+2395, U+239B-23B7, U+23D0, U+23DC-23E1, U+2474-2475, U+25AF, U+25B3, U+25B7, U+25BD, U+25C1, U+25CA, U+25CC, U+25FB, U+266D-266F, U+27C0-27FF, U+2900-2AFF, U+2B0E-2B11, U+2B30-2B4C, U+2BFE, U+3030, U+FF5B, U+FF5D, U+1D400-1D7FF, U+1EE00-1EEFF;
}}
@font-face {{
  font-family: "Onest";
  font-style: normal;
  font-weight: 400 500;
  font-display: swap;
  src: url("/fonts/Onest-symbols.woff2") format("woff2");
  unicode-range: U+0001-000C, U+000E-001F, U+007F-009F, U+20DD-20E0, U+20E2-20E4, U+2150-218F, U+2190, U+2192, U+2194-2199, U+21AF, U+21E6-21F0, U+21F3, U+2218-2219, U+2299, U+22C4-22C6, U+2300-243F, U+2440-244A, U+2460-24FF, U+25A0-27BF, U+2800-28FF, U+2921-2922, U+2981, U+29BF, U+29EB, U+2B00-2BFF, U+4DC0-4DFF, U+FFF9-FFFB, U+10140-1018E, U+10190-1019C, U+101A0, U+101D0-101FD, U+102E0-102FB, U+10E60-10E7E, U+1D2C0-1D2D3, U+1D2E0-1D37F, U+1F000-1F0FF, U+1F100-1F1AE, U+1F1E6-1F1FF, U+1F30D-1F30F, U+1F315, U+1F31C, U+1F31E, U+1F320-1F32C, U+1F336, U+1F378, U+1F37D, U+1F382, U+1F393-1F39F, U+1F3A7-1F3A8, U+1F3AC-1F3AF, U+1F3C2, U+1F3C4-1F3C6, U+1F3CA-1F3CE, U+1F3D4-1F3E0, U+1F3ED, U+1F3F1-1F3F3, U+1F3F5-1F3F7, U+1F408, U+1F415, U+1F41F, U+1F426, U+1F43F, U+1F441-1F442, U+1F444, U+1F446-1F449, U+1F44C-1F44E, U+1F453, U+1F46A, U+1F47D, U+1F4A3, U+1F4B0, U+1F4B3, U+1F4B9, U+1F4BB, U+1F4BF, U+1F4C8-1F4CB, U+1F4D6, U+1F4DA, U+1F4DF, U+1F4E3-1F4E6, U+1F4EA-1F4ED, U+1F4F7, U+1F4F9-1F4FB, U+1F4FD-1F4FE, U+1F503, U+1F507-1F50B, U+1F50D, U+1F512-1F513, U+1F53E-1F54A, U+1F54F-1F5FA, U+1F610, U+1F650-1F67F, U+1F687, U+1F68D, U+1F691, U+1F694, U+1F698, U+1F6AD, U+1F6B2, U+1F6B9-1F6BA, U+1F6BC, U+1F6C6-1F6CF, U+1F6D3-1F6D7, U+1F6E0-1F6EA, U+1F6F0-1F6F3, U+1F6F7-1F6FC, U+1F700-1F80B, U+1F810-1F847, U+1F850-1F859, U+1F860-1F887, U+1F890-1F8AD, U+1F8B0-1F8BB, U+1F8C0-1F8C1, U+1F8D0-1F8D8, U+1F900-1F90B, U+1F93B, U+1F946, U+1F984, U+1F996, U+1F9E9, U+1FA00-1FA6F, U+1FA70-1FA7C, U+1FA80-1FAC6, U+1FAC8, U+1FACC-1FADD, U+1FADF-1FAEB, U+1FAEF-1FAFA, U+1FB00-1FBFF;
}}
@font-face {{
  font-family: "Onest";
  font-style: normal;
  font-weight: 400 500;
  font-display: swap;
  src: url("/fonts/Onest-vietnamese.woff2") format("woff2");
  unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;
}}
@font-face {{
  font-family: "Onest";
  font-style: normal;
  font-weight: 400 500;
  font-display: swap;
  src: url("/fonts/Onest-latin-ext.woff2") format("woff2");
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}}
@font-face {{
  font-family: "Onest";
  font-style: normal;
  font-weight: 400 500;
  font-display: swap;
  src: url("/fonts/Onest-latin.woff2") format("woff2");
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}}

:root {{
""")
    for name, c in colours:
        w(f"  --{kebab(name)}: {c['light']};\n")
    for name, c in colours:
        if "lightContrast" in c:
            w(f"  --{kebab(name)}-hc: {c['lightContrast']};\n")
    w("""
  --ink-07: rgba(25, 25, 25, .07);
  --ink-14: rgba(25, 25, 25, .14);
  --ink-40: rgba(25, 25, 25, .40);
  --ink-60: rgba(25, 25, 25, .60);
  --ink-70: rgba(25, 25, 25, .70);
  --on-dark-2: rgba(240, 240, 240, .62);
  --hair: rgba(25, 25, 25, .12);
  --hair-soft: rgba(25, 25, 25, .07);
  --hair-strong: rgba(25, 25, 25, .18);

  /* Clonk rings and soft offset shadows */
  --ring: 0 0 0 1px rgba(25, 25, 25, .10);
  --ring-soft: 0 0 0 1px rgba(25, 25, 25, .06);
  --ring-on-dark: 0 0 0 1px rgba(255, 255, 255, .14);
  --shadow-control: 0 1px 2px rgba(25, 25, 25, .06), 0 10px 24px -12px rgba(25, 25, 25, .28);
  --shadow-control-hover: 0 1px 2px rgba(25, 25, 25, .06), 0 14px 30px -12px rgba(25, 25, 25, .34);
  --shadow-dark-control: 0 12px 28px -14px rgba(25, 25, 25, .62), inset 0 1px 0 rgba(255, 255, 255, .12);
  --shadow-sheet: 0 1px 2px rgba(25, 25, 25, .04), 0 12px 28px -12px rgba(25, 25, 25, .14);
  --shadow-card: 0 1px 2px rgba(25, 25, 25, .04), 0 30px 70px -38px rgba(25, 25, 25, .32);
  --shadow-window: 0 42px 64px -26px rgba(25, 25, 25, .10), 0 4px 12px -4px rgba(25, 25, 25, .045);

  /* WAI Light */
  --glow-school: rgba(250, 197, 129, .55);
  --glow-school-soft: rgba(250, 197, 129, .25);
  --glow-adult: rgba(237, 157, 196, .45);
  --glow-adult-soft: rgba(237, 157, 196, .22);
  --glow-blur: 20px;
  --glow-drift: 18s;

  /* Space */
""")
    for name, value in entries(tokens["space"]):
        w(f"  --{kebab(name)}: {number(value)}px;\n")
    w(f"  --grid: {number(tokens['grid']['value'])}px;\n\n  /* Radii */\n")
    for _, r in entries(tokens["radius"]):
        w(f"  --{r['css']}: {number(r['value'])}px;\n")
    w("""
  /* Controls */
  --control-s: 36px;
  --control: 44px;
  --control-l: 52px;
  --control-xl: 60px;

  /* Typography */
""")
    w(f"  --font-ui: \"{tokens['type']['family']}\";\n")
    w(f"  --font-sans: {tokens['type']['stack']};\n")
    w(f"  --font-mono: {tokens['type']['monoStack']};\n")
    w("  --weight-regular: 400;\n  --weight-medium: 500;\n  --weight-bold: 700;\n")
    for _, role in entries(tokens["type"]["roles"]):
        size, line, tracking = role["desktop"]
        w(f"  --{role['css']}: {role['weight']} {number(size / 16)}rem/{number(line / size)} var(--font-sans);\n")
        w(f"  --{role['css']}-tracking: {number(tracking)}em;\n")
    w("\n  /* Motion */\n")
    for _, c in entries(motion["curves"]):
        w(f"  --{c['css']}: cubic-bezier({', '.join(number(x) for x in c['value'])});\n")
    for _, d in entries(motion["durations"]):
        w(f"  --{d['css']}: {number(d['ms'])}ms;\n")
    w("}\n\n@media (prefers-color-scheme: dark) {\n  :root {\n")
    for name, c in colours:
        w(f"    --{kebab(name)}: {c['dark']};\n")
    for name, c in colours:
        if "darkContrast" in c:
            w(f"    --{kebab(name)}-hc: {c['darkContrast']};\n")
    w("""    --ink-07: rgba(240, 240, 240, .08);
    --ink-14: rgba(240, 240, 240, .16);
    --ink-40: rgba(240, 240, 240, .42);
    --ink-60: rgba(240, 240, 240, .62);
    --ink-70: rgba(240, 240, 240, .72);
    --on-dark-2: rgba(25, 25, 25, .64);
    --hair: rgba(240, 240, 240, .14);
    --hair-soft: rgba(240, 240, 240, .08);
    --hair-strong: rgba(240, 240, 240, .22);
    --ring: 0 0 0 1px rgba(240, 240, 240, .14);
    --ring-soft: 0 0 0 1px rgba(240, 240, 240, .08);
    --shadow-control: 0 1px 2px rgba(0, 0, 0, .28), 0 10px 24px -12px rgba(0, 0, 0, .55);
    --shadow-control-hover: 0 1px 2px rgba(0, 0, 0, .32), 0 14px 30px -12px rgba(0, 0, 0, .65);
    --shadow-dark-control: 0 12px 28px -14px rgba(0, 0, 0, .65);
    --shadow-sheet: 0 1px 2px rgba(0, 0, 0, .25), 0 12px 28px -12px rgba(0, 0, 0, .5);
    --shadow-card: 0 1px 2px rgba(0, 0, 0, .25), 0 28px 60px -36px rgba(0, 0, 0, .6);
    --glow-school: rgba(250, 197, 129, .24);
    --glow-adult: rgba(237, 157, 196, .22);
  }
}

@media (prefers-contrast: more) {
  :root {
""")
    for name, c in colours:
        if "lightContrast" in c:
            w(f"    --{kebab(name)}: var(--{kebab(name)}-hc);\n")
    w("""    --ring: 0 0 0 1px var(--edge);
    --ring-soft: 0 0 0 1px var(--edge);
  }
}

@media (prefers-reduced-motion: reduce) {
  :root {
    --dur-1: 0ms;
    --dur-2: 0ms;
    --dur-3: 0ms;
    --dur-press: 0ms;
    --dur-pop: 0ms;
  }
}
""")
    return "".join(out)


def render_colorsets(tokens: dict) -> list[tuple[pathlib.Path, str]]:
    c = tokens["colour"]
    specs = {
        "CanvasColor":     (c["canvas"]["light"], c["canvas"]["dark"], "#FFFFFF", "#0A0A0A"),
        "TileColor":       (c["card"]["light"], c["card"]["dark"], "#FAFAFA", "#1C1C1C"),
        "SurfaceColor":    (c["paper"]["light"], c["paper"]["dark"], "#E6E6E4", "#292927"),
        "UserBubbleColor": (c["dark"]["light"], c["dark"]["dark"], "#000000", "#FFFFFF"),
        "SeparatorColor":  (c["edge"]["light"], c["edge"]["dark"], c["edge"]["lightContrast"], c["edge"]["darkContrast"]),
        "AccentColor":     (c["ink"]["light"], c["ink"]["dark"], "#000000", "#FFFFFF"),
        "AccentText":      (c["ink"]["light"], c["ink"]["dark"], "#000000", "#FFFFFF"),
        "SecondaryText":   (c["ink2"]["light"], c["ink2"]["dark"], c["ink2"]["lightContrast"], c["ink2"]["darkContrast"]),
        "FaintText":       (c["ink3"]["light"], c["ink3"]["dark"], c["ink3"]["lightContrast"], c["ink3"]["darkContrast"]),
        "SignalColor":     (c["blue"]["light"], c["blue"]["dark"], c["blue"]["lightContrast"], c["blue"]["darkContrast"]),
        "SignalText":      (c["blue"]["light"], c["blue"]["dark"], c["blue"]["lightContrast"], c["blue"]["darkContrast"]),
        "WarningText":     (c["schoolInk"]["light"], c["schoolInk"]["dark"], c["schoolInk"]["lightContrast"], c["schoolInk"]["darkContrast"]),
        "DestructiveText": (c["red"]["light"], c["red"]["dark"], c["red"]["lightContrast"], c["red"]["darkContrast"]),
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
