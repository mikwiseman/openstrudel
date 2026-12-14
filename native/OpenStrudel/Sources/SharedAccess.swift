import SwiftUI

struct PeopleView: View {
    @EnvironmentObject private var client: HomeClient
    @Environment(\.dismiss) private var dismiss
    @State private var options: SharingOptions?
    @State private var problem: String?
    @State private var editing = false
    @State private var person: SharingOptions.Person?

    var body: some View {
        NavigationStack {
            Group {
                if let options {
                    List {
                        Section {
                            Button {
                                person = nil
                                editing = true
                            } label: { Label(L("Add a person"), systemImage: "person.badge.plus") }
                            .accessibilityIdentifier("addPerson")
                            ForEach(options.members) { member in
                                Button {
                                    person = member
                                    editing = true
                                } label: {
                                    VStack(alignment: .leading, spacing: 5) {
                                        Text(member.email).wai(WAI.Typography.body)
                                        let scope = options.selection(projects: Set(member.projects), news: Set(member.news))
                                        if !scope.isEmpty {
                                            Text(scope).wai(WAI.Typography.caption).lineLimit(2)
                                        }
                                        Text(member.devices == 0 ? L("Waiting for sign-in") : L("Signed in"))
                                            .wai(WAI.Typography.caption).foregroundStyle(WAI.Palette.ink2)
                                    }
                                }
                            }
                        } header: {
                            Text(client.displayName)
                        } footer: {
                            Text(L("People sign in with their own email. Only the items you choose here are visible."))
                        }
                    }
                    .refreshable { await load() }
                    .navigationDestination(isPresented: $editing) {
                        ShareSelection(options: options, person: person) { self.options = $0 }
                    }
                } else if let problem {
                    ContentUnavailableView {
                        Label(L("Couldn’t load access"), systemImage: "person.crop.circle.badge.exclamationmark")
                    } description: { Text(problem) } actions: {
                        Button(L("Повторить")) { Task { await load() } }
                    }
                } else { ProgressView() }
            }
            .navigationTitle(L("People"))
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(L("Готово")) { dismiss() } } }
            .task { await load() }
        }
        #if os(macOS)
        .frame(minWidth: 480, minHeight: 540)
        #endif
    }

    private func load() async {
        do { options = try await client.management("/v1/mobile/members") }
        catch { problem = error.localizedDescription }
    }
}

private struct ShareSelection: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var client: HomeClient
    let options: SharingOptions
    let person: SharingOptions.Person?
    let saved: (SharingOptions) -> Void
    @State private var email = ""
    @State private var news = Set<String>()
    @State private var projects = Set<String>()
    @State private var query = ""
    @State private var busy = false
    @State private var problem: String?
    @State private var confirmRemoval = false

    private var filtered: [SharingOptions.Choice] {
        options.projectChoices(selected: Set(person?.projects ?? []), query: query)
    }
    private var address: String { email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
    private var valid: Bool {
        guard !busy, PendingEmailSignIn.validAddress(address), !news.isEmpty || !projects.isEmpty else { return false }
        guard let person else { return true }
        return news != Set(person.news) || projects != Set(person.projects)
    }

    var body: some View {
        List {
            Section {
                TextField(L("Email address"), text: $email)
                    #if os(iOS)
                    .textInputAutocapitalization(.never).keyboardType(.emailAddress).textContentType(.emailAddress)
                    #endif
                    .autocorrectionDisabled().disabled(person != nil)
                    .accessibilityIdentifier("memberEmail")
            } header: { Text(client.displayName) } footer: {
                Text(L("Read only. Chats, files, payments and deployment controls stay private."))
            }
            if !options.news.isEmpty {
                Section(L("Published news")) {
                    ForEach(options.news) { item in choice(item, in: $news) }
                }
            }
            if let person {
                Section {
                    Button(L("Remove access"), role: .destructive) { confirmRemoval = true }
                        .confirmationDialog(L("Remove access for \(person.email) on every device?"), isPresented: $confirmRemoval, titleVisibility: .visible) {
                            Button(L("Remove access"), role: .destructive) { save(remove: person.id) }
                        }
                }
            }
            if !options.projects.isEmpty {
                Section(L("Project status")) {
                    TextField(L("Find a project"), text: $query).autocorrectionDisabled()
                    ForEach(filtered) { item in choice(item, in: $projects) }
                }
            }
        }
        .navigationTitle(person == nil ? L("Add a person") : L("Edit access"))
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(L("Сохранить")) { save() }.disabled(!valid).accessibilityIdentifier("savePerson")
            }
        }
        .safeAreaInset(edge: .bottom) {
            VStack(alignment: .leading, spacing: 6) {
                if let problem { Text(problem).foregroundStyle(AppTheme.warning) }
                Text(L("Selected • \(news.count + projects.count)")).wai(WAI.Typography.chip)
                if !projects.isEmpty || !news.isEmpty {
                    Text(options.selection(projects: projects, news: news)).lineLimit(3).wai(WAI.Typography.caption)
                }
            }.frame(maxWidth: .infinity, alignment: .leading).padding().background(.bar)
        }
        .onAppear {
            if let person { email = person.email; projects = Set(person.projects); news = Set(person.news) }
        }
    }

    private func choice(_ item: SharingOptions.Choice, in selection: Binding<Set<String>>) -> some View {
        Button {
            if !selection.wrappedValue.insert(item.id).inserted { selection.wrappedValue.remove(item.id) }
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text(item.name).wai(WAI.Typography.body)
                    if let repo = item.repo { Text(repo).wai(WAI.Typography.caption).foregroundStyle(WAI.Palette.ink2) }
                }
                Spacer()
                Image(systemName: selection.wrappedValue.contains(item.id) ? "checkmark.circle.fill" : "circle")
            }.frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selection.wrappedValue.contains(item.id) ? .isSelected : [])
    }

    private func save(remove: String? = nil) {
        guard !busy else { return }
        if person == nil && options.members.contains(where: { $0.email == address }) {
            problem = L("This person already has access. Edit their entry in People.")
            return
        }
        busy = true
        Task {
            defer { busy = false }
            do {
                var payload: [String: Any] = ["email": address, "projects": projects.sorted(), "news": news.sorted()]
                if let revision = options.revision { payload["revision"] = revision }
                let result: SharingOptions = try await client.management("/v1/mobile/members" + (remove.map { "/" + $0 } ?? ""),
                    method: remove == nil ? "POST" : "DELETE", payload: remove == nil ? payload : nil)
                saved(result)
                dismiss()
            } catch { problem = error.localizedDescription }
        }
    }
}

private struct SharedProjectRow: View {
    let project: SharedFeed.Project
    @EnvironmentObject private var client: HomeClient
    @State private var checks: ProjectCheckStatus?

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text(project.name).wai(WAI.Typography.h2)
            if let checks, let title = checks.label {
                HStack(spacing: 7) {
                    ProjectCheckSign(state: checks.state)
                    Text(title).wai(WAI.Typography.chip)
                }
            }
            if let state = project.state {
                VStack(alignment: .leading, spacing: 3) {
                    Text(L("Last run · \(ProjectRun.label(for: state))")).wai(WAI.Typography.body)
                    if let date = project.updatedAt.flatMap(HomeActivity.date) {
                        Text(date.formatted(date: .abbreviated, time: .shortened)).wai(WAI.Typography.caption)
                    }
                }
                .foregroundStyle(WAI.Palette.ink2)
            } else if checks?.label == nil {
                Text(L("No runs yet")).wai(WAI.Typography.body)
            }
        }
        .accessibilityElement(children: .combine)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .background(WAI.Palette.paper, in: RoundedRectangle(cornerRadius: WAI.Radius.l))
        .task(id: project.id) {
            // Only visible rows ask for a status. An older Home still supplies run history.
            while !Task.isCancelled {
                let current: ProjectCheckStatus? = try? await client.management("/v1/shared/projects/\(project.id)/checks")
                guard !Task.isCancelled else { return }
                checks = current
                try? await Task.sleep(for: .seconds(300))
            }
        }
    }
}

/// Read-only sessions have no general Home API. Their data lives only in this view.
struct SharedHomeView: View {
    @EnvironmentObject private var client: HomeClient
    @EnvironmentObject private var library: DeviceLibrary
    @Environment(\.scenePhase) private var phase
    @State private var feed: SharedFeed?
    @State private var query = ""
    @State private var problem: String?
    @State private var opened: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 22) {
                    VStack(alignment: .leading, spacing: 6) {
                        Label(L("Read only"), systemImage: "eye")
                            .wai(WAI.Typography.chip).foregroundStyle(WAI.Palette.ink2)
                        if library.hasOtherDevices { HomeSwitcher(title: true) }
                        else { Text(client.displayName).wai(WAI.Typography.display).accessibilityAddTraits(.isHeader) }
                    }
                    if let feed {
                        if feed.projects.isEmpty && feed.stories.isEmpty {
                            Text(L("No shared updates yet")).wai(WAI.Typography.body)
                        }
                        if !feed.projects.isEmpty {
                            Text(L("Project status")).wai(WAI.Typography.h3).accessibilityAddTraits(.isHeader)
                            ForEach(feed.projects) { project in
                                SharedProjectRow(project: project)
                            }
                        }
                        if !feed.stories.isEmpty {
                            Text(L("Published news")).wai(WAI.Typography.h3).accessibilityAddTraits(.isHeader)
                            WAISearchField(query: $query, prompt: L("Search news"), identifier: "newsSearchField")
                            let matches = feed.news(matching: query)
                            if matches.isEmpty {
                                Text(L("Ничего не найдено")).wai(WAI.Typography.body).foregroundStyle(WAI.Palette.ink2)
                            }
                            ForEach(matches) { story in
                                DisclosureGroup(isExpanded: Binding(get: { opened == story.id }, set: { opened = $0 ? story.id : nil })) {
                                    Text(story.body).wai(WAI.Typography.body).padding(.top, 8)
                                } label: {
                                    VStack(alignment: .leading, spacing: 8) {
                                        Text(story.section).wai(WAI.Typography.chip).foregroundStyle(WAI.Palette.adultInk)
                                        Text(story.title).wai(WAI.Typography.h2)
                                        if opened != story.id { Text(story.summary).wai(WAI.Typography.body) }
                                    }
                                }
                                Divider()
                            }
                        }
                    } else if let problem {
                        Text(problem).wai(WAI.Typography.body)
                        Button(L("Повторить")) { Task { await refresh() } }.buttonStyle(.waiPrimaryCompact)
                    } else { ProgressView() }
                }
                .foregroundStyle(WAI.Palette.ink)
                .frame(maxWidth: 700, alignment: .leading)
                .padding(22)
            }
            .background(WAI.Palette.canvas)
            .navigationTitle(L("Shared with you"))
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                Button(L("Sign out")) { Task { await library.removeConnection(client) } }
            }
            .refreshable { await refresh() }
            .task(id: phase) {
                guard phase == .active else { feed = nil; return }
                while !Task.isCancelled {
                    await refresh()
                    try? await Task.sleep(for: .seconds(30))
                }
            }
        }
    }

    private func refresh() async {
        do {
            let result: SharedFeed = try await client.management("/v1/shared")
            guard !Task.isCancelled, phase == .active else { return }
            feed = result
            problem = nil
        } catch {
            guard !Task.isCancelled else { return }
            feed = nil
            if case HomeClientError.authenticationExpired = error {
                problem = L("Access changed")
                await client.load(quiet: true)
            } else {
                problem = L("Check your connection and try again.")
            }
        }
    }
}
