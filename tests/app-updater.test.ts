import { describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.js";
import { AppUpdater, validateSandboxBoundary } from "../src/app-updater.js";
import { summarizeUnifiedPatch } from "../src/github.js";
import * as github from "../src/github.js";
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

it("reads the catalog once when exposing tools and checks access again when a tool runs", async () => {
  const {store,updater,cleanup} = withUpdater();
  try {
    const conversation = store.getOrCreateConversation({channel:"api",externalId:"owner"});
    const turn = {conversationId:conversation.id,messageId:"m",channel:"api" as const,byOwner:true,deviceId:"dev-mik"};
    const registry = vi.spyOn(updater,"registry");
    const tools = updater.tools(turn);
    expect(registry).toHaveBeenCalledTimes(1);
    expect(tools.definitions).toHaveLength(5);
    const current = updater.registry().aigid!;
    updater.registerApp("aigid",{...current,approvers:{...current.approvers,devices:["someone-else"]}});
    await expect(tools.call("app_status",{appId:"aigid"})).rejects.toThrow(/unavailable/i);
    expect(await tools.call("app_status",{})).toMatchObject({registeredApps:["openstrudel"]});
  } finally { cleanup(); }
});

it("limits project tools, status and approvals to the project selected for this turn", async () => {
  const {store,updater,cleanup} = withUpdater();
  try {
    const conversation = store.getOrCreateConversation({channel:"api",externalId:"owner"});
    const turn = {conversationId:conversation.id,messageId:"m",channel:"api" as const,byOwner:true,deviceId:"dev-mik"};
    const chosen = {projectId:"openstrudel",repo:"mikwiseman/openstrudel",home:null};
    const plan = updater.propose(turn,{appId:"aigid",goal:"Review pending changes",targets:["ios"]});
    const local = updater.tools({...turn,selectedProject:chosen});
    expect(await local.call("app_status",{})).toEqual({registeredApps:["openstrudel"],proposals:[],jobs:[]});
    await expect(local.call("app_propose",{appId:"aigid",goal:"Wrong project",targets:["ios"]})).rejects.toThrow();
    await expect(local.call("app_approve",{proposalId:plan.id,version:plan.version,action:"cancel"})).rejects.toThrow();
    expect(updater.getProposal(plan.id)?.status).toBe("pending_approval");
    const ok = await local.call("app_propose",{appId:"openstrudel",goal:"Fix project search",targets:["home"]}) as any;
    expect(ok.appId).toBe("openstrudel");
    const remote = updater.tools({...turn,selectedProject:{...chosen,home:{id:"other",homeId:"other",name:"Team"}}});
    expect(remote.definitions).toEqual([]);
    await expect(remote.call("app_propose",{appId:"openstrudel",goal:"Wrong Home",targets:["home"]})).rejects.toThrow();
    expect(await remote.call("app_status",{})).toEqual({registeredApps:[],proposals:[],jobs:[]});
    const spec = updater.registry().openstrudel!;
    updater.registerApp("openstrudel",{...spec,repo:"example/replacement"});
    await expect(local.call("app_propose",{appId:"openstrudel",goal:"Stale project",targets:["home"]})).rejects.toThrow();
    expect(await updater.tools(turn).call("app_status",{appId:"openstrudel"})).toMatchObject({proposals:[],jobs:[]});
  } finally { cleanup(); }
});

it("coalesces shared checks and leaves capacity for the owner's release checks", async () => {
  const {updater,cleanup} = withUpdater();
  let now = Date.now();
  const clock = vi.spyOn(Date,"now").mockImplementation(() => now);
  const lookup = vi.spyOn(github,"readProjectChecks").mockImplementation(async (_,repo,branch) => ({repo,branch,state:"passed"}));
  try {
    const shared = () => updater.projectChecks("openstrudel","reader");
    const first = await Promise.all([shared(),shared(),updater.projectChecks("openstrudel")]);
    expect(first.map(r=>r?.state)).toEqual(["passed","passed","passed"]);
    expect(lookup).toHaveBeenCalledTimes(1);
    for (let i=1;i<30;i++) {
      now += 121_000;
      expect((await shared())?.state).toBe("passed");
    }
    expect((await updater.projectChecks("aigid","reader"))?.state).toBe("unavailable");
    expect(lookup).toHaveBeenCalledTimes(30);
    expect((await updater.projectChecks("aigid"))?.state).toBe("passed");
    expect((await updater.projectChecks("aigid","reader"))?.state).toBe("passed");
    expect(lookup).toHaveBeenCalledTimes(31);
    now += 121_000;
    expect((await shared())?.state).toBe("passed");
    expect(lookup).toHaveBeenCalledTimes(32);
  } finally { lookup.mockRestore(); clock.mockRestore(); cleanup(); }
});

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
          return { started: true, id:"fake-home-run" };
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
        return { status: "dispatched", detail: `Dispatched ${target.kind}`, mergedSha: "b".repeat(40) };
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
      expect(aigidApproved.job.state).toBe("awaiting_ship");
      expect(dispatched).toEqual([]);
      const aigidRelease = await updater.shipJob(mikDm, aigidApproved.job.id);
      expect(aigidRelease.state).toBe("dispatched");

      // 2. Self-update OpenStrudel -> openstrudel-update (preserving review container) + macOS Sparkle CI
      const osPlan = (await call("app_propose", {
        appId: "openstrudel",
        goal: "Ship 2-card settings and triage",
        targets: ["home", "macos"],
        provider: "codex",
      })) as any;
      const osApproved = (await call("app_approve", { proposalId: osPlan.id, version: osPlan.version })) as any;
      expect(osApproved.job.state).toBe("awaiting_ship");
      expect(shellCommands).toEqual([]);
      const osRelease = await updater.shipJob(mikDm, osApproved.job.id);
      expect(osRelease.state).toBe("dispatched");
      expect(osRelease.detail).toContain("openstrudel-review-home-1");
      expect(shellCommands).toEqual(["openstrudel-update --revision " + "b".repeat(40)]);
      expect(dispatched).toEqual([
        { appId: "aigid", target: "ios", kind: "xcode_cloud" },
        { appId: "aigid", target: "android", kind: "gh_actions" },
        { appId: "openstrudel", target: "macos", kind: "gh_actions" },
        { appId: "openstrudel", target: "home", kind: "openstrudel_update" },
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
      const checks = await fetch(base+"/v1/projects/aigid/checks",{headers});
      expect(checks.status).toBe(200);
      expect(await checks.json()).toEqual({repo:"mikwiseman/ai-gid",branch:"main",state:"unavailable"});
      expect((await fetch(base+"/v1/projects/unknown/checks",{headers})).status).toBe(404);
      expect((await fetch(base+"/v1/projects/aigid/checks")).status).toBe(401);

      const propRes = await fetch(`${base}/v1/projects/aigid/propose`, {
        method: "POST",
        headers,
        body: JSON.stringify({ goal: "Improve map zoom smoothness", targets: ["ios"], provider: "claude", autoApprove: true }),
      });
      expect(propRes.status).toBe(201);
      const { proposal } = (await propRes.json()) as any;
      expect(proposal.appId).toBe("aigid");
      expect(proposal.version).toBe(1);
      expect(proposal.status).toBe("pending_approval");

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

describe("Project receipts on the phone", () => {
  const sha = "a".repeat(40);
  async function prepared(rejectShip = false) {
    const { updater, store, cleanup } = withUpdater({
      executor: async () => ({ notes: "Search the list", checks:"passed", touchedPaths:["index.html"], sandboxMounts:["/work/repo"], commitSha:sha, baseSha:"c".repeat(40), previousRevision:"c".repeat(40) }),
      dispatcher: async ({ phase }) => {
        if (phase === "preview") return { status:"completed", detail:"Preview", previewUrl:"https://preview.example" };
        if (rejectShip) throw new Error("Deploy service rejected this build");
        return { status:"completed", detail:"Published", prodUrl:"https://live.example", previousRevision:"base" };
      },
      rollback: async () => ({detail:"Restored"}),
    });
    updater.registerApp("demo", {
      repo: "example/demo", defaultBranch:"main",
      approvers: { owners:[], devices:["phone"], groups:[] },
      targets: { prod:{kind:"container_host",domain:"example.com",slug:"demo",env:"prod"} },
      allowedProviders:["codex"],
    });
    const conversation = store.getOrCreateConversation({channel:"api",externalId:"review"});
    const turn = {channel:"api" as const,conversationId:conversation.id,messageId:"draft",byOwner:true,deviceId:"phone"};
    const proposal = updater.propose(turn,{appId:"demo",goal:"Search the list",targets:["prod"]});
    const {job} = await updater.approveOrCancel(turn,{proposalId:proposal.id,version:proposal.version});
    expect(job?.state).toBe("awaiting_ship");
    return {turn,updater,cleanup,id:job!.id};
  }

  it("correlates a dispatched build once and ignores ambiguous repository-only callbacks", async () => {
    const notices: string[] = [];
    const {updater,store,cleanup}=withUpdater({
      notify: async (_conversation, text) => { notices.push(text); },
      executor: async ({goal}) => ({notes:"Built",checks:"passed",touchedPaths:["a"],sandboxMounts:["/work/repo"],commitSha:goal.includes("first")?sha:"b".repeat(40)}),
      dispatcher: async () => ({status:"dispatched",detail:"Queued"}),
    });
    try {
      const conversation=store.getOrCreateConversation({channel:"api",externalId:"builds"});
      const turn={channel:"api" as const,conversationId:conversation.id,messageId:"draft",byOwner:true,deviceId:"dev-mik"};
      const jobs=[];
      for(const goal of ["Build first candidate", "Build second candidate"]){
        const plan=updater.propose(turn,{appId:"aigid",goal,targets:["android"]});
        const {job}=await updater.approveOrCancel(turn,{proposalId:plan.id,version:plan.version});
        expect(job?.state).toBe("awaiting_ship");
        expect((await updater.shipJob(turn,job!.id)).state).toBe("dispatched");
        jobs.push(job!.id);
      }
      expect(notices).toHaveLength(2);
      expect(notices[0]).toContain("Delivery started");
      expect(notices[0]).toContain(sha.slice(0, 7));
      expect(notices[0]).toContain("android");
      expect(notices[1]).toContain("bbbbbbb");
      expect(notices.join(" ")).not.toMatch(/dispatched|completed|published/i);
      const result={repo:"mikwiseman/ai-gid",state:"completed" as const,detail:"Checks passed"};
      expect(updater.ingestDeliveryEvent(result)).toBeNull();
      expect(updater.ingestDeliveryEvent({...result,commitSha:sha})?.id).toBe(jobs[0]);
      expect(updater.ingestDeliveryEvent({...result,commitSha:sha})).toBeNull();
      expect(updater.getJob(jobs[1]!)?.state).toBe("dispatched");
    } finally {cleanup();}
  });

  it("keeps a successful CI callback from marking a preview as shipped", async () => {
    const {updater,cleanup,id}=await prepared();
    try {
      expect(updater.ingestDeliveryEvent({repo:"example/demo",commitSha:sha,state:"completed",detail:"Checks passed"})).toBeNull();
      expect(updater.getJob(id)?.state).toBe("awaiting_ship");
    } finally {cleanup();}
  });

  it("leaves a rejected promotion in a failed state with one receipt", async () => {
    const {updater,turn,cleanup,id}=await prepared(true);
    try {
      await expect(updater.shipJob(turn,id)).rejects.toThrow("Deploy service rejected this build");
      const job=updater.getJob(id)!;
      expect(job.state).toBe("failed");
      expect(job.events.filter(e=>e.phase==="failed")).toHaveLength(1);
      expect(job.previewUrl).toBe("https://preview.example");
      await expect(updater.rollbackJob(turn,id)).rejects.toThrow(/revision|rollback/i);
    } finally {cleanup();}
  });

  it("accepts only one rollback even when two devices tap together", async () => {
    const {updater,turn,cleanup,id}=await prepared();
    try {
      await updater.shipJob(turn,id);
      const results=await Promise.allSettled([updater.rollbackJob(turn,id),updater.rollbackJob(turn,id)]);
      expect(results.filter(result => result.status==="fulfilled")).toHaveLength(1);
      expect(updater.getJob(id)?.events.filter(event => event.phase==="rolled_back")).toHaveLength(1);
    } finally {cleanup();}
  });

  it("does not roll back into a replacement delivery target", async () => {
    const {updater,turn,cleanup,id}=await prepared();
    try {
      await updater.shipJob(turn,id);
      updater.registerApp("demo",{...updater.registry().demo!,targets:{prod:{kind:"container_host",domain:"example.com",slug:"different",env:"prod"}}});
      await expect(updater.rollbackJob(turn,id)).rejects.toThrow(/changed/i);
      expect(updater.getJob(id)?.state).toBe("completed");
    } finally {cleanup();}
  });

  it("does not undo a rollback when a delayed build callback arrives", async () => {
    const {updater,turn,cleanup,id}=await prepared();
    try {
      await updater.shipJob(turn,id);
      await updater.rollbackJob(turn,id);
      expect(updater.ingestDeliveryEvent({repo:"example/demo",commitSha:sha,state:"completed",detail:"Late event"})).toBeNull();
      expect(updater.getJob(id)?.state).toBe("rolled_back");
    } finally {cleanup();}
  });
});

describe("Project decisions from a phone", () => {
  async function fixture(noChange = false, beforeShip?: () => Promise<void>) {
    const dir = mkdtempSync(join(tmpdir(), "strudel-review-flow-"));
    const store = new Store(":memory:");
    const { MessageService } = await import("../src/messages.js");
    const messages = new MessageService(store, createEngine({ mode:"mock" }), dir);
    const calls: string[] = [];
    const updater = new AppUpdater(store, dir, {
      cards: messages.cards, beforeShip,
      executor: async () => noChange ? {
        notes:"Already works",checks:"passed",touchedPaths:[],sandboxMounts:["/work/repo"],
        baseSha:"a".repeat(40),commitSha:"a".repeat(40),previousRevision:"a".repeat(40),
      } : ({notes:"Ready for review", checks:"3 checks passed", touchedPaths:["search.ts"], sandboxMounts:["/work/repo"], commitSha:"d".repeat(40), pullNumber:7, pullUrl:"https://github.com/example/demo/pull/7"}),
      dispatcher: async ({phase,targetName}) => {
        calls.push(phase + "/" + targetName);
        return {status:"completed", detail:"Published test fixture"};
      },
    });
    updater.registerApp("demo", {
      repo:"example/demo", defaultBranch:"main", approvers:{owners:[],devices:["phone"],groups:[]},
      targets:{web:{kind:"pages"},test:{kind:"pr_only"}}, allowedProviders:["codex"],
    });
    const conversation = store.getOrCreateConversation({channel:"api",externalId:"cards"});
    const turn = {channel:"api" as const,conversationId:conversation.id,messageId:"pending",byOwner:true,deviceId:"phone"};
    const propose = (targets = ["web"]) => updater.propose(turn,{appId:"demo",goal:"Improve the search field",targets});
    const cleanup = async () => { await messages.close(); store.close(); rmSync(dir,{recursive:true,force:true}); };
    return {turn,updater,calls,cards:messages.cards,propose,cleanup,store};
  }

  it("keeps a phone review actionable if publishing cannot start", async () => {
    let ready = false;
    const {turn,updater,calls,cards,propose,cleanup} = await fixture(false,async () => {
      if (!ready) throw new Error("Checks are still running.");
    });
    try {
      const plan = propose();
      const {job} = await updater.approveOrCancel(turn,{proposalId:plan.id,version:plan.version,action:"approve"});
      const review = cards.list().open[0]!;
      const publish = () => cards.answerFromApp(review.id,{choice:"ship"},"phone");
      expect(await publish()).toMatchObject({status:400,error:"Checks are still running."});
      expect(calls).toEqual([]);
      expect(updater.getJob(job!.id)?.state).toBe("awaiting_ship");
      expect(cards.list().open.map(c=>c.id)).toEqual([review.id]);
      expect(cards.list().recent.find(c=>c.id===review.id)).toBeUndefined();
      ready = true;
      expect((await publish()).status).toBe(200);
      expect(cards.list().open).toEqual([]);
      expect(calls).toEqual(["prod/web"]);
      expect((await publish()).status).toBe(409);
      expect(calls).toEqual(["prod/web"]);
    } finally { await cleanup(); }
  });

  it("hides stale waiting cards left by an earlier release without answering again", async () => {
    const {cards,propose,cleanup,store} = await fixture();
    try {
      const plan=propose();
      const [old]=cards.list().open;
      store.db.prepare("UPDATE app_proposals SET status='approved' WHERE id=?").run(plan.id);
      expect(cards.list().open).toHaveLength(0);
      expect((await cards.answerFromApp(old!.id, {choice:"approve"}, "phone")).status).toBe(409);
      expect(cards.list().recent).toHaveLength(0);
    } finally { await cleanup(); }
  });

  it("finishes a no-change run without a Ship card, release or rollback", async () => {
    const {turn,updater,calls,cards,propose,cleanup} = await fixture(true);
    try {
      const plan=propose();
      const {job}=await updater.approveOrCancel(turn,{proposalId:plan.id,version:plan.version});
      expect(job?.state).toBe("completed");
      expect(job?.detail).toContain("Already works");
      expect(job?.previousRevision).toBeNull();
      expect(calls).toEqual([]);
      expect(cards.list().open).toEqual([]);
      await expect(updater.rollbackJob(turn,job!.id)).rejects.toThrow(/revision/i);
    } finally { await cleanup(); }
  });

  it("uses the transport device on cards and leaves unverified or free-form decisions pending", async () => {
    const {updater, cards, propose, cleanup} = await fixture();
    try {
      const plan = propose(["test"]);
      const [card] = cards.list().open;
      expect((await cards.answerFromApp(card!.id, {text:"tell me more"}, "phone")).status).toBe(400);
      expect((await cards.answerFromApp(card!.id, {choice:"approve"}, "different-phone")).status).toBe(403);
      expect(updater.getProposal(plan.id)?.status).toBe("pending_approval");
      expect((await cards.answerFromApp(card!.id, {choice:"approve"}, "phone")).status).toBe(200);
      expect(updater.getProposal(plan.id)?.status).toBe("approved");
    } finally { await cleanup(); }
  });

  it("retires the duplicate card when a decision is made on the project page", async () => {
    const {turn,updater,cards,propose,cleanup} = await fixture();
    try {
      const plan = propose();
      const [card] = cards.list().open;
      await updater.approveOrCancel(turn,{proposalId:plan.id,version:plan.version,action:"cancel"});
      expect(cards.list().open).toHaveLength(0);
      expect((await cards.answerFromApp(card!.id, {choice:"approve"}, "phone")).status).toBe(409);
      expect(() => updater.propose(turn,{appId:"demo",goal:"Replace cancelled proposal",replaces:plan.id})).toThrow(/pending/i);
    } finally { await cleanup(); }
  });

  it("does not publish an approved build until the owner reviews it and picks Ship", async () => {
    const {turn,updater,calls,cards,propose,cleanup} = await fixture();
    try {
      const plan = propose(["web","web"]);
      const {job} = await updater.approveOrCancel(turn,{proposalId:plan.id,version:plan.version,action:"approve"});
      expect(calls).toEqual([]);
      expect(job?.state).toBe("awaiting_ship");
      const [review] = cards.list().open;
      expect(review!.content.details).toEqual(expect.arrayContaining([
        {label:"Targets",value:"web"}, {label:"Revision",value:"ddddddd"}, {label:"Build tests",value:"3 checks passed"},
      ]));
      expect(review!.content.details?.some(f=>f.value.startsWith("https://"))).toBe(false);
      expect(review!.choices).toContainEqual({id:"changes",role:"link",label:"PR #7",url:job!.pullUrl});
      expect((await cards.answerFromApp(review!.id, {choice:"changes"}, "phone")).status).toBe(400);
      expect(calls).toEqual([]);
      expect((await cards.answerFromApp(review!.id, {text:"show changes"}, "phone")).status).toBe(400);
      expect((await cards.answerFromApp(review!.id, {choice:"ship"}, "phone")).status).toBe(200);
      expect(calls).toEqual(["prod/web"]);
      expect(updater.getJob(job!.id)?.state).toBe("completed");
      expect((await cards.answerFromApp(review!.id, {choice:"discard"}, "phone")).status).toBe(409);
      expect(updater.getJob(job!.id)?.state).toBe("completed");
    } finally { await cleanup(); }
  });

  it("rejects a plan if its repository or delivery target has changed under the same name", async () => {
    const {turn,updater,calls,propose,cleanup} = await fixture();
    try {
      const plan = propose();
      updater.registerApp("demo",{...updater.registry().demo!, targets:{web:{kind:"push"}}});
      await expect(updater.approveOrCancel(turn,{proposalId:plan.id,version:plan.version})).rejects.toThrow(/changed/i);
      const next = propose();
      updater.registerApp("demo",{...updater.registry().demo!, repo:"example/another"});
      await expect(updater.approveOrCancel(turn,{proposalId:next.id,version:next.version})).rejects.toThrow(/changed/i);
      expect(calls).toEqual([]);
    } finally { await cleanup(); }
  });
});
