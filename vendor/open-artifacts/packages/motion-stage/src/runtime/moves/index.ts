import { seamOf } from '../scenes/seams.ts';
import type { Kit } from '../kit/index.ts';
import { cast } from './actors.ts';
import { shots } from './camera.ts';
import { accents, type Accent, type Cues, type Trigger } from './cues.ts';
import { frameLayers } from './join.ts';
import { pointer } from './pointer.ts';
import { camera, E, fraction, run } from './rhythm.ts';
import { arrayOf, lines, paint, style, timeline, type Join, type MoveScene, type Scope, type Sprite } from './sheet.ts';
import { words } from './words.ts';

interface RecordScene {
  cues: Cues;
  render(t: number): void;
  join(effect: Join, amount: number, arriving: boolean): void;
  canCarry(selector: string): boolean;
  has(selector: string): boolean;
}

function layer(html = '', camera = false) {
  const node = document.createElement('div');
  node.style.cssText = 'position:absolute;inset:0;' + (camera ? 'transform-origin:0 0' : '');
  node.innerHTML = html;
  return node;
}

function stageFor(kit: Kit, sheet: MoveScene, warn: (text: string) => void) {
  const root = layer();
  root.className = 'ground';
  root.style.overflow = 'hidden';
  const stage = layer();
  const background = layer(sheet.back, true);
  const field = layer(sheet.html, true);
  const fixed = layer(sheet.over);
  stage.style.overflow = 'hidden';
  stage.style.background = paint(sheet.ground ?? 'ground');
  if (sheet.ink) stage.style.color = paint(sheet.ink);
  stage.append(background, field, fixed);
  root.append(stage);
  kit.stage.append(root);
  const css = document.createElement('style');
  css.textContent = '[data-move-shell]::before,[data-move-shell]::after{content:none!important}[data-move-hidden]{visibility:hidden!important}';
  root.append(css);
  const scope: Scope = {
    kit,
    q: (name) => scope.all(name)[0] ?? null,
    all(name) {
      if (!name || typeof name !== 'string') return [];
      try {
        return [...stage.querySelectorAll<Sprite>(name)].filter((node) => {
          const copy = node.closest<HTMLElement>('[data-move-lift]');
          return !node.hasAttribute('data-move-shell') && (!copy || name.includes('.' + copy.dataset.moveLift));
        });
      } catch {
        warn('Invalid selector ' + name.slice(0, 80));
        return [];
      }
    },
  };
  const moving = [
    ...timeline(sheet.fly).map((f) => f.el),
    ...timeline(sheet.become).flatMap((b) => [b.from, b.to]),
    ...timeline(sheet.cursor).flatMap((k) => k.on ?? []),
    ...lines(sheet.come).map((r) => r[0]),
    ...lines(sheet.go).map((r) => r[0]),
  ];
  for (const selector of moving)
    for (const node of scope.all(selector)) {
      if (!(node instanceof HTMLElement) || node.matches('img, video, canvas')) continue;
      if (getComputedStyle(node).display === 'inline') node.style.display = 'inline-block';
    }
  return { scope, root, stage, field, background, fixed };
}

async function mount(kit: Kit, id: string, sheet: MoveScene, history: Map<string, RecordScene>): Promise<RecordScene> {
  const reported = new Set<string>();
  function warn(text: string) {
    if (!reported.has(text)) console.error(`kit.move: ${id} \u2014 ${text}`);
    reported.add(text);
  }
  const layers = stageFor(kit, sheet, warn);
  const { scope, field, stage } = layers;
  const images = [...stage.querySelectorAll('img')].filter((el) => !el.complete);
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all([document.fonts.ready, ...images.map((el) => el.decode().catch(() => undefined))]),
    new Promise<void>((done) => {
      timer = setTimeout(done, 1000);
    }),
  ]).finally(() => clearTimeout(timer));
  const list = (kit.json('scenes.json') as { scenes?: { id: string }[] } | null)?.scenes ?? [];
  const index = list.findIndex((s) => s.id === id);
  const previousId = list[index - 1]?.id;
  const upcoming = list[index + 1]?.id;
  const { joins = {}, calm } = style();
  const duration = kit.dur ?? 0;
  const peaks = arrayOf(sheet.peak).filter(Number.isFinite);
  if (previousId && joins[id]?.peak) peaks.push(0);
  if (upcoming && joins[upcoming]?.peak) peaks.push(duration);
  const cues: Cues = {
    duration,
    keys: [],
    sheet,
    clicks: timeline(sheet.cursor),
    shots: [],
    near: (t) => peaks.some((p) => p - 0.7 <= t && t <= p + 1.2),
  };
  const actors = cast(scope, field, sheet, warn);
  cues.shots = shots(scope, actors, cues, index <= 0, warn);
  const title = words(scope, cues, index <= 0);
  const finger = pointer(scope, stage, actors, cues);
  const layersAt = frameLayers(scope, actors, layers, camera(cues.shots, -Infinity), sheet.far ?? 0.35);
  let time = 0;
  const record: RecordScene = {
    cues,
    render(t) {
      time = t;
      const eye = layersAt(t, camera(cues.shots, t));
      actors.draw(t, eye, finger(t, eye));
      title(t);
      sheet.step?.(t, scope);
    },
    join(effect, amount, arriving) {
      const view = layersAt(time, camera(cues.shots, time), effect, amount, arriving);
      finger(time, view);
    },
    has: (s) => !!scope.q(s),
    canCarry(selector) {
      const kept = scope.all(selector);
      return kept.length > 0 && kept.every((el) => el.parentElement === field || el.hasAttribute('data-move-lift'));
    },
  };
  const seam = seamOf(kit);
  const prior = seam?.before();
  const prev = previousId && history.get(previousId);
  const request = joins[id];
  if (seam && prior && prior.id === previousId && prev && request) {
    if (calm && request.kind !== 'carry') warn('A calm sequence cuts here. Only carry runs in this mode');
    else {
      let effect = request;
      if (
        (effect.kind === 'carry' && (!effect.keep || !prev.canCarry(effect.keep) || !record.canCarry(effect.keep))) ||
        (effect.kind === 'grow' && (!effect.from || !prev.has(effect.from))) ||
        (effect.kind === 'shrink' && (!effect.on || !record.has(effect.on)))
      ) {
        warn(`Missing subject for ${effect.kind}. Using a push`);
        effect = { kind: 'push' };
      }
      if (
        seam.arrive({
          from: prior.id,
          lead: 0.42,
          end: Math.min(0.85, duration),
          draw(age) {
            if (age < 0) prev.join(effect, fraction(1 + age / 0.42) ** (effect.kind === 'carry' ? 2.6 : 3), false);
            else record.join(effect, (Math.exp(-age * 5) - Math.exp(-4.25)) / (1 - Math.exp(-4.25)), true);
          },
        })
      )
        prev.cues.exit = ['whip', 'grow'].includes(effect.kind) ? 'heavy' : 'light';
    }
  }
  inspect(cues, index === 0, index === list.length - 1, warn);
  return record;
}

function inspect({ sheet, duration, shots, clicks }: Cues, first: boolean, last: boolean, warn: (message: string) => void) {
  const calm = style().calm;
  const times = [...shots.slice(1), ...timeline(sheet.lift), ...timeline(sheet.fly), ...timeline(sheet.become)].map((k) => k.t);
  if (calm)
    times.push(
      ...clicks.filter((k) => k.click != null).map((k) => k.t),
      ...lines(sheet.come).flatMap((r) => r[1]),
      ...lines(sheet.type).map((r) => r[1]),
    );
  const changes = [0, ...times.filter((t) => t >= 0 && t < duration).sort((a, b) => a - b), duration];
  for (let i = 1; i < changes.length; i++) {
    const end = changes[i] ?? 0;
    const gap = end - (changes[i - 1] ?? 0);
    if (first && i === 1 && gap > 2.4) warn(`The opening waits ${gap.toFixed(1)}s for its first action`);
    else if (last && i === changes.length - 1 && gap > 4.2) warn('The final hold exceeds four seconds');
    else if (!last && gap > 5) warn(`Check the ${gap.toFixed(1)}s hold ending at ${end}s`);
  }
  if (last) return;
  if (calm && shots.some((shot, i) => (shots[i + 1]?.t ?? duration) - shot.t > 6)) warn('Consider a detail shot during the long hold');
  const scales = shots.map((s) => s.z);
  if (!calm && duration > 5 && Math.max(...scales) < 1.7 * Math.min(...scales)) warn('Try a closer shot for the main action');
}

/** State is private to the playing film. The score runs after all the scenes have measured their actions. */
export function moves() {
  const history = new Map<string, RecordScene>();
  return {
    E,
    run,
    scene(id: string, sheet: MoveScene = {}) {
      let current: RecordScene | undefined;
      return {
        async init(kit: Kit) {
          current = await mount(kit, id, sheet, history);
          history.set(id, current);
        },
        render(t: number) {
          current?.render(t);
        },
      };
    },
    sound(id: string, n: Trigger, at: (t: number) => number, options: Accent = {}) {
      const scene = history.get(id);
      if (scene) accents(scene.cues, n, at, options);
    },
  };
}
