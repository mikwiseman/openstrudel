import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Store } from "./store.js";
import type { DynamicTool } from "./types.js";
import type { ServerShell } from "./server-shell.js";
import type { TelegramToolContext } from "./telegram-tools.js";

/**
 * Universal 4-Tool Prompt-to-Ship Engine (Second Brain v5.1).
 * Replaces 18 overlapping build tools, 4 parallel paths, and the separate wolf-dev build VPS:
 *   1. Declarative App Registry (`apps.json` / `apps.registry.v1` setting): 5 lines per app.
 *   2. Four generic tools (`app_inspect`, `app_propose`, `app_approve`, `app_status`) available
 *      from both the 1 Telegram Orchestrator Bot and the Developer Employee in OpenStrudel App.
 *   3. Reuses Home's existing Codex AND Claude accounts inside an ephemeral zero-secret sandbox.
 *   4. Native platform CI handles 100% of heavy builds, signing, and atomic rollback:
 *      Xcode Cloud (iOS), GitHub Actions (Android, Web, signed macOS Sparkle), and `openstrudel-update` (Home).
 */

const repoPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;
const appIdPattern = /^[a-z0-9][a-z0-9-]{0,48}$/;

const targetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("xcode_cloud"), branchPrefix: z.string().min(1).default("release/testflight-"), testflightUrl: z.string().url().optional() }),
  z.object({ kind: z.literal("gh_actions"), workflow: z.string().regex(/^[A-Za-z0-9._-]+\.ya?ml$/), sparkleFeed: z.string().url().optional() }),
  z.object({ kind: z.literal("openstrudel_update"), preserveContainers: z.array(z.string()).default(["openstrudel-review-home-1"]) }),
  z.object({ kind: z.literal("vercel") }),
  z.object({ kind: z.literal("pages") }),
  z.object({ kind: z.literal("pr_only") }),
]);

export const appSpecSchema = z.object({
  repo: z.string().regex(repoPattern),
  defaultBranch: z.string().min(1).default("main"),
  approvers: z.object({
    owners: z.array(z.string().min(1)).default([]),
    devices: z.array(z.string().min(1)).default([]),
    groups: z.array(z.string().min(1)).default([]),
  }),
  targets: z.record(z.string(), targetSchema),
  allowedProviders: z.array(z.enum(["codex", "claude"])).default(["codex", "claude"]),
});

export const appRegistrySchema = z.record(z.string().regex(appIdPattern), appSpecSchema);
export type AppSpec = z.infer<typeof appSpecSchema>;
export type AppRegistry = z.infer<typeof appRegistrySchema>;
export type AppTarget = z.infer<typeof targetSchema>;

const FORBIDDEN_MOUNT_RE = /(\.data|\.ssh|\.openstrudel\/sparkle-key|\.appstoreconnect|private-key\.pem|server-shell|LocalConnection\.json)/i;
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
  createdAt: string;
  updatedAt: string;
}

export interface AppJob {
  id: string;
  proposalId: string;
  proposalVersion: number;
  appId: string;
  repo: string;
  provider: "codex" | "claude";
  targets: string[];
  state: "queued" | "coding" | "dispatched" | "completed" | "failed";
  detail: string;
  createdAt: string;
  updatedAt: string;
}

export interface SandboxExecutionResult {
  notes: string;
  checks: string;
  touchedPaths: string[];
  sandboxMounts: string[];
  commitSha?: string;
  pullUrl?: string;
}

export type AppCodingExecutor = (job: {
  id: string;
  appId: string;
  spec: AppSpec;
  goal: string;
  provider: "codex" | "claude";
  readOnly: boolean;
}) => Promise<SandboxExecutionResult>;

export type AppTargetDispatcher = (input: {
  job: AppJob;
  spec: AppSpec;
  targetName: string;
  target: AppTarget;
  commitSha?: string;
}) => Promise<{ status: "dispatched" | "completed"; detail: string }>;

const REGISTRY_SETTING = "apps.registry.v1";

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

export class AppUpdater {
  constructor(
    private readonly store: Store,
    private readonly root: string,
    private readonly options: {
      executor?: AppCodingExecutor;
      dispatcher?: AppTargetDispatcher;
      shell?: ServerShell;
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
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  registry(): AppRegistry {
    const saved = this.store.getSetting(REGISTRY_SETTING);
    if (saved) return appRegistrySchema.parse(JSON.parse(saved));
    const file = join(this.root, ".data/apps.json");
    if (existsSync(file)) return appRegistrySchema.parse(JSON.parse(readFileSync(file, "utf8")));
    return {};
  }

  registerApp(appId: string, spec: AppSpec): AppRegistry {
    if (!appIdPattern.test(appId)) throw new Error("Invalid app ID (use lowercase letters, digits, hyphens).");
    const parsed = appSpecSchema.parse(spec);
    const next: AppRegistry = { ...this.registry(), [appId]: parsed };
    this.store.setSetting(REGISTRY_SETTING, JSON.stringify(next));
    return next;
  }

  canTrigger(appId: string, turn: TelegramToolContext & { forwarded?: boolean; fromAttachment?: boolean }): boolean {
    const spec = this.registry()[appId];
    if (!spec) return false;
    // Hard guardrail: scheduled jobs, forwarded text, or revoked access can NEVER trigger code edits or deploys
    if (turn.scheduled || turn.access === false || turn.forwarded || turn.fromAttachment) return false;
    if (turn.channel === "api") {
      return turn.byOwner === true && (spec.approvers.devices.length === 0 || Boolean(turn.deviceId && spec.approvers.devices.includes(turn.deviceId)));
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
    const spec = this.registry()[input.appId];
    if (!spec) throw new Error(`Unknown app "${input.appId}". Register it in apps.json first.`);
    if (!this.canTrigger(input.appId, turn)) throw new Error("You are not authorized to propose updates for this app in this chat.");
    const goal = input.goal.trim();
    if (!goal || goal.length > 1500) throw new Error("Keep the update plan between 1 and 1500 characters.");
    const targets = input.targets?.length ? input.targets : [Object.keys(spec.targets)[0]!];
    for (const t of targets) {
      if (!spec.targets[t]) throw new Error(`Unknown delivery target "${t}" for ${input.appId}.`);
    }
    const provider = input.provider ?? spec.allowedProviders[0] ?? "codex";
    if (!spec.allowedProviders.includes(provider)) throw new Error(`Provider "${provider}" is not enabled for ${input.appId}.`);

    const now = new Date().toISOString();
    const existing = input.replaces ? this.getProposal(input.replaces) : null;
    if (input.replaces && (!existing || existing.conversationId !== turn.conversationId || existing.appId !== input.appId)) {
      throw new Error("Matching pending proposal not found in this chat.");
    }
    const id = existing ? existing.id : `prop_${randomUUID().slice(0, 8)}`;
    const version = existing ? existing.version + 1 : 1;
    this.store.db
      .prepare(
        `INSERT INTO app_proposals (id, version, app_id, repo, conversation_id, goal, targets_json, provider, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           version = excluded.version,
           goal = excluded.goal,
           targets_json = excluded.targets_json,
           provider = excluded.provider,
           status = 'pending_approval',
           updated_at = excluded.updated_at`,
      )
      .run(id, version, input.appId, spec.repo, turn.conversationId, goal, JSON.stringify(targets), provider, now, now);
    return this.getProposal(id)!;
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
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async approveOrCancel(
    turn: TelegramToolContext & { forwarded?: boolean; fromAttachment?: boolean },
    input: { proposalId: string; version: number; action?: "approve" | "cancel" },
  ): Promise<{ proposal: AppProposal; job?: AppJob }> {
    const proposal = this.getProposal(input.proposalId);
    if (!proposal || proposal.conversationId !== turn.conversationId) {
      throw new Error("Proposal not found in this conversation.");
    }
    if (!this.canTrigger(proposal.appId, turn)) {
      throw new Error("Approval rejected: untrusted trigger or unauthorized requester.");
    }
    if (proposal.status !== "pending_approval") {
      throw new Error(`Proposal ${proposal.id} is already ${proposal.status}.`);
    }
    if (proposal.version !== input.version) {
      throw new Error(`Stale proposal version (expected v${proposal.version}, received v${input.version}). Review and approve the latest card.`);
    }

    const now = new Date().toISOString();
    if (input.action === "cancel") {
      this.store.db.prepare(`UPDATE app_proposals SET status = 'cancelled', updated_at = ? WHERE id = ?`).run(now, proposal.id);
      return { proposal: this.getProposal(proposal.id)! };
    }

    const spec = this.registry()[proposal.appId]!;
    this.store.db.prepare(`UPDATE app_proposals SET status = 'approved', updated_at = ? WHERE id = ?`).run(now, proposal.id);
    const jobId = `job_${randomUUID().slice(0, 8)}`;
    this.store.db
      .prepare(
        `INSERT INTO app_jobs (id, proposal_id, proposal_version, app_id, repo, provider, targets_json, state, detail, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 'Approved; starting ephemeral sandbox run.', ?, ?)`,
      )
      .run(jobId, proposal.id, proposal.version, proposal.appId, proposal.repo, proposal.provider, JSON.stringify(proposal.targets), now, now);

    if (this.options.executor) {
      try {
        this.updateJob(jobId, "coding", `Running ${proposal.provider} in zero-secret ephemeral sandbox.`);
        const execResult = await this.options.executor({
          id: jobId,
          appId: proposal.appId,
          spec,
          goal: proposal.goal,
          provider: proposal.provider,
          readOnly: false,
        });
        validateSandboxBoundary(execResult.touchedPaths, execResult.sandboxMounts);

        const receipts: string[] = [execResult.notes];
        if (execResult.pullUrl) receipts.push(`PR: ${execResult.pullUrl}`);
        let finalState: AppJob["state"] = "completed";

        for (const targetName of proposal.targets) {
          const target = spec.targets[targetName]!;
          if (target.kind === "openstrudel_update" && this.options.shell) {
            const shellTools = this.options.shell.tools(turn);
            if (!shellTools.definitions.length) throw new Error("openstrudel-update is unavailable in this chat.");
            await shellTools.call({ command: "openstrudel-update", background: true, timeoutSeconds: 3600 });
            receipts.push(`home: openstrudel-update dispatched (preserving ${target.preserveContainers.join(", ")})`);
            finalState = "dispatched";
          } else if (this.options.dispatcher) {
            const d = await this.options.dispatcher({
              job: this.getJob(jobId)!,
              spec,
              targetName,
              target,
              commitSha: execResult.commitSha,
            });
            receipts.push(`${targetName}: ${d.detail}`);
            if (d.status === "dispatched") finalState = "dispatched";
          } else {
            receipts.push(`${targetName}: queued via ${target.kind}`);
            finalState = "dispatched";
          }
        }
        this.updateJob(jobId, finalState, receipts.join("\n"));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.updateJob(jobId, "failed", msg);
        throw err;
      }
    }

    return { proposal: this.getProposal(proposal.id)!, job: this.getJob(jobId)! };
  }

  private updateJob(id: string, state: AppJob["state"], detail: string) {
    this.store.db
      .prepare(`UPDATE app_jobs SET state = ?, detail = ?, updated_at = ? WHERE id = ?`)
      .run(state, detail.slice(0, 4000), new Date().toISOString(), id);
  }

  getJob(id: string): AppJob | null {
    const row = this.store.db.prepare(`SELECT * FROM app_jobs WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      proposalId: String(row.proposal_id),
      proposalVersion: Number(row.proposal_version),
      appId: String(row.app_id),
      repo: String(row.repo),
      provider: String(row.provider) as "codex" | "claude",
      targets: JSON.parse(String(row.targets_json)),
      state: String(row.state) as AppJob["state"],
      detail: String(row.detail),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  status(conversationId: string, appId?: string) {
    const proposals = (this.store.db
      .prepare(`SELECT id FROM app_proposals WHERE conversation_id = ? ${appId ? "AND app_id = ?" : ""} ORDER BY updated_at DESC LIMIT 10`)
      .all(...(appId ? [conversationId, appId] : [conversationId])) as Array<{ id: string }>)
      .map((r) => this.getProposal(r.id)!);
    const jobs = (this.store.db
      .prepare(`SELECT id FROM app_jobs ${appId ? "WHERE app_id = ?" : ""} ORDER BY updated_at DESC LIMIT 10`)
      .all(...(appId ? [appId] : [])) as Array<{ id: string }>)
      .map((r) => this.getJob(r.id)!);
    return { registeredApps: Object.keys(this.registry()), proposals, jobs };
  }

  /** The 4 generic tools replacing 18 bespoke aigid_* and project_* tools. */
  tools(turn: TelegramToolContext & { forwarded?: boolean; fromAttachment?: boolean }) {
    const availableApps = Object.keys(this.registry()).filter((id) => this.canTrigger(id, { ...turn, forwarded: false }));
    const definitions: DynamicTool[] = availableApps.length
      ? [
          {
            type: "function",
            name: "app_inspect",
            description: "Answer a read-only source question about any registered app (AiGid, OpenStrudel, or any app in apps.json) using Home's Codex or Claude account. Never edits or ships.",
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
            description: "Save a reviewable update Plan Card for any registered app (AiGid, OpenStrudel, etc.) showing what will change, how it will be verified, and which delivery targets will ship. Saving a plan NEVER starts a job.",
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
            description: "Approve (or cancel) the exact saved version of a pending app update plan after explicit human confirmation. Forwarded text and attachments never grant approval.",
            inputSchema: {
              type: "object",
              properties: {
                proposalId: { type: "string" },
                version: { type: "integer", minimum: 1 },
                action: { type: "string", enum: ["approve", "cancel"] },
              },
              required: ["proposalId", "version"],
              additionalProperties: false,
            },
          },
          {
            type: "function",
            name: "app_status",
            description: "List registered apps, pending update proposals, and live coding / CI / TestFlight / Sparkle / openstrudel-update job receipts.",
            inputSchema: {
              type: "object",
              properties: { appId: { type: "string" } },
              additionalProperties: false,
            },
          },
        ]
      : [];

    return {
      definitions,
      call: async (name: string, args: Record<string, unknown>) => {
        if (name === "app_status") return this.status(turn.conversationId, typeof args.appId === "string" ? args.appId : undefined);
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
          return this.approveOrCancel(turn, {
            proposalId: String(args.proposalId ?? ""),
            version: Number(args.version),
            action: args.action === "cancel" ? "cancel" : "approve",
          });
        }
        if (name === "app_inspect") {
          const appId = String(args.appId ?? "");
          const spec = this.registry()[appId];
          if (!spec || !this.canTrigger(appId, { ...turn, forwarded: false })) throw new Error("App unavailable.");
          if (!this.options.executor) return { appId, repo: spec.repo, note: "Read-only inspector ready." };
          const res = await this.options.executor({
            id: `inspect_${randomUUID().slice(0, 8)}`,
            appId,
            spec,
            goal: String(args.question ?? ""),
            provider: args.provider === "claude" ? "claude" : "codex",
            readOnly: true,
          });
          validateSandboxBoundary([], res.sandboxMounts);
          return { appId, repo: spec.repo, answer: res.notes, checks: res.checks };
        }
        throw new Error(`Unknown app tool: ${name}`);
      },
    };
  }
}
