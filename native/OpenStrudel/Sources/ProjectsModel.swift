import Foundation
import Combine

// MARK: - Universal Project Engine Models (/v1/projects)

struct ProjectTargetSummary: Codable, Hashable, Identifiable {
    let name: String
    let kind: String
    var devUrl: String? = nil
    var prodUrl: String? = nil
    var previewUrl: String? = nil
    var testflightUrl: String? = nil

    var id: String { name }

    var targetLabel: String {
        if name.lowercased() == "macos" { return "macOS" }
        if name.lowercased() == "ios" { return kind == "xcode_cloud" ? "TestFlight" : "iOS" }
        if name.caseInsensitiveCompare(badgeLabel) == .orderedSame { return badgeLabel }
        return name + " · " + badgeLabel
    }

    var badgeLabel: String {
        switch kind {
        case "xcode_cloud": return "TestFlight"
        case "gh_actions": return name.capitalized
        case "openstrudel_update": return "Home"
        case "container_host": return "Dev+Prod"
        case "package": return name.capitalized
        case "vercel": return "Vercel"
        case "pages": return "Pages"
        case "pr_only": return "PR"
        default: return name.capitalized
        }
    }
}

struct ProjectEnvironments: Codable, Hashable {
    var devUrl: String? = nil
    var prodUrl: String? = nil
}

struct ProjectProposal: Codable, Hashable, Identifiable {
    let id: String
    let version: Int
    let appId: String
    let repo: String
    let conversationId: String
    let goal: String
    let targets: [String]
    let provider: String
    let status: String
    var cardId: String? = nil
    let createdAt: String
    let updatedAt: String
}

struct ProjectJobEvent: Codable, Hashable, Identifiable {
    let phase: String
    let message: String
    let at: String
    var id: String { at + ":" + phase + ":" + String(message.prefix(24)) }
}

struct ProjectArtifact: Codable, Hashable, Identifiable {
    let name: String
    let url: String
    var sha256: String? = nil
    var size: Int? = nil
    var id: String { url }
}

struct ProjectRun: Codable, Hashable, Identifiable {
    let id: String
    let proposalId: String
    let proposalVersion: Int
    let appId: String
    let repo: String
    let provider: String
    let targets: [String]
    let state: String
    let detail: String
    var baseSha: String? = nil
    var commitSha: String? = nil
    var mergedSha: String? = nil
    var branch: String? = nil
    var pullNumber: Int? = nil
    var pullUrl: String? = nil
    var diffSummary: String? = nil
    var filesChanged: [String] = []
    var checksOutput: String? = nil
    var previewUrl: String? = nil
    var prodUrl: String? = nil
    var artifacts: [ProjectArtifact] = []
    var previousRevision: String? = nil
    var cardId: String? = nil
    var events: [ProjectJobEvent] = []
    let createdAt: String
    let updatedAt: String

    var isActive: Bool {
        !["completed", "failed", "rolled_back"].contains(state)
    }

    var isWaitingForShip: Bool { state == "awaiting_ship" }

    func releaseSummary(home: String, rollback: Bool = false) -> String {
        let revision = rollback ? mergedSha ?? commitSha : commitSha
        return [home, repo, targets.joined(separator: ", "), revision.map { String($0.prefix(7)) }]
            .compactMap { $0 }.joined(separator: " · ")
    }

    var canRollback: Bool {
        previousRevision?.isEmpty == false && ["completed", "dispatched", "failed"].contains(state)
    }

    var summary: String {
        guard state == "failed" else { return detail }
        if detail.contains("The worker subscription has changed") || detail.contains("The release subscription changed") {
            return L("The build account changed. Check the account on the build server and try again.")
        }
        if detail.contains("Sign in with ChatGPT on the build server") {
            return L("The build server was signed out during this run.")
        }
        if detail.contains("not authorized") { return L("This account needs project access.") }
        if detail.contains("file:///") || detail.contains("\n    at ") || detail.count > 240 {
            return L("The build stopped. Open the log for details.")
        }
        return detail
    }

    var localizedState: String { Self.label(for: state) }

    static func label(for state: String) -> String {
        switch state {
        case "queued": return L("В очереди")
        case "cloning": return L("Checking out source")
        case "coding": return L("Writing code")
        case "verifying": return L("Running checks")
        case "pr_opened": return L("Pull request open")
        case "preview_deploying": return L("Deploying preview")
        case "awaiting_ship": return L("Ready for review")
        case "shipping": return L("Deploying")
        case "dispatched": return L("Build started")
        case "completed": return L("Выполнено")
        case "failed": return L("Build failed")
        case "rolled_back": return L("Rolled back")
        default: return state
        }
    }
}

/// The only field a shared project needs from the checks service.
struct ProjectCheckStatus: Decodable, Equatable {
    let state: String

    var label: String? {
        switch state {
        case "passed": L("Checks passed")
        case "failed": L("Checks failed")
        case "running": L("Checks running")
        case "incomplete": L("Checks incomplete")
        case "none": L("No checks for this commit")
        default: nil
        }
    }
}

/// GitHub's push checks for the selected branch. These are independent of Home releases.
struct ProjectChecks: Decodable, Equatable {
    let repo: String
    let branch: String
    let sha: String?
    let state: String
    let url: String?

    var label: String? { ProjectCheckStatus(state: state).label }

    func link(repo: String, branch: String) -> URL? {
        guard self.repo == repo, self.branch == branch, label != nil,
              let sha, sha.range(of: "^[0-9a-f]{40}$", options: .regularExpression) != nil,
              let url, repo.range(of: "^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$", options: .regularExpression) != nil else { return nil }
        let base = "https://github.com/" + repo
        let prefix = base + "/actions/runs/"
        let isRun = url.hasPrefix(prefix) && String(url.dropFirst(prefix.count)).range(of: "^[1-9][0-9]*$", options: .regularExpression) != nil
        guard isRun || url == base + "/commit/" + sha + "/checks" else { return nil }
        return URL(string: url)
    }
}

struct ProjectSummary: Codable, Hashable, Identifiable {
    let id: String
    let name: String
    let repo: String
    let defaultBranch: String
    let source: String
    let allowedProviders: [String]
    let targets: [ProjectTargetSummary]
    let environments: ProjectEnvironments
    let pendingProposals: [ProjectProposal]
    let activeRun: ProjectRun?
    let recentRuns: [ProjectRun]

    var needsAttention: Bool {
        !pendingProposals.isEmpty || activeRun?.isWaitingForShip == true
    }

    var isRunning: Bool {
        guard let activeRun else { return false }
        return activeRun.isActive && !activeRun.isWaitingForShip
    }
}

struct ProjectsOverview: Codable {
    let apps: [ProjectSummary]
    let proposals: [ProjectProposal]
    let runs: [ProjectRun]
}

struct ProjectProposalEnvelope: Codable {
    let proposal: ProjectProposal
}

struct ProjectDecisionEnvelope: Codable {
    let status: String
    var job: ProjectRun? = nil
    var proposal: ProjectProposal? = nil
}

struct ProjectRunEnvelope: Codable {
    let run: ProjectRun
}

/// Identifies a project on a specific connected Home.
struct HomeProject: Identifiable, Hashable {
    let homeID: String
    let homeName: String
    let project: ProjectSummary
    var id: String { homeID + ":" + project.id }

    // Match aliases before grouping. The same repository on two Homes is two independent choices.
    static func choices(_ items: [HomeProject], query: String = "") -> [HomeProject] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let matching = term.isEmpty ? items : items.filter { item in
            [item.homeName, item.project.name, item.project.id, item.project.repo]
                .contains { $0.localizedCaseInsensitiveContains(term) }
        }
        let ordered = matching.filter { $0.project.needsAttention || $0.project.isRunning }
            + matching.filter { !$0.project.recentRuns.isEmpty } + matching
        var seen = Set<String>()
        return ordered.filter { seen.insert($0.homeID + ":" + $0.project.repo.lowercased()).inserted }
    }
}

struct SharedFeed: Decodable {
    struct Project: Decodable, Identifiable { let id, name: String; let state, updatedAt: String? }
    struct Story: Decodable, Identifiable { let id, title, summary, body, section: String }
    let projects: [Project]
    let stories: [Story]

    func news(matching query: String) -> [Story] {
        let words = NewsDesk.searchWords(query)
        guard !words.isEmpty else { return stories }
        return stories.filter { story in
            let text = [story.title, story.summary, story.section, story.body].joined(separator: " ").lowercased()
            return words.allSatisfy { text.contains($0) }
        }
    }
}

/// The owner edits grants for one Home. A device never supplies its own scope.
struct SharingOptions: Decodable {
    struct Choice: Decodable, Identifiable {
        let id, name: String
        let repo: String?
    }
    struct Person: Decodable, Identifiable {
        let id, email: String
        let news, projects: [String]
        let devices: Int
    }
    let news, projects: [Choice]
    let members: [Person]
    let revision: String?

    /// Prefer the granted entry if a repository also appears under a different name.
    func projectChoices(selected: Set<String>, query: String) -> [Choice] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        func key(_ item: Choice) -> String { item.repo?.lowercased() ?? item.id }
        let matches = Set(projects.filter { item in
            term.isEmpty || [item.name, item.id, item.repo ?? ""].contains { $0.localizedCaseInsensitiveContains(term) }
        }.map(key))
        let ordered = projects.filter { selected.contains($0.id) } + projects
        var seen = Set<String>()
        return ordered.filter { matches.contains(key($0)) && seen.insert(key($0)).inserted }
    }

    func selection(projects ids: Set<String>, news desks: Set<String>) -> String {
        (news.filter { desks.contains($0.id) } + projects.filter { ids.contains($0.id) })
            .map(\.name).joined(separator: " · ")
    }
}

// MARK: - HomeClient Project API

extension HomeClient {
    func readProjects() async throws -> ProjectsOverview {
        try await management("/v1/projects")
    }

    func proposeProjectChange(
        appId: String,
        goal: String,
        targets: [String],
        provider: String
    ) async throws -> ProjectProposalEnvelope {
        let payload: [String: Any] = [
            "goal": goal,
            "targets": targets,
            "provider": provider,
        ]
        return try await management("/v1/projects/\(appId)/propose", method: "POST", payload: payload)
    }

    func decideProjectProposal(
        id: String,
        version: Int,
        action: String,
        goal: String? = nil,
        targets: [String]? = nil,
        provider: String? = nil
    ) async throws -> ProjectDecisionEnvelope {
        var payload: [String: Any] = ["version": version, "action": action]
        if let goal { payload["goal"] = goal }
        if let targets { payload["targets"] = targets }
        if let provider { payload["provider"] = provider }
        return try await management("/v1/projects/proposals/\(id)/decide", method: "POST", payload: payload)
    }

    func readProjectRun(id: String) async throws -> ProjectRun {
        let envelope: ProjectRunEnvelope = try await management("/v1/projects/runs/\(id)")
        return envelope.run
    }

    func shipProjectRun(id: String) async throws -> ProjectRun {
        let envelope: ProjectRunEnvelope = try await management("/v1/projects/runs/\(id)/ship", method: "POST", payload: [:])
        return envelope.run
    }

    func rollbackProjectRun(id: String, reason: String) async throws -> ProjectRun {
        let envelope: ProjectRunEnvelope = try await management("/v1/projects/runs/\(id)/rollback", method: "POST", payload: ["reason": reason])
        return envelope.run
    }
}

// MARK: - Observable Projects Store

@MainActor
final class ProjectsModel: ObservableObject {
    @Published private(set) var items: [HomeProject] = []
    @Published private(set) var loading = false
    @Published private(set) var loaded = false
    @Published private(set) var busyIDs: Set<String> = []
    @Published var errorMessage: String?

    var attentionCount: Int {
        items.reduce(0) { sum, item in
            sum + item.project.pendingProposals.count + (item.project.activeRun?.isWaitingForShip == true ? 1 : 0)
        }
    }

    var activeBuildCount: Int {
        items.filter { $0.project.isRunning }.count
    }

    var hasActiveWork: Bool {
        activeBuildCount > 0 || items.contains { $0.project.activeRun?.isActive == true }
    }

    func refresh(_ homes: [HomeClient], quiet: Bool = true) async {
        if !quiet { loading = true }
        defer { loading = false; loaded = true }
        var collected: [HomeProject] = []
        var firstError: String?
        for home in homes where home.health != nil && !home.homeUnreachable && !home.isSignedOut {
            do {
                let overview = try await home.readProjects()
                for app in overview.apps {
                    collected.append(HomeProject(homeID: home.id, homeName: home.displayName, project: app))
                }
            } catch {
                // Older Homes or non-owner devices simply have no Projects catalog.
                if case HomeClientError.refused = error { continue }
                if firstError == nil && !quiet { firstError = error.localizedDescription }
            }
        }
        if items != collected { items = collected }
        if !collected.isEmpty { errorMessage = nil }
        else if let firstError { errorMessage = firstError }
    }

    func propose(
        on home: HomeClient,
        appId: String,
        goal: String,
        targets: [String],
        provider: String,
        allHomes: [HomeClient]
    ) async throws -> ProjectProposal {
        let key = "propose:" + appId
        busyIDs.insert(key)
        defer { busyIDs.remove(key) }
        let env = try await home.proposeProjectChange(appId: appId, goal: goal, targets: targets, provider: provider)
        await refresh(allHomes, quiet: true)
        return env.proposal
    }

    func decide(
        on home: HomeClient,
        proposal: ProjectProposal,
        action: String,
        allHomes: [HomeClient]
    ) async {
        busyIDs.insert(proposal.id)
        defer { busyIDs.remove(proposal.id) }
        do {
            _ = try await home.decideProjectProposal(id: proposal.id, version: proposal.version, action: action)
            errorMessage = nil
            await refresh(allHomes, quiet: true)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func ship(on home: HomeClient, run: ProjectRun, allHomes: [HomeClient]) async {
        busyIDs.insert(run.id)
        defer { busyIDs.remove(run.id) }
        do {
            _ = try await home.shipProjectRun(id: run.id)
            errorMessage = nil
            await refresh(allHomes, quiet: true)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func rollback(on home: HomeClient, run: ProjectRun, reason: String, allHomes: [HomeClient]) async {
        busyIDs.insert(run.id)
        defer { busyIDs.remove(run.id) }
        do {
            _ = try await home.rollbackProjectRun(id: run.id, reason: reason)
            errorMessage = nil
            await refresh(allHomes, quiet: true)
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
