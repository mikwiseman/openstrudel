import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { MobileAccess } from "../src/mobile.js";
import { Store } from "../src/store.js";
import { createSignIn, signInServer } from "../services/sign-in/server.mjs";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const signer = publicKey.export({ type: "spki", format: "der" }).toString("base64");
const email = "owner@example.com";
const home = { host: "one.example", port: 7789, name: "One", pin: "a".repeat(64), keyPin: "b".repeat(64) };

function setup(homes = [home]) {
  let now = Date.now();
  const send = vi.fn(async (_email: string, _code: string) => {});
  const auth = createSignIn({ email, homes, privateKey }, send, () => now);
  return { auth, send, pass: (ms: number) => { now += ms; }, now: () => now };
}

it("only sends to the configured mailbox, binds the code to its request and consumes it once", async () => {
  const { auth, send } = setup([home, { ...home, host: "two.example", keyPin: "c".repeat(64) }]);
  const unknown = auth.start("someone@example.com");
  expect(send).not.toHaveBeenCalled();
  const challenge = auth.start(" Owner@Example.com ");
  expect(unknown).toHaveLength(challenge.length);
  const [to, code] = send.mock.calls[0]!;
  expect(to).toBe(email);
  expect(code).toMatch(/^\d{6}$/);
  expect(auth.verify(unknown, code)).toBeNull();
  expect(auth.verify(challenge, code)).toHaveLength(2);
  expect(auth.verify(challenge, code)).toBeNull();
});

it("limits sends, attempts and expiry, including resends from another device", () => {
  const { auth, send, pass } = setup();
  const first = auth.start(email);
  const code = send.mock.calls[0]![1];
  expect(auth.start(email)).not.toBe(first);
  expect(send).toHaveBeenCalledTimes(1);
  const wrong = code === "000000" ? "000001" : "000000";
  for (let i = 0; i < 5; i++) expect(auth.verify(first, wrong)).toBeNull();
  expect(auth.verify(first, code)).toBeNull();
  pass(61_000);
  const second = auth.start(email);
  pass(61_000);
  const third = auth.start(email);
  expect(auth.verify(second, send.mock.calls[1]![1])).toBeNull();
  pass(601_000);
  expect(auth.verify(third, send.mock.calls[2]![1])).toBeNull();
  for (let i = 0; i < 15; i++) { pass(61_000); auth.start(email); }
  expect(send.mock.calls.length).toBeLessThanOrEqual(10);
});

it("recovers a lost start response only for the same attempt and address, without resending or resetting guesses", async () => {
  const { auth, send, pass } = setup();
  const server = signInServer(auth);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const attempt = randomUUID();
  async function start(mail: string, id = attempt) {
    const response = await fetch("http://127.0.0.1:" + (address as { port: number }).port + "/start", {
      method:"POST", headers:{"content-type":"application/json"}, body: JSON.stringify({email:mail, attempt:id}),
    });
    expect(response.status).toBe(202);
    return (await response.json() as {challenge:string}).challenge;
  }
  try {
    const first = await start(email);
    const code = send.mock.calls[0]![1];
    expect(await start(email.toUpperCase())).toBe(first);
    const unknown = await start("nobody@example.com");
    expect(await start("nobody@example.com")).toBe(unknown);
    expect(unknown).not.toBe(first);
    expect(auth.verify(await start(email, randomUUID()), code)).toBeNull();
    for (let n = 0; n < 5; n++) expect(auth.verify(await start(email), "not-a-code")).toBeNull();
    pass(65_000);
    expect(auth.verify(await start(email), code)).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    const fresh = await start(email, randomUUID());
    expect(auth.verify(await start(email), send.mock.calls[1]![1])).toBeNull();
    expect(auth.verify(fresh, send.mock.calls[1]![1])).toHaveLength(1);
  } finally { server.close(); }
});

it("returns the original, unextended Home receipts only to a retry of the same verification on the same phone", async () => {
  const { auth, send, pass } = setup([home, { ...home, name:"Two", host:"two.example", keyPin:"c".repeat(64) }]);
  const server = signInServer(auth);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const url = "http://127.0.0.1:" + address.port + "/verify";
  const attempt = randomUUID();
  const challenge = auth.start(email, attempt);
  const code = send.mock.calls[0]![1];
  async function verify(id?:string, digits = code) {
    const response = await fetch(url, {method:"POST", headers:{"content-type":"application/json"},
      body:JSON.stringify({challenge, code:digits, attempt:id})});
    return { status:response.status, result:await response.json() as {homes:Array<{url:string; proof:string}>} };
  }
  try {
    const first = await verify(attempt);
    expect(first.status).toBe(200);
    expect(first.result.homes).toHaveLength(2);
    pass(30_000);
    expect((await verify()).status).toBe(401);
    expect((await verify(randomUUID())).status).toBe(401);
    expect((await verify(attempt, code === "000000" ? "999999" : "000000")).status).toBe(401);
    expect(await verify(attempt)).toEqual(first);
    expect(send).toHaveBeenCalledTimes(1);
    pass(150_000);
    expect((await verify(attempt)).status).toBe(401);
  } finally { server.close(); }
});

it("keeps older clients one-shot and discards a pending receipt when a fresh code is issued", () => {
  const {auth,send,pass} = setup();
  const attempt = randomUUID();
  const old = auth.start(email,attempt);
  const code = send.mock.calls[0]![1];
  expect(auth.verify(old,code)).toHaveLength(1);
  expect(auth.verify(old,code,attempt)).toBeNull();
  pass(61_000);
  const a = randomUUID(), b = auth.start(email,a), c = send.mock.calls[1]![1];
  expect(auth.verify(b,c,randomUUID())).toBeNull();
  expect(auth.verify(b,c,a)).toHaveLength(1);
  pass(61_000);
  auth.start(email,randomUUID());
  expect(auth.verify(b,c,a)).toBeNull();
});

it("discards undelivered codes", async () => {
  const { auth, send } = setup();
  send.mockRejectedValueOnce(new Error("delivery failed"));
  const challenge = auth.start(email);
  await new Promise(resolve => setImmediate(resolve));
  expect(auth.verify(challenge, send.mock.calls[0]![1])).toBeNull();
});

function redeem(port: number, ticket: {url: string; proof: string}, nonce = "n".repeat(32)) {
  return new Promise<{status: number; token: string}>((resolve, reject) => {
    const key = new URL(ticket.url).searchParams.get("key");
    const req = request({hostname:"127.0.0.1", port, method:"POST", path:"/pair", rejectUnauthorized:false,
      headers: {authorization:"Bearer " + key, "x-openstrudel-email-proof":ticket.proof, "x-openstrudel-pair-id":nonce}}, res => {
      let body = "";
      res.on("data", chunk => { body += chunk; });
      res.on("end", () => resolve({status:res.statusCode!,token:JSON.parse(body).token}));
    });
    req.on("error", reject);
    req.end(JSON.stringify({name:"iPhone"}));
  });
}

it("requires opt-in and a signature for this Home, resists replay after restart and leaves QR invites alone", async () => {
  const directory = await mkdtemp(join(tmpdir(), "strudel-signin-")), store = new Store(":memory:");
  const config = {directory, host:"127.0.0.1", port:0};
  const mobile = new MobileAccess(store, (_req, res) => res.end("{}"), config);
  try {
    const invitation = await mobile.invite(true);
    const {auth,send,pass,now} = setup([{...home,keyPin:(await mobile.endpoint()).pin},home]);
    const [valid, elsewhere] = auth.verify(auth.start(email), send.mock.calls[0]![1]);
    expect((await redeem(mobile.port!, valid)).status).toBe(401);
    vi.stubEnv("OPENSTRUDEL_EMAIL_SIGNER",signer);
    expect((await redeem(mobile.port!, elsewhere)).status).toBe(401);
    expect((await redeem(mobile.port!, {...valid, url:elsewhere.url})).status).toBe(401);
    const paired = await redeem(mobile.port!, valid);
    expect(paired.status).toBe(200);
    expect(await redeem(mobile.port!,valid)).toEqual(paired);
    expect(mobile.status().clients).toMatchObject([{role:"owner",label:"iPhone"}]);
    expect(mobile.status().invitations[0]?.id).toBe(invitation.id);
    await mobile.close(); await mobile.restore();
    expect((await redeem(mobile.port!,valid,"m".repeat(32))).status).toBe(401);
    mobile.revokeClient(mobile.status().clients[0]!.id);
    expect((await redeem(mobile.port!,valid)).status).toBe(401);
    pass(61_000);
    const [late] = auth.verify(auth.start(email),send.mock.calls[1]![1]);
    vi.spyOn(Date,"now").mockReturnValue(now()+601_000);
    await mobile.close();
    const restarted = new MobileAccess(store, (_req,res) => res.end("{}"),config);
    try { await restarted.restore(); expect((await redeem(restarted.port!,late)).status).toBe(401); }
    finally { await restarted.close(); }
  } finally { vi.unstubAllEnvs(); vi.restoreAllMocks(); await mobile.close(); store.close(); await rm(directory,{recursive:true,force:true}); }
});

it("shares only selected published information with a colleague and revokes every device immediately", async () => {
  const { OpenStrudelRuntime } = await import("../src/runtime.js");
  const { MockCodexEngine } = await import("../src/codex.js");
  const root = await mkdtemp(join(tmpdir(), "strudel-reader-"));
  vi.stubEnv("OPENSTRUDEL_EMAIL_SIGNER", signer);
  vi.stubEnv("OPENSTRUDEL_MEMBER_EMAIL", "1");
  const runtime = new OpenStrudelRuntime({rootDirectory:root, dbPath:":memory:", apiToken:"test-owner", engine:new MockCodexEngine(), startTelegram:false, mobilePort:0});
  try {
    const { port } = await runtime.api.listen("127.0.0.1", 0);
    const mobile = runtime.api.mobile;
    const owner = (path: string, method = "GET", data?: object) => fetch("http://127.0.0.1:"+port+"/v1/"+path,
      {method,headers:{authorization:"Bearer test-owner","content-type":"application/json"},body:data ? JSON.stringify(data) : undefined});
    for (const id of ["one","two"]) {
      expect((await owner("projects","POST",{id,spec:{repo:"example/"+id,name:id,approvers:{},targets:{source:{kind:"pr_only"}}}})).ok).toBe(true);
    }
    const colleague = "reader@example.com";
    const share = (projects: string[]) => owner("mobile/members","POST",{email:colleague,projects,news:[]});
    expect((await share([])).ok).toBe(false);
    expect((await share(["invalid"])).ok).toBe(false);
    const result = await share(["two"]);
    expect(result.ok).toBe(true);
    const { members, revision } = await result.json() as any;
    const id = members[0].id;
    const { pin } = await mobile.endpoint();
    const address = {...home, host:"127.0.0.1", port:mobile.port!, keyPin:pin, members:true};
    const send = vi.fn(async (_email: string,_code: string) => {});
    const auth = createSignIn({ email, homes:[address], privateKey },send);
    const login = async (mail:string) => {
      const challenge = auth.start(mail);
      await new Promise(resolve=>setTimeout(resolve,150));
      return auth.verify(challenge,send.mock.calls.at(-1)?.[1]);
    };
    expect(await login("not-invited@example.com")).toBeNull();
    const [ticket] = await login(colleague);
    expect(send.mock.calls[0]?.[0]).toBe(colleague);
    expect((await redeem(address.port,{...ticket,proof:ticket.proof.split(".").slice(0,2).join(".")})).status).toBe(401);
    const reader = await redeem(address.port,ticket);
    expect(reader.status).toBe(200);
    const get = (path:string,method="GET") => new Promise<any>((resolve,reject) => {
      const req=request({hostname:"127.0.0.1",port:address.port,path,method,rejectUnauthorized:false,headers:{authorization:"Bearer "+reader.token}},res=>{
        let body="";res.on("data",c=>{body+=c;});res.on("end",()=>resolve({status:res.statusCode,body:JSON.parse(body)}));
      });req.on("error",reject);req.end();
    });
    expect((await get("/health")).body.sharedVersion).toBe(1);
    expect((await get("/v1/shared")).body).toEqual({projects:[{id:"two",name:"two",state:null,updatedAt:null}],stories:[]});
    for (const path of ["/v1/projects","/v1/projects/two/checks","/v1/conversations","/v1/mobile/members","/v1/settings","/v1/files","/v1/profiles/one/news"])
      expect((await get(path)).status).toBe(403);
    expect((await get("/v1/shared","POST")).status).toBe(403);
    const checks = vi.spyOn(runtime.appUpdater,"projectChecks").mockResolvedValue({
      repo:"example/two",branch:"main",sha:"a".repeat(40),state:"passed",url:"https://github.com/example/two/actions/runs/99",
    });
    const allowed = "/v1/shared/projects/two/checks";
    expect((await get("/v1/shared/projects/one/checks")).status).toBe(403);
    expect((await get(allowed,"POST")).status).toBe(403);
    expect(checks).not.toHaveBeenCalled();
    expect(await get(allowed)).toEqual({status:200,body:{state:"passed"}});
    checks.mockResolvedValueOnce({repo:"example/secret",branch:"main",state:"failed"});
    expect((await get(allowed)).status).toBe(403);
    checks.mockResolvedValueOnce({repo:"example/two",branch:"main",state:"internal" as any});
    expect((await get(allowed)).body).toEqual({state:"unavailable"});
    const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
    checks.mockImplementationOnce(async () => {
      started.resolve();
      await finish.promise;
      return {repo:"example/two",branch:"main",state:"passed"};
    });
    const pending = get(allowed);
    await started.promise;
    expect((await owner("projects","POST",{id:"two",spec:{repo:"example/different",name:"Private replacement",approvers:{},targets:{source:{kind:"pr_only"}}}})).ok).toBe(true);
    finish.resolve();
    expect((await pending).status).toBe(403);
    expect((await get(allowed)).status).toBe(403);
    expect(checks).toHaveBeenCalledTimes(4);
    expect((await get("/v1/shared")).body.projects).toEqual([]);
    const current = await (await owner("mobile/members")).json() as any;
    expect(current.members[0].projects).toEqual([]);
    expect(revision).toMatch(/^[a-f0-9]{64}$/);
    const edit = (value:string) => owner("mobile/members","POST",{email:colleague,projects:["one"],news:[],revision:value});
    expect((await edit(revision)).status).toBe(409);
    expect((await get("/v1/shared")).body.projects).toEqual([]);
    const updated = await (await edit(current.revision)).json() as any;
    expect(updated.members[0].devices).toBe(1);
    expect(updated.members[0]).not.toHaveProperty("credentials");
    expect(updated.members[0]).not.toHaveProperty("repositories");
    expect((await get("/v1/shared")).body.projects.map((x:any)=>x.id)).toEqual(["one"]);
    checks.mockImplementationOnce(async () => {
      expect((await owner("mobile/members/"+id,"DELETE")).ok).toBe(true);
      return {repo:"example/one",branch:"main",state:"passed"};
    });
    expect((await get("/v1/shared/projects/one/checks")).status).toBe(403);
    expect((await get(allowed)).status).toBe(401);
    expect((await edit(updated.revision)).status).toBe(409);
    expect((await (await owner("mobile/members")).json() as any).members).toEqual([]);
    expect((await get("/v1/shared")).status).toBe(401);
    expect((await redeem(address.port,ticket)).status).toBe(401);
  } finally { await runtime.stop(); vi.unstubAllEnvs(); await rm(root,{recursive:true,force:true}); }
});
