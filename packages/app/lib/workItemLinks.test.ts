import { describe, expect, it } from "vitest";
import type { WorkItem } from "./terminalBotsApi";
import { findLinkedCloudTask, findLinkedWorkItem, parseWorkItemHref } from "./workItemLinks";

const ID = "11111111-2222-4333-8444-555555555555";
const item = (number: number, ref: string | undefined, title: string, more: Partial<WorkItem> = {}) =>
  ({ id: `i-${number}`, number, ref, title, updated_at: number, ...more }) as WorkItem;

const ITEMS = [
  item(95, "ODK-287", "Brand files over MCP, read only", { id: ID }),
  item(9, "ODK-31", "Acme 站外引流方案"),
  item(12, "ODK-9", "整理图片"),
  item(40, "ODK-120", "Release notes"),
];
const find = (key: string, text?: string) => findLinkedWorkItem({ key, text }, ITEMS);

describe("parseWorkItemHref", () => {
  it("takes a ref, an id or a number", () => {
    expect(parseWorkItemHref(`odk://task/${ID}`)).toBe(ID);
    expect(parseWorkItemHref(`odk://task/${ID.toUpperCase()}`)).toBe(ID);
    expect(parseWorkItemHref("odk://task/ODK-287")).toBe("ODK-287");
    expect(parseWorkItemHref("odk://item/ODK-287")).toBe("ODK-287");
    expect(parseWorkItemHref("odk://item/odk-287")).toBe("ODK-287");
    expect(parseWorkItemHref(`odk://item/${ID}`)).toBe(ID);
    expect(parseWorkItemHref("odk://item/9")).toBe("9");
    expect(parseWorkItemHref("odk-item://9")).toBe("9");
  });

  it("takes nothing else", () => {
    for (const href of ["https://example.com", "odk://item/", "odk://item/0", "odk://item/a/b", "odk://draft/9"]) {
      expect(parseWorkItemHref(href), href).toBeNull();
    }
  });
});

describe("findLinkedWorkItem", () => {
  it("finds a task by its ref or id", () => {
    expect(find("ODK-287")).toMatchObject({ item: { number: 95 }, sure: true });
    expect(find(ID)).toMatchObject({ item: { number: 95 }, sure: true });
    expect(find("ODK-999")).toBeNull();
  });

  it("takes #287 for ODK-287", () => {
    expect(find("287", "#287 Brand files over MCP")).toMatchObject({ item: { number: 95 }, sure: true });
    expect(find("287")).toMatchObject({ item: { number: 95 }, sure: false });
  });

  it("goes by the link's words where a number means two tasks", () => {
    expect(find("9", "#9 Acme 站外引流方案")).toMatchObject({ item: { ref: "ODK-31" }, sure: true });
    expect(find("9", "#9 整理图片")).toMatchObject({ item: { ref: "ODK-9" }, sure: true });
    expect(find("9", "#9")).toMatchObject({ item: { ref: "ODK-9" }, sure: false });
  });

  it("still opens old links by the Hub's number", () => {
    expect(find("40", "Task 40")).toMatchObject({ item: { ref: "ODK-120" } });
    expect(findLinkedWorkItem({ key: "3" }, [item(3, undefined, "Old Hub")])).toMatchObject({ item: { number: 3 } });
  });
});

describe("findLinkedCloudTask", () => {
  const tasks = [
    { id: "c-1", ref: "OFF-12", title: "圣诞广告" },
    { id: "c-2", ref: "ACM-12", title: "首页改版" },
  ];
  it("needs the words too where there is only a number", () => {
    expect(findLinkedCloudTask({ key: "OFF-12" }, tasks)?.id).toBe("c-1");
    expect(findLinkedCloudTask({ key: "12", text: "#12 首页改版" }, tasks)?.id).toBe("c-2");
    expect(findLinkedCloudTask({ key: "12" }, tasks)).toBeNull();
  });
});
