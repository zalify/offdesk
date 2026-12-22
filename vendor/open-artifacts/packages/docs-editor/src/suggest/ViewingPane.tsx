/** Viewing: the open tab as its text stands, read-only, with no suggestion or comment over it; it follows new writes. */
import { committed, type DiskDoc, type DocState, docFromDisk } from '@openartifactsai/docs-core';
import { toast } from '@openartifactsai/ui';
import { type ReactNode, useEffect, useState } from 'react';
import { docClient } from '../app/doc-client.ts';
import { session } from '../app/session.ts';
import { VersionText } from '../history/VersionText.tsx';
import { MODE_WORDS, setViewing } from './mode.ts';

/** How long Viewing waits before reading the tab again after a failed read. */
const RETRY_MS = 600;
/** Reads in a row that may fail before Viewing gives up. */
const MISSES = 2;

/** The tab's text with every open suggestion left out (an insertion not made, a deletion not done). */
export async function readViewed(tab: string): Promise<DocState> {
  const read = await session().doc.read(tab);
  return committed(docFromDisk(read.doc as unknown as DiskDoc));
}

function giveUp(): void {
  setViewing(false);
  toast.add({ id: 'viewing', title: MODE_WORDS.viewingFailed, type: 'error' });
}

export function ViewingPane({ tab }: { tab: string }): ReactNode {
  const [doc, setDoc] = useState<DocState | null>(null);
  useEffect(() => {
    let live = true;
    let misses = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () =>
      readViewed(tab).then(
        next => {
          misses = 0;
          if (live) setDoc(next);
        },
        () => {
          misses += 1;
          if (!live) return;
          if (misses > MISSES) giveUp();
          else timer = setTimeout(read, RETRY_MS * misses);
        },
      );
    void read();
    const stop = docClient().onShadow((id, shadow) => {
      if (id !== tab || !live) return;
      clearTimeout(timer);
      setDoc(committed(shadow));
    });
    return () => {
      live = false;
      clearTimeout(timer);
      stop();
    };
  }, [tab]);
  return (
    <div role="region" aria-label={`${MODE_WORDS.viewing}, read-only`} data-testid="viewing-pane">
      {doc ? <VersionText doc={doc} /> : <div className="h-40" aria-busy="true" />}
    </div>
  );
}
