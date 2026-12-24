import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import type { BotGroupDetail, BotGroupSummary } from "@/lib/botGroupsApi";
import { PRECISION_NAV_ITEMS, type PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { PrecisionBotGroupChat } from "./PrecisionBotGroupChat.web";
import { PrecisionSidebar } from "./PrecisionSidebar.web";

function makeAgent(id: string, name: string, handle: string): PrecisionAgentMember {
  return {
    id,
    terminalId: `term-${id}`,
    machineId: "m1",
    name,
    handle,
    role: "Engineer",
    status: "idle",
    unread: false,
    waitingCount: 0,
  };
}

describe("PrecisionBotGroupChat & PrecisionSidebar Groups section", () => {
  afterEach(() => {
    odkQueryClient.clear();
  });

  it("renders group header, stop circuit-breaker button, handoff badge, and mention chips", () => {
    const detail: BotGroupDetail = {
      id: "grp-1",
      user_id: "u1",
      space_id: null,
      name: "Release War Room",
      stopped_through_seq: 0,
      latest_seq: 2,
      created_at: 1700000000000,
      updated_at: 1700000001000,
      members: [
        {
          group_id: "grp-1",
          bot_id: "b1",
          bot_name: "Alice",
          bot_handle: "alice",
          bot_role: "Architect",
          sleep_state: "active",
          last_seen_seq: 2,
          added_at: 1700000000000,
        },
        {
          group_id: "grp-1",
          bot_id: "b2",
          bot_name: "Bob",
          bot_handle: "bob",
          bot_role: "Builder",
          sleep_state: "active",
          last_seen_seq: 2,
          added_at: 1700000000000,
        },
      ],
      messages: [
        {
          id: "m1",
          group_id: "grp-1",
          seq: 1,
          author_kind: "owner",
          author_bot_id: null,
          author_name: "Owner",
          text: "@alice please review release notes",
          root_message_id: null,
          mentioned_bot_ids: ["b1"],
          hop_depth: 0,
          status: "posted",
          created_at: 1700000000000,
        },
        {
          id: "m2",
          group_id: "grp-1",
          seq: 2,
          author_kind: "bot",
          author_bot_id: "b1",
          author_name: "Alice",
          text: "Reviewed! @bob please deploy",
          root_message_id: "m1",
          mentioned_bot_ids: ["b2"],
          hop_depth: 1,
          status: "posted",
          created_at: 1700000001000,
        },
      ],
    };

    odkQueryClient.setQueryData(odkQueryKeys.hubBotGroup("grp-1"), detail);

    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(PrecisionBotGroupChat, {
          groupId: "grp-1",
          agents: [
            makeAgent("b1", "Alice", "alice"),
            makeAgent("b2", "Bob", "bob"),
          ],
        }),
      ),
    );

    expect(html).toContain("Release War Room");
    expect(html).toContain('data-testid="bot-group-stop-btn"');
    expect(html).toContain('data-testid="bot-group-handoff-2"');
    expect(html).toContain('data-testid="bot-group-mention-chip-alice"');
    expect(html).toContain('data-testid="bot-group-mention-chip-bob"');
    expect(html).toContain("Reviewed! @bob please deploy");
  });

  it("renders Groups section in PrecisionSidebar when botGroups / onNewBotGroup are passed", () => {
    const groups: BotGroupSummary[] = [
      {
        id: "grp-1",
        user_id: "u1",
        space_id: null,
        name: "Core Squad",
        stopped_through_seq: 0,
        latest_seq: 1,
        created_at: 1700000000000,
        updated_at: 1700000000000,
        members: [
          {
            group_id: "grp-1",
            bot_id: "b1",
            bot_name: "Alice",
            bot_handle: "alice",
            bot_role: "Architect",
            sleep_state: "active",
            last_seen_seq: 1,
            added_at: 1700000000000,
          },
        ],
        last_message: null,
      },
    ];

    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(PrecisionSidebar, {
          tauriDesktop: false,
          isMacTauri: false,
          navItems: PRECISION_NAV_ITEMS,
          activeNav: "bots",
          onSelectNav: () => {},
          agents: [makeAgent("b1", "Alice", "alice")],
          botGroups: groups,
          selectedBotGroupId: "grp-1",
          onSelectBotGroup: () => {},
          onNewBotGroup: () => {},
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

    expect(html).toContain('data-testid="precision-bot-groups-section"');
    expect(html).toContain('data-testid="precision-bot-groups-new"');
    expect(html).toContain('data-testid="precision-bot-group-room-grp-1"');
    expect(html).toContain("Core Squad");
  });
});
