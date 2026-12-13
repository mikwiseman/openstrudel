import SwiftUI

/// Unified AI News & Startups magazine feed across all connected Homes.
/// Combines real-time radar stories and morning editions into one scannable WAI stream
/// with category filters, hero images/figures, key numbers, founder takeaways, and 1-tap discuss/post.
struct UnifiedNewsView: View {
    enum Category: String, CaseIterable, Identifiable {
        case all, top, models, tools, startups, funding, robotics, analysis
        var id: String { rawValue }
        var title: String {
            let ru = L10n.shared.language == .russian
            switch self {
            case .all: return L("Все")
            case .top: return ru ? "Топ" : "Top"
            case .models: return ru ? "Модели и наука" : "Models & Research"
            case .tools: return ru ? "Инструменты" : "Tools & Agents"
            case .startups: return ru ? "Стартапы" : "Startups & Launches"
            case .funding: return ru ? "Деньги и рынки" : "Funding & Markets"
            case .robotics: return ru ? "Роботы и медиа" : "Robotics & Media"
            case .analysis: return ru ? "Разборы и политика" : "Deep Dives & Policy"
            }
        }

        func matches(_ item: NewsDesk.Item) -> Bool {
            let sec = item.story.section.lowercased()
            let st = item.story.status.lowercased()
            switch self {
            case .all:
                return true
            case .top:
                return item.weight > 0 || item.story.rank != nil
            case .analysis:
                return item.isAnalysis
                    || sec.contains("интервью") || sec.contains("разбор") || sec.contains("политик") || sec.contains("правил") || sec.contains("безопасн") || sec.contains("тренд")
                    || sec.contains("interview") || sec.contains("policy") || sec.contains("safety") || sec.contains("trend") || sec.contains("analysis")
            case .robotics:
                return sec.contains("робот") || sec.contains("медиа") || sec.contains("видео") || sec.contains("голос") || sec.contains("музык") || sec.contains("аудио")
                    || sec.contains("robot") || sec.contains("media") || sec.contains("voice") || sec.contains("video") || sec.contains("audio") || sec.contains("music") || sec.contains("image") || sec.contains("hardware")
            case .startups:
                return sec.contains("стартап") || sec.contains("запуск") || sec.contains("радар")
                    || sec.contains("startup") || sec.contains("launch")
                    || ["запуск", "launch", "demo day", "находка", "demo"].contains(st)
            case .funding:
                return sec.contains("деньги") || sec.contains("рынк") || sec.contains("финанс") || sec.contains("раунд") || sec.contains("инвест") || sec.contains("капитал") || sec.contains("сделк")
                    || sec.contains("чип") || sec.contains("вычисл") || sec.contains("люди") || sec.contains("компан")
                    || sec.contains("funding") || sec.contains("money") || sec.contains("market") || sec.contains("deal") || sec.contains("round") || sec.contains("capital") || sec.contains("ipo")
                    || sec.contains("chip") || sec.contains("compute") || sec.contains("people") || sec.contains("compan")
                    || ["раунд", "funding", "round"].contains(st)
            case .tools:
                return sec.contains("инструмент") || sec.contains("агент") || sec.contains("код") || sec.contains("разраб")
                    || sec.contains("tool") || sec.contains("agent") || sec.contains("dev") || sec.contains("code")
            case .models:
                return !Self.analysis.matches(item) && !Self.robotics.matches(item) && !Self.startups.matches(item)
                    && !Self.funding.matches(item) && !Self.tools.matches(item)
            }
        }
    }

    struct Entry: Identifiable {
        let id: String
        let item: NewsDesk.Item
        let route: ReaderRoute
        let deskName: String
        let source: HomeClient
        let feed: NewsFeed
        let host: String?
        let sortDate: Date
    }

    @EnvironmentObject private var library: DeviceLibrary
    @EnvironmentObject private var newsroom: Newsroom
    var embedded = false
    let openStory: (ReaderRoute, NewsFeed, String) -> Void
    let openDesk: (ReaderRoute) -> Void
    let discuss: (ChatContext) -> Void

    @State private var category: Category = .all
    @State private var query = ""
    @State private var refreshing = false

    private var desks: [(member: TeamMember, source: HomeClient, feed: NewsFeed)] {
        library.team.filter(\.member.isDesk).map { row in
            (row.member, row.source, newsroom.feed(row.member.route, on: row.source))
        }
    }

    @State private var entries: [Entry] = []
    @State private var top: [String] = []
    @State private var categories: [Category: Set<String>] = [:]

    // A Home updates presence and job counters often. Only rebuild the index when the stories themselves change.
    private var revisions: [String] {
        desks.map { $0.member.route.id + ":" + String($0.feed.contentRevision) }
    }

    private func indexStories() {
        var unique: [String: Entry] = [:]
        for desk in desks {
            let host = URL(string: desk.source.normalizedBaseURL)?.host
            for item in desk.feed.latest.items {
                let date = item.newest.sentAt ?? item.latest.sentAt ?? .distantPast
                if let previous = unique[item.id], previous.sortDate >= date { continue }
                unique[item.id] = Entry(id: item.id, item: item, route: desk.member.route, deskName: desk.member.profile.name,
                                        source: desk.source, feed: desk.feed, host: host, sortDate: date)
            }
        }
        let sorted = unique.values.sorted { a, b in
            a.sortDate == b.sortDate ? a.id < b.id : a.sortDate > b.sortDate
        }
        let picks = NewsDesk.highlights(sorted.map(\.item)).map(\.id)
        var groups: [Category: Set<String>] = [.top: Set(picks)]
        for cat in Category.allCases where cat != .all && cat != .top {
            groups[cat] = Set(sorted.filter { cat.matches($0.item) }.map(\.id))
        }
        entries = sorted
        categories = groups
        top = picks
    }

    private struct FeedSnapshot {
        let totalCount: Int
        let unseenCount: Int
        let availableCategories: [Category]
        let counts: [Category: Int]
        let filtered: [Entry]
    }

    private func makeSnapshot() -> FeedSnapshot {
        let all = entries
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let searched: [Entry] = q.isEmpty ? all : all.filter { e in
            let s = e.item.story
            let hay = ([s.title, s.summary, s.view ?? "", s.section, s.status] + (s.topics ?? []) + s.sources.map(\.title)).joined(separator: " ").lowercased()
            return hay.contains(q)
        }
        var counts: [Category: Int] = [.all: searched.count]
        for cat in Category.allCases where cat != .all {
            let matches = categories[cat] ?? []
            counts[cat] = q.isEmpty ? matches.count : searched.filter { matches.contains($0.id) }.count
        }
        let available = Category.allCases.filter { $0 == .all || (counts[$0] ?? 0) > 0 }
        let selected = categories[category] ?? []
        let filtered = category == .all ? searched : category == .top
            ? top.compactMap { id in searched.first { $0.id == id } }
            : searched.filter { selected.contains($0.id) }
        let unseen = all.reduce(0) { $0 + ($1.item.isUnseen($1.feed.read) ? 1 : 0) }
        return FeedSnapshot(totalCount: all.count, unseenCount: unseen, availableCategories: available, counts: counts, filtered: filtered)
    }

    var body: some View {
        let snap = makeSnapshot()
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                headerBar(unseenCount: snap.unseenCount, totalCount: snap.totalCount)
                searchBar
                if snap.availableCategories.count > 1 {
                    categoryStrip(available: snap.availableCategories, counts: snap.counts)
                }
                if let lead = snap.filtered.first {
                    UnifiedLeadCard(
                        entry: lead,
                        open: { openStory(lead.route, lead.feed, lead.item.id) },
                        discuss: { quoteStory(lead) }
                    )
                    .accessibilityIdentifier("newsLeadCard")

                    let rest = Array(snap.filtered.dropFirst())
                    if !rest.isEmpty {
                        LazyVStack(alignment: .leading, spacing: 12) {
                            ForEach(rest) { entry in
                                UnifiedStoryRow(
                                    entry: entry,
                                    open: { openStory(entry.route, entry.feed, entry.item.id) },
                                    discuss: { quoteStory(entry) }
                                )
                                .accessibilityIdentifier("newsStory-" + entry.id)
                            }
                        }
                    }
                } else {
                    emptyState
                }
            }
            .frame(maxWidth: NewsLayout.column, alignment: .leading)
            .padding(.horizontal, embedded ? HomeMetrics.margin : 24)
            .padding(.top, embedded ? 8 : 20)
            .padding(.bottom, 32)
            .frame(maxWidth: .infinity)
        }
        .background(WAI.Palette.canvas)
        .onChange(of: revisions, initial: true) { _, _ in indexStories() }
        .scrollIndicators(.hidden)
        #if os(iOS)
        .refreshable { await refreshAll() }
        #endif
        .accessibilityIdentifier("homeNews")
        .onChange(of: snap.availableCategories) { _, cats in
            if !cats.contains(category) { category = .all }
        }
    }

    private func headerBar(unseenCount: Int, totalCount: Int) -> some View {
        HStack(alignment: .center, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                if !embedded {
                    Text(L("Новости"))
                        .wai(WAI.Typography.display)
                        .foregroundStyle(WAI.Palette.ink)
                        .accessibilityAddTraits(.isHeader)
                }
                VStack(alignment: .leading, spacing: 2) {
                    TimelineView(.everyMinute) { timeline in
                        Text(HomePage.day(timeline.date))
                            .wai(WAI.Typography.caption)
                            .foregroundStyle(WAI.Palette.ink3)
                            .lineLimit(1)
                    }
                    if unseenCount > 0 {
                        Text(L("Новых: \(unseenCount)"))
                            .wai(WAI.Typography.chip)
                            .foregroundStyle(WAI.Palette.adultInk)
                    } else if totalCount > 0 {
                        Text("\(totalCount) " + (L10n.shared.language == .russian ? "историй" : "stories"))
                            .wai(WAI.Typography.caption)
                            .foregroundStyle(WAI.Palette.ink3)
                    }
                }
            }
            Spacer(minLength: 8)
            if let primaryDesk = desks.first, primaryDesk.feed.edition != nil {
                Button {
                    openDesk(primaryDesk.member.route)
                } label: {
                    Text(L("Выпуск"))
                }
                .buttonStyle(.waiQuietCompact)
                .accessibilityIdentifier("openNewsEdition")
            }
            Button {
                Task { await refreshAll() }
            } label: {
                if refreshing {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 14, weight: .medium))
                }
            }
            .buttonStyle(.waiIcon)
            .accessibilityLabel(L("Обновить новости"))
            .accessibilityIdentifier("refreshNews")
        }
    }

    private var searchBar: some View {
        let ru = L10n.shared.language == .russian
        return HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(WAI.Palette.ink3)
            TextField(ru ? "Поиск по новостям, стартапам и темам…" : "Search news, startups, topics…", text: $query)
                .textFieldStyle(.plain)
                .wai(WAI.Typography.body)
                .foregroundStyle(WAI.Palette.ink)
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 14))
                        .foregroundStyle(WAI.Palette.ink3)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 42)
        .background(WAI.Palette.canvas, in: Capsule())
        .waiRing(Capsule())
        .accessibilityIdentifier("newsSearchField")
    }

    private func categoryStrip(available: [Category], counts: [Category: Int]) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(available) { cat in
                    let selected = category == cat
                    let count = counts[cat] ?? 0
                    Button {
                        withAnimation(WAI.Motion.dur1) { category = cat }
                    } label: {
                        HStack(spacing: 5) {
                            Text(cat.title)
                                .wai(WAI.Typography.chip)
                            if count > 0 {
                                Text("\(count)")
                                    .wai(WAI.Typography.caption)
                                    .opacity(0.66)
                            }
                        }
                        .foregroundStyle(selected ? WAI.Palette.onDark : WAI.Palette.ink2)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 34)
                        .background(
                            selected ? WAI.Palette.ink : WAI.Palette.paper,
                            in: Capsule()
                        )
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                    .accessibilityIdentifier("newsCategory-" + cat.rawValue)
                }
            }
        }
        .scrollIndicators(.hidden)
    }

    private var emptyState: some View {
        let signIn = library.visibleClients.first { $0.connectionNeedsPairing && !$0.connectionNeedsUnlock }
        let locked = library.visibleClients.first(where: \.connectionNeedsUnlock)
        let loading = refreshing || library.visibleClients.contains { $0.isConnecting || $0.isLoading } || desks.contains { $0.feed.refreshing }
        let filtered = !query.isEmpty || category != .all
        let offline = library.visibleClients.allSatisfy(\.homeUnreachable)
        return WAICard {
            VStack(alignment: .leading, spacing: 10) {
                if filtered {
                    Text(L("No matching stories")).wai(WAI.Typography.h3)
                    Button(L("Clear filters")) { query = ""; category = .all }.buttonStyle(.waiPrimaryCompact)
                } else if let signIn {
                    Text(signIn.displayName).wai(WAI.Typography.h3)
                    Text(L("Sign in to read the latest stories.")).wai(WAI.Typography.body)
                    #if os(iOS)
                    Button(L("Sign in")) { library.showingEmailSignIn = true }.buttonStyle(.waiPrimaryCompact)
                    #endif
                } else if let locked {
                    Text(locked.displayName).wai(WAI.Typography.h3)
                    SavedConnectionUnlockButton(client: locked)
                } else if loading {
                    ProgressView(L("Updating news…"))
                } else {
                    Text(offline ? L("Нет связи с устройством") : desks.isEmpty ? L("Лента новостей готовится") : L("Пока нет свежих историй"))
                        .wai(WAI.Typography.h3)
                    if offline { Text(L("Проверьте сеть или нажмите «Повторить»")).wai(WAI.Typography.body) }
                    Button(L("Обновить")) { Task { await refreshAll() } }.buttonStyle(.waiPrimaryCompact)
                }
            }
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityIdentifier("newsEmptyState")
    }

    private func quoteStory(_ entry: Entry) {
        guard let home = entry.source.quoteHome(for: entry.route, primary: library.primary) else { return }
        discuss(.story(entry.item.latest, home: home))
    }

    private func refreshAll() async {
        refreshing = true
        defer { refreshing = false }
        for home in library.visibleClients where home.isConfigured && !home.connectionNeedsPairing && (home.homeUnreachable || home.health == nil) {
            await home.load(quiet: true)
        }
        for desk in desks { await desk.feed.refresh() }
        indexStories()
    }
}

// MARK: - Lead Story Card

private struct UnifiedLeadCard: View {
    let entry: UnifiedNewsView.Entry
    let open: () -> Void
    let discuss: () -> Void

    @State private var pictures: [String: CGImage] = [:]

    private var story: NewsStory { entry.item.story }
    private var slides: [NewsStory.StoryImage] { story.allImages }

    var body: some View {
        let leadSlide = slides.first
        let shown = StoryPictures.covers((leadSlide.flatMap { pictures[$0.url] ?? StoryPictures.cached($0.url) }))
        let unseen = entry.item.isUnseen(entry.feed.read)
        WAICard(radius: WAI.Radius.xl) {
            VStack(alignment: .leading, spacing: 14) {
                Button(action: open) {
                    VStack(alignment: .leading, spacing: 12) {
                        if slides.count > 1 {
                            ScrollView(.horizontal) {
                                HStack(alignment: .top, spacing: 10) {
                                    ForEach(Array(slides.enumerated()), id: \.element.url) { idx, slide in
                                        if let cg = pictures[slide.url] ?? StoryPictures.cached(slide.url) {
                                            VStack(alignment: .leading, spacing: 6) {
                                                ZStack(alignment: .topTrailing) {
                                                    Image(decorative: cg, scale: 1).resizable().scaledToFit()
                                                        .frame(width: 300, height: 200)
                                                        .background(WAI.Palette.paper)
                                                        .clipShape(RoundedRectangle(cornerRadius: WAI.Radius.m, style: .continuous))
                                                        .waiRing(RoundedRectangle(cornerRadius: WAI.Radius.m, style: .continuous), soft: true)
                                                    Text("\(idx + 1)/\(slides.count)")
                                                        .wai(WAI.Typography.micro)
                                                        .foregroundStyle(Color(red: 240/255, green: 240/255, blue: 240/255))
                                                        .padding(.horizontal, 8).padding(.vertical, 3)
                                                        .background(Color(red: 25/255, green: 25/255, blue: 25/255).opacity(0.72), in: Capsule())
                                                        .padding(8)
                                                }
                                                if let cap = slide.caption, !cap.isEmpty {
                                                    Text(cap)
                                                        .wai(WAI.Typography.caption)
                                                        .foregroundStyle(WAI.Palette.ink3)
                                                        .lineLimit(2)
                                                        .frame(width: 300, alignment: .leading)
                                                }
                                            }
                                        }
                                    }
                                }
                                .scrollTargetLayout()
                            }
                            .scrollTargetBehavior(.viewAligned)
                            .scrollIndicators(.hidden)
                        } else if let shown {
                            Color.clear.aspectRatio(3 / 2, contentMode: .fit)
                                .background(WAI.Palette.paper)
                                .overlay { Image(decorative: shown, scale: 1).resizable().scaledToFit() }
                                .clipShape(RoundedRectangle(cornerRadius: WAI.Radius.m, style: .continuous))
                                .waiRing(RoundedRectangle(cornerRadius: WAI.Radius.m, style: .continuous), soft: true)
                        } else if let hero = story.numbers?.first {
                            HStack(alignment: .firstTextBaseline, spacing: 10) {
                                Text(hero.value)
                                    .font(WAI.Typography.font(36, weight: .regular))
                                    .tracking(-1.4)
                                    .monospacedDigit()
                                    .foregroundStyle(WAI.Palette.ink)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.6)
                                Text(hero.label)
                                    .wai(WAI.Typography.caption)
                                    .foregroundStyle(WAI.Palette.ink2)
                                    .lineLimit(2)
                                Spacer(minLength: 0)
                            }
                            .padding(14)
                            .background(WAI.Palette.paper, in: RoundedRectangle(cornerRadius: WAI.Radius.m, style: .continuous))
                        }

                        HStack(spacing: 6) {
                            if unseen {
                                Circle().fill(WAI.Palette.adult).frame(width: 7, height: 7)
                            }
                            Text(newsLine(story, locale: entry.feed.words.language.locale))
                                .wai(WAI.Typography.chip)
                                .foregroundStyle(WAI.Palette.ink3)
                            if entry.item.isPrimaryVerified {
                                Image(systemName: "checkmark.seal.fill")
                                    .font(.system(size: 11))
                                    .foregroundStyle(WAI.Palette.green)
                                    .accessibilityLabel(L("Первоисточник проверен"))
                            }
                            Spacer(minLength: 4)
                            if let domain = story.domains.first {
                                Text(domain)
                                    .wai(WAI.Typography.caption)
                                    .foregroundStyle(WAI.Palette.ink3)
                                    .lineLimit(1)
                            }
                        }

                        Text(story.title)
                            .font(NewsType.headline(23, .title2, weight: .medium))
                            .tracking(-0.5)
                            .foregroundStyle(WAI.Palette.ink)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)

                        if !story.summary.isEmpty {
                            Text(story.summary)
                                .wai(WAI.Typography.body)
                                .foregroundStyle(WAI.Palette.ink2)
                                .lineLimit(4)
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                        }

                        if let numbers = story.numbers, !numbers.isEmpty, shown != nil {
                            ScrollView(.horizontal) {
                                HStack(spacing: 8) {
                                    ForEach(Array(numbers.prefix(3).enumerated()), id: \.offset) { _, num in
                                        HStack(spacing: 5) {
                                            Text(num.value)
                                                .wai(WAI.Typography.chip)
                                                .foregroundStyle(WAI.Palette.ink)
                                                .monospacedDigit()
                                            Text(num.label)
                                                .wai(WAI.Typography.caption)
                                                .foregroundStyle(WAI.Palette.ink2)
                                                .lineLimit(1)
                                        }
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 6)
                                        .background(WAI.Palette.paper, in: Capsule())
                                    }
                                }
                            }
                            .scrollIndicators(.hidden)
                        }

                        if let view = story.view, !view.isEmpty {
                            WAITakeCard(text: view, limit: 4)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                HStack(spacing: 8) {
                    if !entry.item.matchedProjects.isEmpty {
                        ForEach(entry.item.matchedProjects.prefix(2), id: \.self) { proj in
                            Text(proj)
                                .wai(WAI.Typography.chip)
                                .foregroundStyle(WAI.Palette.devInk)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 4)
                                .background(WAI.Palette.devTint, in: Capsule())
                        }
                    }
                    Spacer(minLength: 4)
                    Button(L("Обсудить")) { discuss() }
                        .buttonStyle(.waiQuietCompact)
                    Button(L("Читать")) { open() }
                        .buttonStyle(.waiPrimaryCompact)
                }
            }
            .padding(20)
        }
        .task(id: slides.map(\.url)) {
            for slide in slides where pictures[slide.url] == nil {
                if let cg = await StoryPictures.load(slide.url, home: entry.host, client: entry.source) {
                    pictures[slide.url] = cg
                }
            }
        }
    }
}

// MARK: - Story Feed Row

private struct UnifiedStoryRow: View {
    let entry: UnifiedNewsView.Entry
    let open: () -> Void
    let discuss: () -> Void

    @State private var picture: CGImage?

    private var story: NewsStory { entry.item.story }

    var body: some View {
        let shown = StoryPictures.covers(picture ?? StoryPictures.cached(story.image))
        let unseen = entry.item.isUnseen(entry.feed.read)
        Button(action: open) {
            WAICard(radius: WAI.Radius.xl) {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(alignment: .top, spacing: 12) {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 6) {
                                if unseen {
                                    Circle().fill(WAI.Palette.adult).frame(width: 6, height: 6)
                                }
                                Text(newsLine(story, locale: entry.feed.words.language.locale))
                                    .wai(WAI.Typography.caption)
                                    .foregroundStyle(WAI.Palette.ink3)
                                    .lineLimit(1)
                                if let domain = story.domains.first {
                                    Text("· " + domain)
                                        .wai(WAI.Typography.caption)
                                        .foregroundStyle(WAI.Palette.ink3)
                                        .lineLimit(1)
                                }
                            }
                            Text(story.title)
                                .font(NewsType.headline(18, .headline, weight: .medium))
                                .foregroundStyle(WAI.Palette.ink)
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 4)
                        if let shown {
                            ZStack(alignment: .bottomTrailing) {
                                Image(decorative: shown, scale: 1)
                                    .resizable()
                                    .scaledToFill()
                                    .frame(width: 78, height: 78)
                                    .clipShape(RoundedRectangle(cornerRadius: WAI.Radius.m, style: .continuous))
                                if story.allImages.count > 1 {
                                    Text("\(story.allImages.count)")
                                        .wai(WAI.Typography.micro)
                                        .foregroundStyle(Color(red: 240/255, green: 240/255, blue: 240/255))
                                        .padding(.horizontal, 6).padding(.vertical, 2)
                                        .background(Color(red: 25/255, green: 25/255, blue: 25/255).opacity(0.74), in: Capsule())
                                        .padding(5)
                                }
                            }
                        } else if let figure = story.numbers?.first {
                            VStack(alignment: .trailing, spacing: 2) {
                                Text(figure.value)
                                    .font(WAI.Typography.font(17, weight: .medium))
                                    .monospacedDigit()
                                    .foregroundStyle(WAI.Palette.ink)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.6)
                                Text(figure.label)
                                    .wai(WAI.Typography.caption)
                                    .foregroundStyle(WAI.Palette.ink3)
                                    .lineLimit(2)
                                    .multilineTextAlignment(.trailing)
                            }
                            .frame(maxWidth: 96, alignment: .trailing)
                            .padding(10)
                            .background(WAI.Palette.paper, in: RoundedRectangle(cornerRadius: WAI.Radius.m, style: .continuous))
                        }
                    }

                    if !story.summary.isEmpty {
                        Text(story.summary)
                            .wai(WAI.Typography.small)
                            .foregroundStyle(WAI.Palette.ink2)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                    }

                    if let view = story.view, !view.isEmpty {
                        WAITakeCard(text: view, limit: 3, compact: true)
                    }
                }
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(NewsRowStyle())
        .contextMenu {
            Button(L("Обсудить в чате"), systemImage: "bubble.left") { discuss() }
        }
        .task(id: story.allImages.first?.url) {
            guard let address = story.allImages.first?.url else { picture = nil; return }
            picture = await StoryPictures.load(address, home: entry.host, client: entry.source)
        }
    }
}
