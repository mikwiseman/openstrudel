import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.js";
import { AppUpdater, validateSandboxBoundary } from "../src/app-updater.js";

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
  it("exposes strictly 4 generic tools replacing 18 bespoke aigid_*/project_* tools", () => {
    const { store, updater, cleanup } = withUpdater();
    try {
      const conv = store.getOrCreateConversation({ channel: "api", externalId: "owner-dev" });
      const apiTurn = { channel: "api" as const, conversationId: conv.id, messageId: "m1", byOwner: true, deviceId: "dev-mik" };
      const { definitions } = updater.tools(apiTurn);
      expect(definitions.map((d) => d.name)).toEqual(["app_inspect", "app_propose", "app_approve", "app_status"]);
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
});
