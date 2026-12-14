import SwiftUI

struct ProjectCheckSign: View {
    let state: String

    var body: some View {
        switch state {
        case "passed": WAIStatusSign(kind: .done, size: 15)
        case "failed": WAIStatusSign(kind: .failed, size: 15)
        case "running": WAIStatusSign(kind: .working, size: 10)
        default: Image(systemName: "minus.circle").foregroundStyle(WAI.Palette.ink2)
        }
    }
}

/// The Home and composer use the same choice of project, scoped to its source Home.
struct ProjectPicker: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var projects: ProjectsModel
    var homeID: String? = nil
    let choose: (HomeProject) -> Void
    @State private var query = ""

    var body: some View {
        NavigationStack {
            let candidates = projects.items.filter { homeID == nil || $0.homeID == homeID }
            let results = HomeProject.choices(candidates, query: query)
            List(results) { item in
                Button {
                    choose(item)
                    dismiss()
                } label: {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(item.project.name).wai(WAI.Typography.rowTitle)
                            Text(item.homeName + " · " + item.project.repo)
                                .wai(WAI.Typography.caption).foregroundStyle(WAI.Palette.ink2).lineLimit(2)
                        }
                        Spacer()
                        if item.project.needsAttention { WAIStatusSign(kind: .needsYou, size: 14) }
                        else if item.project.isRunning { WAIStatusSign(kind: .working, size: 12) }
                    }.frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("chooseProject-" + item.id)
            }
            .navigationTitle(L("Выбрать проект"))
            .searchable(text: $query, prompt: L("Find a project"))
            .autocorrectionDisabled()
            #if os(iOS)
            .textInputAutocapitalization(.never)
            #endif
            .overlay { if results.isEmpty { ContentUnavailableView.search(text: query) } }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(L("Отмена")) { dismiss() } } }
        }
        #if os(macOS)
        .frame(minWidth: 420, minHeight: 460)
        #endif
    }
}

struct ProjectsView: View {
    @EnvironmentObject private var library: DeviceLibrary
    @EnvironmentObject private var projects: ProjectsModel
    var onDiscussProject: ((HomeProject) -> Void)? = nil
    @State private var filter: HomeProject.Filter = .all
    @State private var search = ""
    @State private var selectedItem: HomeProject?

    var body: some View {
        let matches = HomeProject.list(projects.items, filter: filter, query: search)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text(L("Проекты"))
                        .wai(WAI.Typography.display)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button { Task { await projects.refresh(library.teamHomes, quiet: false) } } label: {
                        if projects.loading { ProgressView().controlSize(.small) }
                        else { Image(systemName: "arrow.clockwise").font(.system(size: 16, weight: .medium)) }
                    }
                    .buttonStyle(.waiIcon)
                    .disabled(projects.loading)
                    .accessibilityLabel(L("Обновить проекты"))
                    .accessibilityIdentifier("refreshProjects")
                }
                if let error = projects.errorMessage {
                    Text(UserFacingError.text(error))
                        .wai(WAI.Typography.small)
                        .foregroundStyle(WAI.Palette.red)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if projects.items.isEmpty {
                    if !projects.loaded || projects.loading {
                        ProgressView(L("Загружаем проекты…"))
                    } else if projects.errorMessage == nil {
                        Text(L("Проекты пока не подключены"))
                            .wai(WAI.Typography.h3)
                        Text(L("Подключите GitHub App или проект на OpenStrudel Home."))
                            .wai(WAI.Typography.small)
                            .foregroundStyle(WAI.Palette.ink2)
                    }
                } else {
                    WAISearchField(query: $search, prompt: L("Найти проект или репозиторий"), identifier: "projectsSearch")
                    WAISegmentedControl(
                        options: HomeProject.Filter.allCases.map { ($0, $0.title) },
                        selection: $filter,
                        label: L("Фильтр проектов")
                    )
                    if matches.isEmpty {
                        VStack(spacing: 12) {
                            Text(emptyTitle).wai(WAI.Typography.rowTitle)
                            Button(L("Все проекты")) { filter = .all; search = "" }
                                .buttonStyle(.waiSecondaryCompact)
                                .accessibilityIdentifier("resetProjects")
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 32)
                    } else {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            ForEach(matches) { item in
                                Button { selectedItem = item } label: {
                                    ProjectListRow(item: item, showHome: library.hasOtherDevices, filter: filter)
                                }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("project-" + item.project.id)
                                if item.id != matches.last?.id { Divider() }
                            }
                        }
                    }
                }
            }
            .foregroundStyle(WAI.Palette.ink)
            .frame(maxWidth: NewsLayout.column, alignment: .leading)
            .padding(20)
            .frame(maxWidth: .infinity)
        }
        .background(WAI.Palette.canvas)
        .scrollDismissesKeyboard(.interactively)
        .accessibilityIdentifier("homeProjects")
        .sheet(item: $selectedItem) { item in
            if let home = library.teamHomes.first(where: { $0.id == item.homeID }) {
                ProjectDetailView(home: home, projectID: item.project.id, repository: item.project.repo,
                                  onDiscuss: onDiscussProject.map { cb in { cb(item) } })
                    .environmentObject(library)
                    .environmentObject(projects)
                    .modifier(InterfaceLanguage())
            }
        }
        // RootView already keeps the catalog current while the app is active.
        .task { await projects.refresh(library.teamHomes, quiet: projects.loaded) }
    }

    private var emptyTitle: String {
        if search.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            if filter == .running { return L("No builds in progress") }
            if filter == .waiting { return L("Nothing waiting for review") }
        }
        return L("Нет проектов по фильтру")
    }
}

private struct ProjectListRow: View {
    let item: HomeProject
    let showHome: Bool
    let filter: HomeProject.Filter
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        let project = item.project
        let waiting = project.needsAttention && filter != .running
        let label = waiting ? (project.pendingProposals.isEmpty ? L("Ready for review") : L("Ждёт решения"))
            : project.activeRuns.first(where: { !$0.isWaitingForShip })?.localizedState ?? project.recentRuns.first?.localizedState
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                Text(project.name)
                    .wai(WAI.Typography.rowTitle)
                    .fixedSize(horizontal: false, vertical: true)
                Text(showHome ? item.homeName + " · " + project.repo : project.repo)
                    .wai(WAI.Typography.caption)
                    .foregroundStyle(WAI.Palette.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                let targets = project.targets.map(\.badgeLabel).joined(separator: ", ")
                let layout = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 5))
                                                        : AnyLayout(HStackLayout(spacing: 10))
                layout {
                    if let label {
                        HStack(spacing: 6) {
                            if waiting { WAIStatusSign(kind: .needsYou, size: 14) }
                            else if project.isRunning { WAIStatusSign(kind: .working, size: 12) }
                            else if project.recentRuns.first?.state == "failed" { WAIStatusSign(kind: .failed, size: 14) }
                            else if project.recentRuns.first?.state == "completed" { WAIStatusSign(kind: .done, size: 14) }
                            Text(label).wai(WAI.Typography.chip)
                        }
                        .layoutPriority(1)
                    }
                    if !targets.isEmpty {
                        Text(targets).wai(WAI.Typography.caption).foregroundStyle(WAI.Palette.ink2)
                    }
                }
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.forward")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(WAI.Palette.ink3)
                .accessibilityHidden(true)
        }
        .padding(.vertical, 14)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Plan & Ship Approval Blocks

private struct ProposalActionBlock: View {
    @EnvironmentObject private var library: DeviceLibrary
    @EnvironmentObject private var projects: ProjectsModel
    let home: HomeClient
    let appName: String
    let proposal: ProjectProposal

    private var busy: Bool { projects.isBusy(on: home, id: proposal.id) }

    var body: some View {
        WAICard(stroke: WAI.Palette.school) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 8) {
                    WAIStatusSign(kind: .needsYou, size: 16)
                    Text("\(appName) · v\(proposal.version)")
                        .wai(WAI.Typography.h3)
                        .foregroundStyle(WAI.Palette.ink)
                    Spacer()
                    Text(proposal.provider.uppercased())
                        .wai(WAI.Typography.micro)
                        .foregroundStyle(WAI.Palette.schoolInk)
                        .padding(.horizontal, 8).padding(.vertical, 3)
                        .background(WAI.Palette.schoolTint, in: Capsule())
                }
                Text(proposal.goal)
                    .wai(WAI.Typography.body)
                    .foregroundStyle(WAI.Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text("\(proposal.repo) · \(proposal.targets.joined(separator: ", "))")
                    .wai(WAI.Typography.caption)
                    .foregroundStyle(WAI.Palette.ink3)
                HStack(spacing: WAI.Control.buttonGap) {
                    Button(L("Одобрить и собрать")) {
                        Task { await projects.decide(on: home, proposal: proposal, action: "approve", allHomes: library.teamHomes) }
                    }
                    .buttonStyle(.waiPrimaryCompact)
                    .disabled(busy)
                    .accessibilityIdentifier("approveProposal-" + proposal.id)

                    Button(L("Отменить")) {
                        Task { await projects.decide(on: home, proposal: proposal, action: "cancel", allHomes: library.teamHomes) }
                    }
                    .buttonStyle(.waiQuietCompact)
                    .disabled(busy)
                    if busy { ProgressView().controlSize(.small) }
                }
            }
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct ProjectShipButton: View {
    @EnvironmentObject private var library: DeviceLibrary
    @EnvironmentObject private var projects: ProjectsModel
    let home: HomeClient
    let run: ProjectRun
    @State private var confirming = false

    var body: some View {
        Button(L("Выкатить в прод")) { confirming = true }
            .buttonStyle(.waiPrimaryCompact)
            .disabled(projects.isBusy(on: home, id: run.id))
            .accessibilityIdentifier("shipRun-" + run.id)
            .confirmationDialog(L("Publish this version?"), isPresented: $confirming, titleVisibility: .visible) {
                Button(L("Выкатить в прод")) {
                    Task { await projects.ship(on: home, run: run, allHomes: library.teamHomes) }
                }
                Button(L("Отмена"), role: .cancel) {}
            } message: {
                Text(run.releaseSummary(home: library.homeTitle(for: home)))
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
    let repository: String
    var onDiscuss: (() -> Void)? = nil

    @State private var goal = ""
    @State private var restoredDraft = false
    @State private var checks: ProjectChecks?
    @Environment(\.scenePhase) private var phase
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
        projects.items.first(where: { $0.homeID == home.id && $0.project.id == projectID && $0.project.repo.lowercased() == repository.lowercased() })?.project
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                if let project {
                    VStack(alignment: .leading, spacing: 20) {
                        projectHeader(project)
                        if !project.pendingProposals.isEmpty {
                            VStack(alignment: .leading, spacing: 10) {
                                Text(L("Ожидают одобрения"))
                                    .wai(WAI.Typography.rowTitle)
                                    .foregroundStyle(WAI.Palette.ink)
                                ForEach(project.pendingProposals) { proposal in
                                    ProposalActionBlock(home: home, appName: project.name, proposal: proposal)
                                }
                            }
                        }
                        ForEach(project.activeRuns) { run in
                            ProjectRunCard(home: home, run: run, environments: project.environments) { rollbackTarget = run }
                        }
                        changeComposer(project)
                        let history = project.recentRuns.filter { !$0.isActive }
                        if !history.isEmpty {
                            VStack(alignment: .leading, spacing: 12) {
                                Text(L("Run history"))
                                    .wai(WAI.Typography.rowTitle)
                                    .foregroundStyle(WAI.Palette.ink)
                                ForEach(history) { run in
                                    ProjectRunCard(home: home, run: run, environments: project.environments) { rollbackTarget = run }
                                }
                            }
                        }
                    }
                    .padding(20)
                    .frame(maxWidth: NewsLayout.column, alignment: .leading)
                    .frame(maxWidth: .infinity)
                } else {
                    ContentUnavailableView {
                        Label(L("Project unavailable"), systemImage: "shippingbox")
                    } description: {
                        Text(projects.errorMessage ?? L("This project changed. Reopen it and check the repository."))
                    } actions: {
                        Button(L("Обновить проекты")) { Task { await projects.refresh(library.teamHomes, quiet: false) } }
                            .buttonStyle(.waiSecondaryCompact)
                    }
                }
            }
            .background(WAI.Palette.canvas)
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
            .alert("OpenStrudel", isPresented: Binding(
                get: { projects.actionFailure?.homeID == home.id && projects.actionFailure?.projectID == projectID },
                set: { if !$0 { projects.actionFailure = nil } }
            )) {
                Button(L("Понятно"), role: .cancel) {}
            } message: {
                Text(UserFacingError.text(projects.actionFailure?.message ?? ""))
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
                if let run = rollbackTarget {
                    let container = project?.targets.contains { run.targets.contains($0.name) && $0.kind == "container_host" } == true
                    let consequence = container ? L("This restores the previous server image.")
                        : L("This merges a revert into the default branch. The deployment workflow may run again.")
                    Text(run.releaseSummary(home: library.homeTitle(for: home), rollback: true) + "\n\n" + consequence)
                }
            }
            .task(id: phase == .active ? project?.repo : nil) {
                guard phase == .active, project != nil else { return }
                repeat {
                    let result: ProjectChecks? = try? await home.projectSettings("/v1/projects/\(projectID)/checks")
                    guard !Task.isCancelled else { return }
                    checks = result
                    guard result?.sha != nil else { return }
                    try? await Task.sleep(for: .seconds(120))
                } while !Task.isCancelled
            }
            .onAppear {
                if !restoredDraft {
                    goal = library.projectDraft(home: home.id, project: projectID, repository: repository)
                    restoredDraft = true
                }
                if let project {
                    if selectedTargets.isEmpty, let first = project.targets.first?.name {
                        selectedTargets = [first]
                    }
                    if !project.allowedProviders.contains(provider), let firstProvider = project.allowedProviders.first {
                        provider = firstProvider
                    }
                }
                attachVoice()
            }
            .onChange(of: goal) { _, text in
                if restoredDraft { library.saveProjectDraft(text, home: home.id, project: projectID, repository: repository) }
            }
            .onChange(of: phase) { _, value in
                if value == .background && voice.phase == .recording { voice.finish(send: false) }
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
                .wai(WAI.Typography.display)
                .foregroundStyle(WAI.Palette.ink)
            let link = checks?.link(repo: project.repo, branch: project.defaultBranch)
            let location = library.hasOtherDevices ? library.homeTitle(for: home) + " · " + project.repo : project.repo
            Text(link == nil ? "\(location) · \(project.defaultBranch)" : location)
                .wai(WAI.Typography.caption)
                .foregroundStyle(WAI.Palette.ink2)
            if let link, let checks, let title = checks.label, let sha = checks.sha {
                Link(destination: link) {
                    HStack(spacing: 7) {
                        ProjectCheckSign(state: checks.state)
                        Text(project.defaultBranch + " · " + title).wai(WAI.Typography.chip)
                        Text(String(sha.prefix(7))).wai(WAI.Typography.caption).foregroundStyle(WAI.Palette.ink2)
                        Image(systemName: "arrow.up.right").font(.caption2).foregroundStyle(WAI.Palette.ink2)
                    }
                    .foregroundStyle(WAI.Palette.ink)
                    .frame(minHeight: 36)
                    .contentShape(Rectangle())
                }
                .accessibilityLabel("GitHub · " + project.defaultBranch + " · " + title + " · " + String(sha.prefix(7)))
                .accessibilityIdentifier("projectChecks")
            }
            if project.environments.devUrl != nil || project.environments.prodUrl != nil || onDiscuss != nil {
                HStack(spacing: 8) {
                    if let onDiscuss {
                        Button {
                            dismiss()
                            onDiscuss()
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "bubble.left.fill").font(.system(size: 11, weight: .medium))
                                Text(L("Обсудить в чате"))
                            }
                        }
                        .buttonStyle(.waiPrimaryCompact)
                        .accessibilityIdentifier("discussProjectInChat")
                    }
                    if let dev = project.environments.devUrl, let url = URL(string: dev) {
                        Button { openURL(url) } label: {
                            HStack(spacing: 6) {
                                WAIStatusSign(kind: .working, size: 9)
                                Text(L("Preview"))
                            }
                        }
                        .buttonStyle(.waiSecondaryCompact)
                    }
                    if let prod = project.environments.prodUrl, let url = URL(string: prod) {
                        Button { openURL(url) } label: {
                            HStack(spacing: 6) {
                                WAIStatusSign(kind: .done, size: 12)
                                Text(L("Production"))
                            }
                        }
                        .buttonStyle(.waiSecondaryCompact)
                    }
                }
            }
        }
    }

    private func changeComposer(_ project: ProjectSummary) -> some View {
        WAICard {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .center, spacing: 12) {
                    Text(L("Что изменить?"))
                        .wai(WAI.Typography.h3)
                        .foregroundStyle(WAI.Palette.ink)
                    Spacer()
                    if voice.phase == .recording {
                        WAIVoiceBars(levels: voice.levels, live: true)
                    }
                    if voice.phase == .saved {
                        Button(L("Повторить")) { voice.finish(send: false) }
                            .buttonStyle(.waiPrimaryCompact).accessibilityIdentifier("retryProjectVoice")
                        Button { voice.cancel() } label: {
                            Image(systemName: "trash").frame(width: 44, height: 44)
                        }.accessibilityLabel(L("Удалить запись"))
                    } else if voice.phase == .transcribing || voice.phase == .preparing {
                        ProgressView().frame(width: 44, height: 44)
                    } else {
                        WAIRecordButton(recording: voice.phase == .recording, diameter: 44) {
                            if voice.phase == .recording { voice.finish(send: false) }
                            else { Task { await startVoice() } }
                        }
                        .accessibilityIdentifier("projectVoiceInput")
                    }
                }

                if !voice.detail.isEmpty {
                    VoiceNotice(voice: voice)
                }

                WAIField(focused: goalFocused) {
                    TextField(L("Продиктуйте голосом или напишите задачу"), text: $goal, axis: .vertical)
                        .textFieldStyle(.plain)
                        .lineLimit(2...6)
                        .focused($goalFocused)
                        .accessibilityIdentifier("projectGoalField")
                }

                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 12) { delivery(project) }
                    VStack(alignment: .leading, spacing: 4) { delivery(project) }
                }
                .disabled(submitting)

                if let submitError {
                    Text(UserFacingError.text(submitError))
                        .wai(WAI.Typography.caption)
                        .foregroundStyle(WAI.Palette.red)
                }

                Button(submitting ? L("Готовим план…") : L("Предложить план")) {
                    submitProposal(project)
                }
                .buttonStyle(.waiPrimaryWide)
                .disabled(submitting || selectedTargets.isDisjoint(with: project.targets.map(\.name)) || voice.phase != .idle || goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityIdentifier("submitProjectProposal")
            }
            .padding(20)
        }
    }

    @ViewBuilder private func delivery(_ project: ProjectSummary) -> some View {
        let targets = project.targets.filter { selectedTargets.contains($0.name) }.map(\.targetLabel).joined(separator: ", ")
        if project.targets.count > 1 {
            Menu {
                ForEach(project.targets) { target in
                    let selected = selectedTargets.contains(target.name)
                    Button {
                        if selected { selectedTargets.remove(target.name) }
                        else { selectedTargets.insert(target.name) }
                    } label: {
                        if selected { Label(target.targetLabel, systemImage: "checkmark") }
                        else { Text(target.targetLabel) }
                    }
                    .disabled(selected && selectedTargets.count == 1)
                }
            } label: {
                Label(targets, systemImage: "shippingbox")
                    .wai(WAI.Typography.chip)
                    .padding(.horizontal, 12).frame(minHeight: 36)
                    .background(WAI.Palette.paper, in: Capsule())
                    .frame(minHeight: 44)
            }
            .accessibilityLabel(L("Куда доставить"))
            .accessibilityValue(targets)
            .accessibilityIdentifier("projectDeliveryTargets")
        } else if let target = project.targets.first {
            Label(target.targetLabel, systemImage: "shippingbox")
                .wai(WAI.Typography.chip).foregroundStyle(WAI.Palette.ink2)
        }
        if project.allowedProviders.count > 1 {
            Menu {
                Picker(L("Движок разработки"), selection: $provider) {
                    ForEach(project.allowedProviders, id: \.self) { item in
                        Text(item == "claude" ? "Claude Code" : "Codex").tag(item)
                    }
                }
            } label: {
                Label(provider == "claude" ? "Claude Code" : "Codex", systemImage: "chevron.up.chevron.down")
                    .wai(WAI.Typography.chip)
                    .padding(.horizontal, 12).frame(minHeight: 36)
                    .background(WAI.Palette.paper, in: Capsule())
                    .frame(minHeight: 44)
            }
            .accessibilityIdentifier("projectProvider")
        }
    }

    private func submitProposal(_ project: ProjectSummary) {
        let submitted = goal
        let trimmed = submitted.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let targets = project.targets.map(\.name).filter(selectedTargets.contains)
        submitting = true
        submitError = nil
        Task {
            defer { submitting = false }
            do {
                _ = try await projects.propose(
                    on: home,
                    appId: project.id,
                    repository: repository,
                    goal: trimmed,
                    targets: targets,
                    provider: provider,
                    allHomes: library.teamHomes
                )
                library.finishProjectDraft(submitted, home: home.id, project: projectID, repository: repository)
                if goal == submitted { goal = "" }
            } catch {
                submitError = error.localizedDescription
            }
        }
    }

    private func attachVoice() {
        let legacy = "project:" + home.id + ":" + projectID
        voice.attach(context: legacy + ":" + repository.lowercased(), legacyContext: legacy) { text, _ in
            goal = goal.isEmpty ? text : goal + "\n" + text
            goalFocused = true
        }
        let query = home.speechQuery
        voice.useRecognizer { file in
            if home.health?.speechVersion == 1 {
                let settings: SpeechSettings = try await home.management("/v1/settings/speech" + query)
                if settings.usesHomeDictation { return try await home.transcribeRecording(file, query: query) }
            }
            return try await ParakeetTranscriber.shared.transcribe(file: file)
        }
    }

    private func startVoice() async {
        let query = home.speechQuery
        do {
            if home.health?.speechVersion == 1 {
                let settings: SpeechSettings = try await home.management("/v1/settings/speech" + query)
                if settings.usesHomeDictation {
                    guard settings.canDictate else { showDictation = true; return }
                    voice.useRecognizer({ file in try await home.transcribeRecording(file, query: query) }, detail: settings.recordingStatus)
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
    @EnvironmentObject private var projects: ProjectsModel
    @Environment(\.openURL) private var openURL
    let home: HomeClient
    let run: ProjectRun
    let environments: ProjectEnvironments
    let onRollback: () -> Void
    @State private var expanded = false

    var body: some View {
        WAICard {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    switch run.state {
                    case "awaiting_ship": WAIStatusSign(kind: .needsYou, size: 15)
                    case "completed": WAIStatusSign(kind: .done, size: 15)
                    case "failed": WAIStatusSign(kind: .failed, size: 15)
                    case "rolled_back": WAIStatusSign(kind: .needsYou, size: 15)
                    default: WAIWritingDots(dot: 5)
                    }
                    Text(run.localizedState)
                        .wai(WAI.Typography.rowTitle)
                        .foregroundStyle(WAI.Palette.ink)
                    Spacer()
                    Text("\(run.provider.uppercased()) · \(run.targets.joined(separator: ", "))")
                        .wai(WAI.Typography.caption)
                        .foregroundStyle(WAI.Palette.ink3)
                }

                if let updated = HomeActivity.date(run.updatedAt) {
                    Text(updated.formatted(date: .abbreviated, time: .shortened))
                        .wai(WAI.Typography.caption).foregroundStyle(WAI.Palette.ink2)
                }

                if !run.summary.isEmpty {
                    Text(run.summary)
                        .wai(WAI.Typography.small)
                        .foregroundStyle(WAI.Palette.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }

                if let diff = run.diffSummary {
                    Text(diff)
                        .wai(WAI.Typography.caption)
                        .foregroundStyle(WAI.Palette.ink3)
                }

                // Links & actions
                HStack(spacing: 8) {
                    if run.isWaitingForShip {
                        ProjectShipButton(home: home, run: run)
                    }
                    if let raw = run.previewUrl, raw != environments.devUrl, let url = URL(string: raw) {
                        Button(L("Preview")) { openURL(url) }.buttonStyle(.waiSecondaryCompact)
                    }
                    if run.state == "completed", let raw = run.prodUrl, raw != environments.prodUrl, let url = URL(string: raw) {
                        Button(L("Production")) { openURL(url) }.buttonStyle(.waiSecondaryCompact)
                    }
                    if let raw = run.pullUrl, let url = URL(string: raw) {
                        Button("PR #\(run.pullNumber ?? 0)") { openURL(url) }.buttonStyle(.waiQuietCompact)
                    }
                    if run.canRollback {
                        Button(L("Откатить"), action: onRollback)
                            .buttonStyle(.waiQuietCompact)
                            .disabled(projects.isBusy(on: home, id: run.id))
                    }
                }

                if !run.artifacts.isEmpty {
                    ForEach(run.artifacts) { artifact in
                        if let url = URL(string: artifact.url) {
                            InkLink(artifact.name, destination: url)
                                .wai(WAI.Typography.caption)
                        }
                    }
                }

                if run.detail != run.summary || !run.events.isEmpty || !run.filesChanged.isEmpty || (run.checksOutput?.isEmpty == false) {
                    Button {
                        withAnimation(WAI.Motion.dur1) { expanded.toggle() }
                    } label: {
                        HStack(spacing: 6) {
                            Text(expanded ? L("Скрыть детали") : L("Показать журнал и проверки"))
                            Image(systemName: expanded ? "chevron.up" : "chevron.down")
                                .font(.system(size: 11, weight: .medium))
                        }
                        .wai(WAI.Typography.chip)
                        .foregroundStyle(WAI.Palette.ink2)
                    }
                    .buttonStyle(.plain)

                    if expanded {
                        VStack(alignment: .leading, spacing: 8) {
                            if run.detail != run.summary {
                                Text(run.detail).font(AppTypography.code).textSelection(.enabled)
                            }
                            if !run.filesChanged.isEmpty {
                                Text(L("Файлы: ") + run.filesChanged.joined(separator: ", "))
                                    .wai(WAI.Typography.caption)
                                    .foregroundStyle(WAI.Palette.ink3)
                            }
                            if let checks = run.checksOutput, !checks.isEmpty {
                                Text(checks)
                                    .font(AppTypography.code)
                                    .foregroundStyle(WAI.Palette.ink2)
                                    .padding(12)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(WAI.Palette.paper, in: RoundedRectangle(cornerRadius: WAI.Radius.m, style: .continuous))
                            }
                            ForEach(run.events) { event in
                                HStack(alignment: .top, spacing: 8) {
                                    Text(event.phase)
                                        .wai(WAI.Typography.chip)
                                        .foregroundStyle(WAI.Palette.ink)
                                        .frame(width: 90, alignment: .leading)
                                    Text(event.message)
                                        .wai(WAI.Typography.caption)
                                        .foregroundStyle(WAI.Palette.ink2)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }
                        }
                        .padding(.top, 4)
                    }
                }
            }
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
