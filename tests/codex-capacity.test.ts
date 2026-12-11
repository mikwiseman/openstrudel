import { afterEach, beforeEach, expect, it, vi } from "vitest";
const wire = vi.hoisted(() => ({ request: vi.fn(), notify: undefined as undefined | ((message: any) => void) }));
vi.mock("../src/rpc.js", () => ({ CodexRpc: class {
  closed = false;
  exited = Promise.resolve();
  constructor(_home: unknown, notify: (message: any) => void) { wire.notify = notify; }
  initialize = async () => undefined;
  request = wire.request;
  close() { this.closed = true; }
} }));
import { CodexEngineAdapter } from "../src/codex.js";
import { ModelCapacityError } from "../src/account-errors.js";

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); });
afterEach(() => { wire.request.mockReset(); vi.useRealTimers(); });

function serve() {
  let turns = 0;
  wire.request.mockImplementation(async (method: string, params: any) => {
    if (method === "configRequirements/read") return { requirements: null };
    if (method === "model/list") return { data: [
      { model: "gpt-6.2-astra", displayName: "GPT-6.2-Astra", isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: "high" }] },
      { model: "gpt-6.2-sol", displayName: "GPT-6.2-Sol", isDefault: false, supportedReasoningEfforts: [{ reasoningEffort: "high" }] },
    ] };
    if (method === "thread/start" || method === "thread/resume") return { thread: { id: params.threadId ?? "t-1" } };
    if (method === "turn/interrupt" || method === "thread/unsubscribe") return {};
    if (method === "turn/start") {
      const id = "turn-" + ++turns;
      queueMicrotask(() => wire.notify?.({ method: "turn/started", params: { threadId: params.threadId, turn: { id } } }));
      return { turn: { id } };
    }
    throw new Error(method);
  });
}

it("interrupts a stalled capacity retry before answering when failFastOnCapacity is set", async () => {
  serve();
  const engine = new CodexEngineAdapter({});
  const events: string[] = [];
  const run = engine.run("150 000 офис", { model: "gpt-6.2-astra", serviceTier: "default", failFastOnCapacity: true, onEvent: e => events.push(e.type) });
  await vi.advanceTimersByTimeAsync(0);
  wire.notify?.({
    method: "error",
    params: {
      threadId: "t-1",
      turnId: "turn-1",
      willRetry: true,
      error: { message: "Reconnecting... 1/5", additionalDetails: "Selected model is at capacity. Please try a different model.", codexErrorInfo: "serverOverloaded" },
    },
  });
  expect(events).toContain("model.capacity");
  expect(wire.request).toHaveBeenCalledWith("turn/interrupt", { threadId: "t-1", turnId: "turn-1" }, 5_000);
  wire.notify?.({ method: "turn/completed", params: { threadId: "t-1", turn: { id: "turn-1", status: "interrupted" } } });
  await expect(run).rejects.toBeInstanceOf(ModelCapacityError);
});

it("falls back to a 5s timer if turn/completed never arrives after capacity interrupt", async () => {
  serve();
  const engine = new CodexEngineAdapter({});
  const run = engine.run("ping", { model: "gpt-6.2-astra", serviceTier: "default", failFastOnCapacity: true });
  await vi.advanceTimersByTimeAsync(0);
  wire.notify?.({
    method: "error",
    params: { threadId: "t-1", turnId: "turn-1", willRetry: true, error: { message: "Selected model is at capacity. Please try a different model.", codexErrorInfo: null, additionalDetails: null } },
  });
  const rejection = expect(run).rejects.toBeInstanceOf(ModelCapacityError);
  await vi.advanceTimersByTimeAsync(5_000);
  await rejection;
});

it("never interrupts a turn that already started work on a mid-turn capacity retry", async () => {
  serve();
  const engine = new CodexEngineAdapter({});
  const events: string[] = [];
  const run = engine.run("10 000 зп", { model: "gpt-6.2-astra", serviceTier: "default", failFastOnCapacity: true, onEvent: e => events.push(e.type) });
  await vi.advanceTimersByTimeAsync(0);
  wire.notify?.({ method: "item/started", params: { threadId: "t-1", item: { type: "mcpToolCall", server: "company", tool: "company_finance_expense_create" } } });
  wire.notify?.({
    method: "error",
    params: { threadId: "t-1", turnId: "turn-1", willRetry: true, error: { message: "Reconnecting... 1/5", additionalDetails: "Selected model is at capacity. Please try a different model.", codexErrorInfo: "serverOverloaded" } },
  });
  expect(events).toContain("model.capacity");
  expect(wire.request).not.toHaveBeenCalledWith("turn/interrupt", expect.anything(), expect.anything());
  wire.notify?.({ method: "item/completed", params: { threadId: "t-1", item: { type: "agentMessage", text: "Записал." } } });
  wire.notify?.({ method: "turn/completed", params: { threadId: "t-1", turn: { id: "turn-1", status: "completed" } } });
  await expect(run).resolves.toMatchObject({ response: "Записал." });
});

it("does not interrupt when failFastOnCapacity is false, and wraps failed capacity turns as ModelCapacityError", async () => {
  serve();
  const engine = new CodexEngineAdapter({});
  const run = engine.run("hi", { model: "gpt-6.2-astra", serviceTier: "default", failFastOnCapacity: false });
  await vi.advanceTimersByTimeAsync(0);
  wire.notify?.({
    method: "error",
    params: { threadId: "t-1", turnId: "turn-1", willRetry: true, error: { message: "Selected model is at capacity. Please try a different model.", codexErrorInfo: "serverOverloaded", additionalDetails: null } },
  });
  expect(wire.request).not.toHaveBeenCalledWith("turn/interrupt", expect.anything(), expect.anything());
  wire.notify?.({
    method: "turn/completed",
    params: { threadId: "t-1", turn: { id: "turn-1", status: "failed", error: { message: "Selected model is at capacity. Please try a different model.", codexErrorInfo: "serverOverloaded", additionalDetails: null } } },
  });
  await expect(run).rejects.toBeInstanceOf(ModelCapacityError);
});

it("detects Codex silent retry 1/5 (moderationMetadata + tokenUsage with zero items) and fails fast after 5s", async () => {
  serve();
  const engine = new CodexEngineAdapter({});
  const events: string[] = [];
  const run = engine.run("Дома в Израиле", { model: "gpt-6.2-sol", serviceTier: "default", failFastOnCapacity: true, onEvent: e => events.push(e.type) });
  await vi.advanceTimersByTimeAsync(0);
  wire.notify?.({ method: "item/started", params: { threadId: "t-1", turnId: "turn-1", item: { type: "userMessage" } } });
  wire.notify?.({ method: "item/completed", params: { threadId: "t-1", turnId: "turn-1", item: { type: "userMessage" } } });
  wire.notify?.({ method: "turn/moderationMetadata", params: { threadId: "t-1", turnId: "turn-1", metadata: {} } });
  const usage = { totalTokens: 1000, inputTokens: 1000, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 };
  wire.notify?.({ method: "thread/tokenUsage/updated", params: { threadId: "t-1", turnId: "turn-1", tokenUsage: { total: usage, last: usage, modelContextWindow: 258400 } } });
  await vi.advanceTimersByTimeAsync(4_999);
  expect(wire.request).not.toHaveBeenCalledWith("turn/interrupt", expect.anything(), expect.anything());
  await vi.advanceTimersByTimeAsync(1);
  expect(events).toContain("model.capacity");
  expect(wire.request).toHaveBeenCalledWith("turn/interrupt", { threadId: "t-1", turnId: "turn-1" }, 5_000);
  wire.notify?.({ method: "turn/completed", params: { threadId: "t-1", turn: { id: "turn-1", status: "interrupted" } } });
  await expect(run).rejects.toBeInstanceOf(ModelCapacityError);
});

it("does not trigger silent retry detection when a normal item starts before tokenUsage", async () => {
  serve();
  const engine = new CodexEngineAdapter({});
  const run = engine.run("ping", { model: "gpt-6.2-sol", serviceTier: "default", failFastOnCapacity: true });
  await vi.advanceTimersByTimeAsync(0);
  wire.notify?.({ method: "turn/moderationMetadata", params: { threadId: "t-1", turnId: "turn-1", metadata: {} } });
  wire.notify?.({ method: "item/started", params: { threadId: "t-1", turnId: "turn-1", item: { type: "reasoning" } } });
  const usage = { totalTokens: 1000, inputTokens: 900, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 100, reasoningOutputTokens: 100 };
  wire.notify?.({ method: "thread/tokenUsage/updated", params: { threadId: "t-1", turnId: "turn-1", tokenUsage: { total: usage, last: usage, modelContextWindow: 258400 } } });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(wire.request).not.toHaveBeenCalledWith("turn/interrupt", expect.anything(), expect.anything());
  wire.notify?.({ method: "item/completed", params: { threadId: "t-1", item: { type: "agentMessage", text: "OK" } } });
  wire.notify?.({ method: "turn/completed", params: { threadId: "t-1", turn: { id: "turn-1", status: "completed" } } });
  await expect(run).resolves.toMatchObject({ response: "OK" });
});
