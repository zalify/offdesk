import { describe, expect, it } from "vitest";

import type { DraftInfo } from "./api";
import {
  EMPTY_ARTIFACT_TABS,
  MAX_ARTIFACT_TABS,
  activateArtifactTab,
  closeArtifactTab,
  isArtifactPage,
  openArtifactTab,
  showBasePage,
  updateArtifactTabDraft,
  type ArtifactTabsState,
} from "./titleTabs";

function draft(id: string, content = "x"): DraftInfo {
  return {
    id,
    user_id: "u",
    title: id,
    content,
    project_group: "g",
    source_terminal_id: null,
    pinned: false,
    archived: false,
    created_at: 1,
    updated_at: 1,
  };
}

function ids(state: ArtifactTabsState): string[] {
  return state.tabs.map((t) => t.id);
}

describe("titleTabs", () => {
  it("opens a tab and activates it", () => {
    const s = openArtifactTab(EMPTY_ARTIFACT_TABS, draft("a"));
    expect(ids(s)).toEqual(["a"]);
    expect(s.activeId).toBe("a");
    expect(s.recentId).toBe("a");
  });

  it("dedupes: re-opening keeps the slot, takes the new draft and activates it", () => {
    let s = openArtifactTab(EMPTY_ARTIFACT_TABS, draft("a", "v1"));
    s = openArtifactTab(s, draft("b"));
    s = showBasePage(s);
    s = openArtifactTab(s, draft("a", "v2"));
    expect(ids(s)).toEqual(["a", "b"]);
    expect(s.tabs[0].content).toBe("v2");
    expect(s.activeId).toBe("a");
  });

  it("evicts the oldest inactive tab past the cap, never the active or the new one", () => {
    let s = EMPTY_ARTIFACT_TABS;
    for (let i = 1; i <= MAX_ARTIFACT_TABS; i++) s = openArtifactTab(s, draft(`t${i}`));
    // t1 is the oldest but active: it must survive the 7th.
    s = activateArtifactTab(s, "t1");
    s = openArtifactTab(s, draft("t7"));
    expect(s.tabs).toHaveLength(MAX_ARTIFACT_TABS);
    expect(ids(s)).toContain("t1");
    expect(ids(s)).toContain("t7");
    expect(ids(s)).not.toContain("t2");
  });

  it("honours protected ids when evicting (a docked Artifact keeps its tab)", () => {
    let s = EMPTY_ARTIFACT_TABS;
    for (let i = 1; i <= MAX_ARTIFACT_TABS; i++) s = openArtifactTab(s, draft(`t${i}`));
    s = showBasePage(s);
    s = openArtifactTab(s, draft("t7"), MAX_ARTIFACT_TABS, ["t1"]);
    expect(ids(s)).toContain("t1");
    expect(ids(s)).not.toContain("t2");
  });

  it("closing the active tab returns to the base page; closing another leaves the page", () => {
    let s = openArtifactTab(EMPTY_ARTIFACT_TABS, draft("a"));
    s = openArtifactTab(s, draft("b"));
    expect(closeArtifactTab(s, "a").activeId).toBe("b");
    const closedActive = closeArtifactTab(s, "b");
    expect(closedActive.activeId).toBeNull();
    expect(ids(closedActive)).toEqual(["a"]);
    expect(closedActive.recentId).toBe("a");
  });

  it("closing an unknown tab is a no-op", () => {
    const s = openArtifactTab(EMPTY_ARTIFACT_TABS, draft("a"));
    expect(closeArtifactTab(s, "zzz")).toBe(s);
  });

  it("showBasePage keeps the open tabs", () => {
    const s = showBasePage(openArtifactTab(EMPTY_ARTIFACT_TABS, draft("a")));
    expect(s.activeId).toBeNull();
    expect(ids(s)).toEqual(["a"]);
    expect(s.recentId).toBe("a");
  });

  it("activate ignores unknown ids; update refreshes a draft in place", () => {
    const s = openArtifactTab(EMPTY_ARTIFACT_TABS, draft("a", "v1"));
    expect(activateArtifactTab(s, "nope")).toBe(s);
    expect(updateArtifactTabDraft(s, draft("nope"))).toBe(s);
    expect(updateArtifactTabDraft(s, draft("a", "v2")).tabs[0].content).toBe("v2");
  });

  it("isArtifactPage tells the shapes apart", () => {
    expect(isArtifactPage("assistant")).toBe(false);
    expect(isArtifactPage("workbench")).toBe(false);
    expect(isArtifactPage({ artifact: "a" })).toBe(true);
  });
});
