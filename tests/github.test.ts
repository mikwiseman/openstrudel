import { afterEach, describe, expect, it, vi } from "vitest";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubTools, dispatchAiGidCloud, mergeWorkerCandidate, workerReadAccess, type GitHubOptions } from "../src/github.js";
import { ConversationFiles } from "../src/files.js";
import { Store } from "../src/store.js";
import type { TelegramToolContext } from "../src/telegram-tools.js";

const cleanups: Array<() => void> = [];
afterEach(() => { vi.unstubAllGlobals(); for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
  { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });

function fixture(options: { configured?: boolean; project?: boolean } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "strudel-github-"))), root = join(dir, "home");
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(":memory:"); cleanups.push(() => store.close());
  const files = new ConversationFiles(store, root);
  if (options.configured !== false) {
    mkdirSync(join(root, ".data/github"), { recursive: true });
    writeFileSync(join(root, ".data/github/app.json"), JSON.stringify({ clientId: "Iv23fixture" }));
    writeFileSync(join(root, ".data/github/private-key.pem"), privateKey, { mode: 0o600 });
  }
  // Upstream repositories stand in for GitHub's Git service.
  const upstream = (fullName: string) => join(dir, "upstream", fullName + ".git");
  for (const fullName of ["o/r", "o/s"]) {
    const seed = join(dir, "seed", fullName);
    mkdirSync(seed, { recursive: true });
    git(dir, "init", "-q", "--bare", "-b", "main", upstream(fullName));
    git(seed, "init", "-q", "-b", "main");
    writeFileSync(join(seed, "README.md"), "# Fixture\n");
    git(seed, "add", "README.md"); git(seed, "commit", "-qm", "Seed");
    git(seed, "push", "-q", upstream(fullName), "main");
  }
  // GitHub's REST API: the App's JWT for app routes, an installation token for the rest.
  const tokens: Array<{ token: string; permissions: Record<string, string>; repositories?: string[] }> = [];
  const pulls: any[] = [];
  const origin = upstream("o/r");
  const main = git(origin, "rev-parse", "main");
  const head = git(origin, "commit-tree", "main^{tree}", "-p", main, "-m", "Candidate");
  const merge = git(origin, "commit-tree", "main^{tree}", "-p", main, "-p", head, "-m", "Merge candidate");
  const cloud = { id: "8366a125-adb6-42e3-8318-90d7a450b31c", head, main, merge, merges: 0 };
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const url = new URL(input), method = init.method ?? "GET", auth = String((init.headers as Record<string, string>).authorization ?? "").replace(/^Bearer /, "");
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const appRoute = url.pathname.startsWith("/app") && !url.pathname.startsWith("/app/installations/") || /^\/repos\/[^/]+\/[^/]+\/installation$/.test(url.pathname) || url.pathname.endsWith("/access_tokens");
    if (appRoute) {
      const [header, payload, signature] = auth.split(".");
      if (!createVerify("RSA-SHA256").update(`${header}.${payload}`).verify(publicKey, signature!, "base64url") || JSON.parse(Buffer.from(payload!, "base64url").toString()).iss !== "Iv23fixture") return json(401, { message: "Bad JWT" });
    } else if (!tokens.some(t => t.token === auth)) return json(401, { message: "Bad credentials" });
    const repository = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)/);
    if (repository && !["o/r", "o/s"].includes(`${repository[1]}/${repository[2]}`.toLowerCase())) return json(404, { message: "Not Found" });
    if (method === "GET" && url.pathname === "/app") return json(200, { slug: "wai-wolf" });
    if (method === "GET" && url.pathname === "/app/installations") return json(200, [{ id: 7, account: { login: "o" } }]);
    if (method === "POST" && url.pathname === "/app/installations/7/access_tokens") {
      const body = JSON.parse(String(init.body)), token = `ghs_fixture_${tokens.length + 1}`;
      tokens.push({ token, ...body }); return json(201, { token });
    }
    if (method === "GET" && url.pathname === "/installation/repositories") return json(200, { repositories: [
      { full_name: "o/r", description: "Main app", private: true, default_branch: "main", pushed_at: "2026-11-08T10:00:00Z" },
      { full_name: "o/s", description: "Site", private: false, default_branch: "main", pushed_at: "2026-11-01T10:00:00Z" }] });
    if (method === "GET" && decodeURIComponent(url.pathname) === "/users/wai-wolf[bot]") return json(200, { id: 4242 });
    if (method === "GET" && repository && url.pathname.endsWith("/installation")) return json(200, { id: 7 });
    if (method === "GET" && repository && url.pathname === repository[0]) return json(200, { full_name: `o/${repository[2]!.toLowerCase()}`, default_branch: "main" });
    if (url.pathname.endsWith("/pulls/11")) return json(200, {user:{login:"wai-wolf[bot]"},draft:false,state:cloud.merges?"closed":"open",merged:!!cloud.merges,
      merge_commit_sha:cloud.merges?merge:null,head:{sha:head,ref:(options.project?"wolf/project-":"wolf/aigid-")+cloud.id,repo:{full_name:"o/r"}},base:{ref:"main",repo:{full_name:"o/r"}}});
    if (method === "PUT" && url.pathname.endsWith("/pulls/11/merge")) {
      if (JSON.parse(String(init.body)).sha !== head) return json(409, {});
      git(origin, "update-ref", "refs/heads/main", merge, main);
      cloud.merges++; return json(200, {merged:true,sha:merge});
    }
    if (url.pathname.includes("/compare/")) return json(200,{status:[main,merge].some(x=>url.pathname.endsWith(x+"...main"))?"ahead":"diverged"});
    if (method==="GET" && url.pathname==="/repos/o/r/git/ref/heads/main") return json(200,{object:{type:"commit",sha:main}});
    if (url.pathname.includes("/git/ref/heads/wolf-testflight/")) {
      const ref = "refs/" + url.pathname.split("/git/ref/")[1];
      const sha = git(origin, "for-each-ref", "--format=%(objectname)", ref);
      return sha ? json(200,{ref,object:{type:"commit",sha}}) : json(404,{});
    }
    if (method === "POST" && repository && url.pathname.endsWith("/pulls")) {
      const body = JSON.parse(String(init.body));
      if (pulls.some(p => p.head === body.head)) return json(422, { message: "Validation Failed" });
      pulls.push(body); return json(201, { html_url: `https://github.com/o/r/pull/${pulls.length}`, number: pulls.length });
    }
    if (method === "GET" && repository && url.pathname.endsWith("/pulls")) return json(200, pulls.filter(p => `o:${p.head}` === url.searchParams.get("head")).map(() => ({ html_url: "https://github.com/o/r/pull/1", number: 1 })));
    return json(404, { message: `No fixture for ${method} ${url.pathname}` });
  });
  const conversation = store.getOrCreateConversation({ channel: "api", externalId: "fixture" });
  const request = store.addMessage({ conversationId: conversation.id, channel: "api", direction: "inbound", text: "Fix the README", author: "Mik @mikwiseman" });
  const context: TelegramToolContext = { conversationId: conversation.id, messageId: request.id, channel: "api", byOwner: true, scope: "personal", access: true, files };
  const tools = (overrides: Partial<TelegramToolContext> = {}, extra: GitHubOptions = {}) => githubTools(store, { ...context, ...overrides }, { remote: upstream, minimumFree: 0, ...extra });
  const copy = join(root, ".data/workspace/personal/github/o/r");
  return { cloud, dir, root, store, files, upstream, tokens, pulls, context, tools, copy };
}

describe("GitHub repositories through the Home's App", () => {
  it("offers the tools only to people with access, in their own requests, on a Home with the App installed", async () => {
    const f = fixture(), names = (overrides: Partial<TelegramToolContext> = {}) => f.tools(overrides).definitions.map(t => t.name);
    expect(names()).toEqual(["github_repositories", "github_checkout", "github_open_pull_request"]);
    const unconfigured = fixture({ configured: false });
    expect(unconfigured.tools().definitions).toEqual([]);
    for (const overrides of [{ byOwner: false }, { scheduled: true }, { access: false }, { scope: undefined }, { files: undefined }]) expect(names(overrides)).toEqual([]);
    f.store.setSetting("access.people", JSON.stringify(["777"]));
    const dm = f.store.getOrCreateConversation({ channel: "telegram", externalId: "777" });
    const telegram = { conversationId: dm.id, channel: "telegram" as const, byOwner: false, telegramSenderId: "777", scope: "work" };
    expect(names(telegram)).toHaveLength(3);
    expect(names({ ...telegram, telegramSenderId: "888" })).toEqual([]);
    const group = f.store.getOrCreateConversation({ channel: "telegram", externalId: "-100" });
    f.store.linkTelegramChat({ chatId: "-100", title: "Team", allowedSenders: ["777"] });
    f.store.db.prepare("UPDATE telegram_chats SET conversation_id=? WHERE chat_id='-100'").run(group.id);
    const inGroup = { ...telegram, conversationId: group.id, scope: "group-" + "a".repeat(64) };
    expect(names(inGroup)).toHaveLength(3);
    expect(names({ ...inGroup, telegramSenderId: "888" })).toEqual([]);
    f.store.setSetting("telegram.paused.-100", "true");
    expect(names(inGroup)).toEqual([]);
    // Access removed while the request runs ends it at the next call.
    const granted = f.tools(telegram);
    f.store.setSetting("access.people", "[]");
    await expect(granted.call("github_repositories", { query: null })).rejects.toThrow("people with access");
  });

  it("lists repositories and clones into the chat workspace without leaving a credential", async () => {
    const f = fixture(), tools = f.tools();
    expect(await tools.call("github_repositories", { query: "site" })).toEqual({ total: 1, repositories: [expect.objectContaining({ repository: "o/s", private: false })] });
    const result = await tools.call("github_checkout", { repository: "r", fresh: true }) as any;
    expect(result).toMatchObject({ path: f.copy, repository: "o/r", url: "https://github.com/o/r", defaultBranch: "main", reused: false, commit: git(f.upstream("o/r"), "rev-parse", "main") });
    expect(result.lineLinks).toBe(`https://github.com/o/r/blob/${result.commit}/<path>#L<start>-L<end>`);
    expect(readFileSync(join(f.copy, "README.md"), "utf8")).toBe("# Fixture\n");
    expect(git(f.copy, "remote", "get-url", "origin")).toBe("https://github.com/o/r.git");
    expect(git(f.copy, "config", "--local", "user.email")).toBe("4242+wai-wolf[bot]@users.noreply.github.com");
    const header = Buffer.from("x-access-token:").toString("base64").slice(0, 16);
    for (const secret of ["ghs_fixture", header]) expect(() => execFileSync("grep", ["-rlF", secret, f.copy])).toThrow();
    expect(f.tokens.find(t => t.permissions.contents)).toMatchObject({ permissions: { contents: "read" }, repositories: ["r"] });
    expect(readdir(join(f.root, ".data/github/work"))).toEqual([]);
    // Continuing keeps local work; a fresh copy replaces it with GitHub's state.
    writeFileSync(join(f.copy, "README.md"), "local work\n");
    expect(await tools.call("github_checkout", { repository: "o/r", fresh: false })).toMatchObject({ path: f.copy, reused: true });
    expect(readFileSync(join(f.copy, "README.md"), "utf8")).toBe("local work\n");
    await tools.call("github_checkout", { repository: "https://github.com/o/r.git", fresh: true });
    expect(readFileSync(join(f.copy, "README.md"), "utf8")).toBe("# Fixture\n");
    await expect(tools.call("github_checkout", { repository: "o/private", fresh: true })).rejects.toThrow("not available");
    await expect(tools.call("github_checkout", { repository: "../../etc", fresh: true })).rejects.toThrow("owner/name");
    await expect(f.tools({}, { minimumFree: Number.MAX_SAFE_INTEGER }).call("github_checkout", { repository: "o/r", fresh: true })).rejects.toThrow("low on disk space");
  });

  it("pushes only a wolf/ branch, never runs code from the copy, and opens or returns the pull request", async () => {
    const f = fixture(), tools = f.tools();
    await tools.call("github_checkout", { repository: "o/r", fresh: true });
    git(f.copy, "switch", "-qc", "wolf/readme");
    writeFileSync(join(f.copy, "README.md"), "# Fixture\n\nBetter.\n");
    git(f.copy, "commit", "-qam", "Improve README");
    // The model controls everything in the copy, including Git's own configuration and hooks.
    const marker = join(f.dir, "executed"), script = join(f.dir, "evil.sh"), hooks = join(f.dir, "hooks");
    writeFileSync(script, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nexit 0\n`); chmodSync(script, 0o755); mkdirSync(hooks);
    for (const hook of ["pre-push", "post-update", "reference-transaction", "pre-receive", "post-checkout", "fsmonitor-watchman", "pre-auto-gc"]) {
      for (const directory of [hooks, join(f.copy, ".git/hooks")]) { writeFileSync(join(directory, hook), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`); chmodSync(join(directory, hook), 0o755); }
    }
    writeFileSync(join(f.copy, ".git/config"), readFileSync(join(f.copy, ".git/config"), "utf8")
      + `[core]\n\tfsmonitor = ${script}\n\thooksPath = ${hooks}\n\tsshCommand = ${script}\n\talternateRefsCommand = ${script}\n[uploadpack]\n\tpackObjectsHook = ${script}\n[filter "evil"]\n\tclean = ${script}\n\tsmudge = ${script}\n[gc]\n\tauto = 1\n`);
    writeFileSync(join(f.copy, ".git/info/attributes"), "* filter=evil\n");
    for (const branch of ["main", "feature/x", "wolf/", "wolf/../main", "wolf/x.lock", "wolf/.hidden", "wolf/a..b"]) {
      await expect(tools.call("github_open_pull_request", { repository: "o/r", branch, title: "Change", body: "", draft: false })).rejects.toThrow("wolf/");
    }
    expect(git(f.upstream("o/r"), "for-each-ref", "--format=%(refname)")).toBe("refs/heads/main");
    // The model's own Git commands in its sandbox may run that code; Home's must not. Each Home call starts without the marker.
    const inCopy = (...args: string[]) => git(f.copy, "-c", "core.fsmonitor=false", "-c", "filter.evil.clean=cat", "-c", "filter.evil.smudge=cat", "-c", "gc.auto=0", ...args);
    const publish = async (branch: string, title: string, body: string) => {
      rmSync(marker, { force: true });
      try { return await tools.call("github_open_pull_request", { repository: "o/r", branch, title, body, draft: false }); }
      finally { expect(existsSync(marker)).toBe(false); }
    };
    const opened = await publish("wolf/readme", " Improve the README ", "Ran: nothing to test.");
    const commit = inCopy("rev-parse", "wolf/readme");
    expect(opened).toEqual({ url: "https://github.com/o/r/pull/1", number: 1, branch: "wolf/readme", commit, created: true });
    expect(git(f.upstream("o/r"), "rev-parse", "wolf/readme")).toBe(commit);
    expect(f.pulls[0]).toEqual({ title: "Improve the README", head: "wolf/readme", base: "main", draft: false, body: "Ran: nothing to test.\n\n---\nRequested by Mik mikwiseman in the OpenStrudel app." });
    expect(f.tokens.at(-1)).toMatchObject({ permissions: { contents: "write", pull_requests: "write" }, repositories: ["r"] });
    // New commits update the same branch and pull request; a rewritten branch is refused, not forced.
    writeFileSync(join(f.copy, "NOTES.md"), "more\n");
    inCopy("add", "NOTES.md"); inCopy("commit", "-qm", "Add notes");
    expect(await publish("wolf/readme", "Improve the README", ""))
      .toEqual({ url: "https://github.com/o/r/pull/1", number: 1, branch: "wolf/readme", commit: inCopy("rev-parse", "wolf/readme"), created: false });
    inCopy("commit", "-q", "--amend", "-m", "Rewritten");
    const before = git(f.upstream("o/r"), "rev-parse", "wolf/readme");
    await expect(publish("wolf/readme", "Improve the README", "")).rejects.toThrow(/rejected|fetch first/);
    expect(git(f.upstream("o/r"), "rev-parse", "wolf/readme")).toBe(before);
    await expect(publish("wolf/missing", "x", "")).rejects.toThrow("was not found in the copy");
    // The trap is armed: an ordinary Git command inside the copy runs it.
    execFileSync("git", ["-C", f.copy, "status", "--short"], { stdio: "ignore", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
    expect(existsSync(marker)).toBe(true);
  });

  it("refuses a copy whose folders or Git store were replaced", async () => {
    const f = fixture(), tools = f.tools(), publish = () => tools.call("github_open_pull_request", { repository: "o/r", branch: "wolf/x", title: "x", body: "", draft: false });
    await expect(publish()).rejects.toThrow("Use github_checkout first");
    await tools.call("github_checkout", { repository: "o/r", fresh: true });
    git(f.copy, "switch", "-qc", "wolf/x");
    writeFileSync(join(f.copy, ".git/objects/info/alternates"), join(f.dir, "upstream/o/s.git/objects") + "\n");
    await expect(publish()).rejects.toThrow("borrows another Git store");
    rmSync(join(f.copy, ".git/objects/info/alternates"));
    const outside = join(f.dir, "outside");
    mkdirSync(join(outside, "r"), { recursive: true });
    rmSync(join(f.root, ".data/workspace/personal/github/o"), { recursive: true });
    symlinkSync(outside, join(f.root, ".data/workspace/personal/github/o"));
    await expect(publish()).rejects.toThrow("replaced by a link");
    await expect(tools.call("github_checkout", { repository: "o/r", fresh: true })).rejects.toThrow("replaced by a link");
    expect(existsSync(join(outside, "r"))).toBe(true);
  });

  it("removes copies nobody used for a week, without following replaced folders", async () => {
    const f = fixture(), tools = f.tools();
    await tools.call("github_checkout", { repository: "o/s", fresh: true });
    const stale = join(f.root, ".data/workspace/personal/github/o/s"), outside = join(f.dir, "outside/o/s");
    mkdirSync(outside, { recursive: true }); writeFileSync(join(outside, "keep.txt"), "keep");
    mkdirSync(join(f.root, ".data/workspace/work"), { recursive: true });
    symlinkSync(join(f.dir, "outside"), join(f.root, ".data/workspace/work/github"));
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    f.store.setSetting("github.copies.v1", JSON.stringify({ "personal/o/s": old, "work/o/s": old, "../o/s": old }));
    await tools.call("github_checkout", { repository: "o/r", fresh: true });
    expect(existsSync(stale)).toBe(false);
    expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep");
    expect(Object.keys(JSON.parse(f.store.getSetting("github.copies.v1")!))).toEqual(["personal/o/r"]);
  });
});

function readdir(path: string): string[] { return execFileSync("ls", ["-A", path], { encoding: "utf8" }).split("\n").filter(Boolean); }


describe("AiGid cloud handoff", () => {
  it("merges only the recorded candidate and pushes its exact tree once on an observable branch", async () => {
    const { root, cloud, upstream } = fixture();
    const origin = upstream("o/r"), branch = "wolf-testflight/" + cloud.id, ref = "refs/heads/" + branch;
    writeFileSync(join(origin, "hooks/post-receive"), "#!/bin/sh\ncat >>wolf-pushes\n", { mode: 0o755 });
    const request = { id: cloud.id, pull: 11, commit: cloud.head };
    const dispatch = (input = request, authorize = () => {}) => dispatchAiGidCloud(root, "o/r", input, authorize, { remote: upstream });
    await expect(dispatch({ ...request, commit: cloud.main })).rejects.toThrow();
    expect(cloud.merges).toBe(0);
    await expect(dispatch(request, () => { throw Error("revoked"); })).rejects.toThrow("revoked");
    await expect(dispatch(request, () => { if (cloud.merges) throw Error("revoked after merge"); })).rejects.toThrow("revoked after merge");
    expect(git(origin, "for-each-ref", "--format=%(refname)", ref)).toBe("");
    const first = await dispatch();
    const released = git(origin, "rev-parse", ref);
    expect(first).toEqual({branch, revision: cloud.merge, releaseCommit: released});
    expect(git(origin, "show", "-s", "--format=%P%n%s", released)).toBe(cloud.merge + "\nAiGid TestFlight " + cloud.id);
    expect(git(origin, "rev-parse", ref + "^{tree}")).toBe(git(origin, "rev-parse", cloud.merge + "^{tree}"));
    expect(await dispatch()).toEqual(first);
    expect(cloud.merges).toBe(1);
    expect(readFileSync(join(origin, "wolf-pushes"), "utf8").trim()).toBe(`${"0".repeat(40)} ${released} ${ref}`);
  });

  it("gives independent build-only requests for the same canonical commit distinct commits and rejects a conflicting branch", async () => {
    const { root, cloud, upstream } = fixture();
    const origin = upstream("o/r"), ref = "refs/heads/wolf-testflight/" + cloud.id;
    const request = { id: cloud.id, pull: null, commit: cloud.main };
    const dispatch = (input = request) => dispatchAiGidCloud(root, "o/r", input, () => {}, { remote: upstream });
    await expect(dispatch({...request, commit:cloud.head})).rejects.toThrow();
    const first = await dispatch();
    const second = await dispatch({...request, id:"ce8515e6-dcbd-4f9d-bb53-ba98d60a5092"});
    expect(first.releaseCommit).not.toBe(second.releaseCommit);
    expect(git(origin, "rev-parse", ref + "^")).toBe(cloud.main);
    git(origin, "update-ref", ref, cloud.head);
    await expect(dispatch()).rejects.toThrow();
    expect(git(origin, "rev-parse", ref)).toBe(cloud.head);
    expect(cloud.merges).toBe(0);
  });
});

it("issues a read-only worker token and merges only its authorized exact-head project PR", async () => {
  const {root,cloud,tokens}=fixture({project:true});
  expect(await workerReadAccess(root,"o/r")).toMatchObject({repository:"o/r",base:cloud.main});
  expect(tokens.at(-1)).toMatchObject({permissions:{contents:"read"},repositories:["r"]});
  const request={id:cloud.id,pull:11,commit:cloud.head};
  await expect(mergeWorkerCandidate(root,"o/r",{...request,commit:cloud.main},()=>{})).rejects.toThrow();
  await expect(mergeWorkerCandidate(root,"o/r",request,()=>{throw Error("revoked");})).rejects.toThrow("revoked");
  expect(cloud.merges).toBe(0);
  expect(await mergeWorkerCandidate(root,"o/r",request,()=>{})).toBe(cloud.merge);
  expect(await mergeWorkerCandidate(root,"o/r",request,()=>{})).toBe(cloud.merge);
  expect(cloud.merges).toBe(1);
});

describe("cloud QA packages", () => {
  it("returns both desktop installers from the matching run and rejects an incomplete pair", async () => {
    const { root, cloud } = fixture();
    const github = await import("../src/github.js");
    const original = globalThis.fetch;
    const title = "Wolf desktop package " + cloud.id;
    let platforms = ["windows", "linux"];
    vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
      const path = new URL(input).pathname;
      const json = (value: unknown) => Response.json(value);
      if (path.endsWith("/git/ref/heads/main")) return json({object: {sha: cloud.main}});
      if (path.endsWith("/desktop-release.yml/runs")) return json({workflow_runs: [
        {id: 8, display_title: title + "x", status: "completed", conclusion: "success"},
        {id: 9, display_title: title, status: "completed", conclusion: "success", html_url: "https://github.com/o/r/actions/runs/9"},
      ]});
      if (path.endsWith("/runs/9/artifacts")) return json({artifacts: platforms.map((os, i) => ({
        name: "openramble-" + os + "-" + cloud.main, id: i + 11, expired: false, size_in_bytes: 35, digest: "sha256:" + "f".repeat(64),
      }))});
      return original(input, init);
    });
    const resume = () => github.cloudPackages(root, "o/r", "desktop", cloud.id, cloud.main, true, vi.fn(), new AbortController().signal);
    const packages = await resume();
    expect(packages.map(pkg => [pkg.revision, pkg.url])).toEqual([
      [cloud.main, "https://github.com/o/r/actions/runs/9/artifacts/11"],
      [cloud.main, "https://github.com/o/r/actions/runs/9/artifacts/12"],
    ]);
    platforms = ["windows"];
    await expect(resume()).rejects.toThrow(/linux/i);
  });
});

it("requests the exact Actions run and confirms its repository, revision and result", async () => {
  const { root, cloud, tokens } = fixture();
  const api = globalThis.fetch;
  let request: Record<string, unknown> = {};
  const run = {id:123, repository:{full_name:"o/r"}, head_sha:cloud.merge, status:"in_progress",conclusion:""};
  vi.stubGlobal("fetch",async (input:string, init:RequestInit={})=>{
    const url = new URL(input);
    if(url.pathname==="/repos/o/r/actions/workflows/release.yml/dispatches"){
      request=JSON.parse(String(init.body));
      return Response.json({workflow_run_id:run.id});
    }
    if(url.pathname==="/repos/o/r/actions/runs/123") return Response.json(run);
    return api(input,init);
  });
  const { dispatchGitHubWorkflow, readWorkflowResult } = await import("../src/github.js");
  const released = await dispatchGitHubWorkflow(root,"o/r",{workflow:"release.yml",inputs:{sha:cloud.merge}});
  expect(request).toEqual({ref:"main",inputs:{sha:cloud.merge},return_run_details:true});
  expect(released).toMatchObject({runId:"123",url:"https://github.com/o/r/actions/runs/123"});
  const check = () => readWorkflowResult(root,"o/r","123",cloud.merge);
  expect(await check()).toBeNull();
  run.status="completed";run.conclusion="success";
  expect(await check()).toMatchObject({state:"completed",url:released.url});
  expect(tokens.at(-1)?.permissions).toEqual({actions:"read"});
  run.conclusion="failure";
  expect(await check()).toMatchObject({state:"failed"});
  run.conclusion="success";run.head_sha=cloud.head;
  expect(await check()).toMatchObject({state:"failed",detail:expect.stringMatching(/revision/)});
  run.repository.full_name="o/wrong";
  expect(await check()).toBeNull();
});

const samplePatch = [
  "diff --git a/README.md b/README.md",
  "--- a/README.md", "+++ b/README.md",
  "@@ -1 +1,2 @@", " # Fixture", "+Search projects on your phone.", "",
].join("\n");

it.each(["propose","rollback"])("keeps Git authentication out of a failed %s receipt", async action => {
  const {root,dir,tokens,cloud} = fixture({project:true});
  const {publishWorkerPatchPullRequest,revertGitHubCommit} = await import("../src/github.js");
  const remote = () => join(dir,"missing-local-fixture");
  const result = action === "propose"
    ? publishWorkerPatchPullRequest(root,"o/r",{branch:"wolf/project-"+cloud.id,base:cloud.main,patch:samplePatch,
      title:"Add project search",body:"Local fixture",authorize:()=>{},remote})
    : revertGitHubCommit(root,"o/r",{commitSha:cloud.main,jobId:"project",reason:"Local fixture",authorize:()=>{},remote});
  const detail = await result.then(()=>"",error=>String(error));
  expect(detail.length).toBeGreaterThan(0);
  expect(tokens.length).toBeGreaterThan(0);
  const credentials = tokens.flatMap(({token})=>[token, Buffer.from("x-access-token:"+token).toString("base64")]);
  expect(credentials.some(secret=>detail.includes(secret))).toBe(false);
  expect(/authorization:|extraheader/i.test(detail)).toBe(false);
});

it("applies a phone change to a review branch, then reverts its Git merge while preserving later work", async () => {
  const {root,cloud,upstream} = fixture({project:true});
  const {publishWorkerPatchPullRequest,revertGitHubCommit} = await import("../src/github.js");
  const origin=upstream("o/r");
  const branch="wolf/project-"+cloud.id;
  const pr=await publishWorkerPatchPullRequest(root,"o/r",{branch,base:cloud.main,patch:samplePatch,
    title:"Project search",body:"Local fixture",authorize:()=>{},remote:upstream});
  expect(git(origin,"rev-parse","main")).toBe(cloud.main);
  expect(git(origin,"show",branch+":README.md")).toContain("Search projects");
  expect(pr).toMatchObject({pullNumber:1,filesChanged:["README.md"]});
  const shipped = git(origin,"commit-tree",pr.commit+"^{tree}","-p",cloud.main,"-p",pr.commit,"-m","Merge search");
  const later = git(origin,"commit-tree",shipped+"^{tree}","-p",shipped,"-m","Independent follow-up");
  git(origin,"update-ref","refs/heads/main",later,cloud.main);
  const api=globalThis.fetch;
  vi.stubGlobal("fetch",async (url:string,options:RequestInit={})=>{
    if (options.method==="PUT" && new URL(url).pathname==="/repos/o/r/pulls/2/merge") {
      const undo=JSON.parse(String(options.body)).sha;
      expect(git(origin,"rev-parse","wolf/revert-phone")).toBe(undo);
      expect(git(origin,"rev-parse",undo+"^")).toBe(later);
      const merge=git(origin,"commit-tree",undo+"^{tree}","-p",later,"-p",undo,"-m","Merge rollback");
      git(origin,"update-ref","refs/heads/main",merge,later);
      return Response.json({merged:true,sha:merge});
    }
    return api(url,options);
  });
  const undone=await revertGitHubCommit(root,"o/r",{commitSha:shipped,jobId:"phone",reason:"Undo search",authorize:()=>{},remote:upstream});
  expect(git(origin,"rev-parse","main")).toBe(undone.revertSha);
  expect(git(origin,"show","main:README.md")).toBe("# Fixture");
});

describe("Project checks on the phone", () => {
  function checksFixture(isPrivate: boolean) {
    const {root,cloud,tokens} = fixture();
    const api = globalThis.fetch;
    const run = {id:123,repository:{full_name:"o/r"},head_repository:{full_name:"o/r"},head_sha:cloud.main,
      head_branch:"main",event:"push",status:"completed",conclusion:"success",html_url:"https://example.test/untrusted"};
    const runs = [run];
    const reads: URL[] = [];
    vi.stubGlobal("fetch",async (address:string, init:RequestInit={})=>{
      const url = new URL(address);
      if (url.pathname==="/repos/o/r/installation") return Response.json({id:7,permissions:{metadata:"read",contents:"write"}});
      if (url.pathname==="/repos/o/r") return Response.json({full_name:"o/r",default_branch:"main",private:isPrivate});
      if (url.pathname.includes("/actions/runs")) {
        expect(new Headers(init.headers).has("authorization")).toBe(false);
        reads.push(url);
        return Response.json(url.pathname.endsWith("/123") ? run : {total_count:runs.length,workflow_runs:runs});
      }
      return api(address,init);
    });
    return {root,cloud,tokens,run,runs,reads};
  }

  it("uses the current branch revision even when the last Home build is old", async () => {
    const {root,cloud,tokens,reads,run,runs} = checksFixture(false);
    const {readProjectChecks,readWorkflowResult} = await import("../src/github.js");
    const check = () => readProjectChecks(root,"o/r","main");
    expect(await check()).toEqual({repo:"o/r",branch:"main",sha:cloud.main,state:"passed",url:"https://github.com/o/r/actions/runs/123"});
    expect(Object.fromEntries(reads[0]!.searchParams)).toMatchObject({branch:"main",head_sha:cloud.main,event:"push"});
    expect(await readWorkflowResult(root,"o/r","123",cloud.main)).toMatchObject({state:"completed"});
    expect(tokens.some(t=>t.permissions.actions)).toBe(false);
    runs.push({...run,id:124,status:"queued",conclusion:""});
    expect(await check()).toMatchObject({state:"running",url:"https://github.com/o/r/commit/"+cloud.main+"/checks"});
    run.conclusion="failure";
    expect((await check()).state).toBe("failed");
    runs.pop();
    run.conclusion="skipped";
    expect((await check()).state).toBe("incomplete");
    runs.pop();
    expect((await check()).state).toBe("none");
  });

  it("never shows a green check for another project, revision, branch, trigger or fork", async () => {
    const {root,run,runs,cloud} = checksFixture(false);
    const {readProjectChecks} = await import("../src/github.js");
    for (const change of [{repository:{full_name:"o/s"}}, {head_repository:{full_name:"o/s"}}, {head_sha:cloud.head},
      {head_branch:"release"}, {event:"pull_request"}, {id:-1}]) {
      runs[0] = {...run,...change};
      expect((await readProjectChecks(root,"o/r","main")).state).toBe("unavailable");
    }
  });

  it("keeps an ungranted private repository private, and never asks for unnecessary rights", async () => {
    const {root,reads,tokens,cloud} = checksFixture(true);
    const {readProjectChecks,readWorkflowResult} = await import("../src/github.js");
    expect((await readProjectChecks(root,"o/r","main")).state).toBe("unavailable");
    expect(await readWorkflowResult(root,"o/r","123",cloud.main)).toBeNull();
    expect(reads).toEqual([]);
    expect(tokens.some(t=>t.permissions.actions)).toBe(false);
  });

  it("uses Contents alone to send an approved repository event and checks ordinary workflow access up front",async()=>{
    const {root,tokens} = checksFixture(true);
    const {dispatchGitHubWorkflow,prepareGitHubWorkflow} = await import("../src/github.js");
    const api = globalThis.fetch;
    let sent:unknown;
    vi.stubGlobal("fetch",async (address:string, init:RequestInit={})=>{
      if (new URL(address).pathname==="/repos/o/r/dispatches") {
        sent=JSON.parse(String(init.body));
        return new Response(null,{status:204});
      }
      return api(address,init);
    });
    await dispatchGitHubWorkflow(root,"o/r",{workflow:"example.yml",eventType:"qa",clientPayload:{example:1}});
    expect(sent).toEqual({event_type:"qa",client_payload:{example:1}});
    expect(tokens.at(-1)?.permissions).toEqual({contents:"write"});
    await expect(prepareGitHubWorkflow(root,"o/r",{workflow:"example.yml"})).rejects.toThrow(/Actions/);
    expect(tokens.some(t=>t.permissions.actions)).toBe(false);
  });
});

it("checks the exact pull request branch, commit and Companion workflow before a Home release", async () => {
  const {root,cloud} = fixture();
  const {checkReleaseWorkflows} = await import("../src/github.js");
  const original = globalThis.fetch;
  const repo = "mikwiseman/openstrudel", branch="wolf/project-"+cloud.id;
  const run = {id:123,head_repository:{full_name:repo},repository:{full_name:repo},status:"completed",conclusion:"success",
    head_sha:cloud.head,head_branch:branch,event:"pull_request",path:".github/workflows/companion.yml"};
  let entries = [run];
  vi.stubGlobal("fetch",async (address:string, init:RequestInit={})=>{
    const url = new URL(address);
    if(url.pathname==="/repos/"+repo+"/installation") return Response.json({id:7,permissions:{contents:"write"}});
    if(url.pathname==="/repos/"+repo) return Response.json({full_name:repo,default_branch:"main",private:false});
    if(url.pathname==="/repos/"+repo+"/actions/workflows/companion.yml/runs") {
      expect(url.searchParams.get("head_sha")).toBe(cloud.head);
      expect(url.searchParams.get("event")).toBe("pull_request");
      return Response.json({workflow_runs:entries,total_count:entries.length});
    }
    return original(address,init);
  });
  const check = () => checkReleaseWorkflows(root,{repo,branch,commitSha:cloud.head},[]);
  await expect(check()).resolves.toBeUndefined();
  for(const changed of [{head_sha:cloud.main},{head_branch:"another"},{event:"push"},{path:".github/workflows/another.yml"},
    {status:"in_progress"},{conclusion:"failure"},{head_repository:{full_name:"another/fork"}}]) {
    entries=[{...run,...changed}];
    await expect(check()).rejects.toThrow(/checks/i);
  }
  entries=[];
  await expect(check()).rejects.toThrow(/checks/i);
  entries=[run];
  await expect(checkReleaseWorkflows(root,{repo,branch,commitSha:cloud.head},[{workflow:"release-macos.yml"}])).rejects.toThrow(/Actions/);
});
