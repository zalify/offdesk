import { isPlainObject, type CardBook } from '@openartifactsai/motion-core';
import { rng } from '../kit/random.ts';

const sheet = `
.look{position:absolute;inset:0;isolation:isolate;color:var(--c-ink);font-family:var(--f-body);font-size:36px;line-height:1.2}
.look :where(*){box-sizing:border-box;margin:0}
.look .fr,.look .fr-ground,.look .fr-over{position:absolute;inset:0;overflow:hidden}
.look .fr{background:var(--c-bg)}
.look .fr-ground,.look .fr-over{pointer-events:none}
.look .fr-safe{position:absolute;inset:105px 138px;display:flex;flex-flow:column;gap:36px;justify-content:center}
.look .tx{max-width:100%;text-wrap:balance;overflow-wrap:anywhere;white-space:pre-line;min-width:0;line-height:1.18}
.look .hl{color:var(--c-a1);font-style:inherit}
.look .fr-mark{display:block;max-width:300px;height:98px;object-fit:contain;align-self:flex-start}
.look .tx-head,.look .tx-value,.look .tx-quote,.look .tx-wordmark{font-family:var(--f-head);font-weight:800;letter-spacing:-.045em;line-height:1.04}
.look .tx-head{font-size:114px}
.look .fr-title .tx-head,.look .fr-end .tx-head{font-size:156px}
.look .fr-statement .tx-head{font-size:148px}
.look .tx-sub,.look .tx-note{font-size:48px;max-width:1330px;color:var(--c-muted);line-height:1.32}
.look .tx-kicker,.look .tx-before,.look .tx-url{font:500 30px/1.2 var(--f-mono);letter-spacing:.055em;text-transform:uppercase;color:var(--c-a1)}
.look .fr-top{display:grid;gap:23px;flex:none}
.look .pts{padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:35px 66px;list-style:none}
.look .pt{display:flex;align-items:baseline;gap:26px;padding:28px 0;border-top:2px solid var(--c-line)}
.look .pt-n{font:500 32px/1 var(--f-mono);color:var(--c-a1)}
.look .pt-tx{display:grid;min-width:0;gap:11px}
.look .tx-item{font:750 50px/1.15 var(--f-head)}
.look .tx-itemnote,.look .tx-role{font-size:35px;color:var(--c-muted)}
.look .st{display:flex;align-items:center;gap:56px}
.look .tx-value{color:var(--c-a1);font-size:260px;max-width:70%;white-space:nowrap}
.look .st-tx,.look .q-by>div{display:grid;gap:13px}
.look .tx-label{font-weight:650;font-size:68px}
.look .tx-quote{font-size:101px;line-height:1.14;letter-spacing:-.03em}
.look .q-mark{font:190px/.6 var(--f-alt);color:var(--c-a1);height:68px}
.look .q-mark:after{content:'\u201c'}
.look .q-by,.look .e-act,.look .e-brand{display:flex;gap:35px;align-items:center}
.look .q-face{height:116px;width:116px;object-fit:cover;border-radius:50%}
.look .tx-name{font-size:44px}
.look .tx-cta{font-size:44px;border-radius:64px;padding:24px 46px;color:var(--c-on-a1);background:var(--c-a1)}
.look .tx-wordmark{font-size:58px}
.look .fr-screen .fr-safe{flex-direction:row;gap:80px;align-items:center}
.look .fr-screen .fr-top{width:35%;flex-shrink:1}
.look .fr-screen .tx-head{font-size:88px}
.look .fr-screen .tx-sub{font-size:38px}
.look .app-wrap{position:relative;flex:1;min-width:0;max-width:1510px}
.look .app{height:680px;background:var(--c-surface);border:2px solid var(--c-line);border-radius:var(--window-corner,25px);overflow:hidden;box-shadow:0 35px 80px #10152426}
.look .app-bar{height:64px;display:flex;gap:13px;align-items:center;padding:0 24px;border-bottom:2px solid var(--c-line)}
.look .app-bar i{display:block;width:15px;height:15px;background:var(--c-line);border-radius:50%}
.look .tx-address{font:500 20px/1 var(--f-mono);margin:auto;color:var(--c-muted)}
.look .app-body{position:relative;height:calc(100% - 64px)}
.look .app-shot,.look .app-html{width:100%;height:100%;object-fit:cover;object-position:top left}
.look .app-html{display:flex;font-size:24px}
.look .app-side{width:22%;background:var(--c-line);padding:28px 18px;display:flex;flex-direction:column;gap:14px}
.look .app-nav{display:flex;gap:12px;align-items:center;padding:12px 9px;font-size:19px}
.look .app-nav.is-on{background:var(--c-surface);border-radius:12px}
.look .app-ico{width:18px;height:18px;background:var(--c-a1);border-radius:5px}
.look .app-main{flex:1;min-width:0;padding:32px;display:flex;flex-direction:column;gap:30px}
.look .tx-view,.look .tx-alert,.look .tx-charttitle{font-size:28px;font-weight:700}
.look .app-row,.look .app-metrics,.look .app-kpis,.look .app-header{display:flex;align-items:center;justify-content:space-between;gap:20px}
.look .app-kpi,.look .app-card{position:relative;border:2px solid var(--c-line);padding:22px;flex:1;border-radius:14px}
.look .tx-kpi{font-size:40px;font-weight:750}
.look .tx-kpilabel,.look .tx-range{font-size:20px;color:var(--c-muted)}
.look .ch-svg{width:100%;height:100%;overflow:visible}
.look .ch-band{fill:var(--c-a2);opacity:.22}.look .ch-line{stroke:var(--c-a1);stroke-width:5;fill:none}
.look .ch-dot{width:22px;height:22px;border-radius:50%;background:white;border:6px solid var(--c-a1);position:absolute;transform:translate(-50%,-50%)}
.look .app-chart{height:194px;position:relative}
.look [data-pop]{position:absolute;z-index:2}
.look .app-alert{bottom:-60px;right:10%;width:480px;padding:28px;background:var(--c-surface);border:2px solid var(--c-line);border-radius:22px;box-shadow:0 16px 40px #0002;font-size:20px}
.look .tx-action{color:var(--c-a1);font-weight:700}
.look-sketch .tx-head{font-weight:600;letter-spacing:-.035em}
.look-sketch .app,.look-sketch .tx-cta{border:var(--pen) solid var(--c-ink);border-radius:13px 41px 25px 17px;box-shadow:11px 12px var(--c-ink)}
.look-sketch .pt{border-top:var(--pen) dashed var(--c-ink)}
.look-sketch .hl{color:inherit;background:linear-gradient(transparent 62%,var(--c-a2) 62% 90%,transparent 90%)}
.look-sketch[data-k-stress=circle] .hl{outline:var(--pen) solid var(--c-a1);border-radius:50%}
.look[data-k-stress=underline] .hl,.look[data-k-emphasis=line] .hl{background:none;text-decoration:underline;text-decoration-color:var(--c-a1);text-decoration-thickness:.075em;text-underline-offset:.06em}
.look[data-k-paper=board] .fr,.look[data-k-backdrop=dark] .fr{background:var(--c-ink);color:var(--c-bg)}
.look[data-k-paper=board] :is(.tx-sub,.tx-note,.tx-kicker){color:var(--c-bg)}
.look-editorial .fr-safe{padding:55px 0;border-block:3px solid currentColor}
.look-editorial[data-k-rules=double] .fr-safe{border-block:10px double}
.look-editorial[data-k-rules=bold] .fr-safe{border-block:16px solid}
.look-editorial :is(.fr-title,.fr-end) .fr-safe{border:none}
.look-editorial[data-k-cover=color] :is(.fr-title,.fr-end){background:var(--c-a1);color:var(--c-on-a1)}
.look-editorial[data-k-cover=ink] :is(.fr-title,.fr-end){background:var(--c-ink);color:var(--c-bg)}
.look-editorial:not([data-k-cover=paper]) :is(.fr-title,.fr-end) .tx{color:inherit}
.look-editorial[data-k-stress=italic] .hl{font-style:italic;color:inherit}
.look-editorial[data-k-stress=marker] .hl{background:var(--c-a3);color:var(--c-on-a3)}
.look-editorial .tx-head,.look-editorial .tx-quote{font-weight:550}
.look-bold :is(.fr-title,.fr-statement,.fr-end) .fr-safe{width:47%}
.look-bold[data-k-side=left] :is(.fr-title,.fr-statement,.fr-end) .fr-safe{left:auto}
.look-bold .tx-head{font-weight:900;text-transform:uppercase;letter-spacing:-.036em;line-height:.97;word-spacing:.08em}
.look-bold .pt{border:0;background:var(--c-surface);padding:46px}
.look-bold .tx-cta{border-radius:0}
.look-midnight .fr{background:color-mix(in srgb,var(--c-bg) 45%,#000)}
.look-midnight :is(.fr-title,.fr-stat) .fr-safe{justify-content:flex-end;gap:30px}
.look-midnight .fr-title .fr-mark{position:absolute;top:0;height:58px;max-width:162px}
.look-midnight .fr-title .tx-kicker{position:absolute;top:9px;max-width:80%}
.look-midnight .fr-mark+.tx-kicker{left:196px}
.look-midnight .tx-kicker{color:var(--c-ink);letter-spacing:.11em}
.look-midnight .tx-kicker:before{content:'';display:inline-block;width:16px;height:16px;border-radius:50%;margin-right:22px;background:var(--c-a1);box-shadow:0 0 24px var(--c-a1)}
.look-midnight .fr-title .tx-head{max-width:58%;font-size:220px;letter-spacing:-.06em;line-height:1}
.look-midnight .fr-statement .tx-head{max-width:87%;font-size:156px;white-space:normal}
.look-midnight .tx-quote{max-width:85%}
.look-midnight .st{flex-direction:column;align-items:flex-start;gap:74px}
.look-midnight .tx-value{font-size:360px;text-shadow:0 0 48px var(--c-a2);mask-image:radial-gradient(circle,#000 60%,transparent 67%);mask-size:24px 24px}
.look-midnight .tx-sub,.look-midnight .tx-note{color:color-mix(in srgb,var(--c-ink) 76%,var(--c-bg));font-size:40px}
.look-midnight .hl{text-shadow:0 .08em .45em var(--c-a2)}
.look-midnight .fr-title .fr-safe:has(.tx-kicker,.fr-mark){padding-top:88px}
.look-midnight .pt{background:color-mix(in srgb,var(--c-bg) 85%,transparent);padding-inline:24px}
.look-bubbles .tx-head{letter-spacing:-.055em}
.look-bubbles[data-k-ground=light] .fr{background:var(--c-bg);color:var(--c-ink)}
.look-bubbles .pt{border:0;background:color-mix(in srgb,var(--c-surface) 84%,transparent);border-radius:60px;padding:36px 48px}
.look-bubbles .pt-n{display:grid;place-items:center;background:var(--c-a1);color:var(--c-on-a1);width:64px;height:64px;border-radius:50%;flex-shrink:0}
.look-showcase :is(.fr-title,.fr-end) .fr-safe{align-items:center;text-align:center}
.look-showcase :is(.fr-title,.fr-end) .fr-mark{align-self:center}
.look-showcase[data-k-emphasis=chip] .hl{padding:0 .09em .02em;color:var(--c-on-a1);background:var(--c-a1);border-radius:.15em}
.look-showcase[data-k-backdrop=color] .fr{background:var(--c-a3);color:var(--c-on-a3)}
.look-showcase .app{box-shadow:0 32px 70px rgba(12,25,29,var(--window-shadow))}
`;

const property =
  /^(?:color|background(?:-color)?|font-(?:weight|style|size|family)|line-height|letter-spacing|text-(?:align|transform|decoration|shadow)|display|box-shadow|opacity|gap|(?:min-|max-)?(?:height|width)|border(?:-[\w-]+)?|margin(?:-[a-z]+)?|padding(?:-[a-z]+)?|align-items|justify-content|flex(?:-direction)?|grid-template-columns|transform(?:-origin)?|order|inset|top|left|right|bottom|fill|stroke(?:-width)?|object-fit|white-space|position)$/;

// Every branch starts at this film. Neither selectors nor values can name external resources.
export function scopedCardStyle(css: unknown): string {
  if (typeof css !== 'string' || css.length > 24000) return '';
  const rules: string[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]!.split(',').map((s) => s.trim());
    if (!selectors.every((s) => /^&(?:[ .#:\w\[\]="'()-]+)?$/.test(s) && !s.includes(':has('))) continue;
    const declarations = match[2]!.split(';').filter((declaration) => {
      const mark = declaration.indexOf(':');
      const value = declaration.slice(mark + 1);
      return (
        mark > 0 &&
        property.test(declaration.slice(0, mark).trim()) &&
        /^[A-Za-z0-9.,%()#\s_+*/-]+$/.test(value) &&
        !/(?:url|attr|image|element|paint|expression|fixed|sticky|\/\*)/i.test(value)
      );
    });
    if (declarations.length)
      rules.push(selectors.map((s) => '.look[data-cards]' + s.slice(1)).join(',') + '{' + declarations.join(';') + '}');
  }
  return rules.join('\n');
}

export function themeCss(book: CardBook): string {
  return sheet.replaceAll('.look', '[data-cards].look') + scopedCardStyle(book.design?.css);
}

export function paper(book: CardBook, ground: HTMLElement, index: number): void {
  const v = book.values;
  const sequence = rng(1503 * (1 + index) + 7919 * Number(v.seed ?? 0));
  const background = (value: string) => {
    ground.style.background = value;
  };
  const dots = 'radial-gradient(var(--c-line) 1.6px,transparent 2px) 0 0 / 32px 32px';
  const square =
    'linear-gradient(90deg,var(--c-line) 1px,transparent 1px) 0 0 / 68px 68px,linear-gradient(var(--c-line) 1px,transparent 1px) 0 0 / 68px 68px';
  ground.removeAttribute('style');
  ground.replaceChildren();
  if (book.id === 'sketch') {
    if (v.paper === 'dots' || v.paper === 'squared') background(v.paper === 'dots' ? dots : square);
    const flourish = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    flourish.setAttribute('width', '1920');
    flourish.setAttribute('height', '1080');
    const wobble = Number(v.wobble) / 5;
    const line = document.createElementNS(flourish.namespaceURI, 'path');
    const strokes = ['M135 975'];
    const count = v.fill === 'wash' ? 1 : v.fill === 'scribble' ? 24 : 11;
    for (let k = 0; k < count && v.fill !== 'none'; k++) {
      strokes.push(`M${130 + k * 38} ${952 + sequence() * wobble}l-20 32`);
    }
    strokes.push(`M1360 ${99 + sequence() * wobble}q150 ${-50 + sequence() * wobble} 396 3m-50 -34l56 36 -52 30`);
    line.setAttribute('d', strokes.join(' '));
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', 'var(--c-a1)');
    line.setAttribute('stroke-width', String(v.weight));
    line.setAttribute('stroke-linecap', 'round');
    flourish.append(line);
    ground.append(flourish);
  }
  if (book.id === 'bold') {
    if (v.grid) background(square);
    const cover = ['title', 'end', 'statement'].includes(book.frames[index]!.layout);
    const count = v.shape === 'circle' ? 1 : 4;
    for (let k = 0; k < count; k++) {
      const shape = document.createElement('i');
      const bars = v.shape === 'bars';
      const size = ((cover ? 720 : 350) * Number(v.size)) / 100;
      const side = v.side === 'left' ? 'left' : 'right';
      const color = v.color === 'calm' ? 'a1' : ['a1', 'a2', 'a3', 'ink'][(k + index) % 4];
      const diameter = size * (bars ? 0.18 : 1 - k * 0.21);
      shape.style.cssText = `position:absolute;width:${diameter}px;height:${bars ? size : diameter}px;${side}:${(cover ? 60 : -90) + (bars ? k * 0.23 : k * 0.105) * size}px;top:${(cover ? 540 : 30) - (bars ? size : diameter) / 2}px;background:var(--c-${color});border-radius:${bars ? '0' : v.shape === 'quarter' ? '100% 0 0 0' : '50%'};opacity:${cover ? 1 : 0.18}`;
      ground.append(shape);
    }
  }
  if (book.id === 'midnight') {
    // A perforated sheet reveals the edges of nested ellipses. Vary the curve with the frame and light.
    const beam = document.createElement('div');
    const cover = book.frames[index]?.layout === 'title';
    const angle = ((Number(v.light) - 135) * Math.PI) / 180;
    const reach = (cover ? 133 : 93) + (sequence() - 0.5) * 10 + 18 * Math.sin(angle);
    const tilt = (cover ? 132 : 173) + 28 * Math.cos(angle);
    const spread = Number(v.waves) / 7;
    const origin = cover ? '0% -8%' : '34% 25%';
    const ring = (offset: number, width: number, color: string) => {
      const radius = 70 - offset;
      return `radial-gradient(ellipse ${reach}% ${tilt}% at ${origin},transparent ${radius - width}%,var(--c-${color}) ${radius}%,transparent ${radius + width * 0.45}%)`;
    };
    const layers = [ring(0, 5, 'a1'), ring(spread, 3, 'a2'), ring(spread * 2, 2, 'a3')];
    background(dots);
    ground.style.maskImage = 'linear-gradient(90deg,rgba(0,0,0,.18) 30%,#000 78%)';
    const grid =
      v.grid === 'pixels'
        ? 'linear-gradient(to right,transparent 25%,#000 25% 75%,transparent 75%),linear-gradient(to bottom,transparent 25%,#000 25% 75%,transparent 75%)'
        : 'radial-gradient(circle,#000 3.5px,transparent 4.5px)';
    const mask =
      v.grid === 'plus'
        ? 'linear-gradient(90deg,transparent 44%,#000 44% 56%,transparent 56%),linear-gradient(transparent 44%,#000 44% 56%,transparent 56%)'
        : grid;
    beam.style.cssText = `position:absolute;inset:0;background:${layers.join(',')};opacity:${Number(v.glow) / 100};mask-image:${mask};mask-size:22px 22px`;
    if (v.grid === 'pixels') beam.style.maskComposite = 'intersect';
    ground.append(beam);
  }
  if (book.id === 'bubbles') {
    for (let k = 0; k < Number(v.count); k++) {
      const ball = document.createElement('div');
      const d = ((300 + 470 * sequence()) * Number(v.size)) / 100;
      const angle = Math.PI * (Number(v.angle) / 180 + (k * 2) / Number(v.count));
      ball.style.cssText = `position:absolute;border-radius:50%;width:${d}px;height:${d}px;left:${960 + Math.cos(angle) * 910 - d / 2}px;top:${540 + Math.sin(angle) * 520 - d / 2}px;background:linear-gradient(${v.angle}deg,var(--c-a${1 + (k % 3)}),transparent);opacity:${1 - Number(v.fade) / 150}`;
      ground.append(ball);
    }
  }
  if (book.id === 'showcase' && v.backdrop === 'tint')
    background(`linear-gradient(${v.fade}deg,transparent,color-mix(in srgb,var(--c-a2) 29%,transparent))`);
}

export function fitRules(book: CardBook, role: string, layout: string): Record<string, unknown> {
  const rules = book.design?.fit;
  if (isPlainObject(rules)) {
    const entry = rules[layout + '.' + role] ?? rules[role];
    if (isPlainObject(entry)) return entry;
  }
  return {};
}
