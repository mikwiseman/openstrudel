import { afterEach, expect, it, vi } from "vitest";
const wire = vi.hoisted(() => ({ request: vi.fn(), notify: undefined as undefined | ((message: any) => void), serverRequest: undefined as undefined | ((method: string, params: any) => Promise<unknown>) }));
vi.mock("../src/rpc.js", () => ({ CodexRpc: class {
  closed = false;
  exited = Promise.resolve();
  constructor(_home: unknown, notify: (message: any) => void, serverRequest?: (method: string, params: any) => Promise<unknown>) { wire.notify = notify; wire.serverRequest = serverRequest; }
  initialize = async () => undefined;
  request = wire.request;
  close() { this.closed = true; }
} }));
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexEngineAdapter } from "../src/codex.js";
afterEach(() => {wire.request.mockReset();vi.useRealTimers();});

it.each(["read_model_settings", "correspondence_checkpoint", "unipile_accounts", "unipile_read", "github_checkout", "read_team", "sign_document",
  "aigid_testflight", "aigid_build_status", "aigid_propose", "aigid_approve", "aigid_cancel_proposal", "aigid_inspect", "project_repositories", "project_build", "project_build_status", "project_package"])("offers current %s to an existing native thread and closes it after the turn", async (toolName) => {
  let endpoint: { url: string; http_headers: Record<string,string>; default_tools_approval_mode?: string; tool_timeout_sec?: number } | undefined;
  const call = vi.fn(async () => ({ saved: true }));
  wire.request.mockImplementation(async (method: string, params: any) => {
    if (method === "configRequirements/read") return { requirements: null };
    if (method === "model/list") return { data: [] };
    if (method === "thread/resume") {
      if (["aigid_testflight","project_build","project_package"].includes(toolName)) expect(params.developerInstructions).toMatch(/finish this conversational turn/i);
      // read_team is available only to the private owner and private-source-approved runs.
      if (toolName === "read_team") {
        expect(params.developerInstructions).toContain("mik-mcp");
        expect(params.developerInstructions).toMatch(/company.*recall|recall.*company/i);
        expect(params.developerInstructions).toMatch(/latest.*outgoing/i);
        expect(params.developerInstructions).toMatch(/personal brief[^.]*personal life/i);
        expect(params.developerInstructions).toContain("if the sender can clarify");
        expect(params.developerInstructions).toContain("only the owner can supply");
      } else expect(params.developerInstructions).not.toContain("mik-mcp");
      if (toolName === "sign_document") expect(params.developerInstructions).toContain("openstrudel_runtime.sign_document");
      endpoint = params.config["mcp_servers.openstrudel_runtime"]; return { thread: { id: "existing" } }; }
    if (["thread/unsubscribe","thread/inject_items"].includes(method)) return {};
    if (method === "turn/start") {
      expect(endpoint?.url).toMatch(/^http:\/\/127\.0\.0\.1:/);
      // Codex would otherwise refuse the Home's own tools under approval_policy "never" (seen on Wolf, 3 November 2026).
      expect(endpoint?.default_tools_approval_mode).toBe("approve");
      // Cloning a large repository takes longer than Codex's default 60 seconds per MCP call.
      expect(endpoint?.tool_timeout_sec).toBe(1800);
      const post = (method: string, params = {}) => fetch(endpoint!.url,{method:"POST",headers:{...endpoint!.http_headers,"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}).then(r=>r.json());
      expect((await post("tools/list")).result.tools[0].name).toBe(toolName);
      expect((await post("tools/call",{name:toolName,arguments:{scope:"home",id:null}})).result.isError).toBeUndefined();
      queueMicrotask(()=>wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}}));
      return {turn:{id:"turn"}};
    }
    throw new Error(method);
  });
  const engine = new CodexEngineAdapter();
  try {
    const names = toolName === "read_team" ? [toolName, "correspondence_context"] : [toolName];
    await engine.run("Use the current tool",{threadId:"existing",tools:{definitions:names.map(name => ({type:"function",name,description:"Read",inputSchema:{type:"object",properties:{}}})),call}});
    expect(call).toHaveBeenCalledWith(toolName,{scope:"home",id:null});
    expect(wire.request.mock.calls.some(([m])=>m === "thread/start")).toBe(false);
    await expect(fetch(endpoint!.url)).rejects.toThrow();
  } finally {engine.close();}
});

it("keeps the signing tool off the permanent tool list of a new chat", async () => {
  wire.request.mockImplementation(async (method: string, params: any) => {
    if (method === "configRequirements/read") return { requirements: null };
    if (method === "model/list") return { data: [] };
    if (method === "thread/start") {
      expect(params.dynamicTools.map((tool: { name: string }) => tool.name)).toEqual(["attach_file"]);
      expect(params.config["mcp_servers.openstrudel_runtime"]?.url).toBeTruthy();
      return { thread: { id: "signing" } };
    }
    if (method === "turn/start") {
      queueMicrotask(() => wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}}));
      return { turn: { id: "turn" } };
    }
    throw new Error(method);
  });
  const engine = new CodexEngineAdapter();
  const definitions = ["sign_document","attach_file"].map(name => ({ type: "function" as const, name, description: name, inputSchema: {type:"object",properties:{}} }));
  try { await engine.run("Sign this sample", { tools: { definitions, call: vi.fn() } }); }
  finally { engine.close(); }
});

it("offers the Home's standing-rule tools to an existing native thread, beside the settings an administrator's turn has", async () => {
  let endpoint: { url: string; http_headers: Record<string,string> } | undefined, listed: string[] = [];
  wire.request.mockImplementation(async (method: string, params: any) => {
    if (method === "configRequirements/read") return { requirements: null };
    if (method === "model/list") return { data: [] };
    if (method === "thread/resume") { endpoint = params.config["mcp_servers.openstrudel_runtime"]; return { thread: { id: "existing" } }; }
    if (["thread/unsubscribe","thread/inject_items"].includes(method)) return {};
    if (method === "turn/start") {
      const response = await fetch(endpoint!.url,{method:"POST",headers:{...endpoint!.http_headers,"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list",params:{}})}).then(r=>r.json());
      listed = response.result.tools.map((tool: { name: string }) => tool.name);
      queueMicrotask(()=>wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}}));
      return {turn:{id:"turn"}};
    }
    throw new Error(method);
  });
  const engine = new CodexEngineAdapter();
  const tool = (name: string) => ({ type: "function" as const, name, description: name, inputSchema: { type: "object", properties: {} } });
  try {
    // A chat started before these tools existed resumes with its old native tool list; only the bridge carries new ones.
    await engine.run("Always keep drafts", { threadId: "existing", tools: { definitions: ["read_model_settings", "save_home_rule", "remove_home_rule"].map(tool), call: vi.fn() } });
    expect(listed).toEqual(expect.arrayContaining(["save_home_rule", "remove_home_rule"]));
  } finally { engine.close(); }
});

it("releases a silent turn after native tool exhaustion without timing out ordinary long work",async()=>{
  vi.useFakeTimers();
  wire.request.mockImplementation(async(method:string)=>{
    if(method==="configRequirements/read")return {requirements:null};
    if(method==="model/list")return {data:[]};
    if(method==="thread/start")return {thread:{id:"resource-thread"}};
    if(method==="turn/start")return {turn:{id:"t"}};
    if(method==="turn/interrupt")return {};
    throw Error(method);
  });
  const engine=new CodexEngineAdapter();
  const pending=engine.run("read a file");
  const rejected=expect(pending).rejects.toThrow("ресурсов");
  await vi.waitFor(()=>expect(wire.request.mock.calls.some(([m])=>m==="turn/start")).toBe(true));
  await vi.advanceTimersByTimeAsync(600_000);
  expect(engine.busy).toBe(true);
  wire.notify?.({method:"item/completed",params:{threadId:"resource-thread",item:{type:"commandExecution",exitCode:1,aggregatedOutput:"bwrap: Creating new namespace failed: Resource temporarily unavailable"}}});
  await vi.advanceTimersByTimeAsync(120_000);
  await rejected;
  expect(engine.busy).toBe(false);
  expect(wire.request.mock.calls.some(([m])=>m==="turn/interrupt")).toBe(true);
  engine.close();
});

it("does not release a turn while its own dynamic tool is still working",async()=>{
  vi.useFakeTimers();
  wire.request.mockImplementation(async(method:string)=>{
    if(method==="configRequirements/read")return {requirements:null};
    if(method==="model/list")return {data:[]};
    if(method==="thread/start")return {thread:{id:"tool-thread"}};
    if(method==="turn/start")return {turn:{id:"t"}};
    if(method==="turn/interrupt")return {};
    throw Error(method);
  });
  let finishTool!:(value:unknown)=>void;
  const engine=new CodexEngineAdapter();
  const pending=engine.run("connect the calendar",{tools:{definitions:[],call:()=>new Promise(resolve=>finishTool=resolve)}});
  await vi.waitFor(()=>expect(wire.request.mock.calls.some(([m])=>m==="turn/start")).toBe(true));
  // An earlier command failed, then the employee waits for the owner to finish signing in.
  wire.notify?.({method:"item/completed",params:{threadId:"tool-thread",item:{type:"commandExecution",exitCode:127,aggregatedOutput:"sh: jq: command not found"}}});
  const call=wire.serverRequest!("item/tool/call",{threadId:"tool-thread",tool:"connect_service",arguments:{}});
  await vi.advanceTimersByTimeAsync(600_000);
  expect(wire.request.mock.calls.some(([m])=>m==="turn/interrupt")).toBe(false);
  finishTool({connected:true});
  await expect(call).resolves.toMatchObject({success:true});
  wire.notify?.({method:"turn/completed",params:{threadId:"tool-thread",turn:{status:"completed"}}});
  await expect(pending).resolves.toMatchObject({threadId:"tool-thread"});
  engine.close();
});

it("still releases a silent turn after its dynamic tool returns",async()=>{
  vi.useFakeTimers();
  wire.request.mockImplementation(async(method:string)=>{
    if(method==="configRequirements/read")return {requirements:null};
    if(method==="model/list")return {data:[]};
    if(method==="thread/start")return {thread:{id:"quiet-thread"}};
    if(method==="turn/start")return {turn:{id:"t"}};
    if(method==="turn/interrupt")return {};
    throw Error(method);
  });
  const engine=new CodexEngineAdapter();
  const pending=engine.run("read a file",{tools:{definitions:[],call:async()=>({ok:true})}});
  const rejected=expect(pending).rejects.toThrow("ресурсов");
  await vi.waitFor(()=>expect(wire.request.mock.calls.some(([m])=>m==="turn/start")).toBe(true));
  wire.notify?.({method:"item/completed",params:{threadId:"quiet-thread",item:{type:"commandExecution",exitCode:1,aggregatedOutput:"Resource temporarily unavailable"}}});
  await wire.serverRequest!("item/tool/call",{threadId:"quiet-thread",tool:"read_chat_history",arguments:{}});
  await vi.advanceTimersByTimeAsync(120_000);
  await rejected;
  engine.close();
});

it("keeps chatting when a helper employee saved a reasoning level the account no longer offers",async()=>{
  wire.request.mockImplementation(async(method:string,params:any)=>{
    if(method==="configRequirements/read")return {requirements:null};
    if(method==="model/list")return {data:[{model:"recommended",isDefault:true,defaultReasoningEffort:"medium",supportedReasoningEfforts:[{reasoningEffort:"low"},{reasoningEffort:"medium"}]}]};
    if(method==="thread/start")return {thread:{id:"helper-thread"}};
    if(method==="turn/start"){queueMicrotask(()=>wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}}));return {turn:{id:"turn"}};}
    throw Error(method);
  });
  const engine=new CodexEngineAdapter();
  const helper={id:"e1",name:"Old helper",instructions:"help",capabilities:[],model:"recommended",reasoningEffort:"xhigh",tokenLimit:null,createdAt:new Date().toISOString()};
  try {await expect(engine.run("Main chat",{employees:[helper]})).resolves.toMatchObject({threadId:"helper-thread"});}
  finally {engine.close();}
});

it("uses the account default and refreshes it without changing explicit choices",async()=>{
  let catalog:any[]=[{model:'recommended',isDefault:true,defaultReasoningEffort:'high'},{model:'explicit',defaultReasoningEffort:'low'}];
  wire.request.mockImplementation(async(method:string,params:any)=>{
    if(method==='configRequirements/read')return {requirements:null};
    if(method==='model/list')return {data:catalog};
    if(method==='thread/start'||method==='thread/resume')return {thread:{id:'recommended-thread'}};
    if(method==='thread/unsubscribe')return {};
    if(method==='turn/start') {queueMicrotask(()=>wire.notify?.({method:'turn/completed',params:{threadId:params.threadId,turn:{status:'completed'}}}));return {turn:{id:'turn'}};}
    throw new Error(method);
  });
  const engine=new CodexEngineAdapter();
  try {
    await engine.run('Automatic',{model:null,serviceTier:'default'});
    expect(wire.request.mock.calls.filter(([m])=>m==='turn/start').at(-1)?.[1]).toMatchObject({model:'recommended',effort:'high'});
    await engine.run('Explicit',{threadId:'recommended-thread',model:'explicit',serviceTier:'default'});
    expect(wire.request.mock.calls.filter(([m])=>m==='turn/start').at(-1)?.[1]).toMatchObject({model:'explicit',effort:'low'});
    catalog=[]; await engine.models(true);
    await engine.run('Fallback',{threadId:'recommended-thread',model:null,serviceTier:'default'});
    expect(wire.request.mock.calls.filter(([m])=>m==='turn/start').at(-1)?.[1]).toMatchObject({model:'gpt-6.1-sol',effort:'medium'});
  } finally {engine.close();}
});

it("steers the current native turn with its expected id and does not start another turn", async () => {
  wire.request.mockImplementation(async (method: string) => {
    if (method === "thread/start") return { thread: { id: "steer-thread" } };
    if (method === "turn/start") return { turn: { id: "running-turn" } };
    if (method === "turn/steer") return { turnId: "running-turn" };
    if (method === "configRequirements/read") return {requirements:null};
    if (method === "model/list") return {data:[]};
    throw new Error(method);
  });
  const engine = new CodexEngineAdapter();
  const pending = engine.run("Draft");
  await vi.waitFor(() => expect(wire.request.mock.calls.some(([m]) => m === "turn/start")).toBe(true));
  expect(await engine.steer("Keep it shorter", { threadId: "steer-thread", images: ["/tmp/fixture.png"] })).toBe(true);
  expect(wire.request.mock.calls.find(([m]) => m === "turn/steer")?.[1]).toEqual({ threadId: "steer-thread", expectedTurnId: "running-turn", input: [{ type: "text", text: "Keep it shorter" }, { type: "localImage", path: "/tmp/fixture.png" }] });
  wire.notify?.({ method: "turn/completed", params: { threadId: "steer-thread", turn: { status: "completed" } } });
  await pending;
  expect(await engine.steer("Late input", { threadId: "steer-thread" })).toBe(false);
  expect(wire.request.mock.calls.filter(([m]) => m === "turn/start")).toHaveLength(1);
  engine.close();
});

it("changes approval policy on resume without replaying identity or silently approving a pending request",async()=>{
  wire.request.mockImplementation(async(method:string,params:any)=>{
    if(method==="thread/start"||method==="thread/resume")return {thread:{id:"approval-thread"}};
    if(method==="thread/unsubscribe")return {};
    if(method==="turn/start"){
      queueMicrotask(()=>wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}}));
      return {turn:{id:"turn"}};
    }
    if (method === "configRequirements/read") return {requirements:null};
    if (method === "model/list") return {data:[]};
    throw new Error(method);
  });
  const engine=new CodexEngineAdapter({config:{mcp_servers:{fixture:{command:"test",enabled:false}}}});
  try {
    const first=await engine.run("First");
    await engine.run("Second",{threadId:first.threadId,approvalMode:"auto",groupContext:true});
    await engine.run("Third",{threadId:first.threadId,approvalMode:"approve_all",groupContext:true});
    const resumes=wire.request.mock.calls.filter(([m])=>m==="thread/resume").map(([,p])=>p);
    expect(resumes[0].approvalsReviewer).toBe("auto_review");
    expect(resumes[0].approvalPolicy.granular.request_permissions).toBe(false);
    expect(resumes[1].approvalPolicy).toBe("never");
    expect(resumes[1].config['mcp_servers.fixture.default_tools_approval_mode']).toBe("approve");
    expect(resumes[1].config.mcp_servers.fixture.enabled).toBe(false);
    expect(wire.request.mock.calls.filter(([m])=>m==="thread/unsubscribe")).toHaveLength(2);
    expect(wire.request.mock.calls.some(([m])=>m==="thread/inject_items")).toBe(false);
  }finally{engine.close();}
});

it("sends identity as developer instructions and refreshes it when the employee changes", async () => {
  wire.request.mockImplementation(async (method: string, params: any) => {
    if (method === "thread/start" || method === "thread/resume") return {thread:{id:"identity-thread"}};
    if (method === "thread/inject_items") return {};
    if (method === "turn/start") {
      queueMicrotask(() => {
        wire.notify?.({method:"item/completed",params:{threadId:params.threadId,item:{type:"agentMessage",text:"НЕТ"}}});
        wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}});
      });
      return {turn:{id:"turn"}};
    }
    if (method === "configRequirements/read") return {requirements:null};
    if (method === "model/list") return {data:[]};
    throw new Error(method);
  });
  const engine = new CodexEngineAdapter();
  try {
    const first = await engine.run("Йо!", {profile:"Отвечай только НЕТ."});
    const start = wire.request.mock.calls.find(([method]) => method === "thread/start")![1];
    expect(start.developerInstructions).toContain("Отвечай только НЕТ.");
    expect(wire.request.mock.calls.find(([method]) => method === "turn/start")![1].input[0].text).toBe("Йо!");
    await engine.run("Привет!", {threadId:first.threadId,profile:"Отвечай только НЕТ."});
    expect(wire.request.mock.calls.filter(([method]) => method === "thread/resume")).toHaveLength(0);
    await engine.run("Привет!", {threadId:first.threadId,profile:"Новая роль: редактор."});
    expect(wire.request.mock.calls.find(([method]) => method === "thread/resume")![1].developerInstructions).toContain("Новая роль: редактор.");
    const update = wire.request.mock.calls.find(([method]) => method === "thread/inject_items")![1];
    expect(update.items[0].role).toBe("developer");
    expect(update.items[0].content[0].text).toContain("Новая роль: редактор.");
  } finally { engine.close(); }
});

it("does not repeat an unchanged SOUL after a restart or eviction, and still applies a changed one",async()=>{
  wire.request.mockImplementation(async (method: string, params: any) => {
    if (method === "thread/start" || method === "thread/resume") return {thread:{id:"cold-thread"}};
    if (method === "thread/inject_items") return {};
    if (method === "turn/start") { queueMicrotask(() => wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}})); return {turn:{id:"turn"}}; }
    if (method === "configRequirements/read") return {requirements:null};
    if (method === "model/list") return {data:[]};
    throw new Error(method);
  });
  const home=mkdtempSync(join(tmpdir(),"codex-identity-"));
  const injected=()=>wire.request.mock.calls.filter(([method])=>method==="thread/inject_items").length;
  try {
    let engine=new CodexEngineAdapter({codexHome:home});
    const first=await engine.run("Йо!",{profile:"Отвечай только НЕТ."});engine.close();
    engine=new CodexEngineAdapter({codexHome:home});
    await engine.run("Привет!",{threadId:first.threadId,profile:"Отвечай только НЕТ."});engine.close();
    expect(wire.request.mock.calls.filter(([method])=>method==="thread/resume")).toHaveLength(1);
    expect(injected()).toBe(0);
    engine=new CodexEngineAdapter({codexHome:home});
    await engine.run("Привет!",{threadId:first.threadId,profile:"Новая роль: редактор."});engine.close();
    expect(injected()).toBe(1);
    engine=new CodexEngineAdapter({codexHome:home});
    await engine.run("Ещё",{threadId:first.threadId,profile:"Новая роль: редактор."});engine.close();
    expect(injected()).toBe(1);
  } finally { rmSync(home,{recursive:true,force:true}); }
});

it("refreshes native MCP credentials for each group delivery without rewriting personality",async()=>{
 wire.request.mockImplementation(async(method:string,params:any)=>{
  if(method==="thread/start" || method==="thread/resume")return {thread:{id:"group"}};
  if(method==="thread/unsubscribe")return {status:"unsubscribed"};
  if(method==="turn/start"){
   queueMicrotask(()=>wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}}));
   return {turn:{id:"turn"}};
  }
  if (method === "configRequirements/read") return {requirements:null};
  if (method === "model/list") return {data:[]};
  throw new Error(method);
 });
 const engine=new CodexEngineAdapter({telegramServers:{company:{url:"https://example.test/mcp",http_headers:{Authorization:"Bearer fixture"}}}});
 try{
  await engine.run("First",{profile:"Core",telegramActor:{userId:"7",chatId:"-100",messageId:"-100:1"}});
  await engine.run("Second",{threadId:"group",profile:"Core",telegramActor:{userId:"8",chatId:"-100",messageId:"-100:2"}});
  const resumed=wire.request.mock.calls.find(([method])=>method==="thread/resume")![1];
  expect(resumed.config["mcp_servers.company"].http_headers).toMatchObject({"x-hermes-user-id":"8","x-hermes-chat-id":"-100","x-hermes-message-id":"-100:2"});
  expect(wire.request.mock.calls.findIndex(([method])=>method==="thread/unsubscribe")).toBeLessThan(wire.request.mock.calls.findIndex(([method])=>method==="thread/resume"));
  expect(wire.request.mock.calls.some(([method])=>method==="thread/inject_items")).toBe(false);
  await engine.run("UI",{threadId:"group",profile:"Core"});
  expect(wire.request.mock.calls.filter(([method])=>method==="thread/resume").at(-1)![1].config["mcp_servers.company"].enabled).toBe(false);
 }finally{engine.close();}
});

it("starts a turn without access on a thread with no keyed services, apps, memories or helpers",async()=>{
 const home=mkdtempSync(join(tmpdir(),"codex-guest-")),memories=join(home,"memories"),workspace=join(home,"workspace"),helpers=join(home,"helpers");
 writeFileSync(join(home,"config.toml"),[
  '[mcp_servers.company]\nurl = "https://work.example/mcp"\n[mcp_servers.company.http_headers]\nAuthorization = "Bearer owner"',
  '[mcp_servers.notion]\nurl = "https://notion.example/mcp"',
  '[mcp_servers.cua_repl]\ncommand = "/Applications/Codex.app/cua"',
  '[memories]\nuse_memories = true\ngenerate_memories = true',
  `[permissions.openstrudel.filesystem]\n":minimal" = "read"\n${JSON.stringify(workspace)} = "write"\n${JSON.stringify(memories)} = "read"\n${JSON.stringify(helpers)} = "read"`,
  '[permissions.openstrudel.network]\nenabled = false',
  '[permissions.other.filesystem]\n":minimal" = "read"',
 ].join("\n")+"\n");
 let thread=0;
 wire.request.mockImplementation(async(method:string,params:any)=>{
  if(method==="thread/start")return {thread:{id:"thread-"+(++thread)}};
  if(method==="turn/start"){queueMicrotask(()=>wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}}));return {turn:{id:"turn"}};}
  if(method==="configRequirements/read")return {requirements:null};
  if(method==="model/list")return {data:[]};
  throw new Error(method);
 });
 const engine=new CodexEngineAdapter({codexHome:home,telegramServers:{wai:{url:"https://work.example/api/mcp/company/"}}});
 (engine as any).extensionManager={updating:false,pluginServers:()=>({"p@openstrudel-local":["s"]})};
 const actor={userId:"77",chatId:"-100",messageId:"-100:1"};
 try{
  await engine.run("Guest",{access:false,employees:[],telegramActor:actor,groupContext:true});
  const guest=wire.request.mock.calls.find(([method])=>method==="thread/start")![1].config;
  expect(guest).toMatchObject({"features.apps":false,"features.multi_agent":false,"memories.use_memories":false,
   "mcp_servers.company.enabled":false,"mcp_servers.notion.enabled":false,"mcp_servers.cua_repl.enabled":false,"plugins.p@openstrudel-local.mcp_servers.s.enabled":false});
  expect(guest.permissions).toEqual({openstrudel:{filesystem:{":minimal":"read",[workspace]:"write",[memories]:"none",[helpers]:"read"},network:{enabled:false}},other:{filesystem:{":minimal":"read"}}});
  expect(Object.keys(guest).some(key=>key.startsWith("permissions."))).toBe(false);
  // The service that checks the sender itself stays, with the verified sender.
  expect(guest["mcp_servers.wai"]).toMatchObject({enabled:true,http_headers:{"x-hermes-user-id":"77","x-hermes-chat-id":"-100"}});
  expect(guest["mcp_servers.wai.enabled"]).toBeUndefined();
  await engine.run("Listed",{access:true,telegramActor:actor,groupContext:true});
  const listed=wire.request.mock.calls.filter(([method])=>method==="thread/start")[1]![1].config;
  expect(Object.keys(listed).filter(key=>/\.enabled$|use_memories|multi_agent/.test(key))).toEqual([]);
  expect(listed["mcp_servers.openstrudel_runtime"].enabled).toBe(false);
  expect(listed["features.apps"]).toBe(true);
  expect(listed.permissions.openstrudel.filesystem).toMatchObject({[memories]:"read"});
  expect(listed.permissions.openstrudel.network.enabled).toBe(false);
  expect(listed.permissions.other).toEqual({filesystem:{":minimal":"read"}});
  expect(Object.keys(listed).some(key=>key.startsWith("permissions."))).toBe(false);
 }finally{engine.close();rmSync(home,{recursive:true,force:true});}
});

it("adds owner sources as read-only and removes them on resume without changing the base permission profiles",async()=>{
 const home=mkdtempSync(join(tmpdir(),"codex-sources-")),workspace=join(home,"workspace"),source=join(home,"knowledge");
 const permissions={openstrudel:{filesystem:{":minimal":"read",[workspace]:"write"},network:{enabled:false},description:"Audience"},other:{filesystem:{":minimal":"read"},network:{enabled:true}}};
 const base=structuredClone(permissions);
 wire.request.mockImplementation(async(method:string,params:any)=>{
  if(method==="thread/start"||method==="thread/resume")return {thread:{id:"source-thread"}};
  if(method==="thread/unsubscribe")return {};
  if(method==="turn/start"){queueMicrotask(()=>wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}}));return {turn:{id:"turn"}};}
  if(method==="configRequirements/read")return {requirements:null};
  if(method==="model/list")return {data:[]};
  throw Error(method);
 });
 const engine=new CodexEngineAdapter({codexHome:home,workingDirectory:workspace,config:{default_permissions:"openstrudel",permissions}});
 try{
  const first=await engine.run("Read source",{byOwner:true,readPaths:[source,workspace]});
  const start=wire.request.mock.calls.find(([method])=>method==="thread/start")![1];
  expect(start.config.permissions).toEqual({...base,openstrudel:{...base.openstrudel,filesystem:{...base.openstrudel.filesystem,[source]:"read"}}});
  expect(Object.keys(start.config).some(key=>key.startsWith("permissions."))).toBe(false);
  await engine.run("Source revoked",{threadId:first.threadId,byOwner:true});
  const resumed=wire.request.mock.calls.find(([method])=>method==="thread/resume")![1];
  expect(resumed.threadId).toBe(first.threadId);
  expect(resumed.config.permissions).toEqual(base);
  expect(Object.keys(resumed.config).some(key=>key.startsWith("permissions."))).toBe(false);
  expect(permissions).toEqual(base);
  expect(wire.request.mock.calls.filter(([method])=>method==="thread/start")).toHaveLength(1);
  expect(wire.request.mock.calls.some(([method])=>method==="thread/inject_items")).toBe(false);
 }finally{engine.close();rmSync(home,{recursive:true,force:true});}
});

it.each([{byOwner:false},{byOwner:true,groupContext:true},{byOwner:true,groupChat:true},{byOwner:true,scheduled:true},
 {privateSourceAccess:true},{privateSourceAccess:true,scheduled:true,groupContext:true},{privateSourceAccess:true,scheduled:true,groupChat:true}])("does not add owner source paths outside an authorized private turn: %j",async options=>{
 const home=mkdtempSync(join(tmpdir(),"codex-source-audience-")),workspace=join(home,"workspace"),source=join(home,"knowledge");
 const permissions={openstrudel:{filesystem:{":minimal":"read",[workspace]:"write"},network:{enabled:false}}};
 wire.request.mockImplementation(async(method:string,params:any)=>{
  if(method==="thread/start")return {thread:{id:"audience-thread"}};
  if(method==="turn/start"){queueMicrotask(()=>wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}}));return {turn:{id:"turn"}};}
  if(method==="configRequirements/read")return {requirements:null};
  if(method==="model/list")return {data:[]};
  throw Error(method);
 });
 const engine=new CodexEngineAdapter({codexHome:home,workingDirectory:workspace,config:{default_permissions:"openstrudel",permissions}});
 try{
  await engine.run("Read source",{...options,readPaths:[source]});
  expect(wire.request.mock.calls.find(([method])=>method==="thread/start")![1].config.permissions).toEqual(permissions);
 }finally{engine.close();rmSync(home,{recursive:true,force:true});}
});

it("switches native model and speed on the same thread and explicitly clears Fast",async()=>{
  wire.request.mockImplementation(async(method:string,params:any)=>{
    if(method==="configRequirements/read")return {requirements:null};
    if(method==="model/list")return {data:[{model:"m",serviceTiers:[{id:"priority",name:"Fast"}]}]};
    if(method==="thread/start")return {thread:{id:"model-thread"}};
    if(method==="turn/start") { queueMicrotask(()=>wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}})); return {turn:{id:"turn"}}; }
    throw new Error(method);
  });
  const engine=new CodexEngineAdapter();
  try{
    const first=await engine.run("First",{model:"m",serviceTier:"priority"});
    await engine.run("Second",{threadId:first.threadId,model:"m",serviceTier:"default"});
    expect(wire.request.mock.calls.filter(([m])=>m==="thread/start")).toHaveLength(1);
    expect(wire.request.mock.calls.filter(([m])=>m==="turn/start").map(([,p])=>p.serviceTier)).toEqual(["priority","default"]);
    expect(wire.request.mock.calls.filter(([m])=>m==="model/list")).toHaveLength(1);
    await expect(engine.run("Bad",{model:"m",serviceTier:"ultra"})).rejects.toThrow(/скорость/);
  }finally{engine.close();}
});

it("runs a direct chat at Fast only where its model offers it and never lowers a chosen speed",async()=>{
  wire.request.mockImplementation(async(method:string,params:any)=>{
    if(method==="configRequirements/read")return {requirements:null};
    if(method==="model/list")return {data:[{model:"m",isDefault:true,serviceTiers:[{id:"priority",name:"Fast"},{id:"ultra",name:"Ultra"}]},{model:"plain"}]};
    if(method==="thread/start")return {thread:{id:"fast-thread"}};
    if(method==="turn/start") { queueMicrotask(()=>wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}})); return {turn:{id:"turn"}}; }
    throw new Error(method);
  });
  const engine=new CodexEngineAdapter();
  try{
    for(const options of [{model:"m",serviceTier:"default",fast:true},{model:null,serviceTier:"default",fast:true},{model:"plain",serviceTier:"default",fast:true},{model:"m",serviceTier:"ultra",fast:true},{model:"m",serviceTier:"default"}])
      await engine.run("Hi",options);
    expect(wire.request.mock.calls.filter(([m])=>m==="turn/start").map(([,p])=>p.serviceTier)).toEqual(["priority","priority","default","ultra","default"]);
  }finally{engine.close();}
});

it("starts an ephemeral turn on its own unsaved thread, records no identity for it, and releases it after the turn",async()=>{
  let threads=0;
  wire.request.mockImplementation(async (method: string, params: any) => {
    if (method === "thread/start") return {thread:{id:`thread-${++threads}`}};
    if (method === "thread/unsubscribe") return {};
    if (method === "turn/start") { queueMicrotask(() => wire.notify?.({method:"turn/completed",params:{threadId:params.threadId,turn:{status:"completed"}}})); return {turn:{id:"turn"}}; }
    if (method === "configRequirements/read") return {requirements:null};
    if (method === "model/list") return {data:[]};
    throw new Error(method);
  });
  const home=mkdtempSync(join(tmpdir(),"codex-ephemeral-"));
  const engine=new CodexEngineAdapter({codexHome:home});
  const calls=(name:string)=>wire.request.mock.calls.filter(([method])=>method===name).map(([,params])=>params);
  const identities=()=>{try{return JSON.parse(readFileSync(join(home,"openstrudel-identities.json"),"utf8"));}catch{return {};}};
  try {
    const event=await engine.run("Process this changed conversation",{profile:"SOUL",ephemeral:true});
    expect(calls("thread/start")[0]).toMatchObject({ephemeral:true});
    expect(calls("thread/unsubscribe")).toEqual([{threadId:event.threadId}]);
    expect(identities()[event.threadId]).toBeUndefined();
    // The owner's own turn is stored, and its identity remembered, as before.
    const owner=await engine.run("Привет",{profile:"SOUL"});
    expect(calls("thread/start")[1]?.ephemeral).toBeUndefined();
    expect(calls("thread/unsubscribe")).toHaveLength(1);
    expect(identities()[owner.threadId]).toBeTruthy();
  } finally { engine.close(); rmSync(home,{recursive:true,force:true}); }
});

it("folds default_tools_approval_mode into telegram MCP server tables without emitting a competing dotted override", async () => {
  wire.request.mockImplementation(async (method: string, params: any) => {
    if (method === "thread/start" || method === "thread/resume") return { thread: { id: "finance-thread" } };
    if (method === "thread/unsubscribe") return {};
    if (method === "turn/start") {
      queueMicrotask(() => wire.notify?.({ method: "turn/completed", params: { threadId: params.threadId, turn: { status: "completed" } } }));
      return { turn: { id: "turn" } };
    }
    if (method === "configRequirements/read") return { requirements: null };
    if (method === "model/list") return { data: [] };
    throw new Error(method);
  });
  const engine = new CodexEngineAdapter({
    telegramServers: { company: { url: "https://example.test/mcp", http_headers: { Authorization: "Bearer fixture" }, approvedTools: ["company_finance_expense_create"], allowedSenders: ["42"] } },
  });
  try {
    await engine.run("Card click", {
      approvalMode: "approve_all", groupContext: true, access: true,
      telegramActor: { userId: "42", chatId: "-1004365994576", messageId: "-1004365994576:card:f4a659848aea5b54" },
    });
    const started = wire.request.mock.calls.find(([m]) => m === "thread/start")![1].config;
    expect(started["mcp_servers.company"]).toMatchObject({
      enabled: true,
      enabled_tools: ["company_finance_expense_create"],
      default_tools_approval_mode: "approve",
    });
    expect(started["mcp_servers.company.default_tools_approval_mode"]).toBeUndefined();

    await engine.run("Ask mode", {
      threadId: "finance-thread", approvalMode: "ask", groupContext: true, access: true,
      telegramActor: { userId: "42", chatId: "-1004365994576", messageId: "-1004365994576:191" },
    });
    const resumed = wire.request.mock.calls.find(([m]) => m === "thread/resume")![1].config;
    expect(resumed["mcp_servers.company"]).toMatchObject({
      enabled: true,
      default_tools_approval_mode: "prompt",
    });
    expect(resumed["mcp_servers.company.default_tools_approval_mode"]).toBeUndefined();
  } finally { engine.close(); }
});

it("removes draft writes for an automated turn and restores them in the same interactive chat", async () => {
  wire.request.mockImplementation(async (method:string, params:any) => {
    if (method === "thread/start" || method === "thread/resume") return {thread:{id:"draft-turn"}};
    if (method === "thread/unsubscribe" || method === "thread/inject_items") return {};
    if (method === "turn/start") {
      queueMicrotask(() => wire.notify?.({method:"turn/completed", params:{threadId:params.threadId, turn:{status:"completed"}}}));
      return {turn:{id:"turn"}};
    }
    if (method === "configRequirements/read") return {requirements:null};
    if (method === "model/list") return {data:[]};
    throw new Error(method);
  });
  const gmail="connector_2128aebfecb84f64a069897515042a44";
  const engine=new CodexEngineAdapter({config:{apps:{[gmail]:{enabled:true}},mcp_servers:{"wai-telegram":{url:"https://example.org",disabled_tools:["send_message"]}}}});
  try {
    const {threadId}=await engine.run("interactive");
    await engine.run("morning", {threadId,scheduled:true,disableReplyDrafts:true});
    await engine.run("interactive", {threadId});
    const configs=wire.request.mock.calls.filter(([m])=>m==="thread/start"||m==="thread/resume").map(([,p])=>p.config);
    expect(configs).toHaveLength(3);
    for (const name of ["create_draft","update_draft"])
      expect(configs.map(c=>c["apps."+gmail+".tools."+name+".enabled"])).toEqual([undefined,false,undefined]);
    expect(configs[1]["mcp_servers.wai-telegram.disabled_tools"]).toEqual(["send_message","save_draft","save_file_draft","clear_draft"]);
    expect(configs[2]["mcp_servers.wai-telegram.disabled_tools"]).toBeUndefined();
    expect(configs[2].mcp_servers["wai-telegram"].disabled_tools).toEqual(["send_message"]);
  } finally { engine.close(); }
});
