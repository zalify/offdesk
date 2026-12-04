// Needs-you state shared by the desktop popover and the phone panel: the list for the
// current Space (or all Spaces), 5 s polling, per-item reply drafts, and the reply call.

import { useCallback, useEffect, useState } from "react";
import type { TerminalInfo } from "@offdesk/shared";

import { ApiError } from "./api";
import { describeBotError } from "./botErrors";
import { needsYouSpaceArg, scopeFor } from "./botsModel";
import {
  buildReplyPayload,
  fetchNeedsYou,
  replyNeedsYou,
  type NeedsYouItem,
} from "./orchestrationApi";

export interface NeedsYouReplyOpts {
  text?: string;
  optionId?: string;
  approve?: boolean;
  skip?: boolean;
}

export function useNeedsYou({
  terminals,
  deviceId,
  activeSpaceId,
  allSpacesInitial = false,
}: {
  terminals: TerminalInfo[];
  deviceId: string | null;
  /** The current Space (null = Default). */
  activeSpaceId: string | null;
  allSpacesInitial?: boolean;
}) {
  const [allSpaces, setAllSpaces] = useState(allSpacesInitial);
  const spaceArg = needsYouSpaceArg(scopeFor(activeSpaceId, allSpaces));
  const [items, setItems] = useState<NeedsYouItem[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setItems(await fetchNeedsYou(signal, spaceArg));
      } catch {
        // Silently ignore transient polling errors or older hubs without /api/needs-you
      }
    },
    [spaceArg],
  );

  // Poll every 5s and refresh whenever terminal attention changes.
  const attentionSig = terminals
    .filter((t) => t.attention)
    .map((t) => `${t.id}:${t.attention}`)
    .join(",");

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    const id = setInterval(() => {
      void refresh(controller.signal);
    }, 5_000);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [refresh, attentionSig]);

  const setDraft = useCallback((itemId: string, text: string) => {
    setDrafts((prev) => ({ ...prev, [itemId]: text }));
  }, []);

  const sendReply = useCallback(
    async (item: NeedsYouItem, opts: NeedsYouReplyOpts) => {
      setBusyId(item.id);
      setError(null);
      const isAsk = item.kind === "bot_ask" || item.kind === "bot_rule" || item.kind === "bot_soul";
      // A Bot's question leaves the list the moment it is answered; the refresh below puts
      // it back (with a delivery status) only if the answer has not reached the terminal.
      if (isAsk) setItems((prev) => prev.filter((i) => i.id !== item.id));
      try {
        await replyNeedsYou(buildReplyPayload(item, { ...opts, deviceId }));
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        await refresh();
      } catch (err) {
        if (isAsk) {
          setError(
            err instanceof ApiError && err.status === 409
              ? "已经回答过了"
              : describeBotError(err, "回答失败").message,
          );
          await refresh();
        } else {
          setError(err instanceof Error ? err.message : "Failed to send reply");
        }
      } finally {
        setBusyId(null);
      }
    },
    [deviceId, refresh],
  );

  return { items, allSpaces, setAllSpaces, drafts, setDraft, busyId, error, refresh, sendReply };
}
