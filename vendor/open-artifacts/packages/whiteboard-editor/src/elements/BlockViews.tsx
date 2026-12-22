/**
 * Views of the elements that hold text in a box: sticky notes, shapes,
 * free text and sections (containers with a title above them).
 *
 * Each view renders its stored Markdown as rich text, and swaps in the
 * in-place {@link TextEditor} while its text is being edited. Sizes that
 * depend on the text (a note's height, a text's box, a section title's
 * width) are measured and reported to the measures store.
 */

import { uiText } from '../i18n/locale.ts';
import { ShapeFace } from '../elements/ShapeFace.tsx';
import { memo, useEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { Lock } from 'lucide-react';
import {
  MAX_ELEMENT_SIZE,
  NOTE_SHADOWS,
  TEXT_PROFILES,
  noteFillColor,
  boardPages,
  boxShadowCss,
  chipColorOn,
  containerTitleScale,
  containerTitleScaleForZoom,
  containerTitleScaledGap,
  CONTAINER_TITLE_GAP_SCALED,
  namedTextSize,
  noteAuthorBottomPadding,
  overflowFitSize,
  sectionFillColor,
  sectionInkColor,
  sectionLineColor,
  shapeFillPaint,
  shapePathData,
  shapeTextInsetStyle,
  showsTextPlaceholder,
  textProfileForElement,
  type ContainerElement,
  type ElementId,
  type NoteElement,
  type ShapeElement,
  type TextElement,
} from '@openartifactsai/whiteboard-core';
import { paperTextColor, textAlignOf, textInkColor } from '../export/look.ts';
import { maybeSession } from '../services/session.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures, useMeasures } from '../state/measures.ts';
import { useColorScheme } from '../state/theme.ts';
import { useSectionHover } from '../tools/hover.ts';
import { boardLinkPage } from './links.ts';
import { answerHintId, describeAnswer, describeLineMarks, editTextActionLabel, lineMarksHintId, placeholderHintId, placeholderNeedsDescription } from './describe.ts';
import { TYPING_HINT_ID } from '../lib/item-hints.ts';
import { useIsFeatured, useMeasureNode } from './hooks.ts';
import { useSelection } from '../state/selection.ts';
import { useItemProps } from './item.tsx';
import { RichText } from './markup.tsx';
import { alignStyle, fontStyle, paperFont, rotationStyle, shapeTextAreaStyle, type ViewStyle } from './style.ts';
import { TextEditor, useEditing, writeElementText } from './TextEditor.tsx';
import { useElementView } from './view-state.ts';

/* ------------------------------------------------------------------------ */
/* Sticky note                                                              */
/* ------------------------------------------------------------------------ */

/** A sticky note: colored paper with rich text and, optionally, who last edited it. */
/** The ids describing an item, joined (`undefined` when there are none). */
function describedBy(...ids: (string | undefined)[]): { 'aria-describedby'?: string } {
  const joined = ids.filter((id) => id !== undefined && id !== '').join(' ');
  return joined === '' ? {} : { 'aria-describedby': joined };
}

/** Which words of a text are struck or underlined, said while it is not being typed in. */
function useLineMarksHint(element: NoteElement | ShapeElement | TextElement, editing: boolean): { id?: string; node: ReactNode } {
  const mentions = element.text.includes('[@');
  // Each page's id and name, as one string, only while the text mentions a page.
  const pageNames = useBoard((state) => (mentions ? JSON.stringify(boardPages(state.whole.content).map((page) => [page.id, page.name])) : '[]'));
  const said = useMemo(() => {
    if (editing) return undefined;
    const names = new Map(JSON.parse(pageNames) as [string, string][]);
    return describeLineMarks(element, (href) => {
      const page = boardLinkPage(href);
      return page === undefined ? undefined : names.get(page);
    });
  }, [editing, element, pageNames]);
  if (said === undefined) return { node: null };
  const id = lineMarksHintId(element.id);
  return { id, node: <span id={id} hidden aria-label={said} /> };
}

/** The highlights drawn over a note, painted again on its paper under its words. */
function NoteUnderlayPaint({ id }: { id: ElementId }) {
  const under = useElementView((state) => state.underlays.get(id));
  if (under === undefined) return null;
  return (
    <svg className="wb-underlay" aria-hidden="true">
      {under.map((each, index) => (
        <path key={index} d={each.d} fill={each.fill} transform={`matrix(${each.at.join(' ')})`} />
      ))}
    </svg>
  );
}

export const NoteView = memo(function NoteView({ element }: { element: NoteElement }) {
  const scheme = useColorScheme();
  const item = useItemProps(element);
  const editing = useEditing(element.id, 'element');
  const marks = useLineMarksHint(element, editing !== null);
  const font = paperFont(element.size);
  const ref = useMeasureNode<HTMLDivElement>(element.id, 'h', `${element.text}|${element.w}|${element.size ?? ''}|${editing !== null}|${element.author ?? ''}`);
  const fill = noteFillColor(element.color);
  const style: ViewStyle = {
    left: element.x,
    top: element.y,
    width: element.w,
    ...rotationStyle(element),
    '--wb-note-fill': fill,
    '--wb-paper-text': paperTextColor(element, scheme),
    '--wb-paper-chip': chipColorOn(fill),
    '--wb-note-shadow': boxShadowCss(NOTE_SHADOWS[scheme]),
  };
  const paper: ViewStyle = {
    minHeight: element.h,
    maxHeight: MAX_ELEMENT_SIZE,
    transform: element.tilt ? `rotate(${element.tilt}deg)` : undefined,
    ...fontStyle(font),
    ...alignStyle(textAlignOf(element)),
    ...(element.author ? { paddingBottom: noteAuthorBottomPadding } : {}),
  };
  return (
    <div {...item} {...describedBy(item['aria-describedby'], marks.id)} className="wb-el wb-note" data-wb-fill={element.color} style={style}>
      <div ref={ref} className="wb-note-paper" style={paper}>
        {editing ? (
          <TextEditor
            target={editing}
            value={element.text}
            onChange={(text) => writeElementText(element.id, text)}
            profile={TEXT_PROFILES.note}
            label={editTextActionLabel(element)}
            describedBy={TYPING_HINT_ID}
            hint={uiText("Type something")}
          />
        ) : (
          <RichText text={element.text} profile={TEXT_PROFILES.note} font={font} />
        )}
        <NoteUnderlayPaint id={element.id} />
        {element.author ? (
          <div className="wb-note-author">
            <span className="wb-sr">{uiText("Written by")} </span>
            {element.author}
          </div>
        ) : null}
      </div>
      {marks.node}
    </div>
  );
});

/* ------------------------------------------------------------------------ */
/* Shape                                                                    */
/* ------------------------------------------------------------------------ */

/**
 * A shape: its outline drawn in SVG, with centered rich text inside its text
 * area, cut to the lines that fit. A shape whose text does not fit opens
 * while it is selected alone or edited (or is the find bar's current match)
 * into a card below it that shows all of its text.
 */
export const ShapeView = memo(function ShapeView({ element }: { element: ShapeElement }) {
  const scheme = useColorScheme();
  const item = useItemProps(element);
  const editing = useEditing(element.id, 'element');
  const marks = useLineMarksHint(element, editing !== null);
  const font = paperFont(element.size);
  const { w, h } = element;
  const fill = shapeFillPaint(element);
  const style: ViewStyle = {
    left: element.x,
    top: element.y,
    width: w,
    height: h,
    ...rotationStyle(element),
    '--wb-paper-text': paperTextColor(element, scheme),
    ...(fill !== 'none' ? { '--wb-paper-chip': chipColorOn(fill) } : {}),
  };
  const cut = useMemo(() => overflowFitSize(element) !== undefined, [element]);
  const open = useSelection((state) => state.editing?.id === element.id || (state.ids.length === 1 && state.ids[0] === element.id));
  const label: ViewStyle = { ...shapeTextInsetStyle(element), ...fontStyle(font), ...alignStyle(textAlignOf(element)), ...shapeTextAreaStyle(element, scheme, cut) };
  return (
    <div
      {...item}
      {...describedBy(item['aria-describedby'], marks.id)}
      className={element.hollow ? 'wb-el wb-shape wb-hollow' : 'wb-el wb-shape'}
      data-wb-fill={element.hollow ? undefined : element.color}
      style={style}
      data-wb-cut={cut || undefined}
      data-wb-open={open || undefined}
    >
      <ShapeFace element={element} scheme={scheme} />
      <div className="wb-shape-label" style={label}>
        <div className="wb-shape-text">
          {editing ? (
            <TextEditor
              target={editing}
              value={element.text}
              onChange={(text) => writeElementText(element.id, text)}
              profile={TEXT_PROFILES.block}
              label={editTextActionLabel(element)}
              describedBy={TYPING_HINT_ID}
            />
          ) : (
            <RichText text={element.text} profile={TEXT_PROFILES.block} font={font} />
          )}
        </div>
      </div>
      {marks.node}
    </div>
  );
});

/* ------------------------------------------------------------------------ */
/* Text                                                                     */
/* ------------------------------------------------------------------------ */

/** Free text: one line per line unless it has a wrap width; its size is measured. */
export const TextView = memo(function TextView({ element }: { element: TextElement }) {
  const scheme = useColorScheme();
  const item = useItemProps(element);
  const editing = useEditing(element.id, 'element');
  const marks = useLineMarksHint(element, editing !== null);
  const backdrop = useElementView((state) => state.backdrops.get(element.id));
  const font = paperFont(element.size);
  const hinted = showsTextPlaceholder(element);
  const ref = useMeasureNode<HTMLDivElement>(element.id, 'wh', `${element.text}|${element.size}|${element.wrap ?? ''}|${editing !== null}|${hinted ? element.placeholder : ''}`);
  const hintId = hinted && placeholderNeedsDescription(element.placeholder) ? placeholderHintId(element.id) : undefined;
  const answer = useBoard((state) => describeAnswer(element, state.board.content.elements));
  const answerId = answer !== undefined ? answerHintId(element.id) : undefined;
  const style: ViewStyle = {
    left: element.x,
    top: element.y,
    ...(element.wrap !== undefined ? { width: element.wrap } : {}),
    ...rotationStyle(element),
    ...fontStyle(font),
    ...alignStyle(element.textAlign ?? 'left'),
    '--wb-ink': textInkColor(element, backdrop, scheme),
    ...(hinted ? { '--wb-faint': textInkColor({ color: 'ink' }, backdrop, scheme) } : {}),
    ...(backdrop !== undefined ? { '--wb-paper-chip': chipColorOn(backdrop.color) } : {}),
  };
  const className = `wb-el wb-text wb-text-${namedTextSize(element.size)}${element.wrap !== undefined ? ' wb-text-wrap' : ''}${hinted ? ' wb-text-hinted' : ''}`;
  return (
    <div {...item} {...describedBy(answerId, item['aria-describedby'], marks.id, hintId)} ref={ref} className={className} style={style} data-wb-backdrop={backdrop !== undefined || undefined}>
      {hinted ? (
        <div className="wb-text-hint" aria-hidden="true">
          {element.placeholder}
        </div>
      ) : null}
      {editing ? (
        <TextEditor
          target={editing}
          value={element.text}
          onChange={(text) => writeElementText(element.id, text)}
          profile={TEXT_PROFILES.text}
          label={editTextActionLabel(element)}
          describedBy={hintId === undefined ? TYPING_HINT_ID : `${hintId} ${TYPING_HINT_ID}`}
          hint={hinted ? '' : uiText('Type something')}
          className={hinted ? 'wb-edit-over-hint' : undefined}
        />
      ) : hinted ? null : (
        <RichText text={element.text} profile={TEXT_PROFILES.text} font={font} />
      )}
      {hintId !== undefined ? (
        <span id={hintId} hidden>
          {element.placeholder}
        </span>
      ) : null}
      {answerId !== undefined ? (
        <span id={answerId} hidden>
          {answer}
        </span>
      ) : null}
      {marks.node}
    </div>
  );
});

/* ------------------------------------------------------------------------ */
/* Section                                                                  */
/* ------------------------------------------------------------------------ */

/** How far a zoomed-out title sits above its section, in board pixels at zoom 1. */
const ZOOMED_OUT_TITLE_LIFT = `${containerTitleScaledGap + CONTAINER_TITLE_GAP_SCALED}px`;

/**
 * A section: a tinted frame that groups what is inside it, with its title
 * above the top-left corner. The frame grows to fit what was dropped into
 * it (the layer measures that); the title keeps a readable screen size
 * at any zoom and hides when the section is too narrow on screen.
 */
export const SectionView = memo(function SectionView({ element }: { element: ContainerElement }) {
  const scheme = useColorScheme();
  const item = useItemProps(element);
  const grown = useMeasures((state) => state.measures.get(element.id)?.sectionH);
  const widened = useMeasures((state) => state.measures.get(element.id)?.sectionW);
  const h = Math.max(element.h, grown ?? 0);
  const w = Math.max(element.w, widened ?? 0);
  const style: ViewStyle = {
    left: element.x,
    top: element.y,
    width: w,
    height: h,
    ...rotationStyle(element),
    '--wb-fill': sectionFillColor(element.color, scheme),
    '--wb-line': sectionLineColor(element.color, scheme),
    '--wb-ink': sectionInkColor(element.color, scheme),
  };
  return (
    <div {...item} className="wb-el wb-container" style={style}>
      <svg className="wb-shape-svg" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
        <path d={shapePathData('frame', w, h)} />
      </svg>
      <SectionTitle element={element} />
    </div>
  );
});

/** How far a section title starts from the section's left edge, unscaled (`.wb-container-title`). */
const TITLE_INSET = 4;

/** Scales a section title's node to the zoom imperatively (no re-render on zoom), hiding it where the section is too small for it. */
function useTitleScale(box: RefObject<HTMLDivElement | null>, element: ContainerElement, editing: boolean, shown: boolean): void {
  useEffect(() => {
    const node = box.current;
    if (!node) return undefined;
    const apply = () => {
      const zoom = useCamera.getState().camera.zoom;
      const shown = containerTitleScale(element, currentMeasures(), zoom);
      // Being edited, the title shows whatever the room, without the nested-title cap.
      const scale = editing ? containerTitleScaleForZoom(zoom) : shown;
      node.hidden = scale === undefined;
      node.toggleAttribute('data-zoomed-out', zoom < 1 && scale !== undefined);
      node.style.scale = scale === undefined ? '' : String(scale);
      // Scaled, the title still ends inside the section (it starts at the inset, scaled too).
      node.style.maxWidth = scale === undefined ? '' : `${Math.max(0, element.w / scale - 2 * TITLE_INSET)}px`;
    };
    apply();
    const offCamera = useCamera.subscribe((state, prev) => {
      if (state.camera.zoom !== prev.camera.zoom) apply();
    });
    const offMeasures = useMeasures.subscribe(apply);
    return () => {
      offCamera();
      offMeasures();
    };
  }, [box, element, editing, shown]);
}

/** The title of a section, scaled to the zoom imperatively (no re-render on zoom). */
function SectionTitle({ element }: { element: ContainerElement }) {
  const editing = useEditing(element.id, 'element');
  const featured = useIsFeatured(element.id);
  const asked = useSectionHover((state) => state.id === element.id);
  const picked = useSelection((state) => state.ids.includes(element.id));
  const box = useRef<HTMLDivElement>(null);
  const measure = useMeasureNode<HTMLSpanElement>(element.id, 'title', `${element.text}|${editing !== null}`);
  useTitleScale(box, element, editing !== null, featured || asked);
  const canEdit = maybeSession()?.canEdit ?? false;
  const empty = element.text.trim() === '';
  if (empty && !editing && !((featured || asked) && canEdit)) return null;
  const profile = textProfileForElement(element) ?? TEXT_PROFILES.title;
  return (
    <div ref={box} className={editing ? 'wb-container-title wb-editing' : asked && !picked && !element.locked ? 'wb-container-title wb-glowing' : 'wb-container-title'} dir="auto" style={{ '--wb-title-lift': ZOOMED_OUT_TITLE_LIFT } as ViewStyle}>
      {element.locked ? <Lock className="wb-container-lock" size={12} aria-label={uiText("Locked")} /> : null}
      <span ref={measure} className="wb-container-title-text">
        {editing ? (
          <TextEditor
            target={editing}
            value={element.text}
            onChange={(text) => writeElementText(element.id, text)}
            profile={profile}
            label={editTextActionLabel(element)}
            hint={uiText("Title")}
          />
        ) : empty ? (
          <span className="wb-container-hint">{uiText("Add a title")}</span>
        ) : (
          <RichText text={element.text} profile={profile} />
        )}
      </span>
    </div>
  );
}
