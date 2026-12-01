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
