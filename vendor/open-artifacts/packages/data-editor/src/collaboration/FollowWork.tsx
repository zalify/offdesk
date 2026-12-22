import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { announce } from '@openartifactsai/editor-kit';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { contentHash } from '../drafts/draft-state.ts';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { usePageRuntime } from '../page/runtime.ts';
import { onViewInput } from '../page/tabs.ts';
import { useAgentActivity } from '../platform/agent-activity.ts';
import { useDatasets } from '../state/datasets.ts';
import { useDocument } from '../state/document.ts';
import { useShownContent } from '../state/shown.ts';
import { useRoom } from './room.ts';
import { trackEdits } from './changes.ts';

export function FollowWork() {
  const active = useAgentActivity(state => state.activity === 'working');
  const allowed = useDocument(state => state.canWrite && state.status !== 'connecting');
  const page = usePageRuntime(state => state.page);
  if (!active || !allowed || !page) return null;
  return <WorkButton root={page.root} />;
}

function WorkButton({ root }: { root: HTMLElement }) {
  const name = useAgentActivity(state => state.name);
  const [following, setFollowing] = useState(false);
  const shown = useShownContent();
  const settled = useDatasets(state => state.loading.length === 0);
  const scene = JSON.stringify([shown.draftId, shown.content.look]);
  const key = contentHash(shown.content);
  const last = useRef({ key, settled });
  const tracker = useRef<ReturnType<typeof trackEdits> | null>(null);
  useEffect(() => {
    if (last.current.key !== key || (settled && !last.current.settled)) tracker.current?.changed(settled);
    last.current = { key, settled };
  }, [key, settled]);

  useEffect(() => {
    if (!following) return;
    const controller = new AbortController();
    const watch = trackEdits(root, () => !!useAgentActivity.getState().place);
    tracker.current = watch;
    const onPlace = useAgentActivity.subscribe(({ place }, previous) => {
      if (place && place.n !== previous.place?.n) watch.dispose();
    });
    const off = useRoom.subscribe(({ tour }) => {
      if (tour.guide) setFollowing(false);
    });
    onViewInput(controller.signal, event => {
      if (event.target instanceof Element && event.target.closest('[data-follow-work]') &&
        (!(event instanceof KeyboardEvent) || event.key === 'Enter' || event.key === ' ')) return;
      watch.dispose();
      setFollowing(false);
    });
    return () => {
      off();
      onPlace();
      controller.abort();
      watch.dispose();
      tracker.current = null;
    };
  }, [following, root, scene]);

  const label = following ? uiText('Stop following. Moving the view yourself stops it too') : uiFormat`See what ${name} sees`;
  return (
    <span className="inline-flex" data-follow-work="">
      <ToolButton
        label={label} tip={label} size="lg" tipSide="bottom" pressed={following}
        icon={following ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        onClick={() => {
          if (!following) {
            useRoom.getState().follow(null);
            announce(uiFormat`Following ${name}`);
          }
          setFollowing(!following);
        }}
      />
    </span>
  );
}
