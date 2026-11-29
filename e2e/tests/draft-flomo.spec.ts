import { test, expect, type Page } from "@playwright/test";
import { getAuthHeaders, openApp } from "./helpers";

// Flomo-style drafts experience: Quick Composer titleless memos, inline edit,
// quick append, activity heatmap day filter, smart views, and #tag search.

interface DraftRow {
  id: string;
  title: string;
  content: string;
  project_group: string;
  pinned: boolean;
  archived: boolean;
  created_at: number;
  tags?: string[];
  inline_tags?: string[];
}

const createdDrafts: string[] = [];

function uniqueRoot(): string {
  return `flomo${Math.random().toString(36).slice(2, 8)}`;
}

async function listDraftsApi(page: Page): Promise<DraftRow[]> {
  const resp = await page.request.get("/api/drafts?include_archived=true", {
    headers: await getAuthHeaders(page),
  });
  expect(resp.ok(), await resp.text()).toBeTruthy();
  return (await resp.json()) as DraftRow[];
}

function localTodayKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

test.afterEach(async ({ page }) => {
  const headers = await getAuthHeaders(page).catch(() => null);
  const ids = createdDrafts.splice(0);
  if (!headers) return;
  for (const id of ids) {
    await page.request.delete(`/api/drafts/${id}`, { headers }).catch(() => undefined);
  }
});

test.describe("flomo drafts workflow", () => {
  test.use({ viewport: { width: 1400, height: 900 } });

  test("quick composer titleless memo, inline edit, quick append, heatmap day filter, and #tag search", async ({ page }) => {
    await openApp(page);
    const root = uniqueRoot();
    const marker = `memo-${Date.now()}`;

    // Default desktop drawer opens wide enough to show the flomo sidebar (heatmap + tag tree) immediately.
    await page.getByTestId("status-drafts").click();
    await expect(page.getByTestId("drafts-drawer")).toBeVisible();
    await expect(page.getByTestId("drafts-tag-tree")).toBeVisible();
    await expect(page.getByTestId("drafts-heatmap")).toBeVisible();
    await expect(page.getByTestId("draft-quick-composer")).toBeVisible();

    // 1. Capture a titleless memo with inline #tag/subtag via Quick Composer.
    const composer = page.getByTestId("draft-quick-composer-input");
    await composer.fill(`First thought ${marker} #${root}/daily #cafe`);
    await page.getByTestId("draft-quick-composer-submit").click();
    await expect(composer).toHaveValue("");

    // Locate the newly created memo via API so we can clean it up reliably.
    let memo: DraftRow | undefined;
    await expect
      .poll(async () => {
        const rows = await listDraftsApi(page);
        memo = rows.find((d) => d.content.includes(marker));
        return Boolean(memo);
      })
      .toBe(true);
    createdDrafts.push(memo!.id);
    expect(memo!.title).toBe("");
    expect(memo!.tags).toContain(`${root}/daily`);
    expect(memo!.tags).toContain("cafe");

    const card = page.getByTestId(`draft-card-${memo!.id}`);
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute("data-card-kind", "memo");
    await expect(card).toContainText(`First thought ${marker}`);

    // 2. Inline edit in-place on the card.
    await card.hover();
    await page.getByTestId(`draft-card-edit-${memo!.id}`).click();
    const editInput = page.getByTestId(`draft-card-edit-input-${memo!.id}`);
    await expect(editInput).toBeVisible();
    await editInput.fill(`Edited thought ${marker} #${root}/daily #cafe`);
    await page.getByTestId(`draft-card-edit-save-${memo!.id}`).click();
    await expect(editInput).toHaveCount(0);
    await expect(card).toContainText(`Edited thought ${marker}`);

    // 3. Quick append calls POST /api/drafts/{id}/append and renders updated content.
    await card.hover();
    await page.getByTestId(`draft-card-append-${memo!.id}`).click();
    const appendInput = page.getByTestId(`draft-card-append-input-${memo!.id}`);
    await expect(appendInput).toBeVisible();
    await appendInput.fill(`Follow-up ${marker}`);
    await page.getByTestId(`draft-card-append-submit-${memo!.id}`).click();
    await expect(appendInput).toHaveCount(0);
    await expect(card).toContainText(`Follow-up ${marker}`);

    // 4. Heatmap today cell filters by date and shows removable date chip.
    const todayCell = page.getByTestId(`drafts-heatmap-day-${localTodayKey()}`);
    await expect(todayCell).toBeVisible();
    await todayCell.click();
    await expect(page.getByTestId("drafts-active-filter-date")).toBeVisible();
    await expect(card).toBeVisible();
    await page.getByTestId("drafts-active-filter-date").getByRole("button").click();
    await expect(page.getByTestId("drafts-active-filter-date")).toHaveCount(0);

    // 5. Multi-token + #tag search narrows to the memo and survives detail Back navigation.
    const search = page.getByTestId("drafts-search-input");
    await search.fill(`#${root} Follow-up`);
    await expect(card).toBeVisible();
    await card.click();
    await expect(page.getByTestId("draft-artifact-preview")).toBeVisible();
    await page.getByRole("button", { name: "← Back" }).click();
    await expect(search).toHaveValue(`#${root} Follow-up`);
    await expect(card).toBeVisible();
  });
});
