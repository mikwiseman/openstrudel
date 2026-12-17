import { chmodSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Attachment, Channel, Conversation, EmployeeProfile, Message, NewsStory, TelegramChat, HistoryEntry } from "./types.js";
import type { MessageContext } from "./message-context.js";
import { id, jsonArray, jsonObject, nowIso } from "./util.js";
import { defaultAppearance, parseAppearance, type AgentAppearance } from "./agent-appearance.js";
import { protectScopedTelegramTransport } from "./authorization.js";

type Row = Record<string, unknown>;

// A shared desk already has the Telegram post on its employee timeline. Its structured
// story row supplies the News reader, never a second chat entry or an unsent preview.
const employeeCopy = `(m.story_json IS NULL OR NOT EXISTS (
  SELECT 1 FROM settings WHERE key='news.sharedChat.' || m.conversation_id AND value<>''
))`;

/**
 * OpenStrudel owns only the small amount of product state needed to join
 * channels to Codex threads. Codex owns the model history and tool state.
 */
export class Store {
  readonly db: DatabaseSync;

  constructor(filename = process.env.OPENSTRUDEL_DB ?? resolve(".data", "openstrudel.sqlite")) {
    const path = filename === ":memory:" ? filename : resolve(filename);
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") chmodSync(path, 0o600);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    // These tables belonged to the removed task/source/device product. Drop
    // them during upgrade so an old local Home does not keep dead state alive.
    this.db.exec("DROP TABLE IF EXISTS messages_fts; DROP TABLE IF EXISTS task_events; DROP TABLE IF EXISTS tasks; DROP TABLE IF EXISTS receipts; DROP TABLE IF EXISTS devices;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        channel TEXT NOT NULL,
        external_id TEXT,
        title TEXT,
        codex_thread_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(channel, external_id)
      );
      CREATE TABLE IF NOT EXISTS employee_profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        instructions TEXT NOT NULL,
        capabilities_json TEXT NOT NULL DEFAULT '[]',
        model TEXT,
        token_limit INTEGER,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS telegram_updates (
        update_id INTEGER PRIMARY KEY,
        received_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS diagnostic_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        time TEXT NOT NULL,
        event TEXT NOT NULL,
        details TEXT NOT NULL
      );
    `);
    // Profiles from the short-lived local-model experiment stay usable on
    // the single Codex engine; their obsolete provider override is cleared.
    this.db.exec("UPDATE employee_profiles SET model = NULL WHERE model LIKE 'local:%'");
    const profileColumns = new Set((this.db.prepare("PRAGMA table_info(employee_profiles)").all() as Row[]).map(c => String(c.name)));
    if (!profileColumns.has("domain")) this.db.exec("ALTER TABLE employee_profiles ADD COLUMN domain TEXT NOT NULL DEFAULT 'personal'");
    if (!profileColumns.has("purpose")) this.db.exec("ALTER TABLE employee_profiles ADD COLUMN purpose TEXT NOT NULL DEFAULT ''");
    if (!profileColumns.has("appearance_json")) this.db.exec("ALTER TABLE employee_profiles ADD COLUMN appearance_json TEXT");

    if (!profileColumns.has("service_tier")) this.db.exec("ALTER TABLE employee_profiles ADD COLUMN service_tier TEXT");
    if (!profileColumns.has("reasoning_effort")) this.db.exec("ALTER TABLE employee_profiles ADD COLUMN reasoning_effort TEXT");
    if (!profileColumns.has("provider")) this.db.exec("ALTER TABLE employee_profiles ADD COLUMN provider TEXT");

    const oldMessages = this.db.prepare("PRAGMA table_info(messages)").all() as Row[];
    const oldNames = new Set(oldMessages.map((column) => String(column.name)));
    const needsMessageMigration = oldNames.has("task_id");
    if (needsMessageMigration) {
      this.db.exec("ALTER TABLE messages RENAME TO messages_legacy");
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        channel TEXT NOT NULL,
        direction TEXT NOT NULL CHECK(direction IN ('inbound', 'outbound')),
        reply_to_id TEXT,
        text TEXT NOT NULL,
        external_id TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(channel, external_id)
      );
      CREATE INDEX IF NOT EXISTS messages_reply_idx ON messages(reply_to_id, direction);
    `);
    if (needsMessageMigration) {
      const replyExpression = oldNames.has("reply_to_id") ? "reply_to_id" : "NULL";
      this.db.exec(`
        INSERT OR IGNORE INTO messages (id, conversation_id, channel, direction, reply_to_id, text, external_id, created_at)
        SELECT id, conversation_id, channel, direction, ${replyExpression}, text, external_id, created_at FROM messages_legacy;
        DROP TABLE messages_legacy;
      `);
    }
    const columns = new Set((this.db.prepare("PRAGMA table_info(messages)").all() as Row[]).map(r => String(r.name)));
    if (!columns.has("status")) this.db.exec("ALTER TABLE messages ADD COLUMN status TEXT NOT NULL DEFAULT 'completed'");
    if (!columns.has("error")) this.db.exec("ALTER TABLE messages ADD COLUMN error TEXT");
    if (!columns.has("kind")) this.db.exec("ALTER TABLE messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'");
    if (!columns.has("author")) this.db.exec("ALTER TABLE messages ADD COLUMN author TEXT");
    if (!columns.has("imported")) this.db.exec("ALTER TABLE messages ADD COLUMN imported INTEGER NOT NULL DEFAULT 0");
    if (!columns.has("attachments_json")) this.db.exec("ALTER TABLE messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'");
    if (!columns.has("hidden")) this.db.exec("ALTER TABLE messages ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0");
    if (!columns.has("context_only")) this.db.exec("ALTER TABLE messages ADD COLUMN context_only INTEGER NOT NULL DEFAULT 0");
    // Historical messages deliberately have no verified identity. Never infer it from display names.
    this.db.exec(`CREATE TABLE IF NOT EXISTS message_authorizations (
      message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, user_id TEXT NOT NULL,
      chat_id TEXT NOT NULL, external_message_id TEXT NOT NULL, fingerprint TEXT NOT NULL
    )`);
    this.db.exec("CREATE INDEX IF NOT EXISTS messages_page_idx ON messages(conversation_id, hidden, created_at)");
    // Only requests still waiting or running: the team list asks who is working with every poll.
    this.db.exec("CREATE INDEX IF NOT EXISTS messages_active_idx ON messages(conversation_id) WHERE status IN ('queued','running')");
    if (!columns.has("story_id")) this.db.exec("ALTER TABLE messages ADD COLUMN story_id TEXT");
    if (!columns.has("story_json")) this.db.exec("ALTER TABLE messages ADD COLUMN story_json TEXT");
    if (!columns.has("outcome")) this.db.exec("ALTER TABLE messages ADD COLUMN outcome TEXT");
    if (!columns.has("context_json")) this.db.exec("ALTER TABLE messages ADD COLUMN context_json TEXT");
    this.db.exec("CREATE INDEX IF NOT EXISTS messages_story_idx ON messages(conversation_id, story_id) WHERE story_id IS NOT NULL");
    const conversationColumns = new Set((this.db.prepare("PRAGMA table_info(conversations)").all() as Row[]).map(r => String(r.name)));
    if (!conversationColumns.has("profile_id")) this.db.exec("ALTER TABLE conversations ADD COLUMN profile_id TEXT REFERENCES employee_profiles(id)");
    if (!conversationColumns.has("model_selection")) this.db.exec("ALTER TABLE conversations ADD COLUMN model_selection TEXT");
    this.db.exec("CREATE INDEX IF NOT EXISTS conversations_profile_idx ON conversations(profile_id)");
    this.db.exec(`CREATE TABLE IF NOT EXISTS telegram_chats (
      chat_id TEXT PRIMARY KEY, title TEXT NOT NULL, conversation_id TEXT REFERENCES conversations(id),
      profile_id TEXT REFERENCES employee_profiles(id), allowed_senders_json TEXT NOT NULL
    ); CREATE UNIQUE INDEX IF NOT EXISTS telegram_conversation_unique ON telegram_chats(conversation_id) WHERE conversation_id IS NOT NULL;`);
    const telegramColumns = new Set((this.db.prepare("PRAGMA table_info(telegram_chats)").all() as Row[]).map(r => String(r.name)));
    // Existing groups keep their approved participants and participation rules.
    if (!telegramColumns.has("access")) this.db.exec("ALTER TABLE telegram_chats ADD COLUMN access TEXT NOT NULL DEFAULT 'approved'");
    if (!telegramColumns.has("replies")) this.db.exec("ALTER TABLE telegram_chats ADD COLUMN replies TEXT NOT NULL DEFAULT 'instructions'");
    if (!telegramColumns.has("supported_replies")) this.db.exec("ALTER TABLE telegram_chats ADD COLUMN supported_replies TEXT");
    // Whether the bot posts the text of a voice or video message into the chat. It hears the recording either way.
    if (!telegramColumns.has("transcripts")) this.db.exec("ALTER TABLE telegram_chats ADD COLUMN transcripts TEXT NOT NULL DEFAULT 'on'");
    for (const row of this.db.prepare("SELECT id, external_id FROM conversations WHERE external_id LIKE '%::employee::%' AND profile_id IS NULL").all() as Row[]) {
      const profile = String(row.external_id).split("::employee::")[1];
      if (profile && this.getProfile(profile)) this.db.prepare("UPDATE conversations SET profile_id=? WHERE id=?").run(profile, String(row.id));
    }
    // An employee's own app chat carries its current name. Earlier Homes renamed
    // only the employee, so the chat kept the name it was created with.
    this.db.exec("UPDATE conversations SET title=p.name FROM employee_profiles p WHERE conversations.channel='api' AND conversations.external_id='home::employee::'||p.id AND conversations.title IS NOT p.name");
    // Existing private links retain their owner. Legacy groups remain closed
    // until their allowed participants are explicitly provided.
    for (const chatId of jsonArray(this.getSetting("telegram.linked_chats"))) {
      if (!this.getTelegramChat(chatId)) this.linkTelegramChat({ chatId, title: chatId.startsWith("-") ? "Telegram-группа" : "Личный чат", allowedSenders: chatId.startsWith("-") ? [] : [chatId] });
    }
    // Only groups pause. An «Отвязать» in apps before build 45 paused a private chat and hid every message.
    this.db.exec("DELETE FROM settings WHERE key LIKE 'telegram.paused.%' AND key NOT LIKE 'telegram.paused.-%'");
    this.migrateLegacyMainConversation();
  }


  private migrateLegacyMainConversation(): void {
    const main = this.db.prepare("SELECT id, codex_thread_id FROM conversations WHERE channel = 'api' AND external_id = 'home'").get() as Row | undefined;
    const legacy = this.db.prepare("SELECT id, codex_thread_id FROM conversations WHERE channel = 'api' AND external_id = 'native-home'").get() as Row | undefined;
    if (!legacy) return;
    if (!main) {
      this.db.prepare("UPDATE conversations SET external_id = 'home', title = COALESCE(title, 'Главный чат') WHERE id = ?").run(String(legacy.id));
      return;
    }
    if (String(main.id) === String(legacy.id)) return;
    this.db.prepare("UPDATE messages SET conversation_id = ? WHERE conversation_id = ?").run(String(main.id), String(legacy.id));
    if (main.codex_thread_id == null && legacy.codex_thread_id != null) {
      this.db.prepare("UPDATE conversations SET codex_thread_id = ? WHERE id = ?").run(String(legacy.codex_thread_id), String(main.id));
    }
    this.db.prepare("DELETE FROM conversations WHERE id = ?").run(String(legacy.id));
  }

  getSetting(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as Row | undefined;
    return row ? String(row.value) : null;
  }

  setSetting(key: string, value: string): void {
    this.db.prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    ).run(key, value, nowIso());
  }

  deleteSetting(key: string): void {
    this.db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  }

  getOrCreateConversation(input: { channel: Channel; externalId?: string; title?: string }): Conversation {
    if (input.externalId) {
      const existing = this.db.prepare("SELECT * FROM conversations WHERE channel = ? AND external_id = ?").get(input.channel, input.externalId) as Row | undefined;
      if (existing) return this.mapConversation(existing);
    }
    const createdAt = nowIso();
    const conversation: Conversation = {
      id: id(),
      channel: input.channel,
      externalId: input.externalId ?? null,
      title: input.title ?? null,
      codexThreadId: null,
      createdAt,
      updatedAt: createdAt,
    };
    this.db.prepare(
      "INSERT INTO conversations (id, channel, external_id, title, codex_thread_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(conversation.id, conversation.channel, conversation.externalId, conversation.title, null, conversation.createdAt, conversation.updatedAt);
    return conversation;
  }

  getConversation(conversationId: string): Conversation | null {
    const row = this.db.prepare("SELECT * FROM conversations WHERE id = ?").get(conversationId) as Row | undefined;
    return row ? this.mapConversation(row) : null;
  }

  primaryConversation(): Conversation {
    return this.getOrCreateConversation({ channel: "api", externalId: "home", title: "Главный чат" });
  }

  profileConversation(profileId: string): Conversation {
    const profile = this.getProfile(profileId);
    if (!profile) throw new Error("Сотрудник не найден");
    const c = this.getOrCreateConversation({ channel: "api", externalId: `home::employee::${profile.id}`, title: profile.name });
    this.db.prepare("UPDATE conversations SET profile_id=? WHERE id=?").run(profile.id, c.id);
    return { ...c, profileId: profile.id };
  }

  getTelegramChat(chatId: string): TelegramChat | null {
    // Root private chats predate explicit conversation bindings. Expose their
    // existing history without creating or moving a conversation on read.
    const row = this.db.prepare(`SELECT t.*, COALESCE(t.conversation_id,c.id) AS conversation_id
      FROM telegram_chats t LEFT JOIN conversations c
      ON CAST(t.chat_id AS INTEGER)>0 AND t.profile_id IS NULL AND c.profile_id IS NULL
      AND c.channel='telegram' AND c.external_id=t.chat_id
      WHERE t.chat_id=?`).get(chatId) as Row | undefined;
    return row ? { chatId: String(row.chat_id), title: String(row.title), conversationId: row.conversation_id == null ? null : String(row.conversation_id), profileId: row.profile_id == null ? null : String(row.profile_id), allowedSenders: jsonArray(row.allowed_senders_json as string), access: row.access === "members" ? "members" : "approved", replies: row.replies === "mentions" ? "mentions" : "instructions", ...(row.supported_replies==="all" || row.supported_replies==="mentions" ? {supportedReplies:row.supported_replies} : {}), transcripts: row.transcripts === "off" ? "off" : "on", enabled: this.getSetting("telegram.paused." + String(row.chat_id)) !== "true" } : null;
  }

  telegramChats(): TelegramChat[] {
    return (this.db.prepare("SELECT chat_id FROM telegram_chats ORDER BY rowid").all() as Row[]).map(r => this.getTelegramChat(String(r.chat_id))!);
  }

  linkTelegramChat(input: { chatId: string; title: string; allowedSenders: string[] }): TelegramChat {
    if (!/^-?\d+$/.test(input.chatId) || input.allowedSenders.some(s => !/^\d+$/.test(s))) throw new Error("Некорректный Telegram-чат или участник");
    const scoped = protectScopedTelegramTransport(this, input.chatId);
    this.db.prepare("INSERT INTO telegram_chats(chat_id,title,allowed_senders_json,access,replies) VALUES(?,?,?,'approved',?) ON CONFLICT(chat_id) DO UPDATE SET title=excluded.title, allowed_senders_json=excluded.allowed_senders_json")
      .run(input.chatId, input.title, JSON.stringify(scoped ? [] : [...new Set(input.allowedSenders)]), scoped && Number(input.chatId) < 0 ? "mentions" : "instructions");
    return this.getTelegramChat(input.chatId)!;
  }

  /** Telegram reports a group's current title on each message; captions follow renames. */
  renameTelegramGroup(chatId: string, title: string): void {
    const chat = this.getTelegramChat(chatId);
    if (!chat || Number(chatId) >= 0 || !title.trim() || chat.title === title) return;
    this.db.prepare("UPDATE telegram_chats SET title=? WHERE chat_id=?").run(title, chatId);
    this.db.prepare("UPDATE conversations SET title=? WHERE channel='telegram' AND (external_id=? OR external_id=? OR external_id LIKE ?)").run(title, chatId, chatId + "::restricted", chatId + "::employee::%");
  }

  bindTelegramChat(chatId: string, profileId: string | null): TelegramChat {
    protectScopedTelegramTransport(this, chatId);
    const chat = this.getTelegramChat(chatId);
    if (!chat) throw new Error("Сначала подключите этот Telegram-чат");
    if (chat.profileId === profileId && chat.conversationId && (Number(chatId) > 0 || this.getConversation(chat.conversationId)?.externalId === `${chatId}::employee::${profileId}`)) return chat;
    if (!profileId) {
      this.db.prepare("UPDATE telegram_chats SET conversation_id=NULL, profile_id=NULL WHERE chat_id=?").run(chatId);
      return this.getTelegramChat(chatId)!;
    }
    const primary = this.profileConversation(profileId);
    const used = this.telegramChats().some(c => c.chatId !== chatId && c.conversationId === primary.id);
    const conversation = Number(chatId) < 0 || used ? this.getOrCreateConversation({ channel: "telegram", externalId: `${chatId}::employee::${profileId}`, title: chat.title }) : primary;
    this.db.prepare("UPDATE conversations SET profile_id=? WHERE id=?").run(profileId, conversation.id);
    this.db.prepare("UPDATE telegram_chats SET conversation_id=?, profile_id=? WHERE chat_id=?").run(conversation.id, profileId, chatId);
    return this.getTelegramChat(chatId)!;
  }

  /** A connected bot is sufficient: root assistant, isolated group history. */
  connectTelegramGroup(chatId: string): TelegramChat {
    const scoped = protectScopedTelegramTransport(this, chatId);
    const chat = this.getTelegramChat(chatId);
    if (!chat || Number(chatId) >= 0) throw new Error("Группа Telegram не найдена");
    if (chat.conversationId || chat.profileId) return chat;
    const conversation = this.getOrCreateConversation({ channel: "telegram", externalId: scoped ? `${chatId}::restricted` : chatId, title: chat.title });
    // Adding the bot connects the conversation, not every participant. Preserve
    // the owner's existing reply policy; new rows start with approved senders.
    this.db.prepare("UPDATE telegram_chats SET conversation_id=?,access=?,replies=? WHERE chat_id=?").run(conversation.id, scoped ? "approved" : chat.access, scoped ? "mentions" : chat.replies, chatId);
    return this.getTelegramChat(chatId)!;
  }

  /** Telegram upgrades ordinary groups when admin rights are configured. */
  migrateTelegramGroup(oldId: string, newId: string): void {
    if (!/^-[1-9]\d*$/.test(oldId) || !/^-[1-9]\d*$/.test(newId) || oldId === newId || !this.getTelegramChat(oldId)) return;
    this.db.exec("SAVEPOINT telegram_group_migration");
    try {
      // Membership discovery can create the destination before this service event.
      // Keep the established binding, participants, threads and file workspace.
      this.db.prepare("DELETE FROM telegram_chats WHERE chat_id=?").run(newId);
      this.db.prepare("UPDATE telegram_chats SET chat_id=? WHERE chat_id=?").run(newId, oldId);
      protectScopedTelegramTransport(this, newId);
      const conversations = this.db.prepare("SELECT id,external_id FROM conversations WHERE channel='telegram' AND (external_id=? OR external_id=? OR external_id LIKE ?)").all(oldId, oldId + "::restricted", oldId + "::employee::%") as Row[];
      for (const row of conversations) {
        const externalId = newId + String(row.external_id).slice(oldId.length);
        // Preserve any already-created destination history rather than delete it.
        this.db.prepare("UPDATE conversations SET external_id=NULL WHERE channel='telegram' AND external_id=? AND id!=?").run(externalId, String(row.id));
        this.db.prepare("UPDATE conversations SET external_id=? WHERE id=?").run(externalId, String(row.id));
      }
      this.setSetting("telegram.group_migrated." + oldId, newId);
      this.setSetting("telegram.group_origin." + newId, this.getSetting("telegram.group_origin." + oldId) ?? oldId);
      if (this.getSetting("telegram.paused." + oldId) === "true") this.setSetting("telegram.paused." + newId, "true");
      else this.deleteSetting("telegram.paused." + newId);
      this.deleteSetting("telegram.paused." + oldId);
      if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schedules'").get()) {
        this.db.prepare("UPDATE schedules SET telegram_chat_id=? WHERE telegram_chat_id=?").run(newId, oldId);
      }
      const legacy = jsonArray(this.getSetting("telegram.linked_chats"));
      if (legacy.includes(oldId)) this.setSetting("telegram.linked_chats", JSON.stringify([...new Set(legacy.map(id => id === oldId ? newId : id))]));
      // The notification hook, its narrow keys and its routes keep relaying to the upgraded group.
      const hook = jsonObject(this.getSetting("telegram.notification_hook")), rename = (chatId: unknown) => chatId === oldId ? newId : chatId;
      const keys = Array.isArray(hook.keys) ? hook.keys as unknown[] : undefined, routes = Array.isArray(hook.routes) ? hook.routes as unknown[] : undefined;
      const listed = (key: unknown): key is { chatIds: unknown[] } => Boolean(key) && typeof key === "object" && Array.isArray((key as { chatIds?: unknown }).chatIds);
      const moved = (list?: unknown[]) => list?.map(item => listed(item) ? { ...item, chatIds: [...new Set(item.chatIds.map(rename))] } : item);
      if (hook.chatId === oldId || Array.isArray(hook.chatIds) && hook.chatIds.includes(oldId) || [...keys ?? [], ...routes ?? []].some(item => listed(item) && item.chatIds.includes(oldId))) this.setSetting("telegram.notification_hook",
        JSON.stringify({ ...hook, chatId: rename(hook.chatId), ...(Array.isArray(hook.chatIds) ? { chatIds: [...new Set(hook.chatIds.map(rename))] } : {}),
          ...(keys ? { keys: moved(keys) } : {}), ...(routes ? { routes: moved(routes) } : {}) }));
      this.db.exec("RELEASE telegram_group_migration");
    } catch (error) { this.db.exec("ROLLBACK TO telegram_group_migration; RELEASE telegram_group_migration"); throw error; }
  }

  importHistory(conversationId: string, entries: HistoryEntry[]): number {
    if (!this.getConversation(conversationId)) throw new Error("Чат не найден");
    const normalized = entries.map(e => {
      if (!e.sourceId || !e.author || typeof e.text !== "string" || !["inbound", "outbound"].includes(e.direction) || !/^\d{4}-\d{2}-\d{2}(T.*)?$/.test(e.date) || !Number.isFinite(Date.parse(e.date))) throw new Error("Проверьте историю: нужны дата, автор, текст и идентификатор источника");
      return { ...e, date: new Date(e.date).toISOString() };
    });
    this.db.exec("BEGIN IMMEDIATE");
    try {
      let count = 0;
      const insert = this.db.prepare("INSERT OR IGNORE INTO messages(id,conversation_id,channel,direction,text,external_id,created_at,author,imported) VALUES(?,?,'api',?,?,?,?,?,1)");
      for (const e of normalized) count += Number(insert.run(id(), conversationId, e.direction, e.text, `history:${conversationId}:${e.sourceId}`, e.date, e.author).changes);
      this.db.exec("COMMIT"); return count;
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  *importedMessages(conversationId: string): IterableIterator<Message> {
    for (const row of this.db.prepare("SELECT * FROM messages WHERE conversation_id=? AND imported=1 AND hidden=0 ORDER BY created_at,rowid").iterate(conversationId)) yield this.mapMessage(row);
  }

  *groupHistory(conversationId: string): IterableIterator<Message> {
    for (const row of this.db.prepare("SELECT * FROM messages WHERE conversation_id=? AND hidden=0 AND kind<>'notice' AND status IN ('completed','failed') ORDER BY created_at,rowid").iterate(conversationId)) yield this.mapMessage(row);
  }

  listConversations(): Conversation[] {
    return (this.db.prepare("SELECT * FROM conversations ORDER BY updated_at DESC").all() as Row[]).map((row) => this.mapConversation(row));
  }

  setConversationThread(conversationId: string, threadId: string | null): void {
    this.db.prepare("UPDATE conversations SET codex_thread_id = ?, updated_at = ? WHERE id = ?").run(threadId, nowIso(), conversationId);
  }

  clearConversationThread(conversationId: string): void {
    this.db.prepare("UPDATE conversations SET codex_thread_id = NULL, updated_at = ? WHERE id = ?").run(nowIso(), conversationId);
  }

  clearConversationThreads(): void {
    this.db.prepare("UPDATE conversations SET codex_thread_id = NULL, updated_at = ?").run(nowIso());
    // Account/provider routing also persists execution IDs. Clearing only the
    // public conversation reference silently resumes the old tool catalog.
    this.db.exec("DELETE FROM settings WHERE key GLOB 'codex.thread.*' OR key GLOB 'codex.threadOwner.*' OR key GLOB 'codex.threadCheckpoint.*'");
  }

  addMessage(input: {
    conversationId: string;
    channel: Channel;
    direction: "inbound" | "outbound";
    replyToId?: string;
    text: string;
    externalId?: string;
    kind?: "text" | "notice";
    author?: string;
    attachments?: Attachment[];
    story?: NewsStory;
    storyId?: string;
    context?: MessageContext;
    outcome?: string | null;
  }): Message {
    if (input.externalId) {
      const duplicate = this.db.prepare("SELECT * FROM messages WHERE channel = ? AND external_id = ?").get(input.channel, input.externalId) as Row | undefined;
      if (duplicate) return this.mapMessage(duplicate);
    }
    const message: Message = {
      id: id(),
      conversationId: input.conversationId,
      channel: input.channel,
      direction: input.direction,
      replyToId: input.replyToId ?? null,
      text: input.text,
      externalId: input.externalId ?? null,
      createdAt: nowIso(),
    };
    this.db.prepare(
      "INSERT INTO messages (id, conversation_id, channel, direction, reply_to_id, text, external_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(message.id, message.conversationId, message.channel, message.direction, message.replyToId, message.text, message.externalId, message.createdAt);
    this.db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(message.createdAt, message.conversationId);
    if (input.kind) this.db.prepare("UPDATE messages SET kind = ? WHERE id = ?").run(input.kind, message.id);
    if (input.author) this.db.prepare("UPDATE messages SET author = ? WHERE id = ?").run(input.author, message.id);
    if (input.attachments?.length) this.db.prepare("UPDATE messages SET attachments_json=? WHERE id=?").run(JSON.stringify(input.attachments),message.id);
    const storyId = input.story?.id ?? input.storyId;
    if (storyId) this.db.prepare("UPDATE messages SET story_id=?, story_json=? WHERE id=?").run(storyId, input.story ? JSON.stringify(input.story) : null, message.id);
    if (input.context) this.db.prepare("UPDATE messages SET context_json=? WHERE id=?").run(JSON.stringify(input.context), message.id);
    if (input.outcome) this.db.prepare("UPDATE messages SET outcome=? WHERE id=?").run(input.outcome, message.id);
    return { ...message, kind: input.kind ?? "text", status: "completed", attachments: input.attachments ?? [], ...input.story ? { story: input.story } : {}, ...storyId ? { storyId } : {}, ...input.context ? { context: input.context } : {}, ...input.outcome ? { outcome: input.outcome } : {} };
  }

  setMessageStatus(messageId: string, status: NonNullable<Message["status"]>, error?: string): void {
    this.db.prepare("UPDATE messages SET status = ?, error = ? WHERE id = ?").run(status, error ?? null, messageId);
  }

  interruptUnfinishedMessages(): void {
    this.db.prepare("UPDATE messages SET status = 'failed', error = ? WHERE status IN ('queued','running')")
      .run("OpenStrudel перезапустился. Проверьте результат перед повторной отправкой.");
  }

  findMessageByExternal(channel: Channel, externalId: string): Message | null {
    const row = this.db.prepare("SELECT * FROM messages WHERE channel = ? AND external_id = ?").get(channel, externalId) as Row | undefined;
    return row ? this.mapMessage(row) : null;
  }

  findReplyTo(messageId: string): Message | null {
    const row = this.db.prepare("SELECT * FROM messages WHERE reply_to_id = ? AND direction = 'outbound' ORDER BY created_at DESC LIMIT 1").get(messageId) as Row | undefined;
    return row ? this.mapMessage(row) : null;
  }

  getMessage(conversationId: string, messageId: string): Message | null {
    const row = this.db.prepare("SELECT * FROM messages WHERE conversation_id=? AND id=? AND hidden=0").get(conversationId, messageId) as Row | undefined;
    return row ? this.mapMessage(row) : null;
  }

  listMessages(conversationId: string, limit = 50): Message[] {
    const rows = this.db.prepare("SELECT * FROM messages WHERE conversation_id = ? AND hidden=0 ORDER BY created_at DESC, rowid DESC LIMIT ?").all(conversationId, limit) as Row[];
    return rows.reverse().map((row) => this.mapMessage(row));
  }

  /** Advance consumed context monotonically, even when waiting input is reordered. */
  advanceContextCheckpoint(conversationId: string, messageId: string) {
    const key = "context.checkpoint." + conversationId;
    // Reordering waiting input must not make already consumed group context new again.
    const newer = this.db.prepare(`SELECT 1 FROM messages WHERE id=? AND conversation_id=?
      AND rowid > COALESCE((SELECT rowid FROM messages WHERE id=? AND conversation_id=?),0)`)
      .get(messageId, conversationId, this.getSetting(key), conversationId);
    if (newer) this.setSetting(key, messageId);
  }

  /** Bounded context before this request, never later queued input. */
  contextMessages(conversationId: string, beforeId: string, pendingOnly: boolean): Message[] {
    const checkpoint = pendingOnly ? this.getSetting("context.checkpoint." + conversationId) : null;
    // A thread holds its own turns, not what a notification key delivered into the chat meanwhile (a report draft):
    // that comes once as context too, or the next question about it is answered about something else.
    // So does a shown result of a correspondence run, which ran in a session of its own, and an exchange the ask lane
    // answered on a thread of its own (ask.ts): its answer is recorded as a notice of this kind, and its question comes with it.
    const rows = this.db.prepare(`SELECT * FROM messages WHERE conversation_id=?
      AND hidden=0 AND imported=0 AND (status='completed' OR (context_only=1 AND status='failed')) AND kind<>'notice'
      ${pendingOnly ? `AND (context_only=1 OR (direction='outbound' AND (external_id LIKE 'notification:%'
        OR EXISTS (SELECT 1 FROM messages run WHERE run.id=messages.reply_to_id AND run.external_id LIKE 'correspondence:%')))
        OR EXISTS (SELECT 1 FROM messages answer WHERE answer.reply_to_id=messages.id AND answer.external_id LIKE 'notification:ask:%'))` : ""}
      AND rowid < (SELECT rowid FROM messages WHERE id=? AND conversation_id=?)
      AND rowid > COALESCE((SELECT rowid FROM messages WHERE id=? AND conversation_id=?),0)
      ORDER BY rowid DESC LIMIT 51`).all(conversationId, beforeId, conversationId, checkpoint, conversationId) as Row[];
    return rows.reverse().map(row => this.mapMessage(row));
  }

  /** Keyset pagination: identical timestamps are disambiguated by SQLite's rowid. */
  messagePage(conversationId: string, query: URLSearchParams) {
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(query.get("limit")) || 50)));
    const before = query.get("before"), after = query.get("after");
    if (before && after) throw new Error("Выберите одно направление истории");
    const cursor = before || after;
    const edge = cursor ? this.db.prepare("SELECT rowid,created_at FROM messages WHERE id=? AND conversation_id=? AND hidden=0").get(cursor, conversationId) as Row | undefined : undefined;
    if (cursor && !edge) throw new Error("История изменилась. Откройте чат заново.");
    const direction = after ? "ASC" : "DESC";
    const rows = this.db.prepare(`SELECT * FROM messages WHERE conversation_id=? AND hidden=0
      ${edge ? `AND (created_at,rowid) ${after ? ">" : "<"} (?,?)` : ""}
      ORDER BY created_at ${direction},rowid ${direction} LIMIT ?`)
      .all(conversationId, ...(edge ? [String(edge.created_at), Number(edge.rowid)] : []), limit + 1) as Row[];
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    if (!after) page.reverse();
    // Pending rows may finish after they scroll out of the latest page.
    const watch = [...new Set((query.get("watch") ?? "").split(",").filter(Boolean))].slice(0, 200);
    const updates = watch.length ? (this.db.prepare(`SELECT * FROM messages WHERE conversation_id=? AND hidden=0 AND id IN (${watch.map(() => "?").join(",")})`).all(conversationId, ...watch) as Row[]).map(row => this.mapMessage(row)) : [];
    return { messages: page.map(row => this.mapMessage(row)), updates, pagination: {
      olderCursor: !after && hasMore ? String(page[0]!.id) : null,
      newerCursor: page.length ? String(page.at(-1)!.id) : after ?? null,
      hasMore: after ? hasMore : false,
    } };
  }

  /** One display timeline; each request keeps its original conversation, tools and audience. */
  employeeMessagePage(profileId: string | null, query: URLSearchParams) {
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(query.get("limit")) || 50)));
    const before = query.get("before"), after = query.get("after");
    if (before && after) throw new Error("Выберите одно направление истории");
    const scope = "FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.profile_id IS ?";
    const visible = `m.hidden=0 AND m.context_only=0 AND ${employeeCopy} AND NOT EXISTS (
      SELECT 1 FROM messages reply WHERE reply.reply_to_id=m.id AND reply.hidden=1 AND TRIM(reply.text, char(32,9,10,13))='NO_REPLY'
    )`;
    // A pending request may disappear after NO_REPLY. Its cursor must still advance.
    const cursor = before || after;
    const edge = cursor ? this.db.prepare(`SELECT m.rowid,m.created_at ${scope} AND m.id=?`).get(profileId, cursor) as Row | undefined : undefined;
    if (cursor && !edge) throw new Error("История изменилась. Откройте чат заново.");
    const direction = after ? "ASC" : "DESC";
    const rows = this.db.prepare(`SELECT m.* ${scope} AND ${visible}
      ${edge ? `AND (m.created_at,m.rowid) ${after ? ">" : "<"} (?,?)` : ""}
      ORDER BY m.created_at ${direction},m.rowid ${direction} LIMIT ?`)
      .all(profileId, ...(edge ? [String(edge.created_at), Number(edge.rowid)] : []), limit + 1) as Row[];
    const hasMore = rows.length > limit, page = rows.slice(0, limit);
    if (!after) page.reverse();
    const watch = [...new Set((query.get("watch") ?? "").split(",").filter(Boolean))].slice(0, 200);
    const updates = watch.length ? this.db.prepare(`SELECT m.* ${scope} AND ${visible} AND m.id IN (${watch.map(() => "?").join(",")})`).all(profileId, ...watch) as Row[] : [];
    const present = new Set(updates.map(r => String(r.id)));
    return {
      messages: page.map(row => this.timelineMessage(row)), updates: updates.map(row => this.timelineMessage(row)),
      removedIds: watch.filter(id => !present.has(id)),
      pagination: {
        olderCursor: !after && hasMore ? String(page[0]!.id) : null,
        newerCursor: page.length ? String(page.at(-1)!.id) : after ?? null,
        hasMore: after ? hasMore : false,
      },
    };
  }

  private timelineMessage(row: Row): Message {
    const message = this.mapMessage(row), conversation = this.getConversation(message.conversationId)!;
    if (message.imported || conversation.externalId?.startsWith("import::")) {
      return { ...message, origin: { channel: "archive", title: conversation.title ?? "" } };
    }
    if (message.channel !== "telegram") return { ...message, origin: { channel: "api", title: "" } };
    const inbound = message.replyToId ? this.db.prepare("SELECT external_id FROM messages WHERE id=? AND conversation_id=?").get(message.replyToId, message.conversationId) : undefined;
    const external = message.direction === "inbound" ? message.externalId : inbound?.external_id
      ?? (/^-?\d+:send:/.test(message.externalId ?? "") ? message.externalId : undefined);
    const chatId = String(external ?? conversation.externalId ?? "").split(/:|::/)[0]!;
    const chat = this.getTelegramChat(chatId);
    const current = chat?.conversationId === conversation.id && chat.profileId === (conversation.profileId ?? null);
    const origin: NonNullable<Message["origin"]> = {
      channel: "telegram", title: current ? chat.title : conversation.title ?? "Telegram", chatId,
      canReply: Boolean(current && chat.enabled !== false && this.getSetting("telegram.paused." + chatId) !== "true" && message.direction === "inbound"),
    };
    let telegramMessageId = message.direction === "inbound" ? String(external ?? "").split(":")[1] : undefined;
    const prefix = `${chatId}:reply:${message.id}:`;
    const deliveries = message.direction === "outbound" && this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='telegram_outbox'").get()
      ? this.db.prepare("SELECT key,status,message_id,error,payload FROM telegram_outbox WHERE key>=? AND key<? ORDER BY key").all(prefix, prefix + "\uffff") as Row[] : [];
    // Replies from before delivery tracking, or saved just before a crash, have no
    // record. Nothing is known about them, so no state is shown.
    if (deliveries.length) {
      const uncertain = deliveries.find(r => r.status === "unknown"), rejected = deliveries.find(r => r.status === "not_sent");
      // Every attachment has its own receipt: a file, or a photo in an album.
      const pending = deliveries.some(r => r.status === "pending" || r.status === "sending") || message.status === "running"
        || (message.attachments ?? []).some(file => !deliveries.some(r => r.key === prefix + "file:" + file.id
          || String(r.key).startsWith(prefix + "album:") && JSON.parse(String(r.payload)).fileId === file.id));
      message.delivery = uncertain ? { state: "unknown", error: String(uncertain.error ?? "") }
        : message.status === "failed" || rejected ? { state: deliveries.some(r => r.status === "delivered") ? "unknown" : "not_sent", error: String(rejected?.error ?? message.error ?? "") }
        : pending ? { state: "pending" } : { state: "delivered" };
      telegramMessageId = deliveries.find(r => r.message_id)?.message_id as string | undefined;
    }
    if (/^-100\d+$/.test(chatId) && /^\d+$/.test(telegramMessageId ?? "")) origin.url = `https://t.me/c/${chatId.slice(4)}/${telegramMessageId}`;
    return { ...message, origin };
  }

  createProfile(input: { name?: string; defaultName?: string; instructions?: string; capabilities?: string[]; provider?: string; model?: string; serviceTier?: string; tokenLimit?: number; domain?: EmployeeProfile["domain"]; purpose?: string; appearance?: AgentAppearance }): EmployeeProfile {
    const base = input.name?.trim() || input.defaultName?.trim() || "New assistant";
    if (base.length > 80) throw new Error("Слишком длинное имя");
    let name = base;
    if (!input.name?.trim()) {
      for (let n = 2; this.getProfile(name); n++) {
        const suffix = ` ${n}`;
        name = base.slice(0, 80 - suffix.length) + suffix;
      }
    }
    if (this.getProfile(name)) throw new Error("Сотрудник с таким именем уже есть");
    if (input.domain && !["personal", "work"].includes(input.domain)) throw new Error("Выберите личного или рабочего сотрудника");
    if ((input.purpose?.length ?? 0) > 240) throw new Error("Опишите роль короче");
    const profile: EmployeeProfile = {
      id: id(),
      name,
      instructions: input.instructions?.trim() ?? "",
      capabilities: input.capabilities ?? [],
      provider: input.provider ?? null,
      model: input.model ?? null,
      serviceTier: input.serviceTier ?? null,
      tokenLimit: input.tokenLimit ?? null,
      createdAt: nowIso(),
      domain: input.domain ?? "personal",
      purpose: input.purpose?.trim() ?? "",
    };
    profile.appearance = input.appearance === undefined ? defaultAppearance(profile.id) : parseAppearance(input.appearance);
    this.db.prepare("INSERT INTO employee_profiles (id, name, instructions, capabilities_json, model, token_limit, created_at, domain, purpose, appearance_json, service_tier, provider) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      profile.id,
      profile.name,
      profile.instructions,
      JSON.stringify(profile.capabilities),
      profile.model,
      profile.tokenLimit,
      profile.createdAt,
      profile.domain!,
      profile.purpose!,
      JSON.stringify(profile.appearance),
      profile.serviceTier ?? null,
      profile.provider ?? null,
    );
    // Existing agents keep their explicitly shared legacy workspace. New agents
    // start with separate files and sandbox permissions from the first turn.
    this.setSetting("employee.context." + profile.id, "agent-" + profile.id.replaceAll("-", ""));
    return profile;
  }

  listProfiles(): EmployeeProfile[] {
    // The preview and its time come from one message: the employee's latest answer in any of its chats.
    const rows = this.db.prepare(`SELECT p.*, substr(m.text,1,240) AS preview, m.created_at AS preview_at, m.outcome AS outcome, EXISTS (
      SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE c.profile_id=p.id AND m.story_id IS NOT NULL AND m.hidden=0
    ) AS news FROM employee_profiles p LEFT JOIN messages m ON m.rowid=(
      SELECT m.rowid FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE c.profile_id=p.id AND m.direction='outbound' AND m.kind='text' AND m.hidden=0 AND ${employeeCopy}
      ORDER BY m.created_at DESC,m.rowid DESC LIMIT 1
    ) ORDER BY p.name ASC`).all() as Row[];
    // An employee with stories is a reader the app lists under its feeds, before anyone opens it.
    return rows.map((row) => ({ ...this.mapProfile(row), previewAt: row.preview_at == null ? null : String(row.preview_at), outcome: row.outcome == null ? null : String(row.outcome), news: row.news === 1 }));
  }

  /** The employees as the app's team list shows them: each with whether a request of one of its chats is waiting or running now, the
   * earliest next run of its enabled recurring schedules, whether the latest finished run of one of them failed, and the first picture
   * of the answer its preview is taken from. These change with every run, so they stay out of listProfiles, whose rows also describe
   * a turn's helpers to its engine. A backup stands in for its main schedule: the later of their finished runs decides. */
  listTeam(): EmployeeProfile[] {
    const working = new Set((this.db.prepare(`SELECT DISTINCT c.profile_id AS profile FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE m.status IN ('queued','running') AND c.profile_id IS NOT NULL`).all() as Row[]).map(row => String(row.profile)));
    const next = new Map<string, string>(), latest = new Map<string, { profile: string; at: string; failed: boolean }>();
    if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schedule_runs'").get()) {
      const schedules = this.db.prepare(`SELECT c.profile_id AS profile, COALESCE(s.backup_of,s.id) AS main, s.cron, s.next_run_at AS next, r.status, r.scheduled_for AS at
        FROM schedules s JOIN conversations c ON c.id=s.conversation_id LEFT JOIN schedule_runs r ON r.id=(
          SELECT id FROM schedule_runs WHERE schedule_id=s.id AND status IN ('completed','quiet','failed','uncertain') ORDER BY scheduled_for DESC LIMIT 1
        ) WHERE s.enabled=1 AND c.profile_id IS NOT NULL`).all() as Row[];
      for (const row of schedules) {
        const profile = String(row.profile), main = String(row.main), soonest = next.get(profile), known = latest.get(main);
        if (!String(row.cron).startsWith("@once ") && (!soonest || String(row.next) < soonest)) next.set(profile, String(row.next));
        if (row.at != null && (!known || String(row.at) > known.at)) latest.set(main, { profile, at: String(row.at), failed: row.status === "failed" || row.status === "uncertain" });
      }
    }
    const failing = new Set([...latest.values()].filter(run => run.failed).map(run => run.profile));
    // The same message listProfiles previews: the employee's latest answer in any of its chats.
    const pictures = new Map((this.db.prepare(`SELECT p.id AS profile, (
        SELECT m.attachments_json FROM messages m JOIN conversations c ON c.id=m.conversation_id
        WHERE c.profile_id=p.id AND m.direction='outbound' AND m.kind='text' AND m.hidden=0 AND ${employeeCopy}
        ORDER BY m.created_at DESC,m.rowid DESC LIMIT 1
      ) AS files FROM employee_profiles p`).all() as Row[]).map(row =>
      [String(row.profile), (JSON.parse(String(row.files ?? "[]")) as Attachment[]).find(file => file.mimeType.startsWith("image/")) ?? null] as const));
    return this.listProfiles().map(profile => ({ ...profile, working: working.has(profile.id), nextRunAt: next.get(profile.id) ?? null, failing: failing.has(profile.id),
      previewImage: pictures.get(profile.id) ?? null }));
  }

  getProfile(profileIdOrName: string): EmployeeProfile | null {
    const row = this.db.prepare("SELECT * FROM employee_profiles WHERE id = ? OR name = ?").get(profileIdOrName, profileIdOrName) as Row | undefined;
    return row ? this.mapProfile(row) : null;
  }

  updateProfile(profileId: string, input: { name: string; instructions: string; purpose?: string; appearance?: AgentAppearance }): EmployeeProfile {
    const name = input.name.trim();
    const instructions = input.instructions.trim();
    if (!name || name.length > 80) throw new Error("Проверьте имя");
    if (input.purpose !== undefined && input.purpose.length > 240) throw new Error("Опишите роль короче");
    const named = this.getProfile(name);
    if (named && named.id !== profileId) throw new Error("Сотрудник с таким именем уже есть");
    const appearance = input.appearance === undefined ? undefined : parseAppearance(input.appearance);
    this.db.prepare("UPDATE employee_profiles SET name = ?, instructions = ? WHERE id = ?").run(name, instructions, profileId);
    // Its own app chat follows the name; Telegram chats keep the titles Telegram reports.
    this.db.prepare("UPDATE conversations SET title=? WHERE channel='api' AND external_id=?").run(name, `home::employee::${profileId}`);
    if (input.purpose !== undefined) {
      this.db.prepare("UPDATE employee_profiles SET purpose=? WHERE id=?").run(input.purpose.trim(),profileId);
    }
    if (appearance) this.db.prepare("UPDATE employee_profiles SET appearance_json=? WHERE id=?").run(JSON.stringify(appearance), profileId);
    const profile = this.getProfile(profileId);
    if (!profile) throw new Error(`employee not found: ${profileId}`);
    return profile;
  }

  wasTelegramUpdateProcessed(updateId: number): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM telegram_updates WHERE update_id = ?").get(updateId));
  }

  markTelegramUpdate(updateId: number): void {
    this.db.prepare("INSERT OR IGNORE INTO telegram_updates (update_id, received_at) VALUES (?, ?)").run(updateId, nowIso());
  }

  private mapConversation(row: Row): Conversation {
    return {
      id: String(row.id),
      channel: String(row.channel) as Channel,
      externalId: row.external_id == null ? null : String(row.external_id),
      title: row.title == null ? null : String(row.title),
      codexThreadId: row.codex_thread_id == null ? null : String(row.codex_thread_id),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      profileId: row.profile_id == null ? null : String(row.profile_id),
      ...(row.model_selection ? { modelSelection: JSON.parse(String(row.model_selection)) } : {}),
    };
  }

  private mapMessage(row: Row): Message {
    return {
      id: String(row.id),
      conversationId: String(row.conversation_id),
      channel: String(row.channel) as Channel,
      direction: String(row.direction) as Message["direction"],
      replyToId: row.reply_to_id == null ? null : String(row.reply_to_id),
      text: String(row.text),
      status: String(row.status ?? "completed") as Message["status"],
      error: row.error == null ? null : String(row.error),
      kind: String(row.kind ?? "text") as Message["kind"],
      author: row.author == null ? null : String(row.author),
      imported: row.imported === 1,
      attachments: JSON.parse(String(row.attachments_json ?? "[]")) as Attachment[],
      externalId: row.external_id == null ? null : String(row.external_id),
      createdAt: String(row.created_at),
      ...row.story_json ? { story: JSON.parse(String(row.story_json)) as NewsStory } : {},
      ...row.story_id ? { storyId: String(row.story_id) } : {},
      ...row.context_json ? { context: JSON.parse(String(row.context_json)) as MessageContext } : {},
      ...row.outcome ? { outcome: String(row.outcome) } : {},
    };
  }

  private mapProfile(row: Row): EmployeeProfile {
    return {
      appearance: row.appearance_json ? parseAppearance(JSON.parse(String(row.appearance_json))) : defaultAppearance(String(row.id)),
      id: String(row.id),
      name: String(row.name),
      instructions: String(row.instructions),
      capabilities: jsonArray(row.capabilities_json as string | null),
      provider: row.provider == null ? null : String(row.provider),
      model: row.model == null ? null : String(row.model),
      serviceTier: row.service_tier == null ? null : String(row.service_tier),
      ...(row.reasoning_effort == null ? {} : {reasoningEffort:String(row.reasoning_effort)}),
      tokenLimit: row.token_limit == null ? null : Number(row.token_limit),
      createdAt: String(row.created_at),
      preview: row.preview == null ? null : String(row.preview),
      domain: row.domain === "work" ? "work" : "personal",
      purpose: String(row.purpose ?? ""),
    };
  }
}
