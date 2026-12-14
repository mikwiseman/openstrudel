import SwiftUI

// WAI Design System 0.3 SwiftUI components for OpenStrudel across iOS and macOS.
// White canvas (#ffffff), soft paper (#f0f0f0), ink (#191919), Onest typography,
// Clonk pill controls with 1 pt rings and soft offset shadows (zero blurry glass),
// and three WAI direction colors: School warm peach (#fac581), Adult soft pink (#ed9dc4), Dev ink (#191919).

extension View {
    /// Sets text in one of WAI's Onest typographic roles, honoring Dynamic Type and Bold Text.
    func wai(_ role: WAI.Typography.Role) -> some View {
        modifier(WAITypeset(role: role))
    }

    /// Clonk hairline ink ring around a shape (`1 pt`, 10% or 6% ink opacity, full edge under Increase Contrast).
    func waiRing<S: InsettableShape>(_ shape: S, soft: Bool = false) -> some View {
        modifier(WAIRingModifier(shape: shape, soft: soft))
    }

    /// Clonk soft offset shadow (zero blurry glass; softened cleanly in dark mode).
    func waiShadow(_ shadow: WAI.Shadow) -> some View {
        modifier(WAIShadowModifier(shadow: shadow))
    }
}

private struct WAITypeset: ViewModifier {
    let role: WAI.Typography.Role
    @Environment(\.legibilityWeight) private var weight

    func body(content: Content) -> some View {
        let natural = role.size * 1.24
        content
            .font(role.font(boldText: weight == .bold))
            .tracking(role.size * role.tracking)
            .lineSpacing(max(0, role.lineHeight - natural))
    }
}

private struct WAIRingModifier<S: InsettableShape>: ViewModifier {
    let shape: S
    let soft: Bool
    @Environment(\.colorSchemeContrast) private var contrast

    func body(content: Content) -> some View {
        content.overlay {
            let color: Color = contrast == .increased
                ? WAI.Palette.edge
                : (soft ? WAI.Palette.ringSoft : WAI.Palette.ring)
            shape.strokeBorder(color, lineWidth: 1)
                .allowsHitTesting(false)
        }
    }
}

private struct WAIShadowModifier: ViewModifier {
    let shadow: WAI.Shadow
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let color = scheme == .dark
            ? Color.black.opacity(min(0.45, shadow.opacity * 2.1))
            : WAI.Palette.ink.opacity(shadow.opacity)
        content.shadow(color: color, radius: shadow.radius, x: 0, y: shadow.y)
    }
}

/// Gentle WAI tactile press settle (zero travel under Reduce Motion).
struct WAIPressMotion: ViewModifier {
    let pressed: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .scaleEffect(pressed && !reduceMotion ? 0.985 : 1)
            .opacity(pressed ? 0.92 : 1)
            .animation(WAI.Motion.press, value: pressed)
    }
}

// MARK: - Clonk Pill Buttons

/// Primary action: solid deep ink pill (#191919 / #f0f0f0) with Onest Medium text and soft depth.
struct WAIPrimaryButtonStyle: ButtonStyle {
    var wide = false
    var compact = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let height: CGFloat = compact ? WAI.Control.s : (wide ? WAI.Control.l : WAI.Control.regular)
        configuration.label
            .wai(compact ? WAI.Typography.chip : WAI.Typography.button)
            .lineLimit(2)
            .multilineTextAlignment(.center)
            .foregroundStyle(isEnabled ? WAI.Palette.onDark : WAI.Palette.ink3)
            .padding(.horizontal, wide ? 26 : (compact ? 16 : WAI.Control.buttonPadding))
            .frame(minWidth: compact ? 56 : 76, maxWidth: wide ? .infinity : nil, minHeight: height)
            .background(
                isEnabled ? (configuration.isPressed ? WAI.Palette.dark2 : WAI.Palette.ink) : WAI.Palette.paper,
                in: Capsule()
            )
            .waiShadow(isEnabled ? WAI.Shadows.control : WAI.Shadow(opacity: 0, radius: 0, y: 0))
            .contentShape(Capsule())
            .modifier(WAIPressMotion(pressed: configuration.isPressed && isEnabled))
    }
}

/// Secondary Clonk button: crisp white pill with 1 pt ink ring and soft offset shadow.
struct WAISecondaryButtonStyle: ButtonStyle {
    var wide = false
    var compact = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let height: CGFloat = compact ? WAI.Control.s : (wide ? WAI.Control.l : WAI.Control.regular)
        configuration.label
            .wai(compact ? WAI.Typography.chip : WAI.Typography.button)
            .lineLimit(2)
            .multilineTextAlignment(.center)
            .foregroundStyle(isEnabled ? WAI.Palette.ink : WAI.Palette.ink3)
            .padding(.horizontal, wide ? 24 : (compact ? 16 : WAI.Control.buttonPadding))
            .frame(minWidth: compact ? 56 : 72, maxWidth: wide ? .infinity : nil, minHeight: height)
            .background(
                configuration.isPressed ? WAI.Palette.paper : WAI.Palette.canvas,
                in: Capsule()
            )
            .waiRing(Capsule(), soft: !isEnabled)
            .waiShadow(isEnabled ? WAI.Shadows.control : WAI.Shadow(opacity: 0, radius: 0, y: 0))
            .contentShape(Capsule())
            .modifier(WAIPressMotion(pressed: configuration.isPressed && isEnabled))
    }
}

/// Quiet WAI pill: soft paper fill (#f0f0f0), zero shadow, calm ink label.
struct WAIQuietButtonStyle: ButtonStyle {
    var compact = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let height: CGFloat = compact ? WAI.Control.s : WAI.Control.regular
        configuration.label
            .wai(compact ? WAI.Typography.chip : WAI.Typography.button)
            .lineLimit(2)
            .multilineTextAlignment(.center)
            .foregroundStyle(isEnabled ? WAI.Palette.ink : WAI.Palette.ink3)
            .padding(.horizontal, compact ? 14 : 18)
            .frame(minHeight: height)
            .background(
                configuration.isPressed ? WAI.Palette.tile : WAI.Palette.paper,
                in: Capsule()
            )
            .contentShape(Capsule())
            .modifier(WAIPressMotion(pressed: configuration.isPressed && isEnabled))
    }
}

/// Circular WAI icon pill button (quiet paper or elevated canvas).
struct WAIIconCircleButtonStyle: ButtonStyle {
    var elevated = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(isEnabled ? WAI.Palette.ink : WAI.Palette.ink3)
            .frame(width: WAI.Control.iconBlock, height: WAI.Control.iconBlock)
            .background(
                elevated
                    ? (configuration.isPressed ? WAI.Palette.paper : WAI.Palette.canvas)
                    : (configuration.isPressed ? WAI.Palette.tile : WAI.Palette.paper),
                in: Circle()
            )
            .overlay {
                if elevated {
                    Circle().strokeBorder(WAI.Palette.ring, lineWidth: 1)
                }
            }
            .waiShadow(elevated && isEnabled ? WAI.Shadows.control : WAI.Shadow(opacity: 0, radius: 0, y: 0))
            .frame(width: WAI.Control.target, height: WAI.Control.target)
            .contentShape(Circle())
            .modifier(WAIPressMotion(pressed: configuration.isPressed && isEnabled))
    }
}

extension ButtonStyle where Self == WAIPrimaryButtonStyle {
    static var waiPrimary: WAIPrimaryButtonStyle { WAIPrimaryButtonStyle() }
    static var waiPrimaryCompact: WAIPrimaryButtonStyle { WAIPrimaryButtonStyle(compact: true) }
    static var waiPrimaryWide: WAIPrimaryButtonStyle { WAIPrimaryButtonStyle(wide: true) }
}

extension ButtonStyle where Self == WAISecondaryButtonStyle {
    static var waiSecondary: WAISecondaryButtonStyle { WAISecondaryButtonStyle() }
    static var waiSecondaryCompact: WAISecondaryButtonStyle { WAISecondaryButtonStyle(compact: true) }
    static var waiSecondaryWide: WAISecondaryButtonStyle { WAISecondaryButtonStyle(wide: true) }
}

extension ButtonStyle where Self == WAIQuietButtonStyle {
    static var waiQuiet: WAIQuietButtonStyle { WAIQuietButtonStyle() }
    static var waiQuietCompact: WAIQuietButtonStyle { WAIQuietButtonStyle(compact: true) }
}

extension ButtonStyle where Self == WAIIconCircleButtonStyle {
    static var waiIcon: WAIIconCircleButtonStyle { WAIIconCircleButtonStyle() }
    static var waiIconElevated: WAIIconCircleButtonStyle { WAIIconCircleButtonStyle(elevated: true) }
}

// MARK: - WAI Status Indicators & Activity

enum WAIStatusKind: Equatable {
    case voice
    case working
    case done
    case needsYou
    case failed
}

/// Clean circular WAI state badge using WAI direction & operational colors.
struct WAIStatusSign: View {
    let kind: WAIStatusKind
    var size: CGFloat = 14

    var body: some View {
        Group {
            switch kind {
            case .voice:
                Circle().fill(WAI.Palette.red)
            case .working:
                Circle().fill(WAI.Palette.blue)
            case .done:
                ZStack {
                    Circle().fill(WAI.Palette.greenTint)
                    Image(systemName: "checkmark")
                        .font(.system(size: size * 0.54, weight: .semibold))
                        .foregroundStyle(WAI.Palette.green)
                }
            case .needsYou:
                ZStack {
                    Circle().fill(WAI.Palette.school)
                    Text("!")
                        .font(WAI.Typography.font(size * 0.62, weight: .bold))
                        .foregroundStyle(Color(red: 25/255, green: 25/255, blue: 25/255))
                }
            case .failed:
                ZStack {
                    Circle().fill(WAI.Palette.redTint)
                    Image(systemName: "xmark")
                        .font(.system(size: size * 0.5, weight: .semibold))
                        .foregroundStyle(WAI.Palette.red)
                }
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// Three gentle WAI dots for active working/building states.
struct WAIWritingDots: View {
    var dot: CGFloat = 6
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var start = Date.now

    var body: some View {
        TimelineView(.animation) { context in
            let elapsed = context.date.timeIntervalSince(start)
            HStack(spacing: dot * 0.55) {
                ForEach(0..<3, id: \.self) { index in
                    let place = Self.place(of: index, at: elapsed, reduceMotion: reduceMotion)
                    Circle()
                        .fill(WAI.Palette.ink)
                        .frame(width: dot, height: dot)
                        .offset(y: place.offset)
                        .opacity(place.opacity)
                }
            }
            .frame(height: dot + 4)
        }
        .onAppear { start = .now }
        .accessibilityHidden(true)
    }

    static func place(of index: Int, at elapsed: TimeInterval, reduceMotion: Bool) -> (offset: CGFloat, opacity: Double) {
        if reduceMotion {
            let phase = (elapsed + Double(index) * 0.33).truncatingRemainder(dividingBy: 1.0)
            return (0, 0.35 + 0.65 * (0.5 + 0.5 * cos(phase * 2 * .pi)))
        }
        let inLoop = elapsed.truncatingRemainder(dividingBy: 0.9)
        let hopStart = Double(index) * 0.24
        guard inLoop >= hopStart, inLoop < hopStart + 0.3 else { return (0, 0.45) }
        let t = (inLoop - hopStart) / 0.3
        return (-3 * sin(t * .pi), 0.45 + 0.55 * sin(t * .pi))
    }
}

// MARK: - Progress, Cards, Fields, Segmented Controls & Voice

/// Clean 10-segment WAI pill progress track.
struct WAIProgressBar: View {
    enum Tone { case working, waiting, done, failed, idle }
    let fraction: Double
    var tone: Tone = .working
    var label: String = L("Прогресс")

    private var fillColor: Color {
        switch tone {
        case .working: WAI.Palette.blue
        case .waiting: WAI.Palette.school
        case .done: WAI.Palette.green
        case .failed: WAI.Palette.red
        case .idle: WAI.Palette.ink3
        }
    }

    var body: some View {
        HStack(spacing: WAI.Control.progressGap) {
            ForEach(0..<10, id: \.self) { index in
                let part = min(1, max(0, fraction * 10 - Double(index)))
                GeometryReader { geometry in
                    ZStack(alignment: .leading) {
                        Capsule().fill(WAI.Palette.paper)
                        if part > 0 {
                            Capsule().fill(fillColor).frame(width: geometry.size.width * part)
                        }
                    }
                }
                .frame(height: WAI.Control.progressHeight)
            }
        }
        .frame(maxWidth: 240)
        .environment(\.layoutDirection, .leftToRight)
        .accessibilityElement()
        .accessibilityLabel(label)
        .accessibilityValue("\(Int(min(1, max(0, fraction)) * 100))%")
    }
}

/// Clonk card container: 24 pt continuous radius on white canvas with 1 pt soft ink ring and subtle Clonk shadow.
struct WAICard<Content: View>: View {
    var radius: CGFloat = WAI.Radius.xl
    var fill: Color = WAI.Palette.canvas
    var stroke: Color? = nil
    var elevated: Bool = true
    @ViewBuilder let content: Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        content
            .background(fill, in: shape)
            .overlay {
                if let stroke {
                    shape.strokeBorder(stroke, lineWidth: 1.5).allowsHitTesting(false)
                } else {
                    shape.strokeBorder(WAI.Palette.ringSoft, lineWidth: 1).allowsHitTesting(false)
                }
            }
            .waiShadow(elevated ? WAI.Shadows.sheet : WAI.Shadow(opacity: 0, radius: 0, y: 0))
    }
}

struct WAISearchField: View {
    @Binding var query: String
    let prompt: String
    let identifier: String
    var isActive = true
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(WAI.Palette.ink3)
                .accessibilityHidden(true)
            TextField(prompt, text: $query, prompt: Text(prompt).foregroundStyle(WAI.Palette.ink2))
                .focused($focused)
                .onChange(of: isActive) { _, active in
                    if !active { focused = false }
                }
                .textFieldStyle(.plain)
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
                .wai(WAI.Typography.body)
                .foregroundStyle(WAI.Palette.ink)
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .accessibilityLabel(L("Clear search"))
                        .font(.system(size: 14))
                        .foregroundStyle(WAI.Palette.ink3)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.leading, 16)
        .padding(.trailing, query.isEmpty ? 16 : 2)
        .frame(minHeight: 44)
        .background(WAI.Palette.canvas, in: Capsule())
        .waiRing(Capsule())
        .accessibilityIdentifier(identifier)
    }
}

/// Clean WAI rounded text field with 1 pt ink ring (2 pt ink ring when focused).
struct WAIField<Content: View>: View {
    let focused: Bool
    var pill: Bool = false
    @ViewBuilder let content: Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: pill ? WAI.Radius.pill : 14, style: .continuous)
        HStack(spacing: 8) { content }
            .wai(WAI.Typography.body)
            .foregroundStyle(WAI.Palette.ink)
            .padding(.horizontal, WAI.Control.fieldPadding)
            .padding(.vertical, 8)
            .frame(minHeight: WAI.Control.regular)
            .background(WAI.Palette.canvas, in: shape)
            .overlay {
                shape.strokeBorder(
                    focused ? WAI.Palette.ink : WAI.Palette.ring,
                    lineWidth: focused ? 2 : 1
                )
                .allowsHitTesting(false)
            }
            .animation(WAI.Motion.dur1, value: focused)
    }
}

/// WAI `.seg` pill segmented control: paper pill tray, elevated canvas active pill.
struct WAISegmentedControl<Value: Hashable>: View {
    let options: [(value: Value, title: String)]
    @Binding var selection: Value
    var label: String
    @Namespace private var chosen
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        if textSize.isAccessibilitySize {
            Menu {
                Picker(label, selection: $selection) {
                    ForEach(options, id: \.value) { option in
                        Text(option.title).tag(option.value)
                    }
                }
                .pickerStyle(.inline)
            } label: {
                HStack(spacing: 10) {
                    Text(options.first { $0.value == selection }?.title ?? label)
                        .wai(WAI.Typography.rowTitle)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.system(size: 16, weight: .semibold))
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 8)
                .frame(minHeight: 44)
                .foregroundStyle(WAI.Palette.ink)
                .background(WAI.Palette.paper, in: RoundedRectangle(cornerRadius: WAI.Radius.l))
            }
            .accessibilityLabel(label)
            .accessibilityValue(options.first { $0.value == selection }?.title ?? "")
        } else {
            segments
        }
    }

    private var segments: some View {
        HStack(spacing: 2) {
            ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                let isChosen = option.value == selection
                Button {
                    selection = option.value
                } label: {
                    Text(option.title)
                        .wai(WAI.Typography.chip)
                        .lineLimit(1)
                        .minimumScaleFactor(0.75)
                        .foregroundStyle(isChosen ? WAI.Palette.ink : WAI.Palette.ink2)
                        .padding(.horizontal, WAI.Control.segmentPadding)
                        .frame(maxWidth: .infinity, minHeight: WAI.Control.segment)
                        .background {
                            if isChosen {
                                Capsule()
                                    .fill(WAI.Palette.canvas)
                                    .overlay { Capsule().strokeBorder(WAI.Palette.ringSoft, lineWidth: 1) }
                                    .shadow(color: WAI.Palette.ink.opacity(0.08), radius: 4, y: 2)
                                    .matchedGeometryEffect(id: "wai-seg-chosen", in: chosen)
                            }
                        }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isChosen ? .isSelected : [])
            }
        }
        .padding(WAI.Control.trayInset)
        .background(WAI.Palette.paper, in: Capsule())
        .waiRing(Capsule(), soft: true)
        .animation(reduceMotion ? nil : WAI.Motion.dur1, value: selection)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }
}

/// Live microphone pill equalizer bars for voice capture.
struct WAIVoiceBars: View {
    let levels: [Double]
    var live = true
    var barWidth: CGFloat = 4

    private var samples: [Double] {
        let recent = Array(levels.suffix(7))
        return (0..<7).map { idx in
            let offset = idx - (7 - recent.count)
            let raw = offset >= 0 ? recent[offset] : 0.14
            return max(0.18, min(1.0, raw))
        }
    }

    var body: some View {
        HStack(alignment: .center, spacing: 3) {
            ForEach(0..<7, id: \.self) { col in
                Capsule()
                    .fill(live ? WAI.Palette.red : WAI.Palette.ink3)
                    .frame(width: barWidth, height: max(6, CGFloat(samples[col]) * 26))
            }
        }
        .frame(height: 28)
        .accessibilityHidden(true)
    }
}

/// Circular WAI voice record / stop pill button.
struct WAIRecordButton: View {
    let recording: Bool
    var diameter: CGFloat = 44
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ZStack {
                RoundedRectangle(cornerRadius: recording ? 14 : diameter / 2, style: .continuous)
                    .fill(recording ? WAI.Palette.red : WAI.Palette.paper)
                    .frame(width: diameter, height: diameter)
                    .overlay {
                        if !recording {
                            Circle().strokeBorder(WAI.Palette.ring, lineWidth: 1)
                        }
                    }
                    .waiShadow(WAI.Shadows.control)
                Image(systemName: recording ? "stop.fill" : "mic.fill")
                    .font(.system(size: diameter * 0.36, weight: .semibold))
                    .foregroundStyle(recording ? Color.white : WAI.Palette.red)
            }
            .frame(minWidth: WAI.Control.target, minHeight: WAI.Control.target)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .animation(WAI.Motion.dur1, value: recording)
        .accessibilityLabel(recording ? L("Остановить запись") : L("Голосовой ввод"))
    }
}
