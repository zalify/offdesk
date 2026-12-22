import { groupOf, isPlainObject, isFilmName, parseJsonRecord, sceneOrigin, sceneModuleName, withinGroup } from '@openartifactsai/motion-core';
import { drawingTools } from '../drawings/index.ts';
import { shiftScriptClock } from '../script-scope.ts';
import { STACK_NAMES } from '../fonts.ts';
import type { Kit } from '../kit/index.ts';
import { moves } from '../moves/index.ts';
import { sharedParts, readScenes } from './read.ts';
import type { SceneSystem } from './install.ts';

interface World {
  globals: Map<string, PropertyDescriptor>;
  W: unknown;
  group: string;
  shift: number;
}
export interface Import {
  kit: Kit;
  original: string;
  open(): void;
}

function guestKit(
  root: Kit,
  kit: Kit,
  group: string,
  system: SceneSystem,
  files: Record<string, string>,
  view: HTMLElement,
  start: number,
  width: number,
  height: number,
) {
  const scoped: Kit = Object.create(kit);
  Object.defineProperties(scoped, {
    stage: { value: view },
    start: { value: start },
    W: { value: width },
    H: { value: height },
  });
  const prefix = withinGroup(group, '');
  const names = root
    .modules()
    .filter((n) => (group ? groupOf(n) === group : groupOf(n) === null))
    .map((n) => n.slice(prefix.length));
  const nameFor = (key: string) => {
    if (key === 'retouched.json') return key;
    if (!key.includes('.')) {
      const choices = names.filter((name) => name.split('.')[0] === key);
      if (choices.length === 1) return prefix + choices[0];
    }
    return prefix + key;
  };
  const asset = (key: string) => {
    if (Object.hasOwn(files, key)) return files[key] ?? key;
    if (!key.includes('.')) {
      const chosen = Object.keys(files).find((n) => n.split('.')[0] === key);
      if (chosen) return files[chosen] ?? key;
    }
    return key;
  };
  scoped.modules = () => names.slice();
  scoped.module = (key) => root.module(nameFor(String(key)));
  scoped.json = (key) => root.json(nameFor(String(key)));
  scoped.exec = (key) => {
    const error = system.run(nameFor(key), scoped, false);
    if (error) throw error;
  };
  scoped.assets = {
    list: () => (group ? Object.keys(files) : root.assets.list()),
    has: (n) => root.assets.has(asset(n)),
    url: (n, o) => root.assets.url(asset(n), o),
    image: (n, o) => root.assets.image(asset(n), o),
    size: (n) => root.assets.size(asset(n)),
    bytes: (n) => root.assets.bytes(asset(n)),
    text: (n) => root.assets.text(asset(n)),
    mime: (n) => root.assets.mime(asset(n)),
  };
  scoped.video = (key, options) => kit.video(asset(key), options);
  scoped.animFile = (key, options) => kit.animFile(asset(key), options);
  scoped.svgLayer = () => {
    const svg = kit.svgLayer();
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    view.append(svg);
    return svg;
  };
  scoped.move = moves();
  scoped.fonts = { ...root.fonts };
  scoped.css = (css) => {
    const style = kit.css(css);
    view.prepend(style);
    return style;
  };
  scoped.cursor = (glyph) => {
    const cursor = kit.cursor(glyph);
    view.append(cursor.el);
    return cursor;
  };
  scoped.chip = (text, options) => {
    const chip = kit.chip(text, options);
    view.append(chip);
    return chip;
  };
  return scoped;
}

/** Switch only globals a film introduced, including the plan object. Styles inside a scene leave with its box. */
export class SceneImports {
  private main: World = { globals: new Map(), W: undefined, group: '', shift: 0 };
  private current = this.main;
  private worlds = new Map<string, World>();
  private before = new Set<string>();
  private layers: HTMLElement[] = [];
  private undo: Array<() => void> = [];
  private root: Kit;
  private system: SceneSystem;
  constructor(kit: Kit, system: SceneSystem) {
    this.root = kit;
    this.system = system;
  }
  begin() {
    this.before = new Set(Object.getOwnPropertyNames(globalThis));
  }
  mark() {
    this.layers = [...this.root.stage.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el !== this.root.fxCanvas);
  }
  activate(id?: string) {
    const next = (id ? this.worlds.get(id) : null) ?? this.main;
    if (next === this.current) return;
    for (const restore of this.undo.splice(0)) restore();
    const leaving = this.current;
    leaving.W = Reflect.get(globalThis, 'W');
    leaving.globals.clear();
    for (const name of Object.getOwnPropertyNames(globalThis)) {
      if (this.before.has(name) || name === 'W' || name.startsWith('__') || /^\d+$/.test(name)) continue;
      const d = Object.getOwnPropertyDescriptor(globalThis, name);
      if (d?.configurable && Reflect.deleteProperty(globalThis, name)) leaving.globals.set(name, d);
    }
    this.current = next;
    Reflect.set(globalThis, 'W', next.W);
    for (const [name, value] of next.globals) Reflect.defineProperty(globalThis, name, value);
    shiftScriptClock(next.shift, next.group);
    if (next === this.main) return;
    for (const item of this.layers) {
      if (item instanceof HTMLStyleElement) {
        if (!next.group) continue;
        const media = item.media;
        item.media = 'not all';
        this.undo.push(() => {
          item.media = media;
        });
      } else {
        const was = item.style.display;
        const priority = item.style.getPropertyPriority('display');
        item.style.setProperty('display', 'none', 'important');
        this.undo.push(() => item.style.setProperty('display', was, priority));
      }
    }
  }
  forScene(id: string, kit: Kit, at: number, times: Readonly<Record<string, number>>): Import | null {
    const origin = sceneOrigin(this.root.module(sceneModuleName(id)) ?? '');
    if (!origin) return null;
    const { group, id: original } = origin;
    const text = this.root.module(withinGroup(group, 'scenes.json'));
    if (!text) throw new Error('The copied scene is missing its scene list');
    const data = readScenes(text);
    const schema = parseJsonRecord(text);
    let start = times[original] ?? at;
    if (group) {
      const i = data.scenes.findIndex((s) => s.id === original);
      if (i < 0) throw new Error('Could not find the source scene ' + original);
      start = data.scenes.slice(0, i).reduce((s, frame) => s + frame.dur, 0);
    }
    const files: Record<string, string> = Object.create(null);
    if (isPlainObject(schema?.assets))
      for (const [name, value] of Object.entries(schema.assets)) if (isFilmName(name) && isFilmName(value)) files[name] = value;
    const { width, height } = data;
    const scale = Math.min(kit.W / width, kit.H / height);
    const view = document.createElement('div');
    view.dataset.sceneGroup = group;
    view.style.cssText = `position:absolute;overflow:hidden;width:${width}px;height:${height}px;left:${(kit.W - width) / 2}px;top:${(kit.H - height) / 2}px;transform:scale(${scale});transform-origin:50% 50%`;
    view.style.background = data.background;
    if (data.lang) view.lang = data.lang;
    kit.stage.append(view);
    const scoped = guestKit(this.root, kit, group, this.system, files, view, start, width, height);
    // Every imported scene may register its own shapes in shared.js. Local duplicates reuse the film's tools.
    if (group) {
      const key = typeof schema?.things === 'string' ? schema.things : '';
      Object.defineProperty(scoped, 'thing', { value: drawingTools(key, width, height) });
    }
    const world: World = { W: undefined, globals: new Map(), group, shift: start - at };
    this.worlds.set(id, world);
    const open = () => {
      this.activate(id);
      const css = scoped.module('base.css');
      if (group && css) scoped.css(css);
      const stacks = schema?.fonts;
      if (group && isPlainObject(stacks))
        for (const slot of STACK_NAMES) {
          const face = stacks[slot];
          if (!isPlainObject(face)) continue;
          const family = typeof face.family === 'string' ? face.family : typeof face.name === 'string' ? face.name : null;
          if (family) scoped.fonts[slot] = JSON.stringify(family) + ', ' + scoped.fonts[slot];
          if (!Array.isArray(face.files)) continue;
          for (const file of face.files.filter(isPlainObject)) {
            if (!family || !isFilmName(file.file)) continue;
            const url = this.root.assets.url(file.file);
            if (!url) continue;
            const weight = String(file.weight ?? 400);
            const style = file.style === 'italic' ? 'italic' : 'normal';
            scoped.css(
              `@font-face{font-family:${JSON.stringify(family)};src:url(${JSON.stringify(url)});font-weight:${/^\d+(?: \d+)?$/.test(weight) ? weight : 400};font-style:${style}}`,
            );
          }
        }
      const available = scoped.modules();
      for (const name of ['shared.js', ...sharedParts(available).run]) {
        if (!available.includes(name)) continue;
        const error = this.system.run(withinGroup(group, name), scoped, true);
        if (error) throw error;
      }
    };
    return { open, kit: scoped, original };
  }
}
