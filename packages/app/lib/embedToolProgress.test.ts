import { describe, expect, it } from "vitest";
import type { EmbedToolStep } from "./embedTranscript";
import {
  classifyEmbedToolStep,
  mapEmbedToolStepToSemantic,
  resolveToolStepState,
  sanitizeSemanticDetail,
  summarizeEmbedToolSteps,
} from "./embedToolProgress";

function makeStep(
  overrides: Partial<EmbedToolStep> & Pick<EmbedToolStep, "title">,
): EmbedToolStep {
  return {
    toolCallId: overrides.toolCallId ?? "tc_1",
    title: overrides.title,
    kind: overrides.kind ?? "tool",
    status: overrides.status ?? "completed",
    content: overrides.content ?? "",
  };
}

describe("embedToolProgress semantic mapping (ODK-461)", () => {
  it("normalizes running, completed, and failed step states", () => {
    expect(resolveToolStepState("running")).toBe("running");
    expect(resolveToolStepState("pending")).toBe("running");
    expect(resolveToolStepState("in_progress")).toBe("running");
    expect(resolveToolStepState("completed")).toBe("completed");
    expect(resolveToolStepState("done")).toBe("completed");
    expect(resolveToolStepState("error")).toBe("failed");
    expect(resolveToolStepState("failed")).toBe("failed");
  });

  it("maps customer history, memory, and dossier lookups cleanly", () => {
    const cases = [
      makeStep({
        title: "run_command: /home/chareice/.local/bin/offdesk memory search --query acme",
        status: "running",
      }),
      makeStep({
        title: "Bash: offdesk dossier show --customer c1",
        status: "completed",
      }),
      makeStep({
        title:
          "read_file: /home/chareice/.offdesk/embed/t1/u1/customers/c1/memory/acme-notes.md",
        status: "completed",
      }),
      makeStep({
        title: "Bash: kitik threads list --customer c1",
        status: "running",
      }),
    ];

    expect(mapEmbedToolStepToSemantic(cases[0])).toMatchObject({
      category: "customer_history",
      state: "running",
      label: "正在查阅客户档案与历史记录",
      detail: null,
    });
    expect(mapEmbedToolStepToSemantic(cases[1])).toMatchObject({
      category: "customer_history",
      state: "completed",
      label: "已查阅客户档案与历史记录",
      detail: null,
    });
    expect(mapEmbedToolStepToSemantic(cases[2])).toMatchObject({
      category: "customer_history",
      state: "completed",
      label: "已查阅客户档案与历史记录",
      detail: "acme-notes.md",
    });
    expect(mapEmbedToolStepToSemantic(cases[3])).toMatchObject({
      category: "customer_history",
      state: "running",
      label: "正在查阅客户档案与历史记录",
    });
  });

  it("maps file reads and attachment inspections without misclassifying /customers/<id>/ workspaces", () => {
    const readOutputImg = makeStep({
      title:
        "read_file: /home/chareice/.offdesk/embed/t1/u1/customers/c1/outputs/quote-sheet.png",
      status: "completed",
    });
    const readUploadPdf = makeStep({
      title:
        "read_file: /Users/alice/workspace/customers/c2/uploads/acme-spec.pdf",
      status: "running",
    });
    const grepCmd = makeStep({
      title: "Bash: grep -rn 'MOQ' /home/chareice/uploads",
      status: "completed",
    });
    const lsCmd = makeStep({
      title: "Bash: ls -la /home/chareice/.offdesk/embed/t1/u1/customers/c1",
      status: "completed",
    });
    const globTool = makeStep({
      title: "glob: **/*.png",
      status: "completed",
    });

    expect(mapEmbedToolStepToSemantic(readOutputImg)).toMatchObject({
      category: "read_files",
      label: "已查阅相关资料",
      detail: "quote-sheet.png",
    });
    expect(mapEmbedToolStepToSemantic(readUploadPdf)).toMatchObject({
      category: "read_files",
      label: "正在查阅相关资料与文件",
      detail: "acme-spec.pdf",
    });
    expect(mapEmbedToolStepToSemantic(grepCmd)).toMatchObject({
      category: "read_files",
      label: "已查阅相关资料",
      detail: null,
    });
    expect(mapEmbedToolStepToSemantic(lsCmd)).toMatchObject({
      category: "read_files",
      label: "已查阅相关资料",
      detail: null,
    });
    expect(mapEmbedToolStepToSemantic(globTool)).toMatchObject({
      category: "read_files",
      label: "已查阅相关资料",
      detail: null,
    });
  });

  it("maps web search, Apify, Douyin, and external HTTP research", () => {
    const webSearch = makeStep({
      title: "search_web: 380gsm cotton hoodie pricing",
      status: "running",
    });
    const webFetch = makeStep({
      title: "WebFetch: https://example.com/catalog",
      status: "completed",
    });
    const apifyCurl = makeStep({
      title:
        "Bash: curl -s https://api.apify.com/v2/acts/socialdatax~douyin/runs",
      status: "running",
    });
    const mcpDouyin = makeStep({
      title: "mcp__douyin__search_videos",
      status: "completed",
    });

    expect(mapEmbedToolStepToSemantic(webSearch)).toMatchObject({
      category: "web_search",
      label: "正在检索外部资料与行情",
      detail: "380gsm cotton hoodie pricing",
    });
    expect(mapEmbedToolStepToSemantic(webFetch)).toMatchObject({
      category: "web_search",
      label: "已完成外部资料检索",
      detail: null,
    });
    expect(mapEmbedToolStepToSemantic(apifyCurl)).toMatchObject({
      category: "web_search",
      label: "正在检索外部资料与行情",
      detail: null,
    });
    expect(mapEmbedToolStepToSemantic(mcpDouyin)).toMatchObject({
      category: "web_search",
      label: "已完成外部资料检索",
      detail: null,
    });
  });

  it("maps image, visual sheet, PDF, DOCX, and outputs generation", () => {
    const imgGen = makeStep({
      title: "image-generator",
      status: "running",
    });
    const pyOut = makeStep({
      title:
        "Bash: python3 /home/chareice/scripts/render.py --out /home/chareice/.../outputs/acme-sheet.pdf",
      status: "completed",
    });
    const writeOut = makeStep({
      title:
        "write_file: /home/chareice/.offdesk/embed/t1/u1/customers/c1/outputs/mockup.png",
      status: "running",
    });
    const playwrightOut = makeStep({
      title: "Bash: playwright screenshot http://localhost:3000 outputs/card.png",
      status: "completed",
    });
    const ffmpegOut = makeStep({
      title: "Bash: ffmpeg -i sample.mp4 -vf fps=1 outputs/frame.jpg",
      status: "completed",
    });
    const convertOut = makeStep({
      title: "Bash: convert raw.png -resize 1200x outputs/resized.webp",
      status: "completed",
    });

    expect(mapEmbedToolStepToSemantic(imgGen)).toMatchObject({
      category: "generate_output",
      label: "正在生成图片/文件产出",
      detail: null,
    });
    expect(mapEmbedToolStepToSemantic(pyOut)).toMatchObject({
      category: "generate_output",
      label: "已生成文件产出",
      detail: "acme-sheet.pdf",
    });
    expect(mapEmbedToolStepToSemantic(writeOut)).toMatchObject({
      category: "generate_output",
      label: "正在生成图片/文件产出",
      detail: "mockup.png",
    });
    expect(mapEmbedToolStepToSemantic(playwrightOut)).toMatchObject({
      category: "generate_output",
      label: "已生成文件产出",
      detail: "card.png",
    });
    expect(mapEmbedToolStepToSemantic(ffmpegOut)).toMatchObject({
      category: "generate_output",
      label: "已生成文件产出",
      detail: "frame.jpg",
    });
    expect(mapEmbedToolStepToSemantic(convertOut)).toMatchObject({
      category: "generate_output",
      label: "已生成文件产出",
      detail: "resized.webp",
    });
  });

  it("maps internal team consult / handoff / question commands", () => {
    const cmds = [
      "Bash: offdesk question --to @ops 'check dispatch'",
      "Bash: offdesk handoff --to @sales",
      "Bash: offdesk item create --title 'Acme sample'",
      "Bash: offdesk bot ask @pricing",
    ];
    for (const title of cmds) {
      expect(classifyEmbedToolStep(makeStep({ title }))).toEqual({
        category: "team_consult",
        detail: null,
      });
    }
    expect(
      mapEmbedToolStepToSemantic(
        makeStep({ title: cmds[0], status: "running" }),
      ).label,
    ).toBe("正在向内部团队协查");
    expect(
      mapEmbedToolStepToSemantic(
        makeStep({ title: cmds[1], status: "completed" }),
      ).label,
    ).toBe("已完成内部团队协查");
  });

  it("maps generic shell/python/node calculation steps and safe fallbacks without leaking raw names", () => {
    expect(
      mapEmbedToolStepToSemantic(
        makeStep({ title: "run_command", status: "running" }),
      ),
    ).toMatchObject({
      category: "data_processing",
      label: "正在执行数据整理与校验",
      detail: null,
    });
    expect(
      mapEmbedToolStepToSemantic(
        makeStep({
          title: "Bash: python3 /home/chareice/calc_margin.py",
          status: "completed",
        }),
      ),
    ).toMatchObject({
      category: "data_processing",
      label: "已完成数据整理与校验",
      detail: null,
    });
    expect(
      mapEmbedToolStepToSemantic(
        makeStep({
          title: "mcp__secret_internal__sync_records",
          status: "running",
        }),
      ),
    ).toMatchObject({
      category: "general",
      label: "正在处理中",
      detail: null,
    });
    expect(
      mapEmbedToolStepToSemantic(
        makeStep({
          title: "mcp__secret_internal__sync_records",
          status: "completed",
        }),
      ),
    ).toMatchObject({
      category: "general",
      label: "已完成处理",
      detail: null,
    });
  });

  it("never leaks /home/chareice, /Users, raw run_command, mcp__..., or stdout into Level-0 or Level-1", () => {
    const rawSteps: EmbedToolStep[] = [
      makeStep({
        toolCallId: "tc_1",
        title:
          "run_command: /home/chareice/.local/bin/offdesk memory search --customer c1",
        status: "completed",
        content:
          "STDOUT_LEAK_TOKEN /home/chareice/.offdesk/db.sqlite\nraw debug line 2",
      }),
      makeStep({
        toolCallId: "tc_2",
        title: "mcp__internal_erp__query_stock",
        status: "completed",
        content: "ERP_RAW_JSON={\"secret\":true}",
      }),
      makeStep({
        toolCallId: "tc_3",
        title:
          "Bash: python3 /Users/dev/scripts/build.py --out /home/chareice/outputs/acme-quote.pdf",
        status: "running",
        content: "Traceback (most recent call last): /home/chareice/main.py",
      }),
    ];

    const summary = summarizeEmbedToolSteps(rawSteps);
    const serialized = JSON.stringify({
      headline: summary.headline,
      steps: summary.steps,
    });

    expect(serialized).not.toContain("/home/chareice");
    expect(serialized).not.toContain("/Users/dev");
    expect(serialized).not.toContain("run_command");
    expect(serialized).not.toContain("mcp__");
    expect(serialized).not.toContain("STDOUT_LEAK_TOKEN");
    expect(serialized).not.toContain("ERP_RAW_JSON");
    expect(serialized).not.toContain("Traceback");
    expect(serialized).not.toContain("build.py");
    expect(summary.headline).toBe("正在生成图片/文件产出（第 3 步）");
    expect(summary.steps[2].detail).toBe("acme-quote.pdf");
  });

  it("sanitizes unsafe detail candidates defensively", () => {
    expect(sanitizeSemanticDetail("/home/chareice/file.txt")).toBeNull();
    expect(sanitizeSemanticDetail("/Users/alice/file.txt")).toBeNull();
    expect(sanitizeSemanticDetail("C:\\Users\\alice\\file.txt")).toBeNull();
    expect(sanitizeSemanticDetail("run_command")).toBeNull();
    expect(sanitizeSemanticDetail("mcp__foo__bar")).toBeNull();
    expect(sanitizeSemanticDetail("line1\nline2")).toBeNull();
    expect(sanitizeSemanticDetail("foo --flag bar")).toBeNull();
    expect(sanitizeSemanticDetail("tc_12345")).toBeNull();
    expect(sanitizeSemanticDetail("acme-quote.pdf")).toBe("acme-quote.pdf");
  });

  it("formats Level-0 summary for running and completed tool groups accurately", () => {
    // Running: 3rd of 3 sequential steps
    const running3 = summarizeEmbedToolSteps([
      makeStep({ toolCallId: "1", title: "offdesk memory list", status: "completed" }),
      makeStep({ toolCallId: "2", title: "read_file: ./uploads/spec.pdf", status: "completed" }),
      makeStep({ toolCallId: "3", title: "search_web: cotton GSM", status: "running" }),
    ]);
    expect(running3.state).toBe("running");
    expect(running3.headline).toBe("正在检索外部资料与行情（第 3 步）");

    // Running: earlier step still running in parallel (2/3)
    const runningParallel = summarizeEmbedToolSteps([
      makeStep({ toolCallId: "1", title: "offdesk memory list", status: "completed" }),
      makeStep({
        toolCallId: "2",
        title: "write_file: outputs/sheet.png",
        status: "running",
      }),
      makeStep({ toolCallId: "3", title: "read_file: ./uploads/a.png", status: "completed" }),
    ]);
    expect(runningParallel.state).toBe("running");
    expect(runningParallel.headline).toBe("正在生成图片/文件产出（2/3）");

    // Completed single step -> shows that step's concise Chinese semantic label
    const completed1 = summarizeEmbedToolSteps([
      makeStep({ toolCallId: "1", title: "Bash: offdesk memory search acme", status: "completed" }),
    ]);
    expect(completed1.state).toBe("completed");
    expect(completed1.headline).toBe("已查阅客户档案与历史记录");

    // Completed 4 steps -> concise count summary
    const completed4 = summarizeEmbedToolSteps([
      makeStep({ toolCallId: "1", title: "offdesk memory list", status: "completed" }),
      makeStep({ toolCallId: "2", title: "read_file: ./uploads/a.png", status: "completed" }),
      makeStep({ toolCallId: "3", title: "search_web: fabric GSM", status: "completed" }),
      makeStep({ toolCallId: "4", title: "write_file: outputs/out.png", status: "completed" }),
    ]);
    expect(completed4.state).toBe("completed");
    expect(completed4.headline).toBe("已完成 4 个处理步骤");

    // Completed with 1 failed step out of 3
    const partialFail = summarizeEmbedToolSteps([
      makeStep({ toolCallId: "1", title: "offdesk memory list", status: "completed" }),
      makeStep({ toolCallId: "2", title: "search_web: fabric GSM", status: "error" }),
      makeStep({ toolCallId: "3", title: "read_file: ./uploads/a.png", status: "completed" }),
    ]);
    expect(partialFail.state).toBe("failed");
    expect(partialFail.headline).toBe("已完成 2/3 个处理步骤（1 步异常）");
  });
});
