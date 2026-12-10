import SwiftUI

/// Home: the Team (with integrated Projects and actionable waiting cards), unified News (AI + Startups),
/// and Statistics. On a Mac or iPad it is one clean Bauspiel sidebar beside the open place. On a phone it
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
    @State private var retryingConnection = false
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
        library.visibleClients.filter { $0.homeUnreachable || $0.connectionNeedsPairing || $0.connectionNeedsUnlock || $0.health == nil }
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
                if !cards.isEmpty {
                    waiting(cards)
                }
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
                    RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous)
                        .fill(Bauspiel.Palette.ink)
                    Image(systemName: "shippingbox.fill")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Bauspiel.Palette.onInk)
                }
                .frame(width: AvatarSize.team, height: AvatarSize.team)
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("Проекты"))
                        .bauspiel(Bauspiel.Typography.label)
                        .foregroundStyle(Bauspiel.Palette.ink)
                    Text(projectsSummaryLine)
                        .font(RowMetrics.preview)
                        .foregroundStyle(projects.attentionCount > 0 ? Bauspiel.Palette.ink : Bauspiel.Palette.grey)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                if projects.attentionCount > 0 {
                    BauspielSign(kind: .needsYou, size: 14)
                } else if projects.activeBuildCount > 0 {
                    BauspielWritingDots(dot: 5)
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
                    RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous)
                        .fill(Bauspiel.Palette.soft)
                    Image(systemName: "newspaper.fill")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Bauspiel.Palette.ink)
                }
                .frame(width: AvatarSize.team, height: AvatarSize.team)
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("Новости"))
                        .bauspiel(Bauspiel.Typography.label)
                        .foregroundStyle(Bauspiel.Palette.ink)
                    Text(unseenNewsCount > 0 ? L("Новых: \(unseenNewsCount)") : L("События и стартапы"))
                        .font(RowMetrics.preview)
                        .foregroundStyle(unseenNewsCount > 0 ? Bauspiel.Palette.blue : Bauspiel.Palette.grey)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                if unseenNewsCount > 0 {
                    Circle().fill(Bauspiel.Palette.blue).frame(width: 8, height: 8)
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
                    RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous)
                        .fill(Bauspiel.Palette.soft)
                    Image(systemName: "chart.bar.fill")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Bauspiel.Palette.ink)
                }
                .frame(width: AvatarSize.team, height: AvatarSize.team)
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("Статистика"))
                        .bauspiel(Bauspiel.Typography.label)
                        .foregroundStyle(Bauspiel.Palette.ink)
                    if limits.scope == scope, let limit = Shelf.limit(limits.accounts) {
                        Text((limit.weekly ? L("Лимит недели") : L("Лимит")) + " " + limit.used.formatted(.percent.precision(.fractionLength(0))))
                            .font(RowMetrics.preview).monospacedDigit()
                            .foregroundStyle(limit.used >= 0.9 ? Bauspiel.Palette.red : Bauspiel.Palette.grey)
                            .lineLimit(1)
                    } else {
                        Text(L("Расход, лимиты и сбои"))
                            .font(RowMetrics.preview)
                            .foregroundStyle(Bauspiel.Palette.grey)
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

    /// What waits comes first. Shown only when cards exist so there is zero empty chrome.
    @ViewBuilder private func waiting(_ cards: [NeedCard]) -> some View {
        if !cards.isEmpty {
            let decided = needs.recent(library)
            HomeNeeds(cards: cards, split: split, margin: margin, last: decided.first, done: doneToday,
                      readable: !decided.isEmpty || !(known?.results ?? []).isEmpty, zoom: zoom,
                      open: { card in needs.focus = card?.id; open(.insights, AnyHashable("needs")) }, act: act)
        }
    }

    /// Actionable recovery banner whenever any Home is unreachable or needs re-pairing,
    /// so the owner never stares at mysterious "Offline" rows.
    private var connectionBanner: some View {
        let primary = unreachableHomes.first
        let needsPairing = unreachableHomes.contains { $0.connectionNeedsPairing }
        let needsUnlock = unreachableHomes.contains { $0.connectionNeedsUnlock }
        let names = unreachableHomes.map(\.displayName).joined(separator: ", ")
        return BauspielSurface(radius: Bauspiel.Radius.large, fill: Bauspiel.Palette.soft, stroke: Bauspiel.Palette.yellowEdge) {
            HStack(spacing: 10) {
                BauspielSign(kind: .needsYou, size: 15)
                VStack(alignment: .leading, spacing: 2) {
                    Text(needsPairing ? L("Нужно переподключить: \(names)") : needsUnlock ? L("Нужно разблокировать: \(names)") : L("Нет связи: \(names)"))
                        .bauspiel(Bauspiel.Typography.smallLabel)
                        .foregroundStyle(Bauspiel.Palette.ink)
                        .lineLimit(2)
                    Text(needsPairing ? L("Откройте настройки устройств, чтобы обновить связь") : L("Проверьте сеть или нажмите «Повторить»"))
                        .bauspiel(Bauspiel.Typography.meta)
                        .foregroundStyle(Bauspiel.Palette.grey)
                        .lineLimit(2)
                }
                Spacer(minLength: 4)
                if needsPairing {
                    Button(L("Подключить")) { openSettings() }
                        .buttonStyle(.bauspielInk)
                        .accessibilityIdentifier("reconnectHomeSettings")
                } else if needsUnlock, let primary {
                    SavedConnectionUnlockButton(client: primary)
                } else {
                    Button(retryingConnection ? L("…") : L("Повторить")) {
                        Task { await retryHomes() }
                    }
                    .buttonStyle(.bauspielInk)
                    .disabled(retryingConnection)
                    .accessibilityIdentifier("retryHomeConnection")
                }
            }
            .padding(12)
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

    /// «Команда», «Новости», «Статистика»: active page in Geologica Bauspiel Bold with 3 pt ink bar.
    private var words: some View {
        HStack(spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 14) {
                ForEach(HomePage.allCases) { item in
                    let shown = (page ?? .team) == item
                    Button { withAnimation(Bauspiel.Motion.slide) { page = item } } label: {
                        HStack(alignment: .center, spacing: 5) {
                            Text(item.title)
                                .font(.custom(Bauspiel.Typography.labelFace, size: word))
                                .tracking(-word * 0.025)
                                .lineLimit(1)
                                .foregroundStyle(shown ? Bauspiel.Palette.ink : Bauspiel.Palette.grey)
                            if item == .team && projects.attentionCount > 0 {
                                BauspielSign(kind: .needsYou, size: 11)
                            } else if item == .news && unseenNewsCount > 0 {
                                Circle().fill(Bauspiel.Palette.blue).frame(width: 7, height: 7)
                            }
                        }
                        .padding(.bottom, 4)
                        .overlay(alignment: .bottom) {
                            Rectangle()
                                .fill(shown ? Bauspiel.Palette.ink : .clear)
                                .frame(height: Bauspiel.Line.selectionBar)
                        }
                        .frame(minHeight: controlTarget).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(shown ? [.isHeader, .isSelected] : [])
                    .accessibilityIdentifier("homePage-" + item.rawValue)
                }
            }
            .minimumScaleFactor(0.68)
            Spacer(minLength: 8)
            account
        }
        .padding(.horizontal, margin)
        .padding(.top, 6).padding(.bottom, 6)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .sensoryFeedback(.selection, trigger: page)
        .topFade()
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
                if !cards.isEmpty {
                    waiting(cards)
                }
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

    /// Compact Grokbot-style connected projects strip right inside Team:
    /// tap any project to build/ship/preview, or use the context menu / composer to chat with project context.
    private var projectsStrip: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(L("Проекты"))
                    .bauspiel(Bauspiel.Typography.smallLabel)
                    .foregroundStyle(Bauspiel.Palette.grey)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                Button { open(.projects, AnyHashable("projectsAll")) } label: {
                    HStack(spacing: 4) {
                        Text(L("Все"))
                        Image(systemName: "chevron.forward").font(.system(size: 10, weight: .bold))
                    }
                    .bauspiel(Bauspiel.Typography.smallLabel)
                    .foregroundStyle(Bauspiel.Palette.ink)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("openProjects")
            }
            .padding(.horizontal, margin)

            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    ForEach(projects.items) { item in
                        Button { selectedProject = item } label: {
                            HStack(spacing: 7) {
                                projectStatusDot(item.project)
                                Text(item.project.name)
                                    .bauspiel(Bauspiel.Typography.smallLabel)
                                    .foregroundStyle(Bauspiel.Palette.ink)
                                    .lineLimit(1)
                            }
                            .padding(.horizontal, 12)
                            .frame(minHeight: 38)
                            .background(Bauspiel.Palette.soft, in: RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                            .overlay {
                                if item.project.needsAttention {
                                    RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous)
                                        .strokeBorder(Bauspiel.Palette.yellowEdge, lineWidth: 1.5)
                                }
                            }
                            .bauspielContrastEdge(RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous), shown: !item.project.needsAttention)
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
            BauspielSign(kind: .needsYou, size: 12)
        } else if project.isRunning {
            BauspielSign(kind: .working, size: 10)
        } else if project.recentRuns.first?.state == "failed" {
            BauspielSign(kind: .failed, size: 10)
        } else {
            BauspielSign(kind: .done, size: 10)
        }
    }
    #endif

    private func discussProject(_ item: HomeProject) {
        let remote: ChatContext.Home? = {
            guard item.homeID != client.id,
                  let source = library.teamHomes.first(where: { $0.id == item.homeID }),
                  let homeId = source.health?.homeId else { return nil }
            return ChatContext.Home(id: source.id, homeId: homeId, nodeId: source.health?.nodeId, name: source.displayName)
        }()
        discuss(.project(item, home: remote))
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 8) {
            AgentAvatar(appearance: nil, size: wordmark * 1.32)
            Text(verbatim: "OpenStrudel").font(.custom(Bauspiel.Typography.labelFace, size: wordmark)).tracking(-wordmark * 0.025).lineLimit(1).minimumScaleFactor(0.7)
                .foregroundStyle(Bauspiel.Palette.ink)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 8)
            #if os(iOS)
            account
            #endif
        }
        .padding(.horizontal, margin)
        .padding(.top, split ? 6 : 10).padding(.bottom, split ? 10 : 12)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }

    #if os(iOS)
    /// Who is signed in opens the settings, as a crisp Bauhaus block.
    private var account: some View {
        Button(action: openSettings) {
            Group {
                if let initial = client.openAIAccount?.email?.first { Text(String(initial).uppercased()).font(.custom(Bauspiel.Typography.labelFace, size: 15)) }
                else { Image(systemName: "person.fill").font(.system(size: 14, weight: .bold)) }
            }
            .foregroundStyle(Bauspiel.Palette.ink)
            .frame(width: Bauspiel.Size.iconBlock, height: Bauspiel.Size.iconBlock)
            .background(Bauspiel.Palette.soft, in: RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
            .bauspielContrastEdge(RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
            .frame(minWidth: controlTarget, minHeight: controlTarget).contentShape(Rectangle())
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
                        RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous)
                            .fill(Bauspiel.Palette.soft)
                            .overlay(alignment: .leading) {
                                Rectangle()
                                    .fill(Bauspiel.Palette.ink)
                                    .frame(width: Bauspiel.Line.selectionBar)
                            }
                            .clipShape(RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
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

    /// Crisp flat Bauspiel composer bar (with 1-tap Project quick-pick on `+`) and search block.
    @ViewBuilder private var dock: some View {
        if split {
            Button(action: openSearch) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                    Text(L("Найти"))
                    Spacer(minLength: 0)
                }
                .font(RowMetrics.preview).foregroundStyle(Bauspiel.Palette.grey)
                .padding(.horizontal, 12).frame(minHeight: max(36, controlTarget))
                .background(Bauspiel.Palette.soft, in: RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                .bauspielContrastEdge(RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.horizontal, margin).padding(.vertical, 12)
            .accessibilityLabel(L("Переписки")).accessibilityIdentifier("openChats")
        } else {
            HStack(spacing: 8) {
                HStack(spacing: 0) {
                    if !projects.items.isEmpty {
                        Menu {
                            Section(L("Написать по проекту")) {
                                ForEach(projects.items) { item in
                                    Button {
                                        discussProject(item)
                                    } label: {
                                        Label(item.project.name, systemImage: "shippingbox.fill")
                                    }
                                }
                            }
                            Divider()
                            Button(L("Все проекты"), systemImage: "square.grid.2x2") {
                                open(.projects, AnyHashable("projectsAll"))
                            }
                            Button(L("Общий чат"), systemImage: "bubble.left") {
                                open(.chat, AnyHashable("composer"))
                            }
                        } label: {
                            Image(systemName: "plus")
                                .font(.system(size: 18, weight: .bold))
                                .foregroundStyle(Bauspiel.Palette.ink)
                                .frame(width: 44, height: 52)
                                .contentShape(Rectangle())
                        }
                        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden)
                        .accessibilityLabel(L("Выбрать проект"))
                        .accessibilityIdentifier("homeProjectQuickPick")
                    }
                    Button { open(.chat, AnyHashable("composer")) } label: {
                        HStack(spacing: 12) {
                            if projects.items.isEmpty {
                                Image(systemName: "plus").font(.system(size: 18, weight: .bold)).foregroundStyle(Bauspiel.Palette.ink)
                            }
                            Text(L("Сообщение")).bauspiel(Bauspiel.Typography.body).foregroundStyle(Bauspiel.Palette.grey).lineLimit(1)
                            Spacer(minLength: 0)
                            Image(systemName: "mic.fill").font(.system(size: 16, weight: .bold)).foregroundStyle(Bauspiel.Palette.red)
                        }
                        .padding(.leading, projects.items.isEmpty ? 16 : 4)
                        .padding(.trailing, 16)
                        .frame(minHeight: 52)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(TilePressStyle())
                    .zoomSource(AnyHashable("composer"), in: zoom)
                    .accessibilityLabel(L("Сообщение")).accessibilityIdentifier("homeComposer")
                }
                .dockGlass()

                Button(action: openSearch) {
                    Image(systemName: "magnifyingglass").font(.system(size: 18, weight: .bold)).foregroundStyle(Bauspiel.Palette.ink)
                        .frame(width: 52, height: 52).contentShape(RoundedRectangle(cornerRadius: Bauspiel.Radius.large, style: .continuous))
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

/// A row answers a press with Bauspiel's 1 pt flat press.
private struct RowPressStyle: ButtonStyle {
    let plate: Bool
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background { if plate && configuration.isPressed { Bauspiel.Palette.soft2 } }
            .modifier(BauspielFlatPress(pressed: configuration.isPressed))
    }
}
