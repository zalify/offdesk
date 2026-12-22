/**
 * Draws element text: the limited Markdown of the board (bold, italic,
 * struck and underlined words, code, `http(s)` links, bullet and numbered
 * lists, typed arrows) parsed by
 * core's `parseRichText` into React elements.
 *
 * Lists hang by the widest top-level marker (`--wb-hang`, in `ch` of the
 * text's own font) so wrapped lines align under the text, not the marker.
 * Links open in a new tab when a click on them is meant to open them (see
 * `PassiveLink`). List items take their direction from their own
 * text (`dir="auto"`), so right-to-left items read and hang correctly.
 */

import { memo, type ReactNode } from 'react';
import { AtSign } from 'lucide-react';
import {
  DEFAULT_TEXT_PROFILE,
  boardPages,
  textWidthInZeroChars,
  parseRichText,
  type InlineToken,
  type NestedTextBlock,
  type NestedTextList,
  type PageId,
  type TextProfile,
} from '@openartifactsai/whiteboard-core';
import { PAGE_LINK_GONE_MESSAGE } from '../services/link-card.ts';
import { PAGE_MESSAGES } from '../services/pages.ts';
import { useBoard } from '../state/board.ts';
import { boardLinkPage, boardLinkTarget } from './links.ts';
import { PassiveLink } from './PassiveLink.tsx';
import { hangStyle, type PaperFont } from './style.ts';

/** Words with the lines a token draws along them: a strike around an underline. */
function lined(token: InlineToken, words: ReactNode): ReactNode {
  const underlined = token.under === true ? <u>{words}</u> : words;
  return token.struck === true ? <s>{underlined}</s> : underlined;
}

/** One inline token (a link draws its lines inside itself, everything else around). */
function Token({ token }: { token: InlineToken }): ReactNode {
  switch (token.kind) {
    case 'text':
      return lined(token, token.text);
    case 'bold':
      return lined(token, <strong>{token.text}</strong>);
    case 'italic':
      return lined(token, <em>{token.text}</em>);
    case 'bolditalic':
      return lined(
        token,
        <strong>
          <em>{token.text}</em>
        </strong>,
      );
    case 'code':
      return lined(token, <code>{token.text}</code>);
    case 'link': {
      const page = boardLinkPage(token.href);
      if (page !== undefined) return <PageWordLink token={token} page={page} />;
      return (
        <PassiveLink href={boardLinkTarget(token.href) ?? token.href} link={token.href} className="wb-text-link">
          {lined(token, token.text)}
        </PassiveLink>
      );
    }
  }
}

/**
 * A link in text to one of the board's pages. Words that start with "@"
 * make it a mention, which shows the page's name as it is now; a link to a
 * page that was deleted is struck through.
 */
function PageWordLink({ token, page }: { token: InlineToken & { kind: 'link' }; page: PageId }): ReactNode {
  const { href, text } = token;
  const name = useBoard((state) => boardPages(state.whole.content).find((each) => each.id === page)?.name);
  const mention = text.startsWith('@');
  return (
    <PassiveLink
      href={boardLinkTarget(href) ?? href}
      link={href}
      className="wb-text-link"
      aria-description={name === undefined ? PAGE_LINK_GONE_MESSAGE : PAGE_MESSAGES.shown(name)}
      data-wb-opens=""
      data-wb-page={page}
      {...(name === undefined ? { 'data-wb-gone': '' } : {})}
      {...(mention ? { 'data-wb-mention': '' } : {})}
    >
      {mention ? (
        <>
          <AtSign className="wb-at" aria-hidden="true" />
          {lined(token, name ?? text.slice(1))}
        </>
      ) : (
        lined(token, text)
      )}
    </PassiveLink>
  );
}

/** A line of inline tokens (`<br>` keeps an empty line's height). */
function Spans({ spans }: { spans: readonly InlineToken[] }): ReactNode {
  if (spans.length === 0) return <br />;
  return spans.map((token, index) => <Token key={index} token={token} />);
}

/** A nested list. */
function List({ list }: { list: NestedTextList<InlineToken[]> }): ReactNode {
  const items = list.items.map((item) => (
    <li key={item.row} dir="auto">
      <Spans spans={item.text} />
      {item.lists.map((nested, index) => (
        <List key={index} list={nested} />
      ))}
    </li>
  ));
  return list.kind === 'ol' ? <ol start={list.start}>{items}</ol> : <ul>{items}</ul>;
}

/** A top-level block: a paragraph line or a list. */
function Block({ block }: { block: NestedTextBlock<InlineToken[]> }): ReactNode {
  if (block.kind === 'p')
    return (
      <div>
        <Spans spans={block.text} />
      </div>
    );
  return <List list={block} />;
}

/** Props of {@link RichText}. */
export interface RichTextProps {
  /** The stored text (limited Markdown). */
  text: string;
  /** How the field treats its text (lists, marks); the block profile by default. */
  profile?: TextProfile | undefined;
  /** The font the text is set in, for the hanging indent of lists. */
  font?: PaperFont | undefined;
}

/** Element text drawn as rich text. */
export const RichText = memo(function RichText({ text, profile = DEFAULT_TEXT_PROFILE, font }: RichTextProps) {
  const measureMark = font ? (sample: string) => textWidthInZeroChars(sample, font.px, font.weight) : undefined;
  const tree = parseRichText(text, profile, measureMark);
  if (tree.kind === 'inline') return <Spans spans={tree.spans} />;
  if (tree.kind === 'lines')
    return (
      <>
        {tree.lines.map((spans, index) => (
          <div key={index}>
            <Spans spans={spans} />
          </div>
        ))}
        {tree.trailingNewline && (
          <div>
            <br />
          </div>
        )}
      </>
    );
  return (
    <div className="wb-lines" style={hangStyle(tree.hang)}>
      {tree.blocks.map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </div>
  );
});
