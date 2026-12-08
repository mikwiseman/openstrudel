import SwiftUI

/// Semantic colors backed by Bauspiel (design/tokens.json) with light, dark and high-contrast variants.
/// Warm lime-wash paper (#FBFAF6 / #161616), soft warm blocks (#E9E5DA / #302F2B), and four functional signs.
enum AppTheme {
    static let canvas = Color("CanvasColor")
    /// A quiet fill on the paper: code blocks, file chips, source capsules, secondary buttons, other people's messages.
    static let surface = Color("SurfaceColor")
    /// The face of a card or a data tile: warm block on the paper.
    static let tile = Color("TileColor")
    /// The person's bubble is ink, light in dark; its words use `canvas`.
    static let userBubble = Color("UserBubbleColor")
    /// Hairlines and contrast edges.
    static let separator = Color("SeparatorColor")
    /// The neutral system accent: focus, switches and checkboxes.
    static let accent = Color("AccentColor")
    /// Ink: text, links (underlined), the send button and primary fills, whose labels use the canvas colour.
    static let accentText = Color("AccentText")
    static let secondaryText = Color("SecondaryText")
    /// Times and date lines that only place a thing in the day.
    static let faint = Color("FaintText")
    /// Blue Bauhaus signal: something new, someone working, live build, the arrow of a story's view.
    static let signal = Color("SignalColor")
    /// Signal text at >= 4.5:1 on paper.
    static let signalText = Color("SignalText")
    /// Amber/yellow attention text.
    static let warning = Color("WarningText")
    /// Red voice / destructive text.
    static let destructive = Color("DestructiveText")
}

extension AgentAppearance {
    /// The paper tint of a character's tone: the circle behind it and its tiles. Nil is the main assistant's apricot.
    static func tint(_ appearance: AgentAppearance?, dark: Bool) -> Color {
        let angle = appearance.flatMap { $0.isValid ? angles[$0.tone] : nil } ?? 0
        let hue = (30 + angle).truncatingRemainder(dividingBy: 360) / 360
        return dark ? Color(hue: hue, saturation: 0.28, brightness: 0.27) : Color(hue: hue, saturation: 0.17, brightness: 0.975)
    }
}

/// Bauspiel typography: Geologica Bauspiel Bold for display, headlines, labels and buttons;
/// Geologica Bauspiel Light on iOS and SF Regular on macOS for reading; SF Mono for code.
enum AppTypography {
    /// Page titles, welcome and onboarding: Geologica Bauspiel Bold.
    static var display: Font {
        Bauspiel.Typography.display.font()
    }
    /// Editorial headlines and tile titles: Geologica Bauspiel Bold at the requested editorial size.
    static func serif(_ mac: CGFloat, _ style: Font.TextStyle, weight: Font.Weight = .medium) -> Font {
        #if os(macOS)
        .custom(weight == .bold || weight == .heavy ? Bauspiel.Typography.labelFaceBoldText : Bauspiel.Typography.labelFace, size: mac)
        #else
        let size: CGFloat = switch style {
        case .largeTitle: 32
        case .title: 26
        case .title2: 22
        case .title3: 19
        case .headline: 17
        default: 16
        }
        return .custom(weight == .bold || weight == .heavy ? Bauspiel.Typography.labelFaceBoldText : Bauspiel.Typography.labelFace, size: size, relativeTo: style)
        #endif
    }
    /// The small label over a tile or a section: Geologica Bauspiel Bold.
    static var label: Font {
        Bauspiel.Typography.smallLabel.font()
    }
    /// Sheet and pane titles inside content: Geologica Bauspiel Bold.
    static var title: Font {
        Bauspiel.Typography.title.font()
    }
    /// Messages, the composer and long editable text. Pair with `readingLineSpacing`.
    static var reading: Font {
        Bauspiel.Typography.wordsSmall.font()
    }
    static var readingLineSpacing: CGFloat {
        #if os(macOS)
        3
        #else
        4
        #endif
    }
    /// Rows, labels, buttons and settings.
    static var interface: Font {
        Bauspiel.Typography.body.font()
    }
    /// Time clusters, status, file sizes and captions.
    static var meta: Font {
        Bauspiel.Typography.meta.font()
    }
    /// Code blocks and inline code. Pair with `codeLineSpacing`.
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

    // Earlier names, kept until every surface reads the roles above.
    static var welcome: Font { display }
    static var emptyTitle: Font { display }
    static var sidebarTitle: Font { Bauspiel.Typography.label.font() }
    static var sidebarDetail: Font { interface }
    static var chat: Font { reading }
}

enum Layout {
    /// The transcript and composer column: about 71 Russian or 82 English characters at 15 pt.
    static let column: CGFloat = 560
}

/// Crisp Bauspiel radii: 1.5 / 3 / 6 / 12 pt flat blocks, zero pillowy rounding.
enum Radius {
    static let control: CGFloat = Bauspiel.Radius.block
    static let card: CGFloat = Bauspiel.Radius.large
    static let bubble: CGFloat = Bauspiel.Radius.large
    /// The corner of a bubble that points at its author.
    static let bubbleTail: CGFloat = Bauspiel.Radius.small
    static let composer: CGFloat = Bauspiel.Radius.large
    /// Cards in the transcript and home: questions, approvals, files.
    static let cardTile: CGFloat = Bauspiel.Radius.large
}

enum AvatarSize {
    static let toolbar: CGFloat = 24
    /// The character in a title capsule.
    static let capsule: CGFloat = 30
    static let row: CGFloat = 36
    /// A row of the team list: 54 on a phone, 40 in the Mac sidebar.
    static var team: CGFloat {
        #if os(macOS)
        40
        #else
        54
        #endif
    }
    static let header: CGFloat = 64
    static let hero: CGFloat = 96
}

extension View {
    /// Display type is set tight; the larger the type, the tighter.
    func displayTracking(_ amount: CGFloat = -0.6) -> some View { tracking(amount) }

    /// The paper closing over what scrolls up under the bar at the top of a page. Content dissolves into it before it
    /// reaches the capsules that float there: no rule under the bar, no blurred shapes behind the clock.
    func topFade() -> some View {
        background {
            VStack(spacing: 0) {
                AppTheme.canvas
                LinearGradient(colors: [AppTheme.canvas, AppTheme.canvas.opacity(0)], startPoint: .top, endPoint: .bottom).frame(height: 22)
            }
            .padding(.bottom, -22).ignoresSafeArea(edges: .top).allowsHitTesting(false)
        }
    }

    /// A page with nothing of its own pinned at the top still closes into the paper there.
    func paperTop() -> some View {
        safeAreaBar(edge: .top, spacing: 0) { Color.clear.frame(maxWidth: .infinity).frame(height: 0).topFade() }
            .scrollEdgeEffectStyle(.soft, for: .top)
    }

    /// The paper rising softly behind a floating control at the bottom, so what scrolls under it fades instead of
    /// showing through. Glass stays glass; this is the page under it.
    func dockFade() -> some View {
        background {
            LinearGradient(stops: [.init(color: AppTheme.canvas.opacity(0), location: 0), .init(color: AppTheme.canvas.opacity(0.9), location: 0.28), .init(color: AppTheme.canvas, location: 0.5)],
                           startPoint: .top, endPoint: .bottom)
                .padding(.top, -28).ignoresSafeArea(edges: .bottom).allowsHitTesting(false)
        }
    }

    /// Bauspiel is flat colour on warm paper: zero blurry drop shadows.
    func tileShadow(_ strength: Double = 1) -> some View {
        self
    }
}

extension View {
    /// A character whose device is out of reach rests in grey and returns with the character spring.
    func offlineCharacter(_ offline: Bool) -> some View {
        saturation(offline ? 0 : 1)
            .opacity(offline ? 0.6 : 1)
            .animation(.spring(response: 0.4, dampingFraction: 0.8), value: offline)
    }
}

/// The smallest comfortable hit target for a standalone control.
var controlTarget: CGFloat {
    #if os(iOS)
    44
    #else
    32
    #endif
}

/// Give large text the full row instead of letting a capsule squeeze each word.
struct AdaptiveActionLabel: View {
    @Environment(\.dynamicTypeSize) private var textSize
    let title: String

    var body: some View {
        Text(title)
            .font(.body)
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
        let shape = RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous)
        configuration.label
            .bauspiel(Bauspiel.Typography.label)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 12)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 44)
            .foregroundStyle(destructive ? AppTheme.destructive : Bauspiel.Palette.ink)
            .background(configuration.isPressed ? Bauspiel.Palette.soft3 : Bauspiel.Palette.soft, in: shape)
            .contentShape(shape)
            .opacity(isEnabled ? 1 : 0.5)
    }
}

extension View {
    func adaptiveActionStyle<S: PrimitiveButtonStyle>(_ style: S) -> some View {
        modifier(AdaptiveActionStyle(regular: style))
    }
}
