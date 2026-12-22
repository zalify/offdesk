import { uiText } from '../i18n/locale.ts';
import { useState, type FormEvent, type ReactElement } from 'react';
import { ArrowUp } from 'lucide-react';
import { tweakRequest } from '../lib/tweak-request.ts';
import { sendToAgent } from '../services/agent.ts';

const PLACEHOLDER = uiText('Describe a tweak for this artboard');

/** A line at the top of the Tweaks tab: the viewer says what they want to tweak, and the agent adds it. */
export function TweakAsk({ disabled }: { disabled: boolean }): ReactElement {
  const [words, setWords] = useState('');
  const send = (event: FormEvent): void => {
    event.preventDefault();
    if (!words.trim()) return;
    void sendToAgent(tweakRequest(words)).then((result) => result && setWords(''));
  };
  return (
    <form onSubmit={send} data-tweak-ask="" className="flex items-center gap-1.5 border-b border-chrome-line px-3 py-2.5">
      <input
        type="text"
        aria-label={PLACEHOLDER}
        placeholder={PLACEHOLDER}
        value={words}
        disabled={disabled}
        onChange={(event) => setWords(event.target.value)}
        className="h-7 min-w-0 flex-1 rounded-md border border-chrome-line bg-transparent px-2 text-[12px] text-chrome-fg outline-none placeholder:text-chrome-muted focus-visible:border-chrome-focus disabled:opacity-50"
      />
      <button type="submit" aria-label={uiText("Ask the agent")} disabled={disabled || !words.trim()} className="flex size-7 shrink-0 items-center justify-center rounded-md bg-chrome-fg text-chrome-bg disabled:opacity-40">
        <ArrowUp className="size-4" strokeWidth={2} />
      </button>
    </form>
  );
}
