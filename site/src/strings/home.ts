// The shape of the homepage's copy. Each language fills it in home.<lang>.ts.

export type Art = "doc" | "canvas" | "check" | "person" | "mail" | "code" | "table";
export type Status = "ask" | "work" | "done" | "idle";

/** A task card in the hero's stream: it waits on you, is under way, or is delivered. */
export interface StreamCard {
  kind: "ask" | "work" | "done";
  ref: string;
  who: string;
  title: string;
  options?: string[];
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
  options: { label: string; note: string }[];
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
    sendCta: string;
    copyCta: string;
    copiedCta: string;
    shareTitle: string;
    phoneNote: string;
    phoneLink: string;
    stream: {
      label: string;
      hint: string;
      pause: string;
      play: string;
      needs: string;
      working: string;
      done: string;
      answered: string;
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
    askLabel: string;
    filesLabel: string;
    checksLabel: string;
    replied: string;
    undo: string;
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
    steps: { id: string; title: string; body: string; bar: string; meta: string; alt: string }[];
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
