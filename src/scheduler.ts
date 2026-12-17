import { CronExpressionParser } from "cron-parser";
import { randomUUID } from "node:crypto";
import { isRestrictedChat, isRestrictedSubject } from "./authorization.js";
import type { Store } from "./store.js";
import type { MessageService } from "./messages.js";
import type { Attachment, TelegramLinkButton } from "./types.js";
import { agentTransfer } from "./agent-move.js";
import { scheduleTiming } from "./schedule-timing.js";
import { errorProblem, failureCode, failedRun, quietReply, type ProblemCode } from "./operations.js";
import { privateSourceSchedule } from "./private-sources.js";
import { checkInSummary, ensureCheckInTables, localDate, markPollClosed, openPolls, parsePoll, recordPoll, type SchedulePoll } from "./check-ins.js";
import { dailyMetricsSummary, dailyMetricsReportConfig, dailyMetricsLaunchButton, readDailyMetrics } from "./daily-metrics.js";
import { dailyMetricsCard } from "./daily-metrics-card.js";
import { readStatistics } from "./statistics.js";
import { homeName, statisticsCard } from "./statistics-card.js";
import { accessOwners } from "./telegram-tools.js";
import { newsStamp, sharedNewsChat } from "./news.js";
import { isNewsDesk, newsBudgetToday, onlyStoryDelivery } from "./news-telegram.js";
import { resolveModelSelection } from "./model-settings.js";
import { AttentionTriageStore } from "./triage.js";

export interface ScheduleInput {
  id?: string; conversationId: string; name: string; prompt: string; cron: string; timezone: string;
  enabled?: boolean; telegramChatId?: string | null; delivery?: "app" | "telegram" | "bound"; backupOf?: string | null;
  /** A fixed question instead of a request: the clock posts it as a Telegram poll and records the answers. */
  poll?: SchedulePoll | null;
}
export interface Schedule extends ScheduleInput { id: string; enabled: boolean; nextRunAt: string; poll: SchedulePoll | null; lastRunStatus?: string | null }
type Row = Record<string, any>;
/** The longest a scheduled turn may run. */
const RUN_LIMIT_MINUTES = 30;
/** Default weekly Grok subscription pool guard: pause non-edition schedules above 70%, reserve headroom for Daily Digest up to 95%. */
const DEFAULT_GROK_RADAR_POOL_LIMIT = 70;
const DEFAULT_GROK_EDITION_POOL_LIMIT = 95;
const EDITION_SCHEDULE_RE = /\b(daily digest|morning edition|publish_edition|edition)\b|утро|выпуск|дайджест/i;

/** Reads the latest active Grok subscription pool percentage recorded by `_x.ai/billing`, resetting to 0 once `currentPeriod.end` has passed. */
export function latestGrokPoolPercent(store: Store, now = new Date()): number | null {
  const rows = store.db.prepare("SELECT usage_json FROM schedule_runs WHERE usage_json IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT 40").all() as Array<{ usage_json: string }>;
  for (const row of rows) {
    let parsed: any;
    try { parsed = JSON.parse(row.usage_json); } catch { continue; }
    const config = parsed?.billing?.config;
    const pct = typeof config?.creditUsagePercent === "number" && Number.isFinite(config.creditUsagePercent) ? config.creditUsagePercent : null;
    if (pct === null) continue;
    const endRaw = config?.currentPeriod?.end;
    if (endRaw != null) {
      const endMs = typeof endRaw === "number" ? (endRaw < 1e12 ? endRaw * 1000 : endRaw) : Date.parse(String(endRaw));
      if (!Number.isNaN(endMs) && endMs <= now.getTime()) return 0;
    }
    return pct;
  }
  return null;
}
/** What a chat hears when the edition it waits for fails: the Home's own words, never the run's text or a raw error. */
const failureWords: Partial<Record<ProblemCode, string>> = {
  account: "Модель сейчас недоступна.", connection: "Прервалась связь с моделью.", resources: "Серверу не хватило ресурсов.",
  tools: "Не запустился нужный инструмент.", connector: "Не ответил подключённый сервис.",
};
/** The owner stopped the run himself: nobody waits for a notice about it. */
const stopped = (reason: string) => reason === "Ответ остановлен" || reason === "Сообщение отменено.";
/** A signed-out model account: its one card, who that card last named, and the chats already told about an employee. */
const SIGNED_OUT_KEY = "account:sign_in", SIGNED_OUT_CARD = "schedule.signed_out.card", SIGNED_OUT_TOLD = "schedule.signed_out.told.";

/** The clock only wakes the existing chat. Codex still owns the work. */
export class Scheduler {
  private timer?: ReturnType<typeof setTimeout>;
  /** When cards that can no longer be decided were last let go, so Telegram is tidy without the app open. */
  private swept = 0;
  /** When unacknowledged critical triage items were last checked for 6-hour escalation. */
  private triageChecked = 0;
  private started = false;
  private readonly active = new Map<string, Promise<void>>();
  get hasActiveRuns() { return this.active.size > 0; }
  isRunning(conversationId: string) { return this.list(conversationId).some(s => this.active.has(s.id)); }
  deliver?: (chatId: string, text: string, key: string, attachments?: Attachment[], assertCurrent?: () => void, button?: TelegramLinkButton) => Promise<void>;
  sendPoll?: (chatId: string, poll: SchedulePoll, key: string) => Promise<{ pollId: string; messageId: number }>;
  stopPoll?: (chatId: string, messageId: number) => Promise<void>;
  constructor(private readonly store: Store, private readonly messages: MessageService) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id),
      name TEXT NOT NULL, prompt TEXT NOT NULL, cron TEXT NOT NULL, timezone TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, next_run_at TEXT NOT NULL, telegram_chat_id TEXT);
      CREATE TABLE IF NOT EXISTS schedule_runs (
      id TEXT PRIMARY KEY, schedule_id TEXT NOT NULL REFERENCES schedules(id), conversation_id TEXT NOT NULL,
      scheduled_for TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
      message_id TEXT, error TEXT, UNIQUE(schedule_id,scheduled_for));`);
    const columns = store.db.prepare("PRAGMA table_info(schedules)").all() as Row[];
    // Existing schedules retain their previously agreed delivery. New ones are app-only.
    if (!columns.some(c => c.name === "delivery")) store.db.exec("ALTER TABLE schedules ADD COLUMN delivery TEXT NOT NULL DEFAULT 'bound'");
    if (!columns.some(c => c.name === "backup_of")) store.db.exec("ALTER TABLE schedules ADD COLUMN backup_of TEXT REFERENCES schedules(id)");
    if (!columns.some(c => c.name === "poll_json")) store.db.exec("ALTER TABLE schedules ADD COLUMN poll_json TEXT");
    ensureCheckInTables(store);
    const runColumns = store.db.prepare("PRAGMA table_info(schedule_runs)").all() as Row[];
    // Keep the approval on the existing durable run receipt: deleting a grant
    // must not turn a pending private edition into an ordinary delivery on restart.
    if (!runColumns.some(c => c.name === "private_source_fingerprint")) store.db.exec("ALTER TABLE schedule_runs ADD COLUMN private_source_fingerprint TEXT");
    if (!runColumns.some(c => c.name === "usage_json")) store.db.exec("ALTER TABLE schedule_runs ADD COLUMN usage_json TEXT");
  }
  /** What a run's turn spent, and the subscription's allowance after it, as its engine reported them. */
  recordUsage(runId: string, usage: unknown): void {
    this.store.db.prepare("UPDATE schedule_runs SET usage_json=? WHERE id=?").run(JSON.stringify(usage), runId);
  }
  save(input: ScheduleInput, now = new Date(), moveFrom?: string): Schedule {
    if (!this.store.getConversation(input.conversationId)) throw new Error("Чат не найден");
    const poll = parsePoll(input.poll ?? null);
    if (!input.name?.trim() || (!poll && !input.prompt?.trim()) || input.name.length > 120) throw new Error("Укажите название и поручение");
    const timing = scheduleTiming(input.cron, input.timezone, now), next = timing.nextRunAt;
    if (timing.once && input.enabled !== false && new Date(next) <= now) throw new Error("Время напоминания уже прошло. Укажите новое время.");
    if (input.telegramChatId && !this.store.getTelegramChat(input.telegramChatId)) throw new Error("Сначала подключите этот Telegram-чат");
    const delivery = input.delivery ?? (input.telegramChatId ? "telegram" : "app");
    if (!["app", "telegram", "bound"].includes(delivery)) throw new Error("Выберите место доставки");
    if (delivery === "telegram" && !input.telegramChatId) throw new Error("Выберите подключённый Telegram-чат");
    if (poll && (delivery === "app" || !(input.telegramChatId || this.store.telegramChats().some(c => c.conversationId === input.conversationId)))) throw new Error("Опрос публикуется в Telegram: выберите подключённый чат.");
    const previous = input.id ? this.list(moveFrom ?? input.conversationId).find(s => s.id === input.id) : undefined;
    if (input.id && !previous) throw new Error("Расписание этого чата не найдено");
    const moving = previous && previous.conversationId !== input.conversationId;
    const backups = moving ? this.list(previous.conversationId).filter(s => s.backupOf === input.id) : [];
    if (moving) {
      if (previous.backupOf) throw new Error("Перенесите основное расписание: резерв переносится вместе с ним.");
      for (const schedule of [previous,...backups]) {
        if (this.active.has(schedule.id) || this.store.db.prepare("SELECT 1 FROM schedule_runs WHERE schedule_id=? AND status IN ('running','ready','uncertain') LIMIT 1").get(schedule.id)) throw new Error("Сначала дождитесь выполнения и подтвердите доставку текущего поручения.");
      }
    }
    if (input.backupOf && (input.backupOf === input.id || !this.list(input.conversationId).some(s => s.id === input.backupOf && !s.backupOf))) throw new Error("Основное расписание этого чата не найдено");
    const id = input.id ?? randomUUID();
    this.store.db.exec("BEGIN IMMEDIATE");
    try {
      this.store.db.prepare(`INSERT INTO schedules(id,conversation_id,name,prompt,cron,timezone,enabled,next_run_at,telegram_chat_id,delivery,backup_of,poll_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      conversation_id=excluded.conversation_id,name=excluded.name,prompt=excluded.prompt,cron=excluded.cron,timezone=excluded.timezone,
      enabled=excluded.enabled,next_run_at=excluded.next_run_at,telegram_chat_id=excluded.telegram_chat_id,delivery=excluded.delivery,backup_of=excluded.backup_of,poll_json=excluded.poll_json`)
      .run(id,input.conversationId,input.name.trim(),(input.prompt ?? "").trim(),input.cron.trim(),input.timezone,input.enabled === false ? 0 : 1,next,input.telegramChatId ?? null,delivery,input.backupOf ?? null,poll ? JSON.stringify(poll) : null);
      for (const backup of backups) {
        const chatId = backup.telegramChatId ?? (backup.delivery === "bound" ? this.store.telegramChats().find(c=>c.conversationId === backup.conversationId)?.chatId : null) ?? null;
        this.store.db.prepare("UPDATE schedules SET conversation_id=?,telegram_chat_id=?,delivery=? WHERE id=?")
          .run(input.conversationId,chatId,backup.delivery === "bound" ? chatId ? "telegram" : "app" : backup.delivery ?? "app",backup.id);
      }
      this.store.db.exec("COMMIT");
    } catch (error) { this.store.db.exec("ROLLBACK"); throw error; }
    this.armClock();
    return this.list(input.conversationId).find(s => s.id === id)!;
  }
  /** A chat's schedules, or every schedule on this Home without a chat. */
  list(conversationId?: string): Schedule[] {
    return (this.store.db.prepare(`SELECT s.*,(SELECT status FROM schedule_runs r WHERE r.schedule_id=s.id AND (s.cron NOT LIKE '@once %' OR r.scheduled_for=s.next_run_at) ORDER BY scheduled_for DESC LIMIT 1) AS last_run_status FROM schedules s${conversationId ? " WHERE conversation_id=?" : ""} ORDER BY s.rowid`).all(...conversationId ? [conversationId] : []) as Row[]).map(r => ({ id:r.id,conversationId:r.conversation_id,name:r.name,prompt:r.prompt,cron:r.cron,timezone:r.timezone,enabled:r.enabled===1,nextRunAt:r.next_run_at,telegramChatId:r.telegram_chat_id,delivery:r.delivery,backupOf:r.backup_of,poll:r.poll_json ? JSON.parse(r.poll_json) as SchedulePoll : null,lastRunStatus:r.last_run_status }));
  }
  runs(conversationId: string) {
    return (this.store.db.prepare("SELECT * FROM schedule_runs WHERE conversation_id=? ORDER BY created_at DESC,rowid DESC LIMIT 30").all(conversationId) as Row[]).map(r => ({ id:r.id,scheduleId:r.schedule_id,status:r.status,scheduledFor:r.scheduled_for,messageId:r.message_id,error:r.error }));
  }
  remove(id: string, conversationId: string): void {
    // Keep receipts, including ambiguous deliveries, after the user removes a schedule.
    const result = this.store.db.prepare("UPDATE schedules SET enabled=0 WHERE id=? AND conversation_id=?").run(id,conversationId);
    if (!Number(result.changes)) throw new Error("Расписание этого чата не найдено");
    this.armClock();
  }
  recover(): void {
    for (const r of this.store.db.prepare("SELECT * FROM schedule_runs WHERE status='running'").all() as Row[]) {
      const inbound = this.store.findMessageByExternal("api", `schedule:${r.id}`);
      const reply = inbound && this.store.findReplyTo(inbound.id);
      this.store.db.prepare("UPDATE schedule_runs SET status=?,message_id=?,error=? WHERE id=?")
        .run(reply ? "ready" : "uncertain",reply?.id ?? null,reply ? null : "Выполнение прервано. Проверьте результат в чате перед повтором.",r.id);
    }
  }
  start(): void {
    if (this.started) return;
    this.started = true;
    this.recover();
    void this.wake();
  }
  private async wake(): Promise<void> {
    try { await this.tick(); }
    catch(error) { console.error("[schedule]",error instanceof Error ? error.message : "clock failed"); }
    finally { this.armClock(); }
  }
  private armClock(): void {
    if (!this.started) return;
    clearTimeout(this.timer);
    const next = this.store.db.prepare("SELECT MIN(next_run_at) AS next FROM schedules WHERE enabled=1").get() as {next:string|null};
    const remaining = next.next ? new Date(next.next).getTime() - Date.now() : NaN;
    // Keep the existing low-frequency recovery check, but wake at an earlier
    // exact deadline. A paused transfer or busy job never creates a hot loop.
    const delay = remaining > 0 ? Math.min(15_000,remaining) : 15_000;
    this.timer = setTimeout(()=>void this.wake(),delay); this.timer.unref();
  }
  stop(): void { this.started = false; clearTimeout(this.timer); this.timer = undefined; }
  async idle(): Promise<void> { await Promise.allSettled(this.active.values()); }
  async tick(now = new Date()): Promise<void> {
    // On the clock of the cards themselves, not the schedule's: a tick for an edition still to come lets nothing go early.
    if (Date.now() - this.swept >= 3_600_000) { this.swept = Date.now(); void this.messages.cards?.sweep().catch(() => 0); }
    if (this.store.getSetting("triage.enabled") === "true" && this.deliver && Date.now() - this.triageChecked >= 600_000) {
      this.triageChecked = Date.now();
      try {
        const triage = new AttentionTriageStore(this.store);
        const fallbackChat = accessOwners(this.store)[0] ?? null;
        for (const item of triage.dueEscalations(now)) {
          const targetChat = item.chatId ?? fallbackChat;
          if (!targetChat) continue;
          const header = item.subject || item.sender || item.source;
          const text = `⏰ Напоминание (без ответа > 6ч): ${header}\n${item.summary.slice(0, 260)}`;
          await this.deliver(targetChat, text, `triage-escalation:${item.id}`);
          triage.markEscalated(item.id);
        }
      } catch (error) {
        console.error("[triage-escalation]", error instanceof Error ? error.message : String(error));
      }
    }
    const due = this.store.db.prepare("SELECT * FROM schedules WHERE enabled=1 AND next_run_at<=?").all(now.toISOString()) as Row[];
    for (const row of due) {
      if (agentTransfer(this.store, this.store.getConversation(row.conversation_id)?.profileId ?? "main")) continue;
      if (this.active.has(row.id)) continue;
      const schedule = this.list(row.conversation_id).find(s => s.id === row.id)!;
      // After sleep, produce only the latest due edition, never a burst of old digests.
      const timing = scheduleTiming(schedule.cron, schedule.timezone, now);
      const latest = timing.once ? timing.nextRunAt : CronExpressionParser.parse(schedule.cron, { currentDate: new Date(now.getTime()+1), tz: schedule.timezone }).prev().toISOString()!;
      // In a skipped spring-forward hour prev() returns the previous edition; the stored deadline is the due one.
      const scheduledFor = timing.once || String(row.next_run_at) <= latest ? latest : String(row.next_run_at);
      const next = timing.nextRunAt;
      const runId = randomUUID();
      this.store.db.exec("BEGIN IMMEDIATE");
      let claimed = false;
      try {
        const privateSources = this.store.getSetting("private_sources.schedule." + schedule.id);
        claimed = Number(this.store.db.prepare("INSERT OR IGNORE INTO schedule_runs(id,schedule_id,conversation_id,scheduled_for,status,created_at,private_source_fingerprint) VALUES(?,?,?,?,'running',?,?)").run(runId,schedule.id,schedule.conversationId,scheduledFor,now.toISOString(),privateSources).changes) > 0;
        // Disarm a one-time request in the same transaction as its unique receipt.
        // A restart or uncertain delivery must never execute it again.
        this.store.db.prepare("UPDATE schedules SET next_run_at=?,enabled=? WHERE id=?").run(next,timing.once ? 0 : 1,schedule.id);
        this.store.db.exec("COMMIT");
      } catch (error) { this.store.db.exec("ROLLBACK"); throw error; }
      if (claimed) this.track(schedule.id, this.execute(schedule,runId,scheduledFor));
    }
    for (const row of this.store.db.prepare("SELECT r.*,s.telegram_chat_id,s.delivery FROM schedule_runs r JOIN schedules s ON s.id=r.schedule_id WHERE r.status='ready'").all() as Row[]) {
      if (agentTransfer(this.store, this.store.getConversation(row.conversation_id)?.profileId ?? "main")) continue;
      if (!this.active.has(row.schedule_id)) this.track(row.schedule_id,this.finish(row.id,row.conversation_id,row.message_id,row.telegram_chat_id,row.delivery));
    }
  }
  /** A card the clock draws itself, no model turn: saved as the run's answer with its picture, then delivered like an edition. */
  private async postCard(schedule: Schedule, runId: string, card: { png: Buffer; caption: string }, file: string, title: string): Promise<void> {
    const attachment = this.messages.files.put(schedule.conversationId, this.messages.contextFor(schedule.conversationId), {
      name: file, mimeType: "image/png", contentBase64: card.png.toString("base64"),
    });
    const request = this.store.addMessage({ conversationId: schedule.conversationId, channel: "api", direction: "inbound", externalId: `schedule:${runId}`, text: title });
    const reply = this.store.addMessage({ conversationId: schedule.conversationId, channel: "api", direction: "outbound", replyToId: request.id, text: card.caption, attachments: [attachment] });
    this.store.db.prepare("UPDATE schedule_runs SET status='ready',message_id=? WHERE id=?").run(reply.id, runId);
    await this.finish(runId, schedule.conversationId, reply.id, schedule.telegramChatId, schedule.delivery);
  }
  /** Immediately triggers one existing schedule as a genuine scheduled run (fresh Grok session, pool guard, usage logging). */
  trigger(conversationId: string, scheduleId: string, extraPrompt?: string | null, now = new Date()): { triggered: boolean; runId?: string; reason?: string } {
    const schedule = this.list(conversationId).find(s => s.id === scheduleId);
    if (!schedule) throw new Error("Расписание этого чата не найдено");
    if (!schedule.enabled) return { triggered: false, reason: "disabled" };
    if (agentTransfer(this.store, this.store.getConversation(schedule.conversationId)?.profileId ?? "main")) return { triggered: false, reason: "transferring" };
    if (this.active.has(schedule.id) || this.isRunning(schedule.conversationId)) return { triggered: false, reason: "already_running" };
    const runId = randomUUID();
    const scheduledFor = now.toISOString();
    const privateSources = this.store.getSetting("private_sources.schedule." + schedule.id);
    const inserted = Number(this.store.db.prepare("INSERT OR IGNORE INTO schedule_runs(id,schedule_id,conversation_id,scheduled_for,status,created_at,private_source_fingerprint) VALUES(?,?,?,?,'running',?,?)")
      .run(runId, schedule.id, schedule.conversationId, scheduledFor, scheduledFor, privateSources).changes) > 0;
    if (!inserted) return { triggered: false, reason: "duplicate" };
    const effective = extraPrompt?.trim() ? { ...schedule, prompt: `${schedule.prompt}\n\nTriggered breaking candidates:\n${extraPrompt.trim().slice(0, 4000)}` } : schedule;
    this.track(schedule.id, this.execute(effective, runId, scheduledFor));
    return { triggered: true, runId };
  }
  private track(id: string, run: Promise<void>): void { this.active.set(id,run); void run.finally(() => this.active.delete(id)).catch(() => undefined); }
  /** Enforces the weekly Grok subscription pool ceiling before starting a scheduled Grok turn, reserving headroom for the Daily Digest. */
  private grokPoolGuardReason(schedule: Schedule, now: Date): string | null {
    const conversation = this.store.getConversation(schedule.conversationId);
    let provider: string | null = null;
    try { provider = resolveModelSelection(this.store, conversation?.profileId ?? "main", undefined, schedule.conversationId, false).provider; } catch { return null; }
    if (provider !== "grok") return null;
    const pct = latestGrokPoolPercent(this.store, now);
    if (pct === null) return null;
    const isEdition = EDITION_SCHEDULE_RE.test(schedule.name) || EDITION_SCHEDULE_RE.test(schedule.prompt);
    const rawLimit = Number(this.store.getSetting(isEdition ? "grok.editionPoolLimitPercent" : "grok.radarPoolLimitPercent"));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 && rawLimit <= 100 ? rawLimit : (isEdition ? DEFAULT_GROK_EDITION_POOL_LIMIT : DEFAULT_GROK_RADAR_POOL_LIMIT);
    if (pct < limit) return null;
    return `Grok weekly pool at ${pct.toFixed(1)}% (guard ${limit}%)${isEdition ? "" : "; preserving quota for Daily Digest"}.`;
  }
  private async execute(schedule: Schedule, runId: string, scheduledFor: string): Promise<void> {
    try {
      if (schedule.backupOf) {
        await this.active.get(schedule.backupOf);
        const primary = this.list(schedule.conversationId).find(s => s.id === schedule.backupOf)!;
        const sameDay = new Intl.DateTimeFormat("en-CA", {timeZone:primary.timezone,year:"numeric",month:"2-digit",day:"2-digit"});
        const day = sameDay.format(new Date(scheduledFor));
        const receipts = this.store.db.prepare("SELECT scheduled_for,status FROM schedule_runs WHERE schedule_id=?").all(primary.id) as Row[];
        if (receipts.some(r => sameDay.format(new Date(r.scheduled_for)) === day && ["running","ready","completed","quiet","uncertain"].includes(r.status))) {
          this.store.db.prepare("UPDATE schedule_runs SET status='skipped' WHERE id=?").run(runId); return;
        }
      }
      if (schedule.poll) { await this.runPoll(schedule, runId, scheduledFor); return; }
      const guard = this.grokPoolGuardReason(schedule, new Date(scheduledFor));
      if (guard) {
        this.store.db.prepare("UPDATE schedule_runs SET status='skipped',error=? WHERE id=?").run(guard, runId);
        return;
      }
      const assertPrivateSources = this.privateSourceDeliveryGuard(runId, schedule.conversationId);
      assertPrivateSources?.();
      const destination = this.destination(schedule.conversationId, schedule.telegramChatId, schedule.delivery);
      if (this.store.getSetting("statistics.cardScheduleId") === schedule.id) {
        // Every chat's usage and cost: the card lives in a paired owner's own private chat and is delivered there, nowhere else.
        // Kept in the app instead, it stays on that chat's page, where the owner's morning brief reads it.
        const conversation = this.store.getConversation(schedule.conversationId);
        const ownChat = conversation?.channel === "telegram" ? String(conversation.externalId ?? "").split("::")[0] : undefined;
        if (!ownChat || destination !== null && destination !== ownChat || !accessOwners(this.store).includes(ownChat)) throw new Error("Карточка статистики приходит только в личный чат владельца.");
        const card = statisticsCard(readStatistics(this.store, true, new Date(scheduledFor)), homeName(this.store), schedule.id);
        await this.postCard(schedule, runId, card, `statistics-${card.date}.png`, `Statistics · ${card.date}`);
        return;
      }
      const metrics = dailyMetricsReportConfig(this.store, schedule.conversationId, schedule.id);
      if (metrics) {
        if (destination !== metrics.chatId) throw new Error("Чат сводки Выдоха изменился. Проверьте расписание.");
        const data = readDailyMetrics(this.store, metrics.participants[0]!.id, new Date(scheduledFor));
        // Sunday morning would report Saturday, which is outside this journal.
        if (new Date(data.today + "T12:00:00Z").getUTCDay() === 0) {
          this.store.db.prepare("UPDATE schedule_runs SET status='quiet' WHERE id=?").run(runId);
          return;
        }
        dailyMetricsLaunchButton(this.store);
        const card = dailyMetricsCard(data);
        await this.postCard(schedule, runId, card, `exhale-${card.date}.png`, `Exhale · ${card.date}`);
        return;
      }
      const checkIns = dailyMetricsSummary(this.store, schedule.conversationId, new Date(scheduledFor)) ?? checkInSummary(this.store, schedule.conversationId, new Date(scheduledFor));
      // A run reads from where the chat's last successful run began, so nothing seen during a failed or skipped run is lost.
      const previous = (this.store.db.prepare("SELECT MAX(scheduled_for) AS at FROM schedule_runs WHERE conversation_id=? AND status IN ('completed','quiet') AND id<>?")
        .get(schedule.conversationId, runId) as { at: string | null }).at;
      // A request that shares its chat also hears its own last run, so a daily brief reads the day, not the minutes since a neighbour.
      const own = previous && (this.store.db.prepare("SELECT MAX(scheduled_for) AS at FROM schedule_runs WHERE schedule_id=? AND status IN ('completed','quiet') AND id<>?")
        .get(schedule.id, runId) as { at: string | null }).at;
      const since = previous ? `Previous successful run in this chat: ${previous}\n${own === previous ? "" : `Previous successful run of this request: ${own ?? "none"}\n`}` : "";
      const shared = sharedNewsChat(this.store, schedule.conversationId);
      let newsBudget = "";
      if (isNewsDesk(this.store, schedule.conversationId)) {
        const b = newsBudgetToday(this.store, schedule.conversationId, destination);
        if (shared && (destination !== shared || !b.telegramRemaining)) {
          this.store.db.prepare("UPDATE schedule_runs SET status='skipped' WHERE id=?").run(runId);
          return;
        }
        newsBudget = shared
          ? `Shared News today (${b.date}, ${b.zone}): ${b.telegramSent} published to Telegram and the app, ${b.telegramRemaining} slots left, hard cap ${b.telegramCap}.\n`
          : `News budget today (${b.date}, ${b.zone}): Telegram ${b.telegramSent}/${b.telegramCap} sent (${b.telegramRemaining} remaining; hard daily cap ${b.telegramCap}) · App ${b.appPublished}/~${b.appTarget} stories published today.\n`;
      }
      const deliveryInstructions = shared
        ? "Use publish_story with card for silent stories, alert only for urgent news. No app-only stories, editions or separate sends. Finish with NO_REPLY."
        : onlyStoryDelivery(this.store, schedule.conversationId)
        ? "Use publish_story for news. The application enforces " + this.store.getSetting("news.telegramMode") + ". Never send separately. Finish with NO_REPLY."
        : destination
        ? assertPrivateSources
          ? "Return the completed private edition here. The application alone handles its approved delivery and rechecks private-source access before each part. Do not call send_telegram_message or send it through another service."
          : `Return the completed edition here; the application handles delivery to Telegram chat ${destination}. Only if the saved request explicitly requires separate messages, use send_telegram_message for that destination and return NO_REPLY to avoid an extra automatic post. Check each delivery receipt; never repeat an unknown or partial delivery. Do not send to another chat.`
        : "Return the completed edition here; it stays in the app. Do not send it to Telegram.";
      const { receipt, completion, started } = await this.messages.submit({ channel:"api",conversationId:schedule.conversationId,externalId:`schedule:${runId}`,scheduled:true,scheduleTelegramChatId:destination,
        text:`Scheduled request: ${schedule.name}\nScheduled for: ${scheduledFor} (${schedule.timezone}). Current time: ${new Date().toISOString()}.\n${since}${newsBudget}${schedule.prompt}\n${checkIns ? checkIns + "\n" : ""}${deliveryInstructions} Do not create another schedule. Follow the saved request's rules for a quiet run: NO_REPLY when there is nothing to publish. Begin a completed result with one line "OUTCOME: " and what is now true, in at most 60 characters and the result's language (OUTCOME: Two contracts are due on Friday.); the application shows that line in lists and notifications, and NO_REPLY or FAILED answers have none. If progress needs information only the user can provide, return one concise question in the saved request's language, with useful choices when available. Ask in your reply so the user can answer later and continue in this chat; do not wait in a question tool or repeat an unanswered question from recent history. Missing information is not FAILED. For an actual execution failure that prevents the work, return only "FAILED: " and one plain line why; it goes to the owner, never to the chat. Never invent facts or sources.` });
      // A hung turn would hold its chat's queue and keep spending. Its time counts from when it starts, never while it waits behind
      // another turn of its chat. It is stopped as an owner's cancel would stop it, so the owner hears of it from here.
      let overdue = false, limit: NodeJS.Timeout | undefined;
      void started?.then(() => {
        limit = setTimeout(() => {
          overdue = true;
          try { this.messages.cancel(schedule.conversationId, receipt.messageId); } catch { /* it has just finished */ }
        }, RUN_LIMIT_MINUTES * 60_000);
        limit.unref();
      });
      const result = await completion
        .finally(() => clearTimeout(limit))
        .catch(async error => {
          if (!overdue) throw error;
          const reason = `Расписание остановлено: выполнение заняло больше ${RUN_LIMIT_MINUTES} минут.`;
          await this.messages.reportProblem(schedule.conversationId, runId, "execution", undefined, reason);
          throw new Error(reason);
        });
      this.store.db.prepare("UPDATE schedule_runs SET status='ready',message_id=? WHERE id=?").run(result.messageId,runId);
      await this.finish(runId,schedule.conversationId,result.messageId,schedule.telegramChatId,schedule.delivery);
    } catch (error) { await this.fail(runId,error); }
  }
  /** The clock asks the fixed question itself: a non-anonymous poll in the schedule's Telegram chat, no model turn. */
  private async runPoll(schedule: Schedule, runId: string, scheduledFor: string): Promise<void> {
    const destination = this.destination(schedule.conversationId, schedule.telegramChatId, schedule.delivery);
    if (!destination) throw new Error("Опрос не отправлен: чат Telegram недоступен или на паузе.");
    if (isRestrictedChat(this.store, destination) || isRestrictedSubject(this.store, destination)) throw new Error("Фоновая доставка в чат с ограниченным доступом недоступна.");
    if (!this.sendPoll) throw new Error("Доставка Telegram недоступна");
    // The previous question closes when the next one is asked; a late answer still belongs to its own day.
    for (const previous of openPolls(this.store, schedule.id)) {
      try { await this.stopPoll?.(previous.chatId, previous.messageId); } catch { /* already closed or deleted */ }
      markPollClosed(this.store, previous.pollId);
    }
    const sent = await this.sendPoll(destination, schedule.poll!, `schedule:${runId}`);
    recordPoll(this.store, { pollId: sent.pollId, scheduleId: schedule.id, conversationId: schedule.conversationId, chatId: destination, messageId: sent.messageId,
      localDate: localDate(scheduledFor, schedule.timezone), question: schedule.poll!.question, options: schedule.poll!.options, createdAt: new Date().toISOString() });
    this.store.db.prepare("UPDATE schedule_runs SET status='completed',error=NULL WHERE id=?").run(runId); this.recovered(runId);
  }
  private async finish(runId: string, conversationId: string, messageId: string, chatId?: string | null, delivery = "app"): Promise<void> {
    let deliveryAttempted = false;
    try {
      const reply = this.store.db.prepare("SELECT text,attachments_json FROM messages WHERE id=? AND conversation_id=?").get(messageId,conversationId) as Row | undefined;
      if (!reply) throw new Error("Ответ не найден");
      if (quietReply(reply.text)) {
        this.store.db.prepare("UPDATE schedule_runs SET status='quiet',error=NULL WHERE id=?").run(runId); this.recovered(runId); return;
      }
      const reason = failedRun(reply.text);
      if (reason) {
        this.store.db.prepare("UPDATE schedule_runs SET status='failed',error=? WHERE id=?").run(reason,runId);
        const told = await this.tellChat(runId,"execution",reason);
        await this.messages.reportProblem(conversationId,messageId,"execution",told,reason); return;
      }
      const assertPrivateSources = this.privateSourceDeliveryGuard(runId, conversationId);
      assertPrivateSources?.();
      const destination = onlyStoryDelivery(this.store, conversationId) ? null : this.destination(conversationId, chatId, delivery);
      if (destination) {
        // Includes ready editions recovered after a policy was enabled.
        if (isRestrictedChat(this.store, destination) || isRestrictedSubject(this.store, destination)) throw new Error("Фоновая доставка в чат с ограниченным доступом недоступна.");
        if (!this.deliver) throw new Error("Доставка Telegram недоступна");
        const profileId=this.store.getConversation(conversationId)?.profileId;
        const name=profileId ? this.store.getProfile(profileId)?.name : null;
        deliveryAttempted = true;
        const run = this.store.db.prepare("SELECT schedule_id FROM schedule_runs WHERE id=?").get(runId)!;
        const metrics = dailyMetricsReportConfig(this.store, conversationId, String(run.schedule_id));
        if (metrics && metrics.chatId !== destination) throw new Error("Чат сводки Выдоха изменился. Проверьте расписание.");
        const post = name ? `**${name.replace(/[*_`]/g,"")}**\n\n${reply.text}` : reply.text;
        await this.deliver(destination,post,`schedule:${runId}`,JSON.parse(reply.attachments_json ?? "[]") as Attachment[],assertPrivateSources,metrics ? dailyMetricsLaunchButton(this.store) : undefined);
        this.recordPost(destination, conversationId, runId, post, name);
      }
      this.store.db.prepare("UPDATE schedule_runs SET status='completed',error=NULL WHERE id=?").run(runId); this.recovered(runId);
    } catch (error) {
      if (deliveryAttempted) {
        this.store.db.prepare("UPDATE schedule_runs SET status='uncertain',error=? WHERE id=?").run("Ответ сохранён. Подтверждение Telegram не получено; проверьте чат перед повтором.",runId);
        await this.messages.reportProblem(conversationId,messageId,"delivery");
      } else await this.fail(runId,error);
    }
  }
  /**
   * A report delivered into a chat whose talk lives in another conversation is recorded there too, as it appeared,
   * so a plain message about it reaches an assistant that saw it. The post is that chat's own content; nothing of
   * the chat flows back into the report's thread, and replies to the report still come back to it.
   */
  private recordPost(chatId: string, conversationId: string, runId: string, text: string, author?: string | null): void {
    const chat = this.store.getTelegramChat(chatId);
    const target = chat?.conversationId ? this.store.getConversation(chat.conversationId)
      : chat && Number(chat.chatId) > 0 ? this.store.getOrCreateConversation({ channel: "telegram", externalId: chat.chatId, title: chat.title }) : null;
    if (!target || target.id === conversationId || agentTransfer(this.store, target.profileId ?? "main")) return;
    this.store.addMessage({ conversationId: target.id, channel: "telegram", direction: "outbound", externalId: `notification:schedule:${runId}`, text,
      author: author ?? this.store.getSetting("telegram.bot_name") ?? "OpenStrudel" });
  }
  private privateSourceDeliveryGuard(runId: string, conversationId: string): (() => void) | undefined {
    const run = this.store.db.prepare("SELECT schedule_id,private_source_fingerprint FROM schedule_runs WHERE id=? AND conversation_id=?").get(runId,conversationId);
    if (run?.private_source_fingerprint == null) return;
    const expected = run.private_source_fingerprint;
    return () => {
      const retained = this.store.db.prepare("SELECT schedule_id,status,private_source_fingerprint FROM schedule_runs WHERE id=? AND conversation_id=?").get(runId,conversationId);
      if (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected) || retained?.private_source_fingerprint !== expected
        || retained.schedule_id !== run.schedule_id || !["running","ready"].includes(String(retained.status))) throw new Error("Private-source approval changed. Further automatic delivery is stopped.");
      const current = privateSourceSchedule(this.store,true,conversationId,String(run.schedule_id));
      if (!current.enabled || current.fingerprint !== expected) throw new Error("Private-source approval changed. Further automatic delivery is stopped.");
    };
  }
  private destination(conversationId: string, chatId?: string | null, delivery = "app"): string | null {
    if (delivery === "app") return null;
    const target = chatId ?? (delivery === "bound" ? this.store.telegramChats().find(c => c.conversationId === conversationId)?.chatId ?? null : null);
    const chat = target ? this.store.getTelegramChat(target) : null;
    // A chat the owner paused or removed gets nothing; the edition stays in the app.
    return chat && chat.enabled !== false && this.store.getSetting("telegram.paused." + chat.chatId) !== "true" ? chat.chatId : null;
  }
  private async fail(id: string, error: unknown): Promise<void> {
    const reason = error instanceof Error ? error.message : String(error), code = errorProblem(error);
    this.store.db.prepare("UPDATE schedule_runs SET status='failed',error=? WHERE id=?").run(reason,id);
    const run=this.store.db.prepare("SELECT conversation_id,message_id FROM schedule_runs WHERE id=?").get(id);
    // One signed-out account stops every schedule that needs it: that is one thing to tell, not one per schedule.
    const signedOut = !stopped(reason) && failureCode(error) === "sign_in";
    if (signedOut && await this.tellSignedOut(id)) return;
    const told = stopped(reason) ? undefined : await this.tellChat(id,code,reason);
    // Accepted turns already report their failures and suppress owner cancellations. A signed-out account's turn left its notice to this place.
    if(run && (signedOut || run.message_id || !this.store.findMessageByExternal("api","schedule:"+id))) {
      await this.messages.reportProblem(String(run.conversation_id),String(run.message_id ?? id),code,told,reason);
    }
  }
  /**
   * One line in the Telegram chat a failed edition was meant for: what did not come, why, and when the next try is.
   * Once a day per schedule while it keeps failing, again after it recovers. A group or another person hears only the
   * Home's own words; the owner's own private chat hears the reason his notice would carry, and so returns that chat.
   */
  private async tellChat(runId: string, code: ProblemCode, reason: string): Promise<string | undefined> {
    const run = this.store.db.prepare("SELECT s.id,s.name,s.conversation_id,s.telegram_chat_id,s.delivery,s.timezone,r.scheduled_for,r.private_source_fingerprint FROM schedule_runs r JOIN schedules s ON s.id=r.schedule_id WHERE r.id=?").get(runId) as Row | undefined;
    const chat = run && this.destination(run.conversation_id, run.telegram_chat_id, run.delivery);
    // A private edition's chat gets only what its approval delivers: a stopped approval stops every automatic message.
    if (!run || !chat || !this.deliver || run.private_source_fingerprint != null || isRestrictedChat(this.store, chat) || isRestrictedSubject(this.store, chat)) return;
    // The edition's own time decides its day: one line for each day's editions.
    const now = new Date(run.scheduled_for), key = "schedule.failure_told." + run.id, today = localDate(now, run.timezone);
    if (this.store.getSetting(key) === today) return;
    const owner = accessOwners(this.store).includes(chat);
    // Keep News reader groups pure news: never post schedule failure cards into a News group;
    // the owner still receives a single private notice via reportProblem.
    if (!owner && newsStamp(this.store, String(run.conversation_id)) != null) return;
    const why = owner ? reason.trim().slice(0, 300).replace(/([^.!?])$/, "$1.")
      : code === "account" && /лимит/i.test(reason) ? "Закончился лимит модели." : failureWords[code] ?? "Задача завершилась с ошибкой.";
    const next = (this.store.db.prepare("SELECT MIN(next_run_at) AS at FROM schedules WHERE enabled=1 AND (id=? OR backup_of=?)").get(run.id, run.id) as { at: string | null }).at;
    this.store.setSetting(key, today);
    // A card's title is one line of at most 60 characters; the plain line keeps the whole name.
    const name = String(run.name), title = `Не получилось подготовить «${name.length > 32 ? name.slice(0, 31) + "…" : name}»`;
    try {
      // A card where Telegram can show one: it waits in the list of what needs a person, keeps the newest reason and next try,
      // and closes itself when the schedule delivers again. Otherwise the same words as one plain line.
      if (!await this.messages.cards?.failed({ key: String(run.id), conversationId: String(run.conversation_id), chatId: chat, title, reason: next ? why : `${why} Повтора по расписанию не будет.`, nextTry: next }))
        await this.deliver(chat, `Не получилось подготовить «${name}». ${why} ${next ? `Следующая попытка ${nextTry(next, now, run.timezone)}.` : "Повтора по расписанию не будет."}`, "schedule-failure:" + runId);
    }
    catch { return; /* the owner's notice still carries the reason */ }
    return owner ? chat : undefined;
  }
  private recovered(runId: string): void {
    const run = this.store.db.prepare("SELECT schedule_id FROM schedule_runs WHERE id=?").get(runId);
    if (!run) return;
    this.store.deleteSetting("schedule.failure_told." + run.schedule_id);
    void this.messages.cards?.recovered(String(run.schedule_id)).catch(() => undefined);
    // An account that works again: whoever it no longer stops may be news the next time, and with nobody stopped its card closes.
    const still = this.signedOut(), waiting = new Set(still.map(row => `${SIGNED_OUT_TOLD}${row.chat}.${row.profile}`));
    for (const row of this.store.db.prepare("SELECT key FROM settings WHERE substr(key,1,?)=?").all(SIGNED_OUT_TOLD.length, SIGNED_OUT_TOLD) as Row[]) if (!waiting.has(String(row.key))) this.store.deleteSetting(String(row.key));
    if (!still.length && this.store.getSetting(SIGNED_OUT_CARD)) {
      this.store.deleteSetting(SIGNED_OUT_CARD);
      void this.messages.cards?.recovered(SIGNED_OUT_KEY).catch(() => undefined);
    }
  }

  /** Who a signed-out model account has stopped: each enabled schedule whose latest finished run failed for it, with its employee
   * and the chat that waits for it. */
  private signedOut(): Array<{ profile: string; name: string; chat: string | null }> {
    const rows = this.store.db.prepare(`SELECT s.conversation_id AS conversation, s.telegram_chat_id AS chat, s.delivery,
      (SELECT r.status||char(10)||COALESCE(r.error,'') FROM schedule_runs r WHERE r.schedule_id=s.id AND r.status IN ('completed','quiet','failed','uncertain') ORDER BY r.scheduled_for DESC LIMIT 1) AS latest
      FROM schedules s WHERE s.enabled=1`).all() as Row[];
    return rows.flatMap(row => {
      const [status, ...error] = String(row.latest ?? "").split("\n");
      if (status !== "failed" || failureCode(error.join("\n")) !== "sign_in") return [];
      const profile = this.store.getConversation(String(row.conversation))?.profileId ?? null;
      return [{ profile: profile ?? "main", name: profile ? this.store.getProfile(profile)?.name ?? "Сотрудник" : "Помощник", chat: this.destination(String(row.conversation), row.chat, row.delivery) }];
    });
  }

  /**
   * A model account that needs its owner to sign in: one card in the owner's private chat that names who is stopped, and one
   * line in each chat that waits for an employee, once for the whole outage. Nothing is said per schedule or per day.
   * False when this Home has no owner chat to hold the card; the failure is then told the ordinary way.
   */
  private async tellSignedOut(runId: string): Promise<boolean> {
    const owner = accessOwners(this.store)[0], cards = this.messages.cards;
    const names = [...new Set(this.signedOut().map(row => row.name))].sort((a, b) => a.localeCompare(b, "ru"));
    if (!owner || !cards || !names.length) return false;
    const who = names.length > 1 ? `${names.slice(0, -1).join(", ")} и ${names.at(-1)}` : names[0]!;
    // Told again only when someone else stops: an owner who answered the card is not asked every hour.
    if (this.store.getSetting(SIGNED_OUT_CARD) !== who) {
      try {
        const conversation = this.store.getOrCreateConversation({ channel: "telegram", externalId: owner, title: this.store.getTelegramChat(owner)?.title ?? "Telegram " + owner });
        await cards.failed({ key: SIGNED_OUT_KEY, conversationId: conversation.id, chatId: owner, title: "Нужен вход в аккаунт модели", reason: `Не работают: ${who}.`, nextTry: null, code: "sign_in" });
      } catch { return false; }
      this.store.setSetting(SIGNED_OUT_CARD, who);
    }
    const run = this.store.db.prepare("SELECT s.conversation_id,s.telegram_chat_id,s.delivery,r.private_source_fingerprint FROM schedule_runs r JOIN schedules s ON s.id=r.schedule_id WHERE r.id=?").get(runId) as Row | undefined;
    const chat = run && this.destination(run.conversation_id, run.telegram_chat_id, run.delivery);
    if (!run || !chat || chat === owner || !this.deliver || run.private_source_fingerprint != null || isRestrictedChat(this.store, chat) || isRestrictedSubject(this.store, chat)) return true;
    const profile = this.store.getConversation(String(run.conversation_id))?.profileId ?? null, key = `${SIGNED_OUT_TOLD}${chat}.${profile ?? "main"}`;
    if (this.store.getSetting(key)) return true;
    this.store.setSetting(key, new Date().toISOString());
    const name = profile ? this.store.getProfile(profile)?.name ?? "Сотрудник" : "Помощник";
    await this.deliver(chat, `${name} не работает: нужен вход в аккаунт модели. Владелец знает; всё вернётся само.`, "signed-out:" + runId).catch(() => undefined);
    return true;
  }
}

/** «сегодня в 10:00», «завтра в 07:00» or «30 сентября в 09:00», in the schedule's own time zone. */
function nextTry(at: string, now: Date, timezone: string): string {
  const time = new Intl.DateTimeFormat("ru-RU", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at));
  const day = localDate(at, timezone), today = localDate(now, timezone), tomorrow = localDate(new Date(now.getTime() + 86_400_000), timezone);
  const date = day === today ? "сегодня" : day === tomorrow ? "завтра" : new Intl.DateTimeFormat("ru-RU", { timeZone: timezone, day: "numeric", month: "long" }).format(new Date(at));
  return `${date} в ${time}`;
}
