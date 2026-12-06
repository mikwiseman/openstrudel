import { createHash } from "node:crypto";
import type { Store } from "./store.js";

/**
 * 3-Tier Attention Triage & 6-Hour Critical Escalation Engine (Suite S15).
 * Prevents critical emails (Stripe VAT, Legal Inc, Wise failures, outages, client blockers)
 * from getting lost in notification floods while keeping Telegram calm (<= 3 T0 pushes/day).
 */

export type TriageTier = "T0_INTERRUPT" | "T1_DIGEST" | "T2_SILENT";

export interface TriageInput {
  id: string;
  source: "gmail" | "telegram" | "wise" | "tbank" | "stripe" | "server" | "calendar" | "atlas" | "hook";
  sender?: string;
  subject?: string;
  body: string;
  receivedAt?: string;
  deadlineHours?: number | null;
  alreadyReplied?: boolean;
  isPromo?: boolean;
  isAutomated?: boolean;
  chatId?: string;
}

export interface TriageDecision {
  id: string;
  tier: TriageTier;
  reason: string;
  sound: boolean;
  escalateAfterHours: number | null;
  digestBucket: "urgent" | "morning_brief" | "silent_index";
}

const PROMO_RE =
  /\b(unsubscribe|black friday|cyber monday|discount|coupon|webinar|sale ends|limited offer|promo code|newsletter|digest from|weekly roundup)\b|скидк|распродаж|вебинар|промокод|отписаться|дайджест от|акция сгорает/iu;
const CI_SPAM_RE =
  /\b(dependabot|github actions|workflow run|build succeeded|ci passed|merge pull request|bump .* from|receipt for your|your receipt from|uber trip|apple invoice #|delivered your order|tracking number)\b|квитанция об оплате|чек от яндекс|доставка заказа/iu;
const CRITICAL_DOMAIN_RE =
  /(stripe\.com|legalinc|irs\.gov|tax|wise\.com|tbank|tinkoff|openai\.com|anthropic\.com|cloudflare|github\.com\/security|wai-web-prod|apple\.com.*review|appstoreconnect)/i;
const CRITICAL_SIGNAL_RE =
  /\b(vat|franchise tax|legal notice|subpoena|lawsuit|account suspended|account locked|payment failed|transfer rejected|wire rejected|chargeback|fraud alert|security alert|unauthorized login|disk full|postgresql crashed|database down|outage|502 bad gateway|hard cap reached|quota exceeded|rate limit.*429|action required|overdue|expires? tomorrow|due tomorrow|deadline tomorrow|app store review.*rejected)\b|налогов\w*\s+требован|блокировк\w*\s+сч[её]т|плат[её]ж\s+отклон|перевод\s+отклон|сервер\s+упал|диск\s+заполнен|срочно.*подпис|претензи|судебн/iu;
const DIGEST_SIGNAL_RE =
  /\b(renew|expir|passport|lease|villa|contract|annex|weekly review|lesson report|schedule|follow-?up|draft ready|invoice|retainer|meeting summary|action items)\b|итоги встреч|расписани|отч[её]т|продлен|договор|паспорт|вилла|аренд|черновик готов|созвон/iu;

const MAX_DAILY_T0_SOUND = 3;

export function classifyAttention(item: TriageInput): TriageDecision {
  const sender = String(item.sender ?? "").toLowerCase();
  const text = `${item.subject ?? ""} ${item.body ?? ""}`.trim();

  if (item.alreadyReplied) {
    return {
      id: item.id,
      tier: "T2_SILENT",
      reason: "already_replied",
      sound: false,
      escalateAfterHours: null,
      digestBucket: "silent_index",
    };
  }
  if (item.isPromo || PROMO_RE.test(text)) {
    return {
      id: item.id,
      tier: "T2_SILENT",
      reason: "promo_or_newsletter_suppressed",
      sound: false,
      escalateAfterHours: null,
      digestBucket: "silent_index",
    };
  }
  if ((item.isAutomated && item.source !== "server" && !CRITICAL_SIGNAL_RE.test(text)) || CI_SPAM_RE.test(text)) {
    return {
      id: item.id,
      tier: "T2_SILENT",
      reason: "automated_ci_or_receipt_suppressed",
      sound: false,
      escalateAfterHours: null,
      digestBucket: "silent_index",
    };
  }

  const criticalDomain = CRITICAL_DOMAIN_RE.test(sender) || item.source === "server";
  const criticalSignal = CRITICAL_SIGNAL_RE.test(text);
  const urgentDeadline = typeof item.deadlineHours === "number" && item.deadlineHours >= 0 && item.deadlineHours <= 48;

  if (criticalSignal || (criticalDomain && urgentDeadline) || (item.source === "server" && /critical|down|crash|full|fail|oom/i.test(text))) {
    return {
      id: item.id,
      tier: "T0_INTERRUPT",
      reason: criticalSignal ? "critical_signal_detected" : "critical_domain_within_48h",
      sound: true,
      escalateAfterHours: 6,
      digestBucket: "urgent",
    };
  }

  if (
    DIGEST_SIGNAL_RE.test(text) ||
    item.source === "atlas" ||
    item.source === "calendar" ||
    /@waiwai\.is$/i.test(sender)
  ) {
    return {
      id: item.id,
      tier: "T1_DIGEST",
      reason: "bundled_for_morning_brief",
      sound: false,
      escalateAfterHours: null,
      digestBucket: "morning_brief",
    };
  }

  return {
    id: item.id,
    tier: "T2_SILENT",
    reason: "low_signal_indexed_silently",
    sound: false,
    escalateAfterHours: null,
    digestBucket: "silent_index",
  };
}

export interface EscalationItem {
  id: string;
  source: string;
  sender: string;
  subject: string;
  summary: string;
  chatId: string | null;
  createdAt: string;
  escalateAt: string;
  escalationCount: number;
}

/** Persistent SQLite triage ledger supporting <= 3/day sound budgeting and 6-hour unacked escalation. */
export class AttentionTriageStore {
  constructor(private readonly store: Store) {
    this.store.db.exec(`
      CREATE TABLE IF NOT EXISTS attention_triage (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        sender TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        body_sha256 TEXT NOT NULL,
        tier TEXT NOT NULL,
        reason TEXT NOT NULL,
        sound INTEGER NOT NULL DEFAULT 0,
        chat_id TEXT,
        created_at TEXT NOT NULL,
        escalate_at TEXT,
        acknowledged_at TEXT,
        escalation_count INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_attention_triage_escalate
        ON attention_triage(tier, acknowledged_at, escalate_at);
    `);
  }

  record(input: TriageInput, now = new Date()): TriageDecision {
    const base = classifyAttention(input);
    const createdAt = input.receivedAt ?? now.toISOString();
    const dayPrefix = createdAt.slice(0, 10);
    let sound = base.sound;
    if (base.tier === "T0_INTERRUPT") {
      const todayCount = Number(
        (this.store.db
          .prepare(
            `SELECT COUNT(*) AS n FROM attention_triage
             WHERE tier = 'T0_INTERRUPT' AND sound = 1 AND substr(created_at, 1, 10) = ? AND id <> ?`,
          )
          .get(dayPrefix, input.id) as { n?: number } | undefined)?.n ?? 0,
      );
      if (todayCount >= MAX_DAILY_T0_SOUND) {
        sound = false;
      }
    }
    const escalateAt =
      base.escalateAfterHours != null
        ? new Date(Date.parse(createdAt) + base.escalateAfterHours * 3_600_000).toISOString()
        : null;
    const hash = createHash("sha256").update(input.body).digest("hex");
    this.store.db
      .prepare(
        `INSERT INTO attention_triage
          (id, source, sender, subject, summary, body_sha256, tier, reason, sound, chat_id, created_at, escalate_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           tier = excluded.tier,
           reason = excluded.reason,
           sound = excluded.sound`,
      )
      .run(
        input.id,
        input.source,
        input.sender ?? "",
        (input.subject ?? "").slice(0, 160),
        input.body.trim().slice(0, 400),
        hash,
        base.tier,
        base.reason,
        sound ? 1 : 0,
        input.chatId ?? null,
        createdAt,
        escalateAt,
      );
    return { ...base, sound };
  }

  acknowledge(id: string, now = new Date()): boolean {
    const res = this.store.db
      .prepare(`UPDATE attention_triage SET acknowledged_at = ? WHERE id = ? AND acknowledged_at IS NULL`)
      .run(now.toISOString(), id);
    return Number(res.changes ?? 0) > 0;
  }

  /** Return critical T0 items still unread/unreplied past their 6-hour escalation threshold (max 1 follow-up). */
  dueEscalations(now = new Date()): EscalationItem[] {
    const rows = this.store.db
      .prepare(
        `SELECT id, source, sender, subject, summary, chat_id AS chatId, created_at AS createdAt, escalate_at AS escalateAt, escalation_count AS escalationCount
         FROM attention_triage
         WHERE tier = 'T0_INTERRUPT'
           AND acknowledged_at IS NULL
           AND escalation_count = 0
           AND escalate_at IS NOT NULL
           AND escalate_at <= ?
         ORDER BY created_at ASC
         LIMIT 5`,
      )
      .all(now.toISOString()) as unknown as EscalationItem[];
    return rows;
  }

  markEscalated(id: string): void {
    this.store.db
      .prepare(`UPDATE attention_triage SET escalation_count = escalation_count + 1 WHERE id = ?`)
      .run(id);
  }

  pendingDigest(limit = 7): Array<{ id: string; source: string; sender: string; subject: string; summary: string; createdAt: string }> {
    return this.store.db
      .prepare(
        `SELECT id, source, sender, subject, summary, created_at AS createdAt
         FROM attention_triage
         WHERE tier = 'T1_DIGEST' AND acknowledged_at IS NULL
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(limit) as Array<{ id: string; source: string; sender: string; subject: string; summary: string; createdAt: string }>;
  }
}
