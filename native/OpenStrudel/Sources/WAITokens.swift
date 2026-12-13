import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// WAI Design System 0.3.0 tokens for OpenStrudel across iOS and macOS.
/// White canvas (#ffffff), soft paper (#f0f0f0), ink (#191919), Onest typeface,
/// Clonk pill controls with 1 pt rings and soft shadows, and three WAI direction colors.
///
/// Generated from design/tokens.json by scripts/generate-tokens.py. Do not edit.
enum WAI {
    static let version = "0.3.0"
    static let grid: CGFloat = 4

    enum Palette {
        static let canvas = PlatformPalette.color(for: PlatformPalette.canvas)
        static let card = PlatformPalette.color(for: PlatformPalette.card)
        static let paper = PlatformPalette.color(for: PlatformPalette.paper)
        static let tile = PlatformPalette.color(for: PlatformPalette.tile)
        static let tilePressed = PlatformPalette.color(for: PlatformPalette.tilePressed)
        static let dark = PlatformPalette.color(for: PlatformPalette.dark)
        static let dark2 = PlatformPalette.color(for: PlatformPalette.dark2)
        static let ink = PlatformPalette.color(for: PlatformPalette.ink)
        static let ink2 = PlatformPalette.color(for: PlatformPalette.ink2)
        static let ink3 = PlatformPalette.color(for: PlatformPalette.ink3)
        static let grey500 = PlatformPalette.color(for: PlatformPalette.grey500)
        static let onDark = PlatformPalette.color(for: PlatformPalette.onDark)
        static let edge = PlatformPalette.color(for: PlatformPalette.edge)
        static let school = PlatformPalette.color(for: PlatformPalette.school)
        static let schoolTint = PlatformPalette.color(for: PlatformPalette.schoolTint)
        static let schoolInk = PlatformPalette.color(for: PlatformPalette.schoolInk)
        static let adult = PlatformPalette.color(for: PlatformPalette.adult)
        static let adultTint = PlatformPalette.color(for: PlatformPalette.adultTint)
        static let adultInk = PlatformPalette.color(for: PlatformPalette.adultInk)
        static let dev = PlatformPalette.color(for: PlatformPalette.dev)
        static let devTint = PlatformPalette.color(for: PlatformPalette.devTint)
        static let devInk = PlatformPalette.color(for: PlatformPalette.devInk)
        static let red = PlatformPalette.color(for: PlatformPalette.red)
        static let redTint = PlatformPalette.color(for: PlatformPalette.redTint)
        static let green = PlatformPalette.color(for: PlatformPalette.green)
        static let greenTint = PlatformPalette.color(for: PlatformPalette.greenTint)
        static let blue = PlatformPalette.color(for: PlatformPalette.blue)
        static let blueTint = PlatformPalette.color(for: PlatformPalette.blueTint)
        static let hair = ink.opacity(0.12)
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

        static var canvas: NativeColor { swatch(0xFFFFFF, dark: 0x111111) }
        static var card: NativeColor { swatch(0xFAFAFA, dark: 0x191919) }
        static var paper: NativeColor { swatch(0xF0F0F0, dark: 0x222222) }
        static var tile: NativeColor { swatch(0xECEEED, dark: 0x2C2C2B) }
        static var tilePressed: NativeColor { swatch(0xE2E4E3, dark: 0x363635) }
        static var dark: NativeColor { swatch(0x191919, dark: 0xF0F0F0) }
        static var dark2: NativeColor { swatch(0x0F0F0F, dark: 0xFFFFFF) }
        static var ink: NativeColor { swatch(0x191919, dark: 0xF0F0F0, lightContrast: 0x000000, darkContrast: 0xFFFFFF) }
        static var ink2: NativeColor { swatch(0x5B5B5B, dark: 0xB2B2B0, lightContrast: 0x3B3B3B, darkContrast: 0xD4D4D2) }
        static var ink3: NativeColor { swatch(0x8D8D8D, dark: 0x8A8A88, lightContrast: 0x595959, darkContrast: 0xB5B5B3) }
        static var grey500: NativeColor { swatch(0x737373, dark: 0x9E9E9C, lightContrast: 0x4D4D4D, darkContrast: 0xC4C4C2) }
        static var onDark: NativeColor { swatch(0xF0F0F0, dark: 0x191919, lightContrast: 0xFFFFFF, darkContrast: 0x000000) }
        static var edge: NativeColor { swatch(0xD9D9D7, dark: 0x383836, lightContrast: 0x737373, darkContrast: 0x8A8A88) }
        static var school: NativeColor { swatch(0xFAC581, dark: 0xFAC581) }
        static var schoolTint: NativeColor { swatch(0xFDEBD6, dark: 0x3B2D1C) }
        static var schoolInk: NativeColor { swatch(0x8A5A1B, dark: 0xFAC581, lightContrast: 0x69420D, darkContrast: 0xFFD9A6) }
        static var adult: NativeColor { swatch(0xED9DC4, dark: 0xED9DC4) }
        static var adultTint: NativeColor { swatch(0xF9E3EE, dark: 0x3B2230) }
        static var adultInk: NativeColor { swatch(0x9A4A7A, dark: 0xED9DC4, lightContrast: 0x76315B, darkContrast: 0xF8C2DD) }
        static var dev: NativeColor { swatch(0x191919, dark: 0xF0F0F0) }
        static var devTint: NativeColor { swatch(0xE6E6E4, dark: 0x292927) }
        static var devInk: NativeColor { swatch(0x191919, dark: 0xF0F0F0) }
        static var red: NativeColor { swatch(0xD93829, dark: 0xF25C4D, lightContrast: 0xB02518, darkContrast: 0xFF7A6D) }
        static var redTint: NativeColor { swatch(0xFCECEB, dark: 0x3D1F1D) }
        static var green: NativeColor { swatch(0x1F7A4C, dark: 0x4CC38A, lightContrast: 0x145B37, darkContrast: 0x72D9A7) }
        static var greenTint: NativeColor { swatch(0xE8F5EE, dark: 0x1B3326) }
        static var blue: NativeColor { swatch(0x2456C8, dark: 0x6E9BFF, lightContrast: 0x183FA0, darkContrast: 0x95B6FF) }
        static var blueTint: NativeColor { swatch(0xEAF0FC, dark: 0x1C2944) }
    }

    enum Space {
        static let s1: CGFloat = 4
        static let s2: CGFloat = 8
        static let s3: CGFloat = 12
        static let s4: CGFloat = 16
        static let s5: CGFloat = 24
        static let s6: CGFloat = 32
        static let s7: CGFloat = 48
        static let s8: CGFloat = 64
        static let s9: CGFloat = 96
        static let s10: CGFloat = 128
    }

    enum Radius {
        static let xs: CGFloat = 8
        static let s: CGFloat = 13
        static let m: CGFloat = 16
        static let l: CGFloat = 22
        static let xl: CGFloat = 24
        static let pill: CGFloat = 999
    }

    enum Control {
        #if os(macOS)
        static let s: CGFloat = 30
        static let regular: CGFloat = 36
        static let l: CGFloat = 44
        static let xl: CGFloat = 52
        static let target: CGFloat = 32
        static let buttonPadding: CGFloat = 16
        static let buttonGap: CGFloat = 8
        static let segment: CGFloat = 28
        static let segmentPadding: CGFloat = 12
        static let trayInset: CGFloat = 3
        static let iconBlock: CGFloat = 32
        static let icon: CGFloat = 16
        static let fieldPadding: CGFloat = 12
        static let rowPaddingVertical: CGFloat = 8
        static let rowPaddingHorizontal: CGFloat = 12
        static let progressHeight: CGFloat = 6
        static let progressBlock: CGFloat = 12
        static let progressGap: CGFloat = 4
        #else
        static let s: CGFloat = 36
        static let regular: CGFloat = 48
        static let l: CGFloat = 56
        static let xl: CGFloat = 64
        static let target: CGFloat = 44
        static let buttonPadding: CGFloat = 20
        static let buttonGap: CGFloat = 10
        static let segment: CGFloat = 36
        static let segmentPadding: CGFloat = 14
        static let trayInset: CGFloat = 3
        static let iconBlock: CGFloat = 40
        static let icon: CGFloat = 18
        static let fieldPadding: CGFloat = 16
        static let rowPaddingVertical: CGFloat = 10
        static let rowPaddingHorizontal: CGFloat = 14
        static let progressHeight: CGFloat = 6
        static let progressBlock: CGFloat = 14
        static let progressGap: CGFloat = 4
        #endif
    }

    struct Shadow: Sendable {
        let opacity: Double
        let radius: CGFloat
        let y: CGFloat
    }

    enum Shadows {
        static let control = Shadow(opacity: 0.18, radius: 10, y: 4)
        static let sheet = Shadow(opacity: 0.1, radius: 14, y: 6)
        static let card = Shadow(opacity: 0.14, radius: 22, y: 12)
        static let ringOpacity: Double = 0.1
        static let ringSoftOpacity: Double = 0.06
    }

    enum Typography {
        static let family = "Onest"

        static func font(_ size: CGFloat, weight: Font.Weight = .regular, relativeTo style: Font.TextStyle? = nil) -> Font {
            #if os(macOS)
            return .custom(family, size: size).weight(weight)
            #else
            if let style {
                return .custom(family, size: size, relativeTo: style).weight(weight)
            }
            return .custom(family, size: size).weight(weight)
            #endif
        }

        struct Role: Sendable {
            let weight: Font.Weight
            let size: CGFloat
            let lineHeight: CGFloat
            let tracking: CGFloat
            let tabular: Bool
            let textStyle: Font.TextStyle

            func font(boldText: Bool = false) -> Font {
                let resolved: Font.Weight = switch weight {
                case .regular where boldText: .medium
                case .medium where boldText: .semibold
                default: weight
                }
                let base = Typography.font(size, weight: resolved, relativeTo: textStyle)
                return tabular ? base.monospacedDigit() : base
            }
        }

        #if os(macOS)
        static let wordmark = Role(weight: .bold, size: 19, lineHeight: 23, tracking: -0.05, tabular: false, textStyle: .title2)
        static let display = Role(weight: .regular, size: 28, lineHeight: 30, tracking: -0.04, tabular: false, textStyle: .largeTitle)
        static let h1 = Role(weight: .regular, size: 24, lineHeight: 26, tracking: -0.04, tabular: false, textStyle: .title)
        static let h2 = Role(weight: .regular, size: 19, lineHeight: 22, tracking: -0.03, tabular: false, textStyle: .title2)
        static let h3 = Role(weight: .medium, size: 16, lineHeight: 20, tracking: -0.02, tabular: false, textStyle: .title3)
        static let lead = Role(weight: .regular, size: 15, lineHeight: 22, tracking: -0.015, tabular: false, textStyle: .headline)
        static let body = Role(weight: .regular, size: 14, lineHeight: 21, tracking: -0.011, tabular: false, textStyle: .body)
        static let button = Role(weight: .medium, size: 13.5, lineHeight: 17, tracking: -0.01, tabular: false, textStyle: .headline)
        static let rowTitle = Role(weight: .medium, size: 14, lineHeight: 18, tracking: -0.01, tabular: false, textStyle: .subheadline)
        static let small = Role(weight: .regular, size: 13, lineHeight: 18, tracking: -0.01, tabular: false, textStyle: .subheadline)
        static let chip = Role(weight: .medium, size: 12, lineHeight: 15, tracking: 0, tabular: false, textStyle: .footnote)
        static let caption = Role(weight: .regular, size: 12, lineHeight: 16, tracking: 0, tabular: true, textStyle: .footnote)
        static let eyebrow = Role(weight: .medium, size: 11, lineHeight: 14, tracking: 0.08, tabular: false, textStyle: .caption)
        static let micro = Role(weight: .medium, size: 11, lineHeight: 14, tracking: 0.02, tabular: true, textStyle: .caption2)
        static let timer = Role(weight: .medium, size: 13.5, lineHeight: 18, tracking: 0, tabular: true, textStyle: .headline)
        #else
        static let wordmark = Role(weight: .bold, size: 22, lineHeight: 26, tracking: -0.05, tabular: false, textStyle: .title2)
        static let display = Role(weight: .regular, size: 34, lineHeight: 36, tracking: -0.04, tabular: false, textStyle: .largeTitle)
        static let h1 = Role(weight: .regular, size: 28, lineHeight: 30, tracking: -0.04, tabular: false, textStyle: .title)
        static let h2 = Role(weight: .regular, size: 22, lineHeight: 24, tracking: -0.035, tabular: false, textStyle: .title2)
        static let h3 = Role(weight: .medium, size: 19, lineHeight: 22, tracking: -0.025, tabular: false, textStyle: .title3)
        static let lead = Role(weight: .regular, size: 17, lineHeight: 25, tracking: -0.015, tabular: false, textStyle: .headline)
        static let body = Role(weight: .regular, size: 15, lineHeight: 22.5, tracking: -0.011, tabular: false, textStyle: .body)
        static let button = Role(weight: .medium, size: 15, lineHeight: 19, tracking: -0.011, tabular: false, textStyle: .headline)
        static let rowTitle = Role(weight: .medium, size: 15, lineHeight: 20, tracking: -0.011, tabular: false, textStyle: .subheadline)
        static let small = Role(weight: .regular, size: 14, lineHeight: 20, tracking: -0.01, tabular: false, textStyle: .subheadline)
        static let chip = Role(weight: .medium, size: 13, lineHeight: 16, tracking: 0, tabular: false, textStyle: .footnote)
        static let caption = Role(weight: .regular, size: 13, lineHeight: 18, tracking: 0, tabular: true, textStyle: .footnote)
        static let eyebrow = Role(weight: .medium, size: 12, lineHeight: 15, tracking: 0.08, tabular: false, textStyle: .caption)
        static let micro = Role(weight: .medium, size: 11, lineHeight: 14, tracking: 0.02, tabular: true, textStyle: .caption2)
        static let timer = Role(weight: .medium, size: 15, lineHeight: 20, tracking: 0, tabular: true, textStyle: .headline)
        #endif
    }

    enum Motion {
        static let dur1 = Animation.timingCurve(0.25, 1, 0.5, 1, duration: 0.2)
        static let dur2 = Animation.timingCurve(0.25, 1, 0.5, 1, duration: 0.4)
        static let dur3 = Animation.timingCurve(0.22, 1, 0.36, 1, duration: 0.62)
        static let press = Animation.timingCurve(0.25, 1, 0.5, 1, duration: 0.11)
        static let pop = Animation.timingCurve(0.16, 1.42, 0.4, 1, duration: 0.34)

        enum Seconds {
            static let dur1: TimeInterval = 0.2
            static let dur2: TimeInterval = 0.4
            static let dur3: TimeInterval = 0.62
            static let press: TimeInterval = 0.11
            static let pop: TimeInterval = 0.34
        }
    }
}

/// WAI Horizon: gentle single-color wash from an edge into the canvas.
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
    @Environment(\.colorScheme) private var scheme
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
