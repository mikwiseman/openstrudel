import { createHmac } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { AiGidBuilds } from "../src/aigid-testflight.js";
import { MockCodexEngine } from "../src/codex.js";
import { OpenStrudelRuntime } from "../src/runtime.js";

import * as github from "../src/github.js";
import * as worker from "../src/project-worker.js";
import { Store } from "../src/store.js";
import { AppUpdater, type AppSpec, type AppTargetDispatcher } from "../src/app-updater.js";
import { createAppUpdaterRunner } from "../src/app-updater-runner.js";
import { ServerShell } from "../src/server-shell.js";

it("only passes verified production results from the registered workflow to the phone", async () => {
  const root = mkdtempSync(join(tmpdir(), "app-delivery-"));
  const repo = "example/studio", secret = "test-only", sha = "a".repeat(40);
  const dir = join(root, ".data/project-worker");
  mkdirSync(join(dir,"webhooks/example"), { recursive: true });
  writeFileSync(join(dir,"webhooks",repo), secret);
  writeFileSync(join(dir,"config.json"), JSON.stringify({
    host:"localhost", user:"worker", devices:[], telegram:[], releases:{ [repo]:"push" },
  }));
  const home = new OpenStrudelRuntime({rootDirectory:root, dbPath:":memory:", engine:new MockCodexEngine(), startTelegram:false, mobilePort:0});
  const builds = AiGidBuilds.start(home.store,home.messages.files,home.account);
  try {
    const { port } = await home.api.listenHooks("127.0.0.1",0);
    const ingest = vi.spyOn(home.appUpdater,"ingestDeliveryEvent");
    const repository = { full_name:repo, default_branch:"main" };
    const workflow = { id:17, event:"push", status:"completed", conclusion:"success", head_branch:"main", head_sha:sha,
      head_repository:repository, path:".github/workflows/deploy.yml" };
    const post = async (overrides:object, key = secret) => {
      const body = JSON.stringify({action:"completed",repository,workflow_run:{...workflow,...overrides}});
      const response = await fetch("http://127.0.0.1:"+port+"/hooks/wolf-projects/"+repo,{
        method:"POST",body,headers:{"x-github-event":"workflow_run","x-hub-signature-256":"sha256="+createHmac("sha256",key).update(body).digest("hex")},
      });
      return response.status;
    };
    expect(await post({},"wrong-key")).toBe(401);
    expect(await post({path:".github/workflows/lint.yml"})).toBe(200);
    expect(await post({head_branch:"preview",conclusion:"failure"})).toBe(200);
    expect(await post({head_sha:null})).toBe(200);
    expect(ingest).not.toHaveBeenCalled();
    expect(await post({})).toBe(200);
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(ingest).toHaveBeenCalledWith(expect.objectContaining({
      repo,commitSha:sha,state:"completed",detail:expect.stringContaining("https://github.com/example/studio/actions/runs/17"),
    }));
    expect(await post({conclusion:"failure"})).toBe(200);
    expect(ingest).toHaveBeenLastCalledWith(expect.objectContaining({repo,commitSha:sha,state:"failed"}));
  } finally {
    await builds?.close();
    await home.stop();
    rmSync(root,{recursive:true,force:true});
  }
});

const candidate = "a".repeat(40), merged = "b".repeat(40), build = "c".repeat(40);
const repo = "example/studio", workerId = "1b33977f-78e2-44aa-a0b1-29ad484e152a";

async function review(targets: AppSpec["targets"], dispatcher?: AppTargetDispatcher, homeUpdate = false, beforeShip?: () => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(),"app-review-"));
  const store = new Store(":memory:");
  const runner = createAppUpdaterRunner(root);
  const shell = homeUpdate ? new ServerShell(store,root,async()=>{}) : undefined;
  const spool = join(root,".data/server-shell");
  if (homeUpdate) {
    for(const dir of ["requests","results"]) mkdirSync(join(spool,dir),{recursive:true});
    writeFileSync(join(spool,"runner.json"),"{}");
  }
  const updater = new AppUpdater(store,root,{
    executor:async () => ({notes:"Project search", checks:"passed", touchedPaths:["src/Picker.swift"], sandboxMounts:["/work"],
      branch:"wolf/project-"+workerId, commitSha:candidate, baseSha:"e".repeat(40), ...(targets.preview ? {} : {pullNumber:7, pullUrl:"https://github.com/"+repo+"/pull/7"})}),
    dispatcher:dispatcher ?? runner.dispatcher, rollback:runner.rollback, shell, beforeShip,
  });
  const conversation = store.primaryConversation();
  const turn = {channel:"api" as const,scope:"personal",conversationId:conversation.id,messageId:"draft",byOwner:true,deviceId:"phone"};
  updater.registerApp("studio",{repo,defaultBranch:"main",targets,allowedProviders:["codex"],approvers:{owners:[],devices:["phone"],groups:[]}});
  const p = updater.propose(turn,{appId:"studio",goal:"Add project search",targets:Object.keys(targets)});
  const cleanup = () => {vi.restoreAllMocks();store.close();rmSync(root,{recursive:true,force:true});};
  try {
    const { job } = await updater.approveOrCancel(turn,{proposalId:p.id,version:p.version});
    return {updater,turn,job:job!,cleanup,store,root,spool};
  } catch(error) { cleanup(); throw error; }
}

it("gives each Android and web package a repeatable worker UUID scoped to its exact revision", async () => {
  vi.spyOn(worker,"projectWorker").mockReturnValue({
    dir:"unused",host:"localhost",user:"worker",devices:[],telegram:[],releases:{},sourceRepositories:[],
    packages:{[repo]:["android","web"]},portfolio:{},
  });
  const buildPackage = vi.spyOn(worker,"packageProject").mockImplementation(async (_,repository,id,target,revision) =>
    ({repository,target,revision:revision!,name:target,size:123,sha256:"f".repeat(64),url:"https://example.test/"+id}));
  const targets = {android:{kind:"package",packageTarget:"android"},web:{kind:"package",packageTarget:"web"}} as const;
  const {job,updater,root,cleanup} = await review(targets);
  try {
    expect(job.state).toBe("completed");
    const calls = buildPackage.mock.calls;
    expect(calls.map(c=>[c[3],c[4]])).toEqual([["android",candidate],["web",candidate]]);
    for (const call of calls) expect(call[2]).toMatch(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
    expect(calls[0]![2]).not.toBe(calls[1]![2]);
    const {dispatcher}=createAppUpdaterRunner(root);
    const input={job,spec:updater.registry().studio!,targetName:"android",target:targets.android,phase:"prod" as const};
    await dispatcher(input);
    expect(calls[2]![2]).toBe(calls[0]![2]);
    await dispatcher({...input,commitSha:merged});
    expect(calls[3]![2]).not.toBe(calls[0]![2]);
    await expect(dispatcher({...input,job:{...job,commitSha:null}})).rejects.toThrow(/revision/);
    expect(calls).toHaveLength(4);
  } finally { cleanup(); }
});

it("waits for Ship on iOS, merges the worker branch once and follows Apple's release commit", async () => {
  const merge = vi.spyOn(github,"mergeWorkerCandidate").mockResolvedValue(merged);
  const cloud = vi.spyOn(github,"dispatchAiGidCloud").mockResolvedValue({branch:"wolf-testflight/"+workerId,revision:merged,releaseCommit:build});
  const {updater,turn,job,cleanup} = await review({ios:{kind:"xcode_cloud",branchPrefix:"wolf-testflight/"}});
  try {
    expect(job.state).toBe("awaiting_ship");
    expect(cloud).not.toHaveBeenCalled();
    await updater.shipJob(turn,job.id);
    expect(merge).toHaveBeenCalledTimes(1);
    expect(cloud.mock.calls[0]?.[2]).toEqual({id:workerId,pull:null,commit:merged});
    const result = {repo,state:"completed" as const,detail:"Apple confirmed this build"};
    expect(updater.ingestDeliveryEvent({...result,commitSha:candidate})).toBeNull();
    expect(updater.ingestDeliveryEvent({...result,commitSha:merged})).toBeNull();
    expect(updater.ingestDeliveryEvent({...result,commitSha:build})).toMatchObject({state:"completed",commitSha:candidate});
  } finally {cleanup();}
});

it("matches a production deployment and a rollback to the actual GitHub merge, preserving the reviewed revision", async () => {
  vi.spyOn(github,"mergeWorkerCandidate").mockResolvedValue(merged);
  const revert = vi.spyOn(github,"revertGitHubCommit").mockResolvedValue({revertSha:"d".repeat(40),pullUrl:"https://github.com/"+repo+"/pull/8"});
  const {updater,turn,job,cleanup} = await review({site:{kind:"pages"}});
  try {
    await updater.shipJob(turn,job.id);
    const result = {repo,state:"completed" as const,detail:"GitHub Pages confirmed"};
    expect(updater.ingestDeliveryEvent(result)).toBeNull();
    expect(updater.ingestDeliveryEvent({...result,commitSha:candidate})).toBeNull();
    expect(updater.ingestDeliveryEvent({...result,commitSha:merged})).toMatchObject({state:"completed",commitSha:candidate});
    await updater.rollbackJob(turn,job.id);
    expect(revert.mock.calls[0]?.[2].commitSha).toBe(merged);
  } finally {cleanup();}
});

it("does not claim a Git checkout can roll back a container without its previous image", async () => {
  const {updater,turn,job,cleanup} = await review({
    web:{kind:"pages"},
    production:{kind:"container_host",slug:"studio",domain:"apps.example.org",env:"prod"},
  },async ({phase})=>({status:"completed",detail:"Done",previewUrl:phase==="preview"?"https://preview.example.org":undefined}));
  try {
    const done = await updater.shipJob(turn,job.id);
    expect(done.previousRevision).toBeNull();
    await expect(updater.rollbackJob(turn,job.id)).rejects.toThrow("No previous release");
  } finally {cleanup();}
});

it("keeps a second release pending and ignores duplicate or unrelated callbacks", async () => {
  const {updater,turn,job,cleanup} = await review({
    ios:{kind:"xcode_cloud",branchPrefix:"wolf-testflight/"}, web:{kind:"pages"},
  }, async ({targetName}) => ({
    status:"dispatched", detail:"Building "+targetName, deliverySha:targetName === "ios" ? build : merged, mergedSha:merged,
  }));
  try {
    await updater.shipJob(turn,job.id);
    const ios = {repo,commitSha:build,state:"completed" as const,detail:"Apple confirmed"};
    expect(updater.ingestDeliveryEvent(ios)?.state).toBe("dispatched");
    expect(updater.ingestDeliveryEvent(ios)).toBeNull();
    expect(updater.ingestDeliveryEvent({...ios,commitSha:merged,state:"failed",detail:"Pages failed"})?.state).toBe("failed");
    expect(updater.getJob(job.id)?.events.some(e=>e.message.includes("Apple confirmed"))).toBe(true);
  } finally {cleanup();}
});

it("links a portfolio pull to its own release and accepts only its confirmed publication", async () => {
  const {updater,turn,job,cleanup} = await review({preview:{kind:"branch"}}, async()=>({status:"dispatched",detail:"Branch published"}));
  try {
    const action = {repo,targetKind:"branch" as const, pullNumber:42,state:"completed" as const,detail:"Preview online"};
    expect(updater.ingestDeliveryEvent(action)).toBeNull();
    updater.linkDeliveryPull(repo,{job:workerId,pull:42,sha:merged});
    expect(updater.ingestDeliveryEvent(action)).toBeNull();
    updater.linkDeliveryPull(repo,{job:workerId,pull:42,sha:candidate});
    expect(updater.ingestDeliveryEvent(action)).toMatchObject({id:job.id,state:"completed",pullNumber:42});
  } finally {cleanup();}
});

it("checks only the recorded workflow run, and never starts another one on refresh", async () => {
  const dispatch = vi.fn(async () => ({status:"dispatched" as const, detail:"Build started", mergedSha:merged, runId:"123"}));
  const read = vi.spyOn(github,"readWorkflowResult").mockResolvedValue({state:"completed",detail:"Published",url:"https://github.com/example/studio/actions/runs/123"});
  const {updater,turn,job,cleanup} = await review({desktop:{kind:"gh_actions",workflow:"desktop.yml"}}, dispatch);
  try {
    await updater.shipJob(turn,job.id);
    expect(updater.ingestDeliveryEvent({repo,commitSha:merged,state:"completed",detail:"Unrelated push",targetKind:"push"})).toBeNull();
    await updater.refreshDeliveries();
    expect(updater.getJob(job.id)).toMatchObject({
      state:"completed",prodUrl:null,artifacts:[{name:"GitHub Actions",url:"https://github.com/example/studio/actions/runs/123"}],
    });
    expect(read).toHaveBeenCalledWith(expect.any(String),repo,"123",merged);
    expect(dispatch).toHaveBeenCalledTimes(1);
  } finally {cleanup();}
});

it.each([0,1])("restores the Home update result after restart, exit %s, without repeating the command", async exitCode => {
  const calls:string[] = [];
  const {updater,turn,job,cleanup,store,root,spool} = await review({
    home:{kind:"openstrudel_update",preserveContainers:["review"]}, pkg:{kind:"package",packageTarget:"web"},
  },async ({targetName})=>{
    calls.push(targetName);
    return {status:"completed",detail:"Ready",mergedSha:merged};
  },true);
  try {
    expect((await updater.shipJob(turn,job.id)).state).toBe("dispatched");
    const requests = readdirSync(join(spool,"requests"));
    expect(requests).toHaveLength(1);
    const command = JSON.parse(readFileSync(join(spool,"requests",requests[0]!),"utf8"));
    expect(command.command).toBe("openstrudel-update --revision "+merged);
    const shell = new ServerShell(store,root,async()=>{});
    const restarted = new AppUpdater(store,root,{shell});
    writeFileSync(join(spool,"results",requests[0]!),JSON.stringify({exitCode,seconds:4,output:"private runner output"}));
    shell.collect();
    const result = restarted.getJob(job.id);
    expect(result?.state).toBe(exitCode===0?"completed":"failed");
    expect(result?.detail).not.toContain("private runner output");
    expect(calls).toEqual(["pkg","home"]);
    expect(readdirSync(join(spool,"requests"))).toEqual(requests);
  } finally {cleanup();}
});

it("recovers a verified deployment comment delivered before its matching pull request", async () => {
  const root = mkdtempSync(join(tmpdir(), "app-early-"));
  const secret = "local-test", dir = join(root,".data/project-worker");
  mkdirSync(join(dir,"webhooks/example"),{recursive:true});
  writeFileSync(join(dir,"webhooks",repo),secret);
  writeFileSync(join(dir,"config.json"),JSON.stringify({
    host:"localhost",user:"worker",devices:[],telegram:[],portfolio:{[repo]:{branch:"main",delivery:"branch"}},
  }));
  const home = new OpenStrudelRuntime({rootDirectory:root, dbPath:":memory:", engine:new MockCodexEngine(), startTelegram:false, mobilePort:0});
  const builds = AiGidBuilds.start(home.store,home.messages.files,home.account);
  try {
    const { port } = await home.api.listenHooks("127.0.0.1",0);
    const repository = { full_name:repo,default_branch:"main" };
    const post = async (event:string,data:object) => {
      const body = JSON.stringify({repository,...data});
      return fetch("http://127.0.0.1:"+port+"/hooks/wolf-projects/"+repo,{
        method:"POST",body,headers:{"x-github-event":event,"x-hub-signature-256":"sha256="+createHmac("sha256",secret).update(body).digest("hex")},
      });
    };
    home.store.db.prepare(`INSERT INTO app_jobs(id,proposal_id,proposal_version,app_id,repo,provider,targets_json,state,
      commit_sha,branch,created_at,updated_at) VALUES('early','proposal',1,'studio',?,'codex','["site"]','dispatched',?,?,datetime('now'),datetime('now'))`)
      .run(repo,candidate,"wolf/project-"+workerId);
    home.store.db.prepare("INSERT INTO app_deliveries VALUES('early','site','branch',?,NULL,'dispatched')").run(candidate);
    const bot = {id:41898282,login:"github-actions[bot]"};
    const issue = {number:42,pull_request:{}};
    const url = "https://studio.bbf.waiwai.is/";
    const comment = {user:bot,body:"**Your change is online.** Open "+url};
    expect((await post("issue_comment",{action:"created",issue,comment,sender:bot})).status).toBe(200);
    const pull = (sha:string) => post("pull_request",{pull_request:{
      head:{repo:repository,sha,ref:"wolf/project-"+workerId},base:{repo:repository,ref:"main"},number:42,
    }});
    expect((await pull(merged)).status).toBe(200);
    expect(home.appUpdater.getJob("early")?.state).toBe("dispatched");
    expect((await pull(candidate)).status).toBe(200);
    expect(home.appUpdater.getJob("early")).toMatchObject({state:"completed",pullNumber:42,detail:expect.stringContaining(url)});
  } finally {
    await builds?.close();
    await home.stop();
    rmSync(root,{recursive:true,force:true});
  }
});

it("keeps an unconfirmed build out of the live environment", async () => {
  const {updater,turn,job,cleanup} = await review({site:{kind:"pages"}},async()=>({
    status:"dispatched",detail:"Queued",mergedSha:merged,prodUrl:"https://preview.example.org",
  }));
  try {
    await updater.shipJob(turn,job.id);
    const before = (await updater.overview()).apps.find(a=>a.id==="studio")!;
    expect(before.environments.prodUrl).toBeNull();
    updater.ingestDeliveryEvent({repo,commitSha:merged,targetKind:"pages",state:"completed",detail:"Online",url:"https://example.org"});
    expect((await updater.overview()).apps.find(a=>a.id==="studio")!.environments.prodUrl).toBe("https://example.org");
  } finally {cleanup();}
});

it("retains a review while CI is pending, then ships the reviewed candidate at most once", async () => {
  const ready = vi.fn(async (): Promise<void> => { throw Error("Checks running"); });
  const dispatcher = vi.fn(async () => ({status:"completed" as const,detail:"Done",mergedSha:merged}));
  const {updater,turn,job,cleanup} = await review({web:{kind:"pages"}},dispatcher,false,ready);
  try {
    expect(job.events.map(event=>event.message).join(" ")).not.toContain("Checks passed.");
    await expect(updater.shipJob(turn,job.id)).rejects.toThrow("Checks running");
    expect(updater.getJob(job.id)?.state).toBe("awaiting_ship");
    expect(dispatcher).not.toHaveBeenCalled();
    ready.mockImplementation(async () => undefined);
    const results = await Promise.allSettled([updater.shipJob(turn,job.id),updater.shipJob(turn,job.id)]);
    expect(results.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    expect(dispatcher).toHaveBeenCalledOnce();
    expect(updater.getJob(job.id)?.state).toBe("completed");
  } finally { cleanup(); }
});

it("rechecks permission when access changes during GitHub verification", async () => {
  const ready = vi.fn(async () => undefined);
  const dispatcher = vi.fn(async () => ({status:"completed" as const,detail:"Done",mergedSha:merged}));
  const {updater,turn,job,cleanup} = await review({web:{kind:"pages"}},dispatcher,false,ready);
  try {
    ready.mockImplementation(async () => {
      const current = updater.registry().studio!;
      updater.registerApp("studio",{...current,approvers:{owners:[],devices:["another-phone"],groups:[]}});
    });
    await expect(updater.shipJob(turn,job.id)).rejects.toThrow(/access|authorized/i);
    expect(dispatcher).not.toHaveBeenCalled();
    expect(updater.getJob(job.id)?.state).toBe("awaiting_ship");
  } finally { cleanup(); }
});

it("retains quiet project history and outstanding approvals after other projects have 40 newer runs", async () => {
  const {updater,turn,job,store,cleanup} = await review({web:{kind:"pages"}});
  try {
    const plan = updater.propose(turn,{appId:"studio",goal:"Another change",targets:["web"]});
    updater.registerApp("busy",{...updater.registry().studio!,repo:"example/busy"});
    for(let i=0;i<41;i++){
      const newer=updater.propose(turn,{appId:"busy",goal:"Update "+i,targets:["web"]});
      const time = new Date(Date.now()+60_000+i).toISOString();
      store.db.prepare("UPDATE app_proposals SET updated_at=? WHERE id=?").run(time,newer.id);
      store.db.prepare("INSERT INTO app_jobs(id,proposal_id,proposal_version,app_id,repo,provider,targets_json,state,created_at,updated_at) VALUES (?,?,1,'busy','example/busy','codex','[]','completed',?,?)")
        .run("b"+i, newer.id,time,time);
    }
    const overview = await updater.overview();
    const studio = overview.apps.find(app=>app.id==="studio")!;
    expect(studio.pendingProposals.map(p=>p.id)).toContain(plan.id);
    expect(studio.activeRun?.id).toBe(job.id);
    expect(overview.apps.find(app=>app.id==="busy")?.recentRuns).toHaveLength(5);
  } finally { cleanup(); }
});

it.each([undefined,"short"])("never queues a Home update without a verified merge revision (%s)",async revision=>{
  const {updater,turn,job,cleanup,spool} = await review({
    home:{kind:"openstrudel_update",preserveContainers:["review"]},
  },async()=>({status:"completed",detail:"Ready",mergedSha:revision}),true);
  try {
    await expect(updater.shipJob(turn,job.id)).rejects.toThrow(/revision/);
    expect(readdirSync(join(spool,"requests"))).toEqual([]);
  } finally { cleanup(); }
});
