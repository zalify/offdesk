import { test, expect, devices, type Page } from "@playwright/test";
import { getAuthHeaders, openApp } from "./helpers";

// Offdesk Todo v1 (Less Is More): Quick Add (@today #tag !1), smart views
// (Inbox/Today/Upcoming/Done), checkbox complete + Undo toast, inline accordion
// edit, Draft -> Turn into Todo, and live WS sync.

interface TodoRowData {
  id: string;
  title: string;
  notes: string;
  status: "open" | "done";
  priority: number;
  due_date: string | null;
  tags: string[];
  draft_id: string | null;
}

const createdTodos: string[] = [];
const createdDrafts: string[] = [];

function uniqueTag(): string {
  return `e2etodo${Math.random().toString(36).slice(2, 8)}`;
}

async function listTodosApi(page: Page): Promise<TodoRowData[]> {
  const resp = await page.request.get("/api/todos?view=all", {
    headers: await getAuthHeaders(page),
  });
  expect(resp.ok(), await resp.text()).toBeTruthy();
  return (await resp.json()) as TodoRowData[];
}

test.afterEach(async ({ page }) => {
  const headers = await getAuthHeaders(page).catch(() => null);
  const todos = createdTodos.splice(0);
  const drafts = createdDrafts.splice(0);
  if (!headers) return;
  for (const id of todos) {
    await page.request.delete(`/api/todos/${id}`, { headers }).catch(() => undefined);
  }
  for (const id of drafts) {
    await page.request.delete(`/api/drafts/${id}`, { headers }).catch(() => undefined);
  }
});

test.describe("offdesk todos v1", () => {
  test.use({ viewport: { width: 1400, height: 900 } });

  test("quick add (@today #tag !1), smart views, complete + undo toast, inline accordion edit, and live WS sync", async ({
    page,
  }) => {
    await openApp(page);
    const tag = uniqueTag();
    const marker = `todo-${Date.now()}`;

    // Open Todos from the desktop status bar.
    await page.getByTestId("status-todos").click();
    await expect(page.getByTestId("todos-drawer")).toBeVisible();
    await expect(page.getByTestId("todos-sidebar")).toBeVisible();

    // 1. Quick Add with @today, #tag, and !1 (P1 high priority).
    const quickInput = page.getByTestId("todo-quick-add-input");
    await quickInput.fill(`Ship release ${marker} #${tag} @today !1`);
    await quickInput.press("Enter");
    await expect(quickInput).toHaveValue("");

    let todayItem: TodoRowData | undefined;
    await expect
      .poll(async () => {
        const rows = await listTodosApi(page);
        todayItem = rows.find((t) => t.title.includes(marker));
        return Boolean(todayItem);
      })
      .toBe(true);
    createdTodos.push(todayItem!.id);
    expect(todayItem!.priority).toBe(3);
    expect(todayItem!.due_date).toBeTruthy();
    expect(todayItem!.tags).toContain(tag);

    const row = page.getByTestId(`todo-row-${todayItem!.id}`);
    await expect(row).toBeVisible();
    await expect(page.getByTestId(`todo-priority-${todayItem!.id}`)).toHaveText("P1");

    // 2. Switch to Inbox and create an unscheduled item, plus Upcoming via @tmr.
    await page.getByTestId("todos-view-inbox").click();
    await quickInput.fill(`Inbox idea ${marker}`);
    await quickInput.press("Enter");

    let inboxItem: TodoRowData | undefined;
    await expect
      .poll(async () => {
        const rows = await listTodosApi(page);
        inboxItem = rows.find((t) => t.title === `Inbox idea ${marker}`);
        return Boolean(inboxItem);
      })
      .toBe(true);
    createdTodos.push(inboxItem!.id);
    expect(inboxItem!.due_date).toBeNull();
    await expect(page.getByTestId(`todo-row-${inboxItem!.id}`)).toBeVisible();

    await quickInput.fill(`Tomorrow prep ${marker} @tmr`);
    await quickInput.press("Enter");
    let upcomingItem: TodoRowData | undefined;
    await expect
      .poll(async () => {
        const rows = await listTodosApi(page);
        upcomingItem = rows.find((t) => t.title === `Tomorrow prep ${marker}`);
        return Boolean(upcomingItem);
      })
      .toBe(true);
    createdTodos.push(upcomingItem!.id);

    await page.getByTestId("todos-view-upcoming").click();
    await expect(page.getByTestId(`todo-row-${upcomingItem!.id}`)).toBeVisible();

    // 3. Inline Things-3 card edit on Today item (no duplicate title, priority popover, click-outside auto-save & collapse).
    await page.getByTestId("todos-view-today").click();
    await row.click();
    await expect(page.getByTestId(`todo-row-expanded-${todayItem!.id}`)).toBeVisible();
    await page.getByTestId(`todo-edit-notes-${todayItem!.id}`).fill("Remember to verify Linux build");
    // Open priority popover and switch to P2 — clicking inside the popover must NOT collapse the card!
    await page.getByTestId(`todo-edit-priority-trigger-${todayItem!.id}`).click();
    await expect(page.getByTestId(`todo-priority-popover-${todayItem!.id}`)).toBeVisible();
    await page.getByTestId(`todo-edit-priority-${todayItem!.id}-2`).click();
    await expect(page.getByTestId(`todo-edit-priority-trigger-${todayItem!.id}`)).toContainText("P2");
    await expect(page.getByTestId(`todo-row-expanded-${todayItem!.id}`)).toBeVisible();

    // Open Date popover and click outside BOTH card & popover -> closes ONLY popover, keeps card open!
    await page.getByTestId(`todo-edit-date-trigger-${todayItem!.id}`).click();
    await expect(page.getByTestId(`todo-date-popover-${todayItem!.id}`)).toBeVisible();
    await page.getByTestId("todos-list").click({ position: { x: 20, y: 360 } });
    await expect(page.getByTestId(`todo-date-popover-${todayItem!.id}`)).toHaveCount(0);
    await expect(page.getByTestId(`todo-row-expanded-${todayItem!.id}`)).toBeVisible();

    // Now click outside the expanded card (empty area in todos-list) -> auto-saves edits & collapses cleanly!
    await page.getByTestId("todos-list").click({ position: { x: 20, y: 360 } });
    await expect(page.getByTestId(`todo-row-expanded-${todayItem!.id}`)).toHaveCount(0);

    // Verify edits were actually persisted to Hub by click-outside auto-save!
    await expect
      .poll(async () => {
        const rows = await listTodosApi(page);
        return rows.find((t) => t.id === todayItem!.id)?.notes ?? "";
      })
      .toBe("Remember to verify Linux build");

    // Re-open, switch directly to another row by clicking it (via Inbox with 2 items) — verify smooth handoff!
    await page.getByTestId("todos-view-inbox").click();
    await page.getByTestId(`todo-row-${inboxItem!.id}`).click();
    await expect(page.getByTestId(`todo-row-expanded-${inboxItem!.id}`)).toBeVisible();
    // Clicking QuickAdd outside the card also collapses it immediately.
    await page.getByTestId("todo-quick-add-input").click();
    await expect(page.getByTestId(`todo-row-expanded-${inboxItem!.id}`)).toHaveCount(0);
    await page.getByTestId("todos-view-today").click();

    // Header search toggle filters cleanly and clears on Escape.
    await page.getByTestId("todos-search-toggle").click();
    const searchInput = page.getByTestId("todos-search-input");
    await expect(searchInput).toBeVisible();
    await searchInput.fill(marker);
    await expect(row).toBeVisible();
    await searchInput.press("Escape");
    await expect(page.getByTestId("todos-search-toggle")).toBeVisible();

    // 4. Complete via checkbox -> moves to Done & shows Undo notice -> Undo reopens it.
    await page.getByTestId(`todo-checkbox-${todayItem!.id}`).click();
    await expect(row).toHaveCount(0);
    const notice = page.getByTestId("offdesk-notice");
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "Undo" }).click();
    await expect(row).toBeVisible();

    // Complete again and confirm it shows in Done view.
    await page.getByTestId(`todo-checkbox-${todayItem!.id}`).click();
    await page.getByTestId("todos-view-done").click();
    await expect(page.getByTestId(`todo-row-${todayItem!.id}`)).toBeVisible();

    // 5. Live WS sync: create a todo directly via Hub API and verify it appears live in Inbox.
    await page.getByTestId("todos-view-inbox").click();
    const wsTitle = `CLI live todo ${marker}`;
    const wsResp = await page.request.post("/api/todos", {
      headers: await getAuthHeaders(page),
      data: { title: wsTitle },
    });
    expect(wsResp.ok(), await wsResp.text()).toBeTruthy();
    const wsTodo = (await wsResp.json()) as TodoRowData;
    createdTodos.push(wsTodo.id);
    await expect(page.getByTestId(`todo-row-${wsTodo.id}`)).toBeVisible({ timeout: 10_000 });

    // Switching directly from one expanded Todo row to another saves & hands off cleanly (no double-toggle).
    await page.getByTestId(`todo-row-${wsTodo.id}`).click();
    await expect(page.getByTestId(`todo-row-expanded-${wsTodo.id}`)).toBeVisible();
    await page.getByTestId(`todo-row-${inboxItem!.id}`).click();
    await expect(page.getByTestId(`todo-row-expanded-${wsTodo.id}`)).toHaveCount(0);
    await expect(page.getByTestId(`todo-row-expanded-${inboxItem!.id}`)).toBeVisible();
  });

  test("turn a Draft memo into a linked Todo and open the Draft back from Todo", async ({ page }) => {
    await openApp(page);
    const marker = `draft-todo-${Date.now()}`;

    const draftResp = await page.request.post("/api/drafts", {
      headers: await getAuthHeaders(page),
      data: {
        title: `Refactor auth ${marker}`,
        content: "Move token refresh into middleware",
        project_group: "e2e-todos",
        force_new: true,
      },
    });
    expect(draftResp.ok(), await draftResp.text()).toBeTruthy();
    const draft = (await draftResp.json()) as { id: string; title: string };
    createdDrafts.push(draft.id);

    // Open Drafts, click Turn into Todo on the card.
    await page.getByTestId("status-drafts").click();
    const card = page.getByTestId(`draft-card-${draft.id}`);
    await expect(card).toBeVisible({ timeout: 15_000 });
    await card.hover();
    await page.getByTestId(`draft-card-to-todo-${draft.id}`).click();

    let linked: TodoRowData | undefined;
    await expect
      .poll(async () => {
        const rows = await listTodosApi(page);
        linked = rows.find((t) => t.draft_id === draft.id);
        return Boolean(linked);
      })
      .toBe(true);
    createdTodos.push(linked!.id);

    // Click Open on the toast (or open Todos) and inspect Inbox.
    const notice = page.getByTestId("offdesk-notice");
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "Open" }).click();
    await expect(page.getByTestId("todos-drawer")).toBeVisible();
    await page.getByTestId("todos-view-inbox").click();

    const draftBadge = page.getByTestId(`todo-row-draft-${linked!.id}`);
    await expect(draftBadge).toBeVisible();
    await draftBadge.click();
    await expect(page.getByTestId("drafts-drawer")).toBeVisible();
    await expect(page.getByTestId("draft-artifact-preview")).toContainText("Move token refresh into middleware");
  });
});

const { defaultBrowserType: _ignoredBrowser, ...iphone } = devices["iPhone 14"];

test.describe("offdesk todos on the phone: a first-level entry", () => {
  test.use({ ...iphone, viewport: { width: 390, height: 844 } });

  /** A todo due today, and how many open todos the badge should then count. */
  async function createDueToday(page: Page): Promise<{ id: string; marker: string; due: number }> {
    const today = await page.evaluate(() => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    });
    const tag = uniqueTag();
    const marker = `phone-todo-${Date.now()}`;
    const resp = await page.request.post("/api/todos", {
      headers: await getAuthHeaders(page),
      data: { title: `${marker} #${tag}`, due_date: today, tags: [tag] },
    });
    expect(resp.ok(), await resp.text()).toBeTruthy();
    const { id } = (await resp.json()) as { id: string };
    createdTodos.push(id);
    const rows = await listTodosApi(page);
    const due = rows.filter((t) => t.status === "open" && t.due_date !== null && t.due_date <= today).length;
    return { id, marker, due };
  }

  test("workbench title bar: one tap opens Todos, badge counts today's, kept at 360px", async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => localStorage.setItem("offdesk:page", "workbench"));
    await page.reload();
    const button = page.getByTestId("mobile-title-bar-todos");
    await expect(button).toBeVisible({ timeout: 20_000 });
    const todo = await createDueToday(page);
    await expect(page.getByTestId("mobile-title-bar-todos-badge")).toHaveText(String(todo.due));

    await button.tap();
    await expect(page.getByTestId("todos-drawer")).toBeVisible();
    // The row shows the tag as a chip only, not in the title as well.
    const row = page.getByTestId(`todo-row-${todo.id}`);
    await expect(row.getByText(todo.marker, { exact: true })).toBeVisible();

    await page.setViewportSize({ width: 360, height: 740 });
    await page.reload();
    await expect(page.getByTestId("mobile-title-bar-todos")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("mobile-title-bar-files")).toHaveCount(0);
  });

  test("助理 list: the head button opens Todos over the page", async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => localStorage.setItem("offdesk:page", "assistant"));
    await page.reload();
    await expect(page.getByTestId("assistant-list")).toBeVisible({ timeout: 20_000 });
    const todo = await createDueToday(page);
    await expect(page.getByTestId("assistant-todos-badge")).toHaveText(String(todo.due));

    await page.getByTestId("assistant-todos").tap();
    await expect(page.getByTestId("todos-drawer")).toBeVisible();
    // A tap inside the sheet lands on it, so nothing of the 助理 page covers it.
    await page.getByTestId(`todo-row-${todo.id}`).getByText(todo.marker, { exact: true }).tap();
    await expect(page.getByTestId(`todo-row-expanded-${todo.id}`)).toBeVisible();
  });
});
