import { readFile } from "node:fs/promises";
import type { ConversationFiles } from "./files.js";
import type { Store } from "./store.js";
import type { TelegramAdapter } from "./telegram.js";
import { telegramText } from "./telegram-format.js";
import type { NewsStory } from "./types.js";
import { ownerTimezone } from "./timezone.js";
import { latestStories, page, savedEdition, sharedNewsChat, storyPost, telegramTimes, type EditionSelection } from "./news.js";
import { requestPost, type NewsPost, type Submit } from "./news-posts.js";

/** The desk's Telegram posts. The application writes each one from the stored story and sends it once, so the reader sees one shape
 * whichever model wrote the story, and a run that stops after publishing has still delivered. */

const ALERTS_A_DAY = 2;
export const TELEGRAM_DAILY_CAP_DEFAULT = 28;
export const APP_DAILY_TARGET_DEFAULT = 100;
const SAME_SOURCE_DAYS = 7;
const LEAD_STORIES = 5;
const LINKS = 3;
/** A rich message holds 32,768 characters; the rest is room for what Telegram counts differently. */
const EDITION_CHARACTERS = 30_000;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const paragraphs = (text: string) => text.split(/\n\s*\n/).map(oneLine).filter(Boolean);
const russian = (text: string) => /[а-яё]/i.test(text);
/** Story text is plain. Only what Markdown would read as formatting is escaped, so the copy the Home keeps of a post reads as the
 * post does: marks inside a line, and a line's first character when it would start a heading, a quote, a list or a rule. */
const plain = (text: string) => text.replace(/[\\`*_[\]<>&~|]/g, "\\$&").replace(/^(\s*)([#+\-=]|\d+(?=[.)]))/gm, (_, space: string, mark: string) =>
  /^\d/.test(mark) ? `${space}${mark}\\` : `${space}\\${mark}`);
const html = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const attribute = (text: string) => html(text).replace(/"/g, "&quot;");

/** A link reads as its publisher: the source's own short title, or the site when the title is a sentence. */
function label(source: NewsStory["sources"][number]): string {
  const title = oneLine(source.title);
  return title.length <= 32 ? title : new URL(source.url).hostname.replace(/^www\./, "");
}
const links = (story: NewsStory) => story.sources.slice(0, LINKS);

const localDate = (at: Date, zone: string | null) => new Intl.DateTimeFormat("en-CA", { timeZone: zone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
const locale = (inRussian: boolean) => inRussian ? "ru-RU" : "en-US";

/** The event's day, with its hour when the story knows it and the owner's time zone is known. */
function eventDay(story: NewsStory, zone: string | null): string | null {
  const at = story.eventAt;
  if (!at) return null;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(at), date = new Date(dateOnly ? at + "T12:00:00Z" : at);
  if (Number.isNaN(date.getTime())) return null;
  const timed = !dateOnly && zone != null;
  return new Intl.DateTimeFormat(locale(russian(story.title)), { timeZone: timed ? zone : "UTC", day: "numeric", month: "long", ...timed ? { hour: "2-digit", minute: "2-digit" } : {} }).format(date);
}

const footer = (story: NewsStory, zone: string | null) =>
  [...links(story).map(source => `[${plain(label(source))}](<${source.url}>)`), eventDay(story, zone)].filter(Boolean).join(" · ");

/** The editorial opinion / BS-check line, clearly separated from the factual news above. */
const takeLine = (story: NewsStory) => {
  if (!story.view) return null;
  const tag = russian(story.title) || russian(story.view) ? "Взгляд" : "Take";
  return `→ **${tag}:** ${plain(oneLine(story.view))}`;
};

/** A story as one post: what happened in bold, the account in short paragraphs, separated editorial Take/BS-check, then sources. */
export function storyCard(story: NewsStory, zone: string | null): string {
  return [`**${plain(oneLine(story.title))}**`, ...paragraphs(story.summary).map(plain), takeLine(story), footer(story, zone)]
    .filter(Boolean).join("\n\n");
}

const HOME_FILE_PREFIX = "/v1/files/";
const CAPTION_MAX = 1024;

/** Deduplicated ordered list of up to four visual URLs for a story (gallery first, then legacy single image). */
export function storyVisuals(story: NewsStory): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const url of [...(story.images ?? []).map(i => i.url), ...(story.image ? [story.image] : [])]) {
    if (!url || seen.has(url)) continue;
    seen.add(url); out.push(url);
    if (out.length >= 4) break;
  }
  return out;
}

/** Ensures a Telegram photo/album caption fits the 1,024-char rendered text cap while keeping headline, takeaway, and sources intact. */
export function fitAlbumCaption(story: NewsStory, zone: string | null, signature = ""): string {
  const full = storyCard(story, zone) + signature;
  const fits = (md: string) => { const c = telegramText(md); return c.length === 1 && c[0]!.text.length <= CAPTION_MAX; };
  if (fits(full)) return full;
  const head = `**${plain(oneLine(story.title))}**`, tail = footer(story, zone) + signature;
  const view = takeLine(story);
  const compose = (summary: string, includeView: boolean) => [head, ...paragraphs(summary).map(plain), includeView ? view : null, tail].filter(Boolean).join("\n\n");
  for (const includeView of [true, false]) {
    const raw = story.summary.trim();
    if (fits(compose(raw, includeView))) return compose(raw, includeView);
    let lo = 0, hi = raw.length, best = "";
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const cut = mid === 0 ? "" : raw.slice(0, mid).replace(/\s+\S*$/, "").trimEnd() + "…";
      if (fits(compose(cut, includeView))) { best = cut; lo = mid + 1; }
      else hi = mid - 1;
    }
    if (best || !includeView) return compose(best, includeView);
  }
  return [head, tail].filter(Boolean).join("\n\n");
}

/** The same post with the story's remote HTTPS picture on top, as a rich message. */
export function pictureCard(story: NewsStory, zone: string | null): string | null {
  const remote = storyVisuals(story).find(u => u.startsWith("https://"));
  if (!remote) return null;
  const day = eventDay(story, zone);
  const tag = story.view ? (russian(story.title) || russian(story.view) ? "Взгляд" : "Take") : "";
  return [`<img src="${attribute(remote)}"/>`, `<p><b>${html(oneLine(story.title))}</b></p>`,
    ...paragraphs(story.summary).map(paragraph => `<p>${html(paragraph)}</p>`), story.view ? `<p>→ <b>${tag}:</b> ${html(oneLine(story.view))}</p>` : "",
    `<p>${[...links(story).map(source => `<a href="${attribute(source.url)}">${html(label(source))}</a>`), ...day ? [html(day)] : []].join(" · ")}</p>`].join("");
}

/** A development, sent as a reply under the story's first post: the reply already shows the story, so this says what kind of news it is and what changed. */
export function storyUpdate(story: NewsStory, zone: string | null): string {
  return [`↻ **${plain(oneLine(story.status))}**`, ...paragraphs(story.change ?? story.summary).map(plain), footer(story, zone)].join("\n\n");
}

function count(stories: number, inRussian: boolean): string {
  if (!inRussian) return stories === 1 ? "1 story" : `${stories} stories`;
  const few = (2 <= stories % 10 && stories % 10 <= 4) && !(12 <= stories % 100 && stories % 100 <= 14);
  return `${stories} ${stories % 10 === 1 && stories % 100 !== 11 ? "история" : few ? "истории" : "историй"}`;
}

/** The edition's lead stories in full, then the rest under their sections in the order the editor ranked them. */
function arrange(selection: EditionSelection, stories: NewsStory[]) {
  const top = Math.min(selection.top ?? LEAD_STORIES, stories.length), sections = new Map<string, Array<{ number: number; story: NewsStory }>>();
  stories.slice(top).forEach((story, index) => {
    const name = oneLine(story.section);
    sections.set(name, [...sections.get(name) ?? [], { number: top + index + 1, story }]);
  });
  return { lead: stories.slice(0, top), sections: [...sections] };
}

/** The morning edition, once as a rich message and once as ordinary text for a Telegram that refuses the first. */
export function editionPost(selection: EditionSelection, stories: NewsStory[], name: string, zone: string | null): { html: string; text: string } {
  const inRussian = stories.some(story => russian(story.title));
  const day = new Intl.DateTimeFormat(locale(inRussian), { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(selection.edition + "T12:00:00Z"));
  const heading = `${oneLine(selection.title ?? name)} · ${day}`, lead = inRussian ? "Главное" : "Top stories";
  const end = inRussian ? `Это всё на сегодня · ${count(stories.length, true)}` : `That is all for today · ${count(stories.length, false)}`;
  const arranged = arrange(selection, stories);
  const anchors = (story: NewsStory) => links(story).map(source => `<a href="${attribute(source.url)}">${html(label(source))}</a>`).join(" · ");
  const account = (story: NewsStory, whole: boolean, view = true) => [
    ...(whole ? paragraphs(story.summary) : paragraphs(story.summary).slice(0, 1)).map(paragraph => `<p>${html(paragraph)}</p>`),
    story.view && view ? `<p>→ ${html(oneLine(story.view))}</p>` : "", `<p>${anchors(story)}</p>`].join("");
  // A lead story is its headline, what happened and why it matters: two minutes for the five of them. Every other story is one line
  // that opens to its whole account. A long day first shortens what those lines open to, then lists them with their links alone.
  const rich = (detail: number) => [
    `<h1>${html(heading)}</h1>`, selection.intro ? paragraphs(selection.intro).map(paragraph => `<p>${html(paragraph)}</p>`).join("") : "",
    `<h2>${lead}</h2>`,
    ...arranged.lead.map((story, index) => `<h3>${index + 1}. ${html(oneLine(story.title))}</h3>${account(story, false)}`),
    ...arranged.sections.flatMap(([section, items]) => [`<h2>${html(section)}</h2>`, ...items.map(({ number, story }) => detail < 2
      ? `<details><summary>${number}. ${html(oneLine(story.title))}</summary>${account(story, detail === 0, detail === 0)}</details>`
      : `<p>${number}. ${html(oneLine(story.title))} · ${anchors(story)}</p>`)]),
    `<footer>${html(end)}</footer>`].join("");
  const fitted = [0, 1, 2].map(rich).find(message => message.length <= EDITION_CHARACTERS) ?? rich(2);
  const text = [
    `**${plain(heading)}**`, ...selection.intro ? paragraphs(selection.intro).map(plain) : [],
    `**${lead}**`,
    ...arranged.lead.flatMap((story, index) => [`**${index + 1}\\. ${plain(oneLine(story.title))}**`, ...paragraphs(story.summary).slice(0, 1).map(plain),
      ...story.view ? [`→ ${plain(oneLine(story.view))}`] : [], footer({ ...story, eventAt: null }, zone)]),
    ...arranged.sections.flatMap(([section, items]) => [`**${plain(section)}**`,
      ...items.map(({ number, story }) => `${number}\\. ${plain(oneLine(story.title))} · ${footer({ ...story, eventAt: null }, zone)}`)]),
    `_${plain(end)}_`].join("\n\n");
  return { html: fitted, text };
}

export interface NewsDesk { store: Store; telegram?: TelegramAdapter; files?: ConversationFiles; conversationId: string; chatId: string | null }

/** Loads up to four story visuals into JPEG/PNG/WebP buffers for Telegram photo or multi-photo album upload. */
async function resolveStoryPhotos(desk: NewsDesk, urls: string[]): Promise<Array<{ name: string; mimeType: string; contentBase64: string }>> {
  const loaded = await Promise.all(urls.slice(0, 4).map(async (url, idx) => {
    try {
      if (url.startsWith(HOME_FILE_PREFIX)) {
        const stored = desk.files?.get(url.slice(HOME_FILE_PREFIX.length));
        if (!stored || stored.conversationId !== desk.conversationId) return null;
        if (!["image/jpeg", "image/png", "image/webp"].includes(stored.mimeType) || stored.size > 10 * 1024 * 1024) return null;
        const bytes = await readFile(stored.path);
        return { name: stored.name, mimeType: stored.mimeType, contentBase64: bytes.toString("base64") };
      }
      if (!url.startsWith("https://")) return null;
      const res = await fetch(url, { headers: { "user-agent": "OpenStrudel/1.0" }, signal: AbortSignal.timeout(8_000) });
      if (!res.ok) return null;
      const ct = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      const mimeType = ct === "image/jpg" ? "image/jpeg" : ct;
      if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) return null;
      const bytes = Buffer.from(await res.arrayBuffer());
      if (!bytes.length || bytes.length > 10 * 1024 * 1024) return null;
      const ext = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
      return { name: `visual-${idx + 1}.${ext}`, mimeType, contentBase64: bytes.toString("base64") };
    } catch { return null; }
  }));
  return loaded.filter((f): f is { name: string; mimeType: string; contentBase64: string } => f !== null);
}
export type NewsDelivery = { sent: true; kind: "alert" | "card" | "update" | "edition"; telegramMessageId: string | null }
  | { sent: false; reason: string; already?: string; sameSourceAs?: string };

/** The desk's chat when Telegram can take a post now; otherwise why not, in words the editor can act on. */
function destination(desk: NewsDesk): { chatId: string } | { reason: string } {
  const shared = sharedNewsChat(desk.store, desk.conversationId);
  if (shared && shared !== desk.chatId) return { reason: "This is not the shared News destination. Nothing published." };
  if (!desk.chatId) return { reason: "This desk has no Telegram chat: its schedules deliver to the app." };
  if (!desk.telegram?.enabled()) return { reason: "Telegram is not connected on this Home." };
  if (desk.store.getSetting("telegram.paused." + desk.chatId) === "true") return { reason: "The owner paused this Telegram chat." };
  return { chatId: desk.chatId };
}

type Receipt = { sent: boolean; status: string; telegramMessageIds: string[]; error?: string };
const outcome = (receipt: Receipt, kind: "alert" | "card" | "update" | "edition"): NewsDelivery => receipt.sent
  ? { sent: true, kind, telegramMessageId: receipt.telegramMessageIds[0] ?? null }
  : { sent: false, reason: receipt.status === "not_sent" ? `Telegram refused the post: ${receipt.error ?? "no reason given"}. It was not sent.`
    : "Telegram did not confirm the post. Do not publish it again; the owner is told to check the chat." };

/** An established desk publishes through publish_story. Its scheduled reply and generic send tool must not duplicate it. */
export function isNewsDesk(store: Store, conversationId: string): boolean {
  return !!sharedNewsChat(store, conversationId) || !!store.db.prepare("SELECT 1 FROM messages WHERE conversation_id=? AND story_id IS NOT NULL AND hidden=0 LIMIT 1").get(conversationId);
}

export function onlyStoryDelivery(store: Store, conversationId: string): boolean {
  const mode = store.getSetting("news.telegramMode");
  return !!sharedNewsChat(store, conversationId) || (mode === "alerts_only" || mode === "app_only") && isNewsDesk(store, conversationId);
}

/** Hard daily ceiling on stories delivered to the desk's Telegram chat (configurable via news.telegramDailyCap, default 28). */
export function dailyTelegramCap(store: Store, conversationId?: string): number {
  const raw = store.getSetting("news.telegramDailyCap");
  const parsed = raw?.trim() ? Number(raw) : NaN;
  const shared = conversationId && sharedNewsChat(store, conversationId);
  const cap = Number.isInteger(parsed) && parsed >= 0 ? parsed : shared ? 14 : TELEGRAM_DAILY_CAP_DEFAULT;
  const mode = store.getSetting("news.telegramMode");
  return mode === "app_only" ? 0 : !shared && mode === "alerts_only" ? Math.min(cap, 3) : cap;
}

/** sendToChat records a running message before its first await. Reserve that slot until
 * Telegram confirms or explicitly refuses delivery, including across a lost response. */
function storyUsage(store: Store, conversationId: string, chatId: string | null, now: Date, zone: string | null) {
  const posts = telegramTimes(store, conversationId, chatId);
  const day = localDate(now, zone);
  const recent = new Date(now.getTime() - 48 * 3_600_000).toISOString();
  const today = new Set<string>();
  for (const [id, at] of posts) if (at >= recent && localDate(new Date(at), zone) === day) today.add(id);
  const confirmed = today.size;
  if (chatId) {
    const prefix = storyPost(chatId, conversationId, "");
    const rows = store.db.prepare(`SELECT id, external_id AS post, status, created_at AS at FROM messages
      WHERE channel='telegram' AND direction='outbound' AND status IN ('running','failed')
        AND external_id>=? AND external_id<? AND created_at>=?`)
      .all(prefix, prefix + "\uffff", new Date(now.getTime() - SAME_SOURCE_DAYS * 86_400_000).toISOString());
    for (const row of rows) {
      const id = String(row.post).slice(prefix.length);
      if (id.includes(":")) continue; // Updates are replies, not new stories.
      const key = `${chatId}:reply:${row.id}:`;
      if (row.status === "failed" && !store.db.prepare(`SELECT 1 FROM telegram_outbox WHERE key>=? AND key<?
        AND status IN ('sending','unknown','delivered') LIMIT 1`).get(key, key + "\uffff")) continue;
      posts.set(id, String(row.at));
      if (localDate(new Date(String(row.at)), zone) === day) today.add(id);
    }
  }
  return { posts, today, confirmed };
}

/** Distinct stories delivered to Telegram and published to the App on the owner's current local date. */
export function newsBudgetToday(store: Store, conversationId: string, chatId: string | null, now = new Date()) {
  const zone = ownerTimezone(store);
  const today = localDate(now, zone);
  const cap = dailyTelegramCap(store, conversationId);
  const shared = sharedNewsChat(store, conversationId);
  const usage = storyUsage(store, conversationId, shared ?? chatId, now, zone);
  const budget = {
    date: today, zone: zone ?? "UTC", telegramSent: usage.confirmed, telegramCap: cap,
    telegramRemaining: Math.max(0, cap - usage.today.size),
  };
  if (shared) return { ...budget, appPublished: usage.confirmed, appTarget: cap };
  const since = new Date(now.getTime() - 48 * 3_600_000).toISOString();
  const rows = store.db.prepare(
    "SELECT story_id AS id, created_at AS at FROM messages WHERE conversation_id=? AND story_json IS NOT NULL AND hidden=0 AND created_at>=?",
  ).all(conversationId, since) as Array<{ id: string; at: string }>;
  const appStories = new Set<string>();
  for (const row of rows) {
    if (localDate(new Date(row.at), zone) === today) appStories.add(row.id);
  }
  return {
    ...budget,
    appPublished: appStories.size,
    appTarget: store.getSetting("news.telegramMode") === "alerts_only" ? 160 : APP_DAILY_TARGET_DEFAULT,
  };
}

/** Sound is for the day's first must-know stories, in the owner's daytime. */
function loud(desk: NewsDesk, today: Set<string>, zone: string | null, now: Date): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone ?? "UTC", hour: "2-digit", hourCycle: "h23" }).format(now));
  if (hour < 8 || hour >= 22) return false;
  const alerts = new Set((desk.store.db.prepare("SELECT story_id AS id FROM messages WHERE conversation_id=? AND story_json IS NOT NULL AND hidden=0 AND json_extract(story_json,'$.telegram')='alert' AND created_at>=?")
    .all(desk.conversationId, new Date(now.getTime() - 2 * 86_400_000).toISOString()) as Array<{ id: string }>).map(row => row.id));
  return [...today].filter(id => alerts.has(id)).length < ALERTS_A_DAY;
}

/** Another story already sent or in flight with the same primary source this week. */
function sameSource(desk: NewsDesk, posts: Map<string, string>, story: NewsStory, now: Date): string | null {
  const first = page(story.sources[0]!.url), since = now.getTime() - SAME_SOURCE_DAYS * 86_400_000;
  const sent = new Map([...posts].filter(([id, at]) => id !== story.id && Date.parse(at) >= since));
  if (!first || !sent.size) return null;
  const rows = desk.store.db.prepare("SELECT story_id AS id, json_extract(story_json,'$.sources[0].url') AS url FROM messages WHERE conversation_id=? AND story_json IS NOT NULL AND hidden=0 AND created_at>=?")
    .all(desk.conversationId, new Date(since - 86_400_000).toISOString()) as Array<{ id: string; url: string | null }>;
  return rows.find(row => sent.has(row.id) && row.url && page(row.url) === first)?.id ?? null;
}

/** Decide again after loading photos. No await separates the final check from the
 * Telegram adapter recording its outbound message, even for simultaneous tool calls. */
function firstPost(desk: NewsDesk, chatId: string, story: NewsStory, messageId: string, now: Date) {
  // Serialize the first post by story ID even when competing image downloads finish out of order.
  if (sharedNewsChat(desk.store, desk.conversationId)) {
    const latest = desk.store.db.prepare(`SELECT id FROM messages WHERE conversation_id=? AND story_id=?
      AND story_json IS NOT NULL AND hidden=0 ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(desk.conversationId, story.id);
    if (latest?.id !== messageId) return { sent: false, reason: "A newer version of this story is already being prepared." } as const;
  }
  const zone = ownerTimezone(desk.store);
  const usage = storyUsage(desk.store, desk.conversationId, chatId, now, zone);
  const same = sameSource(desk, usage.posts, story, now);
  if (same) return { sent: false, sameSourceAs: same, reason: `Story ${same} already used this primary source this week. Keep developments under that storyId.` } as const;
  const cap = dailyTelegramCap(desk.store, desk.conversationId);
  if (usage.today.size >= cap) {
    if (sharedNewsChat(desk.store, desk.conversationId)) return { sent: false, reason: `Daily cap (${cap}) reached. Stop publishing today.` } as const;
    const appOnly: NewsStory = { ...story, telegram: null };
    desk.store.db.prepare("UPDATE messages SET story_json=? WHERE id=? AND conversation_id=?").run(JSON.stringify(appOnly), messageId, desk.conversationId);
    return { sent: false, reason: `Daily Telegram cap (${usage.today.size}/${cap}) reached for today. Story saved to the OpenStrudel App only; publish remaining stories with telegram: null.` } as const;
  }
  return { zone, alert: story.telegram === "alert" && loud(desk, usage.today, zone, now) };
}

/** Send once, or reply under the first post for a development. Shared readers follow confirmed deliveries. */
export async function deliverStory(desk: NewsDesk, messageId: string, now?: Date): Promise<NewsDelivery | null> {
  const message = desk.store.getMessage(desk.conversationId, messageId), story = message?.story;
  if (!message || !story?.telegram) return null;
  const mode = desk.store.getSetting("news.telegramMode");
  const shared = sharedNewsChat(desk.store, desk.conversationId);
  if (!shared && mode === "alerts_only" && story.telegram !== "alert") return { sent: false, reason: "Saved to the app. Only major alerts go to Telegram." };
  if (mode === "app_only") return { sent: false, reason: "News stays in OpenStrudel." };
  const target = destination(desk);
  if ("reason" in target) return { sent: false, reason: target.reason };
  const { chatId } = target;
  const attribution = shared ? russian(story.title) ? "Отправлено AI-помощником." : "Sent by an AI assistant." : "";
  const signature = attribution ? `\n\n*${attribution}*` : "";
  const externalId = storyPost(chatId, desk.conversationId, story.id);
  const first = desk.store.findMessageByExternal("telegram", externalId);
  if (!shared && first && mode === "alerts_only") return { sent: false, already: first.createdAt, reason: "Updates stay with the original story in the app." };
  try {
    if (!first) {
      let decision = firstPost(desk, chatId, story, messageId, now ?? new Date());
      if (decision.sent === false) return decision;
      const visuals = storyVisuals(story);
      // Telegram accepts rich messages that the reader's archive cannot display.
      // Shared desks use ordinary photos with caption entities, or text if the image is unavailable.
      const needsUpload = shared ? visuals.length > 0 : visuals.length >= 2 || visuals.some(u => u.startsWith(HOME_FILE_PREFIX));
      const photos = needsUpload ? await resolveStoryPhotos(desk, visuals) : [];
      if (needsUpload) {
        const current = destination(desk);
        if ("reason" in current) return { sent: false, reason: current.reason };
        if (current.chatId !== chatId || sharedNewsChat(desk.store, desk.conversationId) !== shared || desk.store.getSetting("news.telegramMode") !== mode || desk.store.findMessageByExternal("telegram", externalId)) {
          return { sent: false, reason: "The destination, policy or first post changed while loading photos." };
        }
        decision = firstPost(desk, chatId, story, messageId, now ?? new Date());
        if (decision.sent === false) return decision;
      }
      const { alert, zone } = decision;
      const rich = shared || photos.length ? undefined : pictureCard(story, zone);
      return outcome(await desk.telegram!.sendToChat({ chatId, externalId, silent: !alert, files: photos,
        text: photos.length ? fitAlbumCaption(story, zone, signature) : storyCard(story, zone) + signature,
        ...photos.length ? { album: photos.length >= 2, photo: photos.length === 1 } : rich ? { rich } : {} }), alert ? "alert" : "card");
    }
    const zone = ownerTimezone(desk.store);
    const parts = desk.store.db.prepare("SELECT status, message_id AS id FROM telegram_outbox WHERE key>=? AND key<? ORDER BY key")
      .all(`${chatId}:reply:${first.id}:`, `${chatId}:reply:${first.id}:￿`) as Array<{ status: string; id: string | null }>;
    const card = parts.find(part => part.status === "delivered");
    if (first.status !== "completed" || !card) return { sent: false, reason: first.status === "running" || parts.some(part => ["pending", "sending", "unknown"].includes(part.status))
      ? "Telegram did not confirm this story's first post. Nothing more is sent under it; the owner is told to check the chat."
      : "Telegram refused this story's post, so it is not in the chat. Do not send it again." };
    if (!story.change) return { sent: false, already: first.createdAt, reason: "This story is already in Telegram. Only a development, with change, is sent again, as a reply." };
    const version = String(message.externalId ?? "").split(":").at(-1)!;
    return outcome(await desk.telegram!.sendToChat({ chatId, text: storyUpdate(story, zone) + signature, files: [], externalId: storyPost(chatId, desk.conversationId, story.id, version),
      silent: true, replyTo: Number(card.id) }), "update");
  } catch (error) { return { sent: false, reason: error instanceof Error ? error.message : String(error) }; }
}

/** Sends today's edition once. A revised selection for the same date changes the app and sends nothing again. */
export async function deliverEdition(desk: NewsDesk, name: string, now = new Date()): Promise<NewsDelivery | null> {
  const selection = savedEdition(desk.store, desk.conversationId);
  if (!selection) return null;
  if (desk.store.getSetting("news.telegramMode") === "alerts_only") return { sent: false, reason: "Editions stay in the app." };
  if (desk.store.getSetting("news.telegramMode") === "app_only") {
    return { sent: false, reason: "Morning Newspaper lives in OpenStrudel App; Telegram gets only 1 quiet Morning Brief link." };
  }
  if (desk.store.getSetting("news.telegramEdition") === "off") {
    return { sent: false, reason: "Daily Telegram digest is disabled; top breaking stories deliver directly to Telegram up to the daily cap." };
  }
  const target = destination(desk);
  if ("reason" in target) return { sent: false, reason: target.reason };
  const { chatId } = target, zone = ownerTimezone(desk.store);
  if (selection.edition !== localDate(now, zone)) return { sent: false, reason: "Only today's edition goes to Telegram." };
  const externalId = `${chatId}:news-edition:${desk.conversationId}:${selection.edition}`;
  const previous = desk.store.findMessageByExternal("telegram", externalId);
  if (previous) return { sent: false, already: previous.createdAt, reason: "Today's edition is already in Telegram. The app shows the new selection." };
  const latest = new Map(latestStories(desk.store, desk.conversationId).map(message => [message.story.id, message.story]));
  const post = editionPost(selection, selection.storyIds.flatMap(id => latest.get(id) ?? []), name, zone);
  try { return outcome(await desk.telegram!.sendToChat({ chatId, text: post.text, rich: post.html, files: [], externalId }), "edition"); }
  catch (error) { return { sent: false, reason: error instanceof Error ? error.message : String(error) }; }
}

/** «✍️ Пост» under a story's first post: a reader of the desk's chat asks for a draft of a post for the owner's channel from that
 * story. The button names the story's message, which fits Telegram's 64 bytes; a story id may not. */
const POST_BUTTON = "np:";
export const postButton = (messageId: string) => ({ text: "✍️ Пост", callback_data: POST_BUTTON + messageId });

/** The story a pressed button names, when the application itself posted that story to this chat. */
export function buttonStory(store: Store, data: string, chatId: string): { conversationId: string; storyId: string } | null {
  if (!data.startsWith(POST_BUTTON)) return null;
  const row = store.db.prepare("SELECT conversation_id AS conversation, story_id AS story FROM messages WHERE id=? AND story_json IS NOT NULL").get(data.slice(POST_BUTTON.length)) as { conversation: string; story: string } | undefined;
  return row && store.findMessageByExternal("telegram", storyPost(chatId, row.conversation, row.story)) ? { conversationId: row.conversation, storyId: row.story } : null;
}

/** A draft as the chat reads it under the story's card. Nothing here publishes it: the reader copies it. */
export const draftReply = (post: NewsPost): string => post.status === "ready"
  ? ["**Черновик поста**", post.text, ...post.note ? [`_${plain(oneLine(post.note))}_`] : []].join("\n\n")
  : `Черновик не получился: ${plain(oneLine(post.error ?? "попросите ещё раз"))}`;

/** Writes the draft a button asked for and answers with it once, silently, under the card it was asked from. */
export async function draftFromCard(desk: { store: Store; telegram: TelegramAdapter; chatId: string; submit: Submit }, story: { conversationId: string; storyId: string }, cardMessageId: number | undefined, byOwner: boolean): Promise<void> {
  const { post, completion } = await requestPost(desk.store, desk.submit, story.conversationId, { storyIds: [story.storyId], channel: "telegram" }, byOwner);
  const written = await completion;
  await desk.telegram.sendToChat({ chatId: desk.chatId, text: draftReply(written), files: [], externalId: `${desk.chatId}:news-post:${post.id}:${written.updatedAt}`, silent: true,
    ...cardMessageId ? { replyTo: cardMessageId } : {} });
}
