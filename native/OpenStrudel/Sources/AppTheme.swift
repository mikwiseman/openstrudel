import SwiftUI

/// Semantic colors backed by WAI Design System 0.3 (design/tokens.json) with light, dark and high-contrast variants.
/// Crisp white canvas (#ffffff / #111111), soft paper (#f0f0f0 / #222222), deep ink (#191919 / #f0f0f0),
/// and three WAI direction colors (School peach #fac581, Adult pink #ed9dc4, Dev ink #191919).
enum AppTheme {
    static let canvas = Color("CanvasColor")
    /// Soft paper fill: code blocks, chips, secondary surfaces, other people's bubbles.
    static let surface = Color("SurfaceColor")
    /// Subtle card / tile surface on canvas.
    static let tile = Color("TileColor")
    /// The person's bubble is deep ink (#191919 in light, #f0f0f0 in dark); its words use `onDark`.
    static let userBubble = Color("UserBubbleColor")
    /// Soft hairlines and borders.
    static let separator = Color("SeparatorColor")
    /// Primary ink accent: focus rings, active controls, switches.
    static let accent = Color("AccentColor")
    /// Primary ink text and primary pill fills.
    static let accentText = Color("AccentText")
    static let secondaryText = Color("SecondaryText")
    /// Tertiary captions, timestamps and metadata.
    static let faint = Color("FaintText")
    /// Live / active signal.
    static let signal = Color("SignalColor")
    /// High-contrast signal text.
    static let signalText = Color("SignalText")
    /// WAI School warm amber/ochre warning text.
    static let warning = Color("WarningText")
    /// Voice recording and destructive text.
    static let destructive = Color("DestructiveText")
}

extension AgentAppearance {
    /// Soft WAI paper tint for a character's rounded-square tile. Nil uses neutral WAI paper.
    static func tint(_ appearance: AgentAppearance?, dark: Bool) -> Color {
        guard let appearance, appearance.isValid else {
            return WAI.Palette.paper
        }
        let palette: [Color] = [
            WAI.Palette.schoolTint,
            WAI.Palette.adultTint,
            WAI.Palette.devTint,
            WAI.Palette.greenTint,
            WAI.Palette.blueTint,
            WAI.Palette.paper,
            WAI.Palette.adultTint,
            WAI.Palette.schoolTint,
        ]
        return palette[appearance.tone % palette.count]
    }
}

/// WAI Design System 0.3 typography: one typeface — Onest (400 Regular for display/headlines/body/reading,
/// 500 Medium for labels/buttons/row titles/chips, 700 Bold strictly for the wordmark). SF Mono for code.
enum AppTypography {
    /// Page display titles, welcome and onboarding: Onest Regular, tight tracking.
    static var display: Font {
        WAI.Typography.display.font()
    }
    /// Editorial headlines and tile titles: Onest Regular/Medium at editorial sizes.
    static func serif(_ mac: CGFloat, _ style: Font.TextStyle, weight: Font.Weight = .regular) -> Font {
        let w: Font.Weight = (weight == .bold || weight == .heavy || weight == .semibold) ? .medium : weight
        #if os(macOS)
        return WAI.Typography.font(mac, weight: w)
        #else
        let size: CGFloat = switch style {
        case .largeTitle: 32
        case .title: 26
        case .title2: 22
        case .title3: 19
        case .headline: 17
        default: 15.5
        }
        return WAI.Typography.font(size, weight: w, relativeTo: style)
        #endif
    }
    /// Small uppercase or section label: Onest Medium.
    static var label: Font {
        WAI.Typography.chip.font()
    }
    /// Sheet and pane titles: Onest Regular/Medium.
    static var title: Font {
        WAI.Typography.h2.font()
    }
    /// Messages, composer and reading text: Onest Regular 15 pt / 22 pt leading.
    static var reading: Font {
        #if os(macOS)
        WAI.Typography.font(15, weight: .regular)
        #else
        WAI.Typography.body.font()
        #endif
    }
    static var readingLineSpacing: CGFloat {
        #if os(macOS)
        3
        #else
        4
        #endif
    }
    /// Interface rows, fields and settings values.
    static var interface: Font {
        WAI.Typography.small.font()
    }
    /// Timestamps, counts and captions (tabular numerals).
    static var meta: Font {
        WAI.Typography.caption.font()
    }
    /// Code blocks and inline code.
    static var code: Font {
        #if os(macOS)
        .system(size: 13, design: .monospaced)
        #else
        .subheadline.monospaced()
        #endif
    }
    static var codeLineSpacing: CGFloat {
        #if os(macOS)
        4
        #else
        5
        #endif
    }

    static var welcome: Font { display }
    static var emptyTitle: Font { display }
    static var sidebarTitle: Font { WAI.Typography.rowTitle.font() }
    static var sidebarDetail: Font { WAI.Typography.caption.font() }
    static var chat: Font { reading }
}

enum Layout {
    /// The transcript and composer column.
    static let column: CGFloat = 580
}

/// WAI Design System 0.3 geometry: rounded Clonk cards (24 pt), tiles (22 pt), bubbles (20 pt), pill composer (28 pt).
enum Radius {
    static let control: CGFloat = WAI.Radius.pill
    static let card: CGFloat = WAI.Radius.xl
    static let bubble: CGFloat = 20
    /// Subtle tail corner on a chat bubble.
    static let bubbleTail: CGFloat = 6
    static let composer: CGFloat = 28
    /// Cards in transcript and home: questions, approvals, files.
    static let cardTile: CGFloat = WAI.Radius.xl
}

enum AvatarSize {
    static let toolbar: CGFloat = 24
    /// Character inside the top title pill.
    static let capsule: CGFloat = 28
    static let row: CGFloat = 36
    /// Team list avatar: 48 on a phone, 38 in the Mac sidebar.
    static var team: CGFloat {
        #if os(macOS)
        38
        #else
        48
        #endif
    }
    static let header: CGFloat = 64
    static let hero: CGFloat = 92
}

extension View {
    /// Display type in WAI Onest uses tight negative tracking (`-0.04em`).
    func displayTracking(_ amount: CGFloat = -0.8) -> some View { tracking(amount) }

    /// Crisp canvas fade at top of scrolling panes.
    func topFade() -> some View {
        background {
            VStack(spacing: 0) {
                AppTheme.canvas
                LinearGradient(colors: [AppTheme.canvas, AppTheme.canvas.opacity(0)], startPoint: .top, endPoint: .bottom).frame(height: 22)
            }
            .padding(.bottom, -22).ignoresSafeArea(edges: .top).allowsHitTesting(false)
        }
    }

    /// Closes scrolled content cleanly into the white canvas at the top.
    func paperTop() -> some View {
        safeAreaBar(edge: .top, spacing: 0) { Color.clear.frame(maxWidth: .infinity).frame(height: 0).topFade() }
            .scrollEdgeEffectStyle(.soft, for: .top)
    }

    /// Canvas rise behind the floating Clonk pill composer/dock at the bottom.
    func dockFade() -> some View {
        background {
            LinearGradient(
                stops: [
                    .init(color: AppTheme.canvas.opacity(0), location: 0),
                    .init(color: AppTheme.canvas.opacity(0.92), location: 0.3),
                    .init(color: AppTheme.canvas, location: 0.55),
                ],
                startPoint: .top,
                endPoint: .bottom
            )
            .padding(.top, -28).ignoresSafeArea(edges: .bottom).allowsHitTesting(false)
        }
    }

    /// WAI Clonk soft offset card shadow.
    func tileShadow(_ strength: Double = 1) -> some View {
        waiShadow(WAI.Shadow(
            opacity: WAI.Shadows.sheet.opacity * strength,
            radius: WAI.Shadows.sheet.radius,
            y: WAI.Shadows.sheet.y
        ))
    }
}

extension View {
    /// An offline character rests quietly in greyscale and returns smoothly.
    func offlineCharacter(_ offline: Bool) -> some View {
        saturation(offline ? 0 : 1)
            .opacity(offline ? 0.55 : 1)
            .animation(WAI.Motion.dur2, value: offline)
    }
}

/// Minimum hit target for standalone controls.
var controlTarget: CGFloat {
    #if os(iOS)
    44
    #else
    32
    #endif
}

/// Give large accessibility text full width rather than squeezing inside a narrow pill.
struct AdaptiveActionLabel: View {
    @Environment(\.dynamicTypeSize) private var textSize
    let title: String

    var body: some View {
        Text(title)
            .wai(WAI.Typography.button)
            .fixedSize(horizontal: false, vertical: true)
            .multilineTextAlignment(.center)
            .frame(maxWidth: textSize.isAccessibilitySize ? .infinity : nil)
    }
}

private struct AdaptiveActionStyle<Regular: PrimitiveButtonStyle>: ViewModifier {
    @Environment(\.dynamicTypeSize) private var textSize
    let regular: Regular

    @ViewBuilder
    func body(content: Content) -> some View {
        if textSize.isAccessibilitySize {
            content.buttonStyle(ReadableActionButtonStyle())
        } else {
            content.buttonStyle(regular)
        }
    }
}

private struct ReadableActionButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let destructive = configuration.role == .destructive
        let shape = RoundedRectangle(cornerRadius: WAI.Radius.m, style: .continuous)
        configuration.label
            .wai(WAI.Typography.button)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 44)
            .foregroundStyle(destructive ? AppTheme.destructive : WAI.Palette.ink)
            .background(configuration.isPressed ? WAI.Palette.tile : WAI.Palette.paper, in: shape)
            .contentShape(shape)
            .opacity(isEnabled ? 1 : 0.5)
    }
}

extension View {
    func adaptiveActionStyle<S: PrimitiveButtonStyle>(_ style: S) -> some View {
        modifier(AdaptiveActionStyle(regular: style))
    }
}
