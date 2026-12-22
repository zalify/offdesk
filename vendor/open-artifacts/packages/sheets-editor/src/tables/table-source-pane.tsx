import * as React from 'react';
import { Button } from '../kit/button.tsx';
import { useLayerFocusContext } from '../ui/repeated-key-guards.tsx';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { PANE_GUTTER_CLASSES, PaneSection, SidePane, focusPaneStart, useSidePaneCaret, NOT_START_OF_PANE_ATTRIBUTE } from '../ui/side-pane/side-pane.tsx';
import type { StyleWithVariables } from '../grid/cell-drawing.tsx';
import { connectedTableMessages } from './connected-table-messages.ts';
import { WrittenCode } from './connected-table-call.tsx';
import type { CallShown, CodeShown } from './connected-table-view.ts';
import type { PieceOfPastedText } from '../clipboard/paste-that-waits.ts';

/** What the code parts are made with, so another page can make them with its own React and button. */
export interface MakingOfCodeParts {
  createElement: typeof React.createElement;
  useEffect: typeof React.useEffect;
  useId: typeof React.useId;
  useLayoutEffect: typeof React.useLayoutEffect;
  useRef: typeof React.useRef;
  useState: typeof React.useState;
  Button: typeof Button;
}
export interface CodeFrameProps {
  className: string;
  invalid?: boolean;
  children?: React.ReactNode;
}
export interface CodeBoxProps {
  label: string;
  code: string;
  children?: React.ReactNode;
  corner?: React.ReactNode;
  unwrapped?: boolean;
  words: { showMore: string; showLess: string };
}
export interface CodeFieldProps {
  label: React.ReactNode;
  htmlFor?: string;
  end?: React.ReactNode;
  note?: React.ReactNode;
  children?: React.ReactNode;
}
export interface CopyMarkProps {
  label: string;
  copiedWords: string;
  /** Copies; resolves to whether it did. */
  copy: () => Promise<boolean>;
}
/** Copies a code of the call; `name` says what it is. */
export type CopyCodeOfCall = (text: string, name: string) => boolean | Promise<boolean>;
export interface SourceOfTablePaneProps {
  call: CallShown | null;
  timesAsked: number;
  paneRef: React.RefObject<HTMLElement | null>;
  paneWidth: number;
  onPaneWidthChange: (width: number) => void;
  onKeyDownInPane: (event: React.KeyboardEvent) => void;
  onPressed?: () => void;
  wasPointerPressedLast: () => boolean;
  copy: CopyCodeOfCall;
  onShut: () => void;
}
export interface TableSourcePaneProps {
  call: CallShown | null;
  /** The pane opened without being asked for, so the caret stays where it was. */
  isUnasked: boolean;
  timesAsked: number;
  paneRef: React.RefObject<HTMLElement | null>;
  /** Asks the agent to change the table's source; `null` when it cannot be asked. */
  onEditAsked: (() => void) | null;
  paneWidth: number;
  onPaneWidthChange: (width: number) => void;
  onKeyDownInPane: (event: React.KeyboardEvent<HTMLElement>) => void;
  onPressed?: () => void;
  copy: CopyCodeOfCall;
  onShut: () => void;
}
export interface TableSourceNoteProps {
  label: string;
  /** The connector the tool is of; only the first tool says it. */
  connector?: PieceOfPastedText[];
  tool: PieceOfPastedText[];
}
/** The parts code is shown with. */
export interface CodeParts {
  CodeFrame: (props: CodeFrameProps) => React.ReactElement;
  CodeBox: (props: CodeBoxProps) => React.ReactElement;
  Field: (props: CodeFieldProps) => React.ReactElement;
  CopyMark: (props: CopyMarkProps) => React.ReactElement;
}

export function createCodeParts(parts: MakingOfCodeParts): CodeParts {
  let { useEffect, useId, useLayoutEffect, useRef, useState, Button } = parts;
  function CodeFrame({ className, invalid = !1, children }: CodeFrameProps) {
    return parts.createElement(
      'div',
      {
        className: 'dash-code-frame relative flex min-w-0 flex-col ' + className,
        'data-invalid': invalid ? '' : void 0,
      },
      children,
    );
  }
  function CodeBox({ label, code, children, corner, unwrapped = !1, words }: CodeBoxProps) {
    let readRef = useRef<HTMLDivElement>(null),
      readId = useId(),
      [isShownWhole, setIsShownWhole] = useState(!1),
      [isTall, setIsTall] = useState(!1),
      [isWide, setIsWide] = useState(!1);
    useLayoutEffect(() => {
      let read = readRef.current;
      if (read === null) return;
      let measure = () => {
        if (!isShownWhole) setIsTall(read.scrollHeight > 8 * Number.parseFloat(getComputedStyle(read).lineHeight) + 1);
        setIsWide(read.scrollWidth > read.clientWidth + 1);
      };
      measure();
      let observer = new ResizeObserver(measure);
      return (observer.observe(read), () => observer.disconnect());
    }, [isShownWhole, code]);
    let isCut = isTall && !isShownWhole;
    return (
      useLayoutEffect(() => {
        if (isCut) readRef.current?.scrollTo(0, 0);
      }, [isCut]),
      parts.createElement(
        CodeFrame,
        { className:
            'rounded bg-neutral px-md shadow-field-ring forced-colors:not-focus-visible:[outline:1px_solid_CanvasText] forced-colors:not-focus-visible:[outline-offset:-1px] py-sm', },
        parts.createElement(
          'div',
          {
            ref: readRef,
            id: readId,
            className: 'dash-code-read kit-scrollbar',
            style: CODE_LINES_STYLE,
            'data-short': isShownWhole ? void 0 : '',
            'data-cut': isCut ? '' : void 0,
            tabIndex: isWide ? (isCut ? -1 : 0) : void 0,
            role: 'region',
            'aria-label': label,
          },
          parts.createElement(
            'pre',
            {
              className: 'dash-code-text',
              'data-unwrapped': unwrapped ? '' : void 0,
            },
            children ?? code,
          ),
        ),
        corner !== void 0 && parts.createElement('span', { className: 'dash-code-corner', }, corner,),
        (isTall || isShownWhole) &&
          parts.createElement(
            Button,
            {
              className: 'self-start',
              flush: !0,
              size: 'xs',
              variant: 'ghost',
              'aria-expanded': isShownWhole,
              'aria-controls': readId,
              onClick: () => setIsShownWhole(!isShownWhole),
            },
            isShownWhole ? words.showLess : words.showMore,
          ),
      )
    );
  }
  function Field({ label, htmlFor, end, note, children }: CodeFieldProps) {
    return parts.createElement(
      'div',
      { className: 'flex min-w-0 flex-col gap-sm', },
      parts.createElement(
        'div',
        {
          className: 'dash-field-head flex items-start justify-between gap-lg',
        },
        parts.createElement(
          'div',
          { className: 'flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere', },
          htmlFor === void 0
            ? parts.createElement('span', { className: 'dash-field-label text-body text-primary', }, label,)
            : parts.createElement(
                'label',
                {
                  id: labelIdOf(htmlFor),
                  htmlFor,
                  className: 'dash-field-label text-body text-primary',
                },
                label,
              ),
          note !== void 0 && note !== '' && parts.createElement('p', { className: 'dash-field-note text-body text-secondary', }, note,),
        ),
        end !== void 0 && parts.createElement('span', { className: 'flex h-[1lh] flex-none items-center text-body', }, end,),
      ),
      children,
    );
  }
  function CopyMark({ label, copiedWords, copy }: CopyMarkProps) {
    let [isCopied, setIsCopied] = useState(!1);
    return (
      useEffect(() => {
        if (!isCopied) return;
        let timer = setTimeout(() => setIsCopied(!1), 1600);
        return () => clearTimeout(timer);
      }, [isCopied]),
      parts.createElement(Button, {
        iconOnly: !0,
        size: 'sm',
        variant: 'ghost',
        icon: isCopied ? 'Check' : 'Copy',
        'aria-label': label,
        tooltip: isCopied ? copiedWords : label,
        onClick: () => void copy().then(setIsCopied),
      })
    );
  }
  return {
    CodeFrame,
    CodeBox,
    Field,
    CopyMark,
  };
}
export function CodeOfCallField({
  label,
  name,
  code,
  copy,
}: {
  /** What the code is called over it; `null` puts the copy button in the code's corner instead. */
  label: React.ReactNode | null;
  name: string;
  code: CodeShown;
  copy: CopyCodeOfCall;
}) {
  let copyMark = <CopyMark label={connectedTableMessages.copyCode(name)} copiedWords={connectedTableMessages.copied()} copy={() => Promise.resolve(copy(code.toCopy, name))} />;
  let codeBox = <CodeBox key={code.toCopy} label={name} code={code.toCopy} words={{
        showMore: connectedTableMessages.showMore(),
        showLess: connectedTableMessages.showLess(),
      }} {...(label === null && {
        corner: copyMark,
      })}><span dir="ltr" className="block"><WrittenCode written={code.written} /></span></CodeBox>;
  return label === null
    ? codeBox
    : <CodeField label={label} end={<span className="-me-1 flex">{copyMark}</span>}>{codeBox}</CodeField>;
}
export function CallCodes({ call, copy }: { call: CallShown; copy: CopyCodeOfCall }) {
  return <>{call.requests.map(({ tool, argumentsOfTool }, index) => {
      let toolLabel = index === 0 ? connectedTableMessages.tool() : connectedTableMessages.toolThatFollowsUp();
      return (<React.Fragment key={toolLabel}>{index > 0 &&
              <TableSourceNote label={toolLabel} tool={tool} />}{argumentsOfTool.map(({ name, value }, argumentIndex) =>
              (<CodeOfCallField key={argumentIndex} label={name === null
                      ? null
                      : <bdi className="font-mono text-footnote text-secondary"><WrittenCode written={name.written} /></bdi>} name={name?.said ?? toolLabel} code={value} copy={copy} />),
            )}{index === 0 &&
              <TableSourceNote label={toolLabel} connector={call.connector} tool={tool} />}</React.Fragment>);
    })}</>;
}

export function TableSourceNote({ label, connector, tool }: TableSourceNoteProps) {
  let isOfFollowUp = connector === void 0;
  return <p className={`text-footnote wrap-anywhere text-secondary ${isOfFollowUp ? 'border-t border-alpha-2 pt-md' : ''}`}><bdi>{isOfFollowUp
          ? label
          : <WrittenCode written={connector!} />}</bdi><span aria-hidden={!0} className="mx-1 before:content-['·']" />{!isOfFollowUp &&
        <span className="sr-only">{label}</span>}<bdi className="font-mono"><WrittenCode written={tool} /></bdi></p>;
}

export function TableSourceCall({ call, copy }: { call: CallShown; copy: CopyCodeOfCall }) {
  let [sectionOpen, setSectionOpen] = React.useState<'query' | 'transform' | null>('query');
  return <><PaneSection className={SOURCE_PANE_SECTION_CLASS} title={connectedTableMessages.query()} fold={{
          isOpen: sectionOpen === 'query',
          onOpenChange: (isOpen: boolean) => setSectionOpen(isOpen ? 'query' : null),
        }}><div className={`dash-code-wraps flex flex-col gap-md pb-sm ${PANE_GUTTER_CLASSES}`}><CallCodes call={call} copy={copy} /></div></PaneSection><PaneSection className={SOURCE_PANE_SECTION_CLASS} title={connectedTableMessages.transform()} fold={{
          isOpen: sectionOpen === 'transform',
          onOpenChange: (isOpen: boolean) => setSectionOpen(isOpen ? 'transform' : null),
        }}><div className={`dash-code-wraps pb-sm ${PANE_GUTTER_CLASSES}`}><CodeOfCallField label={null} name={connectedTableMessages.transform()} code={call.transform} copy={copy} /></div></PaneSection></>;
}
export const CODE_LINES_STYLE: StyleWithVariables = { '--dash-code-lines': 8 };
export const labelIdOf = (id: string): string => id + '-label';
export let CodeBox: CodeParts['CodeBox'], CopyMark: CodeParts['CopyMark'], CodeField: CodeParts['Field'];
({
  CodeBox,
  CopyMark,
  Field: CodeField,
} = createCodeParts({
  createElement: React.createElement,
  useEffect: React.useEffect,
  useId: React.useId,
  useLayoutEffect: React.useLayoutEffect,
  useRef: React.useRef,
  useState: React.useState,
  Button,
}));
export const SourceOfTablePane = React.memo(function (props: SourceOfTablePaneProps) {
  let { call, paneRef, wasPointerPressedLast } = props;
  if (
    (useSidePaneCaret({
      isOpen: call !== null,
      timesAsked: props.timesAsked,
      paneRef,
      putCaretWhereToStart: () =>
        void focusPaneStart(paneRef.current, 'start', {
          isByPointer: wasPointerPressedLast(),
        }),
    }),
    call === null)
  )
    return null;
  return (
    <SidePane
      ref={paneRef}
      title={connectedTableMessages.source()}
      width={props.paneWidth}
      onWidthChange={props.onPaneWidthChange}
      onClose={props.onShut}
      onKeyDown={props.onKeyDownInPane}
      onPressed={props.onPressed}
    >
      <PaneSection title={<WrittenCode written={call.title} />}>
        <div className={`pb-md ${PANE_GUTTER_CLASSES}`}>
          <CallCodes call={call} copy={props.copy} />
        </div>
      </PaneSection>
    </SidePane>
  );
});

export let SOURCE_PANE_SECTION_CLASS = '[--cmp-property-pad-end:0.5rem]!';

export let TableSourcePane = React.memo(function (props: TableSourcePaneProps) {
  let { call, paneRef } = props,
    { wasPointerPressedLast } = useLayerFocusContext();
  if (
    (useSidePaneCaret({
      isOpen: call !== null,
      isUnasked: props.isUnasked,
      timesAsked: props.timesAsked,
      paneRef,
      putCaretWhereToStart: () =>
        void focusPaneStart(paneRef.current, 'start', {
          isByPointer: wasPointerPressedLast(),
        }),
    }),
    call === null)
  )
    return null;
  return <SidePane ref={paneRef} title={connectedTableMessages.source()} actions={props.onEditAsked !== null &&
      (<Button variant="ghost" iconOnly={!0} icon="Chats" className="text-secondary" aria-label={sheetMessages.askAgentAboutCells()} tooltip={!0} {...{
          [NOT_START_OF_PANE_ATTRIBUTE]: !0,
        }} onClick={props.onEditAsked} />)} width={props.paneWidth} onWidthChange={props.onPaneWidthChange} onClose={props.onShut} onKeyDown={props.onKeyDownInPane} onPressed={props.onPressed}><h3 dir="auto" className={`shrink-0 py-2.5 text-body-semibold wrap-anywhere text-primary ${PANE_GUTTER_CLASSES}`}><WrittenCode written={call.title} /></h3><TableSourceCall call={call} copy={props.copy} /></SidePane>;
});
