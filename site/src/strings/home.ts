// The shape of the homepage's copy. Each language fills it in home.<lang>.ts.

export type Art = "doc" | "canvas" | "check" | "person" | "mail" | "code" | "table";
export type Status = "review" | "work" | "todo" | "done" | "idle";

/** A task card in the hero's stream: a chat with your reply, work under way, or work delivered. */
export interface StreamCard {
  kind: "chat" | "work" | "done";
  ref: string;
  who: string;
  title: string;
  /** A chat: what the AI listed, and what you wrote back */
  options?: string[];
  reply?: string;
  meta?: string;
  pct?: number;
  art?: Art;
}

export interface Scenario {
  id: string;
  tab: string;
  ref: string;
  brief: string;
  criteria: string[];
  process: { name: string; stat: string }[];
  why: string;
  who: string;
  time: string;
  question: string;
  /** The first one is what the AI recommends */
  options: { label: string; note: string }[];
  reply: string;
  after: string;
  files: { art: Art; name: string; meta: string }[];
  checks: string[];
}

export interface Teammate {
  kind: "ai" | "person";
  initial: string;
  name: string;
  role: string;
  spaces: string[];
  status: Status;
  rule: string;
  memory: string;
  now: string;
  /** A person's city and local time */
  place?: string;
}

export interface HomeCopy {
  hero: {
    ecosystemLabel: string;
    ecosystem: string[];
    titleBefore: string;
    titleEmph: string;
    titleAfter: string;
    lead: string;
    proof: { value: string; label: string }[];
    macCta: string;
    howCta: string;
    macNote: string;
    macOthers: { before: string; windows: string; between: string; linux: string; after: string };
    phoneLead: string;
    phoneNote: string;
    phoneLink: string;
    stream: {
      label: string;
      hint: string;
      pause: string;
      play: string;
      chat: string;
      working: string;
      done: string;
      col1: StreamCard[];
      col2: StreamCard[];
    };
  };
  assign: {
    heading: string;
    sub: string;
    briefLabel: string;
    criteriaLabel: string;
    processLabel: string;
    whyLabel: string;
    chatLabel: string;
    recommended: string;
    you: string;
    filesLabel: string;
    checksLabel: string;
    scenarios: Scenario[];
  };
  teammates: {
    heading: string;
    sub: string;
    filterLabel: string;
    listLabel: string;
    filters: { id: string; label: string }[];
    /** {n} is the number of cards shown */
    count: string;
    ruleLabel: string;
    memoryLabel: string;
    nowLabel: string;
    timeLabel: string;
    aiBadge: string;
    personBadge: string;
    sample: string;
    people: Teammate[];
  };
  workflow: {
    heading: string;
    sub: string;
    steps: { id: string; title: string; body: string; bar: string; meta: string }[];
    screens: {
      sample: string;
      newTask: string;
      status: Record<"review" | "work" | "todo" | "done", string>;
      tasks: { ref: string; name: string; who: string; ai: boolean; due: string; status: "review" | "work" | "todo" | "done" }[];
      machines: { name: string; place: string; runs: { who: string; agent: string; doing: string }[] }[];
      online: string;
      phoneTitle: string;
      phoneIntro: string;
      phoneChat: { title: string; options: string[]; reply: string; after: string };
      phoneInput: string;
      docTitle: string;
      docMeta: string;
      docPoints: string[];
      docAsk: string;
      docReply: string;
    };
  };
  report: {
    heading: string;
    sub: string;
    sample: string;
    sourceLabel: string;
    sources: string[];
    kpis: { value: string; label: string }[];
    tableTitle: string;
    tableMeta: string;
    colTask: string;
    colWho: string;
    colDone: string;
    rows: { ref: string; name: string; who: string; ai: boolean; done: string }[];
    rest: string;
    reviewTitle: string;
    reviewItems: { ref: string; name: string }[];
    dueTitle: string;
    dueDays: { day: string; n: number }[];
    dueAlt: string;
  };
  trust: { title: string; body: string }[];
  download: {
    heading: string;
    sub: string;
    platforms: { name: string; detail: string; action: string; href: string }[];
    selfHostSummary: string;
    selfHostLead: string;
    selfHostCommand: string;
    selfHostCommandLabel: string;
    selfHostWindowsCommand: string;
    selfHostWindowsLabel: string;
    copyLabel: string;
    copiedLabel: string;
    githubLabel: string;
  };
  closing: {
    lines: string[];
    lead: string;
    micro: string;
    cloudTitle: string;
    cloudLead: string;
  };
}
