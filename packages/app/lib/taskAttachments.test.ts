import { describe, expect, it } from "vitest";
import {
  MAX_TASK_FILE_BYTES,
  extractTransferFiles,
  isTaskImageFile,
  selectTaskFiles,
  taskFileProblem,
  taskUploadErrorMessage,
} from "./taskAttachments";

const file = (name: string, size: number, type = "") => ({ name, size, type });

describe("task attachments", () => {
  it("accepts images, videos and common files up to 25 MB", () => {
    for (const f of [
      file("shot.png", 2048, "image/png"),
      file("demo.mp4", 20 * 1024 * 1024, "video/mp4"),
      file("spec.pdf", 1024, "application/pdf"),
      file("plan.docx", 1024),
      file("assets.zip", MAX_TASK_FILE_BYTES, "application/zip"),
    ]) {
      expect(taskFileProblem(f, true)).toBeNull();
    }
  });

  it("names the file and the limit when it is too large or empty", () => {
    const big = taskFileProblem(file("launch.mov", 31 * 1024 * 1024, "video/quicktime"), true);
    expect(big).toContain("launch.mov");
    expect(big).toContain("25 MB");
    expect(taskFileProblem(file("launch.mov", 31 * 1024 * 1024), false)).toContain("25 MB limit");
    expect(taskFileProblem(file("folder", 0), true)).toContain("空文件");
  });

  it("keeps the good files, caps the count and says what was left out", () => {
    const picked = [
      file("a.png", 10, "image/png"),
      file("too-big.zip", MAX_TASK_FILE_BYTES + 1),
      file("b.pdf", 10),
      file("c.txt", 10),
    ];
    const { accepted, problem } = selectTaskFiles(1, picked, 3, true);
    expect(accepted.map((f) => f.name)).toEqual(["a.png", "b.pdf"]);
    expect(problem).toContain("too-big.zip");
    expect(problem).toContain("最多 3 个");
    expect(selectTaskFiles(0, [file("a.png", 10)], 3, true).problem).toBeNull();
  });

  it("accepts unlimited valid files when no count cap is passed", () => {
    const many = Array.from({ length: 25 }, (_, i) => file(`f-${i}.png`, 100, "image/png"));
    const { accepted, problem } = selectTaskFiles(10, many, undefined, true);
    expect(accepted).toHaveLength(25);
    expect(problem).toBeNull();
  });

  it("tells pictures the AI can read from other files", () => {
    expect(isTaskImageFile(file("a.PNG", 1))).toBe(true);
    expect(isTaskImageFile(file("clip", 1, "image/webp"))).toBe(true);
    expect(isTaskImageFile(file("demo.mp4", 1, "video/mp4"))).toBe(false);
    expect(isTaskImageFile(file("notes.md", 1))).toBe(false);
  });

  it("reads every pasted or dropped file, not only images", () => {
    const pdf = new File(["x"], "spec.pdf", { type: "application/pdf" });
    const png = new File(["x"], "shot.png", { type: "image/png" });
    const items = [
      { kind: "string", type: "text/plain", getAsFile: () => null },
      { kind: "file", type: pdf.type, getAsFile: () => pdf },
      { kind: "file", type: png.type, getAsFile: () => png },
    ];
    expect(extractTransferFiles({ items, files: [pdf, png] })).toEqual([pdf, png]);
    expect(extractTransferFiles({ files: [pdf] })).toEqual([pdf]);
    expect(extractTransferFiles(null)).toEqual([]);
  });

  it("explains a failed upload", () => {
    const tooLarge = Object.assign(new Error("Payload Too Large"), { status: 413 });
    expect(taskUploadErrorMessage("demo.mp4", tooLarge, true)).toContain("25 MB");
    expect(taskUploadErrorMessage("demo.mp4", new Error("offline"), false)).toBe(
      '"demo.mp4" failed to upload: offline',
    );
  });
});
