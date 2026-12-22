/**
 * Element tweaks in the open editor: applying, changing and removing them,
 * keeping favorites, and asking the agent for new ones. A request marks the
 * element (`data-tool-ask`) and is answered in the file (`data-tool-new`);
 * this module notices the answer when the file comes back and offers or
 * applies what it holds.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { attributeValue, elementPath, resolveElement, walkElements, type HtmlElement } from '@openartifactsai/dc';
import { sendFailure } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { create } from 'zustand';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { session } from './session.ts';
import { tryEdit } from './commands.ts';
import { boardApi, frameOf } from './frames.ts';
import { announce } from './announce.ts';
import { currentViewContext, deliveryNotice, templateOf } from './agent.ts';
import { flush } from './sync.ts';
import { applyOp, type Address } from '../lib/ops.ts';
import { endTryOn, useTryOn } from '../state/try-on.ts';
import { readOffers, readTools } from '../lib/tweaks/check.ts';
import { builtinTweaks, tweakLabels, tweakTitle, type TweakSubject } from '../lib/tweaks/builtins.ts';
import { canSplitLetters, canTakeTools, toolChildren, tweakItems, tweakSubject, type ToolsPlan } from '../lib/tweaks/apply.ts';
import { MAX_KEPT, MAX_KIDS, MAX_OFFERS, MAX_TOOLS, TWEAK_ATTRIBUTES, attributeJson, hasLetters, sameRecipe, settleValues, storedRecipe, type AppliedTool, type ControlValue, type Recipe } from '../lib/tweaks/recipe.ts';
import { movesItself, readBox, tidyBox, type ToolBox } from '../lib/tweaks/styles.ts';
import { sampleTweaks, useChatAfter } from '../lib/tweaks/sample.ts';
import { freshMark, tweakRequest, type TweakAsk } from '../lib/tweaks/request.ts';

const A = TWEAK_ATTRIBUTES;

/** What the tweaks say to the person. */
export const TWEAK_WORDS = {
  full: uiText('An element takes 4 tweaks. Remove one first.'),
  unusable: uiText('The agent\u2019s tweak couldn\u2019t be used. Try asking again.'),
  cantTake: uiText('This element can\u2019t take tweaks. Unlock it, or select something inside it.'),
  waiting: uiText('Waiting for the agent\u2019s reply'),
  isOn: uiText('The agent\u2019s tweak is on.'),
  ideasIn: uiText('The agent\u2019s ideas are in Tweaks.'),
  stopped: uiText('No longer waiting for the agent.'),
  added: (name: string) => uiFormat`${name} added.`,
  removed: (name: string) => uiFormat`${name} removed.`,
} as const;

/** An element that tweaks are written on. */
export interface ToolTarget extends Address {
  board: string;
}

/** A request to the agent that hasn't been answered yet. */
interface PendingAsk {
  controller?: AbortController;
  mark: string;
  target: ToolTarget;
  /** Asked for one tweak from the person's words: a single answer goes on at once. */
  single: boolean;
  /** The ideas the element held when it was asked (as written then). */
  offers: string | null;
}

interface TweaksState {
  pending: PendingAsk | null;
  /** Tweaks the person kept, by kind of element (newest first). */
  kept: Partial<Record<TweakSubject, Recipe[]>>;
  /** The description of each tweak by name: the file keeps none. */
  whys: Record<string, string>;
  /** The tweak whose level and point controls get handles on the canvas (the one in use in the Tweaks tab). */
  handles: { target: ToolTarget; name: string } | null;
  /** Counts the drags of tweak values that have ended: the element is measured again after each. */
  settled: number;
}

export const useTweaks = create<TweaksState>()(() => ({ pending: null, kept: {}, whys: {}, handles: null, settled: 0 }));

/* ---------------------------------- drags --------------------------------- */

let dragging = 0;
let dragSerial = 0;

/** Starts a drag of a tweak's value: its edits share the key returned, so the drag is one undo step. */
export function startTweakDrag(): string {
  dragging += 1;
  return `tweak-drag-${++dragSerial}`;
}

/** A drag of a tweak's value has ended. */
export function endTweakDrag(): void {
  dragging = Math.max(0, dragging - 1);
  useTweaks.setState((state) => ({ settled: state.settled + 1 }));
}

/** Whether a tweak's value is being dragged (re-measuring waits, or it would split the drag's undo step). */
export const draggingTweak = (): boolean => dragging > 0;

/** The element selected on its own, when there is one. */
export function selectedToolTarget(): ToolTarget | null {
  const { selection } = useView.getState();
  if (selection.kind !== 'elements' || selection.items.length !== 1) return null;
  const item = selection.items[0]!;
  return { board: selection.board, tid: item.tid, path: item.path };
}

/** The element as the source holds it now. */
export function toolElement(target: ToolTarget): HtmlElement | null {
  const source = useDocument.getState().boards[target.board]?.source;
  return source ? resolveElement(templateOf(source), target.tid, target.path) : null;
}

/** The tweaks on the element, as written. */
export const toolsOn = (element: HtmlElement): AppliedTool[] => readTools(attributeValue(element, A.tools)).tools;

/**
 * The element and its children as drawn now, in artboard pixels. Left out
 * when it can't be measured, or when its tweaks move it themselves (measuring
 * would chase their own change).
 */
function measure(target: ToolTarget, element: HtmlElement, tools: readonly AppliedTool[]): ToolBox | undefined {
  if (movesItself(tools.map((tool) => tool.recipe)) && attributeValue(element, A.box)) return undefined;
  const api = boardApi(target.board);
  const source = useDocument.getState().boards[target.board]?.source;
  const info = api?.inspect(target.tid);
  if (!api || !info || !source) return undefined;
  const model = templateOf(source);
  const tids = toolChildren(element)
    .slice(0, MAX_KIDS)
    .map((kid) => model.tidOf.get(kid));
  if (tids.some((tid) => tid === undefined)) return undefined;
  const rects = api.rects(tids as number[]);
  const kids: [number, number, number, number][] = [];
  for (const tid of tids as number[]) {
    const rect = rects[tid]?.[0];
    if (!rect) return tools.length ? undefined : readBox(attributeValue(element, A.box));
    kids.push([rect.x - info.rect.x, rect.y - info.rect.y, rect.width, rect.height]);
  }
  return tidyBox({ w: info.rect.width, h: info.rect.height, unplaced: info.computed.left === 'auto', still: info.computed.position === 'static', kids });
}

/** A rule of the artboard's styles that reaches `span`s: it would style each letter of a split text. */
const SPAN_RULE = /(?:^|[\s,>+~}])span\b[^{};]*\{/;

/** Whether a drawn element lays out or paints its text in a way that letters moved one by one would break. */
function breaksLetters(computed: Record<string, string> | undefined): boolean {
  if (!computed) return false;
  return /flex|grid/.test(computed.display ?? '') || computed['text-transform'] === 'capitalize' || computed['background-clip'] === 'text' || computed['-webkit-background-clip'] === 'text';
}

/**
 * Whether the element's letters can be moved one by one as it is drawn now:
 * what the source allows (`canSplitLetters`), and no flex or grid layout,
 * capitalized words or text-clipped background on it or its words, nor a
 * rule of the artboard's styles that would reach the letters.
 */
export function lettersSplitHere(target: ToolTarget, element: HtmlElement): boolean {
  if (!canSplitLetters(element)) return false;
  const api = boardApi(target.board);
  const source = useDocument.getState().boards[target.board]?.source;
  if (!api || !source) return true;
  const model = templateOf(source);
  const kids = toolChildren(element);
  for (const node of [element, ...kids]) {
    const tid = model.tidOf.get(node);
    if (tid !== undefined && breaksLetters(api.inspect(tid)?.computed)) return false;
  }
  if (!kids.length) return true;
  const styles = Array.from(frameOf(target.board)?.contentDocument?.querySelectorAll('style') ?? [], (style) => style.textContent ?? '').join('\n');
  return !SPAN_RULE.test(styles);
}

/** The change to the element's tweaks as one edit. */
function toolsOp(target: ToolTarget, plan: Omit<ToolsPlan, 'anchor'>) {
  const element = toolElement(target);
  const letters = element && !lettersSplitHere(target, element) ? { letters: false } : {};
  return { kind: 'tools' as const, target: { tid: target.tid, path: target.path }, plan: { ...letters, ...plan, anchor: freshMark() } };
}

/** Writes the element's tweaks: an undo step (joined with others of the same `coalesce`), or none with `silent`. */
function write(target: ToolTarget, plan: Omit<ToolsPlan, 'anchor'>, options: { silent?: boolean; coalesce?: string } = {}): boolean {
  endTryOn();
  const op = toolsOp(target, plan);
  if (options.silent) return Boolean(useDocument.getState().editBoard(target.board, op, { silent: true }));
  return tryEdit(target.board, op, options.coalesce ? { coalesce: options.coalesce } : {}).kind === 'done';
}

/** A new list of tweaks for the element, measured. */
function measuredPlan(target: ToolTarget, element: HtmlElement, tools: AppliedTool[]): Omit<ToolsPlan, 'anchor'> {
  const box = measure(target, element, tools);
  return { tools, ...(box ? { box } : {}) };
}

/** Writes a new list of tweaks, measured first. */
function writeTools(target: ToolTarget, tools: AppliedTool[], extra: Pick<ToolsPlan, 'offers'> = {}, coalesce?: string): boolean {
  const element = toolElement(target);
  if (!element) return false;
  return write(target, { ...measuredPlan(target, element, tools), ...extra }, coalesce ? { coalesce } : {});
}

/**
 * Shows a tweak on the element for a look, without writing it (a suggestion
 * the pointer rests on). Nothing shows when the element is full or has it.
 */
export function tryOnRecipe(target: ToolTarget, recipe: Recipe): void {
  const source = useDocument.getState().boards[target.board]?.source;
  const element = toolElement(target);
  if (!source || !element || !canTakeTools(element)) return;
  const tools = toolsOn(element);
  if (tools.length >= MAX_TOOLS || tools.some((tool) => tool.recipe.name === recipe.name)) return;
  const result = applyOp(source, toolsOp(target, measuredPlan(target, element, [...tools, { recipe, values: settleValues(recipe.controls, {}) }])));
  if (result && result.source !== source) useTryOn.setState({ tryOn: { board: target.board, base: source, source: result.source } });
}

/** Puts a tweak on the element (in place of one with the same name, keeping its values where they still fit). */
export function takeRecipe(target: ToolTarget, recipe: Recipe, extra: Pick<ToolsPlan, 'offers'> = {}): boolean {
  const element = toolElement(target);
  if (!element || !canTakeTools(element)) {
    toast.add({ title: TWEAK_WORDS.cantTake });
    return false;
  }
  rememberWhy(recipe);
  const tools = toolsOn(element);
  const at = tools.findIndex((tool) => tool.recipe.name === recipe.name);
  if (at < 0 && tools.length >= MAX_TOOLS) {
    toast.add({ title: TWEAK_WORDS.full });
    return false;
  }
  const values = at >= 0 ? settleValues(recipe.controls, { ...settleValues(recipe.controls, {}), ...tools[at]!.values }) : settleValues(recipe.controls, {});
  const next = [...tools];
  if (at >= 0) next[at] = { recipe, values };
  else next.push({ recipe, values });
  // The agent's only idea, once taken, is no longer an idea.
  const ideas = readOffers(attributeValue(element, A.offers), MAX_OFFERS);
  const taken = extra.offers === undefined && ideas.length === 1 && sameRecipe(ideas[0]!, recipe) ? { offers: null } : extra;
  if (!writeTools(target, next, taken)) return false;
  announce(TWEAK_WORDS.added(tweakTitle(recipe)));
  return true;
}

/** Takes a tweak off the element, undoing what it wrote. */
export function removeTool(target: ToolTarget, index: number): void {
  const element = toolElement(target);
  if (!element) return;
  const tools = toolsOn(element);
  const gone = tools[index];
  if (!gone) return;
  if (writeTools(target, tools.filter((_, at) => at !== index))) announce(TWEAK_WORDS.removed(tweakTitle(gone.recipe)));
}

/** Changes a tweak's values. Edits that share `coalesce` are one undo step (a drag). */
export function setToolValues(target: ToolTarget, index: number, values: Record<string, ControlValue>, coalesce?: string): void {
  const element = toolElement(target);
  if (!element) return;
  const tools = toolsOn(element);
  const tool = tools[index];
  if (!tool) return;
  const next = [...tools];
  next[index] = { recipe: tool.recipe, values: settleValues(tool.recipe.controls, { ...tool.values, ...values }) };
  writeTools(target, next, {}, coalesce);
}

/**
 * Draws the element's tweaks again as it is now laid out (a fresh measure),
 * without an undo step: layers and sizes follow the layout. Nothing is
 * written when the drawing comes out the same.
 */
export function refreshTools(target: ToolTarget): void {
  const element = toolElement(target);
  if (!element || !canTakeTools(element)) return;
  const read = readTools(attributeValue(element, A.tools));
  if (!read.tools.length || !read.whole) return;
  const box = measure(target, element, read.tools);
  write(target, box ? { box } : {}, { silent: true });
}

/* ---------------------------------- kept ---------------------------------- */

const keptKey = (subject: TweakSubject) => `mc-design/kept-tweaks/${subject}`;

/** The tweaks the person kept for this kind of element. */
export function keptTweaks(subject: TweakSubject): Recipe[] {
  const known = useTweaks.getState().kept[subject];
  if (known) return known;
  let list: Recipe[] = [];
  try {
    list = readOffers(localStorage.getItem(keptKey(subject)), MAX_KEPT);
  } catch {
    // No storage: kept for this page only.
  }
  useTweaks.setState((state) => ({ kept: { ...state.kept, [subject]: list } }));
  return list;
}

/** Whether a tweak is among the kept ones. */
export const isKept = (subject: TweakSubject, recipe: Recipe): boolean => keptTweaks(subject).some((kept) => sameRecipe(kept, recipe));

/** Keeps a tweak (with its current values as defaults), or lets it go. */
export function toggleKept(subject: TweakSubject, tool: AppliedTool): void {
  const list = keptTweaks(subject);
  const next = list.some((kept) => sameRecipe(kept, tool.recipe))
    ? list.filter((kept) => !sameRecipe(kept, tool.recipe))
    : [{ ...tool.recipe, controls: tool.recipe.controls.map((control) => ({ ...control, default: tool.values[control.id] ?? control.default })) }, ...list].slice(0, MAX_KEPT);
  useTweaks.setState((state) => ({ kept: { ...state.kept, [subject]: next } }));
  try {
    localStorage.setItem(keptKey(subject), JSON.stringify(next));
  } catch {
    // Kept for this page only.
  }
}

/* --------------------------------- offered -------------------------------- */

function rememberWhy(recipe: Recipe): void {
  if (recipe.why && useTweaks.getState().whys[recipe.name] !== recipe.why) useTweaks.setState((state) => ({ whys: { ...state.whys, [recipe.name]: recipe.why } }));
}

/** A recipe's description: its own, else the one remembered for its name. */
export const whyOf = (recipe: Recipe): string => tweakLabels(recipe)(recipe.why || useTweaks.getState().whys[recipe.name] || builtinWhy(recipe.name));

function builtinWhy(name: string): string {
  for (const subject of ['picture', 'text', 'chart', 'group', 'surface'] as const) {
    const found = builtinTweaks(subject).find((recipe) => recipe.name === name);
    if (found) return found.why;
  }
  return '';
}

/** A chart's or group's "item" control reaches as far as it has items. */
function fitted(recipe: Recipe, items: number): Recipe {
  const pick = recipe.controls.find((control) => control.id === 'pick' && control.type === 'slider');
  if (!pick || items <= (pick.min ?? 0) || items >= (pick.max ?? 0)) return recipe;
  return { ...recipe, controls: recipe.controls.map((control) => (control === pick ? { ...control, max: items } : control)) };
}

/** The tweaks offered for an element: kept, the canvas's own, then the agent's ideas, none already on it. */
export function offeredTweaks(target: ToolTarget, element: HtmlElement): Recipe[] {
  const subject = tweakSubject(element);
  const applied = toolsOn(element);
  const letters = lettersSplitHere(target, element);
  const items = tweakItems(element);
  const seen = new Set<string>();
  const out: Recipe[] = [];
  const builtins = builtinTweaks(subject).filter((recipe) => !applied.some((tool) => tool.recipe.name === recipe.name));
  for (const recipe of [...keptTweaks(subject), ...builtins, ...readOffers(attributeValue(element, A.offers), MAX_OFFERS)]) {
    if (seen.has(recipe.name) || applied.some((tool) => sameRecipe(tool.recipe, recipe)) || (hasLetters(recipe) && !letters)) continue;
    seen.add(recipe.name);
    out.push(fitted(recipe, items));
  }
  return out;
}

/** The tweaks on the elements of an artboard, by element (names as written), up to 24. */
export function boardTweaks(board: string): { address: Address; names: string[] }[] {
  const source = useDocument.getState().boards[board]?.source;
  if (!source) return [];
  const model = templateOf(source);
  const out: { address: Address; names: string[] }[] = [];
  walkElements(model.nodes, (element) => {
    if (out.length >= 24) return;
    const text = attributeValue(element, A.tools);
    if (!text) return;
    let names: string[] = [];
    try {
      const list = JSON.parse(text) as unknown;
      if (Array.isArray(list)) names = list.slice(0, MAX_TOOLS).map((entry) => String((entry as { recipe?: { name?: unknown } } | null)?.recipe?.name ?? '').slice(0, 24)).filter(Boolean);
    } catch {
      return;
    }
    const tid = model.tidOf.get(element);
    if (names.length && tid !== undefined) out.push({ address: { tid, path: elementPath(model, element) }, names });
  });
  return out;
}

/* --------------------------------- asking --------------------------------- */

/** The ideas as the editor writes them back: without descriptions, `null` for none. */
const offersText = (recipes: readonly Recipe[]): string | null => (recipes.length ? attributeJson(recipes.map(storedRecipe)) : null);

let chatOnly = false;

/** A reply belongs to the marked element even if focus moves during the call. */
async function applySample(ask: TweakAsk, pending: PendingAsk, markup: string): Promise<boolean> {
  const { mark, target, controller } = pending;
  const { sample, shell } = session();
  if (!sample || !controller) return false;
  const { signal } = controller;
  try {
    const permission = await sample.state();
    if (signal.aborted) return false;
    // Only an action inside a Shell can display the consent dialog.
    if (permission === 'denied' || (permission === 'none' && !shell)) {
      chatOnly = true;
    } else {
      const answer = await sampleTweaks(sample, ask, markup, signal);
      if (signal.aborted || useTweaks.getState().pending !== pending) return false;
      const element = toolElement(target);
      if (answer.length && element && attributeValue(element, A.ask) === mark && canTakeTools(element)) {
        answer.forEach(rememberWhy);
        if (write(target, { ask: null, offers: offersText(answer) }, { silent: true })) return true;
      }
      toast.add({ title: TWEAK_WORDS.unusable });
      forget(mark);
      return false;
    }
  } catch (error) {
    if (signal.aborted) return false;
    chatOnly = useChatAfter(error);
  }
  forget(mark);
  toast.add({ title: chatOnly
    ? uiText('The agent can\u2019t answer in this design. Ask again to use the chat.')
    : uiText('The agent couldn\u2019t answer. Try again.') });
  return false;
}

/** Whether the agent is being asked about this element now. */
export function waitingOn(target: ToolTarget | null): boolean {
  const pending = useTweaks.getState().pending;
  return Boolean(target && pending && pending.target.board === target.board && pending.target.tid === target.tid);
}

/**
 * Asks the agent for tweaks for the element. Resolves `false` when the
 * request couldn't be handed over (the words go back to the field).
 */
export async function askForTweaks(target: ToolTarget, ask: TweakAsk): Promise<boolean> {
  const { agent, sample } = session();
  const controller = sample && !chatOnly ? new AbortController() : undefined;
  if (!agent && !controller) return false;
  if (useTweaks.getState().pending) cancelTweakAsk();
  const element = toolElement(target);
  if (!element || !canTakeTools(element)) {
    toast.add({ title: TWEAK_WORDS.cantTake });
    return false;
  }
  const mark = freshMark();
  const ideas = readOffers(attributeValue(element, A.offers), MAX_OFFERS);
  ideas.forEach(rememberWhy);
  const offers = offersText(ideas);
  if (!write(target, { offers, ask: mark }, { silent: true })) return false;
  const pending: PendingAsk = { mark, target, single: !('ideas' in ask), offers, controller };
  useTweaks.setState({ pending });
  if (controller) {
    const source = useDocument.getState().boards[target.board]?.source;
    const marked = toolElement(target);
    if (source && marked) return applySample(ask, pending, templateOf(source).text.slice(marked.start, marked.end));
  }
  if (!agent) {
    forget(mark);
    return false;
  }
  void flush();
  let result;
  try {
    result = await agent.send({ title: 'Tweaks', text: tweakRequest(mark, ask), context: { view: currentViewContext() } });
  } catch (error) {
    result = sendFailure(error);
  }
  toast.add(deliveryNotice(result));
  if (result.status !== 'failed') return true;
  forget(mark);
  return false;
}

/** Stops waiting: the mark comes off the element. */
export function cancelTweakAsk(): void {
  const pending = useTweaks.getState().pending;
  if (pending) forget(pending.mark);
}

function forget(mark: string): void {
  const pending = useTweaks.getState().pending;
  if (pending?.mark === mark) {
    pending.controller?.abort();
    useTweaks.setState({ pending: null });
  }
  const target = pending?.mark === mark ? pending.target : null;
  const element = target ? toolElement(target) : null;
  if (target && element && attributeValue(element, A.ask) === mark) write(target, { ask: null }, { silent: true });
}

/** The agent has answered (the mark is gone): offer or apply what it wrote. */
function answered(pending: PendingAsk): void {
  pending.controller?.abort();
  useTweaks.setState({ pending: null });
  const element = toolElement(pending.target);
  if (!element) {
    announce(TWEAK_WORDS.stopped);
    return;
  }
  const raw = attributeValue(element, A.offers) ?? null;
  const ideas = readOffers(raw, MAX_OFFERS);
  ideas.forEach(rememberWhy);
  const changed = raw !== pending.offers;
  if (changed && ideas.length === 1 && pending.single) {
    // One tweak from the person's words goes on at once; it is no longer an idea.
    if (takeRecipe(pending.target, ideas[0]!, { offers: null })) {
      announce(TWEAK_WORDS.isOn);
      return;
    }
    if (toolsOn(element).length < MAX_TOOLS) toast.add({ title: TWEAK_WORDS.unusable });
  } else if (changed && ideas.length) announce(TWEAK_WORDS.ideasIn);
  else if (changed) toast.add({ title: TWEAK_WORDS.unusable });
  else announce(TWEAK_WORDS.stopped);
  const tidy = offersText(ideas);
  if (tidy !== raw && canTakeTools(element)) write(pending.target, { offers: tidy }, { silent: true });
}

/** Watches for the agent's answers. */
export function startTweakAnswers(): void {
  useDocument.subscribe((state, before) => {
    const pending = useTweaks.getState().pending;
    if (!pending) return;
    const source = state.boards[pending.target.board]?.source;
    if (source === before.boards[pending.target.board]?.source) return;
    if (source?.includes(pending.mark)) return;
    answered(pending);
  });
}
