import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.js";
import { warmResponsesAskEngine } from "../src/ask.js";
import { AttentionTriageStore, classifyAttention } from "../src/triage.js";
import { receiveNotification } from "../src/notification-hook.js";
import { buildCalmMorningBrief } from "../src/brain-morning.js";
import { Scheduler } from "../src/scheduler.js";
import { AppUpdater } from "../src/app-updater.js";
import { employeeTools } from "../src/personality.js";
import { Interactions } from "../src/interactions.js";
import { evaluateNewsQuality, parseStory, publishEdition, publishStory } from "../src/news.js";
import { deliverEdition, deliverStory } from "../src/news-telegram.js";

function withStore<T>(fn: (store: Store) => Promise<T> | T): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "os-ship1c-"));
  const store = new Store(join(dir, "home.sqlite"));
  return Promise.resolve(fn(store)).finally(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

describe("Ship 1C+3: Warm Fast Ask, 3-Tier Attention Triage, Calm Brief & App-Only News Desk", () => {
  it("warmResponsesAskEngine executes tool calls over direct Responses API without spawning Codex CLI", async () => {
    let calls = 0;
    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls += 1;
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (calls === 1) {
        return new Response(
          JSON.stringify({
            id: "resp_1",
            output: [
              {
                type: "function_call",
                call_id: "call_1",
                name: "open",
                arguments: JSON.stringify({ n: 1 }),
              },
            ],
            usage: { input_tokens: 400, output_tokens: 40 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      expect(body.previous_response_id).toBe("resp_1");
      return new Response(
        JSON.stringify({
          id: "resp_2",
          output_text: "OpenAI API $500 charge belongs to ski500mos@gmail.com [1].",
          usage: { input_tokens: 600, output_tokens: 30 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const askEngine = warmResponsesAskEngine({
      apiKey: "sk-test",
      defaultModel: "gpt-5.4-mini",
      fetchImpl: fakeFetch,
    });
    const controller = new AbortController();
    let usageTokens = 0;
    const out = await askEngine(controller.signal, async (engine) =>
      engine.run("Who owns the $500 OpenAI charge?", {
        tools: {
          definitions: [
            {
              type: "function",
              name: "open",
              description: "Open evidence",
              inputSchema: { type: "object", properties: { n: { type: "integer" } } },
            },
          ],
          call: async () => ({ text: "Account ski500mos@gmail.com $500 2026-10-30" }),
        },
        onEvent: (e) => {
          if (e.type === "turn.usage") usageTokens = (e.payload as any).totalTokens;
        },
      }),
    );

    expect(calls).toBe(2);
    expect(out.response).toContain("ski500mos@gmail.com [1]");
    expect(usageTokens).toBe(1070);
  });

  it("3-Tier Attention Triage catches critical emails, enforces 6h escalation, caps sound <= 3/day, and silences EN/RU spam", async () => {
    await withStore((store) => {
      const triage = new AttentionTriageStore(store);
      const t0Base = new Date("2026-12-06T08:00:00Z");

      const vat = triage.record(
        {
          id: "em-vat",
          source: "gmail",
          sender: "tax@stripe.com",
          subject: "Action required by tomorrow: EU VAT confirmation",
          body: "Confirm VAT registration within 22 hours.",
          deadlineHours: 22,
        },
        t0Base,
      );
      expect(vat.tier).toBe("T0_INTERRUPT");
      expect(vat.sound).toBe(true);
      expect(vat.escalateAfterHours).toBe(6);

      // Fake EN + RU urgent promos must NEVER interrupt
      const fakeEn = classifyAttention({
        id: "em-promo-en",
        source: "gmail",
        sender: "promo@saas.io",
        subject: "URGENT: Your 50% off Black Friday discount expires in 2 hours!",
        body: "Click to claim coupon or unsubscribe.",
      });
      expect(fakeEn.tier).toBe("T2_SILENT");

      const fakeRu = classifyAttention({
        id: "em-promo-ru",
        source: "gmail",
        sender: "promo@courses.ru",
        subject: "Срочно! Скидка 70% на вебинар сгорает сегодня",
        body: "Успейте купить по промокоду.",
      });
      expect(fakeRu.tier).toBe("T2_SILENT");

      // Already-replied critical thread stays silent
      const replied = classifyAttention({
        id: "em-replied",
        source: "gmail",
        sender: "tax@stripe.com",
        subject: "Action required: EU VAT",
        body: "Thanks, confirmed.",
        alreadyReplied: true,
      });
      expect(replied.tier).toBe("T2_SILENT");

      // 6-hour unacked escalation fires at +6h05m, stops after ack or markEscalated
      expect(triage.dueEscalations(new Date("2026-12-06T12:00:00Z"))).toHaveLength(0);
      const due = triage.dueEscalations(new Date("2026-12-06T14:05:00Z"));
      expect(due).toHaveLength(1);
      expect(due[0]!.id).toBe("em-vat");
      triage.markEscalated("em-vat");
      expect(triage.dueEscalations(new Date("2026-12-06T16:00:00Z"))).toHaveLength(0);

      // Sound cap <= 3/day on T0 alerts
      for (const id of ["em-2", "em-3", "em-4"]) {
        triage.record(
          {
            id,
            source: "server",
            sender: "alerts@wai-web-prod",
            subject: "CRITICAL: Disk full PostgreSQL crashed",
            body: "Disk usage at 98%",
          },
          t0Base,
        );
      }
      const fourth = triage.record(
        {
          id: "em-4",
          source: "server",
          sender: "alerts@wai-web-prod",
          subject: "CRITICAL: Disk full PostgreSQL crashed",
          body: "Disk usage at 98%",
        },
        t0Base,
      );
      expect(fourth.tier).toBe("T0_INTERRUPT");
      expect(fourth.sound).toBe(false);
    });
  });

  it("notification-hook suppresses T2 spam silently when triage.enabled=true", async () => {
    await withStore(async (store) => {
      store.setSetting("triage.enabled", "true");
      let tgSent = 0;
      const fakeTelegram = {
        deliveryTarget: () => undefined,
        sendToChat: async () => {
          tgSent += 1;
          return { sent: true, status: "delivered", chatId: "123", telegramMessageIds: ["1"] };
        },
      } as any;

      const [code, payload] = await receiveNotification(store, fakeTelegram, ["123"], "gh-ci-1", {
        text: "[openstrudel] Dependabot: Bump lodash + CI build succeeded",
        sender: "notifications@github.com",
      });
      expect(code).toBe(200);
      expect((payload as any).status).toBe("suppressed_t2");
      expect(tgSent).toBe(0);
    });
  });

  it("Board F news quality gate grades stories and app_only mode eliminates Telegram news overload", async () => {
    await withStore(async (store) => {
      const conv = store.getOrCreateConversation({ channel: "api", externalId: "news-desk-test" });
      const goodStory = parseStory({
        storyId: "sber-gigaam-v4",
        edition: null,
        rank: null,
        section: "Voice & ASR",
        status: "Разбор",
        title: "Sber releases MIT GigaAM-v4: 3.51% RU FLEURS, 45% crowd-pause gap",
        summary: "Clean Russian WER reached 3.51%, while noisy crowd pauses failed 45% of utterances.",
        body: "Full verified technical analysis.",
        view: "Use as clean Russian teacher for OpenRamble Voice v5.",
        check: "Measure WER on Mik's dictations.",
        verification: "Read GitHub release and paper table 2.",
        eventAt: "2026-12-06T06:00:00Z",
        change: null,
        sources: [{ title: "GitHub GigaAM", url: "https://github.com/salute-developers/GigaAM", role: "Первоисточник", publishedAt: null }],
        telegram: "card",
        image: "https://raw.githubusercontent.com/salute-developers/GigaAM/main/bench-chart.png",
        numbers: [
          { value: "3.51%", label: "RU FLEURS WER" },
          { value: "45.0%", label: "Crowd-pause failure rate" },
        ],
        topics: ["Sber", "GigaAM"],
      });

      const report = evaluateNewsQuality(goodStory);
      expect(report.pass).toBe(true);
      expect(report.primaryVerified).toBe(true);
      expect(report.matchedProjects).toContain("OpenRamble");

      const published = publishStory(store, conv.id, {
        ...goodStory,
        storyId: goodStory.id,
      });
      publishEdition(store, conv.id, {
        edition: "2026-12-06",
        storyIds: [goodStory.id],
        title: "Morning Desk",
        intro: null,
        top: 3,
      });

      // With app_only mode active, ZERO news cards or editions flood Telegram
      store.setSetting("news.telegramMode", "app_only");
      let tgCalls = 0;
      const fakeTelegram = {
        enabled: () => true,
        sendToChat: async () => {
          tgCalls += 1;
          return { sent: true, status: "delivered", telegramMessageIds: ["99"] };
        },
      } as any;

      const storyRes = await deliverStory({ store, telegram: fakeTelegram, conversationId: conv.id, chatId: "123" }, published.messageId);
      const edRes = await deliverEdition({ store, telegram: fakeTelegram, conversationId: conv.id, chatId: "123" }, "News Desk", new Date("2026-12-06T07:00:00Z"));
      expect(storyRes?.sent).toBe(false);
      expect(edRes?.sent).toBe(false);
      expect(tgCalls).toBe(0);

      // Calm Morning Brief emits ONE silent link to OpenStrudel App News Desk
      const brief = buildCalmMorningBrief({
        deltas: [
          {
            itemId: "d1",
            kind: "expiring_doc",
            title: "Split villa lease",
            summary: "Renews in 42 days",
            dueDate: "2027-01-17",
            memory: "personal:mik",
          },
        ],
        newsLeadsCount: 3,
        hasRazbor: true,
        russian: false,
      });
      expect(brief.silent).toBe(true);
      expect(brief.bullets.length).toBeLessThanOrEqual(7);
      expect(brief.text).toContain("Morning Newspaper ready (3 leads, 1 Razbor) -> Open in OpenStrudel");
    });
  });

  it("Scheduler delivers 6h unacked T0 escalations once and employeeTools exposes 4 app_* tools", async () => {
    await withStore(async (store) => {
      store.setSetting("triage.enabled", "true");
      const triage = new AttentionTriageStore(store);
      triage.record(
        {
          id: "esc-1",
          source: "gmail",
          sender: "tax@porezna.hr",
          subject: "PDV deadline tomorrow",
          body: "Please pay VAT within 24 hours.",
          deadlineHours: 24,
          chatId: "555",
        },
        new Date("2026-12-06T08:00:00Z"),
      );

      const delivered: Array<{ chat: string; text: string; key: string }> = [];
      const scheduler = new Scheduler(store, { cards: undefined } as any);
      scheduler.deliver = async (chat, text, key) => {
        delivered.push({ chat, text, key });
      };

      await scheduler.tick(new Date("2026-12-06T14:30:00Z"));
      expect(delivered).toHaveLength(1);
      expect(delivered[0]!.chat).toBe("555");
      expect(delivered[0]!.key).toBe("triage-escalation:esc-1");
      expect(delivered[0]!.text).toContain("PDV deadline tomorrow");

      // Second tick must not send duplicate escalations
      (scheduler as any).triageChecked = 0;
      await scheduler.tick(new Date("2026-12-06T16:00:00Z"));
      expect(delivered).toHaveLength(1);

      // employeeTools dynamically wires the 4 app_* tools when apps.registry.v1 exists
      store.setSetting(
        "apps.registry.v1",
        JSON.stringify({
          aigid: {
            repo: "mikwiseman/aigid",
            defaultBranch: "main",
            approvers: { owners: ["111"], devices: [], groups: [] },
            targets: { ios: { kind: "xcode_cloud", branchPrefix: "release/testflight-" } },
          },
        }),
      );
      const updater = new AppUpdater(store, process.cwd());
      const conv = store.primaryConversation();
      const tools = employeeTools(store, {} as any, new Interactions(), {
        profile: null,
        conversationId: conv.id,
        messageId: "m1",
        channel: "api",
        byOwner: true,
        appUpdater: updater,
      });
      const names = tools.definitions.map((t) => t.name);
      expect(names).toEqual(expect.arrayContaining(["app_inspect", "app_propose", "app_approve", "app_status"]));
    });
  });
});
