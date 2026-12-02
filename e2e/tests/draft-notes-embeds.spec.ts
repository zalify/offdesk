import { test, expect } from "@playwright/test";
import { getAuthHeaders, openApp } from "./helpers";

// Verifies the Notes rename, fixed local image rendering (file:/// & spaced paths),
// viewBox-only SVG non-zero sizing, light-theme Mermaid rendering, inline editable
// + Embed Table workflow, and bidirectional Note <-> Todo linking.

// Valid 2x2 solid green PNG (base64).
const PNG_2X2_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGNg+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const createdDrafts: string[] = [];
const createdTodos: string[] = [];
const createdDbs: string[] = [];

test.afterEach(async ({ page }) => {
  const headers = await getAuthHeaders(page).catch(() => null);
  const drafts = createdDrafts.splice(0);
  const todos = createdTodos.splice(0);
  const dbs = createdDbs.splice(0);
  if (!headers) return;
  for (const id of todos) await page.request.delete(`/api/todos/${id}`, { headers }).catch(() => undefined);
  for (const id of drafts) await page.request.delete(`/api/drafts/${id}`, { headers }).catch(() => undefined);
  for (const id of dbs) await page.request.delete(`/api/draft-databases/${id}`, { headers }).catch(() => undefined);
});

test.describe("notes rename, embeds, media & diagrams", () => {
  test.use({ viewport: { width: 1400, height: 900 } });

  test("renders file:/// & spaced images, viewBox SVG, light Mermaid, inline Embed Table, and Linked Todos", async ({
    page,
  }) => {
    await openApp(page);
    // Switch to light theme ("paper") so we verify Mermaid renders with light theme cleanly.
    await page.evaluate(() => {
      localStorage.setItem("offdesk:theme", "paper");
    });
    await page.reload();
    await expect(page.getByTestId("status-drafts")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("status-drafts")).toContainText("notes");

    const headers = await getAuthHeaders(page);

    // Find an online machine and write two real PNG files (one with spaces in path!).
    const machinesResp = await page.request.get("/api/machines", { headers });
    expect(machinesResp.ok()).toBeTruthy();
    const machines = (await machinesResp.json()) as Array<{ id: string; name: string }>;
    expect(machines.length).toBeGreaterThan(0);
    const machine = machines[0];

    const stamp = Date.now();
    const pngByteLen =
      Math.floor((PNG_2X2_BASE64.length * 3) / 4) -
      (PNG_2X2_BASE64.endsWith("==") ? 2 : PNG_2X2_BASE64.endsWith("=") ? 1 : 0);
    const uploadPng = async (filename: string): Promise<string> => {
      const begin = await page.request.post(`/api/machines/${machine.id}/fs/upload/begin`, {
        headers,
        data: { dest_dir: "/tmp", filename, size: pngByteLen, on_conflict: "replace" },
      });
      expect(begin.ok(), await begin.text()).toBeTruthy();
      const { upload_id } = (await begin.json()) as { upload_id: string };
      const chunk = await page.request.post(`/api/machines/${machine.id}/fs/upload/chunk`, {
        headers,
        data: { upload_id, index: 0, data: PNG_2X2_BASE64 },
      });
      expect(chunk.ok(), await chunk.text()).toBeTruthy();
      const end = await page.request.post(`/api/machines/${machine.id}/fs/upload/end`, {
        headers,
        data: { upload_id },
      });
      expect(end.ok(), await end.text()).toBeTruthy();
      const { path } = (await end.json()) as { path: string };
      return path;
    };
    const imgPath1 = await uploadPng(`offdesk-e2e-${stamp}.png`);
    const imgPath2 = await uploadPng(`offdesk e2e shot ${stamp}.png`);

    const noteTitle = `Rich Note ${stamp}`;
    const noteContent = [
      `Local 3-slash image: ![plain](file://${imgPath1})`,
      "",
      `Spaced path image: ![spaced](file://${imgPath2})`,
      "",
      '```mermaid title="Architecture"',
      "graph LR",
      "  Note --> Table",
      "  Note --> Todo",
      "```",
      "",
      "```svg",
      '<svg viewBox="0 0 200 100" xmlns="http://www.w3.org/2000/svg"><rect width="200" height="100" rx="12" fill="#4f46e5"/><text x="100" y="56" text-anchor="middle" fill="#fff" font-size="20">Icon OK</text></svg>',
      "```",
    ].join("\n");

    const draftResp = await page.request.post("/api/drafts", {
      headers,
      data: {
        title: noteTitle,
        content: noteContent,
        project_group: "e2e-notes",
        source_machine_id: machine.id,
        force_new: true,
      },
    });
    expect(draftResp.ok(), await draftResp.text()).toBeTruthy();
    const note = (await draftResp.json()) as { id: string };
    createdDrafts.push(note.id);

    // 1. Open Notes drawer — verify "Notes · 笔记" title and no top segmented tab.
    await page.getByTestId("status-drafts").click();
    const drawer = page.getByTestId("drafts-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("Notes · 笔记");

    // Open the rich note.
    await page.getByTestId(`draft-card-${note.id}`).click();
    const preview = page.getByTestId("draft-artifact-preview");
    await expect(preview).toBeVisible();

    // 2. Verify BOTH local images (file:/// and spaced path) hydrate with naturalWidth > 0.
    const imgs = preview.locator("img");
    await expect(imgs).toHaveCount(2, { timeout: 15_000 });
    await expect
      .poll(async () =>
        imgs.evaluateAll((els) =>
          els.every((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0),
        ),
      )
      .toBe(true);

    // 3. Verify Mermaid rendered cleanly in light mode with a non-empty SVG.
    const mermaidCard = preview.getByTestId("draft-artifact-mermaid");
    await expect(mermaidCard).toBeVisible();
    await expect(mermaidCard).toHaveAttribute("data-mermaid-theme", "light");
    await expect(mermaidCard.locator("svg").first()).toBeVisible({ timeout: 15_000 });

    // 4. Verify viewBox-only SVG renders with non-zero bounding box inside its sandboxed iframe.
    const svgFrame = preview.getByTestId("draft-artifact-svg").frameLocator("iframe");
    const svgEl = svgFrame.locator("svg").first();
    await expect(svgEl).toBeVisible({ timeout: 10_000 });
    const box = await svgEl.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(50);
    expect(box!.height).toBeGreaterThan(20);

    // 5. Inline "+ Embed Table" creates & embeds an interactive table directly in the Note!
    const tableName = `NoteTable-${stamp}`;
    await page.getByTestId("note-embed-table-btn").click();
    await expect(page.getByTestId("note-embed-table-panel")).toBeVisible();
    await page.getByTestId("note-embed-table-name").fill(tableName);
    await page.getByTestId("note-embed-table-create").click();

    const dbEmbed = preview.getByTestId("draft-artifact-database");
    await expect(dbEmbed).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
    await expect(dbEmbed).toContainText(tableName);
    await expect(dbEmbed.getByTestId("draftdb-table")).toBeVisible();

    // Add a row inline right inside the embedded table!
    const newRowInput = dbEmbed.getByTestId("draftdb-new-row");
    await newRowInput.fill("Inline embedded row");
    await newRowInput.press("Enter");
    await expect(dbEmbed).toContainText("Inline embedded row", { timeout: 10_000 });

    // Track created DB for cleanup.
    const dbsResp = await page.request.get("/api/draft-databases", { headers });
    if (dbsResp.ok()) {
      const dbs = (await dbsResp.json()) as Array<{ id: string; name: string }>;
      const createdDb = dbs.find((d) => d.name === tableName);
      if (createdDb) createdDbs.push(createdDb.id);
    }

    // 6. Bidirectional Note <-> Todo linking: add a linked Todo inside Note detail & check it off.
    await page.getByTestId("note-linked-todos-add-toggle").click();
    const linkedTitle = `Verify embeds ${stamp}`;
    await page.getByTestId("note-linked-todo-input").fill(linkedTitle);
    await page.getByTestId("note-linked-todo-submit").click();
    await expect(page.getByTestId("note-linked-todos")).toContainText(linkedTitle);

    const todosResp = await page.request.get(`/api/todos?view=all&draft_id=${note.id}`, { headers });
    expect(todosResp.ok()).toBeTruthy();
    const linkedTodos = (await todosResp.json()) as Array<{ id: string; title: string }>;
    expect(linkedTodos.length).toBeGreaterThanOrEqual(1);
    const linkedTodo = linkedTodos.find((t) => t.title === linkedTitle)!;
    createdTodos.push(linkedTodo.id);

    await page.getByTestId(`note-linked-todo-check-${linkedTodo.id}`).click();
    await expect(page.getByTestId(`note-linked-todo-check-${linkedTodo.id}`)).toHaveAttribute("aria-checked", "true");

    // 7. Reverse direction: create an unlinked Todo, link it to our Note from TodoDrawer, and verify.
    const unlinkedTitle = `Reverse link ${stamp}`;
    const todoResp = await page.request.post("/api/todos", {
      headers,
      data: { title: unlinkedTitle },
    });
    expect(todoResp.ok(), await todoResp.text()).toBeTruthy();
    const unlinkedTodo = (await todoResp.json()) as { id: string };
    createdTodos.push(unlinkedTodo.id);

    // Close Notes drawer, open Todos drawer -> Inbox, expand the todo, and link it to our note.
    await page.getByTestId("drafts-drawer-backdrop").click({ position: { x: 10, y: 10 } });
    await expect(drawer).toBeHidden();
    await page.getByTestId("status-todos").click();
    const todoDrawer = page.getByTestId("todos-drawer");
    await expect(todoDrawer).toBeVisible();
    await page.getByTestId("todos-view-inbox").click();
    await expect(todoDrawer).toContainText(unlinkedTitle, { timeout: 10_000 });
    await page.getByTestId(`todo-row-${unlinkedTodo.id}`).getByText(unlinkedTitle).click();
    const linkBtn = page.getByTestId(`todo-link-note-${unlinkedTodo.id}`);
    await expect(linkBtn).toBeVisible();
    await linkBtn.click();
    await expect(page.getByTestId(`todo-link-note-panel-${unlinkedTodo.id}`)).toBeVisible();
    await page.getByTestId(`todo-link-note-option-${note.id}`).click();
    await expect(page.getByTestId(`todo-row-draft-${unlinkedTodo.id}`)).toBeVisible({ timeout: 10_000 });
  });
});

test.describe("mobile notes & todos sheet resize", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("expand toggle, drag to half-screen, and swipe-down dismiss work cleanly on mobile", async ({
    page,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      localStorage.removeItem("offdesk:notes-sheet-snap");
      localStorage.removeItem("offdesk:todos-sheet-snap");
    });

    await page.getByTestId("mobile-title-bar-drafts").click();
    const drawer = page.getByTestId("drafts-drawer");
    const handle = page.getByTestId("drafts-sheet-handle");
    const expandBtn = page.getByTestId("drafts-sheet-expand");

    await expect(drawer).toBeVisible({ timeout: 15_000 });
    await expect(handle).toBeVisible();
    await expect(expandBtn).toBeVisible();

    // Starts at default ~86dvh (~726px on 844px viewport).
    const initialBox = await drawer.boundingBox();
    expect(initialBox).not.toBeNull();
    expect(initialBox!.height).toBeGreaterThan(680);
    expect(initialBox!.height).toBeLessThan(770);

    // 1. Tap expand button -> full screen 100dvh (~844px) with 0px border-radius.
    await expandBtn.click();
    await expect(drawer).toHaveAttribute("data-sheet-snap", "full");
    await expect
      .poll(async () => (await drawer.boundingBox())?.height ?? 0)
      .toBeGreaterThan(830);
    await expect(drawer).toHaveCSS("border-top-left-radius", "0px");
    await expect(expandBtn).toHaveAttribute("aria-label", "Restore sheet height");

    // Toggle back -> restores to default ~86dvh.
    await expandBtn.click();
    await expect(drawer).toHaveAttribute("data-sheet-snap", "default");
    await expect
      .poll(async () => (await drawer.boundingBox())?.height ?? 0)
      .toBeLessThan(770);

    // 2. Drag the handle down smoothly to half-screen -> snaps to ~52% (~439px).
    const handleBox = (await handle.boundingBox())!;
    const cx = handleBox.x + handleBox.width / 2;
    const cy = handleBox.y + handleBox.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy + 280, { steps: 14 });
    // Pause slightly so velocity settles (slow drag, not a dismiss flick).
    await page.waitForTimeout(160);
    await page.mouse.up();

    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("data-sheet-snap", "half");
    await expect
      .poll(async () => (await drawer.boundingBox())?.height ?? 0)
      .toBeGreaterThan(400);
    await expect
      .poll(async () => (await drawer.boundingBox())?.height ?? 0)
      .toBeLessThan(480);

    // 3. Verify Todos mobile sheet also exposes handle & expand toggle cleanly.
    await page.getByTestId("mobile-switch-to-todos").click();
    const todosDrawer = page.getByTestId("todos-drawer");
    await expect(todosDrawer).toBeVisible();
    await expect(page.getByTestId("todos-sheet-handle")).toBeVisible();
    await page.getByTestId("todos-sheet-expand").click();
    await expect(todosDrawer).toHaveAttribute("data-sheet-snap", "full");
    await expect
      .poll(async () => (await todosDrawer.boundingBox())?.height ?? 0)
      .toBeGreaterThan(830);

    // Switch back to Notes (persisted at "half" snap) and swipe far down to dismiss.
    await page.getByTestId("mobile-switch-to-drafts").click();
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("data-sheet-snap", "half");

    const halfHandleBox = (await handle.boundingBox())!;
    const hcx = halfHandleBox.x + halfHandleBox.width / 2;
    const hcy = halfHandleBox.y + halfHandleBox.height / 2;
    await page.mouse.move(hcx, hcy);
    await page.mouse.down();
    await page.mouse.move(hcx, 810, { steps: 8 });
    await page.mouse.up();

    await expect(drawer).toHaveCount(0);
  });

  test("mobile Note reader uses single-row header, full-bleed body (>=75% sheet height), dedupes H1, and tucks actions into More sheet", async ({
    page,
  }) => {
    await openApp(page);
    await page.evaluate(() => {
      localStorage.removeItem("offdesk:notes-sheet-snap");
    });
    const headers = await getAuthHeaders(page);

    const stamp = Date.now();
    const title = `Danny Lopez (Domaure XLII) 深度复盘、工艺锁死与防 AI 扯皮作战手册 ${stamp}`;
    const body = [
      `# Danny Lopez (Domaure XLII) 深度复盘、与防 AI 扯皮作战手册 ${stamp}`,
      "",
      "> 客户档案: Danny Lopez (`+1 845-337-9551` | 邮箱 `Lope8725@gmail.com` | KITIK ID: `01m2p10s9fvphvpz8gngcdhj34`)",
      "",
      "## 核心结论",
      "这是一段用于验证手机端阅读体验的完整复盘正文内容。",
    ].join("\n");

    const resp = await page.request.post("/api/drafts", {
      headers,
      data: {
        title,
        content: body,
        project_group: "tenon",
        tags: ["jiashun", "danny-lopez", "playbook"],
      },
    });
    expect(resp.ok(), await resp.text()).toBeTruthy();
    const note = (await resp.json()) as { id: string };
    createdDrafts.push(note.id);

    await page.getByTestId("mobile-title-bar-drafts").click();
    const drawer = page.getByTestId("drafts-drawer");
    await expect(drawer).toBeVisible({ timeout: 15_000 });

    const card = page.getByTestId(`draft-card-${note.id}`);
    await expect(card).toBeVisible({ timeout: 10_000 });
    await card.click();

    // (a) Single-row mobile detail header, no sticky Save bar, no + add tag input in Preview, no duplicate H1.
    const preview = page.getByTestId("draft-artifact-preview");
    await expect(preview).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("drafts-detail-back")).toBeVisible();
    await expect(page.getByTestId("draft-mode-edit")).toBeVisible();
    await expect(page.getByTestId("drafts-mobile-more")).toBeVisible();
    await expect(page.getByTestId("drafts-sheet-expand")).toBeVisible();

    await expect(page.getByTestId("draft-save-btn")).toHaveCount(0);
    await expect(page.getByTestId("draft-tag-input")).toHaveCount(0);
    await expect(page.getByTestId("mobile-switch-to-todos")).toHaveCount(0);

    // Leading H1 matching the title must be deduplicated (zero <h1> inside preview body).
    await expect(preview.locator("h1")).toHaveCount(0);
    await expect(preview).toContainText("Danny Lopez (Domaure XLII)");
    await expect(preview).toContainText("核心结论");

    // (d) Reading container gets >= 75% of sheet height!
    const drawerBox = (await drawer.boundingBox())!;
    const previewBox = (await preview.boundingBox())!;
    expect(previewBox.height / drawerBox.height).toBeGreaterThanOrEqual(0.75);

    // Inline code wraps inside viewport (no horizontal overflow past drawer right edge).
    const codeRect = await preview.locator("code").last().boundingBox();
    expect(codeRect).not.toBeNull();
    expect(codeRect!.x + codeRect!.width).toBeLessThanOrEqual(drawerBox.x + drawerBox.width + 1);

    // (b) Opening ··· More sheet exposes Turn into Todo, Pin, Archive, Delete, Copy.
    await page.getByTestId("drafts-mobile-more").click();
    const moreSheet = page.getByTestId("drafts-mobile-more-sheet");
    await expect(moreSheet).toBeVisible();
    await expect(moreSheet.getByTestId("draft-detail-to-todo")).toBeVisible();
    await expect(moreSheet.getByTestId("draft-mobile-pin")).toBeVisible();
    await expect(moreSheet.getByTestId("draft-mobile-archive")).toBeVisible();
    await expect(moreSheet.getByTestId("draft-detail-delete")).toBeVisible();
    await expect(moreSheet.getByTestId("draft-mobile-copy")).toBeVisible();

    // Dismiss More sheet cleanly via backdrop click at top edge.
    await page.mouse.click(10, 10);
    await expect(moreSheet).toHaveCount(0);

    // (c) Tapping Edit reveals tag editor & Save cleanly in top bar.
    await page.getByTestId("draft-mode-edit").click();
    await expect(page.getByTestId("draft-tag-editor")).toBeVisible();
    await expect(page.getByTestId("draft-save-btn")).toBeVisible();
    await expect(page.getByTestId("draft-mode-preview")).toBeVisible();
  });
});
