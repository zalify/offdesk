import type { TerminalTranscriptMessage } from "./terminalTranscriptApi";

type ToolSample = Pick<TerminalTranscriptMessage, "tool_name">;
type ToolKind = "command" | "read" | "edit" | "web" | "agent" | "other";

/** Tool names of Claude Code, Codex, Gemini / Antigravity, Grok and OpenCode, without case and separators. */
const KIND_BY_NAME: Record<string, ToolKind> = {
  bash: "command",
  shell: "command",
  localshell: "command",
  exec: "command",
  execcommand: "command",
  runcommand: "command",
  runshellcommand: "command",
  commandexecution: "command",
  runterminalcommand: "command",
  read: "read",
  readfile: "read",
  readmanyfiles: "read",
  viewfile: "read",
  viewimage: "read",
  grep: "read",
  grepsearch: "read",
  searchfilecontent: "read",
  glob: "read",
  ls: "read",
  list: "read",
  listdir: "read",
  listdirectory: "read",
  codebasesearch: "read",
  edit: "edit",
  multiedit: "edit",
  write: "edit",
  writefile: "edit",
  writetofile: "edit",
  replace: "edit",
  replacefilecontent: "edit",
  multireplacefilecontent: "edit",
  notebookedit: "edit",
  applypatch: "edit",
  filechange: "edit",
  patch: "edit",
  strreplace: "edit",
  searchreplace: "edit",
  webfetch: "web",
  websearch: "web",
  searchweb: "web",
  googlewebsearch: "web",
  readurlcontent: "web",
  task: "agent",
  agent: "agent",
  invokesubagent: "agent",
};

export function toolKind(name: string | null | undefined): ToolKind {
  return KIND_BY_NAME[(name ?? "").toLowerCase().replace(/[^a-z]/g, "")] ?? "other";
}

const PHRASE: Record<ToolKind, { zh: (n: number) => string; en: (n: number) => string }> = {
  command: {
    zh: (n) => `运行了 ${n} 条命令`,
    en: (n) => `ran ${n} ${n === 1 ? "command" : "commands"}`,
  },
  edit: {
    zh: (n) => `改了 ${n} 次文件`,
    en: (n) => `made ${n} file ${n === 1 ? "edit" : "edits"}`,
  },
  read: {
    zh: (n) => `查看了 ${n} 次文件`,
    en: (n) => `looked at files ${n === 1 ? "once" : `${n} times`}`,
  },
  web: {
    zh: (n) => `上网查了 ${n} 次`,
    en: (n) => `searched the web ${n === 1 ? "once" : `${n} times`}`,
  },
  agent: {
    zh: (n) => `派出 ${n} 个子任务`,
    en: (n) => `started ${n} ${n === 1 ? "subtask" : "subtasks"}`,
  },
  other: {
    zh: (n) => `用了 ${n} 次工具`,
    en: (n) => `used ${n} ${n === 1 ? "tool" : "tools"}`,
  },
};

/** What matters most first, so a narrow line cuts off the least. */
const ORDER: readonly ToolKind[] = ["command", "edit", "agent", "web", "read", "other"];

/** What a run of tool calls did, in words: 「运行了 2 条命令，改了 1 次文件」. */
export function summarizeTools(tools: readonly ToolSample[], isZh: boolean): string {
  const counts = new Map<ToolKind, number>();
  for (const tool of tools) {
    const kind = toolKind(tool.tool_name);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts = ORDER.filter((kind) => counts.has(kind)).map((kind) =>
    PHRASE[kind][isZh ? "zh" : "en"](counts.get(kind)!),
  );
  if (isZh) return parts.join("，");
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
