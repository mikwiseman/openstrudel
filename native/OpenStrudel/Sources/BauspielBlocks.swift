import SwiftUI

// Bauspiel blocks for OpenStrudel across iOS and macOS.
// Warm paper (#FBFAF6 / #161616), crisp flat blocks (3 / 6 / 12 pt radii, zero shadows),
// one flat press (1 pt down in 90 ms, back on a 150 ms spring), and four functional signs:
// red (voice), blue (working / live), green (done / shipped), yellow (needs you).

private typealias BPalette = Bauspiel.Palette
private typealias BSize = Bauspiel.Size
private typealias BMotion = Bauspiel.Motion

extension View {
    /// Sets text in one of Bauspiel's typographic roles, honoring Dynamic Type and Bold Text.
    func bauspiel(_ role: Bauspiel.Typography.Role) -> some View {
        modifier(BauspielTypeset(role: role))
    }

    /// Adds a 1 pt edge around a soft block when Increase Contrast is enabled.
    func bauspielContrastEdge<S: InsettableShape>(_ shape: S, shown: Bool = true) -> some View {
        modifier(BauspielContrastEdge(shape: shape, shown: shown))
    }
}

private struct BauspielTypeset: ViewModifier {
    let role: Bauspiel.Typography.Role
    @Environment(\.legibilityWeight) private var weight

    func body(content: Content) -> some View {
        let natural = role.size * 1.25
        content
            .font(role.font(boldText: weight == .bold))
            .tracking(role.size * role.tracking)
            .lineSpacing(max(0, role.lineHeight - natural))
    }
}

/// The shared press motion for every flat Bauspiel block: 1 pt down, zero travel under Reduce Motion.
struct BauspielFlatPress: ViewModifier {
    let pressed: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .offset(y: pressed && !reduceMotion ? BMotion.flatTravel : 0)
            .animation(pressed ? BMotion.press : BMotion.release, value: pressed)
    }
}

/// Under Increase Contrast every soft block gains a 1 pt edge.
private struct BauspielContrastEdge<S: InsettableShape>: ViewModifier {
    let shape: S
    var shown = true
    @Environment(\.colorSchemeContrast) private var contrast

    func body(content: Content) -> some View {
        content.overlay {
            if shown, contrast == .increased {
                shape.strokeBorder(BPalette.edge, lineWidth: Bauspiel.Line.contrastEdge)
            }
        }
    }
}

private var bauspielBlock: RoundedRectangle {
    RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous)
}

// MARK: - Buttons

/// The one main action on a screen or card: a crisp ink block with page-coloured Geologica Bold text.
struct BauspielInkButtonStyle: ButtonStyle {
    var wide = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .bauspiel(Bauspiel.Typography.label)
            .lineLimit(2)
            .multilineTextAlignment(.center)
            .foregroundStyle(isEnabled ? BPalette.onInk : BPalette.grey)
            .padding(.horizontal, wide ? 24 : BSize.buttonPadding)
            .frame(minWidth: BSize.buttonMinWidth, maxWidth: wide ? .infinity : nil,
                   minHeight: wide ? BSize.controlWide : BSize.control)
            .background(isEnabled ? (configuration.isPressed ? BPalette.ink3 : BPalette.ink) : BPalette.soft, in: bauspielBlock)
            .contentShape(bauspielBlock)
            .modifier(BauspielFlatPress(pressed: configuration.isPressed && isEnabled))
    }
}

/// Secondary action: a warm soft block holding bold ink words.
struct BauspielSoftButtonStyle: ButtonStyle {
    var wide = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .bauspiel(Bauspiel.Typography.label)
            .lineLimit(2)
            .multilineTextAlignment(.center)
            .foregroundStyle(isEnabled ? BPalette.ink : BPalette.grey)
            .padding(.horizontal, wide ? 24 : BSize.buttonPadding)
            .frame(minWidth: BSize.buttonMinWidth, maxWidth: wide ? .infinity : nil,
                   minHeight: wide ? BSize.controlWide : BSize.control)
            .background(isEnabled ? (configuration.isPressed ? BPalette.soft3 : BPalette.soft) : .clear, in: bauspielBlock)
            .modifier(BauspielContrastEdge(shape: bauspielBlock, shown: isEnabled))
            .contentShape(bauspielBlock)
            .modifier(BauspielFlatPress(pressed: configuration.isPressed && isEnabled))
    }
}

/// Quiet action: bold ink words standing on a 2 pt ink underline. Destructive/rollback actions stay quiet, never red.
struct BauspielQuietButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .bauspiel(Bauspiel.Typography.label)
            .lineLimit(2)
            .multilineTextAlignment(.center)
            .foregroundStyle(isEnabled ? BPalette.ink : BPalette.grey)
            .padding(.bottom, 2)
            .overlay(alignment: .bottom) {
                Rectangle()
                    .fill(isEnabled ? BPalette.ink : .clear)
                    .frame(height: Bauspiel.Line.quietUnderline)
            }
            .padding(.horizontal, BSize.quietPadding)
            .frame(minHeight: BSize.control)
            .background(configuration.isPressed ? BPalette.soft2 : .clear, in: bauspielBlock)
            .contentShape(bauspielBlock)
            .modifier(BauspielFlatPress(pressed: configuration.isPressed && isEnabled))
    }
}

/// Square icon block: 36 seen in a 44 target on iOS, 28 on macOS.
struct BauspielIconBlockStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(isEnabled ? BPalette.ink : BPalette.grey)
            .frame(width: BSize.iconBlock, height: BSize.iconBlock)
            .background(isEnabled ? (configuration.isPressed ? BPalette.soft3 : BPalette.soft) : .clear, in: bauspielBlock)
            .modifier(BauspielContrastEdge(shape: bauspielBlock, shown: isEnabled))
            .frame(width: BSize.target, height: BSize.target)
            .contentShape(.rect)
            .modifier(BauspielFlatPress(pressed: configuration.isPressed && isEnabled))
    }
}

extension ButtonStyle where Self == BauspielInkButtonStyle {
    static var bauspielInk: BauspielInkButtonStyle { BauspielInkButtonStyle() }
    static var bauspielInkWide: BauspielInkButtonStyle { BauspielInkButtonStyle(wide: true) }
}

extension ButtonStyle where Self == BauspielSoftButtonStyle {
    static var bauspielSoft: BauspielSoftButtonStyle { BauspielSoftButtonStyle() }
    static var bauspielSoftWide: BauspielSoftButtonStyle { BauspielSoftButtonStyle(wide: true) }
}

extension ButtonStyle where Self == BauspielQuietButtonStyle {
    static var bauspielQuiet: BauspielQuietButtonStyle { BauspielQuietButtonStyle() }
}

extension ButtonStyle where Self == BauspielIconBlockStyle {
    static var bauspielIconBlock: BauspielIconBlockStyle { BauspielIconBlockStyle() }
}

// MARK: - Four Functional Bauhaus Signs

enum BauspielSignKind: Equatable {
    /// Red disc: voice input or live recording.
    case voice
    /// Blue circle: active build, live stream, or working agent.
    case working
    /// Green disc with checkmark: completed or shipped.
    case done
    /// Yellow triangle with dark outline and mark: needs your review or approval.
    case needsYou
    /// Red square/cross: failed run.
    case failed
}

/// Shape-first, colour-second Bauhaus state sign.
struct BauspielSign: View {
    let kind: BauspielSignKind
    var size: CGFloat = 14

    var body: some View {
        Group {
            switch kind {
            case .voice:
                Circle().fill(BPalette.red)
            case .working:
                Circle().fill(BPalette.blue)
            case .done:
                ZStack {
                    Circle().fill(BPalette.green)
                    Image(systemName: "checkmark")
                        .font(.system(size: size * 0.56, weight: .bold))
                        .foregroundStyle(BPalette.page)
                }
            case .needsYou:
                ZStack {
                    TriangleShape()
                        .fill(BPalette.yellow)
                    TriangleShape()
                        .stroke(BPalette.yellowEdge, style: StrokeStyle(lineWidth: max(1.2, size * 0.1), lineJoin: .round))
                    Text("!")
                        .font(.custom(Bauspiel.Typography.labelFaceBoldText, size: size * 0.56))
                        .foregroundStyle(BPalette.onYellow)
                        .offset(y: size * 0.1)
                }
            case .failed:
                ZStack {
                    RoundedRectangle(cornerRadius: Bauspiel.Radius.small, style: .continuous)
                        .fill(BPalette.red)
                    Image(systemName: "xmark")
                        .font(.system(size: size * 0.54, weight: .bold))
                        .foregroundStyle(BPalette.page)
                }
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

private struct TriangleShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.midX, y: rect.minY + 1))
        path.addLine(to: CGPoint(x: rect.maxX - 1, y: rect.maxY - 1))
        path.addLine(to: CGPoint(x: rect.minX + 1, y: rect.maxY - 1))
        path.closeSubpath()
        return path
    }
}

/// Three hopping blue Bauhaus dots for active coding/building/working states.
struct BauspielWritingDots: View {
    var dot: CGFloat = 6
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var start = Date.now

    private typealias Seconds = Bauspiel.Motion.Seconds

    var body: some View {
        TimelineView(.animation) { context in
            let elapsed = context.date.timeIntervalSince(start)
            HStack(spacing: dot * 0.5) {
                ForEach(0..<3, id: \.self) { index in
                    let place = Self.place(of: index, at: elapsed, reduceMotion: reduceMotion)
                    Circle()
                        .fill(BPalette.blue)
                        .frame(width: dot, height: dot)
                        .offset(y: place.offset)
                        .opacity(place.opacity)
                }
            }
            .frame(height: dot + Bauspiel.Motion.dotsDrop)
        }
        .onAppear { start = .now }
        .accessibilityHidden(true)
    }

    static func place(of index: Int, at elapsed: TimeInterval, reduceMotion: Bool) -> (offset: CGFloat, opacity: Double) {
        if reduceMotion {
            let phase = (elapsed + Double(index) * Seconds.dotsPulse / 3)
                .truncatingRemainder(dividingBy: Seconds.dotsPulse) / Seconds.dotsPulse
            let low = Double(Bauspiel.Motion.pulseLow)
            return (0, low + (1 - low) * (0.5 + 0.5 * cos(phase * 2 * .pi)))
        }
        let landsAt = Double(index) * Seconds.dotsStagger
        if elapsed < landsAt { return (-Bauspiel.Motion.dotsDrop, 0) }
        if elapsed < landsAt + Seconds.dotsLand {
            let t = (elapsed - landsAt) / Seconds.dotsLand
            let eased = 1 - pow(1 - t, 3)
            return (-Bauspiel.Motion.dotsDrop * (1 - eased), eased)
        }
        let loopStart = 2 * Seconds.dotsStagger + Seconds.dotsLand
        guard elapsed > loopStart else { return (0, 1) }
        let inLoop = (elapsed - loopStart).truncatingRemainder(dividingBy: Seconds.dotsLoop)
        let hopStart = Double(index) * Seconds.dotsHop
        guard inLoop >= hopStart, inLoop < hopStart + Seconds.dotsHop else { return (0, 1) }
        let t = (inLoop - hopStart) / Seconds.dotsHop
        return (-Bauspiel.Motion.dotsHopHeight * sin(t * .pi), 1)
    }
}

// MARK: - Progress, Fields, Switchers & Voice Blocks

/// Ten discrete Bauhaus progress blocks: blue while running, yellow awaiting ship, green done, red failed.
struct BauspielProgressBlocks: View {
    enum Tone { case working, waiting, done, failed, idle }
    let fraction: Double
    var tone: Tone = .working
    var label: String = L("Прогресс")

    private var fillColor: Color {
        switch tone {
        case .working: BPalette.blue
        case .waiting: BPalette.yellow
        case .done: BPalette.green
        case .failed: BPalette.red
        case .idle: BPalette.grey
        }
    }

    var body: some View {
        HStack(spacing: BSize.progressGap) {
            ForEach(0..<10, id: \.self) { index in
                let part = min(1, max(0, fraction * 10 - Double(index)))
                GeometryReader { geometry in
                    ZStack(alignment: .leading) {
                        Rectangle().fill(BPalette.soft3)
                        Rectangle().fill(fillColor).frame(width: geometry.size.width * part)
                    }
                }
                .frame(width: BSize.progressBlock, height: BSize.progressBlock)
                .clipShape(bauspielBlock)
            }
        }
        .environment(\.layoutDirection, .leftToRight)
        .accessibilityElement()
        .accessibilityLabel(label)
        .accessibilityValue("\(Int(min(1, max(0, fraction)) * 100))%")
    }
}

/// Crisp flat surface container (zero shadows; 1 pt edge under Increase Contrast).
struct BauspielSurface<Content: View>: View {
    var radius: CGFloat = Bauspiel.Radius.large
    var fill: Color = BPalette.soft
    var stroke: Color? = nil
    @ViewBuilder let content: Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        content
            .background(fill, in: shape)
            .overlay {
                if let stroke {
                    shape.strokeBorder(stroke, lineWidth: Bauspiel.Line.contrastEdge)
                }
            }
            .modifier(BauspielContrastEdge(shape: shape, shown: stroke == nil))
    }
}

/// Flat Bauspiel text field container: top-rounded 3 pt soft block with a bottom writing line (1.5 pt grey -> 3 pt ink).
struct BauspielFieldBlock<Content: View>: View {
    let focused: Bool
    @ViewBuilder let content: Content

    var body: some View {
        let top = UnevenRoundedRectangle(
            topLeadingRadius: Bauspiel.Radius.block, bottomLeadingRadius: 0,
            bottomTrailingRadius: 0, topTrailingRadius: Bauspiel.Radius.block, style: .continuous
        )
        HStack(spacing: 8) { content }
            .bauspiel(Bauspiel.Typography.body)
            .foregroundStyle(BPalette.ink)
            .padding(.horizontal, BSize.fieldPadding)
            .padding(.vertical, 8)
            .frame(minHeight: BSize.control)
            .background(BPalette.soft, in: top)
            .modifier(BauspielContrastEdge(shape: top))
            .overlay(alignment: .bottom) {
                Rectangle()
                    .fill(focused ? BPalette.ink : BPalette.grey)
                    .frame(height: focused ? Bauspiel.Line.fieldFocus : Bauspiel.Line.field)
            }
            .animation(BMotion.quick, value: focused)
    }
}

/// Soft tray of touching segments; the chosen segment is a page block with a 1 pt edge.
struct BauspielSwitcher<Value: Hashable>: View {
    let options: [(value: Value, title: String)]
    @Binding var selection: Value
    var label: String
    @Namespace private var chosen
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                let isChosen = option.value == selection
                Button {
                    selection = option.value
                } label: {
                    Text(option.title)
                        .bauspiel(Bauspiel.Typography.labelCompact)
                        .lineLimit(1)
                        .minimumScaleFactor(0.75)
                        .foregroundStyle(isChosen ? BPalette.ink : BPalette.grey)
                        .padding(.horizontal, BSize.segmentPadding)
                        .frame(maxWidth: .infinity, minHeight: BSize.segment)
                        .background {
                            if isChosen {
                                RoundedRectangle(cornerRadius: Bauspiel.Radius.small, style: .continuous)
                                    .fill(BPalette.page)
                                    .overlay {
                                        RoundedRectangle(cornerRadius: Bauspiel.Radius.small, style: .continuous)
                                            .strokeBorder(BPalette.edge, lineWidth: Bauspiel.Line.segmentEdge)
                                    }
                                    .matchedGeometryEffect(id: "bauspiel-chosen", in: chosen)
                            }
                        }
                        .padding(.vertical, BSize.trayInset)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isChosen ? .isSelected : [])
            }
        }
        .padding(.horizontal, BSize.trayInset)
        .background(BPalette.soft, in: bauspielBlock)
        .modifier(BauspielContrastEdge(shape: bauspielBlock))
        .animation(reduceMotion ? nil : BMotion.slide, value: selection)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }
}

/// Five red Bauhaus block columns driven by live microphone levels from VoiceCapture.
struct BauspielVoiceSkyline: View {
    let levels: [Double]
    var live = true
    var unit: CGFloat = 8

    private var heights: [Int] {
        let recent = Array(levels.suffix(5))
        return (0..<5).map { idx in
            let offset = idx - (5 - recent.count)
            let raw = offset >= 0 ? recent[offset] : 0.1
            return max(1, min(5, Int(ceil(raw * 5))))
        }
    }

    var body: some View {
        let blockH = unit * 0.55
        HStack(alignment: .bottom, spacing: unit * 0.35) {
            ForEach(0..<5, id: \.self) { col in
                VStack(spacing: unit * 0.22) {
                    ForEach(0..<heights[col], id: \.self) { _ in
                        RoundedRectangle(cornerRadius: Bauspiel.Radius.small, style: .continuous)
                            .fill(live ? BPalette.red : BPalette.soft3)
                            .frame(width: unit, height: blockH)
                    }
                }
            }
        }
        .frame(height: unit * 3.8, alignment: .bottom)
        .accessibilityHidden(true)
    }
}

/// Tactile Bauhaus red record circle / stop square with rim depth.
struct BauspielRecordButton: View {
    let recording: Bool
    var diameter: CGFloat = 44
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Color.clear.frame(width: diameter, height: diameter + 3)
        }
        .buttonStyle(BauspielRecordButtonStyle(recording: recording, diameter: diameter))
        .accessibilityLabel(recording ? L("Остановить запись") : L("Голосовой ввод"))
    }
}

private struct BauspielRecordButtonStyle: ButtonStyle {
    let recording: Bool
    let diameter: CGFloat
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        let pressed = configuration.isPressed
        let rim: CGFloat = diameter > 48 ? 4 : 3
        let side = recording ? diameter * 0.84 : diameter
        let radius = recording ? Bauspiel.Radius.large : diameter / 2
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        let travel = pressed && !reduceMotion ? rim : 0

        ZStack {
            shape.fill(BPalette.redRim)
                .frame(width: side, height: side)
                .offset(y: rim)
            shape.fill(pressed && reduceMotion ? BPalette.redRim : BPalette.red)
                .frame(width: side, height: side)
                .offset(y: travel)
            Image(systemName: recording ? "stop.fill" : "mic.fill")
                .font(.system(size: diameter * 0.38, weight: .bold))
                .foregroundStyle(BPalette.page)
                .offset(y: travel)
        }
        .frame(width: diameter, height: diameter)
        .padding(.bottom, rim)
        .frame(minWidth: BSize.target, minHeight: BSize.target)
        .contentShape(.rect)
        .animation(pressed ? BMotion.press : BMotion.release, value: pressed)
        .animation(reduceMotion ? .linear(duration: BMotion.Seconds.crossFade) : BMotion.move, value: recording)
    }
}
