/**
 * A thread's face off the surface (on a timeline, in a margin): the pin {@link CommentPins} draws, without its number
 * badge, for a page to put in a button of its own. Styled inline: it is drawn outside the comments layer, whose
 * stylesheet does not reach it.
 */

import type { ReactNode } from 'react';
import type { CommentThread } from '@openartifactsai/runtime';
import { useAuthorColor } from './author-colors.tsx';
import { initials, RobotGlyph } from './cds/cds.tsx';
import { PIN_SIZE, pinColors, threadAuthor } from './pin-face.ts';

/** The agent avatar's colours, for a page without the comments' own variables. */
const AGENT_FILL = 'var(--cds-fill-brand, #6d5cf6)';
const AGENT_INK = 'var(--cds-on-brand, #ffffff)';
const PLAIN_FILL = '#8f8d88';

export function ThreadFace({ thread, size = PIN_SIZE }: { thread: CommentThread; size?: number }): ReactNode {
  const present = useAuthorColor();
  const author = threadAuthor(thread);
  const colors = author.agent ? { fill: AGENT_FILL, ink: AGENT_INK } : pinColors(thread, present);
  return (
    <span
      aria-hidden="true"
      style={{
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        border: '2px solid #ffffff',
        borderRadius: '9999px 9999px 9999px 0',
        background: colors?.fill ?? PLAIN_FILL,
        color: colors?.ink ?? '#ffffff',
        boxShadow: '0 0 0 0.5px rgb(0 0 0 / 0.14), 0 2px 6px -1px rgb(0 0 0 / 0.28)',
        fontSize: Math.round(size * 0.4),
        fontWeight: 500,
        lineHeight: 1,
      }}
    >
      {author.agent ? <RobotGlyph /> : initials(author.name, 1)}
    </span>
  );
}
