import { afterEach, describe, expect, it, vi } from "vitest";
import { Store } from "../src/store.js";
import { MessageService } from "../src/messages.js";
import { Scheduler } from "../src/scheduler.js";
import { scheduleTiming } from "../src/schedule-timing.js";
import { saveTelegramAuthorization } from "../src/authorization.js";
import { HomeError } from "../src/home.js";

const stores: Store[] = [];
afterEach(() => { for (const store of stores.splice(0)) store.close(); });
function setup() {
  const store = new Store(":memory:"); stores.push(store);
  let calls = 0;
  const messages = new MessageService(store, { async run() { calls++; return { threadId: "scheduled", response: "Digest", events: [] }; } });
  const scheduler = new Scheduler(store, messages);
  return { store, messages, scheduler, calls: () => calls };
}
describe("restricted audience recovery", () => {
  it.each([
    ["-100", "ready", true],
    ["-100", "running", false],
    ["123", "ready", true],
    ["123", "running", false],
  ] as const)("does not deliver legacy %s / %s output after restrictions are enabled or revoked", async (chatId, status, enabled) => {
    const { store, scheduler, calls } = setup(), conversation = store.primaryConversation();
    store.linkTelegramChat({ chatId, title: "Synthetic destination", allowedSenders: ["123"] });
    const saved = scheduler.save({ conversationId: conversation.id, name: "Legacy digest", prompt: "Read legacy private data",
      cron: "0 9 * * *", timezone: "UTC", telegramChatId: chatId, delivery: "telegram", enabled: false }, new Date("2030-01-01T00:00:00Z"));
    const inbound = store.addMessage({ conversationId: conversation.id, channel: "api", direction: "inbound", externalId: "schedule:legacy-run", text: "Legacy request" });
    const outbound = store.addMessage({ conversationId: conversation.id, channel: "api", direction: "outbound", replyToId: inbound.id, text: "SYNTHETIC PRIVATE DRAFT" });
    store.db.prepare("INSERT INTO schedule_runs(id,schedule_id,conversation_id,scheduled_for,status,created_at,message_id) VALUES(?,?,?,?,?,?,?)")
      .run("legacy-run", saved.id, conversation.id, saved.nextRunAt, status, saved.nextRunAt, status === "ready" ? outbound.id : null);
    saveTelegramAuthorization(store, { version: 1, revision: 0,
      connectors: { school: { url: "https://school.invalid/api/mcp/company", headers: {} } },
      policies: { school: { connectorId: "school", tools: [] } },
      subjects: chatId === "123" ? { "123": { enabled, capabilities: [], privatePolicyId: "school" } } : {},
      chats: chatId === "-100" ? { "-100": { enabled, policyId: "school", defaultCapabilities: [], members: {} } } : {} });
    const deliver = vi.fn(async () => {}); scheduler.deliver = deliver;
    scheduler.recover();
    expect(scheduler.runs(conversation.id)[0]?.status).toBe("ready");
    await scheduler.tick(new Date("2030-01-02T00:00:00Z")); await scheduler.idle();
    expect(deliver).not.toHaveBeenCalled(); expect(calls()).toBe(0);
    expect(scheduler.runs(conversation.id)[0]).toMatchObject({ status: "failed", error: expect.stringContaining("ограниченным доступом") });
    await scheduler.tick(new Date("2030-01-03T00:00:00Z")); await scheduler.idle();
    expect(deliver).not.toHaveBeenCalled();
  });
});
describe("durable one-time reminders", () => {
  const now = new Date("2030-01-15T06:00:00Z");
  const request = { name: "Reminder", prompt: "Send the requested reminder here", cron: "@once 2030-01-15T09:01:00+03:00", timezone: "Europe/Moscow" };

  it("wakes at a newly saved deadline without waiting for the periodic recovery check", async () => {
    vi.useFakeTimers(); vi.setSystemTime(now);
    const { store, scheduler, calls } = setup(), c = store.primaryConversation();
    try {
      scheduler.start();
      await vi.advanceTimersByTimeAsync(0);
      scheduler.save({...request,conversationId:c.id,cron:"@once 2030-01-15T06:00:03Z"});
      await vi.advanceTimersByTimeAsync(2999); expect(calls()).toBe(0);
      await vi.advanceTimersByTimeAsync(1); await scheduler.idle(); expect(calls()).toBe(1);
      await vi.advanceTimersByTimeAsync(60_000); expect(calls()).toBe(1);
    } finally { scheduler.stop(); vi.useRealTimers(); }
  });

  it("keeps the exact instant, runs once after a restart and never repeats next year", async () => {
    const { store, messages, scheduler, calls } = setup(), c = store.primaryConversation();
    const saved = scheduler.save({ ...request, conversationId: c.id }, now);
    expect(saved.nextRunAt).toBe("2030-01-15T06:01:00.000Z");
    await scheduler.tick(new Date("2030-01-15T06:00:59Z")); await scheduler.idle();
    expect(calls()).toBe(0);
    const reopened = new Scheduler(store, messages); reopened.recover();
    await reopened.tick(new Date("2030-01-15T06:01:04Z")); await reopened.idle();
    expect(calls()).toBe(1);
    expect(reopened.list(c.id)[0]).toMatchObject({ enabled: false, lastRunStatus: "completed" });
    expect(reopened.runs(c.id)[0]).toMatchObject({ status: "completed", scheduledFor: saved.nextRunAt });
    await reopened.tick(new Date("2031-01-15T06:01:04Z")); await reopened.idle();
    expect(calls()).toBe(1);
  });

  it("catches up a missed one-time request without changing its original timestamp", async () => {
    const { store, scheduler, calls } = setup(), c = store.primaryConversation();
    scheduler.save({ ...request, conversationId: c.id }, now);
    await scheduler.tick(new Date("2030-01-16T08:00:00Z")); await scheduler.idle();
    await scheduler.tick(new Date("2030-01-16T08:00:15Z")); await scheduler.idle();
    expect(calls()).toBe(1);
    expect(scheduler.runs(c.id)[0]?.scheduledFor).toBe("2030-01-15T06:01:00.000Z");
  });

  it("does not retry an uncertain one-time delivery after recovery", async () => {
    const { store, scheduler, calls } = setup(), c = store.primaryConversation();
    store.linkTelegramChat({chatId:"123",title:"Test",allowedSenders:["123"]});
    let sends = 0;
    scheduler.deliver = async () => { sends++; throw new Error("Reply lost after send"); };
    scheduler.save({ ...request, conversationId: c.id, delivery: "telegram", telegramChatId: "123" }, now);
    await scheduler.tick(new Date("2030-01-15T06:01:04Z")); await scheduler.idle();
    scheduler.recover();
    await scheduler.tick(new Date("2030-01-15T06:02:00Z")); await scheduler.idle();
    expect(calls()).toBe(1); expect(sends).toBe(1);
    expect(scheduler.list(c.id)[0]).toMatchObject({enabled:false,lastRunStatus:"uncertain"});
  });

  it("delivers an employee's report to a group that belongs to someone else", async () => {
    const { store, scheduler, calls } = setup(), writer = store.createProfile({ name: "Writer" }), own = store.profileConversation(writer.id);
    store.linkTelegramChat({ chatId: "-300", title: "Team", allowedSenders: ["123"] });
    store.bindTelegramChat("-300", store.createProfile({ name: "Host" }).id);
    const deliver = vi.fn(async (..._delivery: unknown[]) => {}); scheduler.deliver = deliver;
    scheduler.save({ ...request, conversationId: own.id, delivery: "telegram", telegramChatId: "-300" }, now);
    await scheduler.tick(new Date("2030-01-15T06:01:04Z")); await scheduler.idle();
    expect(calls()).toBe(1);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0]![0]).toBe("-300");
    expect(scheduler.runs(own.id)[0]?.status).toBe("completed");
  });

  it("lets the group that received another employee's report answer a plain message about it", async () => {
    const store = new Store(":memory:"); stores.push(store);
    const inputs: string[] = [];
    const messages = new MessageService(store, { async run(input) {
      inputs.push(input);
      return { threadId: "t", response: /Scheduled request/.test(input) ? "Три конференции на неделе. Решите про вторую: да или нет?" : "Да, про вторую.", events: [] };
    } });
    const scheduler = new Scheduler(store, messages);
    const writer = store.createProfile({ name: "Writer" }), own = store.profileConversation(writer.id);
    store.linkTelegramChat({ chatId: "-300", title: "Team", allowedSenders: ["7"] });
    const team = store.getConversation(store.bindTelegramChat("-300", store.createProfile({ name: "Host" }).id).conversationId!)!;
    store.addMessage({ conversationId: team.id, channel: "telegram", direction: "inbound", author: "Boris", text: "TEAM_ONLY_TALK" });
    const delivered: string[] = []; scheduler.deliver = async (_chat, text) => { delivered.push(text); };
    scheduler.save({ ...request, conversationId: own.id, delivery: "telegram", telegramChatId: "-300" }, now);
    await scheduler.tick(new Date("2030-01-15T06:01:04Z")); await scheduler.idle();
    expect(delivered).toEqual(["**Writer**\n\nТри конференции на неделе. Решите про вторую: да или нет?"]);
    // The group's own conversation now holds the post as it appeared there, from its author.
    expect(store.listMessages(team.id).map(m => [m.direction, m.author, m.text])).toEqual([
      ["inbound", "Boris", "TEAM_ONLY_TALK"], ["outbound", "Writer", delivered[0]]]);
    // A plain message in the group, not a reply, reaches the group's assistant with the post in view.
    await messages.handle({ channel: "telegram", externalChatId: "-300", telegramSenderId: "7", title: "Team", text: "А что со второй?" });
    expect(inputs.at(-1)).toContain("Три конференции на неделе");
    // The reporter still never read the group's talk.
    expect(inputs[0]).not.toContain("TEAM_ONLY_TALK");
  });

  it("disarms a claimed reminder on crash recovery without executing it again", async () => {
    const { store, scheduler, calls } = setup(), c = store.primaryConversation();
    const saved = scheduler.save({ ...request, conversationId: c.id }, now);
    store.db.prepare("INSERT INTO schedule_runs(id,schedule_id,conversation_id,scheduled_for,status,created_at) VALUES(?,?,?,?,?,?)")
      .run("interrupted-once", saved.id, c.id, saved.nextRunAt, "running", saved.nextRunAt);
    scheduler.recover();
    await scheduler.tick(new Date("2030-01-15T06:02:00Z")); await scheduler.idle();
    expect(calls()).toBe(0);
    expect(scheduler.list(c.id)[0]).toMatchObject({enabled:false,lastRunStatus:"uncertain"});
  });

  it("allows pause before delivery and rejects re-enabling an elapsed reminder", async () => {
    const { store, scheduler, calls } = setup(), c = store.primaryConversation();
    const saved = scheduler.save({ ...request, conversationId: c.id }, now);
    scheduler.remove(saved.id, c.id);
    const later = new Date("2030-01-15T06:02:00Z");
    await scheduler.tick(later); await scheduler.idle();
    expect(calls()).toBe(0);
    expect(() => scheduler.save({...saved, enabled:true}, later)).toThrow("Время напоминания уже прошло");
    expect(() => scheduler.save({...saved, enabled:false}, later)).not.toThrow();
    expect(() => scheduler.save({...saved, enabled:true, cron:"@once 2030-01-15T09:03:00+03:00"}, later)).not.toThrow();
  });

  it.each([
    "@once 2030-01-15T09:00:00", "@once 2030-02-30T09:00:00Z",
    "@once 2030-13-01T09:00:00Z", "@once 2030-01-15T25:00:00Z", "@once tomorrow",
  ])("rejects an ambiguous or invalid date: %s", cron => {
    expect(() => scheduleTiming(cron, "Europe/Moscow", now)).toThrow();
  });

  it("preserves explicit DST offsets rather than inferring server local time", () => {
    expect(scheduleTiming("@once 2030-11-03T01:30:00-04:00", "America/New_York", now).nextRunAt).toBe("2030-11-03T05:30:00.000Z");
    expect(scheduleTiming("@once 2030-11-03T01:30:00-05:00", "America/New_York", now).nextRunAt).toBe("2030-11-03T06:30:00.000Z");
  });
});
describe("durable cron", () => {
  it("keeps the failed receipt after lost authorization and uses recovery only for later runs", async () => {
    const store = new Store(":memory:"); stores.push(store);
    let authorized = false, calls = 0;
    const messages = new MessageService(store, { async run() {
      calls++;
      if (!authorized) throw new Error("refresh_token_expired");
      return { threadId: "restored", response: "Digest", events: [] };
    } });
    const scheduler = new Scheduler(store, messages), c = store.primaryConversation();
    scheduler.save({ conversationId: c.id, name: "Daily", prompt: "Digest", cron: "0 6 * * *", timezone: "Europe/Moscow" }, new Date("2026-09-26T10:00:00Z"));
    await scheduler.tick(new Date("2026-09-27T03:00:01Z")); await scheduler.idle();
    expect(scheduler.runs(c.id)[0]).toMatchObject({ status: "failed", error: expect.stringContaining("Войдите в OpenAI на устройстве сотрудника") });
    authorized = true;
    scheduler.recover();
    await scheduler.tick(new Date("2026-09-27T04:00:01Z")); await scheduler.idle();
    expect(calls).toBe(1);
    await scheduler.tick(new Date("2026-09-28T03:00:01Z")); await scheduler.idle();
    expect(calls).toBe(2);
    expect(scheduler.runs(c.id).map(r => r.status)).toEqual(["completed", "failed"]);
    expect(scheduler.list(c.id)).toHaveLength(1);
  });

  it("does not publish a second edition when Telegram delivery is ambiguous", async () => {
    const { store, scheduler, calls } = setup();
    const c = store.primaryConversation();
    store.linkTelegramChat({chatId:"123",title:"Test",allowedSenders:["123"]});
    scheduler.deliver = async () => { throw new Error("Connection lost after sending"); };
    const before = new Date("2026-09-26T10:00:00Z");
    const primary = scheduler.save({conversationId:c.id,name:"Morning",prompt:"Digest",cron:"0 6 * * *",timezone:"Europe/Moscow",delivery:"telegram",telegramChatId:"123"},before);
    scheduler.save({conversationId:c.id,name:"Backstop",prompt:"Digest",cron:"0 9 * * *",timezone:"Europe/Moscow",backupOf:primary.id},before);
    await scheduler.tick(new Date("2026-09-27T03:00:01Z")); await scheduler.idle();
    expect(scheduler.runs(c.id)[0]?.status).toBe("uncertain");
    await scheduler.tick(new Date("2026-09-27T06:00:01Z")); await scheduler.idle();
    expect(calls()).toBe(1);
    expect(scheduler.runs(c.id)[0]?.status).toBe("skipped");
  });
  it("runs a backstop only when the primary edition did not complete that day", async () => {
    const { store, scheduler, calls } = setup();
    const c = store.primaryConversation();
    const before = new Date("2026-09-26T10:00:00Z");
    const primary = scheduler.save({conversationId:c.id,name:"Morning",prompt:"Digest",cron:"0 6 * * *",timezone:"Europe/Moscow"},before);
    scheduler.save({conversationId:c.id,name:"Backstop",prompt:"Digest",cron:"0 9 * * *",timezone:"Europe/Moscow",backupOf:primary.id},before);
    await scheduler.tick(new Date("2026-09-27T03:00:01Z")); await scheduler.idle();
    await scheduler.tick(new Date("2026-09-27T06:00:01Z")); await scheduler.idle();
    expect(calls()).toBe(1);
    expect(scheduler.runs(c.id)[0]?.status).toBe("skipped");
    store.db.prepare("UPDATE schedule_runs SET status='failed' WHERE schedule_id=?").run(primary.id);
    store.db.prepare("UPDATE schedules SET enabled=0 WHERE id=?").run(primary.id);
    await scheduler.tick(new Date("2026-09-28T06:00:01Z")); await scheduler.idle();
    expect(calls()).toBe(2);
  });

  it("keeps an empty recurring check silent in the chat and Telegram", async () => {
    const store = new Store(":memory:"); stores.push(store);
    const messages = new MessageService(store,{async run(){return {threadId:"quiet",response:"NO_REPLY",events:[]};}});
    const scheduler = new Scheduler(store,messages);
    const c = store.primaryConversation();
    store.linkTelegramChat({chatId:"123",title:"Test",allowedSenders:["123"]});
    const sent:string[]=[]; scheduler.deliver=async(_,text)=>{sent.push(text);};
    scheduler.save({conversationId:c.id,name:"Dates",prompt:"Only today",cron:"0 9 * * *",timezone:"Europe/Moscow",delivery:"telegram",telegramChatId:"123"},new Date("2026-09-26T10:00:00Z"));
    await scheduler.tick(new Date("2026-09-27T06:00:01Z")); await scheduler.idle();
    expect(sent).toEqual([]);
    expect(store.listMessages(c.id)).toEqual([]);
    expect(scheduler.runs(c.id)[0]?.status).toBe("quiet");
  });
  it("keeps a run quiet when its answer explains itself and ends with NO_REPLY", async () => {
    const store = new Store(":memory:"); stores.push(store);
    const messages = new MessageService(store,{async run(){return {threadId:"quiet",response:"I checked the latest queue — nothing worth a card tonight.\n\nNO_REPLY",events:[]};}});
    const scheduler = new Scheduler(store,messages);
    const c = store.primaryConversation();
    store.linkTelegramChat({chatId:"123",title:"Test",allowedSenders:["123"]});
    const sent:string[]=[]; scheduler.deliver=async(_,text)=>{sent.push(text);};
    scheduler.save({conversationId:c.id,name:"News",prompt:"Fresh items",cron:"0 9 * * *",timezone:"Europe/Moscow",delivery:"telegram",telegramChatId:"123"},new Date("2026-09-26T10:00:00Z"));
    await scheduler.tick(new Date("2026-09-27T06:00:01Z")); await scheduler.idle();
    expect(sent).toEqual([]);
    expect(store.listMessages(c.id)).toEqual([]);
    expect(scheduler.runs(c.id)[0]?.status).toBe("quiet");
  });
  it("tells the owner why a run could not do its work and keeps that reason out of the chat", async () => {
    const store = new Store(":memory:"); stores.push(store);
    let reason = "правила публикации не открылись";
    const messages = new MessageService(store,{async run(){return {threadId:"failed",response:`FAILED: ${reason}`,events:[]};}});
    const scheduler = new Scheduler(store,messages);
    const root = store.primaryConversation();
    const dates = store.getOrCreateConversation({channel:"telegram",externalId:"-100",title:"С днем рождения"});
    const recipes = store.getOrCreateConversation({channel:"telegram",externalId:"-200",title:"Рецепты"});
    store.linkTelegramChat({chatId:"-100",title:"С днем рождения",allowedSenders:["1"]});
    const sent:string[]=[]; scheduler.deliver=async(_,text)=>{sent.push(text);};
    scheduler.save({conversationId:dates.id,name:"Важные даты",prompt:"Поздравь",cron:"0 9 * * *",timezone:"Europe/Moscow",delivery:"telegram",telegramChatId:"-100"},new Date("2026-09-26T10:00:00Z"));
    await scheduler.tick(new Date("2026-09-27T06:00:01Z")); await scheduler.idle();
    expect(sent).toEqual(["Не получилось подготовить «Важные даты». Задача завершилась с ошибкой. Следующая попытка завтра в 09:00."]);
    expect(store.listMessages(dates.id)).toEqual([]);
    expect(scheduler.runs(dates.id)[0]).toMatchObject({status:"failed",error:reason});
    expect(store.listMessages(root.id).map(m=>m.text)).toEqual([`Требует внимания · С днем рождения\nРасписание: Важные даты\nЗадача не выполнена: ${reason}`]);
    // Another chat failing for its own reason is a different cause.
    reason = "нет инструмента для картинок";
    scheduler.save({conversationId:recipes.id,name:"Рецепт дня",prompt:"Рецепт",cron:"0 9 * * *",timezone:"Europe/Moscow"},new Date("2026-09-26T10:00:00Z"));
    await scheduler.tick(new Date("2026-09-27T06:00:02Z")); await scheduler.idle();
    expect(store.listMessages(root.id).map(m=>m.text).at(-1)).toBe(`Требует внимания · Рецепты\nРасписание: Рецепт дня\nЗадача не выполнена: ${reason}`);
  });
  it("reports a repeated scheduled failure once until a successful check closes it", async () => {
    const store = new Store(":memory:"); stores.push(store);
    let response = "FAILED: источник недоступен";
    const messages = new MessageService(store,{async run(){return {threadId:"repeated-failure",response,events:[]};}});
    const scheduler = new Scheduler(store,messages);
    const root = store.primaryConversation();
    const chat = store.getOrCreateConversation({channel:"telegram",externalId:"-100",title:"Проверка"});
    scheduler.save({conversationId:chat.id,name:"Проверка",prompt:"Проверь",cron:"* * * * *",timezone:"UTC"},new Date("2026-09-26T10:00:00Z"));
    for (const minute of [1,2]) {
      await scheduler.tick(new Date(`2026-09-26T10:0${minute}:01Z`)); await scheduler.idle();
    }
    expect(scheduler.runs(chat.id).map(run=>run.status)).toEqual(["failed","failed"]);
    expect(store.listMessages(root.id)).toHaveLength(1);
    response = "NO_REPLY";
    await scheduler.tick(new Date("2026-09-26T10:03:01Z")); await scheduler.idle();
    expect(store.getSetting("runtime.issue."+chat.id)).toBeNull();
    response = "FAILED: источник недоступен";
    await scheduler.tick(new Date("2026-09-26T10:04:01Z")); await scheduler.idle();
    expect(store.listMessages(root.id)).toHaveLength(2);
  });
  it("keeps an app-only edition in the app even when the chat has a Telegram binding", async () => {
    const { store, scheduler } = setup();
    const c = store.primaryConversation();
    store.linkTelegramChat({ chatId: "123", title: "Test", allowedSenders: ["456"] });
    store.db.prepare("UPDATE telegram_chats SET conversation_id=? WHERE chat_id=?").run(c.id, "123");
    const delivered: string[] = [];
    scheduler.deliver = async chatId => { delivered.push(chatId); };
    scheduler.save({ conversationId: c.id, name: "App edition", prompt: "Digest", cron: "0 6 * * *", timezone: "Europe/Moscow", delivery: "app" }, new Date("2026-09-26T10:00:00Z"));
    await scheduler.tick(new Date("2026-09-27T04:00:00Z"));
    await scheduler.idle();
    expect(delivered).toEqual([]);
    expect(scheduler.runs(c.id)[0]?.status).toBe("completed");
  });
  it("keeps an edition in the app when its Telegram chat is paused", async () => {
    const { store, scheduler } = setup();
    const c = store.primaryConversation();
    store.linkTelegramChat({ chatId: "-100", title: "Group", allowedSenders: ["456"] });
    store.db.prepare("UPDATE telegram_chats SET conversation_id=? WHERE chat_id=?").run(c.id, "-100");
    const delivered: string[] = [];
    scheduler.deliver = async chatId => { delivered.push(chatId); };
    scheduler.save({ conversationId: c.id, name: "Bound", prompt: "Digest", cron: "0 6 * * *", timezone: "Europe/Moscow", delivery: "bound" }, new Date("2026-09-26T10:00:00Z"));
    scheduler.save({ conversationId: c.id, name: "Direct", prompt: "Digest", cron: "0 6 * * *", timezone: "Europe/Moscow", delivery: "telegram", telegramChatId: "-100" }, new Date("2026-09-26T10:00:00Z"));
    store.setSetting("telegram.paused.-100", "true");
    await scheduler.tick(new Date("2026-09-27T04:00:00Z")); await scheduler.idle();
    expect(delivered).toEqual([]);
    expect(scheduler.runs(c.id).map(run => run.status)).toEqual(["completed", "completed"]);
    expect(store.listMessages(c.id).filter(m => m.direction === "outbound").map(m => m.text)).toEqual(["Digest", "Digest"]);
    store.deleteSetting("telegram.paused.-100");
    await scheduler.tick(new Date("2026-09-28T04:00:00Z")); await scheduler.idle();
    expect(delivered).toEqual(["-100", "-100"]);
  });
  it("runs an edition whose local time falls in the spring-forward hour", async () => {
    const { store, scheduler, calls } = setup();
    const c = store.primaryConversation();
    scheduler.save({ conversationId: c.id, name: "Night", prompt: "Digest", cron: "30 2 * * *", timezone: "Europe/Berlin" }, new Date("2026-03-27T12:00:00Z"));
    await scheduler.tick(new Date("2026-03-28T02:00:00Z")); await scheduler.idle();
    expect(calls()).toBe(1);
    // 29 March 2026: Berlin skips 02:00-03:00; the edition is due at 01:30 UTC.
    await scheduler.tick(new Date("2026-03-29T02:00:00Z")); await scheduler.idle();
    expect(calls()).toBe(2);
    expect(scheduler.runs(c.id).map(run => run.scheduledFor)).toContain("2026-03-29T01:30:00.000Z");
  });
  it("does not confirm a pause for a missing schedule or a different chat", () => {
    const { store, scheduler } = setup();
    const c = store.primaryConversation();
    const s = scheduler.save({ conversationId: c.id, name: "Morning", prompt: "Digest", cron: "0 6 * * *", timezone: "Europe/Moscow" });
    expect(() => scheduler.remove("missing", c.id)).toThrow("Расписание этого чата не найдено");
    expect(() => scheduler.remove(s.id, "another-chat")).toThrow("Расписание этого чата не найдено");
    expect(scheduler.list(c.id)[0]?.enabled).toBe(true);
    scheduler.remove(s.id, c.id);
    expect(scheduler.list(c.id)[0]?.enabled).toBe(false);
  });

  it("uses the requested timezone and catches up once after sleep", async () => {
    const { store, scheduler, calls } = setup();
    const c = store.primaryConversation();
    const schedule = scheduler.save({ conversationId: c.id, name: "Morning", prompt: "Digest", cron: "0 6 * * *", timezone: "Europe/Moscow" }, new Date("2026-09-26T10:00:00Z"));
    expect(schedule.nextRunAt).toBe("2026-09-27T03:00:00.000Z");
    await scheduler.tick(new Date("2026-09-29T10:00:00Z"));
    await scheduler.idle();
    await scheduler.tick(new Date("2026-09-29T10:00:05Z"));
    await scheduler.idle();
    expect(calls()).toBe(1);
    expect(scheduler.list(c.id)[0]?.nextRunAt).toBe("2026-09-30T03:00:00.000Z");
    expect(scheduler.runs(c.id)).toEqual([expect.objectContaining({ status: "completed", scheduledFor: "2026-09-29T03:00:00.000Z" })]);
  });
  it("adds a usage column to an existing run history and keeps its rows", () => {
    const store = new Store(":memory:"); stores.push(store);
    const c = store.primaryConversation();
    // The tables as a Home before this change created them, with a run on record.
    store.db.exec(`CREATE TABLE schedules (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id), name TEXT NOT NULL, prompt TEXT NOT NULL, cron TEXT NOT NULL,
      timezone TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, next_run_at TEXT NOT NULL, telegram_chat_id TEXT, delivery TEXT NOT NULL DEFAULT 'bound', backup_of TEXT REFERENCES schedules(id), poll_json TEXT);
      CREATE TABLE schedule_runs (id TEXT PRIMARY KEY, schedule_id TEXT NOT NULL REFERENCES schedules(id), conversation_id TEXT NOT NULL, scheduled_for TEXT NOT NULL, status TEXT NOT NULL,
      created_at TEXT NOT NULL, message_id TEXT, error TEXT, private_source_fingerprint TEXT, UNIQUE(schedule_id,scheduled_for));`);
    store.db.prepare("INSERT INTO schedules(id,conversation_id,name,prompt,cron,timezone,next_run_at) VALUES(?,?,?,?,?,?,?)").run("radar", c.id, "Радар", "Проверь", "5 * * * *", "UTC", "2026-11-07T08:05:00.000Z");
    store.db.prepare("INSERT INTO schedule_runs(id,schedule_id,conversation_id,scheduled_for,status,created_at,error) VALUES(?,?,?,?,?,?,?)")
      .run("old-run", "radar", c.id, "2026-11-06T08:05:00.000Z", "failed", "2026-11-06T08:05:00.000Z", "Grok не завершил ответ: Internal error");
    const scheduler = new Scheduler(store, new MessageService(store, { async run() { return { threadId: "t", response: "NO_REPLY", events: [] }; } }));
    new Scheduler(store, new MessageService(store, { async run() { return { threadId: "t", response: "NO_REPLY", events: [] }; } }));
    expect((store.db.prepare("PRAGMA table_info(schedule_runs)").all() as Array<{ name: string }>).map(column => column.name)).toContain("usage_json");
    expect(scheduler.runs(c.id)).toEqual([{ id: "old-run", scheduleId: "radar", status: "failed", scheduledFor: "2026-11-06T08:05:00.000Z", messageId: null, error: "Grok не завершил ответ: Internal error" }]);
    expect(store.db.prepare("SELECT usage_json FROM schedule_runs WHERE id='old-run'").get()).toEqual({ usage_json: null });
  });
  it("records what each run spent and the allowance after it, also when the run fails", async () => {
    const store = new Store(":memory:"); stores.push(store);
    const usage = { inputTokens: 52_000, cachedReadTokens: 41_000, outputTokens: 900, modelCalls: 3, costUsdTicks: 312_000_000 };
    const billing = { config: { creditUsagePercent: 17.5 }, subscription_tier: "Super" };
    let fail = false;
    const messages = new MessageService(store, { async run(_input, options) {
      options?.onEvent?.({ type: "turn.usage", payload: { usage, billing } });
      if (fail) throw new Error("Grok прервал ответ: не разрешено «Write /data/x»");
      return { threadId: "t", response: "NO_REPLY", events: [] };
    } });
    const scheduler = new Scheduler(store, messages); messages.scheduler = scheduler;
    const chat = store.getOrCreateConversation({ channel: "api", externalId: "news", title: "News" });
    scheduler.save({ conversationId: chat.id, name: "Радар", prompt: "Проверь", cron: "5 * * * *", timezone: "UTC" }, new Date("2026-11-07T07:00:00Z"));
    await scheduler.tick(new Date("2026-11-07T07:05:01Z")); await scheduler.idle();
    fail = true;
    await scheduler.tick(new Date("2026-11-07T08:05:01Z")); await scheduler.idle();
    const rows = store.db.prepare("SELECT status,usage_json FROM schedule_runs ORDER BY scheduled_for").all() as Array<{ status: string; usage_json: string }>;
    expect(rows.map(row => [row.status, JSON.parse(row.usage_json)])).toEqual([["quiet", { usage, billing }], ["failed", { usage, billing }]]);
  });
  it("stops a scheduled run that takes more than 30 minutes and tells the owner why", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const store = new Store(":memory:"); stores.push(store);
      const turns: string[] = [];
      // A hung turn: it ends only when it is stopped.
      const messages = new MessageService(store, { run: (_input, options) => new Promise((_, reject) => {
        turns.push("started");
        options?.signal?.addEventListener("abort", () => { turns.push("stopped"); reject(new Error("Ответ остановлен")); });
      }) });
      const scheduler = new Scheduler(store, messages), root = store.primaryConversation();
      const chat = store.getOrCreateConversation({ channel: "api", externalId: "news", title: "News" });
      scheduler.save({ conversationId: chat.id, name: "Радар", prompt: "Проверь", cron: "5 * * * *", timezone: "UTC" }, new Date("2026-11-07T07:00:00Z"));
      await scheduler.tick(new Date("2026-11-07T07:05:01Z"));
      await vi.advanceTimersByTimeAsync(30 * 60_000 - 1);
      expect(turns).toEqual(["started"]);
      expect(scheduler.runs(chat.id)[0]?.status).toBe("running");
      await vi.advanceTimersByTimeAsync(1); await scheduler.idle();
      expect(turns).toEqual(["started", "stopped"]);
      const error = "Расписание остановлено: выполнение заняло больше 30 минут.";
      expect(scheduler.runs(chat.id)[0]).toMatchObject({ status: "failed", error });
      expect(store.listMessages(root.id).map(m => m.text)).toEqual([`Требует внимания · News\nРасписание: Радар\nЗадача не выполнена: ${error}`]);
    } finally { vi.useRealTimers(); }
  });
  it("counts a run's 30 minutes from when it starts, not while it waits behind another turn of its chat", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const store = new Store(":memory:"); stores.push(store);
      const log: string[] = [];
      // The owner's task takes the minutes it names, «Кто ждёт ответа» 12, and «Мой день» hangs. A stopped turn ends at once.
      const messages = new MessageService(store, { run: (input, options) => new Promise((resolve, reject) => {
        const name = input.match(/^Scheduled request: (.+)$/m)?.[1] ?? "owner";
        const length = ({ "Кто ждёт ответа": 12 } as Record<string, number>)[name] ?? Number(input.match(/Задача на (\d+) минут/)?.[1]);
        log.push(`${name} started`);
        const timer = Number.isNaN(length) ? undefined : setTimeout(() => {
          log.push(`${name} finished`);
          resolve({ threadId: "t", response: name === "owner" ? "Готово" : "NO_REPLY", events: [] });
        }, length * 60_000);
        options?.signal?.addEventListener("abort", () => { clearTimeout(timer); log.push(`${name} stopped`); reject(new Error("Ответ остановлен")); });
      }) });
      const scheduler = new Scheduler(store, messages), root = store.primaryConversation();
      const chat = store.getOrCreateConversation({ channel: "api", externalId: "owner-chat", title: "Главный" });
      for (const [name, cron] of [["Кто ждёт ответа", "5 10 * * *"], ["Мой день", "5 11 * * *"]] as const)
        scheduler.save({ conversationId: chat.id, name, prompt: "Проверь", cron, timezone: "UTC" }, new Date("2026-11-07T09:00:00Z"));
      // At 10:00 the owner starts a 40-minute task. The 10:05 run waits 35 minutes behind it, then runs its 12.
      const first = messages.handle({ channel: "api", conversationId: chat.id, text: "Задача на 40 минут", byOwner: true });
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      await scheduler.tick(new Date("2026-11-07T10:05:01Z"));
      await vi.advanceTimersByTimeAsync(47 * 60_000);
      await first; await scheduler.idle();
      expect(log).toEqual(["owner started", "owner finished", "Кто ждёт ответа started", "Кто ждёт ответа finished"]);
      expect(scheduler.runs(chat.id)[0]).toMatchObject({ status: "quiet" });
      // At 11:00 a 20-minute task. The 11:05 run starts at 11:20 and hangs: it is stopped at 11:50, 30 minutes after it started.
      log.length = 0;
      const second = messages.handle({ channel: "api", conversationId: chat.id, text: "Задача на 20 минут", byOwner: true });
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      await scheduler.tick(new Date("2026-11-07T11:05:01Z"));
      await vi.advanceTimersByTimeAsync(45 * 60_000 - 1);
      await second;
      expect(log).toEqual(["owner started", "owner finished", "Мой день started"]);
      await vi.advanceTimersByTimeAsync(1); await scheduler.idle();
      expect(log.at(-1)).toBe("Мой день stopped");
      const error = "Расписание остановлено: выполнение заняло больше 30 минут.";
      expect(scheduler.runs(chat.id)[0]).toMatchObject({ status: "failed", error });
      expect(store.listMessages(root.id).map(m => m.text)).toEqual([`Требует внимания · Главный\nРасписание: Мой день\nЗадача не выполнена: ${error}`]);
    } finally { vi.useRealTimers(); }
  });
  it("tells each run when its chat's last successful run was due, so a failed hour is read again", async () => {
    const store = new Store(":memory:"); stores.push(store);
    const seen: Array<{ name: string; previous: string | null }> = [];
    const replies: Record<string, string | Error> = { "Утро": "NO_REPLY", "Радар": "NO_REPLY", "Стартапы": "Обзор готов" };
    const messages = new MessageService(store, { async run(input) {
      const name = input.match(/^Scheduled request: (.+)$/m)![1]!;
      seen.push({ name, previous: input.match(/^Previous successful run in this chat: (.+)$/m)?.[1] ?? null });
      const reply = replies[name]!;
      if (reply instanceof Error) throw reply;
      return { threadId: "t", response: reply, events: [] };
    } });
    const scheduler = new Scheduler(store, messages);
    const news = store.getOrCreateConversation({ channel: "api", externalId: "news", title: "News" });
    const startups = store.getOrCreateConversation({ channel: "api", externalId: "startups", title: "Startups" });
    const saved = new Date("2026-11-07T03:00:00Z");
    scheduler.save({ conversationId: news.id, name: "Утро", prompt: "Собери выпуск", cron: "45 6 * * *", timezone: "Europe/Moscow" }, saved);
    scheduler.save({ conversationId: news.id, name: "Радар", prompt: "Проверь очередь", cron: "5 8-23 * * *", timezone: "Europe/Moscow" }, saved);
    scheduler.save({ conversationId: startups.id, name: "Стартапы", prompt: "Обзор", cron: "50 * * * *", timezone: "UTC" }, saved);
    const run = async (at: string) => { await scheduler.tick(new Date(at)); await scheduler.idle(); };
    await run("2026-11-07T03:45:01Z");
    await run("2026-11-07T05:05:01Z");
    replies["Радар"] = new Error("Grok не завершил ответ: Internal error");
    await run("2026-11-07T06:05:01Z");
    replies["Радар"] = "Карточка опубликована";
    await run("2026-11-07T07:05:01Z");
    await run("2026-11-07T08:05:01Z");
    const previous = (name: string) => seen.filter(s => s.name === name).map(s => s.previous);
    // The chat's first run has no line. A quiet edition counts, a failed radar does not, and another chat never does.
    expect(previous("Утро")).toEqual([null]);
    expect(previous("Радар")).toEqual(["2026-11-07T03:45:00.000Z", "2026-11-07T05:05:00.000Z", "2026-11-07T05:05:00.000Z", "2026-11-07T07:05:00.000Z"]);
    expect(previous("Стартапы")).toEqual([null, "2026-11-07T04:50:00.000Z", "2026-11-07T05:50:00.000Z", "2026-11-07T06:50:00.000Z"]);
    expect(scheduler.runs(news.id).map(r => [r.scheduledFor, r.status]).reverse()).toEqual([["2026-11-07T03:45:00.000Z", "quiet"], ["2026-11-07T05:05:00.000Z", "quiet"],
      ["2026-11-07T06:05:00.000Z", "failed"], ["2026-11-07T07:05:00.000Z", "completed"], ["2026-11-07T08:05:00.000Z", "completed"]]);
  });
  it("also tells a request its own last successful run when another request in the chat ran since", async () => {
    const store = new Store(":memory:"); stores.push(store);
    const seen: Array<{ name: string; chat: string | null; own: string | null }> = [];
    const scheduler = new Scheduler(store, new MessageService(store, { async run(input) {
      seen.push({ name: input.match(/^Scheduled request: (.+)$/m)![1]!, chat: input.match(/^Previous successful run in this chat: (.+)$/m)?.[1] ?? null,
        own: input.match(/^Previous successful run of this request: (.+)$/m)?.[1] ?? null });
      return { threadId: "t", response: "OUTCOME: Готово.\nГотово.", events: [] };
    } }));
    const owner = store.getOrCreateConversation({ channel: "api", externalId: "owner", title: "Owner" }), saved = new Date("2026-11-12T03:00:00Z");
    scheduler.save({ conversationId: owner.id, name: "Статистика", prompt: "Карточка", cron: "50 6 * * *", timezone: "Europe/Moscow" }, saved);
    scheduler.save({ conversationId: owner.id, name: "Бриф", prompt: "Бриф с утра", cron: "0 7 * * *", timezone: "Europe/Moscow" }, saved);
    for (const at of ["2026-11-12T03:50:01Z", "2026-11-12T04:00:01Z", "2026-11-13T03:50:01Z", "2026-11-13T04:00:01Z"]) { await scheduler.tick(new Date(at)); await scheduler.idle(); }
    // The brief reads since its own run a day earlier, not since the statistics ten minutes before it.
    expect(seen.filter(s => s.name === "Бриф")).toEqual([
      { name: "Бриф", chat: "2026-11-12T03:50:00.000Z", own: "none" },
      { name: "Бриф", chat: "2026-11-13T03:50:00.000Z", own: "2026-11-12T04:00:00.000Z" }]);
    // When the chat's last run was the request's own, one line says it.
    expect(seen.filter(s => s.name === "Статистика")).toEqual([
      { name: "Статистика", chat: null, own: null },
      { name: "Статистика", chat: "2026-11-12T04:00:00.000Z", own: "2026-11-12T03:50:00.000Z" }]);
  });
  it("counts neither a skipped backup nor a run a restart left uncertain as the chat's last successful run", async () => {
    const store = new Store(":memory:"); stores.push(store);
    const seen: Array<{ name: string; previous: string | null }> = [];
    // The 06:05 radar is still running when the Home restarts.
    const engine = { run: (input: string) => {
      seen.push({ name: input.match(/^Scheduled request: (.+)$/m)![1]!, previous: input.match(/^Previous successful run in this chat: (.+)$/m)?.[1] ?? null });
      return input.includes("Scheduled for: 2026-11-07T06:05:00.000Z") ? new Promise<never>(() => {}) : Promise.resolve({ threadId: "t", response: "NO_REPLY", events: [] });
    } };
    const scheduler = new Scheduler(store, new MessageService(store, engine));
    const news = store.getOrCreateConversation({ channel: "api", externalId: "news", title: "News" }), saved = new Date("2026-11-07T03:00:00Z");
    const utro = scheduler.save({ conversationId: news.id, name: "Утро", prompt: "Собери выпуск", cron: "45 6 * * *", timezone: "Europe/Moscow" }, saved);
    scheduler.save({ conversationId: news.id, name: "Утро, резерв", prompt: "Собери выпуск", cron: "15 7 * * *", timezone: "Europe/Moscow", backupOf: utro.id }, saved);
    scheduler.save({ conversationId: news.id, name: "Радар", prompt: "Проверь очередь", cron: "5 8-23 * * *", timezone: "Europe/Moscow" }, saved);
    const run = async (clock: Scheduler, at: string) => { await clock.tick(new Date(at)); await clock.idle(); };
    await run(scheduler, "2026-11-07T03:45:01Z");
    // The edition went out, so its backup is skipped.
    await run(scheduler, "2026-11-07T04:15:01Z");
    await run(scheduler, "2026-11-07T05:05:01Z");
    // The Home restarts during the 06:05 radar, and the new clock marks that run uncertain.
    await scheduler.tick(new Date("2026-11-07T06:05:01Z"));
    const restarted = new Scheduler(store, new MessageService(store, engine)); restarted.recover();
    await run(restarted, "2026-11-07T07:05:01Z");
    expect(restarted.runs(news.id).map(r => [r.scheduledFor, r.status]).reverse()).toEqual([["2026-11-07T03:45:00.000Z", "quiet"], ["2026-11-07T04:15:00.000Z", "skipped"],
      ["2026-11-07T05:05:00.000Z", "quiet"], ["2026-11-07T06:05:00.000Z", "uncertain"], ["2026-11-07T07:05:00.000Z", "quiet"]]);
    // The 07:05 radar reads again from 05:05, the hour the cut-off run never finished.
    expect(seen.filter(s => s.name === "Радар").map(s => s.previous)).toEqual(["2026-11-07T03:45:00.000Z", "2026-11-07T05:05:00.000Z", "2026-11-07T05:05:00.000Z"]);
  });
  it("does not rerun an interrupted action on recovery", async () => {
    const { store, scheduler, calls } = setup();
    const c = store.primaryConversation();
    const s = scheduler.save({ conversationId: c.id, name: "Morning", prompt: "Action", cron: "0 6 * * *", timezone: "Europe/Moscow" }, new Date("2026-09-26T10:00:00Z"));
    store.db.prepare("INSERT INTO schedule_runs(id,schedule_id,conversation_id,scheduled_for,status,created_at) VALUES(?,?,?,?,?,?)").run("interrupted", s.id, c.id, "2026-09-27T03:00:00.000Z", "running", "2026-09-27T03:00:00.000Z");
    scheduler.recover();
    await scheduler.tick(new Date("2026-09-27T04:00:00Z")); await scheduler.idle();
    expect(calls()).toBe(0);
    expect(scheduler.runs(c.id)[0]?.status).toBe("uncertain");
  });
});
describe("a failed edition says so in the chat it was meant for", () => {
  // 2026-09-27 is a Sunday; the clock reads Moscow time.
  const saved = new Date("2026-09-26T10:00:00Z");
  function failing(reply: (name: string) => string | Error) {
    const store = new Store(":memory:"); stores.push(store);
    const messages = new MessageService(store, { async run(input) {
      const answer = reply(input.match(/^Scheduled request: (.+)$/m)![1]!);
      if (answer instanceof Error) throw answer;
      return { threadId: "t", response: answer, events: [] };
    } });
    const owner: Array<[string, string | undefined]> = [];
    messages.telegram = { notifyOwner: async (notice: { text: string }, except?: string) => { owner.push([notice.text, except]); } } as never;
    const scheduler = new Scheduler(store, messages), sent: Array<[string, string]> = [];
    scheduler.deliver = async (chat, text) => { sent.push([chat, text]); };
    store.linkTelegramChat({ chatId: "-100", title: "Team", allowedSenders: ["1"] });
    store.linkTelegramChat({ chatId: "123", title: "Owner", allowedSenders: ["123"] });
    const team = store.getOrCreateConversation({ channel: "telegram", externalId: "-100", title: "Team" });
    store.db.prepare("UPDATE telegram_chats SET conversation_id=? WHERE chat_id='-100'").run(team.id);
    const run = async (at: string) => { await scheduler.tick(new Date(at)); await scheduler.idle(); };
    return { store, scheduler, sent, owner, team, run, root: store.primaryConversation() };
  }

  it("tells a group in plain words, with the next try, and never the run's own reason", async () => {
    const { scheduler, sent, owner, team, run, root, store } = failing(() => "FAILED: счёт клиента Ромашки на 70 000 не найден");
    scheduler.save({ conversationId: team.id, name: "Важные даты", prompt: "Поздравь", cron: "0 9 * * *", timezone: "Europe/Moscow", delivery: "telegram", telegramChatId: "-100" }, saved);
    await run("2026-09-27T06:00:01Z");
    expect(sent).toEqual([["-100", "Не получилось подготовить «Важные даты». Задача завершилась с ошибкой. Следующая попытка завтра в 09:00."]]);
    // The owner still learns the run's own reason, in the app and in his private chat.
    expect(store.listMessages(root.id).map(m => m.text)).toEqual(["Требует внимания · Team\nРасписание: Важные даты\nЗадача не выполнена: счёт клиента Ромашки на 70 000 не найден"]);
    expect(owner.map(([text]) => text)).toEqual(store.listMessages(root.id).map(m => m.text));
  });

  it("speaks once a day while a schedule keeps failing, and again after it recovers", async () => {
    let answer = "FAILED: источник недоступен";
    const { scheduler, sent, team, run } = failing(() => answer);
    scheduler.save({ conversationId: team.id, name: "Проверка", prompt: "Проверь", cron: "0 * * * *", timezone: "Europe/Moscow", delivery: "telegram", telegramChatId: "-100" }, saved);
    for (const hour of ["06", "07", "08"]) await run(`2026-09-27T${hour}:00:01Z`);
    expect(sent.map(([, text]) => text)).toEqual(["Не получилось подготовить «Проверка». Задача завершилась с ошибкой. Следующая попытка сегодня в 10:00."]);
    // The next Moscow day it is said again, once.
    for (const hour of ["21", "22"]) await run(`2026-09-27T${hour}:00:01Z`);
    expect(sent).toHaveLength(2);
    expect(sent[1]![1]).toContain("Следующая попытка сегодня в 01:00.");
    // A run that works closes the outage; the next failure the same day is news again.
    answer = "NO_REPLY"; await run("2026-09-27T23:00:01Z");
    answer = "FAILED: источник недоступен"; await run("2026-09-28T00:00:01Z");
    expect(sent).toHaveLength(3);
  });

  it("gives the owner's own private chat the reason instead of a second notice", async () => {
    const { scheduler, sent, owner, run, store, root } = failing(() => new HomeError("Лимиты основной и резервных моделей исчерпаны. Запрос сохранён; повторите его после восстановления лимита.", 429));
    const dm = store.getOrCreateConversation({ channel: "telegram", externalId: "123", title: "Telegram 123" });
    scheduler.save({ conversationId: dm.id, name: "Сводка дня", prompt: "Собери день", cron: "0 7 * * *", timezone: "Europe/Moscow", delivery: "telegram", telegramChatId: "123" }, saved);
    scheduler.save({ conversationId: dm.id, name: "Неделя", prompt: "Итоги", cron: "0 9 * * 0,3", timezone: "Europe/Moscow", delivery: "telegram", telegramChatId: "-100" }, saved);
    await run("2026-09-27T04:00:01Z"); await run("2026-09-27T06:00:01Z");
    expect(sent).toEqual([
      ["123", "Не получилось подготовить «Сводка дня». Лимиты основной и резервных моделей исчерпаны. Запрос сохранён; повторите его после восстановления лимита. Следующая попытка завтра в 07:00."],
      ["-100", "Не получилось подготовить «Неделя». Закончился лимит модели. Следующая попытка 30 сентября в 09:00."],
    ]);
    // The app notice carries the same reason; the private chat that was told is not told twice.
    expect(store.listMessages(root.id)[0]?.text).toBe("Требует внимания · Owner\nРасписание: Сводка дня\nЗадача не выполнена: Лимиты основной и резервных моделей исчерпаны. Запрос сохранён; повторите его после восстановления лимита.");
    expect(owner[0]?.[1]).toBe("123");
  });

  it("names the reason of a run that failed before it started, and says when nothing will retry it", async () => {
    const { scheduler, sent, run, store, root, team } = failing(() => "Готово");
    const once = scheduler.save({ conversationId: team.id, name: "Карточка", prompt: "Нарисуй", cron: "@once 2026-09-27T09:00:00+03:00", timezone: "Europe/Moscow", delivery: "telegram", telegramChatId: "-100" }, saved);
    store.setSetting("statistics.cardScheduleId", once.id);
    await run("2026-09-27T06:00:01Z");
    expect(sent).toEqual([["-100", "Не получилось подготовить «Карточка». Задача завершилась с ошибкой. Повтора по расписанию не будет."]]);
    expect(store.listMessages(root.id).map(m => m.text)).toEqual(["Требует внимания · Team\nРасписание: Карточка\nЗадача не выполнена: Карточка статистики приходит только в личный чат владельца."]);
  });

  it("stays silent in a paused or protected chat, in the app, and after the owner stops a run", async () => {
    const { scheduler, sent, run, store, team } = failing(() => "FAILED: нет данных");
    store.setSetting("telegram.paused.-100", "true");
    scheduler.save({ conversationId: team.id, name: "Пауза", prompt: "Проверь", cron: "0 9 * * *", timezone: "Europe/Moscow", delivery: "telegram", telegramChatId: "-100" }, saved);
    scheduler.save({ conversationId: team.id, name: "В приложении", prompt: "Проверь", cron: "0 9 * * *", timezone: "Europe/Moscow", delivery: "app" }, saved);
    await run("2026-09-27T06:00:01Z");
    store.deleteSetting("telegram.paused.-100");
    saveTelegramAuthorization(store, { version: 1, revision: 0, connectors: { school: { url: "https://school.invalid/api/mcp/company", headers: {} } },
      policies: { school: { connectorId: "school", tools: [] } }, subjects: {}, chats: { "-100": { enabled: true, policyId: "school", defaultCapabilities: [], members: {} } } });
    await run("2026-09-28T06:00:01Z");
    expect(scheduler.runs(team.id).filter(r => r.status === "failed")).toHaveLength(4);
    expect(sent).toEqual([]);
  });

  it("says nothing when the owner stops a scheduled run himself", async () => {
    const store = new Store(":memory:"); stores.push(store);
    let started!: () => void; const begun = new Promise<void>(resolve => { started = resolve; });
    const messages = new MessageService(store, { run: (_input, options) => new Promise((_, reject) => {
      started(); options?.signal?.addEventListener("abort", () => reject(new Error("Ответ остановлен")));
    }) });
    const scheduler = new Scheduler(store, messages), sent: string[] = [];
    scheduler.deliver = async (_chat, text) => { sent.push(text); };
    store.linkTelegramChat({ chatId: "-100", title: "Team", allowedSenders: ["1"] });
    const team = store.getOrCreateConversation({ channel: "telegram", externalId: "-100", title: "Team" });
    scheduler.save({ conversationId: team.id, name: "Долгая", prompt: "Проверь", cron: "0 9 * * *", timezone: "Europe/Moscow", delivery: "telegram", telegramChatId: "-100" }, saved);
    await scheduler.tick(new Date("2026-09-27T06:00:01Z")); await begun;
    const request = store.findMessageByExternal("api", "schedule:" + scheduler.runs(team.id)[0]!.id)!;
    messages.cancel(team.id, request.id); await scheduler.idle();
    expect(scheduler.runs(team.id).filter(r => r.status === "failed")).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  it("skips shared news when the cap is full and suppresses a separate answer even on the first run", async () => {
    const calls: string[] = [];
    const { scheduler, sent, team, run, store } = failing(name => { calls.push(name); return "Separate digest"; });
    store.setSetting("news.sharedChat." + team.id, "-100");
    store.setSetting("news.telegramDailyCap", "0");
    scheduler.save({ conversationId: team.id, name: "Wai News", prompt: "Radar", cron: "5 * * * *", timezone: "Europe/Moscow", delivery: "telegram", telegramChatId: "-100" }, saved);
    await run("2026-09-27T06:05:01Z");
    expect(calls).toEqual([]);
    expect(scheduler.runs(team.id)[0]?.status).toBe("skipped");
    store.setSetting("news.telegramDailyCap", "14");
    await run("2026-09-27T07:05:01Z");
    expect(calls).toEqual(["Wai News"]);
    expect(sent).toEqual([]);
    const input = store.findMessageByExternal("api", "schedule:" + scheduler.runs(team.id)[0]!.id);
    expect(input?.text).toContain("14 slots left");
    expect(input?.text).not.toContain("App 0/~");
  });

  it("keeps routine schedule answers out of an alerts-only reader group", async () => {
    const { publishStory } = await import("../src/news.js");
    const { scheduler, sent, owner, run, store, team } = failing(() => "Routine news roundup");
    store.setSetting("news.telegramMode", "alerts_only");
    publishStory(store, team.id, {
      storyId: "demo-story", edition: null, rank: null, section: "Модели", status: "Вышло",
      title: "Пример новости", summary: "Короткое содержание.", body: "Полный текст.",
      view: null, check: null, verification: "Проверено.", eventAt: null, change: null,
      sources: [{ title: "Блог", url: "https://example.com/post", role: "Первоисточник", publishedAt: null }],
      telegram: null, image: null, numbers: null, topics: null,
    });
    scheduler.save({ conversationId: team.id, name: "WAI News · свежие события", prompt: "Радар", cron: "5 * * * *", timezone: "Europe/Moscow", delivery: "telegram", telegramChatId: "-100" }, saved);
    await run("2026-09-27T06:05:01Z");
    expect(sent).toEqual([]);
    expect(owner).toHaveLength(0);
  });

  it("keeps News reader groups free of failure cards while notifying the owner privately", async () => {
    const { publishStory } = await import("../src/news.js");
    const { scheduler, sent, owner, run, store, team } = failing(() => "FAILED: источник недоступен");
    publishStory(store, team.id, {
      storyId: "demo-story", edition: null, rank: null, section: "Модели", status: "Вышло",
      title: "Пример новости", summary: "Короткое содержание.", body: "Полный текст.",
      view: null, check: null, verification: "Проверено.", eventAt: null, change: null,
      sources: [{ title: "Блог", url: "https://example.com/post", role: "Первоисточник", publishedAt: null }],
      telegram: null, image: null, numbers: null, topics: null,
    });
    scheduler.save({ conversationId: team.id, name: "WAI News · свежие события", prompt: "Радар", cron: "5 * * * *", timezone: "Europe/Moscow", delivery: "telegram", telegramChatId: "-100" }, saved);
    await run("2026-09-27T06:05:01Z");
    expect(sent).toEqual([]);
    expect(owner).toHaveLength(1);
  });

  it("skips Grok breaking/radar runs above 70% weekly pool while protecting Daily Digest and resuming after reset", async () => {
    const store = new Store(":memory:"); stores.push(store);
    const ran: string[] = [];
    const messages = new MessageService(store, { async run(input) { ran.push(input); return { threadId: "t", response: "NO_REPLY", events: [] }; } });
    const scheduler = new Scheduler(store, messages); messages.scheduler = scheduler;
    const profile = store.createProfile({ name: "News", instructions: "News editor." });
    store.db.prepare("UPDATE employee_profiles SET provider='grok', model='grok-4.7', reasoning_effort='medium' WHERE id=?").run(profile.id);
    const conv = store.profileConversation(profile.id);
    const breaking = scheduler.save({ conversationId: conv.id, name: "WAI News · Breaking", prompt: "Breaking check.", cron: "10 * * * *", timezone: "UTC" }, new Date("2026-12-10T08:00:00Z"));
    const digest = scheduler.save({ conversationId: conv.id, name: "WAI News · Daily Digest", prompt: "Run publish_edition.", cron: "0 9 * * *", timezone: "UTC" }, new Date("2026-12-10T08:00:00Z"));
    // Seed a Grok billing reading at 74% inside an active period ending Dec 10 10:00Z.
    store.db.prepare("INSERT INTO schedule_runs(id,schedule_id,conversation_id,scheduled_for,status,created_at,usage_json) VALUES(?,?,?,?,?,?,?)")
      .run("prev", breaking.id, conv.id, "2026-12-10T07:10:00.000Z", "quiet", "2026-12-10T07:10:05.000Z",
        JSON.stringify({ billing: { config: { creditUsagePercent: 74, currentPeriod: { end: "2026-12-10T10:00:00Z" } } } }));
    // Breaking sweep at 08:10 is skipped by the 70% guard.
    await scheduler.tick(new Date("2026-12-10T08:10:01Z")); await scheduler.idle();
    expect(ran).toHaveLength(0);
    expect(scheduler.runs(conv.id)[0]).toMatchObject({ scheduleId: breaking.id, status: "skipped", error: expect.stringMatching(/74\.0%/) });
    // Daily Digest at 09:00 is protected and still runs.
    await scheduler.tick(new Date("2026-12-10T09:00:01Z")); await scheduler.idle();
    expect(ran).toHaveLength(1);
    expect(ran[0]).toContain("WAI News · Daily Digest");
    // After period reset (10:10Z), Breaking resumes automatically.
    await scheduler.tick(new Date("2026-12-10T10:10:01Z")); await scheduler.idle();
    expect(ran).toHaveLength(2);
    expect(ran[1]).toContain("WAI News · Breaking");
  });

  it("triggers an existing schedule on demand with breaking candidates and prevents concurrent duplicates", async () => {
    const store = new Store(":memory:"); stores.push(store);
    const seen: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const messages = new MessageService(store, { async run(input) { seen.push(input); await gate; return { threadId: "t", response: "NO_REPLY", events: [] }; } });
    const scheduler = new Scheduler(store, messages); messages.scheduler = scheduler;
    const conv = store.getOrCreateConversation({ channel: "api", externalId: "news-trigger", title: "News" });
    const breaking = scheduler.save({ conversationId: conv.id, name: "WAI News · Breaking", prompt: "Check queue.", cron: "10 8,10 * * *", timezone: "UTC" }, new Date("2026-12-10T08:00:00Z"));
    const first = scheduler.trigger(conv.id, breaking.id, "f58da4f5 DeepSeek targets $250B IPO", new Date("2026-12-10T08:05:00Z"));
    expect(first.triggered).toBe(true);
    const second = scheduler.trigger(conv.id, breaking.id, "another", new Date("2026-12-10T08:05:10Z"));
    expect(second).toEqual({ triggered: false, reason: "already_running" });
    release();
    await scheduler.idle();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("Triggered breaking candidates:\nf58da4f5 DeepSeek targets $250B IPO");
  });
});
