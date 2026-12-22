import { uiText } from '../i18n/labels.ts';
import { useEffect, type ReactElement } from 'react';
import { create } from 'zustand';
import { Captions, CaptionsOff } from 'lucide-react';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { Button } from '@openartifactsai/ui';
import { filmEngine } from '../engine/engine-context.ts';
import { useFilm } from '../stores/film.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { usePopupSide } from '../transport/placement.ts';
import { useLaidRecord, changeLaid } from '../laid/state.ts';

const preview = create<{ show: boolean | null }>(() => ({ show: null }));
export function previewCaptions(show: boolean | null): void {
  preview.setState({ show });
  filmEngine()?.stage.send({ type: 'captions', show });
}

/** A viewer can override the author's caption preference without editing the film. */
export function CaptionSwitch(): ReactElement | null {
  const meta = useFilm((s) => s.meta);
  const show = preview((s) => s.show);
  const tipSide = usePopupSide();
  useEffect(() => {
    if (meta?.captionCues?.length && show !== null) filmEngine()?.stage.send({ type: 'captions', show });
  }, [meta, show]);
  if (!meta?.captionCues?.length) return null;
  const visible = show ?? !meta.captionsOff;
  return (
    <ToolButton
      size="lg"
      tipSide={tipSide}
      label={visible ? uiText('Hide captions in player') : uiText('Show captions in player')}
      icon={visible ? <Captions /> : <CaptionsOff />}
      pressed={visible}
      onClick={() => previewCaptions(!visible)}
    />
  );
}

/** The film's own default, with undo. Hiding keeps all text and timing intact. */
export function CaptionPreference({ after }: { after?: () => void }): ReactElement | null {
  const record = useLaidRecord();
  const exists = useFilm((s) => Boolean(s.meta?.captionCues?.length));
  const canEdit = useWorking((s) => editingShown(s));
  const working = useWorking((s) => s.activity === 'working');
  if (!canEdit || !exists) return null;
  const hidden = Boolean(record.captions?.off);
  const label = hidden ? uiText('Show captions') : uiText('Hide captions');
  const change = (): void => {
    const saved = changeLaid(
      label,
      ({ captions: _, ...rest }) => (hidden ? rest : { ...rest, captions: { off: true } }),
      hidden ? uiText('Captions shown') : uiText('Captions hidden'),
    );
    if (saved) {
      previewCaptions(null);
      after?.();
    }
  };
  return (
    <Button data-film-captions="" size="sm" disabled={working} onClick={change}>
      {label}
    </Button>
  );
}
