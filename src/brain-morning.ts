import type { Memory } from "./ask.js";

/**
 * Morning Brain Card bridge: pulls overnight Entity Atlas deltas (open commitments,
 * numeric contradictions, expiring personal documents, stale pinned answers, and
 * isolated guest notes) from connected MCP memories and formats concise Keep / Undo
 * card payloads for OpenStrudel's existing Cards UI. Zero extra dashboards.
 */

export type MorningItemKind =
  | "contradiction"
  | "open_loop"
  | "expiring_doc"
  | "stale_pin"
  | "guest_note";

export interface MorningDeltaItem {
  itemId: string;
  kind: MorningItemKind;
  title: string;
  summary: string;
  entityId?: string;
  dueDate?: string | null;
  memory: string;
}

export interface MorningCardDraft {
  key: string;
  kind: "answer" | "due";
  title: string;
  reason: string;
  due?: string;
  about: string;
  choices: Array<{ id: "keep" | "undo"; label: string; role: "primary" | "plain" }>;
  memory: string;
  itemId: string;
}

async function callMemoryTool(
  memory: Pick<Memory, "url" | "headers">,
  name: string,
  args: Record<string, unknown>,
  timeoutMs = 6_000,
): Promise<any> {
  const headers = new Headers(memory.headers);
  headers.set("content-type", "application/json");
  headers.set("accept", "application/json, text/event-stream");
  const res = await fetch(memory.url, {
    method: "POST",
    redirect: "error",
    headers,
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const raw = text.startsWith("event:") || text.startsWith("data:")
    ? text.split("\n").find((l) => l.startsWith("data:"))?.slice(5) ?? "{}"
    : text;
  const parsed = JSON.parse(raw);
  if (parsed.error || parsed.result?.isError) throw new Error(parsed.error?.message || "Tool error");
  const sc = parsed.result?.structuredContent;
  if (sc && typeof sc === "object") return "result" in sc ? sc.result : sc;
  const contentText = (parsed.result?.content ?? []).find((c: any) => c?.type === "text")?.text;
  return contentText ? JSON.parse(contentText) : null;
}

/** Collect pending overnight items across every memory exposing `atlas_morning`. */
export async function fetchMorningDeltas(
  from: Memory[],
  options: { nowDay?: string; timeoutMs?: number } = {},
): Promise<{ items: MorningDeltaItem[]; unreachable: string[] }> {
  const eligible = from.filter((m) => m.readOnly.includes("atlas_morning"));
  const items: MorningDeltaItem[] = [];
  const unreachable: string[] = [];
  await Promise.all(
    eligible.map(async (memory) => {
      try {
        const res = await callMemoryTool(
          memory,
          "atlas_morning",
          options.nowDay ? { nowDay: options.nowDay } : {},
          options.timeoutMs ?? 6_000,
        );
        for (const row of Array.isArray(res?.items) ? res.items : []) {
          if (typeof row?.itemId === "string" && typeof row?.title === "string") {
            items.push({
              itemId: row.itemId,
              kind: row.kind,
              title: row.title.slice(0, 60),
              summary: String(row.summary ?? "").slice(0, 400),
              ...(typeof row.entityId === "string" ? { entityId: row.entityId } : {}),
              ...(typeof row.dueDate === "string" ? { dueDate: row.dueDate } : {}),
              memory: memory.name,
            });
          }
        }
      } catch {
        unreachable.push(memory.name);
      }
    }),
  );
  return { items: items.slice(0, 12), unreachable };
}

/** Turn overnight delta items into compact OpenStrudel Card payloads (Keep / Undo). */
export function buildMorningCards(items: MorningDeltaItem[], russian = false): MorningCardDraft[] {
  return items.map((item) => ({
    key: `morning:${item.memory}:${item.itemId}`,
    kind: item.kind === "open_loop" && item.dueDate ? "due" : "answer",
    title: item.title.slice(0, 60),
    reason: item.summary,
    ...(item.dueDate ? { due: item.dueDate } : {}),
    about: `morning:${item.kind}`,
    choices: [
      { id: "keep", label: russian ? "Оставить" : "Keep", role: "primary" },
      { id: "undo", label: russian ? "Отменить" : "Undo", role: "plain" },
    ],
    memory: item.memory,
    itemId: item.itemId,
  }));
}

/** Dispatch a user's Keep / Undo press back to the memory that owns the delta item. */
export function applyMorningDecision(
  memory: Pick<Memory, "url" | "headers">,
  itemId: string,
  decision: "keep" | "undo",
  reason?: string,
): Promise<{ itemId: string; decision: "keep" | "undo" }> {
  return callMemoryTool(memory, "atlas_morning_decide", {
    itemId,
    decision,
    ...(reason ? { reason } : {}),
  }).then((res) => ({ itemId: res?.itemId ?? itemId, decision: res?.decision ?? decision }));
}

/**
 * Calm Morning Brief formatter for the 1 Telegram Orchestrator Bot (max 7 bullets + 1 quiet
 * link to OpenStrudel App News Desk; zero routine news spam in Telegram).
 */
export function buildCalmMorningBrief(options: {
  deltas: MorningDeltaItem[];
  t1Items?: Array<{ subject: string; summary: string }>;
  newsLeadsCount?: number;
  hasRazbor?: boolean;
  appUrl?: string;
  russian?: boolean;
}): { text: string; bullets: string[]; silent: true } {
  const ru = Boolean(options.russian);
  const bullets: string[] = [];
  for (const item of options.deltas.slice(0, 4)) {
    const due = item.dueDate ? ` (${item.dueDate})` : "";
    bullets.push(`• ${item.title}${due}: ${item.summary.slice(0, 120)}`);
  }
  for (const t1 of (options.t1Items ?? []).slice(0, Math.max(0, 6 - bullets.length))) {
    bullets.push(`• ${t1.subject || t1.summary.slice(0, 100)}`);
  }
  if ((options.newsLeadsCount ?? 0) > 0) {
    const link = options.appUrl ?? "openstrudel://news";
    const razbor = options.hasRazbor ? (ru ? ", 1 Разбор" : ", 1 Razbor") : "";
    bullets.push(
      ru
        ? `• Утренняя газета готова (${options.newsLeadsCount} главных${razbor}) -> Открыть в OpenStrudel (${link})`
        : `• Morning Newspaper ready (${options.newsLeadsCount} leads${razbor}) -> Open in OpenStrudel (${link})`,
    );
  }
  const heading = ru ? "Утренний бриф" : "Morning Brief";
  const text = bullets.length
    ? `${heading}\n\n${bullets.slice(0, 7).join("\n")}`
    : ru
      ? `${heading}\n\nВсё спокойно. Срочных дел нет.`
      : `${heading}\n\nAll calm. No urgent items awaiting your tap.`;
  return { text, bullets: bullets.slice(0, 7), silent: true };
}
