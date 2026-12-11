import SwiftUI

/// Unified AI News & Startups magazine feed across all connected Homes.
/// Combines real-time radar stories and morning editions into one scannable Bauspiel stream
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
        let rank: Int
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

    /// Deduplicated unified stream across all News desks (AI News + Startups together),
    /// ordered by today's lead/edition rank first, then newest developments.
    private var entries: [Entry] {
        var byID: [String: Entry] = [:]
        for desk in desks {
            let host = URL(string: desk.source.normalizedBaseURL)?.host
            let front = desk.feed.latest.front(read: desk.feed.read)
            let ranked = front.stories
            for (idx, item) in ranked.enumerated() {
                let date = item.newest.sentAt ?? item.latest.sentAt ?? .distantPast
                let candidate = Entry(
                    id: item.id,
                    item: item,
                    route: desk.member.route,
                    deskName: desk.member.profile.name,
                    source: desk.source,
                    feed: desk.feed,
                    host: host,
                    rank: idx,
                    sortDate: date
                )
                if let existing = byID[item.id] {
                    if candidate.sortDate > existing.sortDate { byID[item.id] = candidate }
                } else {
                    byID[item.id] = candidate
                }
            }
            // Also include any recent stories from the desk not already in front
            for item in desk.feed.latest.items where byID[item.id] == nil {
                let date = item.newest.sentAt ?? item.latest.sentAt ?? .distantPast
                byID[item.id] = Entry(
                    id: item.id,
                    item: item,
                    route: desk.member.route,
                    deskName: desk.member.profile.name,
                    source: desk.source,
                    feed: desk.feed,
                    host: host,
                    rank: 1000,
                    sortDate: date
                )
            }
        }
        return byID.values.sorted { a, b in
            let aUnseen = a.item.isUnseen(a.feed.read), bUnseen = b.item.isUnseen(b.feed.read)
            if a.rank < 1000 || b.rank < 1000 {
                if a.rank != b.rank { return a.rank < b.rank }
            }
            if aUnseen != bUnseen { return aUnseen }
            return a.sortDate > b.sortDate
        }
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
            var n = 0
            for e in searched where cat.matches(e.item) { n += 1 }
            counts[cat] = n
        }
        let available = Category.allCases.filter { $0 == .all || (counts[$0] ?? 0) > 0 }
        let activeCategory = available.contains(category) ? category : .all
        let filtered = activeCategory == .all ? searched : searched.filter { activeCategory.matches($0.item) }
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
        .background(Bauspiel.Palette.page)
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
                        .bauspiel(Bauspiel.Typography.display)
                        .foregroundStyle(Bauspiel.Palette.ink)
                        .accessibilityAddTraits(.isHeader)
                }
                VStack(alignment: .leading, spacing: 2) {
                    TimelineView(.everyMinute) { timeline in
                        Text(HomePage.day(timeline.date))
                            .bauspiel(Bauspiel.Typography.meta)
                            .foregroundStyle(Bauspiel.Palette.grey)
                            .lineLimit(1)
                    }
                    if unseenCount > 0 {
                        Text(L("Новых: \(unseenCount)"))
                            .bauspiel(Bauspiel.Typography.smallLabel)
                            .foregroundStyle(Bauspiel.Palette.blue)
                    } else if totalCount > 0 {
                        Text("\(totalCount) " + (L10n.shared.language == .russian ? "историй" : "stories"))
                            .bauspiel(Bauspiel.Typography.meta)
                            .foregroundStyle(Bauspiel.Palette.grey)
                    }
                }
            }
            Spacer(minLength: 8)
            if let primaryDesk = desks.first {
                Button {
                    openDesk(primaryDesk.member.route)
                } label: {
                    Text(L("Выпуск"))
                }
                .buttonStyle(.bauspielSoft)
                .accessibilityIdentifier("openNewsEdition")
            }
            Button {
                Task { await refreshAll() }
            } label: {
                if refreshing {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 14, weight: .bold))
                }
            }
            .buttonStyle(.bauspielIconBlock)
            .accessibilityLabel(L("Обновить новости"))
            .accessibilityIdentifier("refreshNews")
        }
    }

    private var searchBar: some View {
        let ru = L10n.shared.language == .russian
        return HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Bauspiel.Palette.grey)
            TextField(ru ? "Поиск по новостям, стартапам и темам…" : "Search news, startups, topics…", text: $query)
                .textFieldStyle(.plain)
                .bauspiel(Bauspiel.Typography.body)
                .foregroundStyle(Bauspiel.Palette.ink)
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 13))
                        .foregroundStyle(Bauspiel.Palette.grey)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 36)
        .background(Bauspiel.Palette.soft, in: RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
        .accessibilityIdentifier("newsSearchField")
    }

    private func categoryStrip(available: [Category], counts: [Category: Int]) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(available) { cat in
                    let selected = category == cat
                    let count = counts[cat] ?? 0
                    Button {
                        withAnimation(Bauspiel.Motion.slide) { category = cat }
                    } label: {
                        HStack(spacing: 5) {
                            Text(cat.title)
                                .bauspiel(Bauspiel.Typography.smallLabel)
                            if count > 0 {
                                Text("\(count)")
                                    .bauspiel(Bauspiel.Typography.meta)
                                    .opacity(0.68)
                            }
                        }
                        .foregroundStyle(selected ? Bauspiel.Palette.onInk : Bauspiel.Palette.ink)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 34)
                        .background(
                            selected ? Bauspiel.Palette.ink : Bauspiel.Palette.soft,
                            in: RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous)
                        )
                        .bauspielContrastEdge(RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous), shown: !selected)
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
        let offline = library.visibleClients.allSatisfy { $0.homeUnreachable || $0.health == nil }
        return BauspielSurface(radius: Bauspiel.Radius.large) {
            VStack(alignment: .leading, spacing: 10) {
                Text(offline ? L("Нет связи с устройством") : desks.isEmpty ? L("Лента новостей готовится") : L("Пока нет свежих историй"))
                    .bauspiel(Bauspiel.Typography.heading)
                    .foregroundStyle(Bauspiel.Palette.ink)
                Text(offline
                     ? L("Как только OpenStrudel подключится к Home, здесь появятся свежие новости и запуски стартапов.")
                     : L("Единая лента событий, запусков и раундов обновляется каждый час и каждое утро."))
                    .bauspiel(Bauspiel.Typography.note)
                    .foregroundStyle(Bauspiel.Palette.grey)
                    .fixedSize(horizontal: false, vertical: true)
                Button(L("Обновить")) {
                    Task { await refreshAll() }
                }
                .buttonStyle(.bauspielInk)
                .padding(.top, 4)
            }
            .padding(18)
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
        for desk in desks {
            await desk.feed.poll()
        }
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
        BauspielSurface(radius: Bauspiel.Radius.large) {
            VStack(alignment: .leading, spacing: 12) {
                Button(action: open) {
                    VStack(alignment: .leading, spacing: 12) {
                        if slides.count > 1 {
                            ScrollView(.horizontal) {
                                HStack(alignment: .top, spacing: 10) {
                                    ForEach(Array(slides.enumerated()), id: \.element.url) { idx, slide in
                                        if let cg = pictures[slide.url] ?? StoryPictures.cached(slide.url) {
                                            VStack(alignment: .leading, spacing: 5) {
                                                ZStack(alignment: .topTrailing) {
                                                    Image(decorative: cg, scale: 1).resizable().scaledToFit()
                                                        .frame(width: 300, height: 200)
                                                        .background(Bauspiel.Palette.page)
                                                        .clipShape(RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                                                    Text("\(idx + 1)/\(slides.count)")
                                                        .font(.caption2.weight(.semibold)).monospacedDigit()
                                                        .foregroundStyle(Color(red: 0.97, green: 0.96, blue: 0.93))
                                                        .padding(.horizontal, 7).padding(.vertical, 2)
                                                        .background(Color.black.opacity(0.68), in: Capsule())
                                                        .padding(8)
                                                }
                                                if let cap = slide.caption, !cap.isEmpty {
                                                    Text(cap)
                                                        .bauspiel(Bauspiel.Typography.meta)
                                                        .foregroundStyle(Bauspiel.Palette.grey)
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
                                .background(Bauspiel.Palette.page)
                                .overlay { Image(decorative: shown, scale: 1).resizable().scaledToFit() }
                                .clipShape(RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                        } else if let hero = story.numbers?.first {
                            HStack(alignment: .firstTextBaseline, spacing: 10) {
                                Text(hero.value)
                                    .font(.custom(Bauspiel.Typography.labelFace, size: 36))
                                    .tracking(-1.2)
                                    .monospacedDigit()
                                    .foregroundStyle(Bauspiel.Palette.ink)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.6)
                                Text(hero.label)
                                    .bauspiel(Bauspiel.Typography.meta)
                                    .foregroundStyle(Bauspiel.Palette.grey)
                                    .lineLimit(2)
                                Spacer(minLength: 0)
                            }
                            .padding(12)
                            .background(Bauspiel.Palette.page, in: RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                        }

                        HStack(spacing: 6) {
                            if unseen {
                                Circle().fill(Bauspiel.Palette.blue).frame(width: 7, height: 7)
                            }
                            Text(newsLine(story, locale: entry.feed.words.language.locale))
                                .bauspiel(Bauspiel.Typography.smallLabel)
                                .foregroundStyle(Bauspiel.Palette.grey)
                            if entry.item.isPrimaryVerified {
                                Image(systemName: "checkmark.seal.fill")
                                    .font(.system(size: 11))
                                    .foregroundStyle(Bauspiel.Palette.green)
                                    .accessibilityLabel(L("Первоисточник проверен"))
                            }
                            Spacer(minLength: 4)
                            if let domain = story.domains.first {
                                Text(domain)
                                    .bauspiel(Bauspiel.Typography.meta)
                                    .foregroundStyle(Bauspiel.Palette.grey)
                                    .lineLimit(1)
                            }
                        }

                        Text(story.title)
                            .font(NewsType.headline(23, .title2, weight: .semibold))
                            .tracking(-0.3)
                            .foregroundStyle(Bauspiel.Palette.ink)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)

                        if !story.summary.isEmpty {
                            Text(story.summary)
                                .bauspiel(Bauspiel.Typography.body)
                                .foregroundStyle(Bauspiel.Palette.ink2)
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
                                                .bauspiel(Bauspiel.Typography.smallLabel)
                                                .foregroundStyle(Bauspiel.Palette.ink)
                                                .monospacedDigit()
                                            Text(num.label)
                                                .bauspiel(Bauspiel.Typography.meta)
                                                .foregroundStyle(Bauspiel.Palette.grey)
                                                .lineLimit(1)
                                        }
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 4)
                                        .background(Bauspiel.Palette.page, in: RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                                    }
                                }
                            }
                            .scrollIndicators(.hidden)
                        }

                        if let view = story.view, !view.isEmpty {
                            BauspielTakeCard(text: view, surface: Bauspiel.Palette.page, limit: 4)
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
                                .bauspiel(Bauspiel.Typography.smallLabel)
                                .foregroundStyle(Bauspiel.Palette.blue)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(Bauspiel.Palette.page, in: RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                        }
                    }
                    Spacer(minLength: 4)
                    Button(L("Обсудить")) { discuss() }
                        .buttonStyle(.bauspielQuiet)
                    Button(L("Читать")) { open() }
                        .buttonStyle(.bauspielInk)
                }
            }
            .padding(16)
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
            BauspielSurface(radius: Bauspiel.Radius.large) {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .top, spacing: 12) {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 6) {
                                if unseen {
                                    Circle().fill(Bauspiel.Palette.blue).frame(width: 6, height: 6)
                                }
                                Text(newsLine(story, locale: entry.feed.words.language.locale))
                                    .bauspiel(Bauspiel.Typography.meta)
                                    .foregroundStyle(Bauspiel.Palette.grey)
                                    .lineLimit(1)
                                if let domain = story.domains.first {
                                    Text("· " + domain)
                                        .bauspiel(Bauspiel.Typography.meta)
                                        .foregroundStyle(Bauspiel.Palette.grey)
                                        .lineLimit(1)
                                }
                            }
                            Text(story.title)
                                .font(NewsType.headline(18, .headline, weight: .semibold))
                                .foregroundStyle(Bauspiel.Palette.ink)
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 4)
                        if let shown {
                            ZStack(alignment: .bottomTrailing) {
                                Image(decorative: shown, scale: 1)
                                    .resizable()
                                    .scaledToFill()
                                    .frame(width: 76, height: 76)
                                    .clipShape(RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                                if story.allImages.count > 1 {
                                    Text("\(story.allImages.count)")
                                        .font(.caption2.weight(.bold)).monospacedDigit()
                                        .foregroundStyle(Color(red: 0.97, green: 0.96, blue: 0.93))
                                        .padding(.horizontal, 5).padding(.vertical, 1)
                                        .background(Color.black.opacity(0.72), in: Capsule())
                                        .padding(4)
                                }
                            }
                        } else if let figure = story.numbers?.first {
                            VStack(alignment: .trailing, spacing: 2) {
                                Text(figure.value)
                                    .font(.custom(Bauspiel.Typography.labelFace, size: 17))
                                    .monospacedDigit()
                                    .foregroundStyle(Bauspiel.Palette.ink)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.6)
                                Text(figure.label)
                                    .bauspiel(Bauspiel.Typography.meta)
                                    .foregroundStyle(Bauspiel.Palette.grey)
                                    .lineLimit(2)
                                    .multilineTextAlignment(.trailing)
                            }
                            .frame(maxWidth: 96, alignment: .trailing)
                            .padding(8)
                            .background(Bauspiel.Palette.page, in: RoundedRectangle(cornerRadius: Bauspiel.Radius.block, style: .continuous))
                        }
                    }

                    if !story.summary.isEmpty {
                        Text(story.summary)
                            .bauspiel(Bauspiel.Typography.note)
                            .foregroundStyle(Bauspiel.Palette.ink2)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                    }

                    if let view = story.view, !view.isEmpty {
                        BauspielTakeCard(text: view, surface: Bauspiel.Palette.page, limit: 3, compact: true)
                    }
                }
                .padding(14)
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
