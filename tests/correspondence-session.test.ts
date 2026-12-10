import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { Store } from "../src/store.js";
import { MessageService } from "../src/messages.js";
import { Correspondence, configureCorrespondence, correspondenceSource } from "../src/correspondence.js";

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); vi.useRealTimers(); });

it("runs each batch in an ephemeral session without the owner's chat, keeps his thread, and gives his next turn what it showed", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-09T10:00:00Z"));
  const root = mkdtempSync(join(tmpdir(), "openstrudel-correspondence-session-"));
  const store = new Store(":memory:"), chat = store.primaryConversation();
  const calls: Array<{ input: string; options: any }> = [];
  const shown = "Подготовил вариант ответа Ире: «Да, в пятницу удобно».";
  // As an engine reports: a turn without a thread starts one; an event turn answers by its own text.
  const engine = { async run(input: string, options: any = {}) {
    calls.push({ input, options });
    const event = input.includes("Process this changed conversation"), threadId = options.threadId ?? (event ? "event-session-" + calls.length : "owner-thread");
    if (!options.threadId) options.onEvent?.({ type: "thread.started", payload: { threadId } });
    const events = calls.filter(call => call.input.includes("Process this changed conversation")).length;
    return { threadId, response: !event ? "Запомнил." : events === 1 ? shown : "NO_REPLY", events: [] };
  } };
  store.createProfile({ name: "Помощник" });
  const messages = new MessageService(store, engine, root);
  const worker = new Correspondence(store, messages);
  cleanup.push(() => rmSync(root, { recursive: true, force: true }), () => store.close(), () => messages.close(), () => worker.stop());
  await messages.handle({ channel: "api", conversationId: chat.id, text: "Запомни: синий", byOwner: true });
  const checkpoint = store.getSetting("context.checkpoint." + chat.id);
  expect(store.getConversation(chat.id)?.codexThreadId).toBe("owner-thread");
  const token = "a-private-source-token-with-32-characters";
  const input = { enabled: true, conversationId: chat.id, calendarId: "owner@example.com", defaultDurationMinutes: 60,
    sources: [{ id: "telegram", provider: "telegram", accountId: "42", space: "both", token }] };
  configureCorrespondence(store, true, input);
  worker.start();
  const deliver = async (id: string) => {
    worker.receive(correspondenceSource(store, "telegram", "Bearer " + token), { id, threadId: "123", messageId: id, type: "message.new", occurredAt: "2026-11-09T09:59:59Z" });
    await vi.advanceTimersByTimeAsync(180_000); await worker.idle();
  };
  await deliver("ira-1");
  configureCorrespondence(store, true, { ...input, model: { provider: "chatgpt", model: "gpt-6-sol" } }, [{ id: "gpt-6-sol", name: "GPT-6 Sol", description: "", isDefault: false,
    defaultReasoningEffort: "medium", reasoningEfforts: [], speeds: [{ id: "default", name: "Обычная", description: "" }], provider: "chatgpt" }]);
  await deliver("ira-2");
  expect(store.db.prepare("SELECT status, COUNT(*) AS n FROM correspondence_events GROUP BY status").all()).toEqual([{ status: "completed", n: 2 }]);
  const [first, second] = calls.slice(1);
  for (const run of [first!, second!]) {
    // A new session that saves nothing, with no chat history before the request and no helpers to hand work to.
    expect(run.options).toMatchObject({ threadId: undefined, ephemeral: true, scheduled: true, byOwner: false, employees: [] });
    expect(run.input).not.toMatch(/Recent conversation|Запомни: синий|Запомнил/);
  }
  expect(first!.options.model).not.toBe("gpt-6-sol"); expect(first!.options.reserves).toBeUndefined();
  // The owner's own choice for event runs, at that model's level and without the device's reserves.
  expect(second!.options).toMatchObject({ provider: "chatgpt", model: "gpt-6-sol", reasoningEffort: null, reserves: false });
  // The owner's thread and checkpoint are his own; the shown result stays in his chat, NO_REPLY stays hidden.
  expect(store.getConversation(chat.id)?.codexThreadId).toBe("owner-thread");
  expect(store.getSetting("context.checkpoint." + chat.id)).toBe(checkpoint);
  expect(store.listMessages(chat.id, 20).filter(m => m.direction === "outbound").map(m => m.text)).toEqual(["Запомнил.", shown]);
  // His next turn resumes his thread and hears, once, what the event run showed him.
  await messages.handle({ channel: "api", conversationId: chat.id, text: "Что с Ирой?", byOwner: true });
  const next = calls.at(-1)!;
  expect(next.options.threadId).toBe("owner-thread"); expect(next.options.employees).toHaveLength(1);
  expect(next.input).toContain(shown);
  expect(next.input).not.toMatch(/NO_REPLY|Process this changed conversation/);
  await messages.handle({ channel: "api", conversationId: chat.id, text: "Спасибо", byOwner: true });
  expect(calls.at(-1)!.input).not.toContain(shown);
});

it("triages correspondence on a lighter model first, skips Astra on NO_REPLY, escalates action, and fails open on triage errors", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
  const root = mkdtempSync(join(tmpdir(), "openstrudel-correspondence-triage-"));
  const store = new Store(":memory:"), chat = store.primaryConversation();
  const calls: Array<{ input: string; options: any }> = [];
  const engine = { async run(input: string, options: any = {}) {
    calls.push({ input, options });
    const triage = input.includes("Read-only triage");
    if (triage && input.includes('"id":"err-1"')) throw new Error("triage hiccup");
    if (triage) {
      options.onEvent?.({ type: "turn.usage", payload: { provider: "chatgpt", model: options.model, serviceTier: "default", reasoningEffort: options.reasoningEffort,
        usage: { inputTokens: 10_000, cachedReadTokens: 8_000, cacheCreationTokens: 0, outputTokens: 100, reasoningTokens: 20, costUsdTicks: 50_000_000 } } });
      return { threadId: "triage-" + calls.length, response: input.includes('"id":"quiet-1"') ? "NO_REPLY" : "ESCALATE: owner owes a reply", events: [] };
    }
    options.onEvent?.({ type: "turn.usage", payload: { provider: "chatgpt", model: options.model, serviceTier: "default", reasoningEffort: options.reasoningEffort,
      usage: { inputTokens: 50_000, cachedReadTokens: 40_000, cacheCreationTokens: 0, outputTokens: 500, reasoningTokens: 100, costUsdTicks: 1_000_000_000 } } });
    return { threadId: "astra-" + calls.length, response: "Saved a Telegram draft for Ira.", events: [] };
  } };
  const messages = new MessageService(store, engine, root);
  const worker = new Correspondence(store, messages);
  cleanup.push(() => rmSync(root, { recursive: true, force: true }), () => store.close(), () => messages.close(), () => worker.stop());
  const token = "a-private-source-token-with-32-characters";
  const effort = (id: string) => ({ id, name: id, description: "" });
  const catalog = [
    { id: "gpt-6.2-astra", name: "GPT-6.2 Astra", description: "", isDefault: false, defaultReasoningEffort: "high", reasoningEfforts: [effort("high")], speeds: [{ id: "default", name: "Обычная", description: "" }], provider: "chatgpt" },
    { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", description: "", isDefault: true, defaultReasoningEffort: "low", reasoningEfforts: [effort("low")], speeds: [{ id: "default", name: "Обычная", description: "" }], provider: "chatgpt" },
  ];
  configureCorrespondence(store, true, { enabled: true, conversationId: chat.id, calendarId: "owner@example.com", defaultDurationMinutes: 60,
    sources: [{ id: "telegram", provider: "telegram", accountId: "42", space: "both", token }],
    model: { provider: "chatgpt", model: "gpt-6.2-astra", reasoningEffort: "high" },
    triageModel: { provider: "chatgpt", model: "gpt-6.2-sol", reasoningEffort: "low" } }, catalog);
  worker.start();
  const deliver = async (id: string) => {
    worker.receive(correspondenceSource(store, "telegram", "Bearer " + token), { id, threadId: "123", messageId: id, type: "message.new", occurredAt: "2026-12-01T09:59:59Z" });
    await vi.advanceTimersByTimeAsync(180_000); await worker.idle();
  };

  // 1. Quiet batch: stops at Sol triage, never invokes Astra.
  await deliver("quiet-1");
  expect(calls).toHaveLength(1);
  expect(calls[0]!.options).toMatchObject({ model: "gpt-6.2-sol", reasoningEffort: "low", ephemeral: true, reserves: false, employees: [] });
  expect(calls[0]!.options.tools.definitions.map((t: { name: string }) => t.name)).toEqual(["correspondence_checkpoint"]);

  // 2. Actionable batch: Sol escalates to Astra; turn_usage combines both stages and keeps Astra as final model.
  await deliver("need-1");
  expect(calls).toHaveLength(3);
  expect(calls[1]!.options.model).toBe("gpt-6.2-sol");
  expect(calls[2]!.options.model).toBe("gpt-6.2-astra");
  expect(calls[2]!.input).toContain("Process this changed conversation");
  expect(store.listMessages(chat.id, 20).filter(m => m.direction === "outbound" && !m.hidden).map(m => m.text)).toEqual(["Saved a Telegram draft for Ira."]);
  const usages = store.db.prepare("SELECT model, input_tokens, output_tokens, cost_ticks FROM turn_usage ORDER BY rowid").all();
  expect(usages).toEqual([
    { model: "gpt-6.2-sol", input_tokens: 10_000, output_tokens: 100, cost_ticks: 50_000_000 },
    { model: "gpt-6.2-astra", input_tokens: 60_000, output_tokens: 600, cost_ticks: 1_050_000_000 },
  ]);

  // 3. Triage error: fails open to Astra instead of dropping the batch.
  await deliver("err-1");
  expect(calls).toHaveLength(5);
  expect(calls[3]!.options.model).toBe("gpt-6.2-sol");
  expect(calls[4]!.options.model).toBe("gpt-6.2-astra");
});

it("keeps drafting interactive across a morning job, background operations and inbox triage", async () => {
  vi.useFakeTimers();
  const root = mkdtempSync(join(tmpdir(), "openstrudel-manual-replies-"));
  const store = new Store(":memory:"), conversationId = store.primaryConversation().id;
  const calls: Array<{input: string; options: any}> = [];
  const messages = new MessageService(store, { async run(input, options) {
    calls.push({input, options});
    return { threadId: "session", response: input.includes("Read-only triage") ? "ESCALATE" : "NO_REPLY", events: [] };
  } }, root);
  const worker = new Correspondence(store, messages);
  cleanup.push(() => rmSync(root, {recursive:true, force:true}), () => store.close(), () => messages.close(), () => worker.stop());
  const token = "a-private-source-token-with-32-characters";
  const configured = configureCorrespondence(store, true, { enabled:true, conversationId, calendarId:"owner@example.com", defaultDurationMinutes:60,
    sources:[{id:"gmail",provider:"gmail",accountId:"owner",space:"both",token}], drafts:{ownerTelegram:null}, automaticDrafts: false });
  expect(configured.automaticDrafts).toBe(false);
  expect(worker.status(true).automaticDrafts).toBe(false);
  store.setSetting("correspondence.triageModel", JSON.stringify({provider:"chatgpt",model:"gpt-6.2-sol",serviceTier:"default"}));
  worker.start();
  await messages.handle({channel:"api", conversationId, scheduled:true, text:"Morning check"});
  await messages.handle({channel:"api", conversationId, byOwner:true, externalId:"operations:morning", text:"Check replies"});
  worker.receive(correspondenceSource(store,"gmail","Bearer "+token),{id:"one",threadId:"thread",type:"message.new",occurredAt:new Date().toISOString()});
  await vi.advanceTimersByTimeAsync(180_000); await worker.idle();
  await messages.handle({channel:"api", conversationId, byOwner:true, text:"Make a Gmail reply draft"});
  expect(calls.map(c => Boolean(c.options.disableReplyDrafts))).toEqual([true,true,true,true,false]);
  expect(calls[2]!.input).toContain("Read-only triage");
  expect(calls[3]!.input).toContain("Do not draft");
  expect(calls[3]!.input).toContain("Capture confirmed");
  expect(calls[3]!.input).not.toMatch(/Draft first|Save the draft|saved draft|purpose=draft/);
  expect(calls[3]!.options.tools.definitions.some((t: any) => t.name === "correspondence_question")).toBe(false);
});
