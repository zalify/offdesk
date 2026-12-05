// A synthetic transcript with the shape of a real working day: an owner request, tool groups,
// edits, a long Chinese report with headings and lists, a hand-off line and a follow-up after a
// long pause. Invented content only; never paste a real transcript here.

import type { TerminalTranscriptMessage } from "./terminalTranscriptApi";

const AT = (h: number, m: number, s = 0) => new Date(2026, 11, 3, h, m, s).getTime();

export const REPORT_MARKDOWN = `## 本周发布检查：结论

**可以发布。** 三项阻塞问题都已经处理完，剩下两项只是文案。

### 已完成
- 登录页在慢网络下不再闪烁（改了 \`useSession\` 的初始值）
- 导出报表的编码问题已修复，中文列名不再乱码
- 补了 4 条回归测试，全部通过

### 还没做
1. 设置页的英文文案需要产品确认
2. 旧版本升级提示的图片尺寸偏大

### 风险
| 项目 | 影响 | 备注 |
| --- | --- | --- |
| 数据库迁移 | 低 | 只加了一列，可回滚 |

详细的测试输出我放在了文档里，需要时可以展开看。`;

export const DRAFT_ID = "1a2b3c4d-1111-4222-8333-444455556666";
export const DB_ID = "9f8e7d6c-aaaa-4bbb-8ccc-ddddeeeeffff";

/** What an agent pastes after `offdesk draft write` and `offdesk db create` (ids shortened to 8). */
export const ARTIFACT_MESSAGE = `发布检查报告已经写好了，结论：可以发布。

saved draft ${DRAFT_ID.slice(0, 8)} [release] "发布检查报告"

测试矩阵单独放进了一张表：

database ${DB_ID.slice(0, 8)} [release] "测试矩阵" (4 columns)`;

/** What `offdesk fetch` prints, plus a bare file link. */
export const LINK_MESSAGE = `导出的文件在这里：

⬇ report.pdf (2.1 MB)  /srv/app/out/report.pdf

汇总表是 file://ann-box/srv/app/out/summary.csv。`;

export const FIXTURE_MESSAGES: TerminalTranscriptMessage[] = [
  {
    id: "100:0",
    role: "user",
    text: "[Offdesk] 主人：帮我检查一下这周的发布准备情况，先给结论",
    at_ms: AT(10, 2),
  },
  { id: "200:0", role: "agent", text: "好的，我先把改动和测试过一遍。", at_ms: AT(10, 2, 20) },
  { id: "300:0", role: "tool", text: "Read: /srv/app/src/session/useSession.ts", at_ms: AT(10, 2, 30) },
  { id: "400:0", role: "tool", text: "Grep: useSession", at_ms: AT(10, 2, 40) },
  { id: "500:0", role: "tool", text: "Bash: pnpm test --run session", at_ms: AT(10, 3, 10) },
  { id: "600:0", role: "tool", text: "Edit: /srv/app/src/session/useSession.ts", at_ms: AT(10, 4, 0) },
  { id: "700:0", role: "tool", text: "Edit: /srv/app/src/export/encode.ts", at_ms: AT(10, 4, 20) },
  { id: "800:0", role: "agent", text: REPORT_MARKDOWN, at_ms: AT(10, 6) },
  {
    id: "900:0",
    role: "user",
    text: "[Offdesk] @调度 移交给你 #3：升级提示的图片尺寸",
    at_ms: AT(10, 7),
  },
  { id: "1000:0", role: "tool", text: "Edit: /srv/app/src/export/encode.ts", at_ms: AT(10, 8) },
  { id: "1100:0", role: "tool", text: "Edit: /srv/app/src/export/encode.ts", at_ms: AT(10, 8, 30) },
  // Two hours later.
  { id: "1200:0", role: "user", text: "[Offdesk] 主人：设置页文案我确认过了，按英文原稿走", at_ms: AT(12, 40) },
  { id: "1300:0", role: "agent", text: "收到，我这就改。", at_ms: AT(12, 40, 30) },
  // Hand-offs of work products: a draft, a table and a fetched file, as the CLI prints them.
  { id: "1400:0", role: "tool", text: 'Bash: offdesk draft write --title "发布检查报告" < report.md', at_ms: AT(12, 44) },
  { id: "1500:0", role: "agent", text: ARTIFACT_MESSAGE, at_ms: AT(12, 45) },
  { id: "1600:0", role: "agent", text: LINK_MESSAGE, at_ms: AT(12, 46) },
];
