// The 20 built-in Agent portraits ("desk stand-ins"): one dark figure behind a desk line,
// told apart by the prop on its head and its background color. Generated from the design
// set; edit the SVG there and regenerate rather than hand-editing the markup here.

export interface AgentAvatarDef {
  id: string;
  labelZh: string;
  labelEn: string;
  /** Lower-case fragments of a name or role that pick this portrait automatically. */
  keywords: readonly string[];
  /** Default background fill hex for this portrait (used in galleries & website). */
  bg: string;
  /** Foreground SVG markup drawn on top of the 64x64 background rect. */
  body: string;
  /** A data: URI of the 64x64 SVG with its default background, ready for an <img>. */
  src: string;
}

/**
 * Curated high-contrast pastel-pop background palette for Agent portraits.
 * Every color pairs cleanly with the `#111113` figure and `#FFFFFF` prop/eyes.
 */
export const AGENT_AVATAR_BG_COLORS: readonly string[] = [
  "#6EE7B7",
  "#FFD84D",
  "#FFA3A8",
  "#7DD3FC",
  "#C4B5FD",
  "#FDBA74",
  "#67E8F9",
  "#BEF264",
  "#F9A8D4",
  "#818CF8",
  "#F2D3B3",
  "#5EEAD4",
];

const svg = (bg: string, body: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${bg}"/>${body}</svg>`,
  )}`;

function defineAvatar(spec: {
  id: string;
  labelZh: string;
  labelEn: string;
  keywords: readonly string[];
  bg: string;
  body: string;
}): AgentAvatarDef {
  return {
    ...spec,
    src: svg(spec.bg, spec.body),
  };
}

export const AGENT_AVATARS: readonly AgentAvatarDef[] = [
  defineAvatar({
    id: "product",
    labelZh: "产品",
    labelEn: "Product",
    keywords: ["产品", "pm", "product", "需求", "规划"],
    bg: "#FFD84D",
    body: `<path d="M29 23V7" stroke="#111113" stroke-width="4" stroke-linecap="round"/><path d="M29 7l20 5.5L29 18z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><circle cx="25" cy="36" r="5.5" fill="#FFFFFF"/><circle cx="39" cy="36" r="5.5" fill="#FFFFFF"/><circle cx="27" cy="36" r="2.6" fill="#111113"/><circle cx="41" cy="36" r="2.6" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "dev",
    labelZh: "开发",
    labelEn: "Engineering",
    keywords: ["开发", "工程", "程序", "代码", "dev", "engineer", "eng", "coder", "code", "前端", "后端", "全栈"],
    bg: "#6EE7B7",
    body: `<path d="M13 36v-3a19 19 0 0 1 38 0v3" fill="none" stroke="#111113" stroke-width="4.5" stroke-linecap="round"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><rect x="7" y="30" width="10" height="15" rx="5" fill="#FFFFFF" stroke="#111113" stroke-width="3.5"/><rect x="47" y="30" width="10" height="15" rx="5" fill="#FFFFFF" stroke="#111113" stroke-width="3.5"/><circle cx="25" cy="37" r="5.5" fill="#FFFFFF"/><circle cx="39" cy="37" r="5.5" fill="#FFFFFF"/><circle cx="25" cy="38" r="2.6" fill="#111113"/><circle cx="39" cy="38" r="2.6" fill="#111113"/><rect x="18" y="30" width="28" height="5.5" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "design",
    labelZh: "设计",
    labelEn: "Design",
    keywords: ["设计", "design", "ui", "ux", "画", "美术"],
    bg: "#FFA3A8",
    body: `<path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><path d="M26 11l-1.5-4.5" stroke="#111113" stroke-width="4" stroke-linecap="round"/><ellipse cx="28" cy="18" rx="17" ry="7.5" transform="rotate(-14 28 18)" fill="#FFFFFF" stroke="#111113" stroke-width="3.5"/><circle cx="25" cy="36" r="5.8" fill="#FFFFFF"/><circle cx="26.5" cy="35.5" r="2.7" fill="#111113"/><path d="M35 37a4.5 4.5 0 0 1 8.5 0" fill="none" stroke="#FFFFFF" stroke-width="3.5" stroke-linecap="round"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "growth",
    labelZh: "增长",
    labelEn: "Growth",
    keywords: ["增长", "growth", "seo", "投放", "广告", "ads"],
    bg: "#7DD3FC",
    body: `<path d="M32 5l13 12h-8v8H27v-8h-8z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><circle cx="25" cy="36" r="5.6" fill="#FFFFFF"/><circle cx="39" cy="36" r="5.6" fill="#FFFFFF"/><circle cx="27" cy="34" r="2.6" fill="#111113"/><circle cx="41" cy="34" r="2.6" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "support",
    labelZh: "客服",
    labelEn: "Support",
    keywords: ["客服", "support", "售后", "服务", "help"],
    bg: "#C4B5FD",
    body: `<path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><path d="M24 5h18a7 7 0 0 1 0 14h-6l-6 5v-5h-6a7 7 0 0 1 0-14z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><path d="M20 37a5 5 0 0 1 10 0M34 37a5 5 0 0 1 10 0" fill="none" stroke="#FFFFFF" stroke-width="3.8" stroke-linecap="round"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "writing",
    labelZh: "写作",
    labelEn: "Writing",
    keywords: ["写作", "文案", "编辑", "writer", "writing", "copy", "内容", "content", "博客", "blog"],
    bg: "#F2D3B3",
    body: `<path d="M32 4l11 12-4 8H25l-4-8z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><path d="M32 4v10" stroke="#111113" stroke-width="3" stroke-linecap="round"/><circle cx="32" cy="15" r="2.4" fill="#111113"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><circle cx="25" cy="36" r="5.5" fill="#FFFFFF"/><circle cx="39" cy="36" r="5.5" fill="#FFFFFF"/><circle cx="26.5" cy="38.5" r="2.6" fill="#111113"/><circle cx="40.5" cy="38.5" r="2.6" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "data",
    labelZh: "数据",
    labelEn: "Data",
    keywords: ["数据", "分析", "data", "analyst", "analytics", "报表", "bi"],
    bg: "#67E8F9",
    body: `<rect x="18.5" y="15" width="9" height="15" rx="1.5" fill="#FFFFFF" stroke="#111113" stroke-width="3.5"/><rect x="27.5" y="10" width="9" height="16" rx="1.5" fill="#FFFFFF" stroke="#111113" stroke-width="3.5"/><rect x="36.5" y="5" width="9" height="25" rx="1.5" fill="#FFFFFF" stroke="#111113" stroke-width="3.5"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><circle cx="25" cy="36" r="5.5" fill="#FFFFFF"/><circle cx="39" cy="36" r="5.5" fill="#FFFFFF"/><circle cx="26.5" cy="36" r="2.6" fill="#111113"/><circle cx="40.5" cy="36.5" r="2.6" fill="#111113"/><rect x="33" y="30" width="12" height="4.5" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "qa",
    labelZh: "测试",
    labelEn: "QA",
    keywords: ["测试", "qa", "test", "质量", "review", "审查"],
    bg: "#BEF264",
    body: `<path d="M35 11.7l11-5" stroke="#111113" stroke-width="4.5" stroke-linecap="round"/><circle cx="28" cy="15" r="8.5" fill="#FFFFFF" stroke="#111113" stroke-width="3.5"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><circle cx="25" cy="36" r="6.2" fill="#FFFFFF"/><circle cx="39" cy="36.5" r="4.2" fill="#FFFFFF"/><circle cx="26" cy="35.5" r="2.8" fill="#111113"/><circle cx="39.5" cy="36" r="2.1" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "ops",
    labelZh: "运维",
    labelEn: "Operations",
    keywords: ["运维", "devops", "sre", "部署", "deploy", "infra", "ops"],
    bg: "#5EEAD4",
    body: `<path d="M27 25v-4.5a10.5 10.5 0 0 1-3.5-15.5h4v7.5h9V5h4a10.5 10.5 0 0 1-3.5 15.5V25z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><circle cx="25" cy="36" r="5.5" fill="#FFFFFF"/><circle cx="39" cy="36" r="5.5" fill="#FFFFFF"/><circle cx="25" cy="36" r="2.6" fill="#111113"/><circle cx="39" cy="36" r="2.6" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "security",
    labelZh: "安全",
    labelEn: "Security",
    keywords: ["安全", "security", "合规", "风控", "audit"],
    bg: "#93C5FD",
    body: `<path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><path d="M32 4l13 4v7c0 6-5.5 9.5-13 11.5C24.5 24.5 19 21 19 15V8z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><circle cx="32" cy="13.5" r="2.6" fill="#111113"/><path d="M32 15v4.5" stroke="#111113" stroke-width="3.2" stroke-linecap="round"/><circle cx="25" cy="37" r="5.5" fill="#FFFFFF"/><circle cx="39" cy="37" r="5.5" fill="#FFFFFF"/><circle cx="24" cy="38" r="2.5" fill="#111113"/><circle cx="38" cy="38" r="2.5" fill="#111113"/><path d="M19 30h26v1.5l-13 4.5-13-4.5z" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "finance",
    labelZh: "财务",
    labelEn: "Finance",
    keywords: ["财务", "finance", "会计", "账", "预算", "billing"],
    bg: "#E9ED6B",
    body: `<circle cx="32" cy="13.5" r="9.5" fill="#FFFFFF" stroke="#111113" stroke-width="3.5"/><rect x="29" y="10.5" width="6" height="6" rx="1" fill="#111113"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><circle cx="25" cy="36" r="5.5" fill="#FFFFFF"/><circle cx="39" cy="36" r="5.5" fill="#FFFFFF"/><circle cx="23" cy="35.5" r="2.6" fill="#111113"/><circle cx="37" cy="35.5" r="2.6" fill="#111113"/><rect x="18" y="39.2" width="28" height="3.5" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "legal",
    labelZh: "法务",
    labelEn: "Legal",
    keywords: ["法务", "legal", "合同", "律"],
    bg: "#CBD5E1",
    body: `<path d="M32 23V8M15 8h34M15 8v8M49 8v8" stroke="#111113" stroke-width="3.5" stroke-linecap="round"/><path d="M8 16h14a7 7 0 0 1-14 0zM42 16h14a7 7 0 0 1-14 0z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><circle cx="25" cy="37" r="5.5" fill="#FFFFFF"/><circle cx="39" cy="37" r="5.5" fill="#FFFFFF"/><circle cx="25" cy="37.5" r="2.5" fill="#111113"/><circle cx="39" cy="37.5" r="2.5" fill="#111113"/><rect x="19" y="30" width="26" height="4.2" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "translate",
    labelZh: "翻译",
    labelEn: "Translation",
    keywords: ["翻译", "translat", "本地化", "locali", "i18n"],
    bg: "#F0ABFC",
    body: `<circle cx="32" cy="14" r="9.8" fill="#FFFFFF" stroke="#111113" stroke-width="3.5"/><ellipse cx="32" cy="14" rx="4.8" ry="9.8" fill="none" stroke="#111113" stroke-width="3"/><path d="M22.2 14h19.6" stroke="#111113" stroke-width="3"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><circle cx="25" cy="36" r="5.6" fill="#FFFFFF"/><circle cx="39" cy="36" r="5.6" fill="#FFFFFF"/><circle cx="23" cy="34.5" r="2.6" fill="#111113"/><circle cx="37" cy="34.5" r="2.6" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "research",
    labelZh: "研究",
    labelEn: "Research",
    keywords: ["研究", "调研", "research", "学术", "论文"],
    bg: "#A8DADC",
    body: `<path d="M21 16h22v10H21z" fill="#111113"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><path d="M50 13.5v10" stroke="#111113" stroke-width="3.5" stroke-linecap="round"/><circle cx="50" cy="25" r="3" fill="#FFFFFF" stroke="#111113" stroke-width="3"/><path d="M32 6l19 7.5L32 21 13 13.5z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><circle cx="25" cy="36" r="5.6" fill="#FFFFFF"/><circle cx="39" cy="36" r="5.6" fill="#FFFFFF"/><circle cx="25" cy="33.5" r="2.6" fill="#111113"/><circle cx="39" cy="33.5" r="2.6" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "schedule",
    labelZh: "日程",
    labelEn: "Scheduling",
    keywords: ["日程", "日历", "calendar", "schedul", "秘书", "assistant", "行政"],
    bg: "#FF9478",
    body: `<circle cx="22.5" cy="8" r="4.5" fill="#FFFFFF" stroke="#111113" stroke-width="3.5"/><circle cx="41.5" cy="8" r="4.5" fill="#FFFFFF" stroke="#111113" stroke-width="3.5"/><circle cx="32" cy="15" r="9.5" fill="#FFFFFF" stroke="#111113" stroke-width="3.5"/><path d="M32 10.2V15h4.5" fill="none" stroke="#111113" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><circle cx="25" cy="36" r="6" fill="#FFFFFF"/><circle cx="39" cy="36" r="6" fill="#FFFFFF"/><circle cx="25" cy="36" r="2.1" fill="#111113"/><circle cx="39" cy="36" r="2.1" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "hr",
    labelZh: "人事",
    labelEn: "People",
    keywords: ["人事", "hr", "招聘", "recruit", "people", "培训"],
    bg: "#F9A8D4",
    body: `<path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><path d="M32 24C23 18.5 19 14.5 19 10c0-3.6 2.8-6 6.2-6 2.7 0 5 1.5 6.8 4 1.8-2.5 4.1-4 6.8-4C42.2 4 45 6.4 45 10c0 4.5-4 8.5-13 14z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><path d="M20.5 38l4.5-4.5 4.5 4.5M34.5 38l4.5-4.5 4.5 4.5" fill="none" stroke="#FFFFFF" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "sales",
    labelZh: "销售",
    labelEn: "Sales",
    keywords: ["销售", "sales", "商务", "bd", "客户成功"],
    bg: "#FDBA74",
    body: `<path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><path d="M20 24.5L16 9l9.5 6L32 5l6.5 10L48 9l-4 15.5Q32 21 20 24.5z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><circle cx="25" cy="36.5" r="5.5" fill="#FFFFFF"/><circle cx="39" cy="36.5" r="5.5" fill="#FFFFFF"/><circle cx="27.5" cy="37" r="2.6" fill="#111113"/><circle cx="41.5" cy="37" r="2.6" fill="#111113"/><path d="M19 30h26v4.5L19 31.8z" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "marketing",
    labelZh: "运营",
    labelEn: "Marketing",
    keywords: ["运营", "营销", "市场", "marketing", "社媒", "social", "推广", "品牌"],
    bg: "#FF7EB6",
    body: `<path d="M24 18l2 6" stroke="#111113" stroke-width="4.5" stroke-linecap="round"/><path d="M18 10L42 5v17L18 17z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><path d="M48 9.5a6.5 6.5 0 0 1 0 8" fill="none" stroke="#111113" stroke-width="3.5" stroke-linecap="round"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><path d="M20.5 37a4.5 4.5 0 0 1 8.5 0" fill="none" stroke="#FFFFFF" stroke-width="3.5" stroke-linecap="round"/><circle cx="39" cy="36" r="5.8" fill="#FFFFFF"/><circle cx="41" cy="35.5" r="2.7" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "night",
    labelZh: "夜班",
    labelEn: "Night shift",
    keywords: ["夜班", "巡检", "值班", "night", "monitor", "监控", "on-call", "oncall"],
    bg: "#818CF8",
    body: `<path d="M33.5 4.3a9.5 9.5 0 1 0 6.8 11.2 6.8 6.8 0 0 1-6.8-11.2z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><circle cx="43" cy="8" r="2.8" fill="#FFFFFF" stroke="#111113" stroke-width="3"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><circle cx="25" cy="37" r="5.5" fill="#FFFFFF"/><circle cx="39" cy="37" r="5.5" fill="#FFFFFF"/><circle cx="25" cy="39.2" r="2.4" fill="#111113"/><circle cx="39" cy="39.2" r="2.4" fill="#111113"/><rect x="19" y="30" width="26" height="7.5" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
  defineAvatar({
    id: "intern",
    labelZh: "实习",
    labelEn: "Intern",
    keywords: ["实习", "intern", "新人", "助理", "junior"],
    bg: "#86EFAC",
    body: `<path d="M32 23V14" stroke="#111113" stroke-width="4" stroke-linecap="round"/><path d="M32 15C30 7 22 4 16 7c2 8 10 10 16 8zM32 15C34 7 42 4 48 7c-2 8-10 10-16 8z" fill="#FFFFFF" stroke="#111113" stroke-width="3.5" stroke-linejoin="round"/><path d="M16 44V37a16 16 0 0 1 32 0v7a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z" fill="#111113"/><circle cx="25" cy="36" r="6" fill="#FFFFFF"/><circle cx="39" cy="36" r="6" fill="#FFFFFF"/><circle cx="26" cy="35" r="3.1" fill="#111113"/><circle cx="38" cy="35" r="3.1" fill="#111113"/><rect x="12" y="52" width="40" height="6" rx="3" fill="#111113"/>`,
  }),
];

const BY_ID = new Map(AGENT_AVATARS.map((avatar) => [avatar.id, avatar]));
const BG_CACHE = new Map<string, string>();
const ANIMATED_PARTS_CACHE = new Map<string, AnimatedAgentAvatarParts>();
const VALID_HEX_RE = /^#[0-9A-Fa-f]{6}$/;

const DESK_RECT_RE =
  /<rect\s+x="12"\s+y="52"\s+width="40"\s+height="6"\s+rx="3"\s+fill="#111113"\s*\/>/;
const EYE_SCLERA_RE =
  /<circle(\s+cx="[^"]+"\s+cy="3[5-7](?:\.\d+)?"\s+r="[4-6](?:\.\d+)?"\s+fill="#FFFFFF")\s*\/>/g;
const EYE_PUPIL_RE =
  /<circle(\s+cx="[^"]+"\s+cy="3[3-9](?:\.\d+)?"\s+r="[2-3](?:\.\d+)?"\s+fill="#111113")\s*\/>/g;

export interface AnimatedAgentAvatarParts {
  /** Head, prop, and facial features with eye sclera/pupils tagged for CSS animation. */
  headAndProp: string;
  /** Bottom desk bar kept stationary so the figure animates behind its desk. */
  desk: string;
  /** Referentially stable React innerHTML object for `headAndProp` (prevents React 19 DOM resets). */
  headHtml: { readonly __html: string };
  /** Referentially stable React innerHTML object for `desk`. */
  deskHtml: { readonly __html: string };
}

/**
 * Split a built-in Agent avatar SVG `body` into an animated head/prop layer
 * (with circular eye sclera and pupils tagged) and a stationary bottom desk bar.
 */
export function buildAnimatedAgentAvatarParts(body: string): AnimatedAgentAvatarParts {
  const cached = ANIMATED_PARTS_CACHE.get(body);
  if (cached) return cached;

  const deskMatch = body.match(DESK_RECT_RE);
  const desk = deskMatch ? deskMatch[0] : "";
  const withoutDesk = desk ? body.replace(DESK_RECT_RE, "") : body;
  const headAndProp = withoutDesk
    .replace(EYE_SCLERA_RE, '<circle class="odk-avatar-eye"$1/>')
    .replace(EYE_PUPIL_RE, '<circle class="odk-avatar-pupil"$1/>');

  const parts: AnimatedAgentAvatarParts = {
    headAndProp,
    desk,
    headHtml: { __html: headAndProp },
    deskHtml: { __html: desk },
  };
  ANIMATED_PARTS_CACHE.set(body, parts);
  return parts;
}

export function agentAvatarById(id: string | null | undefined): AgentAvatarDef | null {
  return id ? (BY_ID.get(id) ?? null) : null;
}

export function normalizeAgentAvatarBg(bg: string | null | undefined): string | null {
  if (typeof bg !== "string") return null;
  const trimmed = bg.trim();
  if (!VALID_HEX_RE.test(trimmed)) return null;
  return trimmed.toUpperCase();
}

/**
 * Stable background color derived from an Agent's name, so multiple Agents sharing the
 * same role (e.g. several dev Bots across repos) stay visually distinct on every device.
 */
export function autoAgentAvatarBg(name: string): string {
  const normalized = name.trim().toLowerCase();
  let hash = 2166136261;
  for (const ch of normalized) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return AGENT_AVATAR_BG_COLORS[hash % AGENT_AVATAR_BG_COLORS.length];
}

/** Build (and cache) the SVG data URI for a portrait with an optional background color override. */
export function agentAvatarSrc(avatar: AgentAvatarDef, bg?: string | null): string {
  const normalized = normalizeAgentAvatarBg(bg);
  if (!normalized || normalized === avatar.bg.toUpperCase()) return avatar.src;
  const key = `${avatar.id}:${normalized}`;
  let cached = BG_CACHE.get(key);
  if (!cached) {
    cached = svg(normalized, avatar.body);
    BG_CACHE.set(key, cached);
  }
  return cached;
}

/** ASCII keywords match whole words only, so "pm" does not match "development". */
/** The portrait whose line of work an Agent's name or role names, if any. */
export function agentAvatarByRole(name: string, role?: string | null): AgentAvatarDef | null {
  const text = `${name} ${role ?? ""}`.toLowerCase();
  for (const avatar of AGENT_AVATARS) {
    if (avatar.keywords.some((keyword) => matches(text, keyword))) return avatar;
  }
  return null;
}

function matches(text: string, keyword: string): boolean {
  if (!/^[a-z0-9-]+$/.test(keyword)) return text.includes(keyword);
  return new RegExp(`(^|[^a-z0-9])${keyword}`).test(text);
}

/**
 * The portrait an Agent gets when nobody picked one: by what its name or role says it
 * does, else a stable pick from its name, so the same Agent looks the same on every device.
 */
export function autoAgentAvatar(name: string, role?: string | null): AgentAvatarDef {
  const byRole = agentAvatarByRole(name, role);
  if (byRole) return byRole;
  let hash = 0;
  for (const ch of name.trim().toLowerCase()) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  }
  return AGENT_AVATARS[hash % AGENT_AVATARS.length];
}
