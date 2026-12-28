import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { AGENT_SETTINGS_NAV_GROUPS } from "./PrecisionBotSettingsDrawer.web";
import { PrecisionOpsDebugTab } from "./PrecisionOpsDebugTab.web";

describe("Unified Agent Settings IA (3 groups x 9 destinations)", () => {
  it("organizes all 9 authoritative Agent Settings destinations into 3 semantic groups without duplicates", () => {
    expect(AGENT_SETTINGS_NAV_GROUPS.map((g) => g.labelZh)).toEqual([
      "本体与能力",
      "自动化与外联",
      "运行与调试",
    ]);
    const allSections = AGENT_SETTINGS_NAV_GROUPS.flatMap((g) => [...g.sections]);
    expect(allSections).toEqual([
      "profile",
      "instructions",
      "skills",
      "memory",
      "routines",
      "channels",
      "notifications",
      "runtime",
      "debug",
    ]);
    expect(new Set(allSections).size).toBe(9);
  });

  it("de-customerizes the Debug sandbox when embedded via lockedBot with no customer history", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionOpsDebugTab, {
          spaceId: "sp-dev",
          spaceName: "Webmux",
          bots: [
            {
              id: "bot-webmux",
              name: "webmux 开发",
              handle: "webmux",
              role: "全栈开发",
              spaceId: "sp-dev",
            },
          ],
          lockedBot: true,
          initialState: { customers: [] },
        }),
      }),
    );

    // No redundant Bot selector or customer-replay toggle for a general dev Bot
    expect(html).not.toContain('data-testid="ops-debug-bot-select"');
    expect(html).not.toContain('data-testid="ops-debug-mode-toggle"');
    expect(html).toContain("只读试考沙盒 · 仅本人可见 · 不写入记忆 · 不外发消息");

    // When customer history exists, the customer-replay mode toggle appears on demand
    const htmlWithCustomers = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionOpsDebugTab, {
          spaceId: "sp-sales",
          spaceName: "Sales",
          bots: [
            {
              id: "bot-sales",
              name: "外贸跟单",
              handle: "alex",
              role: "客服跟单",
              spaceId: "sp-sales",
            },
          ],
          lockedBot: true,
          initialState: {
            customers: [
              {
                customerId: "cust-1",
                customerName: "Acme",
                lastTurnAt: 1_700_000_000_000,
                sessionCount: 2,
              },
            ],
          },
        }),
      }),
    );
    expect(htmlWithCustomers).not.toContain('data-testid="ops-debug-bot-select"');
    expect(htmlWithCustomers).toContain('data-testid="ops-debug-mode-toggle"');
  });
});
