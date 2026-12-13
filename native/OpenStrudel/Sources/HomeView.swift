import SwiftUI

/// Keep every connected Home reachable, including from account setup and read-only access.
struct HomeSwitcher: View {
    @EnvironmentObject private var library: DeviceLibrary
    var title = false

    var body: some View {
        if library.hasOtherDevices {
            Menu {
                ForEach(library.teamHomes, id: \.id) { home in
                    Button {
                        if !library.changePrimary(to: home) { library.primary.errorMessage = library.primaryChangeBlocker }
                    } label: {
                        if home === library.primary { Label(library.homeTitle(for: home), systemImage: "checkmark") }
                        else { Text(library.homeTitle(for: home)) }
                    }.disabled(!home.isConfigured || home.connectionNeedsPairing)
                }
            } label: {
                HStack(spacing: 6) {
                    if title {
                        Text(library.homeTitle(for: library.primary)).wai(WAI.Typography.display).accessibilityAddTraits(.isHeader)
                    } else {
                        Label(library.homeTitle(for: library.primary), systemImage: "house").wai(WAI.Typography.chip)
                    }
                    Image(systemName: "chevron.up.chevron.down").font(.caption)
                }.frame(minHeight: 44)
            }.accessibilityIdentifier("chooseChatHome")
        }
    }
}

/// Home: the Team (with integrated Projects and actionable waiting cards), unified News (AI + Startups),
/// and Statistics. On a Mac or iPad it is one clean WAI sidebar beside the open place. On a phone it
/// has three pages under three words: «Команда», «Новости», «Статистика» — opening straight onto Team.
struct HomeView: View {
    @EnvironmentObject private var library: DeviceLibrary
    @EnvironmentObject private var client: HomeClient
    @EnvironmentObject private var newsroom: Newsroom
    @EnvironmentObject private var marks: TeamReadMarks
    @EnvironmentObject private var arrangement: TeamArrangement
    @EnvironmentObject private var needs: NeedsYouModel
    @EnvironmentObject private var failures: TeamFailures
    @EnvironmentObject private var polls: CheckInHomes
    @EnvironmentObject private var projects: ProjectsModel
    @ObservedObject var activity: ActivityModel
    @ObservedObject var limits: ActivityLimitsModel
    /// The Home whose activity and limits are shown; older answers for another Home are not.
    let scope: String
    /// The place open beside the home, when the home is a sidebar.
    let selection: HomePlace?
    let split: Bool
    let zoom: Namespace.ID
    /// Opens a place; the second value names what it grows out of.
    let open: (HomePlace, AnyHashable) -> Void
    let discuss: (ChatContext) -> Void
    let openSearch: () -> Void
    let openSettings: () -> Void
    /// Carries out a card's button, with the words it was given when it takes words.
    let act: (NeedCard, NeedCard.Action, String?) -> Void
    @State private var renaming: RenameTarget?
    @State private var moving: EmployeeMoveRequest?
    @State private var selectedProject: HomeProject?
    @State private var choosingProject = false
    @State private var projectForChat: HomeProject?
    @State private var retryingConnection = false
    @State private var peopleHome: HomeClient?
    /// The long-quiet employees are in sight for now.
    @State private var showsQuiet = false
    /// The phone's page in sight: opens directly onto Team.
    @State private var page: HomePage? = .team
    @ScaledMetric(relativeTo: .title2) private var wordmark: CGFloat = HomeMetrics.wordmark
    #if os(iOS)
    @ScaledMetric(relativeTo: .title2) private var word: CGFloat = HomeMetrics.word
    #endif

    private var margin: CGFloat { split ? HomeMetrics.sidebarMargin : HomeMetrics.margin }

    private var known: HomeActivity? { activity.scope == scope ? activity.activity : nil }

    /// The results of today on the chat's Home, for the calm sentence.
    private var doneToday: Int {
        (known?.results ?? []).filter { result in HomeActivity.date(result.occurredAt).map { Calendar.current.isDateInToday($0) } ?? false }.count
    }

    private var unseenNewsCount: Int {
        library.team.filter(\.member.isDesk).reduce(0) { sum, desk in
            sum + newsroom.feed(desk.member.route, on: desk.source).unseen
        }
    }

    private var unreachableHomes: [HomeClient] {
        library.visibleClients.filter { $0.homeUnreachable || $0.connectionNeedsPairing || $0.connectionNeedsUnlock }
    }

    var body: some View {
        let cards = needs.cards(library, failures: failures)
        Group {
            #if os(iOS)
            if split { sidebar(cards) } else { pages(cards) }
            #else
            sidebar(cards)
            #endif
        }
        // Nothing is typed here: a keyboard leaving the chat must not carry the dock with it.
        .ignoresSafeArea(.keyboard, edges: .bottom)
        .sheet(item: $moving) { EmployeeMoveView(request: $0) }
        .sheet(item: $renaming) { NameEditor(target: $0) }
        .sheet(isPresented: $choosingProject, onDismiss: {
            if let item = projectForChat { projectForChat = nil; discussProject(item) }
        }) {
            ProjectPicker { projectForChat = $0 }.modifier(InterfaceLanguage())
        }
        .sheet(item: $selectedProject) { item in
            if let home = library.teamHomes.first(where: { $0.id == item.homeID }) {
                ProjectDetailView(home: home, projectID: item.project.id) {
                    discussProject(item)
                }
                .environmentObject(library)
                .environmentObject(projects)
                .modifier(InterfaceLanguage())
            }
        }
    }

    // MARK: Beside an open place (macOS & iPad sidebar)

    private func sidebar(_ cards: [NeedCard]) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                header
                if !unreachableHomes.isEmpty {
                    connectionBanner.padding(.horizontal, margin).padding(.bottom, 10)
                }
                waiting(cards)
                projectsDoor
                newsDoor
                statisticsDoor
                team(waiting: Set(cards.compactMap { card in card.profileID.map { card.home + ":" + $0 } }))
                    .padding(.top, 8)
            }
            .padding(.bottom, 16)
        }
        .scrollIndicators(.hidden)
        // Named before the dock joins it, so the dock's buttons keep their own names.
        .accessibilityIdentifier("homeRoot")
        .safeAreaBar(edge: .bottom, spacing: 0) { dock }
        #if os(macOS)
        .scrollEdgeEffectStyle(.hard, for: .bottom)
        #else
        .scrollEdgeEffectStyle(.hard, for: .vertical)
        #endif
    }

    private var projectsDoor: some View {
        row(.projects, identifier: "openProjects") {
            HStack(spacing: RowMetrics.gap) {
                ZStack {
                    RoundedRectangle(cornerRadius: 11, style: .continuous)
                        .fill(WAI.Palette.dev)
                    Image(systemName: "shippingbox.fill")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(WAI.Palette.onDark)
                }
                .frame(width: AvatarSize.team, height: AvatarSize.team)
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("Проекты"))
                        .wai(WAI.Typography.rowTitle)
                        .foregroundStyle(WAI.Palette.ink)
                    Text(projectsSummaryLine)
                        .font(RowMetrics.preview)
                        .foregroundStyle(projects.attentionCount > 0 ? WAI.Palette.schoolInk : WAI.Palette.ink2)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                if projects.attentionCount > 0 {
                    WAIStatusSign(kind: .needsYou, size: 15)
                } else if projects.activeBuildCount > 0 {
                    WAIWritingDots(dot: 5)
                }
            }
            .frame(maxWidth: .infinity, minHeight: AvatarSize.team, alignment: .leading)
            .contentShape(Rectangle())
        }
    }

    private var newsDoor: some View {
        row(.news, identifier: "openNews") {
            HStack(spacing: RowMetrics.gap) {
                ZStack {
                    RoundedRectangle(cornerRadius: 11, style: .continuous)
                        .fill(WAI.Palette.adultTint)
                    Image(systemName: "newspaper.fill")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(WAI.Palette.adultInk)
                }
                .frame(width: AvatarSize.team, height: AvatarSize.team)
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("Новости"))
                        .wai(WAI.Typography.rowTitle)
                        .foregroundStyle(WAI.Palette.ink)
                    Text(unseenNewsCount > 0 ? L("Новых: \(unseenNewsCount)") : L("События и стартапы"))
                        .font(RowMetrics.preview)
                        .foregroundStyle(unseenNewsCount > 0 ? WAI.Palette.adultInk : WAI.Palette.ink2)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                if unseenNewsCount > 0 {
                    Circle().fill(WAI.Palette.adult).frame(width: 8, height: 8)
                }
            }
            .frame(maxWidth: .infinity, minHeight: AvatarSize.team, alignment: .leading)
            .contentShape(Rectangle())
        }
    }

    private var statisticsDoor: some View {
        row(.statistics, identifier: "homeStatistics") {
            HStack(spacing: RowMetrics.gap) {
                ZStack {
                    RoundedRectangle(cornerRadius: 11, style: .continuous)
                        .fill(WAI.Palette.schoolTint)
                    Image(systemName: "chart.bar.fill")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(WAI.Palette.schoolInk)
                }
                .frame(width: AvatarSize.team, height: AvatarSize.team)
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("Статистика"))
                        .wai(WAI.Typography.rowTitle)
                        .foregroundStyle(WAI.Palette.ink)
                    if limits.scope == scope, let limit = Shelf.limit(limits.accounts) {
                        Text((limit.weekly ? L("Лимит недели") : L("Лимит")) + " " + limit.used.formatted(.percent.precision(.fractionLength(0))))
                            .font(RowMetrics.preview).monospacedDigit()
                            .foregroundStyle(limit.used >= 0.9 ? WAI.Palette.red : WAI.Palette.ink2)
                            .lineLimit(1)
                    } else {
                        Text(L("Расход, лимиты и сбои"))
                            .font(RowMetrics.preview)
                            .foregroundStyle(WAI.Palette.ink2)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 4)
            }
            .frame(maxWidth: .infinity, minHeight: AvatarSize.team, alignment: .leading)
            .contentShape(Rectangle())
        }
    }

    private var projectsSummaryLine: String {
        if projects.attentionCount > 0 { return L("Ждёт решения: \(projects.attentionCount)") }
        if projects.activeBuildCount > 0 { return L("Идёт сборка: \(projects.activeBuildCount)") }
        if !projects.items.isEmpty { return L("Проектов: \(projects.items.count)") }
        return L("Обновить любой проект")
    }

    /// Keep a way back to a decision after the last open card is answered.
    @ViewBuilder private func waiting(_ cards: [NeedCard]) -> some View {
        let decided = needs.recent(library)
        let readable = !decided.isEmpty || !(known?.results ?? []).isEmpty
        if !cards.isEmpty || readable || (activity.scope == scope && activity.failure == .ownerOnly) {
            HomeNeeds(cards: cards, split: split, margin: margin, last: decided.first, done: doneToday,
                      readable: readable, zoom: zoom,
                      open: { card in needs.focus = card?.id; open(.insights, AnyHashable("needs")) }, act: act)
        }
    }

    /// Actionable recovery banner whenever any Home is unreachable or needs re-pairing,
    /// so the owner never stares at mysterious "Offline" rows.
    private var pairingHint: String {
        #if os(iOS)
        L("Sign in to restore your chats and projects.")
        #else
        L("Откройте настройки устройств, чтобы обновить связь")
        #endif
    }

    private var connectionBanner: some View {
        let locked = unreachableHomes.filter(\.connectionNeedsUnlock)
        let expired = unreachableHomes.filter { $0.connectionNeedsPairing && !$0.connectionNeedsUnlock }
        let primary = locked.first
        let needsPairing = !expired.isEmpty
        let needsUnlock = !locked.isEmpty
        let group = needsPairing ? expired : needsUnlock ? locked : unreachableHomes
        let names = group.map(\.displayName).joined(separator: ", ")
        return WAICard(radius: WAI.Radius.l, fill: WAI.Palette.schoolTint, stroke: WAI.Palette.school, elevated: false) {
            HStack(spacing: 10) {
                WAIStatusSign(kind: .needsYou, size: 16)
                VStack(alignment: .leading, spacing: 2) {
                    Text(needsPairing ? L("Нужно переподключить: \(names)") : needsUnlock ? L("Нужно разблокировать: \(names)") : L("Нет связи: \(names)"))
                        .wai(WAI.Typography.chip)
                        .foregroundStyle(WAI.Palette.ink)
                        .lineLimit(2)
                    Text(needsPairing ? pairingHint : needsUnlock ? L("Unlock the saved connection to continue. Your chats and drafts are safe.") : L("Проверьте сеть или нажмите «Повторить»"))
                        .wai(WAI.Typography.caption)
                        .foregroundStyle(WAI.Palette.schoolInk)
                        .lineLimit(2)
                }
                Spacer(minLength: 4)
                if needsPairing {
                    #if os(iOS)
                    Button(L("Sign in")) { library.showingEmailSignIn = true }
                        .buttonStyle(.waiPrimaryCompact)
                        .accessibilityIdentifier("reconnectHomeSignIn")
                    #else
                    Button(L("Подключить")) { openSettings() }
                        .buttonStyle(.waiPrimaryCompact)
                        .accessibilityIdentifier("reconnectHomeSettings")
                    #endif
                } else if needsUnlock, let primary {
                    SavedConnectionUnlockButton(client: primary)
                } else {
                    Button(retryingConnection ? L("…") : L("Повторить")) {
                        Task { await retryHomes() }
                    }
                    .buttonStyle(.waiPrimaryCompact)
                    .disabled(retryingConnection)
                    .accessibilityIdentifier("retryHomeConnection")
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityIdentifier("homeConnectionBanner")
    }

    private func retryHomes() async {
        retryingConnection = true
        defer { retryingConnection = false }
        for home in unreachableHomes where !home.connectionNeedsPairing && !home.isPairing {
            await home.load(quiet: false)
        }
        await projects.refresh(library.teamHomes, quiet: true)
    }

    // MARK: On a phone (3 screens: Команда · Новости · Статистика)

    #if os(iOS)
    private func pages(_ cards: [NeedCard]) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 0) {
                people(cards).containerRelativeFrame(.horizontal).id(HomePage.team)
                UnifiedNewsView(
                    embedded: true,
                    openStory: { route, feed, storyID in
                        feed.storyScroll = nil
                        feed.place = NewsPlace(story: storyID)
                        open(.reader(route), AnyHashable("story:" + route.id + ":" + storyID))
                    },
                    openDesk: { route in
                        open(.reader(route), AnyHashable("tile:desk:" + route.id))
                    },
                    discuss: discuss
                )
                .containerRelativeFrame(.horizontal)
                .id(HomePage.news)
                StatisticsScreen(embedded: true, limit: limits.scope == scope ? Shelf.limit(limits.accounts) : nil)
                    .containerRelativeFrame(.horizontal)
                    .id(HomePage.statistics)
            }
            .scrollTargetLayout()
        }
        .scrollTargetBehavior(.paging)
        .scrollPosition(id: $page)
        .scrollIndicators(.hidden)
        // Named before the bars join it, so their buttons keep their own names.
        .accessibilityIdentifier("homeRoot")
        .safeAreaBar(edge: .top, spacing: 0) { words }
        .safeAreaBar(edge: .bottom, spacing: 0) {
            if (page ?? .team) != .statistics {
                dock
            }
        }
    }

    /// Keep the page names whole. If large type no longer fits, use symbols
    /// with the same VoiceOver labels and the system large content viewer.
    private var words: some View {
        HStack(spacing: 8) {
            ViewThatFits(in: .horizontal) {
                pageButtons(padding: 12)
                pageButtons(padding: 6)
                pageButtons(padding: 12, symbols: true)
            }
            Spacer(minLength: 0)
            account
        }
        .padding(.horizontal, margin)
        .padding(.top, 6).padding(.bottom, 6)
        .sensoryFeedback(.selection, trigger: page)
        .topFade()
    }

    private func pageButtons(padding: CGFloat, symbols: Bool = false) -> some View {
        HStack(spacing: 4) {
            ForEach(HomePage.allCases) { item in
                let shown = (page ?? .team) == item
                Button { withAnimation(WAI.Motion.dur1) { page = item } } label: {
                    HStack(spacing: 5) {
                        if symbols {
                            Image(systemName: item.symbol)
                                .font(.system(size: min(word, 24), weight: shown ? .semibold : .regular))
                        } else {
                            Text(item.title)
                                .font(WAI.Typography.font(word * 0.78, weight: shown ? .medium : .regular))
                                .tracking(-word * 0.015)
                                .lineLimit(1)
                        }
                        if item == .team && projects.attentionCount > 0 {
                            Circle().fill(WAI.Palette.school).frame(width: 7, height: 7)
                        } else if item == .news && unseenNewsCount > 0 {
                            Circle().fill(WAI.Palette.adult).frame(width: 7, height: 7)
                        }
                    }
                    .foregroundStyle(shown ? WAI.Palette.ink : WAI.Palette.ink2)
                    .padding(.horizontal, padding)
                    .frame(minWidth: controlTarget, minHeight: symbols ? controlTarget : 36)
                    .background(shown ? WAI.Palette.paper : .clear, in: Capsule())
                    .frame(minHeight: controlTarget).contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(item.title)
                .accessibilityShowsLargeContentViewer { Label(item.title, systemImage: item.symbol) }
                .accessibilityAddTraits(shown ? [.isHeader, .isSelected] : [])
                .accessibilityIdentifier("homePage-" + item.rawValue)
            }
        }
        .fixedSize(horizontal: true, vertical: false)
    }

    /// Team home on phone: connection recovery, OpenAI recovery, waiting cards, integrated Projects strip, and Team.
    private func people(_ cards: [NeedCard]) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                if !unreachableHomes.isEmpty {
                    connectionBanner.padding(.horizontal, margin).padding(.bottom, 12)
                }
                if client.openAIAccount?.connected == false, !client.homeUnreachable, client.health != nil {
                    OpenAIRecoveryNotice().padding(.horizontal, margin).padding(.bottom, 12)
                }
                waiting(cards)
                if !projects.items.isEmpty {
                    projectsStrip.padding(.bottom, 12)
                }
                team(waiting: Set(cards.compactMap { card in card.profileID.map { card.home + ":" + $0 } }))
            }
            .padding(.top, 6).padding(.bottom, 16)
        }
        .scrollIndicators(.hidden)
        .scrollEdgeEffectStyle(.soft, for: .top)
        .refreshable {
            await retryHomes()
            await needs.refresh(library.teamHomes)
        }
        .accessibilityIdentifier("homeTeam")
    }

    private var quickProjects: ArraySlice<HomeProject> {
        HomeProject.choices(projects.items).prefix(10)
    }

    private var projectsStrip: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(L("Проекты").uppercased())
                    .wai(WAI.Typography.eyebrow)
                    .foregroundStyle(WAI.Palette.ink3)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                Button { open(.projects, AnyHashable("projectsAll")) } label: {
                    HStack(spacing: 4) {
                        Text(L("Все"))
                        Image(systemName: "chevron.forward").font(.system(size: 10, weight: .medium))
                    }
                    .wai(WAI.Typography.chip)
                    .foregroundStyle(WAI.Palette.ink2)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("openProjects")
            }
            .padding(.horizontal, margin)

            ScrollView(.horizontal) {
                LazyHStack(spacing: 8) {
                    ForEach(quickProjects) { item in
                        Button { selectedProject = item } label: {
                            HStack(spacing: 7) {
                                projectStatusDot(item.project)
                                Text(item.project.name)
                                    .wai(WAI.Typography.chip)
                                    .foregroundStyle(item.project.needsAttention ? WAI.Palette.schoolInk : WAI.Palette.ink)
                                    .lineLimit(1)
                            }
                            .padding(.horizontal, 14)
                            .frame(minHeight: 36)
                            .background(
                                item.project.needsAttention ? WAI.Palette.schoolTint : WAI.Palette.paper,
                                in: Capsule()
                            )
                        }
                        .buttonStyle(.plain)
                        .contextMenu {
                            Button(L("Обсудить в чате"), systemImage: "bubble.left") { discussProject(item) }
                            Button(L("Открыть проект"), systemImage: "shippingbox") { selectedProject = item }
                        }
                        .accessibilityIdentifier("teamProject-" + item.project.id)
                    }
                }
                .padding(.horizontal, margin)
            }
            .scrollIndicators(.hidden)
        }
        .accessibilityIdentifier("teamProjectsStrip")
    }

    @ViewBuilder private func projectStatusDot(_ project: ProjectSummary) -> some View {
        if project.needsAttention {
            WAIStatusSign(kind: .needsYou, size: 12)
        } else if project.isRunning {
            WAIStatusSign(kind: .working, size: 9)
        } else if project.recentRuns.first?.state == "failed" {
            WAIStatusSign(kind: .failed, size: 10)
        } else if project.recentRuns.first?.state == "completed" {
            Circle().fill(WAI.Palette.green).frame(width: 7, height: 7)
        } else {
            Circle().fill(WAI.Palette.hairStrong).frame(width: 7, height: 7)
        }
    }
    #endif

    private func discussProject(_ item: HomeProject) {
        let remote: ChatContext.Home? = {
            guard item.homeID != client.id,
                  let source = library.teamHomes.first(where: { $0.id == item.homeID }),
                  let homeId = source.health?.homeId else { return nil }
            return ChatContext.Home(id: source.id, homeId: homeId, nodeId: source.health?.nodeId, name: library.homeTitle(for: source))
        }()
        discuss(.project(item, home: remote))
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 9) {
            OpenStrudelLensesMark(size: wordmark * 1.35, plated: true)
            Text(verbatim: "OpenStrudel")
                .font(WAI.Typography.font(wordmark, weight: .bold))
                .tracking(-wordmark * 0.05)
                .lineLimit(1).minimumScaleFactor(0.7)
                .foregroundStyle(WAI.Palette.ink)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            #if os(iOS)
            account
            #endif
        }
        .padding(.horizontal, margin)
        .padding(.top, split ? 8 : 10).padding(.bottom, split ? 12 : 12)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    #if os(iOS)
    /// Account & settings circular WAI quiet pill button.
    private var account: some View {
        Button(action: openSettings) {
            Image(systemName: "gearshape").font(.system(size: 17, weight: .medium))
            .foregroundStyle(WAI.Palette.ink)
            .frame(width: 36, height: 36)
            .background(WAI.Palette.paper, in: Circle())
            .waiRing(Circle(), soft: true)
            .frame(minWidth: controlTarget, minHeight: controlTarget).contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L("Настройки")).accessibilityIdentifier("openSettings")
    }
    #endif

    // MARK: The team

    private func team(waiting: Set<String>) -> some View {
        let homes = library.teamHomes, several = split && homes.count > 1
        let chosen = split ? library.shownHome(arrangement) : nil
        let waits = { (member: TeamMember) in waiting.contains(member.route.connectionID + ":" + member.profile.id) }
        let list = library.teamList(arrangement, waiting: Set(library.team.map(\.member).filter(waits).map(\.id)), everyHome: !split) { isQuiet($0, on: $1) }
        let twins = Set(Dictionary(grouping: library.team.map { $0.member.profile.name.lowercased() }, by: { $0 }).filter { $0.value.count > 1 }.keys)
        let named = { (member: TeamMember) in split ? several && chosen == nil : twins.contains(member.profile.name.lowercased()) }
        return VStack(alignment: .leading, spacing: split ? 2 : 0) {
            if several { homeFilter(homes, chosen: chosen) }
            #if os(iOS)
            if !split, homes.count > 1 || homes.contains(where: { $0.canShareByEmail }) {
                HStack {
                    HomeSwitcher()
                    Spacer()
                    if let share = homes.first(where: { $0 === library.primary && $0.canShareByEmail && !$0.connectionNeedsPairing })
                        ?? homes.first(where: { $0.canShareByEmail && !$0.connectionNeedsPairing }) {
                        Button { peopleHome = share } label: {
                            Label(L("People"), systemImage: "person.2").wai(WAI.Typography.chip).frame(minHeight: 44)
                        }.accessibilityIdentifier("homePeople")
                    }
                }
                .padding(.horizontal, margin)
                .foregroundStyle(WAI.Palette.ink2)
                .sheet(isPresented: Binding(get: { peopleHome != nil }, set: { if !$0 { peopleHome = nil } })) {
                    if let peopleHome { PeopleView().environmentObject(peopleHome).modifier(InterfaceLanguage()) }
                }
            }
            #endif
            row(.chat, identifier: "teamLead") { TeamLeadRow(selected: selection == .chat) }
            if let chosen, chosen !== library.primary {
                let assistant = HomePlace.reader(ReaderRoute(connectionID: chosen.id, kind: .main, title: "OpenStrudel"))
                row(assistant, identifier: "teamAssistant-" + chosen.id) {
                    TeamRow(content: TeamRowContent(name: "OpenStrudel", appearance: nil, preview: L("Главный помощник"), date: nil,
                                                    state: chosen.isOffline(nil) ? .offline : .resting, home: chosen.displayName), selected: selection == assistant)
                }
            }
            ForEach(list.pinned, id: \.member.id) { member($0.member, on: $0.source, pinned: true, named: named($0.member), waits: waits($0.member)) }
            ForEach(list.live, id: \.member.id) { member($0.member, on: $0.source, named: named($0.member), waits: waits($0.member)) }
            if !list.quiet.isEmpty {
                quietLine(list.quiet.map(\.member))
                if showsQuiet { ForEach(list.quiet, id: \.member.id) { member($0.member, on: $0.source, named: named($0.member)) } }
            }
            footer
        }
        .animation(.smooth(duration: 0.3), value: list.shown.map(\.member.id))
        .sensoryFeedback(.selection, trigger: arrangement.pinned)
    }

    private func member(_ member: TeamMember, on source: HomeClient, pinned: Bool = false, named: Bool = false, waits: Bool = false) -> some View {
        let place = HomePlace.reader(member.route)
        return row(place, identifier: "teamMember-" + member.profile.id) {
            TeamMemberRow(member: member, source: source, selected: selection == place, pinned: pinned,
                          home: named && source !== library.primary ? source.displayName : nil, waits: waits)
        }
        .modifier(TeamMenu(member: member, source: source, renaming: $renaming, moving: $moving))
    }

    private func isQuiet(_ member: TeamMember, on source: HomeClient) -> Bool {
        guard Team.isQuiet(member.profile), selection != .reader(member.route) else { return false }
        return member.isDesk ? newsroom.feed(member.route, on: source).unseen == 0 : !marks.isUnread(member.profile, on: source)
    }

    private func homeFilter(_ homes: [HomeClient], chosen: HomeClient?) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 0) {
                homeWord(nil, chosen: chosen) { Text(L("Все")) }
                ForEach(homes, id: \.id) { source in
                    homeWord(source, chosen: chosen) {
                        HStack(spacing: 5) {
                            TeamHomeTitle(source: source)
                            if chosen != nil, chosen !== source, hasNew(on: source) {
                                Circle().fill(AppTheme.signal).frame(width: 6, height: 6).transition(.scale.combined(with: .opacity))
                            }
                        }
                    }
                    .contextMenu {
                        Button(L("Переименовать…"), systemImage: "pencil") { renaming = RenameTarget(client: source) }.disabled(!source.canRenameDevice)
                    }
                }
            }
            .padding(.horizontal, margin - 9)
        }
        .scrollIndicators(.hidden)
        .padding(.bottom, 2)
        .accessibilityIdentifier("teamHomes")
    }

    private func homeWord<Label: View>(_ source: HomeClient?, chosen: HomeClient?, @ViewBuilder label: () -> Label) -> some View {
        let on = chosen === source
        return Button { withAnimation(.smooth(duration: 0.25)) { arrangement.show(home: source?.id); showsQuiet = false } } label: {
            label().font(AppTypography.label).foregroundStyle(on ? AnyShapeStyle(.primary) : AnyShapeStyle(AppTheme.secondaryText))
                .padding(.horizontal, 9).frame(minHeight: max(30, controlTarget * 0.8)).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("teamHome-" + (source?.id ?? "all"))
    }

    private func quietLine(_ quiet: [TeamMember]) -> some View {
        Button {
            withAnimation(.smooth(duration: 0.25)) { showsQuiet.toggle() }
        } label: {
            HStack(spacing: 6) {
                Text(L("Давно молчат"))
                Image(systemName: "chevron.forward").imageScale(.small).rotationEffect(.degrees(showsQuiet ? 90 : 0))
                Spacer(minLength: 8)
                if !showsQuiet { TeamFaces(members: quiet).transition(.opacity) }
            }
            .font(AppTypography.label).foregroundStyle(AppTheme.secondaryText)
            .frame(maxWidth: .infinity, minHeight: controlTarget, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, margin).padding(.top, 4)
        .accessibilityValue(showsQuiet ? L("Развёрнуто") : L("Свёрнуто"))
        .accessibilityIdentifier("teamQuiet")
    }

    private func hasNew(on source: HomeClient) -> Bool {
        library.team(on: source).contains { member in
            member.isDesk ? newsroom.feed(member.route, on: source).unseen > 0 : marks.isUnread(member.profile, on: source)
        }
    }

    private var footer: some View {
        let board = polls.boards(library.pollHomes).first { $0.latestDay != nil }
        return VStack(alignment: .leading, spacing: 2) {
            if let board {
                Button { open(.checkIns, AnyHashable(HomePlace.checkIns)) } label: {
                    HStack(spacing: 6) {
                        Text(board.title).lineLimit(1)
                        Image(systemName: "chevron.forward").imageScale(.small)
                    }
                    .foregroundStyle(AppTheme.secondaryText)
                    .frame(minHeight: max(32, controlTarget * 0.8)).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .zoomSource(AnyHashable(HomePlace.checkIns), in: zoom)
                .accessibilityIdentifier("homeCheckIns")
            }
            if !split {
                if projects.items.isEmpty {
                    Button { open(.projects, AnyHashable(HomePlace.projects)) } label: {
                        Label(L("Проекты"), systemImage: "shippingbox")
                            .foregroundStyle(AppTheme.secondaryText)
                            .frame(minHeight: max(32, controlTarget * 0.8)).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("openProjects")
                }
            }
            HiddenEmployeesButton().frame(minHeight: max(32, controlTarget * 0.8))
        }
        .font(RowMetrics.preview)
        .padding(.horizontal, margin).padding(.top, 10)
    }

    private func row<Label: View>(_ place: HomePlace, identifier: String, @ViewBuilder label: () -> Label) -> some View {
        let selected = split && selection == place
        return Button { open(place, AnyHashable(place)) } label: {
            label()
                .padding(.horizontal, split ? HomeMetrics.plate : margin).padding(.vertical, split ? 8 : 9)
                .background {
                    if selected {
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(WAI.Palette.paper)
                    }
                }
        }
        .buttonStyle(RowPressStyle(plate: !split))
        .zoomSource(AnyHashable(place), in: zoom)
        .padding(.horizontal, split ? margin - HomeMetrics.plate : 0)
        .accessibilityIdentifier(identifier)
        .accessibilityAddTraits(selection == place ? .isSelected : [])
    }

    // MARK: The dock

    /// Floating Clonk pill dock (with 1-tap Project quick-pick on `+`) and circular search pill.
    @ViewBuilder private var dock: some View {
        if split {
            Button(action: openSearch) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                    Text(L("Найти"))
                    Spacer(minLength: 0)
                }
                .font(RowMetrics.preview).foregroundStyle(WAI.Palette.ink3)
                .padding(.horizontal, 14).frame(minHeight: max(36, controlTarget))
                .background(WAI.Palette.paper, in: Capsule())
                .waiRing(Capsule(), soft: true)
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .padding(.horizontal, margin).padding(.vertical, 12)
            .accessibilityLabel(L("Переписки")).accessibilityIdentifier("openChats")
        } else {
            HStack(spacing: 10) {
                HStack(spacing: 0) {
                    if !projects.items.isEmpty {
                        Button { choosingProject = true } label: {
                            Image(systemName: "plus")
                                .font(.system(size: 16, weight: .medium))
                                .foregroundStyle(WAI.Palette.ink)
                                .frame(width: 38, height: 38)
                                .background(WAI.Palette.paper, in: Circle())
                                .frame(width: 48, height: 52)
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(L("Выбрать проект"))
                        .accessibilityIdentifier("homeProjectQuickPick")
                    }
                    let name = library.homeTitle(for: library.primary)
                    let prompt = library.teamHomes.count > 1 ? L("Message \(name)") : L("Сообщение")
                    Button { open(.chat, AnyHashable("composer")) } label: {
                        ViewThatFits(in: .horizontal) {
                            Text(prompt).fixedSize(horizontal: true, vertical: false)
                            Text(name).fixedSize(horizontal: true, vertical: false)
                            Image(systemName: "bubble.left")
                        }
                        .wai(WAI.Typography.body).foregroundStyle(WAI.Palette.ink2).lineLimit(1)
                        .padding(.leading, projects.items.isEmpty ? 18 : 4)
                        .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(TilePressStyle())
                    .zoomSource(AnyHashable("composer"), in: zoom)
                    .accessibilityLabel(prompt)
                    .accessibilityIdentifier("homeComposer")
                    Button { open(.chat, AnyHashable("dictate")) } label: {
                        Image(systemName: "mic.fill")
                            .font(.system(size: 16, weight: .medium))
                            .foregroundStyle(WAI.Palette.red)
                            .frame(width: 38, height: 38)
                            .background(WAI.Palette.paper, in: Circle())
                            .frame(width: 52, height: 52).contentShape(Circle())
                    }
                    .buttonStyle(TilePressStyle())
                    .zoomSource(AnyHashable("dictate"), in: zoom)
                    .accessibilityLabel(L("Голосовой ввод")).accessibilityIdentifier("homeVoiceInput")
                }
                .dockGlass()

                Button(action: openSearch) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 16, weight: .medium))
                        .foregroundStyle(WAI.Palette.ink)
                        .frame(width: 52, height: 52)
                        .contentShape(Circle())
                        .dockGlass()
                }
                .buttonStyle(TilePressStyle())
                .accessibilityLabel(L("Переписки")).accessibilityIdentifier("openChats")
            }
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .padding(.horizontal, 18).padding(.top, 10).padding(.bottom, 8)
            .dockFade()
        }
    }
}

/// The three pages of the phone's home: Team, News (AI + Startups), Statistics.
enum HomePage: String, CaseIterable, Identifiable {
    case team, news, statistics
    var id: String { rawValue }
    var symbol: String {
        switch self {
        case .team: return "person.2"
        case .news: return "newspaper"
        case .statistics: return "chart.bar"
        }
    }

    var title: String {
        switch self {
        case .team: return L("Команда")
        case .news: return L("Новости")
        case .statistics: return L("Статистика")
        }
    }

    /// «Четверг, 10 декабря»: the day the page is read on, in the interface's language.
    static func day(_ date: Date, locale: Locale = L10n.locale) -> String {
        let text = date.formatted(Date.FormatStyle(locale: locale).weekday(.wide).day().month(.wide))
        return text.prefix(1).uppercased(with: locale) + text.dropFirst()
    }
}

enum HomeMetrics {
    #if os(macOS)
    static let margin: CGFloat = 14
    static let sidebarMargin: CGFloat = 14
    static let wordmark: CGFloat = 19
    #else
    static let margin: CGFloat = 20
    static let sidebarMargin: CGFloat = 16
    static let wordmark: CGFloat = 24
    /// The words over the phone's pages.
    static let word: CGFloat = 20
    #endif
    /// How far a selected row's plate reaches past its content.
    static let plate: CGFloat = 10
}

/// A row answers a press with WAI's subtle surface press and spring.
private struct RowPressStyle: ButtonStyle {
    let plate: Bool
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background { if plate && configuration.isPressed { WAI.Palette.tile } }
            .modifier(WAIPressMotion(pressed: configuration.isPressed))
    }
}
