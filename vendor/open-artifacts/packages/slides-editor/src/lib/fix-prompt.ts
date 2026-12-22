/**
 * The request that asks the agent to fix slides held read-only by errors in
 * their files. When it cannot be sent, the same text is shown for the person
 * to copy into the conversation.
 */

import { buildFixRequest, type Diagnostic } from '@openartifactsai/slides-core';
import { fenceUntrusted } from '@openartifactsai/runtime';

/** What the request needs of a slide. */
export interface FixableSlide {
  /** Why the slide is held read-only (absent: it is not). */
  held?: string;
  diagnostics: readonly Pick<Diagnostic, 'level' | 'line' | 'message'>[];
}

/** Each held slide's errors: its error findings, or else the reason it is held. */
export function slideErrors(slides: Readonly<Record<string, FixableSlide | undefined>>, ids: readonly string[]): { slide: string; messages: string[] }[] {
  return ids
    .map((slide) => {
      const entry = slides[slide];
      const messages = (entry?.diagnostics ?? []).filter((d) => d.level === 'error').map((d) => (d.line ? `line ${d.line}: ${d.message}` : d.message));
      return { slide, messages: messages.length || !entry?.held ? messages : [entry.held] };
    })
    .filter((entry) => entry.messages.length > 0);
}

/** The request's text; the errors come from the files, so they are fenced as untrusted. */
export function fixPrompt(errors: readonly { slide: string; messages: string[] }[]): string {
  const files = errors.map((e) => `project/slides/${e.slide}.html`).join(', ');
  return [`Fix the errors that hold ${files} read-only.`, fenceUntrusted(buildFixRequest(errors), { label: 'slide errors' })].join('\n\n');
}

/** What a shown copy of the request belongs to: once the slide or its errors change, it no longer applies. */
export function fixPromptOwner(slideId: string, slide: FixableSlide | undefined): string {
  return JSON.stringify([slideId, slide?.held ?? null, slideErrors({ [slideId]: slide }, [slideId])[0]?.messages ?? []]);
}
