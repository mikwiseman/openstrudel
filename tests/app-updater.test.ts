import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.js";
import { AppUpdater, validateSandboxBoundary } from "../src/app-updater.js";
import { summarizeUnifiedPatch } from "../src/github.js";
import { OpenStrudelRuntime } from "../src/runtime.js";
import { createEngine } from "../src/codex.js";

function withUpdater(options: ConstructorParameters<typeof AppUpdater>[2] = {}) {
  const dir = mkdtempSync(join(tmpdir(), "os-app-updater-"));
  const store = new Store(join(dir, "home.sqlite"));
  const updater = new AppUpdater(store, dir, options);
  updater.registerApp("aigid", {
    repo: "mikwiseman/ai-gid",
    defaultBranch: "main",
    approvers: { owners: ["111"], devices: ["dev-mik"], groups: ["-900"] },
    targets: {
      ios: { kind: "xcode_cloud", branchPrefix: "release/testflight-" },
      android: { kind: "gh_actions", workflow: "android-qa.yml" },
    },
    allowedProviders: ["codex", "claude"],
  });
  updater.registerApp("openstrudel", {
    repo: "mikwiseman/openstrudel",
    defaultBranch: "main",
    approvers: { owners: ["111"], devices: ["dev-mik"], groups: [] },
    targets: {
      home: { kind: "openstrudel_update", preserveContainers: ["openstrudel-review-home-1"] },
      macos: { kind: "gh_actions", workflow: "release-macos.yml", sparkleFeed: "https://waiwai.is/openstrudel/updates/appcast.xml" },
    },
    allowedProviders: ["codex", "claude"],
  });
  const cleanup = () => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  };
  return { store, updater, cleanup };
}

describe("Ship 4B: Universal 4-Tool Prompt-to-Ship Engine (Board G)", () => {
  it("exposes the 5 universal app tools replacing 18 bespoke aigid_*/project_* tools", () => {
    const { store, updater, cleanup } = withUpdater();
    try {
      const conv = store.getOrCreateConversation({ channel: "api", externalId: "owner-dev" });
      const apiTurn = { channel: "api" as const, conversationId: conv.id, messageId: "m1", byOwner: true, deviceId: "dev-mik" };
      const { definitions } = updater.tools(apiTurn);
      expect(definitions.map((d) => d.name)).toEqual(["app_inspect", "app_propose", "app_approve", "app_status", "app_rollback"]);
    } finally {
      cleanup();
    }
  });

  it("blocks forwarded approvals, stale versions, non-owners, workflow edits, and sensitive sandbox mounts", async () => {
    const { store, updater, cleanup } = withUpdater({
      executor: async () => ({
        notes: "Attempted workflow edit",
        checks: "none",
        touchedPaths: ["src/ask.ts", ".github/workflows/release-macos.yml"],
        sandboxMounts: ["/work/repo"],
      }),
    });
    try {
      const conv = store.getOrCreateConversation({ channel: "telegram", externalId: "111" });
      const mikDm = { channel: "telegram" as const, conversationId: conv.id, messageId: "m1", telegramSenderId: "111" };
      const grishaDm = { channel: "telegram" as const, conversationId: conv.id, messageId: "m2", telegramSenderId: "222" };

      // Non-owner cannot propose OpenStrudel self-update
      expect(() => updater.propose(grishaDm, { appId: "openstrudel", goal: "Change auth" })).toThrow(/not authorized/i);

      // Proposal alone NEVER starts a job
      const v1 = updater.propose(mikDm, { appId: "openstrudel", goal: "Tighten ask timeout", targets: ["home"] });
      expect(v1.status).toBe("pending_approval");
      expect(updater.status(conv.id).jobs).toHaveLength(0);

      // Forwarded message cannot approve
      await expect(
        updater.approveOrCancel({ ...mikDm, forwarded: true }, { proposalId: v1.id, version: 1 }),
      ).rejects.toThrow(/untrusted trigger/i);

      // Editing bumps version; approving stale v1 fails
      const v2 = updater.propose(mikDm, { appId: "openstrudel", goal: "Tighten ask timeout + add logging", targets: ["home"], replaces: v1.id });
      expect(v2.version).toBe(2);
      await expect(updater.approveOrCancel(mikDm, { proposalId: v1.id, version: 1 })).rejects.toThrow(/Stale proposal version/i);

      // Executor touching .github/workflows/ is hard-blocked
      await expect(updater.approveOrCancel(mikDm, { proposalId: v2.id, version: 2 })).rejects.toThrow(/never modify GitHub workflows/i);

      // Sandbox mounting Home .data or Sparkle key is hard-blocked
      expect(() => validateSandboxBoundary(["src/ask.ts"], ["/work/repo", "/Users/mikwiseman/.openstrudel/sparkle-key"])).toThrow(/sensitive path/i);
    } finally {
      cleanup();
    }
  });

  it("updates AiGid (via Claude + Xcode Cloud & GH Actions) and OpenStrudel self-update (Home + Mac Sparkle) through the exact same 4 tools", async () => {
    const dispatched: Array<{ appId: string; target: string; kind: string }> = [];
    const shellCommands: string[] = [];
    const fakeShell = {
      tools: () => ({
        definitions: [{ type: "function", name: "run_server_command", description: "", inputSchema: {} }],
        call: async (args: Record<string, unknown>) => {
          shellCommands.push(String(args.command));
          return { started: true };
        },
      }),
    } as any;

    const { store, updater, cleanup } = withUpdater({
      shell: fakeShell,
      executor: async (job) => ({
        notes: `Implemented "${job.goal}" using ${job.provider}`,
        checks: "All unit tests passed",
        touchedPaths: job.appId === "aigid" ? ["ios/MapView.swift", "android/MapScreen.kt"] : ["src/triage.ts"],
        sandboxMounts: ["/work/repo"],
        commitSha: "a".repeat(40),
        pullUrl: `https://github.com/${job.spec.repo}/pull/42`,
      }),
      dispatcher: async ({ job, targetName, target }) => {
        dispatched.push({ appId: job.appId, target: targetName, kind: target.kind });
        return { status: "dispatched", detail: `Dispatched ${target.kind}` };
      },
    });

    try {
      const conv = store.getOrCreateConversation({ channel: "telegram", externalId: "111" });
      const mikDm = { channel: "telegram" as const, conversationId: conv.id, messageId: "m1", telegramSenderId: "111" };
      const { call } = updater.tools(mikDm);

      // 1. Update AiGid using Claude -> Xcode Cloud (iOS) + GitHub Actions (Android)
      const aigidPlan = (await call("app_propose", {
        appId: "aigid",
        goal: "Fix pin zoom flicker on map",
        targets: ["ios", "android"],
        provider: "claude",
      })) as any;
      const aigidApproved = (await call("app_approve", { proposalId: aigidPlan.id, version: aigidPlan.version })) as any;
      expect(aigidApproved.job.provider).toBe("claude");
      expect(aigidApproved.job.state).toBe("dispatched");

      // 2. Self-update OpenStrudel -> openstrudel-update (preserving review container) + macOS Sparkle CI
      const osPlan = (await call("app_propose", {
        appId: "openstrudel",
        goal: "Ship 2-card settings and triage",
        targets: ["home", "macos"],
        provider: "codex",
      })) as any;
      const osApproved = (await call("app_approve", { proposalId: osPlan.id, version: osPlan.version })) as any;
      expect(osApproved.job.state).toBe("dispatched");
      expect(osApproved.job.detail).toContain("openstrudel-review-home-1");
      expect(shellCommands).toEqual(["openstrudel-update"]);
      expect(dispatched).toEqual([
        { appId: "aigid", target: "ios", kind: "xcode_cloud" },
        { appId: "aigid", target: "android", kind: "gh_actions" },
        { appId: "openstrudel", target: "macos", kind: "gh_actions" },
      ]);
    } finally {
      cleanup();
    }
  });

  it("supports BBF-style dual dev+prod container_host flow: preview -> awaiting_ship -> ship -> 1-tap rollback", async () => {
    const phases: string[] = [];
    const { store, updater, cleanup } = withUpdater({
      executor: async (job) => ({
        notes: "Added dark chart legend",
        checks: "pytest 14/14 passed",
        touchedPaths: ["app/main.py", "app/static/index.html"],
        sandboxMounts: ["/work/repo"],
        baseSha: "1".repeat(40),
        commitSha: "2".repeat(40),
        branch: "wolf/project-11111111-2222-3333-4444-555555555555",
        pullNumber: 7,
        pullUrl: `https://github.com/${job.spec.repo}/pull/7`,
        diffSummary: "2 files (+24 / -6)",
      }),
      dispatcher: async ({ target, phase }) => {
        phases.push(`${target.kind}:${phase}`);
        if (phase === "preview") {
          return { status: "completed", detail: "Dev preview live", previewUrl: "https://calc-dev.apps.waiwai.is" };
        }
        return {
          status: "completed",
          detail: "Production promoted",
          prodUrl: "https://calc.apps.waiwai.is",
          previousRevision: "sha256:prev123",
        };
      },
      rollback: async ({ job }) => ({
        detail: `Restored ${job.previousRevision ?? "prev"}`,
        prodUrl: "https://calc.apps.waiwai.is",
      }),
    });

    try {
      updater.registerApp("calc", {
        repo: "mikwiseman/bbf-calc",
        name: "BBF Calc",
        defaultBranch: "main",
        approvers: { owners: ["111"], devices: [], groups: [] },
        targets: {
          prod: { kind: "container_host", domain: "apps.waiwai.is", slug: "calc", env: "prod" },
        },
        allowedProviders: ["codex", "claude"],
      });

      const conv = store.getOrCreateConversation({ channel: "api", externalId: "owner-projects" });
      const ownerTurn = { channel: "api" as const, conversationId: conv.id, messageId: "m1", byOwner: true };

      const plan = updater.propose(ownerTurn, { appId: "calc", goal: "Add dark legend to calculator", targets: ["prod"] });
      const built = await updater.approveOrCancel(ownerTurn, { proposalId: plan.id, version: plan.version });
      expect(built.job?.state).toBe("awaiting_ship");
      expect(built.job?.previewUrl).toBe("https://calc-dev.apps.waiwai.is");
      expect(built.job?.diffSummary).toBe("2 files (+24 / -6)");
      expect(phases).toEqual(["container_host:preview"]);

      const shipped = await updater.shipJob(ownerTurn, built.job!.id);
      expect(shipped.state).toBe("completed");
      expect(shipped.prodUrl).toBe("https://calc.apps.waiwai.is");
      expect(shipped.previousRevision).toBe("sha256:prev123");
      expect(phases).toEqual(["container_host:preview", "container_host:prod"]);

      const rolled = await updater.rollbackJob(ownerTurn, shipped.id, "Bad spacing");
      expect(rolled.state).toBe("rolled_back");
      expect(rolled.detail).toContain("sha256:prev123");
      expect(rolled.events.map((e) => e.phase)).toContain("rolled_back");
    } finally {
      cleanup();
    }
  });

  it("auto-discovers live project-worker and aigid-testflight configs and summarizes unified patches", async () => {
    const dir = mkdtempSync(join(tmpdir(), "os-app-auto-"));
    const store = new Store(join(dir, "home.sqlite"));
    try {
      mkdirSync(join(dir, ".data/project-worker"), { recursive: true });
      mkdirSync(join(dir, ".data/aigid-testflight"), { recursive: true });
      writeFileSync(
        join(dir, ".data/project-worker/config.json"),
        JSON.stringify({
          host: "2.28.238.150",
          user: "wolf-build",
          telegram: ["111"],
          devices: [],
          releases: { "mikwiseman/openstrudel": "home", "mikwiseman/mikwiseman-web": "vercel" },
          packages: { "mikwiseman/ai-gid": ["android"] },
          sourceRepositories: ["mikwiseman/wai-school"],
          portfolio: { "waiwai-is/hello": { branch: "main", delivery: "branch" } },
        }),
      );
      writeFileSync(
        join(dir, ".data/aigid-testflight/config.json"),
        JSON.stringify({
          repository: "mikwiseman/ai-gid",
          accountEmail: "mik@example.com",
          telegram: ["111"],
          devices: [],
          groups: ["-900"],
          testflightUrl: "https://testflight.apple.com/join/abc",
        }),
      );
      const updater = new AppUpdater(store, dir);
      const reg = updater.registry();
      expect(reg["ai-gid"]?.targets.ios?.kind).toBe("xcode_cloud");
      expect(reg["ai-gid"]?.targets.android?.kind).toBe("package");
      expect(reg["openstrudel"]?.targets.home?.kind).toBe("openstrudel_update");
      expect(reg["openstrudel"]?.targets.macos?.kind).toBe("gh_actions");
      expect(reg["hello"]?.targets.preview?.kind).toBe("branch");
      expect(updater.resolveAppId("AiGid")).toBe("ai-gid");

      const patch = [
        "diff --git a/src/a.ts b/src/a.ts",
        "--- a/src/a.ts",
        "+++ b/src/a.ts",
        "@@ -1 +1,2 @@",
        "-old",
        "+new1",
        "+new2",
      ].join("\n");
      expect(summarizeUnifiedPatch(patch)).toEqual({ filesChanged: ["src/a.ts"], diffSummary: "1 file (+2 / -1)" });
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exposes /v1/projects HTTP endpoints and syncs project Plan Cards with Cards API", async () => {
    const dir = mkdtempSync(join(tmpdir(), "os-app-http-"));
    const runtime = new OpenStrudelRuntime({
      dbPath: join(dir, "home.sqlite"),
      rootDirectory: dir,
      engine: createEngine({ mode: "mock" }),
      startTelegram: false,
      apiToken: "test-owner-token",
    });
    const addr = await runtime.start();
    const base = `http://${addr.host}:${addr.port}`;
    const headers = { Authorization: "Bearer test-owner-token", "Content-Type": "application/json" };
    try {
      const regRes = await fetch(`${base}/v1/projects`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          id: "aigid",
          spec: {
            repo: "mikwiseman/ai-gid",
            name: "AiGid",
            defaultBranch: "main",
            approvers: { owners: ["111"], devices: [], groups: [] },
            targets: { ios: { kind: "xcode_cloud", branchPrefix: "release/testflight-" } },
            allowedProviders: ["codex", "claude"],
          },
        }),
      });
      expect(regRes.status).toBe(200);
      const list = (await regRes.json()) as any;
      expect(list.apps.some((a: any) => a.id === "aigid")).toBe(true);

      const propRes = await fetch(`${base}/v1/projects/aigid/propose`, {
        method: "POST",
        headers,
        body: JSON.stringify({ goal: "Improve map zoom smoothness", targets: ["ios"], provider: "claude" }),
      });
      expect(propRes.status).toBe(201);
      const { proposal } = (await propRes.json()) as any;
      expect(proposal.appId).toBe("aigid");
      expect(proposal.version).toBe(1);

      // Plan Card is automatically raised in /v1/cards
      await new Promise((r) => setTimeout(r, 30));
      const cardsRes = await fetch(`${base}/v1/cards`, { headers });
      const cards = (await cardsRes.json()) as any;
      const planCard = cards.open.find((c: any) => c.title.includes("AiGid"));
      expect(planCard).toBeTruthy();

      // Approving the card directly executes AppUpdater approval
      const answerRes = await fetch(`${base}/v1/cards/${planCard.id}/answer`, {
        method: "POST",
        headers,
        body: JSON.stringify({ choice: "approve" }),
      });
      expect(answerRes.status).toBe(200);
      const overview = (await (await fetch(`${base}/v1/projects`, { headers })).json()) as any;
      expect(overview.runs).toHaveLength(1);
      expect(overview.runs[0].appId).toBe("aigid");
      expect(overview.runs[0].provider).toBe("claude");
    } finally {
      await runtime.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
