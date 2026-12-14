import Foundation
import Testing

@MainActor
@Suite("Employee project settings") struct ProjectSettingsTests {
    private let target = EmployeeProjectTarget(connectionID: "connection", homeID: "home", deviceID: "device", employeeID: "employee")
    private let project = DevelopmentProject(id: "project", name: "Source", path: "/source/repo", enabled: true, revision: 1)
    private func catalog() -> DevelopmentProjects { DevelopmentProjects(revision: 4, projects: [project], bindings: [:]) }

    @Test func everyRequestRetainsItsExactEmployeeAndDevice() throws {
        let scope = EmployeeProjectTarget(connectionID: "connection", homeID: "home", deviceID: "device/with?query", employeeID: "employee/with?query")
        let catalog = try #require(URLComponents(string: scope.catalogPath))
        let binding = try #require(URLComponents(string: scope.bindingPath))
        #expect(catalog.path == "/v1/settings/projects")
        #expect(binding.percentEncodedPath == "/v1/profiles/employee%2Fwith%3Fquery/project")
        #expect(catalog.queryItems == [URLQueryItem(name: "deviceId", value: scope.deviceID)])
        #expect(binding.queryItems == catalog.queryItems)
    }

    @Test func anExistingChoiceRequiresTheExactRevisionAndConfirmedBinding() async {
        let model = ProjectSettingsModel()
        await model.load(target: target, current: { true }) { catalog() }
        model.selection = project.id
        var writes = 0
        await model.connect(current: { true }) { revision, id in
            writes += 1; #expect(revision == 4 && id == project.id)
            return ProjectBinding(saved: true, revision: 5, employeeId: target.employeeID, projectId: id)
        }
        #expect(writes == 1 && model.saved && !model.changed)
        #expect(model.catalog?.revision == 5 && model.original == project.id)
        await model.connect(current: { true }) { _, _ in Issue.record("An unchanged selection must not write"); throw ProjectSettingsError.unconfirmed }
        model.selection = ""
        await model.connect(current: { true }) { revision, id in
            #expect(revision == 5 && id == nil)
            return ProjectBinding(saved: true, revision: 6, employeeId: target.employeeID, projectId: nil)
        }
        #expect(model.original.isEmpty && model.saved)
    }

    @Test func anUnconfirmedWriteRequiresReloadAndIsNeverAutomaticallyRepeated() async {
        let model = ProjectSettingsModel()
        await model.load(target: target, current: { true }) { catalog() }
        model.selection = project.id
        var writes = 0
        let send: (Int, String?) async throws -> ProjectBinding = { revision, id in
            writes += 1
            return ProjectBinding(saved: true, revision: revision + 1, employeeId: "different-employee", projectId: id)
        }
        await model.connect(current: { true }, bind: send)
        #expect(!model.saved && model.catalog == nil && model.error != nil)
        await model.connect(current: { true }, bind: send)
        #expect(writes == 1)
    }

    @Test func registrationAndBindingHaveSeparateReceipts() async {
        let model = ProjectSettingsModel()
        await model.load(target: target, current: { true }) { catalog() }
        let added = DevelopmentProject(id: "added", name: "New", path: "/source/new", enabled: true, revision: 1)
        var steps: [String] = []
        await model.registerAndConnect(name: added.name, path: added.path, current: { true }, register: { revision, name, path in
            steps.append("register"); #expect(revision == 4 && name == added.name && path == added.path)
            return ProjectRegistration(saved: true, revision: 5, project: added)
        }, bind: { revision, id in
            steps.append("bind"); #expect(revision == 5 && id == added.id)
            #expect(model.registeredButUnbound == added && !model.saved)
            return ProjectBinding(saved: true, revision: 6, employeeId: target.employeeID, projectId: id)
        })
        #expect(steps == ["register", "bind"])
        #expect(model.saved && model.original == added.id && model.registeredButUnbound == nil)
    }

    @Test func anUncertainBindingKeepsOnlyTheRegistrationReceiptUntilReload() async {
        let model = ProjectSettingsModel()
        await model.load(target: target, current: { true }) { catalog() }
        await model.registerAndConnect(name: project.name, path: project.path, current: { true }, register: { _, _, _ in
            ProjectRegistration(saved: true, revision: 5, project: project)
        }, bind: { _, _ in throw URLError(.networkConnectionLost) })
        #expect(model.registeredButUnbound == project && !model.saved && model.catalog == nil)
        // Read the actual Home state; the previous POST is not repeated.
        await model.load(target: target, current: { true }) { DevelopmentProjects(revision: 6, projects: [project], bindings: [target.employeeID: project.id]) }
        #expect(model.original == project.id && model.registeredButUnbound == nil)
    }

    @Test func aChangedTargetOrOwnerRefusalCannotBindOrKeepPrivateRegistrationData() async {
        let model = ProjectSettingsModel()
        await model.load(target: target, current: { true }) { catalog() }
        var current = true, binds = 0
        await model.registerAndConnect(name: project.name, path: project.path, current: { current }, register: { _, _, _ in
            current = false
            return ProjectRegistration(saved: true, revision: 5, project: project)
        }, bind: { _, _ in binds += 1; throw ProjectSettingsError.unconfirmed })
        #expect(binds == 0 && model.catalog == nil && model.registeredButUnbound == nil)
        await model.load(target: target, current: { true }) { catalog() }
        await model.registerAndConnect(name: project.name, path: project.path, current: { true }, register: { _, _, _ in
            ProjectRegistration(saved: true, revision: 5, project: project)
        }, bind: { _, _ in throw ProjectSettingsError.ownerOnly })
        #expect(model.catalog == nil && model.registeredButUnbound == nil && !model.saved)
    }

    @Test func aLateCatalogCannotReplaceAnotherDeviceAndAPausedProjectCannotBeConnected() async {
        let model = ProjectSettingsModel(), old = catalog()
        var pending: CheckedContinuation<DevelopmentProjects, Error>?
        let reading = Task { await model.load(target: target, current: { true }) { try await withCheckedThrowingContinuation { pending = $0 } } }
        while pending == nil { await Task.yield() }
        let other = EmployeeProjectTarget(connectionID: "connection", homeID: "home", deviceID: "other", employeeID: "employee")
        let paused = DevelopmentProject(id: "paused", name: "Paused", path: "/other/repo", enabled: false, revision: 1)
        await model.load(target: other, current: { true }) { DevelopmentProjects(revision: 9, projects: [paused], bindings: [:]) }
        pending!.resume(returning: old); await reading.value
        #expect(model.target == other && model.catalog?.revision == 9)
        model.selection = paused.id
        await model.connect(current: { true }) { _, _ in Issue.record("A disabled project must not be bound"); throw ProjectSettingsError.unconfirmed }
        #expect(!model.saved && model.catalog?.revision == 9)
    }
}

extension ProjectSettingsTests {
    @Test func aServerRecognizerWorksWithoutAnElevenLabsKey() throws {
        let data = Data(#"{"provider":"local","connected":false,"transcription":"server","voices":[],"canManage":true}"#.utf8)
        let settings = try JSONDecoder().decode(SpeechSettings.self, from: data)
        #expect(settings.usesHomeDictation && settings.canDictate)
    }

    @Test func aCompletedCheckWithoutADeploymentCannotRollBack() {
        let run = ProjectRun(id: "run", proposalId: "plan", proposalVersion: 1, appId: "demo", repo: "org/demo",
                             provider: "codex", targets: ["home"], state: "completed", detail: "No changes",
                             createdAt: "2026-12-09", updatedAt: "2026-12-09")
        #expect(!run.canRollback)
        #expect(run.localizedState == L("Выполнено"))
    }

    @Test func aReleaseShowsTheReviewedCommitAndRollbackShowsTheMergeOnTheRightHome() {
        let run = ProjectRun(id: "run", proposalId: "plan", proposalVersion: 1, appId: "studio", repo: "org/studio",
                             provider: "codex", targets: ["website"], state: "completed", detail: "Published",
                             commitSha: "0123456789", mergedSha: "abcdef0123", createdAt: "2026-12-09", updatedAt: "2026-12-09")
        #expect(run.releaseSummary(home: "Work") == "Work · org/studio · website · 0123456")
        #expect(run.releaseSummary(home: "Work", rollback: true) == "Work · org/studio · website · abcdef0")
    }

    @Test func aChangedWorkerAccountExplainsTheNextStep() {
        let run = ProjectRun(id: "run", proposalId: "plan", proposalVersion: 1, appId: "demo", repo: "org/demo",
                             provider: "codex", targets: ["home"], state: "failed",
                             detail: "Project worker: file:///opt/wolf-tools/account.mjs:25\nError: The worker subscription has changed.",
                             createdAt: "2026-12-09", updatedAt: "2026-12-09")
        #expect(run.summary == L("The build account changed. Check the account on the build server and try again."))
    }

    @Test func anUnstartedBuildHasNoRollbackOrStackTraceInItsSummary() {
        let run = ProjectRun(id: "run", proposalId: "plan", proposalVersion: 1, appId: "demo", repo: "org/demo",
                             provider: "codex", targets: ["home"], state: "failed",
                             detail: "Project worker: file:///opt/wolf-tools/account.mjs:25\nError: Sign in with ChatGPT on the build server.",
                             createdAt: "2026-12-09", updatedAt: "2026-12-09")
        #expect(!run.canRollback)
        #expect(!run.summary.contains("file:"))
        #expect(run.summary == L("The build server was signed out during this run."))
        #expect(!run.summary.isEmpty)
    }
}

@MainActor struct CompanionProjectTests {
    @Test func aRunningBuildDoesNotHideAnotherReleaseWaitingForReview() {
        func run(_ state: String) -> ProjectRun {
            ProjectRun(id: state, proposalId: "plan", proposalVersion: 1, appId: "studio", repo: "org/studio",
                       provider: "codex", targets: ["website"], state: state, detail: "Updating",
                       createdAt: "2026-12-09", updatedAt: "2026-12-09")
        }
        let current = run("coding"), waiting = run("awaiting_ship")
        let studio = ProjectSummary(id: "studio", name: "Studio", repo: "org/studio", defaultBranch: "main", source: "manual",
            allowedProviders: ["codex"], targets: [.init(name: "website", kind: "pages")], environments: .init(),
            pendingProposals: [], activeRun: current, recentRuns: [current, waiting])
        #expect(studio.needsAttention)
        #expect(studio.isRunning)
        let reviewing = ProjectSummary(id: "studio", name: "Studio", repo: "org/studio", defaultBranch: "main", source: "manual",
            allowedProviders: ["codex"], targets: [], environments: .init(), pendingProposals: [], activeRun: waiting, recentRuns: [waiting, current])
        #expect(reviewing.needsAttention)
        #expect(reviewing.isRunning)
        let wolf = HomeProject(homeID: "work", homeName: "Wolf Wolf", project: studio)
        let personal = HomeProject(homeID: "personal", homeName: "WaiClaw", project: reviewing)
        #expect(HomeProject.list([personal, wolf], filter: .waiting, query: "  WOLF studio pages  ") == [wolf])
        #expect(HomeProject.list([personal, wolf], filter: .running, query: "wai") == [personal])
        #expect(HomeProject.list([personal, wolf], filter: .running, query: "other").isEmpty)
    }

    @Test func aProjectDraftSurvivesDismissalAndDoesNotCrossHomesOrProjects() throws {
        let suite = "OpenStrudel.project-draft." + UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let library = DeviceLibrary(defaults: defaults, clientFactory: { id in
            HomeClient(defaults: defaults, connectionID: id, credentialReader: { _, _ in nil }, credentialWriter: { _, _ in })
        })
        defaults.set("Review the preview", forKey: "openstrudel.projectDraft.work.studio")
        #expect(library.projectDraft(home: "work", project: "studio", repository: "org/site") == "Review the preview")
        #expect(library.projectDraft(home: "work", project: "studio", repository: "org/another").isEmpty)
        library.saveProjectDraft("A different change", home: "work", project: "studio", repository: "org/another")
        #expect(library.projectDraft(home: "work", project: "studio", repository: "ORG/Site") == "Review the preview")
        #expect(library.projectDraft(home: "private", project: "studio", repository: "org/site").isEmpty)
        #expect(library.projectDraft(home: "work", project: "app", repository: "org/site").isEmpty)
        library.finishProjectDraft("Earlier request", home: "work", project: "studio", repository: "org/site")
        #expect(library.projectDraft(home: "work", project: "studio", repository: "org/site") == "Review the preview")
        library.finishProjectDraft("Review the preview", home: "work", project: "studio", repository: "org/site")
        #expect(library.projectDraft(home: "work", project: "studio", repository: "org/site").isEmpty)
        #expect(library.projectDraft(home: "work", project: "studio", repository: "org/another") == "A different change")
    }

    @Test func projectPickerKeepsBothHomesButOnlyOneAliasPerRepository() {
        func item(_ home: String, _ id: String, repo: String = "studio/repo") -> HomeProject {
            let project = ProjectSummary(id: id, name: id, repo: repo, defaultBranch: "main", source: "manual",
                allowedProviders: ["codex"], targets: [], environments: .init(), pendingProposals: [], activeRun: nil, recentRuns: [])
            return HomeProject(homeID: home, homeName: home, project: project)
        }
        let all = [item("Work", "app"), item("Work", "Alias", repo: "Studio/Repo"), item("Personal", "app")]
        #expect(HomeProject.choices(all, query: "").map(\.id) == ["Work:app", "Personal:app"])
        #expect(HomeProject.choices(all, query: "  personal  ").map(\.id) == ["Personal:app"])
        #expect(HomeProject.choices(all, query: "alias").map(\.id) == ["Work:Alias"])
    }
}

@Suite("Current project checks")
struct CurrentProjectTests {
    private let sha = String(repeating: "a", count: 40)
    private let url = "https://github.com/o/r/actions/runs/42"

    @Test func aSharedProjectNeedsOnlyTheCheckState() throws {
        let current = try JSONDecoder().decode(ProjectCheckStatus.self, from: Data(#"{"state":"passed"}"#.utf8))
        #expect(current.label == L("Checks passed"))
        #expect(ProjectCheckStatus(state: "unavailable").label == nil)
        #expect(ProjectCheckStatus(state: "internal").label == nil)
    }

    @Test func sharedNewsSearchFindsWordsAcrossFieldsWithoutLosingTheOriginalFeed() throws {
        let feed = try JSONDecoder().decode(SharedFeed.self, from: Data("""
        {"projects":[],"stories":[
          {"id":"a","title":"New model","summary":"Voice","body":"Now supports Greek","section":"Models"},
          {"id":"b","title":"Голос 5","summary":"Тест","body":"Сравнение с прошлой версией","section":"Research"}]}
        """.utf8))
        #expect(feed.news(matching: "  gReeK voice ").map(\.id) == ["a"])
        #expect(feed.news(matching: "research, ГОЛОС 5").map(\.id) == ["b"])
        #expect(feed.news(matching: "Greek 5").isEmpty)
        #expect(feed.news(matching: "").map(\.id) == ["a","b"])
    }

    @Test func onlyChecksForThisBranchAndRepositoryCanBeOpened() throws {
        func result(_ link: String, _ revision: String? = nil, _ state: String = "passed") -> ProjectChecks {
            ProjectChecks(repo: "o/r", branch: "main", sha: revision ?? sha, state: state, url: link)
        }
        let current = result(url)
        #expect(current.label == L("Checks passed"))
        #expect(current.link(repo: "o/r", branch: "main")?.absoluteString == url)
        #expect(current.link(repo: "o/r", branch: "test") == nil)
        #expect(current.link(repo: "other/r", branch: "main") == nil)
        for link in ["https://example.test/o/r/actions/runs/42", "https://github.com/o/r/actions/runs/42?redirect=x",
                     "https://github.com/other/r/actions/runs/42", "https://github.com/o/r/commit/wrong/checks"] {
            #expect(result(link).link(repo: "o/r", branch: "main") == nil)
        }
        #expect(result(url, "abc").link(repo: "o/r", branch: "main") == nil)
        #expect(result(url, nil, "unknown").link(repo: "o/r", branch: "main") == nil)
        let summary = "https://github.com/o/r/commit/" + sha + "/checks"
        #expect(result(summary, nil, "running").link(repo: "o/r", branch: "main")?.absoluteString == summary)
    }
}

@Suite("Share a Home")
struct PeopleChoicesTests {
    @Test func oneRowPerRepositoryPreservesTheExistingGrantAndMatchesEitherAlias() throws {
        let options = try JSONDecoder().decode(SharingOptions.self, from: Data("""
        {"revision":"v1","members":[],"news":[],"projects":[
          {"id":"source","name":"Source","repo":"example/studio"},
          {"id":"studio","name":"Studio","repo":"Example/Studio"},
          {"id":"two","name":"Second","repo":"example/other"}]}
        """.utf8))
        #expect(options.projectChoices(selected: [], query: "").map(\.id) == ["source", "two"])
        #expect(options.projectChoices(selected: ["studio"], query: "Source").map(\.id) == ["studio"])
        #expect(options.projectChoices(selected: ["two"], query: "").map(\.id) == ["two", "source"])
        #expect(options.projectChoices(selected: ["studio"], query: "  other ").map(\.id) == ["two"])
    }
}
