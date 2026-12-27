import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentRunRequest } from "@offdesk/shared";
import {
  PlanStepsList,
  PrecisionChatSeat,
  type ChatSeatState,
} from "./PrecisionChatSeat.web";
import { PrecisionRunAsk } from "./PrecisionRunAsk.web";

const request = (extra: Partial<AgentRunRequest>): AgentRunRequest =>
  ({ id: "rq-1", kind: "approval", prompt: "", options: [], ...extra }) as AgentRunRequest;

type Props = Parameters<typeof PrecisionRunAsk>[0];
const render = (props: Partial<Props>) =>
  renderToStaticMarkup(
    createElement(PrecisionRunAsk, {
      request: request({}),
      preview: null,
      busy: false,
      onAnswer: () => {},
      onOpenTerminal: () => {},
      isZh: true,
      ...props,
    }),
  );

describe("PrecisionRunAsk", () => {
  it("shows the command to allow, with both answers and the way to the terminal", () => {
    const html = render({
      preview: { command: "pnpm up --latest", isShell: true, isFolderTrust: false },
    });
    expect(html).toContain("要运行这条命令，可以吗？");
    expect(html).toContain("pnpm up --latest");
    expect(html).toContain('data-testid="chat-approval-approve"');
    expect(html).toContain('data-testid="chat-approval-decline"');
    expect(html).toContain("看终端");
    expect(html).not.toContain("看不到具体");
  });

  it("says so when it can't tell what would be done", () => {
    const html = render({ preview: { command: "", isShell: false, isFolderTrust: false } });
    expect(html).toContain("先看一眼终端再决定");
    expect(html).not.toContain('data-testid="chat-approval-command"');
  });

  it("asks about a folder in its own words", () => {
    const html = render({ preview: { command: "/tmp/shop", isShell: false, isFolderTrust: true } });
    expect(html).toContain(">信任<");
    expect(html).toContain(">不信任<");
  });

  it("offers a question's answers, and the terminal when there are none", () => {
    const choice = render({
      request: request({
        kind: "question",
        prompt: "用哪个环境？",
        options: [{ id: "1", label: "预览" }, { id: "2", label: "线上" }],
      } as Partial<AgentRunRequest>),
    });
    expect(choice).toContain("用哪个环境？");
    expect(choice).toContain('data-testid="chat-ask-option-2"');
    expect(choice).not.toContain("看终端");
    const typed = render({ request: request({ kind: "input" } as Partial<AgentRunRequest>) });
    expect(typed).toContain('data-testid="chat-pending-input"');
    expect(typed).toContain("终端里有个问题等你回答");
    expect(typed).toContain("看终端");
  });

  it("keeps the answers and says what went wrong", () => {
    const html = render({
      preview: { command: "ls", isShell: true, isFolderTrust: false },
      error: "没有发出去",
    });
    expect(html).toMatch(/role="alert"[^>]*>没有发出去/);
    expect(html).toContain('data-testid="chat-approval-approve"');
  });
});

describe("PrecisionChatSeat", () => {
  const seat = (state: ChatSeatState) =>
    renderToStaticMarkup(
      createElement(PrecisionChatSeat, { agent: null, tool: "claude", state, isZh: true }),
    );

  it("says how far a turn is and since when", () => {
    const html = seat({ pose: "working", text: "正在改导航", steps: "1/3", startedAtMs: Date.now() });
    expect(html).toContain("正在改导航");
    expect(html).toContain("1/3");
    expect(html).toContain('data-testid="coss-agent-thinking"');
  });

  it("turns the step badge into a clickable popover trigger when planSteps are provided and renders ordered step states", () => {
    const planSteps = [
      { title: "Read backend contract", status: "completed" as const },
      { title: "Build live seat popover", status: "in_progress" as const },
      { title: "Run full build", status: "pending" as const },
    ];
    const seatHtml = seat({
      pose: "working",
      text: "Build live seat popover",
      steps: "1/3",
      planSteps,
      startedAtMs: Date.now(),
    });
    expect(seatHtml).toContain('data-testid="chat-plan-steps"');
    expect(seatHtml).toContain("1/3");

    const listHtml = renderToStaticMarkup(
      createElement(PlanStepsList, {
        steps: planSteps,
        progress: "1/3",
        isZh: true,
      }),
    );
    expect(listHtml).toContain('data-testid="chat-plan-steps-list"');
    expect(listHtml).toContain('data-step-status="completed"');
    expect(listHtml).toContain('data-step-status="in_progress"');
    expect(listHtml).toContain('data-step-status="pending"');
    expect(listHtml).toContain("Read backend contract");
    expect(listHtml).toContain("Build live seat popover");
    expect(listHtml).toContain("Run full build");
  });

  it("only says the word when it waits or is done", () => {
    for (const state of [
      { pose: "asking", text: "等你允许" },
      { pose: "done", text: "做完了" },
    ] as const) {
      const html = seat(state);
      expect(html).toContain(state.text);
      expect(html).not.toContain('data-testid="coss-agent-thinking"');
    }
  });
});
