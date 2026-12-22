import { Button, Dialog } from '@openartifactsai/ui';
import { type ReactNode } from 'react';
import { type Publication, visibleSource } from './model.ts';
import { checkReview, useReview } from './review.ts';

const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

export function Source({ item }: { item: Publication }): ReactNode {
  const code = item.code ?? '';
  const shown = visibleSource(code);
  return (
    <section className="flex min-w-0 flex-col gap-2 text-sm">
      <p>Its code · {count(code.split('\n').length, 'line')} · {count([...code].length, 'character')}</p>
      {shown !== code && <p>Its code contains characters that can’t be seen, or that change how it reads. Each is shown as a mark like ⟦U+202E⟧.</p>}
      {/[\u0590-\u08ff]/u.test(code) && <p>Right-to-left letters are shown in source order.</p>}
      <p>This code can’t be selected or copied here.</p>
      <pre className="max-h-[36vh] select-none overflow-auto whitespace-pre-wrap break-all rounded-control bg-surface-2 p-3 text-xs" dir="ltr" style={{ unicodeBidi: 'bidi-override' }} tabIndex={0} onCopy={event => event.preventDefault()}>
        {shown}
      </pre>
      {item.description && <>
        <p>Its description · {count([...item.description].length, 'character')}</p>
        {item.pending && <p>Accepting saves this description. It isn’t shown in the Doc, but screen readers, exports, and Agent can read it.</p>}
        <p className="break-words">{visibleSource(item.description)}</p>
      </>}
    </section>
  );
}

export function ReviewDialog(): ReactNode {
  const review = useReview(state => state.current);
  if (!review) return null;
  const cancel = () => review.finish(false);
  return (
    <Dialog open title="Review suggestion" onOpenChange={open => { if (!open) cancel(); }}
      description={review.ids.length === 1 ? 'This adds a widget. Check its code before accepting.' : `This adds ${review.ids.length} widgets. Check their code before accepting.`}
      footer={<>
        <Button onClick={cancel}>Cancel</Button>
        <Button variant="primary" disabled={review.checking} onClick={() => void checkReview(review)}>Accept</Button>
      </>}>
      <div className="flex flex-col gap-4" data-visual-review="">
        {review.checking && <p role="status">Reading its code…</p>}
        {review.error && <p role="alert">{review.error}</p>}
        {review.items.map((item, index) => <div key={item.id}>
          {review.items.length > 1 && <h3>New widget {index + 1} of {review.items.length}</h3>}
          <Source item={item} />
        </div>)}
      </div>
    </Dialog>
  );
}
