import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import {
  BOT_GROUP_COLLAPSED_PREF_KEY,
  setBotGroupCollapsedInJson,
} from "@/lib/botSidebarGrouping";
import { hubPrefsStorage, resetHubPrefsForTests } from "@/lib/hubPrefs";

vi.mock("@/lib/useHubPref", () => ({
  useHubPref: (key: string) => [
    hubPrefsStorage.getItem(key),
    (next: string | null) => {
      if (next === null) hubPrefsStorage.removeItem(key);
      else hubPrefsStorage.setItem(key, next);
    },
  ],
}));
import type { UnifiedSpace } from "@/lib/unifiedSpaces";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { PRECISION_NAV_ITEMS } from "./PrecisionDesktopShell.web";
import { PrecisionSidebar } from "./PrecisionSidebar.web";

function makeAgent(
  id: string,
  patch: Partial<PrecisionAgentMember> = {},
): PrecisionAgentMember {
  return {
    id,
    terminalId: `term-${id}`,
    machineId: "m1",
    name: `Bot ${id}`,
    handle: id,
    role: "Role",
    status: "idle",
    unread: false,
    waitingCount: 0,
    group: null,
    ...patch,
  };
}

function renderSidebar(opts: {
  agents: PrecisionAgentMember[];
  activeSpaceId?: string;
  unifiedSpaces?: UnifiedSpace[];
}) {
  return renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(PrecisionSidebar, {
        tauriDesktop: false,
        isMacTauri: false,
        navItems: PRECISION_NAV_ITEMS,
        activeNav: "bots",
        onSelectNav: () => {},
        agents: opts.agents,
        activeSpaceId: opts.activeSpaceId ?? "sp-ops",
        unifiedSpaces: opts.unifiedSpaces ?? [],
        activeThread: null,
        regularThreads: [],
        formatThreadRef: (r) => r.ref,
        onTriggerCommandPalette: () => {},
        onSelectAgent: () => {},
        onOpenAgentProfile: () => {},
        onSelectThread: () => {},
        onDeleteThread: () => {},
        relayLabel: "LAN",
        relayDotVariant: "ok",
        resolvedTheme: "light",
        accent: "indigo",
      }),
    ),
  );
}

describe("PrecisionSidebar Bot grouping & quick filter", () => {
  afterEach(() => {
    resetHubPrefsForTests();
  });

  it("keeps flat list without group headers when no Bot has a group (zero regression)", () => {
    const html = renderSidebar({
      agents: [makeAgent("a1", { name: "Alpha" }), makeAgent("a2", { name: "Beta" })],
    });
    expect(html).toContain("Alpha");
    expect(html).toContain("Beta");
    expect(html).not.toContain("precision-bot-group-toggle-");
    expect(html).not.toContain("precision-agents-quick-filter");
  });

  it("renders Space-ordered collapsible groups and aggregates unread & waiting badges when collapsed", () => {
    const collapsedJson = setBotGroupCollapsedInJson(
      null,
      "sp-ops",
      "调研 / 问卷中",
      true,
    );
    hubPrefsStorage.setItem(BOT_GROUP_COLLAPSED_PREF_KEY, collapsedJson);

    const space: UnifiedSpace = {
      id: "sp-ops",
      name: "建站运营",
      kind: "local",
      color: "#2563eb",
      localSpaceId: "sp-ops",
      cloudListId: null,
      cloudListKey: null,
      orgId: null,
      orgName: null,
      orgSlug: null,
      openTaskCount: 0,
      botGroupOrder: ["核心中台", "调研 / 问卷中"],
    };

    const html = renderSidebar({
      activeSpaceId: "sp-ops",
      unifiedSpaces: [space],
      agents: [
        makeAgent("s1", {
          name: "俪侨项目",
          group: "调研 / 问卷中",
          unread: true,
          waitingCount: 2,
          status: "waiting",
        }),
        makeAgent("s2", {
          name: "蓝俪项目",
          group: "调研 / 问卷中",
          unread: true,
        }),
        makeAgent("c1", { name: "建站总控", group: "核心中台" }),
        makeAgent("u1", { name: "临时助手", group: null }),
      ],
    });

    // Group ordering matches Space botGroupOrder, with ungrouped trailing
    const coreIdx = html.indexOf("precision-bot-group-核心中台");
    const surveyIdx = html.indexOf("precision-bot-group-调研 / 问卷中");
    const ungroupedIdx = html.indexOf("precision-bot-group-__ungrouped__");
    expect(coreIdx).toBeGreaterThan(-1);
    expect(surveyIdx).toBeGreaterThan(coreIdx);
    expect(ungroupedIdx).toBeGreaterThan(surveyIdx);

    // Expanded group shows its Bot
    expect(html).toContain("建站总控");
    // Collapsed group hides its Bots but aggregates unread (2) and waiting (2) badges on header
    expect(html).not.toContain("俪侨项目");
    expect(html).not.toContain("蓝俪项目");
    expect(html).toContain('data-testid="precision-bot-group-unread-调研 / 问卷中"');
    expect(html).toContain('data-testid="precision-bot-group-waiting-调研 / 问卷中"');
  });

  it("shows quick filter input when Space has more than 10 Bots", () => {
    const many = Array.from({ length: 11 }, (_, idx) =>
      makeAgent(`b${idx}`, { name: `Bot ${idx}` }),
    );
    const html = renderSidebar({ agents: many });
    expect(html).toContain('data-testid="precision-agents-quick-filter"');
  });
});
