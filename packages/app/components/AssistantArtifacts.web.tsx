// Work products in the 助理 page: the 64px card a thread shows for a draft, a table or a fetched file,
// and the preview it opens (the existing DraftArtifactPreview, table embed and file preview).

import { useEffect, useMemo, useState } from "react";
import { File as FileIcon, FileText, Table2, X } from "lucide-react";
import { extractDraftCandidates, resolveDraftCandidates } from "@/lib/assistantDrafts";
import { artifactSubline, mergeArtifactRefs, type ArtifactRef } from "@/lib/assistantModel";
import { getDraftDatabase, listDraftDatabases, listDrafts, listMachines, type DraftInfo } from "@/lib/api";
import { DatabaseEmbed } from "./draftdb/DatabaseEmbed.web";
import { DraftArtifactPreview } from "./DraftArtifactPreview.web";
import { FilePreview } from "./FilePreview.web";

export function ArtifactGlyph({ kind, size = 18 }: { kind: ArtifactRef["kind"]; size?: number }) {
  if (kind === "draft") return <FileText size={size} aria-hidden />;
  if (kind === "database") return <Table2 size={size} aria-hidden />;
  return <FileIcon size={size} aria-hidden />;
}

/** One reference as a card: a type icon, the title, and 「文档 / 表格 / 文件 · 2.1 MB」 under it. */
export function ArtifactCard({ artifact, onOpen }: { artifact: ArtifactRef; onOpen: (artifact: ArtifactRef) => void }) {
  return (
    <button
      type="button"
      className="odk-as-card"
      data-testid="assistant-artifact-card"
      data-kind={artifact.kind}
      onClick={() => onOpen(artifact)}
    >
      <span className="odk-as-card-icon">
        <ArtifactGlyph kind={artifact.kind} />
      </span>
      <span className="odk-as-card-text">
        <span className="odk-as-card-title">{artifact.title}</span>
        <span className="odk-as-card-sub">{artifactSubline(artifact)}</span>
      </span>
    </button>
  );
}

type Loaded<T> = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; value: T };

function useLoaded<T>(load: () => Promise<T>, key: string): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ status: "loading" });
  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    load().then(
      (value) => live && setState({ status: "ready", value }),
      (err) => live && setState({ status: "error", message: err instanceof Error ? err.message : "打不开" }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

/** A draft by id prefix or full id; the CLI prints 8 characters. */
async function findDraft(ref: string): Promise<DraftInfo> {
  const drafts = await listDrafts({ includeArchived: true, sort: "updated", limit: 500 });
  const found = drafts.find((d) => d.id === ref) ?? drafts.find((d) => d.id.startsWith(ref));
  if (!found) throw new Error("找不到这份文档，可能已经删除。");
  return found;
}

/** A table's full id from the CLI's 8-character prefix; a name or full id passes through. */
async function findDatabaseRef(ref: string): Promise<string> {
  if (!/^[0-9a-f]{8}$/i.test(ref)) return ref;
  const list = await listDraftDatabases();
  const found = list?.find((d) => d.id.toLowerCase().startsWith(ref.toLowerCase()));
  if (found) return found.id;
  // The list may leave the table out (another Space); the id itself may still be complete.
  return (await getDraftDatabase(ref)).id;
}

/** `file://<host>/…` names a machine by id or name; none (or no match) means the Bot's own machine. */
async function findMachineId(host: string | null | undefined, fallback: string): Promise<string> {
  if (!host) return fallback;
  const machines = await listMachines();
  const low = host.toLowerCase().replace(/\.local$/, "");
  const found = machines.find(
    (m) => m.id.toLowerCase() === low || m.id.toLowerCase().startsWith(low) || m.name.toLowerCase().replace(/\.local$/, "") === low,
  );
  return found?.id ?? fallback;
}

export function ArtifactPreviewModal({
  artifact,
  machineId,
  onClose,
}: {
  artifact: ArtifactRef;
  /** The machine of the Bot whose thread this is: where a hostless file lives. */
  machineId: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const isFile = artifact.kind === "file";
  return (
    <div className="odk-as-modal" data-testid="assistant-artifact-modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`odk-as-modal-card${isFile ? " odk-as-modal-card--file" : ""}`} role="dialog" aria-label={artifact.title}>
        {!isFile && (
          <header className="odk-as-modal-head">
            <span className="odk-as-card-icon odk-as-card-icon--sm">
              <ArtifactGlyph kind={artifact.kind} size={15} />
            </span>
            <span className="odk-as-modal-title">{artifact.title}</span>
            <button type="button" className="odk-as-icon" aria-label="关闭" data-testid="assistant-artifact-close" onClick={onClose}>
              <X size={18} aria-hidden />
            </button>
          </header>
        )}
        <div className="odk-as-modal-body">
          {artifact.kind === "draft" && <DraftBody reference={artifact.ref} />}
          {artifact.kind === "database" && <DatabaseBody reference={artifact.ref} />}
          {isFile && <FileBody artifact={artifact} fallbackMachineId={machineId} onClose={onClose} />}
        </div>
      </div>
    </div>
  );
}

function Status({ children }: { children: React.ReactNode }) {
  return <div className="odk-as-modal-status">{children}</div>;
}

function DraftBody({ reference }: { reference: string }) {
  const state = useLoaded(() => findDraft(reference), reference);
  if (state.status === "loading") return <Status>正在打开…</Status>;
  if (state.status === "error") return <Status>{state.message}</Status>;
  const draft = state.value;
  return (
    <div className="odk-as-modal-doc" data-testid="assistant-artifact-draft">
      <DraftArtifactPreview content={draft.content} projectGroup={draft.project_group} sourceMachineId={draft.source_machine_id} />
    </div>
  );
}

function DatabaseBody({ reference }: { reference: string }) {
  const state = useLoaded(() => findDatabaseRef(reference), reference);
  if (state.status === "loading") return <Status>正在打开…</Status>;
  if (state.status === "error") return <Status>找不到这张表，可能已经删除。</Status>;
  return (
    <div className="odk-as-modal-doc" data-testid="assistant-artifact-database">
      <DatabaseEmbed database={state.value} />
    </div>
  );
}

function FileBody({
  artifact,
  fallbackMachineId,
  onClose,
}: {
  artifact: ArtifactRef;
  fallbackMachineId: string;
  onClose: () => void;
}) {
  const state = useLoaded(() => findMachineId(artifact.host, fallbackMachineId), `${artifact.host ?? ""}|${fallbackMachineId}`);
  if (state.status === "loading") return <Status>正在打开…</Status>;
  const machineId = state.status === "ready" ? state.value : fallbackMachineId;
  return (
    <div className="odk-as-modal-file" data-testid="assistant-artifact-file">
      <FilePreview machineId={machineId} path={artifact.ref} name={artifact.title} touch={false} onBack={onClose} />
    </div>
  );
}

/** Drafts named by id in `texts`, once the drafts API confirms them (a stray hex string gives nothing). */
export function useMentionedDrafts(texts: string[]): ArtifactRef[] {
  const ids = useMemo(() => {
    const all: string[] = [];
    for (const text of texts) for (const id of extractDraftCandidates(text)) if (!all.includes(id)) all.push(id);
    return all;
  }, [texts]);
  const key = ids.join(",");
  const [found, setFound] = useState<ArtifactRef[]>([]);
  useEffect(() => {
    if (ids.length === 0) {
      setFound((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    let live = true;
    resolveDraftCandidates(ids).then(
      (refs) => live && setFound(refs),
      () => live && setFound([]),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return found;
}

/** Cards for the drafts a message names by id, except those it already shows. */
export function DraftMentionCards({
  text,
  shown,
  onOpen,
}: {
  text: string;
  shown: ArtifactRef[];
  onOpen: (artifact: ArtifactRef) => void;
}) {
  const texts = useMemo(() => [text], [text]);
  const mentioned = useMentionedDrafts(texts);
  const fresh = mergeArtifactRefs(shown, mentioned).slice(shown.length);
  if (fresh.length === 0) return null;
  return (
    <div className="odk-as-cards" data-testid="assistant-artifact-cards">
      {fresh.map((artifact) => (
        <ArtifactCard key={artifact.key} artifact={artifact} onOpen={onOpen} />
      ))}
    </div>
  );
}
