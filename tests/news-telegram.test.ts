import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.js";
import { MessageService } from "../src/messages.js";
import { Scheduler } from "../src/scheduler.js";
import { employeeTools } from "../src/personality.js";
import { TelegramAdapter } from "../src/telegram.js";
import { newsFeed, newsStamp } from "../src/news.js";
import { buttonStory, dailyTelegramCap, draftReply, editionPost, fitAlbumCaption, newsBudgetToday, postButton, storyCard, TELEGRAM_DAILY_CAP_DEFAULT } from "../src/news-telegram.js";
import { saveOwnerTimezone } from "../src/timezone.js";
import { telegramText } from "../src/telegram-format.js";
import type { CodexEngine, NewsStory } from "../src/types.js";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const story = (changes: Record<string, unknown> = {}) => ({
  storyId: "voice-typing-free", edition: null, rank: null, section: "Инструменты", status: "Вышло",
  title: "Диктовка на Mac стала бесплатной и безлимитной", summary: "Приложение для заметок открыло диктовку в любом окне на Mac.\n\nЛимита слов нет, платный план для этого не нужен.",
  body: "Диктовка работает в любом приложении на Mac.", view: "Голосовой ввод становится частью рабочего инструмента, а не отдельной подпиской.",
  check: null, verification: "Прочитаны анонс и страница продукта.", eventAt: "2026-11-10T08:03:00Z", change: null,
  sources: [{ title: "анонс", url: "https://example.com/blog/voice-typing", role: "Первоисточник", publishedAt: null },
    { title: "The Example Times", url: "https://news.example.org/2026/voice", role: "Перепечатка", publishedAt: null }],
  telegram: "card", image: null, ...changes,
});

/** A News desk whose schedule delivers to the group -100, with every Telegram request recorded. */
function desk(at = "2026-11-10T09:00:00Z") {
  vi.useFakeTimers({ now: new Date(at), toFake: ["Date"] });
  const root = mkdtempSync(join(tmpdir(), "news-telegram-"));
  const store = new Store(join(root, "test.sqlite"));
  const engine = { run: async () => ({ threadId: "t", response: "", events: [] }) } as CodexEngine;
  const messages = new MessageService(store, engine, root);
  const telegram = new TelegramAdapter("1:fixture", store, messages); messages.telegram = telegram;
  const calls: Array<{ method: string; body: Record<string, any> }> = [];
  const refusing = new Set<string>();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: unknown }) => {
    const method = String(url).split("/").at(-1)!;
    const body = typeof init?.body === "string" ? JSON.parse(init.body)
      : init?.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === "string" ? v : `[file:${(v as File).type}]`]))
      : {};
    calls.push({ method, body });
    if (refusing.has(method)) return Response.json({ ok: false, error_code: 400, description: "Bad Request: unsupported" }, { status: 400 });
    if (method === "sendMediaGroup") {
      const media = JSON.parse(String(body.media ?? "[]")) as unknown[];
      return Response.json({ ok: true, result: media.map((_, i) => ({ message_id: 100 + calls.length + i, media_group_id: "mg-1" })) });
    }
    return Response.json({ ok: true, result: { message_id: 100 + calls.length } });
  }));
  saveOwnerTimezone(store, "Europe/Moscow");
  const profile = store.createProfile({ name: "News", instructions: "Редактор новостей." });
  const conversation = store.profileConversation(profile.id);
  store.linkTelegramChat({ chatId: "-100", title: "Reader group", allowedSenders: [] });
  store.bindTelegramChat("-100", profile.id);
  const tools = (scheduled = true) => employeeTools(store, engine, messages.interactions, { profile, conversationId: conversation.id, messageId: "turn", channel: "api",
    scheduled, byOwner: !scheduled, ...scheduled ? { scheduleTelegramChatId: "-100" } : {}, telegram, files: messages.files, scope: messages.contextFor(conversation.id) });
  const publish = (changes: Record<string, unknown> = {}) => tools().call("publish_story", story(changes)) as Promise<{ messageId: string; telegram: Record<string, unknown> | null }>;
  const close = async () => { telegram.stop(); await messages.close(); store.close(); rmSync(root, { recursive: true, force: true }); };
  return { root, store, messages, profile, conversation, tools, publish, calls, refusing, close };
}

describe("News in Telegram", () => {
  it("writes a story's post itself and sends it once, silently, with no link preview box or Post button", async () => {
    const { publish, tools, calls, close } = desk();
    try {
      const first = await publish();
      expect(first.telegram).toEqual({ sent: true, kind: "card", telegramMessageId: "101" });
      expect(calls.map(call => call.method)).toEqual(["sendMessage"]);
      const { text, entities, link_preview_options, disable_notification, chat_id, reply_markup } = calls[0]!.body;
      expect(chat_id).toBe("-100");
      expect(text.split("\n\n")).toEqual(["Диктовка на Mac стала бесплатной и безлимитной", "Приложение для заметок открыло диктовку в любом окне на Mac.",
        "Лимита слов нет, платный план для этого не нужен.", "→ Взгляд: Голосовой ввод становится частью рабочего инструмента, а не отдельной подпиской.",
        expect.stringMatching(/^анонс · The Example Times · 10 ноября.+11:03$/)]);
      expect(entities).toContainEqual({ type: "bold", offset: 0, length: "Диктовка на Mac стала бесплатной и безлимитной".length });
      expect(entities.filter((e: { type: string }) => e.type === "text_link").map((e: { url: string }) => e.url)).toEqual(["https://example.com/blog/voice-typing", "https://news.example.org/2026/voice"]);
      expect(link_preview_options).toEqual({ is_disabled: true });
      expect(reply_markup).toBeUndefined();
      expect(disable_notification).toBe(true);
      // The same call again, as after an unknown result, publishes and sends nothing more.
      expect((await publish()).telegram).toMatchObject({ sent: false, already: expect.any(String) });
      expect(calls).toHaveLength(1);
      expect(await tools().call("read_news", {})).toMatch(/^voice-typing-free \| .+ \| Telegram 2026-11-10T09:00Z \| /);
      // A story kept for the app and the edition never reaches the chat.
      expect((await publish({ storyId: "edition-only", telegram: null, sources: [story().sources[1]] })).telegram).toBeNull();
      expect(calls).toHaveLength(1);
      expect(await tools().call("read_news", {})).toMatch(/^edition-only \| .+ \| not in Telegram \| /m);
    } finally { await close(); }
  });

  it("puts a story's picture on top of its post, and sends the post as text when Telegram cannot take the picture", async () => {
    const { publish, calls, refusing, close } = desk();
    try {
      const chart = "https://example.com/charts/remote-work.png?v=2&size=large";
      const shown = await publish({ image: chart });
      expect(shown.telegram).toEqual({ sent: true, kind: "card", telegramMessageId: "101" });
      expect(calls.map(call => call.method)).toEqual(["sendRichMessage"]);
      expect(calls[0]!.body.disable_notification).toBe(true);
      const html = calls[0]!.body.rich_message.html as string;
      expect(html.startsWith('<img src="https://example.com/charts/remote-work.png?v=2&amp;size=large"/><p><b>Диктовка на Mac стала бесплатной и безлимитной</b></p><p>Приложение для заметок открыло диктовку в любом окне на Mac.</p>')).toBe(true);
      expect(html).toContain('<p>→ <b>Взгляд:</b> Голосовой ввод становится частью рабочего инструмента, а не отдельной подпиской.</p><p><a href="https://example.com/blog/voice-typing">анонс</a> · <a href="https://news.example.org/2026/voice">The Example Times</a> · 10 ноября');
      // A development still answers under that post.
      const update = await publish({ image: chart, status: "Обновление", change: "Вышла версия для Windows." });
      expect(update.telegram).toMatchObject({ sent: true, kind: "update" });
      expect(calls[1]!.method).toBe("sendMessage");
      expect(calls[1]!.body.reply_parameters).toMatchObject({ message_id: 101 });
      // A picture Telegram cannot fetch costs the picture, not the post, and never falls back to a boxed link preview.
      refusing.add("sendRichMessage");
      const plain = await publish({ storyId: "broken-picture", image: "https://example.com/missing.png", sources: [{ title: "анонс", url: "https://example.com/blog/other", role: "Первоисточник", publishedAt: null }] });
      expect(plain.telegram).toMatchObject({ sent: true, kind: "card" });
      expect(calls.slice(2).map(call => call.method)).toEqual(["sendRichMessage", "sendMessage"]);
      expect(calls[3]!.body.link_preview_options).toEqual({ is_disabled: true });
      // Only a real https JPG/PNG/WebP link is accepted (Telegram rejects AVIF/SVG/video in rich messages).
      await expect(publish({ storyId: "bad-picture", image: "http://example.com/a.png" })).rejects.toThrow(/https/);
      await expect(publish({ storyId: "bad-picture", image: "график" })).rejects.toThrow(/картинк/);
      await expect(publish({ storyId: "bad-picture", image: "https://example.com/hero.avif" })).rejects.toThrow(/AVIF/);
      await expect(publish({ storyId: "bad-picture", image: "https://example.com/demo.mp4" })).rejects.toThrow(/AVIF/);
      // Telegram refuses a picture from its own file storage, so the editor is told to take it from the source's page.
      await expect(publish({ storyId: "bad-picture", image: "https://cdn1.telesco.pe/file/abc.jpg" })).rejects.toThrow(/источника/);
    } finally { await close(); }
  });

  it("sends a development as a reply under the story's first post and refuses the same event under a second name", async () => {
    const { publish, calls, close } = desk();
    try {
      await publish();
      const update = await publish({ status: "Обновление", change: "Вышла версия для Windows, тоже без лимита." });
      expect(update.telegram).toEqual({ sent: true, kind: "update", telegramMessageId: "102" });
      expect(calls[1]!.body).toMatchObject({ reply_parameters: { message_id: 101, allow_sending_without_reply: true }, disable_notification: true, link_preview_options: { is_disabled: true } });
      expect(calls[1]!.body.text).toMatch(/^↻ Обновление\n\nВышла версия для Windows, тоже без лимита\.\n\nанонс · /);
      // Another storyId for the page that already went out stays in the app and says which story to develop.
      const twin = await publish({ storyId: "free-dictation-again", title: "Диктовку сделали бесплатной" });
      expect(twin.telegram).toMatchObject({ sent: false, sameSourceAs: "voice-typing-free" });
      expect(calls).toHaveLength(2);
      const other = await publish({ storyId: "another-event", sources: [{ title: "анонс", url: "https://example.com/blog/another", role: "Первоисточник", publishedAt: null }] });
      expect(other.telegram).toMatchObject({ sent: true, kind: "card" });
    } finally { await close(); }
  });

  it("keeps sound for the day's first two must-know stories, in the owner's daytime", async () => {
    const day = desk("2026-11-10T09:00:00Z");
    const alert = (publish: typeof day.publish, n: number) => publish({ storyId: `alert-${n}`, telegram: "alert", sources: [{ title: "анонс", url: `https://example.com/alert-${n}`, role: "Первоисточник", publishedAt: null }] });
    try {
      expect((await alert(day.publish, 1)).telegram).toMatchObject({ sent: true, kind: "alert" });
      expect((await alert(day.publish, 2)).telegram).toMatchObject({ sent: true, kind: "alert" });
      expect((await alert(day.publish, 3)).telegram).toMatchObject({ sent: true, kind: "card" });
      expect(day.calls.map(call => call.body.disable_notification)).toEqual([undefined, undefined, true]);
    } finally { await day.close(); }
    // 23:30 in Moscow: the story goes out, without sound.
    const night = desk("2026-11-10T20:30:00Z");
    try {
      expect((await alert(night.publish, 1)).telegram).toMatchObject({ sent: true, kind: "card" });
      expect(night.calls[0]!.body.disable_notification).toBe(true);
    } finally { await night.close(); }
  });

  it("keeps the story published when Telegram refuses its post, and does not try again", async () => {
    const { publish, tools, store, conversation, calls, refusing, close } = desk();
    try {
      refusing.add("sendMessage");
      const refused = await publish();
      expect(refused.telegram).toMatchObject({ sent: false, reason: expect.stringMatching(/refused/) });
      expect(newsFeed(store, conversation.id).messages.map(m => m.story?.id)).toEqual(["voice-typing-free"]);
      expect(await tools().call("read_news", {})).toMatch(/ \| not in Telegram \| /);
      refusing.clear();
      expect((await publish({ status: "Обновление", change: "Новая цена." })).telegram).toMatchObject({ sent: false, reason: expect.stringMatching(/refused/) });
      expect(calls).toHaveLength(1);
    } finally { await close(); }
  });

  it("shows the editor what readers left on a story's post, and nothing about other messages", async () => {
    const { store, messages, publish, tools, close } = desk();
    try {
      await publish();
      await publish({ status: "Обновление", change: "Вышла версия для Windows." });
      const telegram = messages.telegram!;
      const react = (id: number, message: number, user: { id: number; first_name: string; is_bot?: boolean }, ...emoji: string[]) =>
        telegram.processUpdate({ update_id: id, message_reaction: { chat: { id: -100 }, message_id: message, user, new_reaction: emoji.map(e => ({ type: "emoji", emoji: e })) } });
      await react(1, 101, { id: 7, first_name: "Ann" }, "🔥");
      // A reaction to the reply that carried a development belongs to the same story.
      await react(2, 102, { id: 8, first_name: "Ben" }, "👎");
      await react(3, 999, { id: 7, first_name: "Ann" }, "👍");
      await react(4, 101, { id: 9, first_name: "Helper", is_bot: true }, "👍");
      expect(await tools().call("read_news", {})).toMatch(/^voice-typing-free \| .+ \| https:\/\/example\.com\/blog\/voice-typing \| 🔥 Ann · 👎 Ben$/);
      expect(await tools().call("read_news", { storyId: "voice-typing-free" })).toMatchObject({ reactions: "🔥 Ann · 👎 Ben" });
      // A changed mind replaces the reaction; a removed one leaves nothing.
      await react(5, 101, { id: 7, first_name: "Ann" }, "🤔");
      await react(6, 102, { id: 8, first_name: "Ben" });
      expect(await tools().call("read_news", {})).toMatch(/ \| 🤔 Ann$/);
    } finally { await close(); }
  });

  it("treats story text as plain text whatever characters it holds", () => {
    const title = "Модель *v2_beta* [почти](x) готова: 1. быстрее #всех & <дешевле> — на 30%!";
    const [post] = telegramText(storyCard({ ...story(), id: "x", title, summary: "- не список\n\n> не цитата `и не код`", view: null } as unknown as NewsStory, "Europe/Moscow"));
    expect(post!.text.split("\n\n").slice(0, 3)).toEqual([title, "- не список", "> не цитата `и не код`"]);
    expect(post!.entities.filter(e => e.type !== "text_link")).toEqual([{ type: "bold", offset: 0, length: title.length }]);
    // A line that begins like a heading, a list or a rule stays a line of text, and ordinary punctuation is left alone,
    // so the copy the Home keeps reads as the post does.
    const lines = "1. первый пункт\n\n# не заголовок\n\n+ не список\n\n=== не черта\n\n2026) год\n\nFable 5.2 стоит $8/$40 (на 20% дешевле) — это не всё!";
    const card = storyCard({ ...story(), id: "y", title: "Fable 5.2: цена ниже на 20%", summary: lines, view: null } as unknown as NewsStory, "Europe/Moscow");
    expect(card).toContain("**Fable 5.2: цена ниже на 20%**");
    expect(card).toContain("Fable 5.2 стоит $8/$40 (на 20% дешевле) — это не всё!");
    const [rendered] = telegramText(card);
    expect(rendered!.text.split("\n\n").slice(1, 7)).toEqual(lines.split("\n\n"));
    expect(rendered!.entities.filter(e => e.type !== "text_link")).toEqual([{ type: "bold", offset: 0, length: "Fable 5.2: цена ниже на 20%".length }]);
  });

  it("sends today's edition once as one rich message: the lead in full, the rest under their sections", async () => {
    const { publish, tools, calls, close } = desk("2026-11-10T03:50:00Z");
    try {
      const kept = (id: string, title: string, section: string) => publish({ storyId: id, title, section, telegram: null,
        sources: [{ title: "анонс", url: `https://example.com/${id}`, role: "Первоисточник", publishedAt: null }] });
      await kept("lead-one", "Первая главная история <дня> & её цена", "Модели");
      await kept("lead-two", "Вторая главная история", "Деньги");
      await kept("tool-a", "Инструмент А научился новому", "Инструменты");
      await kept("money-a", "Сделка на миллиард", "Деньги");
      await kept("tool-b", "Инструмент Б подешевел", "Инструменты");
      const selection = { edition: "2026-11-10", storyIds: ["lead-one", "lead-two", "tool-a", "money-a", "tool-b"], title: "AI-дайджест", intro: "Вчера в радаре было две карточки. Ниже только новое.", top: 2 };
      const sent = await tools().call("publish_edition", selection) as { telegram: Record<string, unknown> };
      expect(sent.telegram).toEqual({ sent: true, kind: "edition", telegramMessageId: "101" });
      expect(calls.map(call => call.method)).toEqual(["sendRichMessage"]);
      expect(calls[0]!.body.disable_notification).toBeUndefined();
      const html = calls[0]!.body.rich_message.html as string;
      expect(html.startsWith("<h1>AI-дайджест · вторник, 10 ноября</h1><p>Вчера в радаре было две карточки. Ниже только новое.</p><h2>Главное</h2><h3>1. Первая главная история &lt;дня&gt; &amp; её цена</h3>")).toBe(true);
      // A lead story is its headline, what happened and why it matters; a story under a section opens to its whole account.
      expect(html).toContain('<h3>2. Вторая главная история</h3><p>Приложение для заметок открыло диктовку в любом окне на Mac.</p><p>→ Голосовой ввод');
      expect(html).toContain('<details><summary>4. Сделка на миллиард</summary><p>Приложение для заметок открыло диктовку в любом окне на Mac.</p><p>Лимита слов нет, платный план для этого не нужен.</p><p>→ Голосовой ввод');
      expect(html).toContain('<p><a href="https://example.com/lead-two">анонс</a></p>');
      // Sections come in the order of their first story; the numbers are the edition's ranks.
      expect([...html.matchAll(/<h2>([^<]+)<\/h2>|<summary>([^<]+)<\/summary>/g)].map(m => m[1] ?? m[2]))
        .toEqual(["Главное", "Инструменты", "3. Инструмент А научился новому", "5. Инструмент Б подешевел", "Деньги", "4. Сделка на миллиард"]);
      expect(html.endsWith("<footer>Это всё на сегодня · 5 историй</footer>")).toBe(true);
      // A revised selection changes the app and sends nothing more.
      const again = await tools().call("publish_edition", { ...selection, storyIds: ["lead-two", "lead-one"] }) as { telegram: Record<string, unknown> };
      expect(again.telegram).toMatchObject({ sent: false, already: expect.any(String) });
      expect(calls).toHaveLength(1);
    } finally { await close(); }
  });

  it("sends the edition as ordinary text when Telegram refuses the rich message, and never an edition of another day", async () => {
    const { publish, tools, calls, refusing, close } = desk("2026-11-10T03:50:00Z");
    try {
      await publish({ telegram: null });
      refusing.add("sendRichMessage");
      const yesterday = await tools().call("publish_edition", { edition: "2026-11-09", storyIds: ["voice-typing-free"], title: null, intro: null, top: null }) as { telegram: Record<string, unknown> };
      expect(yesterday.telegram).toMatchObject({ sent: false });
      expect(calls).toHaveLength(0);
      const today = await tools().call("publish_edition", { edition: "2026-11-10", storyIds: ["voice-typing-free"], title: null, intro: null, top: null }) as { telegram: Record<string, unknown> };
      expect(today.telegram).toMatchObject({ sent: true, kind: "edition", telegramMessageId: "102" });
      expect(calls.map(call => call.method)).toEqual(["sendRichMessage", "sendMessage"]);
      expect(calls[1]!.body.text).toMatch(/^News · вторник, 10 ноября\n\nГлавное\n\n1\. Диктовка на Mac стала бесплатной и безлимитной\n\n/);
      expect(calls[1]!.body.text).toMatch(/Это всё на сегодня · 1 история$/);
    } finally { await close(); }
  });

  it("fits a long day into one rich message without dropping a story", () => {
    const long = "Очень длинное предложение о событии. ".repeat(8).trim();
    const stories = Array.from({ length: 60 }, (_, n) => ({ ...story(), id: `story-${n}`, title: `История номер ${n} о важном событии дня`, summary: `${long}\n\n${long}`, section: `Раздел ${n % 6}` })) as unknown as NewsStory[];
    const post = editionPost({ edition: "2026-11-10", storyIds: stories.map(s => s.id) }, stories, "News", "Europe/Moscow");
    expect(post.html.length).toBeLessThanOrEqual(30_000);
    for (const item of stories) expect(post.html).toContain(item.title);
    // The lead keeps what happened and why it matters even on the longest day.
    expect(post.html).toContain(`<h3>1. История номер 0 о важном событии дня</h3><p>${long}</p><p>→ `);
  });

  it("tells the reader's app whether the desk is working", async () => {
    const { store, messages, conversation, publish, close } = desk();
    try {
      await publish({ telegram: null });
      expect(newsFeed(store, conversation.id).status).toBeUndefined();
      const scheduler = new Scheduler(store, messages);
      const radar = scheduler.save({ conversationId: conversation.id, name: "Radar", prompt: "Check.", cron: "5 * * * *", timezone: "Europe/Moscow", enabled: true, telegramChatId: "-100", delivery: "telegram" });
      const run = (id: string, status: string, at: string, error: string | null = null) => store.db.prepare("INSERT INTO schedule_runs(id,schedule_id,conversation_id,scheduled_for,status,created_at,error) VALUES(?,?,?,?,?,?,?)")
        .run(id, radar.id, conversation.id, at, status, at, error);
      expect(newsFeed(store, conversation.id).status).toEqual({ running: false, checkedAt: null, failedAt: null, failure: null, nextRunAt: radar.nextRunAt });
      run("a", "quiet", "2026-11-10T07:05:00.000Z");
      const quiet = newsStamp(store, conversation.id);
      expect(newsFeed(store, conversation.id).status).toMatchObject({ checkedAt: "2026-11-10T07:05:00.000Z", failedAt: null });
      // A failure counts until a run succeeds again, and the app hears of each change.
      run("b", "failed", "2026-11-10T08:05:00.000Z", "Закончился недельный лимит.\nПодробности");
      expect(newsFeed(store, conversation.id).status).toMatchObject({ checkedAt: "2026-11-10T07:05:00.000Z", failedAt: "2026-11-10T08:05:00.000Z", failure: "Закончился недельный лимит. Подробности" });
      expect(newsStamp(store, conversation.id)).not.toBe(quiet);
      // Since when is the first failure after the last success; why is what the latest one said.
      run("b2", "failed", "2026-11-10T08:35:00.000Z", "Источники недоступны.");
      expect(newsFeed(store, conversation.id).status).toMatchObject({ failedAt: "2026-11-10T08:05:00.000Z", failure: "Источники недоступны." });
      run("c", "running", "2026-11-10T09:05:00.000Z");
      expect(newsFeed(store, conversation.id).status).toMatchObject({ running: true, failedAt: "2026-11-10T08:05:00.000Z" });
      store.db.prepare("UPDATE schedule_runs SET status='completed' WHERE id='c'").run();
      expect(newsFeed(store, conversation.id).status).toMatchObject({ running: false, checkedAt: "2026-11-10T09:05:00.000Z", failedAt: null, failure: null });
      // A paused desk has no next run.
      scheduler.save({ ...radar, enabled: false });
      expect(newsFeed(store, conversation.id).status).toMatchObject({ nextRunAt: null });
    } finally { await close(); }
  });

  it("sends an owner's request from the app to the chat the desk's schedules deliver to", async () => {
    const { store, messages, conversation, tools, calls, close } = desk();
    try {
      expect((await tools(false).call("publish_story", story()) as { telegram: Record<string, unknown> }).telegram).toMatchObject({ sent: false, reason: expect.stringMatching(/no Telegram chat/) });
      new Scheduler(store, messages).save({ conversationId: conversation.id, name: "Radar", prompt: "Check.", cron: "5 * * * *", timezone: "Europe/Moscow", enabled: true, telegramChatId: "-100", delivery: "telegram" });
      expect((await tools(false).call("publish_story", story({ status: "Обновление", change: "Уточнение." })) as { telegram: Record<string, unknown> }).telegram).toMatchObject({ sent: true, kind: "card" });
      expect(calls).toHaveLength(1);
    } finally { await close(); }
  });
});

it("parts a long text between paragraphs when it can", () => {
  const paragraph = "Слово ".repeat(100).trim();
  const chunks = telegramText(Array.from({ length: 20 }, () => paragraph).join("\n\n"));
  expect(chunks.length).toBeGreaterThan(1);
  for (const chunk of chunks) { expect(chunk.text.startsWith("Слово")).toBe(true); expect(chunk.text.endsWith("Слово")).toBe(true); }
  expect(chunks.map(chunk => chunk.text).join("\n\n")).toBe(Array.from({ length: 20 }, () => paragraph).join("\n\n"));
  // An entity that spans the break is kept on both sides of it.
  const code = telegramText("```\n" + Array.from({ length: 20 }, () => paragraph).join("\n\n") + "\n```");
  expect(code.length).toBeGreaterThan(1);
  for (const chunk of code) expect(chunk.entities).toEqual([{ type: "pre", offset: 0, length: chunk.text.length }]);
});

describe("story cards without Post button and legacy post callback", () => {
  it("omits the Post button from new story cards while keeping buttonStory valid for legacy callbacks", async () => {
    const { store, conversation, tools, calls } = desk();
    const published = await tools().call("publish_story", story()) as { messageId: string };
    const sent = calls.find(call => call.method === "sendMessage")!.body;
    expect(sent.reply_markup).toBeUndefined();
    const button = postButton(published.messageId);
    expect(Buffer.byteLength(button.callback_data)).toBeLessThanOrEqual(64);
    expect(buttonStory(store, button.callback_data, "-100")).toEqual({ conversationId: conversation.id, storyId: "voice-typing-free" });
    expect(published.messageId).toBe(button.callback_data.slice(3));
  });

  it("answers a legacy press only for a story the application posted to that chat", async () => {
    const { store, tools } = desk();
    const published = await tools().call("publish_story", story()) as { messageId: string };
    const data = postButton(published.messageId).callback_data;
    expect(buttonStory(store, data, "-200")).toBeNull();
    expect(buttonStory(store, "np:unknown", "-100")).toBeNull();
    expect(buttonStory(store, "card:0:1", "-100")).toBeNull();
  });

  it("answers a legacy press at once and puts the draft under the card, only for someone who may write in that chat", async () => {
    const { store, messages, publish, calls, close } = desk();
    try {
      const published = await publish();
      const card = calls.find(call => call.method === "sendMessage")!, cardId = 100 + calls.indexOf(card) + 1;
      const data = postButton(published.messageId).callback_data;
      const press = (id: number, from: number) => messages.telegram!.processUpdate({ update_id: id, callback_query: { id: "q" + id, from: { id: from }, data, message: { message_id: cardId, chat: { id: -100 } } } });
      await press(1, 9);
      expect(calls.at(-1)).toMatchObject({ method: "answerCallbackQuery", body: { callback_query_id: "q1", text: "Попросить пост может участник этого чата" } });
      expect(calls.filter(call => call.method === "sendMessage")).toHaveLength(1);
      store.db.prepare("UPDATE telegram_chats SET allowed_senders_json=? WHERE chat_id='-100'").run(JSON.stringify(["7"]));
      await press(2, 7);
      expect(calls.find(call => call.method === "answerCallbackQuery" && call.body.callback_query_id === "q2")!.body.text).toBe("Пишу черновик…");
      await vi.waitFor(() => expect(calls.some(call => call.method === "sendMessage" && call.body.reply_parameters?.message_id === cardId)).toBe(true));
      expect(calls.some(call => call.method === "editMessageReplyMarkup" || call.method === "editMessageText")).toBe(false);
    } finally { await close(); }
  });

  it("omits the Post button on picture cards and fallback text cards too", async () => {
    const { tools, calls, refusing } = desk();
    const chart = { image: "https://example.com/chart.png", sources: [{ title: "Report", url: "https://example.com/report", role: "Primary", publishedAt: null }] };
    await tools().call("publish_story", story({ storyId: "chart-story", ...chart }));
    const rich = calls.find(call => call.method === "sendRichMessage")!.body;
    expect(rich.reply_markup).toBeUndefined();
    expect(calls.some(call => call.method === "sendMessage")).toBe(false);
    refusing.add("sendRichMessage");
    await tools().call("publish_story", story({ storyId: "chart-two", ...chart, sources: [{ ...chart.sources[0]!, url: "https://example.com/second" }] }));
    const text = calls.find(call => call.method === "sendMessage")!.body;
    expect(text.reply_markup).toBeUndefined();
    expect(text.link_preview_options).toEqual({ is_disabled: true });
  });

  it("gives a development's reply no button", async () => {
    const { tools, calls } = desk();
    await tools().call("publish_story", story());
    await tools().call("publish_story", story({ change: "Dictation is now on Windows too.", status: "Update" }));
    const [, reply] = calls.filter(call => call.method === "sendMessage");
    expect(reply!.body.reply_markup).toBeUndefined();
  });

  it("writes the draft's reply as the post, the note after it, or one line when it failed", () => {
    const post = { id: "p", storyIds: ["a"], titles: ["A"], channel: "telegram" as const, text: "Текст поста.", note: "Канал уже писал об этом 3 ноября.", status: "ready" as const,
      error: null, createdAt: "", updatedAt: "", usedAt: null };
    expect(draftReply(post)).toBe("**Черновик поста**\n\nТекст поста.\n\n_Канал уже писал об этом 3 ноября\\._".replace("\\.", "."));
    expect(draftReply({ ...post, status: "failed", error: "Закончился лимит модели." })).toBe("Черновик не получился: Закончился лимит модели.");
  });
});

describe("multi-image visual stories via Codex image_gen", () => {
  // Minimal valid 1x1 PNG buffer.
  const TINY_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

  it("ingests Codex generated_images PNGs and delivers a native multi-photo Telegram album with English caption", async () => {
    const { root, store, conversation, tools, calls, close } = desk();
    try {
      const genDir = join(root, ".data/codex/generated_images/thread-1");
      mkdirSync(genDir, { recursive: true });
      const slide1 = join(genDir, "hero.png"), slide2 = join(genDir, "diagram.png");
      writeFileSync(slide1, TINY_PNG); writeFileSync(slide2, TINY_PNG);
      const res = await tools().call("publish_story", story({
        storyId: "spacex-colossus-3",
        section: "Chips & Compute",
        status: "Announced",
        title: "Arizona county votes 7–2 for SpaceX's $50B Colossus 3 data center",
        summary: "Cochise County approved land use for a 6 GW four-phase campus near Willcox.\n\nConstruction permits and power supply approvals remain pending.",
        view: "Watch the utility interconnection decision next.",
        image: null,
        images: [
          { path: slide1, url: null, caption: "6 GW Colossus 3 desert campus overview" },
          { path: slide2, url: null, caption: "Approval path: land permit done, power pending" },
        ],
        sources: [{ title: "Cochise County", url: "https://example.com/cochise", role: "Primary", publishedAt: null }],
      })) as { messageId: string; telegram: Record<string, unknown> };
      expect(res.telegram).toMatchObject({ sent: true, kind: "card" });
      expect(calls.map(c => c.method)).toEqual(["sendMediaGroup"]);
      const media = JSON.parse(String(calls[0]!.body.media)) as Array<{ type: string; caption?: string }>;
      expect(media).toHaveLength(2);
      expect(media[0]!.caption).toContain("Arizona county votes 7–2 for SpaceX's $50B Colossus 3 data center");
      expect(media[0]!.caption).toContain("→ Take: Watch the utility interconnection decision next.");
      expect(calls[0]!.body.reply_markup).toBeUndefined();
      // Stored story carries durable /v1/files/<uuid> URLs for Web/iOS/macOS carousels and lead image fallback.
      const saved = store.getMessage(conversation.id, res.messageId)!;
      expect(saved.story?.images).toHaveLength(2);
      expect(saved.story?.images?.[0]?.url).toMatch(/^\/v1\/files\/[a-f0-9-]{36}$/i);
      expect(saved.story?.image).toBe(saved.story?.images?.[0]?.url);
    } finally { await close(); }
  });

  it("delivers a single Codex-generated PNG via sendPhoto and rejects unsafe paths outside workspace/generated_images", async () => {
    const { root, tools, calls, close } = desk();
    try {
      const genDir = join(root, ".data/accounts/acc-1/contexts/personal/codex/generated_images/t2");
      mkdirSync(genDir, { recursive: true });
      const one = join(genDir, "single.png");
      writeFileSync(one, TINY_PNG);
      const res = await tools().call("publish_story", story({
        storyId: "single-generated",
        title: "Single generated visual story",
        image: one,
        images: null,
        sources: [{ title: "Blog", url: "https://example.com/single", role: "Primary", publishedAt: null }],
      })) as { telegram: Record<string, unknown> };
      expect(res.telegram).toMatchObject({ sent: true, kind: "card" });
      expect(calls.map(c => c.method)).toEqual(["sendPhoto"]);
      // Path outside workspace and generated_images is rejected.
      const secret = join(root, ".data/secret.png");
      writeFileSync(secret, TINY_PNG);
      await expect(tools().call("publish_story", story({
        storyId: "unsafe-path",
        image: secret,
        images: null,
        sources: [{ title: "Blog", url: "https://example.com/unsafe", role: "Primary", publishedAt: null }],
      }))).rejects.toThrow(/workspace or Codex generated_images/i);
    } finally { await close(); }
  });

  it("trims overly long summaries cleanly in fitAlbumCaption to stay within Telegram's 1,024-char limit", () => {
    const longStory = {
      ...story(),
      id: "long-story",
      title: "DeepSeek targets $250B Shanghai IPO after $90B valuation in October",
      summary: "Long detail sentence with concrete numbers and comparisons. ".repeat(22).trim(),
      view: "Watch the Feb 6 Shanghai filing deadline.",
    } as unknown as NewsStory;
    const fitted = fitAlbumCaption(longStory, "Europe/Moscow");
    const [chunk] = telegramText(fitted);
    expect(chunk!.text.length).toBeLessThanOrEqual(1024);
    expect(chunk!.text).toContain("DeepSeek targets $250B Shanghai IPO");
    expect(chunk!.text).toContain("анонс");
  });
});

describe("daily Telegram cap, digest disable, and compact app feed", () => {
  const images = ["hero", "detail"].map(name => ({ url: "https://example.com/" + name + ".png", path: null, caption: name }));

  it("counts simultaneous alerts against one daily budget and keeps overflow in the app", async () => {
    const d = desk();
    try {
      d.store.setSetting("news.telegramMode", "alerts_only");
      const results = await Promise.all([1, 2, 3, 4].map(n => d.publish({
        storyId: "release-" + n, title: "Release " + n, telegram: "alert",
        sources: [{ title: "Release", url: "https://example.com/release/" + n, role: "Primary", publishedAt: null }],
      })));
      expect(d.calls).toHaveLength(3);
      expect(d.calls.filter(call => !call.body.disable_notification)).toHaveLength(2);
      expect(results.filter(result => result.telegram?.sent)).toHaveLength(3);
      expect(newsBudgetToday(d.store, d.conversation.id, "-100")).toMatchObject({ telegramSent: 3, telegramRemaining: 0, appPublished: 4 });
    } finally { await d.close(); }
  });

  it("holds the last alert for an unconfirmed post without reporting it as delivered", async () => {
    const d = desk();
    try {
      d.store.setSetting("news.telegramMode", "alerts_only");
      d.store.setSetting("news.telegramDailyCap", "1");
      const post = (id: string) => d.publish({
        storyId: id, title: id, telegram: "alert",
        sources: [{ title: "Release", url: "https://example.com/" + id, role: "Primary", publishedAt: null }],
      });
      d.refusing.add("sendMessage");
      expect((await post("refused")).telegram).toMatchObject({ sent: false, reason: expect.stringMatching(/refused/) });
      d.refusing.clear();
      expect(newsBudgetToday(d.store, d.conversation.id, "-100").telegramRemaining).toBe(1);
      vi.mocked(fetch).mockRejectedValueOnce(new Error("Lost response"));
      expect((await post("uncertain")).telegram).toMatchObject({ sent: false, reason: expect.stringMatching(/did not confirm/) });
      expect(newsBudgetToday(d.store, d.conversation.id, "-100")).toMatchObject({ telegramSent: 0, telegramRemaining: 0 });
      expect((await post("other")).telegram).toMatchObject({ sent: false });
      expect(fetch).toHaveBeenCalledTimes(2);
      vi.setSystemTime(new Date("2026-11-10T21:05:00Z"));
      expect((await post("tomorrow")).telegram).toMatchObject({ sent: true, kind: "card" });
      expect(d.calls.at(-1)?.body.disable_notification).toBe(true);
    } finally { await d.close(); }
  });

  it("checks duplicate sources across parallel alerts, including while photos load", async () => {
    const d = desk();
    try {
      d.store.setSetting("news.telegramMode", "alerts_only");
      const photo = () => new Response(new Uint8Array([1]), { headers: { "content-type": "image/png" } });
      vi.mocked(fetch).mockResolvedValueOnce(photo()).mockResolvedValueOnce(photo());
      const results = await Promise.all([
        d.publish({ storyId: "album", telegram: "alert", images }),
        d.publish({ storyId: "another-name", telegram: "alert" }),
      ]);
      expect(d.calls).toHaveLength(1);
      expect(results.filter(result => result.telegram?.sameSourceAs)).toHaveLength(1);
    } finally { await d.close(); }
  });

  it.each([
    ["telegram.paused.-100", "true", /paused/, 3],
    ["news.telegramMode", "app_only", /policy/, 0],
  ] as const)("rechecks %s during photo preparation and keeps the story in the reader", async (key, value, reason, remaining) => {
    const d = desk();
    try {
      d.store.setSetting("news.telegramMode", "alerts_only");
      vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 })).mockResolvedValueOnce(new Response(null, { status: 404 }));
      const result = d.publish({ telegram: "alert", images });
      d.store.setSetting(key, value);
      expect((await result).telegram).toMatchObject({ sent: false, reason: expect.stringMatching(reason) });
      expect(d.calls).toHaveLength(0);
      expect(newsBudgetToday(d.store, d.conversation.id, "-100")).toMatchObject({ appPublished: 1, telegramRemaining: remaining });
    } finally { await d.close(); }
  });

  it("keeps picks, updates and editions in the app and only delivers distinct major alerts up to the configured ceiling", async () => {
    const d = desk();
    try {
      d.store.setSetting("news.telegramMode", "alerts_only");
      d.store.setSetting("news.telegramDailyCap", "1");
      const post = (id: string, telegram: "alert" | "card", change: string | null = null) => d.publish({
        storyId: id, title: change ?? id, telegram, change,
        sources: [{ title: "Source", url: "https://example.com/" + id, role: "Primary", publishedAt: null }],
      });
      expect((await post("demo", "card")).telegram).toMatchObject({ sent: false });
      expect(d.calls).toHaveLength(0);
      expect(d.tools().definitions.map(tool => tool.name)).not.toContain("send_telegram_message");
      expect((await post("frontier-release", "alert")).telegram).toMatchObject({ sent: true });
      expect((await post("frontier-release", "alert", "Pricing confirmed")).telegram).toMatchObject({ sent: false });
      expect((await post("another-release", "alert")).telegram).toMatchObject({ sent: false });
      const result = await d.tools().call("publish_edition", { edition: "2026-11-10", storyIds: ["demo"], title: null, intro: null, top: 1 });
      expect(result).toMatchObject({ telegram: { sent: false } });
      expect(d.calls).toHaveLength(1);
      expect(newsFeed(d.store, d.conversation.id).messages.map(m => m.story?.id)).toEqual(expect.arrayContaining(["demo", "frontier-release", "another-release"]));
    } finally { await d.close(); }
  });

  it("enforces the hard daily Telegram cap (default 28), demotes overflow stories to App-only, and resets the next day", async () => {
    const d = desk("2026-11-10T09:00:00Z");
    try {
      expect(TELEGRAM_DAILY_CAP_DEFAULT).toBe(28);
      expect(dailyTelegramCap(d.store)).toBe(28);
      d.store.setSetting("news.telegramDailyCap", "2");
      expect(dailyTelegramCap(d.store)).toBe(2);

      const post = (n: number, telegram: "card" | null = "card") => d.publish({
        storyId: `cap-story-${n}`,
        title: `Headline ${n}`,
        telegram,
        sources: [{ title: "Source", url: `https://example.com/cap-${n}`, role: "Primary", publishedAt: null }],
      });

      expect((await post(1)).telegram).toMatchObject({ sent: true, kind: "card" });
      expect((await post(2)).telegram).toMatchObject({ sent: true, kind: "card" });
      // 3rd story exceeds cap 2/2: never hits Telegram, demoted to telegram: null in store, still visible in App feed.
      const overflow = await post(3);
      expect(overflow.telegram).toMatchObject({ sent: false, reason: expect.stringMatching(/Daily Telegram cap \(2\/2\) reached/) });
      expect(d.calls).toHaveLength(2);
      const savedOverflow = d.store.getMessage(d.conversation.id, overflow.messageId)!;
      expect(savedOverflow.story?.telegram).toBeNull();
      expect(newsFeed(d.store, d.conversation.id).messages.map(m => m.story?.id)).toContain("cap-story-3");

      // App-only story also counts toward today's App total.
      expect((await post(4, null)).telegram).toBeNull();
      expect(newsBudgetToday(d.store, d.conversation.id, "-100")).toEqual({
        date: "2026-11-10", zone: "Europe/Moscow", telegramSent: 2, telegramCap: 2, telegramRemaining: 0, appPublished: 4, appTarget: 100,
      });

      // Compact feed strips duplicate markdown text on story rows while keeping Q&A replies intact.
      d.store.addMessage({ conversationId: d.conversation.id, channel: "api", direction: "inbound", text: "Follow-up question", storyId: "cap-story-1", replyToId: overflow.messageId });
      const compact = newsFeed(d.store, d.conversation.id, 14, { compact: true });
      expect(compact.messages.find(m => m.story?.id === "cap-story-1")?.text).toBe("");
      expect(compact.messages.find(m => !m.story)?.text).toBe("Follow-up question");

      // Next local day resets the Telegram cap.
      vi.setSystemTime(new Date("2026-11-11T09:00:00Z"));
      expect((await post(5)).telegram).toMatchObject({ sent: true, kind: "card" });
      expect(d.calls).toHaveLength(3);
    } finally { await d.close(); }
  });

  it("blocks Daily Digest delivery to Telegram when news.telegramEdition is off", async () => {
    const d = desk("2026-11-10T04:00:00Z");
    try {
      d.store.setSetting("news.telegramEdition", "off");
      await d.publish({ storyId: "digest-item", telegram: null });
      const res = await d.tools().call("publish_edition", {
        edition: "2026-11-10", storyIds: ["digest-item"], title: "Daily Digest", intro: null, top: 1,
      }) as { telegram: Record<string, unknown> };
      expect(res.telegram).toMatchObject({ sent: false, reason: expect.stringMatching(/Daily Telegram digest is disabled/) });
      expect(d.calls).toHaveLength(0);
    } finally { await d.close(); }
  });
});

describe("one shared News feed", () => {
  const enable = (d: ReturnType<typeof desk>) => {
    d.store.setSetting("news.sharedChat." + d.conversation.id, "-100");
    d.store.setSetting("news.telegramDailyCap", "14");
  };

  it("switches existing readers to actual deliveries, preserving history and the delivered version", async () => {
    const d = desk();
    try {
      d.store.setSetting("news.telegramMode", "alerts_only");
      const old = await d.publish({ telegram: null, storyId: "app-only" });
      await d.publish({ storyId: "pick", telegram: "card" });
      const sent = await d.publish({ telegram: "alert" });
      await d.publish({ telegram: "alert", title: "Unsent edit", change: "App only" });
      const stamp = newsStamp(d.store, d.conversation.id);
      enable(d);
      expect(newsStamp(d.store, d.conversation.id)).not.toBe(stamp);
      expect(newsFeed(d.store, d.conversation.id).messages.map(m => m.id)).toEqual([sent.messageId]);
      expect(await d.tools().call("read_news", {})).not.toMatch(/app-only|pick|Unsent edit|not in Telegram/);
      await expect(d.tools().call("read_news", { storyId: "pick" })).rejects.toThrow();
      expect(d.store.getMessage(d.conversation.id, old.messageId)?.story).toBeDefined();
      expect(d.calls).toHaveLength(1);
    } finally { await d.close(); }
  });

  it("matches restored Telegram history by timestamp when rows were imported out of order", async () => {
    const d = desk();
    try {
      const first = await d.publish();
      d.store.db.prepare("UPDATE messages SET rowid=rowid+1000,created_at=? WHERE id=?").run("2026-11-10T08:59:59.994Z", first.messageId);
      enable(d);
      expect(newsFeed(d.store, d.conversation.id).messages.map(m => m.id)).toEqual([first.messageId]);
    } finally { await d.close(); }
  });

  it("keeps the sent version when two editors share a story ID while loading images", async () => {
    const d = desk();
    try {
      enable(d);
      const images = ["a", "b"].map(name => ({ url: "https://example.org/" + name + ".png" }));
      const results = await Promise.all([d.publish({ title: "First", images }), d.publish({ title: "Second", images })]);
      const sent = results.filter(r => r.telegram?.sent);
      expect(sent).toHaveLength(1);
      expect(newsFeed(d.store, d.conversation.id).messages.map(m => m.id)).toEqual([sent[0]!.messageId]);
    } finally { await d.close(); }
  });

  it("publishes silent cards and corrections only after confirmation and invalidates the reader on receipt", async () => {
    const d = desk();
    try {
      enable(d);
      d.store.setSetting("news.telegramMode", "alerts_only");
      expect(d.tools().definitions.map(t => t.name)).not.toContain("publish_edition");
      expect(d.tools().definitions.map(t => t.name)).not.toContain("send_telegram_message");
      await expect(d.publish({ telegram: null })).rejects.toThrow(/card/);
      const pending = d.publish({ title: "A new voice model", summary: "It runs offline." });
      const reader = () => newsFeed(d.store, d.conversation.id, 14, { compact: true });
      const before = reader();
      expect(before.messages).toEqual([]);
      const first = await pending;
      expect(first.telegram).toMatchObject({ sent: true, kind: "card" });
      expect(reader().stamp).not.toBe(before.stamp);
      expect(d.calls[0]!.body.disable_notification).toBe(true);
      const text = d.calls[0]!.body.text;
      expect(text).toMatch(/\n\nSent by an AI assistant\.$/);
      expect(d.calls[0]!.body.entities).toContainEqual({ type: "italic", offset: text.length - 24, length: 24 });
      const correction = await d.publish({ change: "A correction", status: "Correction" });
      expect(correction.telegram).toMatchObject({ sent: true, kind: "update" });
      d.refusing.add("sendMessage");
      expect((await d.publish({ change: "Unconfirmed" })).telegram).toMatchObject({ sent: false });
      expect(reader().messages.map(m => m.id)).toEqual([first.messageId, correction.messageId]);
      expect(await d.tools().call("read_news", { storyId: story().storyId })).toMatchObject({ messageId: correction.messageId });
    } finally { await d.close(); }
  });

  it("shows the Telegram post once on the employee timeline, without the structured app copy", async () => {
    const d = desk();
    try {
      enable(d);
      const sent = await d.publish();
      await d.publish({ storyId: "duplicate" });
      const timeline = d.store.employeeMessagePage(d.profile.id, new URLSearchParams()).messages;
      expect(timeline).toHaveLength(1);
      expect(timeline[0]?.id).not.toBe(sent.messageId);
    } finally { await d.close(); }
  });

  it("uses a standard photo or text for a single remote image so the archive can read the signed story", async () => {
    const d = desk();
    try {
      enable(d);
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
      vi.mocked(fetch).mockResolvedValueOnce(new Response(png, { headers: { "content-type": "image/png" } }));
      await d.publish({ title: "A source photo 🗞", image: "https://example.org/figure.png", summary: "Evidence. ".repeat(96), view: "First check the footnotes." });
      expect(d.calls.map(c => c.method)).toEqual(["sendPhoto"]);
      const body = d.calls[0]!.body;
      expect(body.disable_notification).toBe("true");
      expect(body.caption.length).toBeLessThanOrEqual(1024);
      expect(body.caption).toMatch(/\n\nSent by an AI assistant\.$/);
      // Inspect the encoded multipart field, since reading FormData.get() hides CRLF expansion.
      const form = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith("/sendPhoto"))![1]!.body!;
      const wire = await new Request("https://example.org", { method: "POST", body: form }).text();
      const caption = wire.split('name="caption"\r\n\r\n')[1]!.split("\r\n--")[0]!;
      expect(caption.replaceAll("\r\n", "\n")).toBe(body.caption);
      const entities = JSON.parse(body.caption_entities) as Array<{ type: string; offset: number; length: number }>;
      expect(entities.map(e => [e.type, caption.slice(e.offset, e.offset + e.length)])).toEqual([
        ["bold", "A source photo 🗞"], ["bold", "Take:"], ["text_link", "анонс"],
        ["text_link", "The Example Times"], ["italic", "Sent by an AI assistant."],
      ]);
      vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 }));
      await d.publish({ title: "A missing photo", storyId: "missing-photo", image: "https://example.org/missing.png",
        sources: [{ ...story().sources[0]!, url: "https://example.org/missing" }] });
      expect(d.calls.map(c => c.method)).toEqual(["sendPhoto", "sendMessage"]);
      expect(d.calls[1]!.body.text).toMatch(/\n\nSent by an AI assistant\.$/);
      expect(newsFeed(d.store, d.conversation.id).messages).toHaveLength(2);
    } finally { await d.close(); }
  });

  it("keeps fourteen slots in Moscow, limits sound, and stops if the destination changes", async () => {
    const d = desk();
    try {
      enable(d);
      d.store.setSetting("news.telegramMode", "alerts_only");
      const post = (n: number) => d.publish({ storyId: "release-" + n, telegram: n < 4 ? "alert" : "card",
        sources: [{ title: "Release", url: "https://example.org/" + n, role: "Primary", publishedAt: null }] });
      for (let i = 0; i < 15; i++) await post(i);
      expect(d.calls).toHaveLength(14);
      expect(d.calls.filter(c => !c.body.disable_notification)).toHaveLength(2);
      expect(newsFeed(d.store, d.conversation.id).messages).toHaveLength(14);
      vi.setSystemTime(new Date("2026-11-10T21:05:00Z"));
      expect(newsBudgetToday(d.store, d.conversation.id, "-100").telegramRemaining).toBe(14);
      d.store.setSetting("news.sharedChat." + d.conversation.id, "-200");
      expect((await post(16)).telegram).toMatchObject({ sent: false });
      expect(newsFeed(d.store, d.conversation.id).messages).toHaveLength(0);
      expect(d.calls).toHaveLength(14);
    } finally { await d.close(); }
  });

  it("never fills the app with overflow, duplicate sources, failed or uncertain deliveries", async () => {
    const d = desk();
    try {
      enable(d);
      d.store.setSetting("news.telegramDailyCap", "4");
      const post = (id: string, source = id) => d.publish({ storyId: id,
        sources: [{ title: "Release", url: "https://example.org/" + source, role: "Primary", publishedAt: null }] });
      d.refusing.add("sendMessage");
      expect(await post("refused")).toMatchObject({ published: false });
      d.refusing.clear();
      vi.mocked(fetch).mockRejectedValueOnce(new Error("Lost response"));
      expect(await post("uncertain")).toMatchObject({ published: false });
      const results = await Promise.all([post("one"), post("twin", "one"), post("two"), post("three"), post("overflow")]);
      expect(results.filter(r => r.telegram?.sent)).toHaveLength(3);
      expect(newsFeed(d.store, d.conversation.id).messages.map(m => m.story?.id)).toEqual(["one", "two", "three"]);
      expect(newsBudgetToday(d.store, d.conversation.id, "-100")).toMatchObject({ telegramSent: 3, telegramRemaining: 0, appPublished: 3, appTarget: 4 });
      expect(await d.tools().call("read_news", { query: "приложение" })).not.toContain("not in Telegram");
    } finally { await d.close(); }
  });
});
