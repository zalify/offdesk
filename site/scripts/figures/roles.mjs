// How each built-in role is drawn on the site: a shape, a colour and a face from the app's own
// Agent figures. The shapes follow `BLOUB_SHAPES` in packages/app/lib/agentAvatarSets.ts; the
// colours and faces are picked so that no two of the twenty look alike.
// After a change: node site/scripts/figures/render.mjs, then node site/scripts/shots/capture.mjs
export const ROLE_FIGURES = {
  product: { shape: "squircle", color: "purple", expression: "natural" },
  dev: { shape: "cloud", color: "blue", expression: "natural" },
  design: { shape: "flower", color: "amber", expression: "smile" },
  growth: { shape: "spark", color: "red", expression: "natural" },
  support: { shape: "capsule", color: "pink", expression: "smile" },
  writing: { shape: "droplet", color: "turquoise", expression: "focus" },
  data: { shape: "hexagon", color: "green", expression: "natural" },
  qa: { shape: "octopus", color: "orange", expression: "curious" },
  ops: { shape: "octopus", color: "brown", expression: "focus" },
  security: { shape: "hexagon", color: "red", expression: "focus" },
  finance: { shape: "diamond", color: "green", expression: "smile" },
  legal: { shape: "diamond", color: "blue", expression: "natural" },
  translate: { shape: "droplet", color: "pink", expression: "natural" },
  research: { shape: "ghost", color: "purple", expression: "curious" },
  schedule: { shape: "circle", color: "amber", expression: "natural" },
  hr: { shape: "capsule", color: "turquoise", expression: "smile" },
  sales: { shape: "spark", color: "orange", expression: "smile" },
  marketing: { shape: "flower", color: "pink", expression: "natural" },
  night: { shape: "ghost", color: "blue", expression: "drowsy" },
  intern: { shape: "circle", color: "green", expression: "surprise" },
};
