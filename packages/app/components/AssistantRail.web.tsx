// The 助理 page's detail rail: who this is, what is on their plate, what they produced, what runs on
// a schedule, and which computer they live on. Sans for people; mono only for the path and engine.

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import {
  DISPATCHER_ROLE_LINE,
  itemStateWord,
  openItemsOf,
  type ArtifactRef,
} from "@/lib/assistantModel";
import { describeBotError } from "@/lib/botErrors";
import { listJournal, type JournalRow } from "@/lib/botDossierApi";
import { listRoutines, updateRoutine, formatSchedule, type BotRoutine } from "@/lib/botRoutinesApi";
import { openBotDialog, openLedger } from "@/lib/botsStore";
import { listWorkItems, type TerminalBot, type WorkItem } from "@/lib/terminalBotsApi";
import { ArtifactGlyph } from "./AssistantArtifacts.web";
import { AssistantAvatar } from "./AssistantAvatar.web";

const POLL_MS = 15_000;
const SHOWN_ITEMS = 5;
const SHOWN_LIBRARY = 6;

/** Fetches now and every 15 s while the rail is up; a failed refresh keeps what it had. */
function usePolled<T>(load: () => Promise<T>, key: string): { data: T | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setData(null);
  }, [key]);
  useEffect(() => {
    let live = true;
    const run = () => {
      if (document.hidden) return;
      load().then(
        (next) => live && setData(next),
        () => undefined,
      );
    };
    run();
    const id = window.setInterval(run, POLL_MS);
    return () => {
      live = false;
      window.clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  return { data, reload: useCallback(() => setTick((t) => t + 1), []) };
}

function Section({ title, testId, action, children }: { title: string; testId: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="odk-as-rail-section" data-testid={testId}>
      <div className="odk-as-rail-title">
        <span>{title}</span>
        {action}
      </div>
      {children}
    </section>
  );
}

function Quiet({ children, testId }: { children: React.ReactNode; testId?: string }) {
  return (
    <p className="odk-as-rail-quiet" data-testid={testId}>
      {children}
    </p>
  );
}

function MoreLink({ onClick, testId, label = "全部" }: { onClick: () => void; testId: string; label?: string }) {
  return (
    <button type="button" className="odk-as-rail-more" data-testid={testId} onClick={onClick}>
      {label}
      <ChevronRight size={12} aria-hidden />
    </button>
  );
}

export interface AssistantRailProps {
  /** null: the dispatcher of a Space that has none yet. */
  bot: TerminalBot | null;
  isDispatcher: boolean;
  /** Stands in for the avatar id before the Bot exists. */
  fallbackId: string;
  /** Drafts, tables and files this thread mentions, newest first. */
  library: ArtifactRef[];
  machineName: string | null;
  onOpenArtifact: (artifact: ArtifactRef) => void;
  onOpenTerminal: (bot: TerminalBot) => void;
}

export function AssistantRail({ bot, isDispatcher, fallbackId, library, machineName, onOpenArtifact, onOpenTerminal }: AssistantRailProps) {
  const botId = bot?.id ?? null;
  return (
    <div className="odk-as-rail-inner">
      <section className="odk-as-rail-head" data-testid="assistant-rail-head">
        <AssistantAvatar id={bot?.id ?? fallbackId} name={bot?.name ?? "调度"} size={64} />
        <div className="odk-as-rail-who">
          <div className="odk-as-rail-name">{bot?.name ?? "调度"}</div>
          <div className="odk-as-rail-role">{isDispatcher ? DISPATCHER_ROLE_LINE : bot?.role || "还没有写角色"}</div>
        </div>
        {bot && (
          <button
            type="button"
            className="odk-as-opt"
            data-testid="assistant-rail-dossier"
            onClick={() => openBotDialog({ kind: "dossier", bot })}
          >
            档案
          </button>
        )}
      </section>

      {botId && bot ? (
        <>
          <PlateSection bot={bot} />
          <LibrarySection library={library} onOpen={onOpenArtifact} />
          <RoutinesSection bot={bot} />
          <ComputerSection bot={bot} machineName={machineName} onOpenTerminal={onOpenTerminal} />
        </>
      ) : (
        <>
          <Section title="手上的事" testId="assistant-rail-items">
            <Quiet>还没有。跟调度说第一件事，它会安排。</Quiet>
          </Section>
          <LibrarySection library={library} onOpen={onOpenArtifact} />
        </>
      )}
    </div>
  );
}

// --- 手上的事 -------------------------------------------------------------------------------------

function PlateSection({ bot }: { bot: TerminalBot }) {
  const items = usePolled<WorkItem[]>(() => listWorkItems({ botId: bot.id, includeClosed: false }).then((r) => r ?? []), `items:${bot.id}`);
  const journal = usePolled<JournalRow[]>(() => listJournal(bot.id, 3), `journal:${bot.id}`);
  const open = useMemo(() => (items.data ? openItemsOf(items.data, bot.id) : null), [items.data, bot.id]);
  const loaded = open !== null;
  const empty = loaded && open.length === 0 && (journal.data?.length ?? 0) === 0;

  return (
    <Section
      title="手上的事"
      testId="assistant-rail-items"
      action={<MoreLink testId="assistant-rail-ledger" onClick={() => openLedger({ botId: bot.id })} />}
    >
      {!loaded ? (
        <Quiet>正在读取…</Quiet>
      ) : (
        <>
          {open.length === 0 ? (
            <Quiet testId="assistant-rail-items-empty">手上没有事。</Quiet>
          ) : (
            <ul className="odk-as-rail-list">
              {open.slice(0, SHOWN_ITEMS).map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="odk-as-rail-row"
                    data-testid="assistant-rail-item"
                    onClick={() => openLedger({ botId: bot.id, itemId: item.id })}
                  >
                    <span className="odk-as-rail-num">#{item.number}</span>
                    <span className="odk-as-rail-row-title">{item.title}</span>
                    <span className="odk-as-rail-state" data-state={item.status}>
                      {itemStateWord(item.status)}
                    </span>
                  </button>
                </li>
              ))}
              {open.length > SHOWN_ITEMS && <li className="odk-as-rail-quiet">还有 {open.length - SHOWN_ITEMS} 件</li>}
            </ul>
          )}
          {!empty && (journal.data?.length ?? 0) > 0 && (
            <div className="odk-as-rail-sub" data-testid="assistant-rail-journal">
              <div className="odk-as-rail-subtitle">最近完成</div>
              <ul className="odk-as-rail-list">
                {journal.data!.map((row) => (
                  <li key={row.id} className="odk-as-rail-line">
                    {row.line}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

// --- 资料库 ---------------------------------------------------------------------------------------

function LibrarySection({ library, onOpen }: { library: ArtifactRef[]; onOpen: (artifact: ArtifactRef) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? library : library.slice(0, SHOWN_LIBRARY);
  return (
    <Section
      title="资料库"
      testId="assistant-rail-library"
      action={
        library.length > SHOWN_LIBRARY ? (
          <MoreLink
            testId="assistant-rail-library-all"
            label={all ? "收起" : "全部"}
            onClick={() => setAll((v) => !v)}
          />
        ) : null
      }
    >
      {library.length === 0 ? (
        <Quiet testId="assistant-rail-library-empty">对话里的文档、表格和文件会收在这里。</Quiet>
      ) : (
        <ul className="odk-as-rail-list">
          {shown.map((artifact) => (
            <li key={artifact.key}>
              <button
                type="button"
                className="odk-as-rail-row"
                data-testid="assistant-rail-artifact"
                data-kind={artifact.kind}
                onClick={() => onOpen(artifact)}
              >
                <span className="odk-as-rail-glyph">
                  <ArtifactGlyph kind={artifact.kind} size={15} />
                </span>
                <span className="odk-as-rail-row-title">{artifact.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// --- 定时任务 ---------------------------------------------------------------------------------------

function RoutinesSection({ bot }: { bot: TerminalBot }) {
  const routines = usePolled<BotRoutine[]>(() => listRoutines(bot.id).then((r) => r ?? []), `routines:${bot.id}`);
  const [override, setOverride] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setOverride({});
    setError(null);
  }, [bot.id]);

  const toggle = async (routine: BotRoutine) => {
    const next = !(override[routine.id] ?? routine.enabled);
    setOverride((prev) => ({ ...prev, [routine.id]: next }));
    setError(null);
    try {
      await updateRoutine(routine.id, { enabled: next });
      routines.reload();
    } catch (err) {
      setOverride((prev) => {
        const { [routine.id]: _drop, ...rest } = prev;
        return rest;
      });
      setError(describeBotError(err, "没改成").message);
    }
  };

  const list = routines.data;
  return (
    <Section title="定时任务" testId="assistant-rail-routines">
      {list === null ? (
        <Quiet>正在读取…</Quiet>
      ) : list.length === 0 ? (
        <button
          type="button"
          className="odk-as-rail-suggest"
          data-testid="assistant-rail-routine-new"
          onClick={() => openBotDialog({ kind: "dossier", bot, tab: "routines" })}
        >
          ＋ 创建定时任务
        </button>
      ) : (
        <ul className="odk-as-rail-list">
          {list.map((routine) => {
            const on = override[routine.id] ?? routine.enabled;
            return (
              <li key={routine.id} className="odk-as-rail-routine" data-testid="assistant-rail-routine" data-enabled={on ? "true" : "false"}>
                <span className="odk-as-rail-routine-main">
                  <span className="odk-as-rail-row-title">{routine.name}</span>
                  <span className="odk-as-rail-routine-when">{formatSchedule(routine)}</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={`${routine.name}：${on ? "开" : "关"}`}
                  className="odk-as-switch"
                  data-testid="assistant-rail-routine-toggle"
                  onClick={() => void toggle(routine)}
                >
                  <i />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <div className="odk-as-error" role="alert" style={{ marginTop: 8, marginBottom: 0 }}>
          {error}
        </div>
      )}
    </Section>
  );
}

// --- 电脑 -----------------------------------------------------------------------------------------

function ComputerSection({
  bot,
  machineName,
  onOpenTerminal,
}: {
  bot: TerminalBot;
  machineName: string | null;
  onOpenTerminal: (bot: TerminalBot) => void;
}) {
  const online = bot.machine_online !== false;
  const meta = [bot.cwd, bot.engine].filter((part): part is string => Boolean(part));
  return (
    <Section title="电脑" testId="assistant-rail-computer">
      <div className="odk-as-rail-machine">
        <span className="odk-as-rail-row-title" data-testid="assistant-rail-machine-name">
          {machineName ?? "这台电脑"}
        </span>
        <span className="odk-as-rail-presence" data-online={online ? "true" : "false"} data-testid="assistant-rail-machine-state">
          <span className="odk-as-dot odk-as-dot--sm" />
          {online ? "在线" : "睡着了"}
        </span>
      </div>
      {meta.length > 0 && (
        <div className="odk-as-rail-meta" data-testid="assistant-rail-machine-meta">
          {meta.map((part, i) => (
            <div key={i}>{part}</div>
          ))}
        </div>
      )}
      <button
        type="button"
        className="odk-as-rail-suggest odk-as-rail-suggest--plain"
        data-testid="assistant-rail-terminal"
        onClick={() => onOpenTerminal(bot)}
      >
        查看终端
      </button>
    </Section>
  );
}
