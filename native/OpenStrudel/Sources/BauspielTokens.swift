import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Bauspiel: OpenStrudel's Bauhaus design system adapted from OpenRamble.
///
/// Generated from design/tokens.json by scripts/generate-tokens.py. Do not edit.
enum Bauspiel {
    /// Every edge sits on a 4 pt grid.
    static let grid: CGFloat = 4

    /// Four functional colours only ever mark state: red (voice), blue (working/live),
    /// green (done/shipped), yellow (needs you). Everything else is warm paper and ink.
    enum Palette {
        static let page = PlatformPalette.color(for: PlatformPalette.page)
        static let ink = PlatformPalette.color(for: PlatformPalette.ink)
        static let ink2 = PlatformPalette.color(for: PlatformPalette.ink2)
        static let ink3 = PlatformPalette.color(for: PlatformPalette.ink3)
        static let grey = PlatformPalette.color(for: PlatformPalette.grey)
        static let soft = PlatformPalette.color(for: PlatformPalette.soft)
        static let soft2 = PlatformPalette.color(for: PlatformPalette.soft2)
        static let soft3 = PlatformPalette.color(for: PlatformPalette.soft3)
        static let edge = PlatformPalette.color(for: PlatformPalette.edge)
        static let onInk = PlatformPalette.color(for: PlatformPalette.onInk)
        static let red = PlatformPalette.color(for: PlatformPalette.red)
        static let redRim = PlatformPalette.color(for: PlatformPalette.redRim)
        static let blue = PlatformPalette.color(for: PlatformPalette.blue)
        static let green = PlatformPalette.color(for: PlatformPalette.green)
        static let yellow = PlatformPalette.color(for: PlatformPalette.yellow)
        static let yellowRim = PlatformPalette.color(for: PlatformPalette.yellowRim)
        static let yellowEdge = PlatformPalette.color(for: PlatformPalette.yellowEdge)
        static let onYellow = PlatformPalette.color(for: PlatformPalette.onYellow)
        static let keyFace = PlatformPalette.color(for: PlatformPalette.keyFace)
        static let keyEdge = PlatformPalette.color(for: PlatformPalette.keyEdge)
        static let onKeyEdge = PlatformPalette.color(for: PlatformPalette.onKeyEdge)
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

        static var page: NativeColor { swatch(0xFBFAF6, dark: 0x161616) }
        static var ink: NativeColor { swatch(0x161616, dark: 0xFBFAF6) }
        static var ink2: NativeColor { swatch(0x33322F, dark: 0xEDEAE2) }
        static var ink3: NativeColor { swatch(0x45433E, dark: 0xD9D5CB) }
        static var grey: NativeColor { swatch(0x615F59, dark: 0xA5A29A, lightContrast: 0x45433E, darkContrast: 0xC9C6BE) }
        static var soft: NativeColor { swatch(0xE9E5DA, dark: 0x302F2B) }
        static var soft2: NativeColor { swatch(0xDDD8CB, dark: 0x3B3A36) }
        static var soft3: NativeColor { swatch(0xD0CABC, dark: 0x474641) }
        static var edge: NativeColor { swatch(0x85817A, dark: 0x7F7C75, lightContrast: 0x6B6962, darkContrast: 0xA5A29A) }
        static var onInk: NativeColor { swatch(0xFBFAF6, dark: 0x161616) }
        static var red: NativeColor { swatch(0xE03A26, dark: 0xF0503A, lightContrast: 0xB82A19, darkContrast: 0xFF6B57) }
        static var redRim: NativeColor { swatch(0xA82616, dark: 0xB5382A, lightContrast: 0x7A1A0E, darkContrast: 0xC0402D) }
        static var blue: NativeColor { swatch(0x2456C8, dark: 0x4C7BEA, lightContrast: 0x1B46A8, darkContrast: 0x7FA2F2) }
        static var green: NativeColor { swatch(0x2F8F5B, dark: 0x45AE74, lightContrast: 0x1F6B41, darkContrast: 0x5FC78D) }
        static var yellow: NativeColor { swatch(0xF4C21C, dark: 0xF7CD3A) }
        static var yellowRim: NativeColor { swatch(0xC99A0A, dark: 0xC9A21F) }
        static var yellowEdge: NativeColor { swatch(0x161616, dark: 0xF7CD3A) }
        static var onYellow: NativeColor { swatch(0x161616, dark: 0x161616) }
        static var keyFace: NativeColor { swatch(0xFBFAF6, dark: 0x474641) }
        static var keyEdge: NativeColor { swatch(0x161616, dark: 0x000000) }
        static var onKeyEdge: NativeColor { swatch(0xFBFAF6, dark: 0xFBFAF6) }
    }

    enum Radius {
        static let small: CGFloat = 1.5
        static let block: CGFloat = 3
        static let large: CGFloat = 6
        static let pane: CGFloat = 12
    }

    enum Line {
        static let focusRing: CGFloat = 2
        static let focusGap: CGFloat = 2
        static let field: CGFloat = 1.5
        static let fieldFocus: CGFloat = 3
        static let selectionBar: CGFloat = 3
        static let contrastEdge: CGFloat = 1
        static let segmentEdge: CGFloat = 1
        static let quietUnderline: CGFloat = 2
        static let capsuleEdge: CGFloat = 1.5
    }

    enum Size {
        #if os(macOS)
        static let control: CGFloat = 28
        static let controlWide: CGFloat = 32
        static let target: CGFloat = 28
        static let buttonMinWidth: CGFloat = 56
        static let buttonPadding: CGFloat = 12
        static let buttonGap: CGFloat = 8
        static let quietPadding: CGFloat = 6
        static let record: CGFloat = 28
        static let recordRim: CGFloat = 2
        static let recordLift: CGFloat = 1
        static let stop: CGFloat = 24
        static let stopRim: CGFloat = 2
        static let stopRadius: CGFloat = 3
        static let iconBlock: CGFloat = 28
        static let icon: CGFloat = 16
        static let switchWidth: CGFloat = 40
        static let switchHeight: CGFloat = 24
        static let switchInset: CGFloat = 3
        static let segment: CGFloat = 24
        static let segmentPadding: CGFloat = 10
        static let trayInset: CGFloat = 2
        static let fieldPadding: CGFloat = 8
        static let rowPaddingVertical: CGFloat = 6
        static let rowPaddingHorizontal: CGFloat = 8
        static let progressBlock: CGFloat = 12
        static let progressGap: CGFloat = 4
        #else
        static let control: CGFloat = 44
        static let controlWide: CGFloat = 52
        static let target: CGFloat = 44
        static let buttonMinWidth: CGFloat = 72
        static let buttonPadding: CGFloat = 16
        static let buttonGap: CGFloat = 8
        static let quietPadding: CGFloat = 8
        static let record: CGFloat = 64
        static let recordRim: CGFloat = 4
        static let recordLift: CGFloat = 2
        static let stop: CGFloat = 56
        static let stopRim: CGFloat = 4
        static let stopRadius: CGFloat = 6
        static let iconBlock: CGFloat = 36
        static let icon: CGFloat = 20
        static let switchWidth: CGFloat = 52
        static let switchHeight: CGFloat = 32
        static let switchInset: CGFloat = 3
        static let segment: CGFloat = 40
        static let segmentPadding: CGFloat = 16
        static let trayInset: CGFloat = 2
        static let fieldPadding: CGFloat = 12
        static let rowPaddingVertical: CGFloat = 12
        static let rowPaddingHorizontal: CGFloat = 16
        static let progressBlock: CGFloat = 16
        static let progressGap: CGFloat = 4
        #endif
    }

    enum Typography {
        static let labelFace = "GeologicaBauspiel-Bold"
        static let labelFaceBoldText = "GeologicaBauspiel-ExtraBold"
        static let textFace = "GeologicaBauspiel-Light"
        static let textFaceBoldText = "GeologicaBauspiel-Medium"

        struct Role: Sendable {
            enum Face: Sendable { case label, text }

            let face: Face
            let size: CGFloat
            let lineHeight: CGFloat
            let tracking: CGFloat
            let tabular: Bool
            let textStyle: Font.TextStyle

            func font(boldText: Bool = false) -> Font {
                #if os(macOS)
                let font: Font = switch face {
                case .label: .custom(boldText ? Typography.labelFaceBoldText : Typography.labelFace, size: size)
                case .text: .system(size: size)
                }
                #else
                let font: Font = switch face {
                case .label:
                    .custom(boldText ? Typography.labelFaceBoldText : Typography.labelFace, size: size, relativeTo: textStyle)
                case .text:
                    .custom(boldText ? Typography.textFaceBoldText : Typography.textFace, size: size, relativeTo: textStyle)
                }
                #endif
                return tabular ? font.monospacedDigit() : font
            }
        }

        #if os(macOS)
        static let display = Role(face: .label, size: 28, lineHeight: 32, tracking: -0.02, tabular: false, textStyle: .largeTitle)
        static let title = Role(face: .label, size: 22, lineHeight: 26, tracking: 0, tabular: false, textStyle: .title)
        static let heading = Role(face: .label, size: 15, lineHeight: 20, tracking: 0, tabular: false, textStyle: .title3)
        static let label = Role(face: .label, size: 13, lineHeight: 16, tracking: 0.02, tabular: false, textStyle: .headline)
        static let labelCompact = Role(face: .label, size: 13, lineHeight: 16, tracking: 0.02, tabular: false, textStyle: .subheadline)
        static let smallLabel = Role(face: .label, size: 11, lineHeight: 14, tracking: 0.02, tabular: false, textStyle: .footnote)
        static let timer = Role(face: .label, size: 13, lineHeight: 16, tracking: 0.02, tabular: true, textStyle: .headline)
        static let wordsLarge = Role(face: .text, size: 24, lineHeight: 32, tracking: 0, tabular: false, textStyle: .title)
        static let words = Role(face: .text, size: 17, lineHeight: 24, tracking: 0, tabular: false, textStyle: .title3)
        static let wordsSmall = Role(face: .text, size: 15, lineHeight: 23, tracking: 0, tabular: false, textStyle: .body)
        static let body = Role(face: .text, size: 13, lineHeight: 16, tracking: 0, tabular: false, textStyle: .body)
        static let note = Role(face: .text, size: 12, lineHeight: 16, tracking: 0, tabular: false, textStyle: .subheadline)
        static let meta = Role(face: .text, size: 11, lineHeight: 14, tracking: 0, tabular: true, textStyle: .footnote)
        #else
        static let display = Role(face: .label, size: 36, lineHeight: 40, tracking: -0.02, tabular: false, textStyle: .largeTitle)
        static let title = Role(face: .label, size: 28, lineHeight: 32, tracking: -0.02, tabular: false, textStyle: .title)
        static let heading = Role(face: .label, size: 20, lineHeight: 24, tracking: 0, tabular: false, textStyle: .title3)
        static let label = Role(face: .label, size: 17, lineHeight: 22, tracking: 0, tabular: false, textStyle: .headline)
        static let labelCompact = Role(face: .label, size: 15, lineHeight: 20, tracking: 0, tabular: false, textStyle: .subheadline)
        static let smallLabel = Role(face: .label, size: 13, lineHeight: 18, tracking: 0.02, tabular: false, textStyle: .footnote)
        static let timer = Role(face: .label, size: 17, lineHeight: 22, tracking: 0, tabular: true, textStyle: .headline)
        static let wordsLarge = Role(face: .text, size: 28, lineHeight: 36, tracking: 0, tabular: false, textStyle: .title)
        static let words = Role(face: .text, size: 20, lineHeight: 28, tracking: 0, tabular: false, textStyle: .title3)
        static let wordsSmall = Role(face: .text, size: 17, lineHeight: 26, tracking: 0, tabular: false, textStyle: .body)
        static let body = Role(face: .text, size: 17, lineHeight: 22, tracking: 0, tabular: false, textStyle: .body)
        static let note = Role(face: .text, size: 15, lineHeight: 20, tracking: 0, tabular: false, textStyle: .subheadline)
        static let meta = Role(face: .text, size: 13, lineHeight: 18, tracking: 0, tabular: true, textStyle: .footnote)
        #endif
    }

    enum Motion {
        static let press = Animation.timingCurve(0.2, 0, 0, 1, duration: 0.09)
        static let release = Animation.timingCurve(0.34, 1.4, 0.64, 1, duration: 0.15)
        static let quick = Animation.timingCurve(0.25, 0.1, 0.25, 1, duration: 0.14)
        static let slide = Animation.timingCurve(0.2, 0.8, 0.2, 1, duration: 0.15)
        static let move = Animation.timingCurve(0.34, 1.4, 0.64, 1, duration: 0.22)
        static let doneIn = Animation.timingCurve(0.34, 1.4, 0.64, 1, duration: 0.15)

        enum Seconds {
            static let press: TimeInterval = 0.09
            static let release: TimeInterval = 0.15
            static let quick: TimeInterval = 0.14
            static let slide: TimeInterval = 0.15
            static let move: TimeInterval = 0.22
            static let doneIn: TimeInterval = 0.15
            static let dotsLand: TimeInterval = 0.12
            static let dotsStagger: TimeInterval = 0.06
            static let dotsHop: TimeInterval = 0.3
            static let dotsLoop: TimeInterval = 0.9
            static let dotsPulse: TimeInterval = 1
            static let crossFade: TimeInterval = 0.12
        }

        static let flatTravel: CGFloat = 1
        static let dotsDrop: CGFloat = 4
        static let dotsHopHeight: CGFloat = 3
        static let doneScale: CGFloat = 0.8
        static let pulseLow: CGFloat = 0.4
    }
}
