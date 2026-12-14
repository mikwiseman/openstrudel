import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Store } from "./store.js";
import type { DynamicTool } from "./types.js";
import type { ServerShell } from "./server-shell.js";
import type { TelegramToolContext } from "./telegram-tools.js";
import type { Cards, ProjectCardAction } from "./cards.js";
import { projectWorker } from "./project-worker.js";
import { listInstalledRepositories, readProjectChecks, readWorkflowResult, type ProjectChecks } from "./github.js";

/**
 * Universal Prompt-to-Ship Project Engine (OpenStrudel Projects + Personal BBF Platform).
 *
 * One declarative registry + live auto-discovery across:
 *   - Explicit `apps.registry.v1` / `.data/apps.json`
 *   - Live `.data/aigid-testflight/config.json` (Xcode Cloud TestFlight)
 *   - Live `.data/project-worker/config.json` (releases, packages, source repos, BBF portfolio)
 *   - Installed GitHub App repositories (default `pr_only`)
 *
 * Every change runs through one durable SQLite lifecycle:
 *   Plan Card (app + Telegram) -> Ephemeral Zero-Secret Sandbox (Codex or Claude) ->
 *   Checks + Diff + Optional Dev/Preview URL -> Ship Card (for dual-env / prod gate) ->
 *   Platform CI / Container Promote / openstrudel-update -> Clean Receipt + 1-Tap Rollback.
 */

const repoPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;
const appIdPattern = /^[a-z0-9][a-z0-9-]{0,48}$/;

const targetSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("xcode_cloud"),
    branchPrefix: z.string().min(1).default("release/testflight-"),
    testflightUrl: z.string().url().optional(),
  }),
  z.object({
    kind: z.literal("gh_actions"),
    workflow: z.string().regex(/^[A-Za-z0-9._-]+\.ya?ml$/),
    eventType: z.string().min(1).optional(),
    sparkleFeed: z.string().url().optional(),
  }),
  z.object({
    kind: z.literal("openstrudel_update"),
    preserveContainers: z.array(z.string()).default(["openstrudel-review-home-1"]),
  }),
  z.object({
    kind: z.literal("container_host"),
    domain: z.string().min(3),
    slug: z.string().regex(appIdPattern),
    host: z.string().min(1).optional(),
    user: z.string().min(1).optional(),
    env: z.enum(["dev", "prod"]).default("prod"),
  }),
  z.object({
    kind: z.literal("package"),
    packageTarget: z.enum(["android", "web", "macos", "desktop"]),
  }),
  z.object({ kind: z.literal("push") }),
  z.object({ kind: z.literal("branch"), previewUrl: z.string().url().optional() }),
  z.object({ kind: z.literal("vercel") }),
  z.object({ kind: z.literal("pages") }),
  z.object({ kind: z.literal("pr_only") }),
]);

export const appSpecSchema = z.object({
  repo: z.string().regex(repoPattern),
  name: z.string().min(1).max(80).optional(),
  defaultBranch: z.string().min(1).default("main"),
  approvers: z.object({
    owners: z.array(z.string().min(1)).default([]),
    devices: z.array(z.string().min(1)).default([]),
    groups: z.array(z.string().min(1)).default([]),
  }),
  targets: z.record(z.string(), targetSchema),
  allowedProviders: z.array(z.enum(["codex", "claude"])).default(["codex", "claude"]),
  environments: z
    .object({
      devUrl: z.string().url().optional(),
      prodUrl: z.string().url().optional(),
    })
    .optional(),
  twoStageShip: z.boolean().optional(),
  source: z.enum(["registry", "worker", "aigid", "github"]).optional(),
});

export const appRegistrySchema = z.record(z.string().regex(appIdPattern), appSpecSchema);
export type AppSpec = z.infer<typeof appSpecSchema>;
export type AppRegistry = z.infer<typeof appRegistrySchema>;
export type AppTarget = z.infer<typeof targetSchema>;

const FORBIDDEN_MOUNT_RE =
  /(\.data|\.ssh|\.openstrudel\/sparkle-key|\.appstoreconnect|private-key\.pem|server-shell|LocalConnection\.json)/i;
const WORKFLOW_PATH_RE = /^\.github\/workflows\//i;

export interface AppProposal {
  id: string;
  version: number;
  appId: string;
  repo: string;
  conversationId: string;
  goal: string;
  targets: string[];
  provider: "codex" | "claude";
  status: "pending_approval" | "approved" | "cancelled";
  cardId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AppJobState =
  | "queued"
  | "cloning"
  | "coding"
  | "verifying"
  | "pr_opened"
  | "preview_deploying"
  | "awaiting_ship"
  | "shipping"
  | "dispatched"
  | "completed"
  | "failed"
  | "rolled_back";

export interface AppJobEvent {
  phase: string;
  message: string;
  at: string;
}

export interface AppArtifact {
  name: string;
  url: string;
  sha256?: string;
  size?: number;
}

export interface AppJob {
  id: string;
  proposalId: string;
  proposalVersion: number;
  appId: string;
  repo: string;
  provider: "codex" | "claude";
  targets: string[];
  state: AppJobState;
  detail: string;
  baseSha?: string | null;
  commitSha?: string | null;
  mergedSha?: string | null;
  branch?: string | null;
  pullNumber?: number | null;
  pullUrl?: string | null;
  diffSummary?: string | null;
  filesChanged: string[];
  checksOutput?: string | null;
  previewUrl?: string | null;
  prodUrl?: string | null;
  artifacts: AppArtifact[];
  previousRevision?: string | null;
  cardId?: string | null;
  events: AppJobEvent[];
  createdAt: string;
  updatedAt: string;
}

export interface SandboxExecutionResult {
  notes: string;
  checks: string;
  touchedPaths: string[];
  sandboxMounts: string[];
  baseSha?: string;
  commitSha?: string;
  branch?: string;
  pullNumber?: number;
  pullUrl?: string;
  diffSummary?: string;
  previousRevision?: string;
}

export type AppCodingExecutor = (job: {
  id: string;
  appId: string;
  spec: AppSpec;
  goal: string;
  provider: "codex" | "claude";
  readOnly: boolean;
  onPhase?: (phase: AppJobState, message: string) => void;
}) => Promise<SandboxExecutionResult>;

export type AppTargetDispatcher = (input: {
  job: AppJob;
  spec: AppSpec;
  targetName: string;
  target: AppTarget;
  phase: "preview" | "prod";
  commitSha?: string;
}) => Promise<{
  status: "dispatched" | "completed";
  detail: string;
  /** The reviewed commit, merge on main and provider build may all differ. */
  mergedSha?: string;
  deliverySha?: string;
  runId?: string;
  previewUrl?: string;
  prodUrl?: string;
  artifacts?: AppArtifact[];
  previousRevision?: string;
}>;

export type AppRollbackRunner = (input: {
  job: AppJob;
  spec: AppSpec;
  reason: string;
}) => Promise<{ detail: string; revertSha?: string; pullUrl?: string; prodUrl?: string }>;

const REGISTRY_SETTING = "apps.registry.v1";

// Names may be reused across registrations. Bind an approval to its actual destination.
function deliveryHash(spec: AppSpec, targets: string[]): string {
  return createHash("sha256").update(JSON.stringify([
    spec.repo, spec.defaultBranch, spec.twoStageShip === true, targets.map(name => [name, spec.targets[name]]),
  ])).digest("hex");
}

export function validateSandboxBoundary(touchedPaths: string[], sandboxMounts: string[]): void {
  const workflowEdit = touchedPaths.find((p) => WORKFLOW_PATH_RE.test(p.replace(/^\/+/, "")));
  if (workflowEdit) {
    throw new Error(`Security guardrail: code changes may never modify GitHub workflows (${workflowEdit}).`);
  }
  const forbiddenMount = sandboxMounts.find((m) => FORBIDDEN_MOUNT_RE.test(m));
  if (forbiddenMount) {
    throw new Error(`Security guardrail: coding sandbox cannot mount sensitive path (${forbiddenMount}).`);
  }
}

function toAppSlug(repo: string): string {
  const name = (repo.split("/")[1] ?? repo).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return (name || "project").slice(0, 48);
}

function displayNameFromSlug(slug: string): string {
  if (slug === "ai-gid" || slug === "aigid") return "AiGid";
  if (slug === "openstrudel") return "OpenStrudel";
  if (slug === "openramble") return "OpenRamble";
  if (slug === "wai-school") return "WAI School";
  return slug
    .split("-")
    .map((p) => (p ? p[0]!.toUpperCase() + p.slice(1) : ""))
    .join(" ");
}

export class AppUpdater {
  private githubDiscovered: AppRegistry = {};
  private lastGithubRefresh = 0;
  private runningQueue = false;
  private readonly pendingQueue: Array<{ jobId: string; proposalId: string; turn: TelegramToolContext }> = [];

  constructor(
    private readonly store: Store,
    private readonly root: string,
    private readonly options: {
      executor?: AppCodingExecutor;
      dispatcher?: AppTargetDispatcher;
      beforeShip?: (job:AppJob, spec:AppSpec) => Promise<void>;
      rollback?: AppRollbackRunner;
      shell?: ServerShell;
      cards?: Cards;
      branchReceipt?: (repo: string, pull: number, since: string) => {state: "completed" | "failed"; detail: string} | undefined;
      /** In live Home runtime, execute approved jobs in the background so HTTP/tool calls return at once. */
      asyncQueue?: boolean;
      notify?: (conversationId: string, text: string) => Promise<void>;
    } = {},
  ) {
    this.store.db.exec(`
      CREATE TABLE IF NOT EXISTS app_proposals (
        id TEXT PRIMARY KEY,
        version INTEGER NOT NULL DEFAULT 1,
        app_id TEXT NOT NULL,
        repo TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        goal TEXT NOT NULL,
        targets_json TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'codex',
        status TEXT NOT NULL DEFAULT 'pending_approval',
        delivery_hash TEXT,
        card_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS app_jobs (
        id TEXT PRIMARY KEY,
        proposal_id TEXT NOT NULL,
        proposal_version INTEGER NOT NULL,
        app_id TEXT NOT NULL,
        repo TEXT NOT NULL,
        provider TEXT NOT NULL,
        targets_json TEXT NOT NULL,
        state TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        base_sha TEXT,
        commit_sha TEXT,
        merged_sha TEXT,
        branch TEXT,
        pull_number INTEGER,
        pull_url TEXT,
        diff_summary TEXT,
        files_changed_json TEXT NOT NULL DEFAULT '[]',
        checks_output TEXT,
        preview_url TEXT,
        prod_url TEXT,
        artifacts_json TEXT NOT NULL DEFAULT '[]',
        previous_revision TEXT,
        card_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS app_job_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT NOT NULL,
        phase TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS app_job_events_job_idx ON app_job_events(job_id, id);
      CREATE TABLE IF NOT EXISTS app_deliveries (
        job_id TEXT NOT NULL REFERENCES app_jobs(id) ON DELETE CASCADE,
        target TEXT NOT NULL, kind TEXT NOT NULL, revision TEXT, run_id TEXT,
        state TEXT NOT NULL, PRIMARY KEY(job_id,target)
      );
    `);
    this.ensureColumns();
    if (this.options.shell) this.options.shell.onHomeUpdate = (runId, success) => {
      const job = this.store.db.prepare(`SELECT j.repo FROM app_deliveries d JOIN app_jobs j ON j.id=d.job_id
        WHERE d.kind='openstrudel_update' AND d.run_id=?`).get(runId);
      if (job) this.ingestDeliveryEvent({
        repo:String(job.repo), targetKind:"openstrudel_update", runId,
        state:success ? "completed" : "failed", detail:success ? "Home updated." : "Home update failed. Check the server report.",
      });
    };
    this.options.cards?.setProjectDecisionHandler(
      (action, decision, turn) => this.handleCardDecision(action, decision, turn),
      (appId, turn) => this.canTrigger(appId, turn),
      action => action.kind === "proposal"
        ? Boolean(this.store.db.prepare("SELECT 1 FROM app_proposals WHERE id=? AND app_id=? AND version=? AND status='pending_approval'").get(action.id, action.appId, action.version ?? -1))
        : Boolean(this.store.db.prepare("SELECT 1 FROM app_jobs WHERE id=? AND app_id=? AND state='awaiting_ship'").get(action.id, action.appId)),
    );
  }

  private ensureColumns() {
    const proposalCols = new Set(
      (this.store.db.prepare(`PRAGMA table_info(app_proposals)`).all() as Array<{ name: string }>).map((c) => c.name),
    );
    if (!proposalCols.has("delivery_hash")) this.store.db.exec("ALTER TABLE app_proposals ADD COLUMN delivery_hash TEXT");
    if (!proposalCols.has("card_id")) {
      this.store.db.exec(`ALTER TABLE app_proposals ADD COLUMN card_id TEXT`);
    }
    const jobCols = new Set(
      (this.store.db.prepare(`PRAGMA table_info(app_jobs)`).all() as Array<{ name: string }>).map((c) => c.name),
    );
    const additions: Array<[string, string]> = [
      ["base_sha", "TEXT"],
      ["commit_sha", "TEXT"],
      ["merged_sha", "TEXT"],
      ["branch", "TEXT"],
      ["pull_number", "INTEGER"],
      ["pull_url", "TEXT"],
      ["diff_summary", "TEXT"],
      ["files_changed_json", "TEXT NOT NULL DEFAULT '[]'"],
      ["checks_output", "TEXT"],
      ["preview_url", "TEXT"],
      ["prod_url", "TEXT"],
      ["artifacts_json", "TEXT NOT NULL DEFAULT '[]'"],
      ["previous_revision", "TEXT"],
      ["card_id", "TEXT"],
    ];
    for (const [col, def] of additions) {
      if (!jobCols.has(col)) this.store.db.exec(`ALTER TABLE app_jobs ADD COLUMN ${col} ${def}`);
    }
  }

  private discoveredFromWorkerAndAiGid(): AppRegistry {
    const merged: AppRegistry = {};
    const worker = projectWorker(this.root);
    if (worker) {
      const approvers = { owners: worker.telegram, devices: worker.devices, groups: [] as string[] };
      const allRepos = new Set<string>([
        ...Object.keys(worker.releases),
        ...Object.keys(worker.packages),
        ...worker.sourceRepositories,
        ...Object.keys(worker.portfolio),
      ]);
      for (const repo of allRepos) {
        if (!repoPattern.test(repo)) continue;
        const slug = toAppSlug(repo);
        const targets: Record<string, AppTarget> = {};
        const release = worker.releases[repo];
        if (release === "home") targets.home = { kind: "openstrudel_update", preserveContainers: ["openstrudel-review-home-1"] };
        else if (release === "vercel") targets.web = { kind: "vercel" };
        else if (release === "pages") targets.web = { kind: "pages" };
        else if (release === "push") targets.prod = { kind: "push" };

        const port = worker.portfolio[repo];
        if (port?.delivery === "branch") {
          const short = repo.split("/")[1]!;
          targets.preview = { kind: "branch", previewUrl: `https://${short}.bbf.waiwai.is` };
        }
        for (const pkg of worker.packages[repo] ?? []) {
          targets[pkg] = { kind: "package", packageTarget: pkg };
        }
        if (repo === "mikwiseman/openstrudel") {
          targets.macos = {
            kind: "gh_actions",
            workflow: "release-macos.yml",
            eventType: "openstrudel-macos-release",
            sparkleFeed: "https://waiwai.is/openstrudel/updates/appcast.xml",
          };
        }
        if (!Object.keys(targets).length) targets.pr = { kind: "pr_only" };
        const devUrl = port?.delivery === "branch" ? `https://${repo.split("/")[1]}.bbf.waiwai.is` : undefined;
        merged[slug] = {
          repo,
          name: displayNameFromSlug(slug),
          defaultBranch: port?.branch ?? "main",
          approvers,
          targets,
          allowedProviders: ["codex", "claude"],
          ...(devUrl ? { environments: { devUrl } } : {}),
          source: "worker",
        };
      }
    }
    const aigidPath = join(this.root, ".data/aigid-testflight/config.json");
    if (existsSync(aigidPath)) {
      try {
        const c = JSON.parse(readFileSync(aigidPath, "utf8"));
        if (typeof c.repository === "string" && repoPattern.test(c.repository)) {
          const slug = toAppSlug(c.repository);
          const existing = merged[slug];
          const targets: Record<string, AppTarget> = {
            ios: {
              kind: "xcode_cloud",
              branchPrefix: "wolf-testflight/",
              ...(typeof c.testflightUrl === "string" ? { testflightUrl: c.testflightUrl } : {}),
            },
            ...(existing?.targets ?? {}),
          };
          merged[slug] = {
            repo: c.repository,
            name: "AiGid",
            defaultBranch: existing?.defaultBranch ?? "main",
            approvers: {
              owners: [...new Set([...(existing?.approvers.owners ?? []), ...(Array.isArray(c.telegram) ? c.telegram : [])])],
              devices: [...new Set([...(existing?.approvers.devices ?? []), ...(Array.isArray(c.devices) ? c.devices : [])])],
              groups: Array.isArray(c.groups) ? c.groups : [],
            },
            targets,
            allowedProviders: ["codex", "claude"],
            source: "aigid",
          };
        }
      } catch {
        // Ignore malformed legacy config
      }
    }
    return merged;
  }

  /** Asynchronously refreshes installed GitHub App repositories into the in-memory catalog cache. */
  async refreshCatalog(force = false): Promise<AppRegistry> {
    if (!force && Date.now() - this.lastGithubRefresh < 60_000 && Object.keys(this.githubDiscovered).length) {
      return this.registry();
    }
    try {
      const repos = await listInstalledRepositories(this.root);
      const ownersRaw = this.store.getSetting("telegram.access_owners");
      const owners = ownersRaw ? (JSON.parse(ownersRaw) as string[]) : [];
      const next: AppRegistry = {};
      for (const r of repos) {
        if (!repoPattern.test(r.repository)) continue;
        const slug = toAppSlug(r.repository);
        next[slug] = {
          repo: r.repository,
          name: displayNameFromSlug(slug),
          defaultBranch: r.defaultBranch || "main",
          approvers: { owners, devices: [], groups: [] },
          targets: { pr: { kind: "pr_only" } },
          allowedProviders: ["codex", "claude"],
          source: "github",
        };
      }
      this.githubDiscovered = next;
      this.lastGithubRefresh = Date.now();
    } catch {
      // GitHub App absent or temporarily unreachable
    }
    return this.registry();
  }

  private explicitRegistry(): AppRegistry {
    const saved = this.store.getSetting(REGISTRY_SETTING);
    if (saved) return appRegistrySchema.parse(JSON.parse(saved));
    const file = join(this.root, ".data/apps.json");
    if (existsSync(file)) return appRegistrySchema.parse(JSON.parse(readFileSync(file, "utf8")));
    return {};
  }

  registry(): AppRegistry {
    const explicit = this.explicitRegistry();
    const discovered = this.discoveredFromWorkerAndAiGid();
    const merged: AppRegistry = { ...this.githubDiscovered, ...discovered };
    for (const [id, spec] of Object.entries(explicit)) {
      merged[id] = { ...spec, name: spec.name ?? displayNameFromSlug(id), source: "registry" };
    }
    return merged;
  }

  /** Resolves an app by exact id, alias (e.g. "aigid" -> "ai-gid"), or canonical owner/repo. */
  resolveAppId(input: string, reg = this.registry()): string | null {
    const needle = input.trim().toLowerCase();
    if (!needle) return null;
    if (Object.hasOwn(reg,needle)) return needle;
    const compact = needle.replace(/[^a-z0-9]/g, "");
    for (const [id, spec] of Object.entries(reg)) {
      if (spec.repo.toLowerCase() === needle) return id;
      if (id.replace(/[^a-z0-9]/g, "") === compact) return id;
      if ((spec.name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") === compact) return id;
    }
    return null;
  }

  registerApp(appId: string, spec: AppSpec): AppRegistry {
    if (!appIdPattern.test(appId)) throw new Error("Invalid app ID (use lowercase letters, digits, hyphens).");
    const parsed = appSpecSchema.parse(spec);
    const next: AppRegistry = { ...this.explicitRegistry(), [appId]: parsed };
    this.store.setSetting(REGISTRY_SETTING, JSON.stringify(next));
    return this.registry();
  }

  canTrigger(appId: string, turn: TelegramToolContext & { forwarded?: boolean; fromAttachment?: boolean }): boolean {
    const registry = this.registry();
    const resolved = this.resolveAppId(appId, registry);
    return !!resolved && this.permits(resolved, registry[resolved]!, turn);
  }

  allowsDevice(spec: AppSpec, deviceId?: string): boolean {
    return spec.approvers.devices.length === 0 || Boolean(deviceId && spec.approvers.devices.includes(deviceId));
  }

  private permits(id: string, spec: AppSpec, turn: TelegramToolContext & { forwarded?: boolean; fromAttachment?: boolean }) {
    const selected = turn.selectedProject;
    if (selected && (selected.home || selected.projectId !== id || selected.repo.toLowerCase() !== spec.repo.toLowerCase())) return false;
    // Hard guardrail: scheduled jobs, forwarded text, attachments, or revoked access can NEVER trigger code edits or deploys
    if (turn.scheduled || turn.access === false || turn.forwarded || turn.fromAttachment) return false;
    if (turn.channel === "api") {
      return turn.byOwner === true && this.allowsDevice(spec, turn.deviceId);
    }
    const sender = turn.telegramSenderId ?? "";
    if (!sender) return false;
    const isGroup = Boolean(turn.scope?.startsWith("group-"));
    if (isGroup) {
      const chat = this.store.telegramChats().find((c) => c.conversationId === turn.conversationId);
      if (!chat || !spec.approvers.groups.includes(chat.chatId)) return false;
      return chat.access === "approved" && (spec.approvers.owners.includes(sender) || chat.allowedSenders.includes(sender));
    }
    return spec.approvers.owners.includes(sender);
  }

  propose(
    turn: TelegramToolContext & { forwarded?: boolean; fromAttachment?: boolean },
    input: { appId: string; goal: string; targets?: string[]; provider?: "codex" | "claude"; replaces?: string | null },
  ): AppProposal {
    const resolvedId = this.resolveAppId(input.appId);
    const spec = resolvedId ? this.registry()[resolvedId] : undefined;
    if (!resolvedId || !spec) throw new Error(`Unknown app "${input.appId}". Register it in apps.json or connect it via GitHub App first.`);
    if (!this.canTrigger(resolvedId, turn)) throw new Error("You are not authorized to propose updates for this app in this chat.");
    const goal = input.goal.trim();
    if (!goal || goal.length > 1500) throw new Error("Keep the update plan between 1 and 1500 characters.");
    const targets = input.targets?.length ? [...new Set(input.targets)] : Object.keys(spec.targets).slice(0, 1);
    if (!targets.length) throw new Error("No delivery target is configured.");
    for (const t of targets) {
      if (!Object.hasOwn(spec.targets,t)) throw new Error(`Unknown delivery target "${t}" for ${resolvedId}.`);
    }
    const provider = input.provider ?? spec.allowedProviders[0] ?? "codex";
    if (!spec.allowedProviders.includes(provider)) throw new Error(`Provider "${provider}" is not enabled for ${resolvedId}.`);

    const now = new Date().toISOString();
    const existing = input.replaces ? this.getProposal(input.replaces) : null;
    if (input.replaces && (!existing || existing.status !== "pending_approval" || existing.conversationId !== turn.conversationId || existing.appId !== resolvedId)) {
      throw new Error("Matching pending proposal not found in this chat.");
    }
    const id = existing ? existing.id : `prop_${randomUUID().slice(0, 8)}`;
    const version = existing ? existing.version + 1 : 1;
    this.store.db
      .prepare(
        `INSERT INTO app_proposals (id, version, app_id, repo, conversation_id, goal, targets_json, provider, delivery_hash, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           version = excluded.version,
           repo = excluded.repo,
           delivery_hash = excluded.delivery_hash,
           card_id = NULL,
           goal = excluded.goal,
           targets_json = excluded.targets_json,
           provider = excluded.provider,
           status = 'pending_approval',
           updated_at = excluded.updated_at`,
      )
      .run(id, version, resolvedId, spec.repo, turn.conversationId, goal, JSON.stringify(targets), provider, deliveryHash(spec, targets), now, now);

    const saved = this.getProposal(id)!;
    this.raiseProposalCard(saved, spec);
    return this.getProposal(id)!;
  }

  private raiseProposalCard(proposal: AppProposal, spec: AppSpec) {
    if (!this.options.cards) return;
    const ru = /[А-Яа-яЁё]/.test(proposal.goal);
    const appName = spec.name ?? displayNameFromSlug(proposal.appId);
    void this.options.cards
      .raiseProjectCard({
        conversationId: proposal.conversationId,
        title: `${appName} · v${proposal.version}`,
        reason: proposal.goal.slice(0, 200),
        details: [
          { label: ru ? "Репозиторий" : "Repository", value: proposal.repo },
          { label: ru ? "Доставка" : "Targets", value: proposal.targets.join(", ") },
          { label: ru ? "Движок" : "Engine", value: proposal.provider === "claude" ? "Claude Code" : "Codex" },
        ],
        choices: [
          { id: "approve", label: ru ? "Одобрить и собрать" : "Approve & build", role: "primary" },
          { id: "cancel", label: ru ? "Отменить" : "Cancel", role: "plain" },
        ],
        projectAction: { kind: "proposal", id: proposal.id, version: proposal.version, appId: proposal.appId },
      })
      .then((cardId) => {
        if (cardId) this.store.db.prepare(`UPDATE app_proposals SET card_id = ? WHERE id = ? AND version = ?`).run(cardId, proposal.id, proposal.version);
      })
      .catch(() => undefined);
  }

  private raiseShipCard(job: AppJob, spec: AppSpec) {
    if (!this.options.cards) return;
    const proposal = this.getProposal(job.proposalId);
    const conversationId = proposal?.conversationId ?? this.store.getOrCreateConversation({ channel: "api", externalId: "main", title: "OpenStrudel" }).id;
    const ru = /[А-Яа-яЁё]/.test(proposal?.goal ?? job.detail);
    const appName = spec.name ?? displayNameFromSlug(job.appId);
    const details: Array<{ label: string; value: string }> = [
      { label: ru ? "Репозиторий" : "Repository", value: job.repo },
      { label: ru ? "Куда" : "Targets", value: job.targets.join(", ") },
      ...(job.commitSha ? [{ label: ru ? "Версия" : "Revision", value: job.commitSha.slice(0,7) }] : []),
      ...(job.diffSummary ? [{ label: ru ? "Изменения" : "Changes", value: job.diffSummary }] : []),
      ...(job.checksOutput ? [{ label: ru ? "На сервере" : "Build tests", value: job.checksOutput.slice(0, 280) }] : []),
    ];
    const choices: Array<{ id: string; label: string; role: "primary" | "plain" | "link"; url?: string }> = [
      { id: "ship", label: ru ? "Выпустить" : "Publish", role: "primary" },
      ...(job.previewUrl ? [{ id: "preview", label: ru ? "Предпросмотр" : "Preview", role: "link" as const, url: job.previewUrl }] : []),
      ...(job.pullUrl ? [{ id: "changes", label: job.pullNumber ? `PR #${job.pullNumber}` : "PR", role: "link" as const, url: job.pullUrl }] : []),
      { id: "discard", label: ru ? "Отменить" : "Discard", role: "plain" },
    ];
    void this.options.cards
      .raiseProjectCard({
        conversationId,
        title: ru ? `Проверьте изменения в ${appName}` : `Review changes to ${appName}`,
        reason: (job.detail || proposal?.goal || "").slice(0, 200),
        url: job.previewUrl ?? job.pullUrl ?? undefined,
        details,
        choices,
        projectAction: { kind: "ship", id: job.id, appId: job.appId },
      })
      .then((cardId) => {
        if (cardId) this.store.db.prepare(`UPDATE app_jobs SET card_id = ? WHERE id = ?`).run(cardId, job.id);
      })
      .catch(() => undefined);
  }

  private async handleCardDecision(action: ProjectCardAction, decision: string, turn: TelegramToolContext): Promise<string> {
    if (action.kind === "proposal") {
      if ((decision !== "approve" && decision !== "cancel") || !action.version) throw new Error("Choose Approve or Cancel.");
      const res = await this.approveOrCancel(turn, { proposalId: action.id, version: action.version, action: decision });
      return decision === "cancel" ? "Cancelled" : `Build started (${res.job?.id ?? "queued"})`;
    }
    const job = this.getJob(action.id);
    if (!job || job.appId !== action.appId || job.state !== "awaiting_ship") throw new Error("This build is no longer waiting for release.");
    if (!this.canTrigger(job.appId, turn)) throw new Error("Project access required.");
    if (decision === "discard") {
      this.recordFailure(job.id, "Discarded at ship review.");
      return "Discarded";
    }
    if (decision !== "ship") throw new Error("Choose Ship or Discard.");
    const shipped = await this.shipJob(turn, job.id);
    return shipped.state === "dispatched" ? "Build started" : shipped.prodUrl ? `Shipped: ${shipped.prodUrl}` : "Shipped";
  }

  getProposal(id: string): AppProposal | null {
    const row = this.store.db.prepare(`SELECT * FROM app_proposals WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      version: Number(row.version),
      appId: String(row.app_id),
      repo: String(row.repo),
      conversationId: String(row.conversation_id),
      goal: String(row.goal),
      targets: JSON.parse(String(row.targets_json)),
      provider: String(row.provider) as "codex" | "claude",
      status: String(row.status) as AppProposal["status"],
      cardId: row.card_id == null ? null : String(row.card_id),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private checkDelivery(proposal: AppProposal, spec: AppSpec) {
    const row = this.store.db.prepare("SELECT delivery_hash FROM app_proposals WHERE id=? AND version=?")
      .get(proposal.id, proposal.version) as {delivery_hash: string | null} | undefined;
    if (!row || proposal.repo !== spec.repo || !spec.allowedProviders.includes(proposal.provider)
        || proposal.targets.some(name => !Object.hasOwn(spec.targets,name)) || row.delivery_hash !== deliveryHash(spec, proposal.targets)) {
      throw new Error("The project or its delivery settings changed. Review a new plan before continuing.");
    }
  }

  async approveOrCancel(
    turn: TelegramToolContext & { forwarded?: boolean; fromAttachment?: boolean },
    input: { proposalId: string; version: number; action?: "approve" | "cancel" },
  ): Promise<{ proposal: AppProposal; job?: AppJob }> {
    if (input.action !== undefined && input.action !== "approve" && input.action !== "cancel") throw new Error("Choose Approve or Cancel.");
    const proposal = this.getProposal(input.proposalId);
    if (!proposal || (turn.conversationId !== "*" && proposal.conversationId !== turn.conversationId)) {
      throw new Error("Proposal not found in this conversation.");
    }
    if (!this.canTrigger(proposal.appId, turn)) {
      throw new Error("Approval rejected: untrusted trigger or unauthorized requester.");
    }
    if (proposal.status !== "pending_approval") {
      throw new Error(`Proposal ${proposal.id} is already ${proposal.status}.`);
    }
    if (proposal.version !== input.version) {
      throw new Error(
        `Stale proposal version (expected v${proposal.version}, received v${input.version}). Review and approve the latest card.`,
      );
    }

    const now = new Date().toISOString();
    const card = { kind:"proposal" as const, id:proposal.id, appId:proposal.appId, version:proposal.version };
    if (input.action === "cancel") {
      this.store.db.prepare(`UPDATE app_proposals SET status = 'cancelled', updated_at = ? WHERE id = ?`).run(now, proposal.id);
      this.options.cards?.resolveProjectCard(card, "cancel", turn);
      return { proposal: this.getProposal(proposal.id)! };
    }

    const spec = this.registry()[proposal.appId];
    if (!spec) throw new Error(`App "${proposal.appId}" is no longer registered.`);
    this.checkDelivery(proposal, spec);
    this.store.db.prepare(`UPDATE app_proposals SET status = 'approved', updated_at = ? WHERE id = ?`).run(now, proposal.id);
    const jobId = `job_${randomUUID().slice(0, 8)}`;
    this.store.db
      .prepare(
        `INSERT INTO app_jobs (id, proposal_id, proposal_version, app_id, repo, provider, targets_json, state, detail, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 'Approved; starting ephemeral sandbox run.', ?, ?)`,
      )
      .run(
        jobId,
        proposal.id,
        proposal.version,
        proposal.appId,
        proposal.repo,
        proposal.provider,
        JSON.stringify(proposal.targets),
        now,
        now,
      );
    this.addEvent(jobId, "queued", `Approved v${proposal.version} (${proposal.provider}) for ${proposal.targets.join(", ")}.`);

    this.options.cards?.resolveProjectCard(card, "approve", turn);
    if (this.options.executor) {
      if (this.options.asyncQueue) {
        this.pendingQueue.push({ jobId, proposalId: proposal.id, turn });
        void this.drainQueue();
      } else {
        await this.executeJob(jobId, proposal, spec, turn);
      }
    }

    return { proposal: this.getProposal(proposal.id)!, job: this.getJob(jobId)! };
  }

  private async drainQueue() {
    if (this.runningQueue) return;
    this.runningQueue = true;
    try {
      while (this.pendingQueue.length) {
        const next = this.pendingQueue.shift()!;
        const proposal = this.getProposal(next.proposalId);
        const spec = proposal ? this.registry()[proposal.appId] : undefined;
        if (!proposal || !spec || !this.canTrigger(proposal.appId, next.turn)) {
          this.recordFailure(next.jobId, "Project or access changed while the build was queued.");
          continue;
        }
        try {
          await this.executeJob(next.jobId, proposal, spec, next.turn);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          // executeJob already recorded the failure before returning control to the queue.
          await this.options.notify?.(proposal.conversationId, `${spec.name ?? proposal.appId} build failed: ${msg}`).catch(() => undefined);
        }
      }
    } finally {
      this.runningQueue = false;
    }
  }

  private needsTwoStageShip(proposal: AppProposal, spec: AppSpec): boolean {
    if (spec.twoStageShip === true) return true;
    return proposal.targets.some((t) => {
      const target = spec.targets[t];
      return target?.kind === "container_host" ? target.env === "prod"
        : target && ["openstrudel_update", "push", "pages", "vercel", "gh_actions", "xcode_cloud"].includes(target.kind);
    });
  }

  private async executeJob(jobId: string, proposal: AppProposal, spec: AppSpec, turn: TelegramToolContext) {
    try {
      this.checkDelivery(proposal, spec);
      this.updateJob(jobId, "coding", `Running ${proposal.provider} in zero-secret ephemeral sandbox.`);
      this.addEvent(jobId, "coding", `Started ${proposal.provider} sandbox on ${proposal.repo}.`);
      const execResult = await this.options.executor!({
        id: jobId,
        appId: proposal.appId,
        spec,
        goal: proposal.goal,
        provider: proposal.provider,
        readOnly: false,
        onPhase: (phase, message) => {
          this.updateJob(jobId, phase, message);
          this.addEvent(jobId, phase, message);
        },
      });
      validateSandboxBoundary(execResult.touchedPaths, execResult.sandboxMounts);
      const current = this.registry()[proposal.appId];
      if (!current || !this.canTrigger(proposal.appId, turn)) throw new Error("Project access changed while the build was running.");
      this.checkDelivery(proposal, current);

      this.store.db
        .prepare(
          `UPDATE app_jobs
             SET base_sha = COALESCE(?, base_sha),
                 commit_sha = COALESCE(?, commit_sha),
                 branch = COALESCE(?, branch),
                 pull_number = COALESCE(?, pull_number),
                 pull_url = COALESCE(?, pull_url),
                 diff_summary = COALESCE(?, diff_summary),
                 files_changed_json = ?,
                 checks_output = COALESCE(?, checks_output),
                 updated_at = ?
           WHERE id = ?`,
        )
        .run(
          execResult.baseSha ?? execResult.previousRevision ?? null,
          execResult.commitSha ?? null,
          execResult.branch ?? null,
          execResult.pullNumber ?? null,
          execResult.pullUrl ?? null,
          execResult.diffSummary ?? null,
          JSON.stringify(execResult.touchedPaths),
          execResult.checks || null,
          new Date().toISOString(),
          jobId,
        );
      if (execResult.baseSha && execResult.baseSha === execResult.commitSha && !execResult.touchedPaths.length) {
        const detail = ["No changes to publish.", execResult.notes].filter(Boolean).join(" ");
        this.updateJob(jobId, "completed", detail);
        this.addEvent(jobId, "completed", detail);
        return;
      }
      if (execResult.pullUrl) {
        this.updateJob(jobId, "pr_opened", `PR ready: ${execResult.pullUrl}`);
        this.addEvent(jobId, "pr_opened", `${execResult.diffSummary ?? "Changes committed"} · ${execResult.pullUrl}`);
      } else {
        this.addEvent(jobId, "verifying", execResult.checks || execResult.notes);
      }

      if (this.needsTwoStageShip(proposal, spec)) {
        // Deploy dev/preview containers first, never swapping prod before owner review
        let previewUrl: string | undefined;
        const previewReceipts: string[] = [execResult.notes];
        for (const targetName of proposal.targets) {
          const target = spec.targets[targetName]!;
          if (target.kind === "container_host" && this.options.dispatcher) {
            this.updateJob(jobId, "preview_deploying", `Deploying dev preview for ${target.slug}.`);
            this.addEvent(jobId, "preview_deploying", `Building https://${target.slug}-dev.${target.domain}`);
            const d = await this.options.dispatcher({
              job: this.getJob(jobId)!,
              spec,
              targetName,
              target,
              phase: "preview",
              commitSha: execResult.commitSha,
            });
            previewUrl = d.previewUrl ?? `https://${target.slug}-dev.${target.domain}`;
            previewReceipts.push(`${targetName} preview: ${d.detail}`);
          }
        }
        if (previewUrl) {
          this.store.db.prepare(`UPDATE app_jobs SET preview_url = ? WHERE id = ?`).run(previewUrl, jobId);
        }
        this.updateJob(jobId, "awaiting_ship", previewReceipts.join("\n"));
        this.addEvent(jobId, "awaiting_ship", previewUrl ? `Preview live at ${previewUrl}. Waiting for Ship to prod.` : "Review the changes before publishing.");
        this.raiseShipCard(this.getJob(jobId)!, spec);
        return;
      }

      await this.dispatchProdTargets(jobId, proposal, spec, turn, [execResult.notes, ...(execResult.pullUrl ? [`PR: ${execResult.pullUrl}`] : [])], execResult.commitSha);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.recordFailure(jobId, msg);
      throw err;
    }
  }

  private recordFailure(jobId: string, detail: string) {
    this.updateJob(jobId, "failed", detail);
    this.addEvent(jobId, "failed", detail);
  }

  private async dispatchProdTargets(
    jobId: string,
    proposal: AppProposal,
    spec: AppSpec,
    turn: TelegramToolContext,
    initialReceipts: string[],
    commitSha?: string,
  ) {
    const receipts = [...initialReceipts];
    let finalState: AppJobState = "completed";
    const artifacts: AppArtifact[] = [];
    let prodUrl: string | undefined;
    let previewUrl: string | undefined;
    let previousRevision: string | undefined;

    // Installing the Home can restart this very process. Submit other targets
    // first so their provider receipts survive the restart.
    const updatesHome = (name:string) => spec.targets[name]!.kind === "openstrudel_update";
    const ordered = proposal.targets.slice().sort((a,b) => Number(updatesHome(a))-Number(updatesHome(b)));
    const publishingBranch = ordered.some(name => spec.targets[name]!.kind === "branch");
    if (publishingBranch) this.updateJob(jobId,"shipping","Publishing the preview branch.");
    const shellTools = ordered.some(updatesHome) ? this.options.shell?.tools(turn) : undefined;
    if (ordered.some(updatesHome)) {
      if (!shellTools?.definitions.length) throw new Error("openstrudel-update is unavailable in this chat.");
      this.options.shell?.assertReady?.();
    }
    for (const targetName of ordered) {
      const target = spec.targets[targetName]!;
      this.addEvent(jobId, "shipping", `Dispatching ${targetName} (${target.kind}).`);
      if (!this.options.dispatcher) throw new Error("No delivery runner is configured on this Home.");
      const job = this.getJob(jobId)!;
      const d = await this.options.dispatcher({job, spec, targetName, target, phase:"prod", commitSha});
      let runId = d.runId;
      if (d.mergedSha) {
        this.store.db.prepare("UPDATE app_jobs SET merged_sha=? WHERE id=?").run(d.mergedSha, jobId);
      }
      if (target.kind === "openstrudel_update" && shellTools) {
        const revision = d.mergedSha ?? job.mergedSha;
        if (!revision || !/^[a-f0-9]{40}$/.test(revision)) throw new Error("Missing verified merge revision for the Home update.");
        const command = await shellTools.call({ command: `openstrudel-update --revision ${revision}`, background: true, timeoutSeconds: 3600 });
        if (!("id" in command) || !command.id) throw new Error("The server did not queue the Home update.");
        runId = command.id;
        receipts.push(`Home update queued for ${revision.slice(0,7)} (preserving ${target.preserveContainers.join(", ")})`);
      } else {
        receipts.push(`${targetName}: ${d.detail}`);
        if (d.previewUrl) previewUrl = d.previewUrl;
        if (d.prodUrl && d.status === "completed") prodUrl = d.prodUrl;
        if (d.previousRevision) previousRevision = d.previousRevision;
        if (d.artifacts?.length) artifacts.push(...d.artifacts);
      }
      if (d.status === "dispatched" || target.kind === "openstrudel_update") {
        this.store.db.prepare("INSERT INTO app_deliveries(job_id,target,kind,revision,run_id,state) VALUES(?,?,?,?,?,'dispatched')")
          .run(jobId, targetName, target.kind, d.deliverySha ?? d.mergedSha ?? job.commitSha ?? null, runId ?? null);
        finalState = "dispatched";
      }
    }
    // A checkout base is not a rollback receipt. Only a completed dispatch to
    // a source branch can use it. A container must supply its previous image.
    if (!previousRevision && !proposal.targets.some(name => spec.targets[name]!.kind === "container_host") && proposal.targets.some(name =>
      ["pages", "vercel", "push", "gh_actions", "openstrudel_update"].includes(spec.targets[name]!.kind))) {
      previousRevision = this.getJob(jobId)?.baseSha ?? undefined;
    }
    this.store.db
      .prepare(
        `UPDATE app_jobs
           SET preview_url = COALESCE(?, preview_url),
               prod_url = COALESCE(?, prod_url),
               previous_revision = COALESCE(?, previous_revision),
               artifacts_json = CASE WHEN ? <> '[]' THEN ? ELSE artifacts_json END,
               updated_at = ?
         WHERE id = ?`,
      )
      .run(
        previewUrl ?? null,
        prodUrl ?? null,
        previousRevision ?? null,
        JSON.stringify(artifacts),
        JSON.stringify(artifacts),
        new Date().toISOString(),
        jobId,
      );
    this.updateJob(jobId, finalState, receipts.join("\n"));
    this.addEvent(jobId, finalState, prodUrl ?? receipts.at(-1) ?? finalState);
    if (publishingBranch) this.recoverBranchReceipt(jobId);
    if (this.options.notify) {
      const title = spec.name ?? displayNameFromSlug(proposal.appId);
      const current = this.getJob(jobId)!;
      const state = current.state === "dispatched" ? "Delivery started"
        : current.state === "completed" ? "Completed" : "Check the delivery status";
      const revision = (current.mergedSha ?? current.commitSha)?.slice(0, 7);
      const headline = [title, state, current.targets.join(", "), revision].filter(Boolean).join(" · ");
      const link = current.prodUrl || current.previewUrl || current.pullUrl;
      await this.options
        .notify(proposal.conversationId, [headline, receipts[0], link].filter(Boolean).join("\n"))
        .catch(() => undefined);
    }
  }

  /** Ships an `awaiting_ship` job (after preview & diff review) to its production targets. */
  async shipJob(turn: TelegramToolContext & { forwarded?: boolean; fromAttachment?: boolean }, jobId: string): Promise<AppJob> {
    const job = this.getJob(jobId);
    if (!job) throw new Error(`Unknown build run "${jobId}".`);
    if (!this.canTrigger(job.appId, turn)) throw new Error("You are not authorized to ship this app.");
    if (job.state !== "awaiting_ship") throw new Error(`Run ${jobId} is ${job.state}, not awaiting_ship.`);
    const proposal = this.getProposal(job.proposalId);
    const spec = this.registry()[job.appId];
    if (!proposal || !spec) throw new Error("Run metadata or app registration is missing.");
    if (proposal.status !== "approved" || proposal.version !== job.proposalVersion || proposal.repo !== job.repo) {
      throw new Error("The approved version no longer matches this preview.");
    }
    this.checkDelivery(proposal, spec);
    if (this.options.beforeShip) {
      // Keep the review actionable on a pending CI result or an unavailable integration.
      await this.options.beforeShip(job,spec);
      const current = this.registry()[job.appId];
      if (!current || !this.canTrigger(job.appId, turn)) throw new Error("Project access changed during verification.");
      if (this.getJob(jobId)?.state !== "awaiting_ship") throw new Error("This release has already been handled.");
      this.checkDelivery(proposal,current);
    }
    this.updateJob(jobId, "shipping", "Publishing the reviewed change.");
    this.options.cards?.resolveProjectCard({kind:"ship", id:job.id, appId:job.appId}, "ship", turn);
    try {
      await this.dispatchProdTargets(jobId, proposal, spec, turn, [job.detail], job.commitSha ?? undefined);
    } catch (error) {
      this.recordFailure(jobId, error instanceof Error ? error.message : String(error));
      throw error;
    }
    return this.getJob(jobId)!;
  }

  /** Rolls back a completed/dispatched job using the configured rollback runner. */
  async rollbackJob(
    turn: TelegramToolContext & { forwarded?: boolean; fromAttachment?: boolean },
    jobId: string,
    reason = "Owner requested rollback.",
  ): Promise<AppJob> {
    const job = this.getJob(jobId);
    if (!job) throw new Error(`Unknown build run "${jobId}".`);
    if (!this.canTrigger(job.appId, turn)) throw new Error("You are not authorized to roll back this app.");
    if (!job.previousRevision) {
      throw new Error("No previous release revision was recorded for rollback.");
    }
    if (!["completed", "dispatched", "failed"].includes(job.state)) {
      throw new Error(`Run ${jobId} cannot be rolled back from state ${job.state}.`);
    }
    const spec = this.registry()[job.appId];
    if (!spec) throw new Error(`App "${job.appId}" is not registered.`);
    const proposal = this.getProposal(job.proposalId);
    if (!proposal || proposal.version !== job.proposalVersion || proposal.repo !== job.repo || proposal.status !== "approved") {
      throw new Error("The approved version no longer matches this release.");
    }
    this.checkDelivery(proposal, spec);
    if (!this.options.rollback) throw new Error("Rollback runner is not configured on this Home.");
    // Take the run out of the eligible states before yielding to the runner.
    this.updateJob(jobId, "shipping", "Restoring the previous release.");
    this.addEvent(jobId, "shipping", `Starting rollback: ${reason}`);
    let res;
    try {
      res = await this.options.rollback({ job, spec, reason });
    } catch (error) {
      this.updateJob(jobId, job.state, job.detail);
      this.addEvent(jobId, "rollback_failed", error instanceof Error ? error.message : String(error));
      throw error;
    }
    this.updateJob(jobId, "rolled_back", `${res.detail}${res.pullUrl ? `\n${res.pullUrl}` : ""}`);
    this.addEvent(jobId, "rolled_back", res.detail);
    return this.getJob(jobId)!;
  }

  /** Portfolio publishing creates its pull request after the review in the app. */
  linkDeliveryPull(repo: string, pull: {job:string; sha:string; pull:number}) {
    const linked = this.store.db.prepare(`UPDATE app_jobs SET pull_number=?,pull_url=? WHERE repo=? AND branch=? AND commit_sha=?
      AND state IN ('dispatched','shipping') AND pull_number IS NULL RETURNING id`)
      .get(pull.pull, `https://github.com/${repo}/pull/${pull.pull}`, repo, "wolf/project-"+pull.job, pull.sha);
    if (linked) this.recoverBranchReceipt(String(linked.id));
  }

  private recoverBranchReceipt(id:string) {
    const job = this.getJob(id);
    if (job?.state !== "dispatched" || !job.pullNumber) return;
    const result = this.options.branchReceipt?.(job.repo,job.pullNumber,job.createdAt);
    if (result) this.ingestDeliveryEvent({...result,repo:job.repo,pullNumber:job.pullNumber,targetKind:"branch"});
  }

  private lastDeliveryCheck = 0;

  /** A Projects refresh checks pending Actions runs without starting any new work. */
  async refreshDeliveries() {
    const pending = this.store.db.prepare(`SELECT j.repo,d.run_id,d.revision FROM app_deliveries d JOIN app_jobs j ON j.id=d.job_id
      WHERE j.state='dispatched' AND d.state='dispatched' AND d.kind='gh_actions'
      AND d.run_id IS NOT NULL AND d.revision IS NOT NULL`).all();
    for (const row of pending) {
      const repo = String(row.repo), runId = String(row.run_id), commitSha = String(row.revision);
      const result = await readWorkflowResult(this.root,repo,runId,commitSha).catch(() => null);
      if (result) this.ingestDeliveryEvent({...result, repo, commitSha, runId, targetKind:"gh_actions"});
    }
  }

  /** Correlates incoming GitHub/Xcode Cloud/Vercel/Pages/container delivery webhooks onto active app_jobs. */
  ingestDeliveryEvent(event: {
    repo: string;
    commitSha?: string;
    pullNumber?: number;
    targetKind?: AppTarget["kind"];
    runId?: string;
    state: "completed" | "failed" | "dispatched";
    detail: string;
    url?: string;
  }): AppJob | null {
    // A CI check for a preview is not a deployment. Delayed callbacks also must not
    // overwrite a failure, a completed promotion or a rollback.
    if (!event.commitSha && !event.pullNumber && !(event.targetKind === "openstrudel_update" && event.runId)) return null;
    const candidates = this.store.db.prepare(
      `SELECT j.id, d.target, d.kind FROM app_jobs j LEFT JOIN app_deliveries d ON d.job_id=j.id
       WHERE j.state='dispatched' AND j.repo=? AND (d.state='dispatched' OR d.target IS NULL)
       AND (? IS NULL OR COALESCE(d.revision,j.commit_sha)=?) AND (? IS NULL OR j.pull_number=?)
       AND (? IS NULL OR d.target IS NULL OR d.kind=?) AND d.run_id IS ? LIMIT 2`,
    ).all(event.repo, event.commitSha ?? null, event.commitSha ?? null, event.pullNumber ?? null, event.pullNumber ?? null,
      event.targetKind ?? null,event.targetKind ?? null,event.runId ?? null);
    if (candidates.length !== 1) return null;
    const row = candidates[0] as { id: string; target: string | null; kind: string | null };
    let state: AppJobState = event.state;
    if (row.target) {
      this.store.db.prepare("UPDATE app_deliveries SET state=? WHERE job_id=? AND target=?").run(event.state,row.id,row.target);
      if (state === "completed" && this.store.db.prepare("SELECT 1 FROM app_deliveries WHERE job_id=? AND state='dispatched'").get(row.id)) {
        state = "dispatched";
      }
    }
    const kind = row.kind ?? event.targetKind;
    if (event.url && (kind === "gh_actions" || kind === "xcode_cloud")) {
      const links = this.getJob(row.id)!.artifacts;
      if (!links.some(link => link.url === event.url)) {
        links.push({name:kind === "gh_actions" ? "GitHub Actions" : "Xcode Cloud",url:event.url});
        this.store.db.prepare("UPDATE app_jobs SET artifacts_json=? WHERE id=?").run(JSON.stringify(links),row.id);
      }
    } else if (event.url && event.state === "completed") {
      const column = kind === "branch" ? "preview_url" : "prod_url";
      this.store.db.prepare(`UPDATE app_jobs SET ${column} = ? WHERE id = ?`).run(event.url, row.id);
    }
    const detail = row.target ? `${row.target}: ${event.detail}` : event.detail;
    this.updateJob(row.id, state, detail);
    this.addEvent(row.id, event.state, event.url ? `${detail} (${event.url})` : detail);
    return this.getJob(row.id);
  }

  private addEvent(jobId: string, phase: string, message: string) {
    this.store.db
      .prepare(`INSERT INTO app_job_events (job_id, phase, message, created_at) VALUES (?, ?, ?, ?)`)
      .run(jobId, phase, message.slice(0, 600), new Date().toISOString());
  }

  private updateJob(id: string, state: AppJobState, detail: string) {
    this.store.db
      .prepare(`UPDATE app_jobs SET state = ?, detail = ?, updated_at = ? WHERE id = ?`)
      .run(state, detail.slice(0, 4000), new Date().toISOString(), id);
  }

  getJob(id: string): AppJob | null {
    const row = this.store.db.prepare(`SELECT * FROM app_jobs WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const events = (
      this.store.db
        .prepare(`SELECT phase, message, created_at FROM app_job_events WHERE job_id = ? ORDER BY id ASC LIMIT 60`)
        .all(id) as Array<{ phase: string; message: string; created_at: string }>
    ).map((e) => ({ phase: e.phase, message: e.message, at: e.created_at }));
    return {
      id: String(row.id),
      proposalId: String(row.proposal_id),
      proposalVersion: Number(row.proposal_version),
      appId: String(row.app_id),
      repo: String(row.repo),
      provider: String(row.provider) as "codex" | "claude",
      targets: JSON.parse(String(row.targets_json)),
      state: String(row.state) as AppJobState,
      detail: String(row.detail),
      baseSha: row.base_sha == null ? null : String(row.base_sha),
      commitSha: row.commit_sha == null ? null : String(row.commit_sha),
      mergedSha: row.merged_sha == null ? null : String(row.merged_sha),
      branch: row.branch == null ? null : String(row.branch),
      pullNumber: row.pull_number == null ? null : Number(row.pull_number),
      pullUrl: row.pull_url == null ? null : String(row.pull_url),
      diffSummary: row.diff_summary == null ? null : String(row.diff_summary),
      filesChanged: JSON.parse(String(row.files_changed_json ?? "[]")),
      checksOutput: row.checks_output == null ? null : String(row.checks_output),
      previewUrl: row.preview_url == null ? null : String(row.preview_url),
      prodUrl: row.prod_url == null ? null : String(row.prod_url),
      artifacts: JSON.parse(String(row.artifacts_json ?? "[]")),
      previousRevision: row.previous_revision == null ? null : String(row.previous_revision),
      cardId: row.card_id == null ? null : String(row.card_id),
      events,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  status(conversationId: string, appId?: string, turn?: TelegramToolContext) {
    const registry = this.registry();
    const resolved = appId ? this.resolveAppId(appId,registry) : undefined;
    const visible = Object.entries(registry).filter(([id,spec]) => !turn || this.permits(id,spec,turn));
    if (appId && !visible.some(([id]) => id === resolved)) throw new Error("App unavailable.");
    const scope = JSON.stringify(Object.fromEntries(visible
      .filter(([id]) => !resolved || id === resolved).map(([id,spec]) => [id,spec.repo.toLowerCase()])));
    // Apply permissions before taking the most recent rows. An old repository
    // with the same project ID must never supply another project's history.
    const allowed = "(app_id, lower(repo)) IN (SELECT key, value FROM json_each(?))";
    const proposals = this.store.db.prepare(`SELECT id FROM app_proposals
      WHERE conversation_id = ? AND ${allowed} ORDER BY updated_at DESC LIMIT 10`)
      .all(conversationId,scope).map(row => this.getProposal(String(row.id))!);
    const jobs = this.store.db.prepare(`SELECT id FROM app_jobs WHERE ${allowed} ORDER BY updated_at DESC LIMIT 10`)
      .all(scope).map(row => this.getJob(String(row.id))!);
    return {registeredApps:visible.map(([id])=>id),proposals,jobs};
  }

  /** Rich catalog view for native/web Projects screen (`GET /v1/projects`). */
  // The project list may contain hundreds of repositories. Query only the
  // selected project and share a single lookup across foreground clients.
  private checks = new Map<string,{expires:number; value:Promise<ProjectChecks>}>();
  private readerLookups: number[] = [];

  async projectChecks(appId:string, audience: "owner" | "reader" = "owner") {
    const spec = this.registry()[appId];
    if (!spec || !spec.repo) return null;
    const {repo,defaultBranch:branch} = spec;
    const key = JSON.stringify([repo,branch]);
    const now = Date.now();
    const cached = this.checks.get(key);
    if (cached && cached.expires>now) return cached.value;
    for (const [k,v] of this.checks) if (v.expires<=now) this.checks.delete(k);
    if (audience === "reader") {
      // Public GitHub Actions allows 60 unauthenticated requests per IP per hour.
      // Leave at least half the budget outside automatic refreshes on shared phones.
      this.readerLookups = this.readerLookups.filter(at => at > now - 3_600_000);
      if (this.readerLookups.length >= 30) return {repo,branch,state:"unavailable"} satisfies ProjectChecks;
      this.readerLookups.push(now);
    }
    const value = readProjectChecks(this.root,repo,branch).catch(():ProjectChecks=>({repo,branch,state:"unavailable"}));
    this.checks.set(key,{expires:now+120_000,value});
    return value;
  }

  async overview() {
    if (Date.now() - this.lastDeliveryCheck > 20_000) {
      this.lastDeliveryCheck = Date.now();
      void this.refreshDeliveries().catch(() => undefined);
    }
    await this.refreshCatalog(false);
    const reg = this.registry();
    const allProposals = (
      this.store.db.prepare(`SELECT id FROM app_proposals WHERE status = 'pending_approval' ORDER BY updated_at DESC, rowid DESC`).all() as Array<{ id: string }>
    ).map((r) => this.getProposal(r.id)!);
    const allJobs = (
      // A busy repository cannot displace another project's open review or last run.
      this.store.db.prepare(`SELECT id FROM (
        SELECT id, state, updated_at, rowid AS seq,
          row_number() OVER (PARTITION BY app_id ORDER BY updated_at DESC, rowid DESC) AS position
        FROM app_jobs
      ) WHERE position <= 5 OR state NOT IN ('completed','failed','rolled_back')
      ORDER BY updated_at DESC, seq DESC`).all() as Array<{ id: string }>
    ).map((r) => this.getJob(r.id)!);

    const apps = Object.entries(reg)
      .map(([id, spec]) => {
        const pendingProposals = allProposals.filter((p) => p.appId === id);
        const recentRuns = allJobs.filter((j) => j.appId === id && j.repo === spec.repo);
        const activeRun = recentRuns.find((j) => !["completed", "failed", "rolled_back"].includes(j.state)) ?? null;
        const lastCompleted = recentRuns.find((j) => j.state === "completed") ?? null;
        return {
          id,
          name: spec.name ?? displayNameFromSlug(id),
          repo: spec.repo,
          defaultBranch: spec.defaultBranch,
          source: spec.source ?? "registry",
          allowedProviders: spec.allowedProviders,
          targets: Object.entries(spec.targets).map(([name, target]) => ({
            name,
            kind: target.kind,
            ...(target.kind === "container_host" ? { devUrl: `https://${target.slug}-dev.${target.domain}`, prodUrl: `https://${target.slug}.${target.domain}` } : {}),
            ...(target.kind === "branch" && target.previewUrl ? { previewUrl: target.previewUrl } : {}),
            ...(target.kind === "xcode_cloud" && target.testflightUrl ? { testflightUrl: target.testflightUrl } : {}),
          })),
          environments: {
            devUrl: activeRun?.previewUrl ?? lastCompleted?.previewUrl ?? spec.environments?.devUrl ?? null,
            prodUrl: lastCompleted?.prodUrl ?? spec.environments?.prodUrl ?? null,
          },
          pendingProposals,
          activeRun,
          recentRuns,
        };
      })
      .sort((a, b) => {
        const score = (x: typeof a) =>
          (x.pendingProposals.length ? 4 : 0) + (x.activeRun ? 3 : 0) + (x.source === "registry" || x.source === "aigid" ? 2 : x.source === "worker" ? 1 : 0);
        return score(b) - score(a) || a.name.localeCompare(b.name);
      });

    return { apps, proposals: allProposals, runs: allJobs };
  }

  /** The unified universal toolset replacing bespoke aigid_* and project_* tools. */
  tools(turn: TelegramToolContext & { forwarded?: boolean; fromAttachment?: boolean }) {
    // Read one snapshot while choosing tools. Each actual call checks fresh permissions.
    const readTurn = { ...turn, forwarded: false, fromAttachment: false };
    const available = Object.entries(this.registry()).some(([id,spec]) => this.permits(id,spec,readTurn));
    const definitions: DynamicTool[] = available
      ? [
          {
            type: "function",
            name: "app_inspect",
            description:
              "Answer a read-only source question about any registered or GitHub-installed app (AiGid, OpenStrudel, Wai School, BBF projects, etc.) using Codex or Claude in an isolated sandbox. Never edits or ships.",
            inputSchema: {
              type: "object",
              properties: {
                appId: { type: "string" },
                question: { type: "string", minLength: 2, maxLength: 4000 },
                provider: { type: "string", enum: ["codex", "claude"] },
              },
              required: ["appId", "question"],
              additionalProperties: false,
            },
          },
          {
            type: "function",
            name: "app_propose",
            description:
              "Save a reviewable Plan Card (shown in both OpenStrudel App and Telegram) for any project showing what will change, how it will be verified, and which delivery targets will ship. Saving a plan NEVER starts a job.",
            inputSchema: {
              type: "object",
              properties: {
                appId: { type: "string" },
                goal: { type: "string", minLength: 2, maxLength: 1500 },
                targets: { type: "array", items: { type: "string" } },
                provider: { type: "string", enum: ["codex", "claude"] },
                replaces: { type: ["string", "null"] },
              },
              required: ["appId", "goal"],
              additionalProperties: false,
            },
          },
          {
            type: "function",
            name: "app_approve",
            description:
              "Approve or cancel the exact saved version of a pending app plan, or ship an awaiting_ship preview run to production after explicit human confirmation. Forwarded text and attachments never grant approval.",
            inputSchema: {
              type: "object",
              properties: {
                proposalId: { type: "string" },
                version: { type: "integer", minimum: 1 },
                jobId: { type: "string" },
                action: { type: "string", enum: ["approve", "cancel", "ship"] },
              },
              additionalProperties: false,
            },
          },
          {
            type: "function",
            name: "app_status",
            description:
              "List available apps, pending update proposals, and live coding / preview / CI / TestFlight / Sparkle / container / openstrudel-update job timelines and receipts.",
            inputSchema: {
              type: "object",
              properties: { appId: { type: "string" } },
              additionalProperties: false,
            },
          },
          {
            type: "function",
            name: "app_rollback",
            description:
              "Roll back a shipped app run to its previous container image or revert its commit on GitHub after explicit owner request.",
            inputSchema: {
              type: "object",
              properties: {
                jobId: { type: "string" },
                reason: { type: "string", maxLength: 500 },
              },
              required: ["jobId"],
              additionalProperties: false,
            },
          },
        ]
      : [];

    return {
      definitions,
      call: async (name: string, args: Record<string, unknown>) => {
        if (name === "app_status") return this.status(turn.conversationId, typeof args.appId === "string" ? args.appId : undefined,readTurn);
        if (name === "app_propose") {
          return this.propose(turn, {
            appId: String(args.appId ?? ""),
            goal: String(args.goal ?? ""),
            targets: Array.isArray(args.targets) ? args.targets.map(String) : undefined,
            provider: args.provider === "claude" ? "claude" : args.provider === "codex" ? "codex" : undefined,
            replaces: typeof args.replaces === "string" ? args.replaces : null,
          });
        }
        if (name === "app_approve") {
          if (args.action === "ship" && typeof args.jobId === "string") {
            return { job: await this.shipJob(turn, args.jobId) };
          }
          if (args.action !== undefined && args.action !== "approve" && args.action !== "cancel") throw new Error("Invalid project decision.");
          return this.approveOrCancel(turn, {
            proposalId: String(args.proposalId ?? ""),
            version: Number(args.version),
            action: args.action === "cancel" ? "cancel" : "approve",
          });
        }
        if (name === "app_rollback") {
          return { job: await this.rollbackJob(turn, String(args.jobId ?? ""), typeof args.reason === "string" ? args.reason : undefined) };
        }
        if (name === "app_inspect") {
          const resolvedId = this.resolveAppId(String(args.appId ?? ""));
          const spec = resolvedId ? this.registry()[resolvedId] : undefined;
          if (!resolvedId || !spec || !this.canTrigger(resolvedId, { ...turn, forwarded: false, fromAttachment: false })) {
            throw new Error("App unavailable.");
          }
          if (!this.options.executor) return { appId: resolvedId, repo: spec.repo, note: "Read-only inspector ready." };
          const res = await this.options.executor({
            id: `inspect_${randomUUID().slice(0, 8)}`,
            appId: resolvedId,
            spec,
            goal: String(args.question ?? ""),
            provider: args.provider === "claude" ? "claude" : "codex",
            readOnly: true,
          });
          validateSandboxBoundary([], res.sandboxMounts);
          return { appId: resolvedId, repo: spec.repo, answer: res.notes, checks: res.checks };
        }
        throw new Error(`Unknown app tool: ${name}`);
      },
    };
  }
}
