import SwiftUI

/// Projects: pick any connected app or repository (AiGid, OpenStrudel, Wai School, BBF apps, GitHub App repos),
/// speak or type a change, review the Plan Card, watch live 10-block Bauhaus progress, verify preview/diff/checks,
/// ship to production, or roll back in one tap.
struct ProjectsView: View {
    enum Filter: String, CaseIterable {
        case all, waiting, running
        var title: String {
            switch self {
            case .all: return L("Все")
            case .waiting: return L("Ждут")
            case .running: return L("В работе")
            }
        }
    }

    @EnvironmentObject private var library: DeviceLibrary
    @EnvironmentObject private var projects: ProjectsModel
    @Environment(\.openURL) private var openURL
    var embedded = false
    var onDiscussProject: ((HomeProject) -> Void)? = nil
    @State private var filter: Filter = .all
    @State private var search = ""
    @FocusState private var searchFocused: Bool
    @State private var selectedItem: HomeProject?

    private var filtered: [HomeProject] {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return projects.items.filter { item in
            let matchesFilter: Bool = switch filter {
            case .all: true
            case .waiting: item.project.needsAttention
            case .running: item.project.isRunning
            }
            guard matchesFilter else { return false }
            guard !query.isEmpty else { return true }
            return item.project.name.lowercased().contains(query)
                || item.project.repo.lowercased().contains(query)
                || item.project.id.lowercased().contains(query)
        }
    }

    private var pendingProposals: [(HomeClient, ProjectSummary, ProjectProposal)] {
        projects.items.flatMap { item -> [(HomeClient, ProjectSummary, ProjectProposal)] in
            guard let home = library.teamHomes.first(where: { $0.id == item.homeID }) else { return [] }
            return item.project.pendingProposals.map { (home, item.project, $0) }
        }
    }

    private var awaitingShip: [(HomeClient, ProjectSummary, ProjectRun)] {
        projects.items.compactMap { item in
            guard let home = library.teamHomes.first(where: { $0.id == item.homeID }),
                  let run = item.project.activeRun, run.isWaitingForShip else { return nil }
            return (home, item.project, run)
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                headerBlock
                if let error = projects.errorMessage {
                    BauspielSurface(radius: Bauspiel.Radius.large, fill: Bauspiel.Palette.soft, stroke: Bauspiel.Palette.red) {
                        HStack(spacing: 10) {
                            BauspielSign(kind: .failed, size: 16)
                            Text(UserFacingError.text(error))
                                .bauspiel(Bauspiel.Typography.note)
                                .foregroundStyle(Bauspiel.Palette.ink)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                if !pendingProposals.isEmpty || !awaitingShip.isEmpty {
                    attentionSection
                }
                controlsRow
                if filtered.isEmpty {
                    emptyBlock
                } else {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        ForEach(filtered) { item in
                            Button { selectedItem = item } label: {
                                ProjectCardRow(item: item, showHome: library.teamHomes.count > 1)
                            }
                            .buttonStyle(ProjectCardPressStyle())
                            .accessibilityIdentifier("project-" + item.project.id)
                        }
                    }
                }
            }
            .frame(maxWidth: NewsLayout.column, alignment: .leading)
            .padding(.horizontal, embedded ? HomeMetrics.margin : 24)
            .padding(.top, embedded ? 10 : 20)
            .padding(.bottom, 32)
            .frame(maxWidth: .infinity)
        }
        .background(Bauspiel.Palette.page)
        .scrollIndicators(.hidden)
        .accessibilityIdentifier("homeProjects")
        .sheet(item: $selectedItem) { item in
            if let home = library.teamHomes.first(where: { $0.id == item.homeID }) {
                ProjectDetailView(home: home, projectID: item.project.id, onDiscuss: onDiscussProject.map { cb in { cb(item) } })
                    .environmentObject(library)
                    .environmentObject(projects)
                    .modifier(InterfaceLanguage())
            }
        }
        .task {
            await projects.refresh(library.teamHomes, quiet: projects.loaded)
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(projects.hasActiveWork ? 3 : 12)) } catch { break }
                await projects.refresh(library.teamHomes, quiet: true)
            }
        }
    }

    private var headerBlock: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                if !embedded {
                    Text(L("Проекты"))
                        .bauspiel(Bauspiel.Typography.display)
                        .foregroundStyle(Bauspiel.Palette.ink)
                        .accessibilityAddTraits(.isHeader)
                }
                Text(L("Меняйте любой проект голосом или текстом — от плана до выкатки"))
                    .bauspiel(Bauspiel.Typography.note)
                    .foregroundStyle(Bauspiel.Palette.grey)
            }
            Spacer(minLength: 8)
            Button {
                Task { await projects.refresh(library.teamHomes, quiet: false) }
            } label: {
                if projects.loading {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 14, weight: .bold))
                }
            }
            .buttonStyle(.bauspielIconBlock)
            .accessibilityLabel(L("Обновить проекты"))
            .accessibilityIdentifier("refreshProjects")
        }
    }

    private var attentionSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                BauspielSign(kind: .needsYou, size: 15)
                Text(L("Ждёт решения"))
                    .bauspiel(Bauspiel.Typography.label)
                    .foregroundStyle(Bauspiel.Palette.ink)
            }
            ForEach(pendingProposals, id: \.2.id) { home, app, proposal in
                ProposalActionBlock(home: home, appName: app.name, proposal: proposal)
            }
            ForEach(awaitingShip, id: \.2.id) { home, app, run in
                ShipActionBlock(home: home, appName: app.name, run: run)
            }
        }
    }

    private var controlsRow: some View {
        VStack(alignment: .leading, spacing: 10) {
            BauspielSwitcher(
                options: Filter.allCases.map { ($0, $0.title) },
                selection: $filter,
                label: L("Фильтр проектов")
            )
            if projects.items.count > 4 || !search.isEmpty {
                BauspielFieldBlock(focused: searchFocused) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(Bauspiel.Palette.grey)
                    TextField(L("Найти проект или репозиторий"), text: $search)
                        .textFieldStyle(.plain)
                        .focused($searchFocused)
                        .accessibilityIdentifier("projectsSearch")
                    if !search.isEmpty {
                        Button { search = "" } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 12, weight: .bold))
                                .foregroundStyle(Bauspiel.Palette.grey)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private var emptyBlock: some View {
        BauspielSurface(radius: Bauspiel.Radius.large) {
            VStack(alignment: .leading, spacing: 8) {
                Text(projects.loaded ? L("Проекты пока не подключены") : L("Загружаем проекты…"))
                    .bauspiel(Bauspiel.Typography.heading)
                    .foregroundStyle(Bauspiel.Palette.ink)
                Text(L("Подключите GitHub App или добавьте проект в OpenStrudel Home — он появится здесь автоматически."))
                    .bauspiel(Bauspiel.Typography.note)
                    .foregroundStyle(Bauspiel.Palette.grey)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

// MARK: - Project Row Card

private struct ProjectCardRow: View {
    let item: HomeProject
    let showHome: Bool

    private var project: ProjectSummary { item.project }

    var body: some View {
        BauspielSurface(radius: Bauspiel.Radius.large) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .center, spacing: 10) {
                    statusSign
                    VStack(alignment: .leading, spacing: 2) {
                        Text(project.name)
                            .bauspiel(Bauspiel.Typography.heading)
                            .foregroundStyle(Bauspiel.Palette.ink)
                            .lineLimit(1)
                        Text(showHome ? "\(project.repo) · \(item.homeName)" : project.repo)
                            .bauspiel(Bauspiel.Typography.meta)
                            .foregroundStyle(Bauspiel.Palette.grey)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 8)
                    Image(systemName: "chevron.forward")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Bauspiel.Palette.grey)
                }

                // Target chips
                HStack(spacing: 6) {
                    ForEach(project.targets.prefix(4)) { target in
                        Text(target.badgeLabel)
                            .bauspiel(Bauspiel.Typography.smallLabel)
                            .foregroundStyle(Bauspiel.Palette.ink)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Bauspiel.Palette.page, in: RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                    }
                    if project.environments.devUrl != nil {
                        Text("DEV")
                            .bauspiel(Bauspiel.Typography.smallLabel)
                            .foregroundStyle(Bauspiel.Palette.blue)
                    }
                    if project.environments.prodUrl != nil {
                        Text("PROD")
                            .bauspiel(Bauspiel.Typography.smallLabel)
                            .foregroundStyle(Bauspiel.Palette.green)
                    }
                }

                if let run = project.activeRun {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            if run.isWaitingForShip {
                                BauspielSign(kind: .needsYou, size: 12)
                            } else {
                                BauspielWritingDots(dot: 5)
                            }
                            Text(run.localizedState)
                                .bauspiel(Bauspiel.Typography.smallLabel)
                                .foregroundStyle(run.isWaitingForShip ? Bauspiel.Palette.ink : Bauspiel.Palette.blue)
                            Spacer(minLength: 4)
                            Text(run.provider.uppercased())
                                .bauspiel(Bauspiel.Typography.meta)
                                .foregroundStyle(Bauspiel.Palette.grey)
                        }
                        BauspielProgressBlocks(
                            fraction: run.progressFraction,
                            tone: run.isWaitingForShip ? .waiting : .working,
                            label: run.localizedState
                        )
                    }
                    .padding(.top, 2)
                } else if let latest = project.recentRuns.first {
                    HStack(spacing: 6) {
                        Text(latest.localizedState)
                            .bauspiel(Bauspiel.Typography.meta)
                            .foregroundStyle(latest.state == "failed" ? Bauspiel.Palette.red : Bauspiel.Palette.grey)
                        if let diff = latest.diffSummary {
                            Text("· " + diff)
                                .bauspiel(Bauspiel.Typography.meta)
                                .foregroundStyle(Bauspiel.Palette.grey)
                                .lineLimit(1)
                        }
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    @ViewBuilder private var statusSign: some View {
        if project.needsAttention {
            BauspielSign(kind: .needsYou, size: 16)
        } else if project.isRunning {
            BauspielSign(kind: .working, size: 14)
        } else if project.recentRuns.first?.state == "completed" || project.environments.prodUrl != nil {
            BauspielSign(kind: .done, size: 14)
        } else if project.recentRuns.first?.state == "failed" {
            BauspielSign(kind: .failed, size: 14)
        } else {
            RoundedRectangle(cornerRadius: Bauspiel.Radius.small, style: .continuous)
                .fill(Bauspiel.Palette.ink)
                .frame(width: 10, height: 10)
        }
    }
}

private struct ProjectCardPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.88 : 1)
            .modifier(BauspielFlatPress(pressed: configuration.isPressed))
    }
}

// MARK: - Plan & Ship Approval Blocks

private struct ProposalActionBlock: View {
    @EnvironmentObject private var library: DeviceLibrary
    @EnvironmentObject private var projects: ProjectsModel
    let home: HomeClient
    let appName: String
    let proposal: ProjectProposal

    private var busy: Bool { projects.busyIDs.contains(proposal.id) }

    var body: some View {
        BauspielSurface(radius: Bauspiel.Radius.large, fill: Bauspiel.Palette.soft, stroke: Bauspiel.Palette.yellowEdge) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 8) {
                    BauspielSign(kind: .needsYou, size: 15)
                    Text("\(appName) · v\(proposal.version)")
                        .bauspiel(Bauspiel.Typography.heading)
                        .foregroundStyle(Bauspiel.Palette.ink)
                    Spacer()
                    Text(proposal.provider.uppercased())
                        .bauspiel(Bauspiel.Typography.smallLabel)
                        .foregroundStyle(Bauspiel.Palette.grey)
                }
                Text(proposal.goal)
                    .bauspiel(Bauspiel.Typography.body)
                    .foregroundStyle(Bauspiel.Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text("\(proposal.repo) · \(proposal.targets.joined(separator: ", "))")
                    .bauspiel(Bauspiel.Typography.meta)
                    .foregroundStyle(Bauspiel.Palette.grey)
                HStack(spacing: Bauspiel.Size.buttonGap) {
                    Button(L("Одобрить и собрать")) {
                        Task { await projects.decide(on: home, proposal: proposal, action: "approve", allHomes: library.teamHomes) }
                    }
                    .buttonStyle(.bauspielInk)
                    .disabled(busy)
                    .accessibilityIdentifier("approveProposal-" + proposal.id)

                    Button(L("Отменить")) {
                        Task { await projects.decide(on: home, proposal: proposal, action: "cancel", allHomes: library.teamHomes) }
                    }
                    .buttonStyle(.bauspielSoft)
                    .disabled(busy)
                    if busy { ProgressView().controlSize(.small) }
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct ShipActionBlock: View {
    @EnvironmentObject private var library: DeviceLibrary
    @EnvironmentObject private var projects: ProjectsModel
    @Environment(\.openURL) private var openURL
    let home: HomeClient
    let appName: String
    let run: ProjectRun

    private var busy: Bool { projects.busyIDs.contains(run.id) }

    var body: some View {
        BauspielSurface(radius: Bauspiel.Radius.large, fill: Bauspiel.Palette.soft, stroke: Bauspiel.Palette.yellowEdge) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 8) {
                    BauspielSign(kind: .needsYou, size: 15)
                    Text(L("\(appName) готов к выкатке"))
                        .bauspiel(Bauspiel.Typography.heading)
                        .foregroundStyle(Bauspiel.Palette.ink)
                }
                if let diff = run.diffSummary {
                    Text(diff)
                        .bauspiel(Bauspiel.Typography.note)
                        .foregroundStyle(Bauspiel.Palette.ink)
                }
                if let checks = run.checksOutput, !checks.isEmpty {
                    Text(checks)
                        .bauspiel(Bauspiel.Typography.meta)
                        .foregroundStyle(Bauspiel.Palette.grey)
                        .lineLimit(3)
                }
                BauspielProgressBlocks(fraction: run.progressFraction, tone: .waiting, label: run.localizedState)
                HStack(spacing: Bauspiel.Size.buttonGap) {
                    Button(L("Выкатить в прод")) {
                        Task { await projects.ship(on: home, run: run, allHomes: library.teamHomes) }
                    }
                    .buttonStyle(.bauspielInk)
                    .disabled(busy)
                    .accessibilityIdentifier("shipRun-" + run.id)

                    if let raw = run.previewUrl, let url = URL(string: raw) {
                        Button(L("Preview")) { openURL(url) }
                            .buttonStyle(.bauspielSoft)
                    }
                    if let raw = run.pullUrl, let url = URL(string: raw) {
                        Button("PR") { openURL(url) }
                            .buttonStyle(.bauspielSoft)
                    }
                    if busy { ProgressView().controlSize(.small) }
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

// MARK: - Project Detail Sheet (Voice + Text Change Composer & Live Runs)

struct ProjectDetailView: View {
    @EnvironmentObject private var library: DeviceLibrary
    @EnvironmentObject private var projects: ProjectsModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    let home: HomeClient
    let projectID: String
    var onDiscuss: (() -> Void)? = nil

    @State private var goal = ""
    @State private var selectedTargets: Set<String> = []
    @State private var provider = "codex"
    @State private var submitting = false
    @State private var submitError: String?
    @State private var rollbackTarget: ProjectRun?
    @StateObject private var voice = VoiceCapture()
    @ObservedObject private var dictationAssets = DictationAssets.shared
    @State private var showDictation = false
    @FocusState private var goalFocused: Bool

    private var project: ProjectSummary? {
        projects.items.first(where: { $0.homeID == home.id && $0.project.id == projectID })?.project
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                if let project {
                    VStack(alignment: .leading, spacing: 20) {
                        projectHeader(project)
                        changeComposer(project)
                        if !project.pendingProposals.isEmpty {
                            VStack(alignment: .leading, spacing: 10) {
                                Text(L("Ожидают одобрения"))
                                    .bauspiel(Bauspiel.Typography.label)
                                    .foregroundStyle(Bauspiel.Palette.ink)
                                ForEach(project.pendingProposals) { proposal in
                                    ProposalActionBlock(home: home, appName: project.name, proposal: proposal)
                                }
                            }
                        }
                        if !project.recentRuns.isEmpty {
                            VStack(alignment: .leading, spacing: 12) {
                                Text(L("Сборки и выкатки"))
                                    .bauspiel(Bauspiel.Typography.label)
                                    .foregroundStyle(Bauspiel.Palette.ink)
                                ForEach(project.recentRuns) { run in
                                    ProjectRunCard(home: home, run: run) { rollbackTarget = run }
                                }
                            }
                        }
                    }
                    .padding(20)
                    .frame(maxWidth: NewsLayout.column, alignment: .leading)
                    .frame(maxWidth: .infinity)
                } else {
                    ProgressView().padding(40)
                }
            }
            .background(Bauspiel.Palette.page)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L("Готово")) { dismiss() }
                        .accessibilityIdentifier("closeProjectDetail")
                }
            }
            .sheet(isPresented: $showDictation) {
                DictationSetupView(speechQuery: home.speechQuery) { Task { await startVoice() } }
                    .environmentObject(home)
                    .modifier(InterfaceLanguage())
            }
            .alert(
                L("Откатить выкатку?"),
                isPresented: Binding(get: { rollbackTarget != nil }, set: { if !$0 { rollbackTarget = nil } })
            ) {
                Button(L("Отмена"), role: .cancel) { rollbackTarget = nil }
                Button(L("Откатить"), role: .destructive) {
                    guard let run = rollbackTarget else { return }
                    rollbackTarget = nil
                    Task { await projects.rollback(on: home, run: run, reason: "Owner requested rollback from OpenStrudel", allHomes: library.teamHomes) }
                }
            } message: {
                Text(L("Предыдущая версия будет восстановлена в продакшене или откроется revert PR."))
            }
            .onAppear {
                if let project {
                    if selectedTargets.isEmpty, let first = project.targets.first?.name {
                        selectedTargets = [first]
                    }
                    if let firstProvider = project.allowedProviders.first {
                        provider = firstProvider
                    }
                }
                attachVoice()
            }
            .onDisappear { voice.detach() }
        }
        #if os(macOS)
        .frame(minWidth: 580, idealWidth: 640, minHeight: 560, idealHeight: 680)
        #endif
    }

    private func projectHeader(_ project: ProjectSummary) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(project.name)
                .bauspiel(Bauspiel.Typography.display)
                .foregroundStyle(Bauspiel.Palette.ink)
            Text("\(project.repo) · \(project.defaultBranch)")
                .bauspiel(Bauspiel.Typography.meta)
                .foregroundStyle(Bauspiel.Palette.grey)
            if project.environments.devUrl != nil || project.environments.prodUrl != nil || onDiscuss != nil {
                HStack(spacing: 8) {
                    if let onDiscuss {
                        Button {
                            dismiss()
                            onDiscuss()
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "bubble.left.fill").font(.system(size: 11, weight: .bold))
                                Text(L("Обсудить в чате"))
                            }
                        }
                        .buttonStyle(.bauspielInk)
                        .accessibilityIdentifier("discussProjectInChat")
                    }
                    if let dev = project.environments.devUrl, let url = URL(string: dev) {
                        Button { openURL(url) } label: {
                            HStack(spacing: 6) {
                                BauspielSign(kind: .working, size: 10)
                                Text("Dev Preview")
                            }
                        }
                        .buttonStyle(.bauspielSoft)
                    }
                    if let prod = project.environments.prodUrl, let url = URL(string: prod) {
                        Button { openURL(url) } label: {
                            HStack(spacing: 6) {
                                BauspielSign(kind: .done, size: 10)
                                Text("Production")
                            }
                        }
                        .buttonStyle(.bauspielSoft)
                    }
                }
            }
        }
    }

    private func changeComposer(_ project: ProjectSummary) -> some View {
        BauspielSurface(radius: Bauspiel.Radius.large) {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .center, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(L("Что изменить?"))
                            .bauspiel(Bauspiel.Typography.heading)
                            .foregroundStyle(Bauspiel.Palette.ink)
                        Text(L("Продиктуйте голосом или напишите задачу"))
                            .bauspiel(Bauspiel.Typography.meta)
                            .foregroundStyle(Bauspiel.Palette.grey)
                    }
                    Spacer()
                    if voice.phase == .recording {
                        BauspielVoiceSkyline(levels: voice.levels, live: true)
                    }
                    BauspielRecordButton(recording: voice.phase == .recording, diameter: 44) {
                        if voice.phase == .recording {
                            voice.finish(send: false)
                        } else {
                            Task { await startVoice() }
                        }
                    }
                    .accessibilityIdentifier("projectVoiceInput")
                }

                if !voice.detail.isEmpty {
                    Text(L10n.serviceText(voice.detail))
                        .bauspiel(Bauspiel.Typography.meta)
                        .foregroundStyle(Bauspiel.Palette.blue)
                }

                BauspielFieldBlock(focused: goalFocused) {
                    TextField(L("Например: добавь тёмную тему в карточку и обнови сборку"), text: $goal, axis: .vertical)
                        .textFieldStyle(.plain)
                        .lineLimit(2...6)
                        .focused($goalFocused)
                        .accessibilityIdentifier("projectGoalField")
                }

                // Target selection
                if !project.targets.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(L("Куда доставить"))
                            .bauspiel(Bauspiel.Typography.smallLabel)
                            .foregroundStyle(Bauspiel.Palette.grey)
                        ScrollView(.horizontal) {
                            HStack(spacing: 8) {
                                ForEach(project.targets) { target in
                                    let on = selectedTargets.contains(target.name)
                                    Button {
                                        if on && selectedTargets.count > 1 { selectedTargets.remove(target.name) }
                                        else { selectedTargets.insert(target.name) }
                                    } label: {
                                        HStack(spacing: 6) {
                                            if on { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)) }
                                            Text("\(target.name) · \(target.badgeLabel)")
                                                .bauspiel(Bauspiel.Typography.smallLabel)
                                        }
                                        .foregroundStyle(on ? Bauspiel.Palette.onInk : Bauspiel.Palette.ink)
                                        .padding(.horizontal, 12)
                                        .frame(minHeight: 34)
                                        .background(on ? Bauspiel.Palette.ink : Bauspiel.Palette.page, in: RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                        .scrollIndicators(.hidden)
                    }
                }

                // Engine switcher
                if project.allowedProviders.count > 1 {
                    BauspielSwitcher(
                        options: project.allowedProviders.map { ($0, $0 == "claude" ? "Claude Code" : "Codex") },
                        selection: $provider,
                        label: L("Движок разработки")
                    )
                }

                if let submitError {
                    Text(UserFacingError.text(submitError))
                        .bauspiel(Bauspiel.Typography.meta)
                        .foregroundStyle(Bauspiel.Palette.red)
                }

                Button(submitting ? L("Готовим план…") : L("Предложить план")) {
                    submitProposal(project)
                }
                .buttonStyle(.bauspielInkWide)
                .disabled(submitting || goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityIdentifier("submitProjectProposal")
            }
            .padding(16)
        }
    }

    private func submitProposal(_ project: ProjectSummary) {
        let trimmed = goal.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let targets = selectedTargets.isEmpty ? [project.targets.first?.name ?? "pr"] : Array(selectedTargets)
        submitting = true
        submitError = nil
        Task {
            defer { submitting = false }
            do {
                _ = try await projects.propose(
                    on: home,
                    appId: project.id,
                    goal: trimmed,
                    targets: targets,
                    provider: provider,
                    allHomes: library.teamHomes
                )
                goal = ""
            } catch {
                submitError = error.localizedDescription
            }
        }
    }

    private func attachVoice() {
        voice.attach(context: "project:" + home.id + ":" + projectID) { text, _ in
            goal = goal.isEmpty ? text : goal + "\n" + text
            goalFocused = true
        }
        let query = home.speechQuery
        voice.useRecognizer { file in
            if home.health?.speechVersion == 1 {
                let settings: SpeechSettings = try await home.management("/v1/settings/speech" + query)
                if settings.provider == "elevenlabs" { return try await home.transcribeRecording(file, query: query) }
            }
            return try await ParakeetTranscriber.shared.transcribe(file: file)
        }
    }

    private func startVoice() async {
        let query = home.speechQuery
        do {
            if home.health?.speechVersion == 1 {
                let settings: SpeechSettings = try await home.management("/v1/settings/speech" + query)
                if settings.provider == "elevenlabs" {
                    guard settings.connected else { showDictation = true; return }
                    voice.useRecognizer({ file in try await home.transcribeRecording(file, query: query) }, detail: L("Распознаём в ElevenLabs…"))
                    voice.start()
                    return
                }
            }
            voice.useRecognizer(nil)
            await dictationAssets.check()
            if dictationAssets.state == .ready && UserDefaults.standard.bool(forKey: "openstrudel.dictationIntroduced") {
                voice.start()
            } else {
                showDictation = true
            }
        } catch {
            submitError = error.localizedDescription
        }
    }
}

// MARK: - Run Timeline & Receipt Card

private struct ProjectRunCard: View {
    @EnvironmentObject private var library: DeviceLibrary
    @EnvironmentObject private var projects: ProjectsModel
    @Environment(\.openURL) private var openURL
    let home: HomeClient
    let run: ProjectRun
    let onRollback: () -> Void
    @State private var expanded = false

    private var tone: BauspielProgressBlocks.Tone {
        switch run.state {
        case "awaiting_ship": return .waiting
        case "completed": return .done
        case "failed": return .failed
        case "rolled_back": return .idle
        default: return .working
        }
    }

    var body: some View {
        BauspielSurface(radius: Bauspiel.Radius.large) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    switch run.state {
                    case "awaiting_ship": BauspielSign(kind: .needsYou, size: 14)
                    case "completed": BauspielSign(kind: .done, size: 14)
                    case "failed": BauspielSign(kind: .failed, size: 14)
                    case "rolled_back": BauspielSign(kind: .needsYou, size: 14)
                    default: BauspielWritingDots(dot: 5)
                    }
                    Text(run.localizedState)
                        .bauspiel(Bauspiel.Typography.label)
                        .foregroundStyle(Bauspiel.Palette.ink)
                    Spacer()
                    Text("\(run.provider.uppercased()) · \(run.targets.joined(separator: ", "))")
                        .bauspiel(Bauspiel.Typography.meta)
                        .foregroundStyle(Bauspiel.Palette.grey)
                }

                BauspielProgressBlocks(fraction: run.progressFraction, tone: tone, label: run.localizedState)

                if !run.detail.isEmpty {
                    Text(run.detail)
                        .bauspiel(Bauspiel.Typography.note)
                        .foregroundStyle(Bauspiel.Palette.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }

                if let diff = run.diffSummary {
                    Text(diff)
                        .bauspiel(Bauspiel.Typography.meta)
                        .foregroundStyle(Bauspiel.Palette.grey)
                }

                // Links & actions
                HStack(spacing: 8) {
                    if run.isWaitingForShip {
                        Button(L("Выкатить в прод")) {
                            Task { await projects.ship(on: home, run: run, allHomes: library.teamHomes) }
                        }
                        .buttonStyle(.bauspielInk)
                        .disabled(projects.busyIDs.contains(run.id))
                    }
                    if let raw = run.previewUrl, let url = URL(string: raw) {
                        Button("Preview") { openURL(url) }.buttonStyle(.bauspielSoft)
                    }
                    if let raw = run.prodUrl, let url = URL(string: raw) {
                        Button("Prod") { openURL(url) }.buttonStyle(.bauspielSoft)
                    }
                    if let raw = run.pullUrl, let url = URL(string: raw) {
                        Button("PR #\(run.pullNumber ?? 0)") { openURL(url) }.buttonStyle(.bauspielSoft)
                    }
                    if run.canRollback {
                        Button(L("Откатить"), action: onRollback)
                            .buttonStyle(.bauspielQuiet)
                            .disabled(projects.busyIDs.contains(run.id))
                    }
                }

                if !run.artifacts.isEmpty {
                    ForEach(run.artifacts) { artifact in
                        if let url = URL(string: artifact.url) {
                            InkLink(artifact.name, destination: url)
                                .bauspiel(Bauspiel.Typography.meta)
                        }
                    }
                }

                if !run.events.isEmpty || !run.filesChanged.isEmpty || (run.checksOutput?.isEmpty == false) {
                    Button {
                        withAnimation(Bauspiel.Motion.quick) { expanded.toggle() }
                    } label: {
                        HStack(spacing: 6) {
                            Text(expanded ? L("Скрыть детали") : L("Показать журнал и проверки"))
                            Image(systemName: expanded ? "chevron.up" : "chevron.down")
                                .font(.system(size: 11, weight: .bold))
                        }
                        .bauspiel(Bauspiel.Typography.smallLabel)
                        .foregroundStyle(Bauspiel.Palette.grey)
                    }
                    .buttonStyle(.plain)

                    if expanded {
                        VStack(alignment: .leading, spacing: 8) {
                            if !run.filesChanged.isEmpty {
                                Text(L("Файлы: ") + run.filesChanged.joined(separator: ", "))
                                    .bauspiel(Bauspiel.Typography.meta)
                                    .foregroundStyle(Bauspiel.Palette.grey)
                            }
                            if let checks = run.checksOutput, !checks.isEmpty {
                                Text(checks)
                                    .font(AppTypography.code)
                                    .foregroundStyle(Bauspiel.Palette.ink2)
                                    .padding(10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(Bauspiel.Palette.page, in: RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                            }
                            ForEach(run.events) { event in
                                HStack(alignment: .top, spacing: 8) {
                                    Text(event.phase)
                                        .bauspiel(Bauspiel.Typography.smallLabel)
                                        .foregroundStyle(Bauspiel.Palette.ink)
                                        .frame(width: 90, alignment: .leading)
                                    Text(event.message)
                                        .bauspiel(Bauspiel.Typography.meta)
                                        .foregroundStyle(Bauspiel.Palette.grey)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }
                        }
                        .padding(.top, 4)
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
