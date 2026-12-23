// The sample team, chats, tasks and files shown in the homepage's screenshots.
// The app is the real one; only this data is made up.

const canvas = (zh) => {
  const c = zh
    ? { a: "方案 A", b: "方案 B", ta: "夏季版来了", tb: "离开工位，<br>工作接着走", sa: "电脑、手机、网页，同一份进度。", sb: "电脑留在桌上，你带着手机就行。", cta: "下载", more: "看看有什么新的", f: ["实时同步", "CSV 导出", "Safari 登录"] }
    : { a: "Version A", b: "Version B", ta: "The summer release", tb: "Leave the desk.<br>Work goes on.", sa: "Desktop, phone, and web, always in step.", sb: "Your computer stays. You take the phone.", cta: "Download", more: "See what's new", f: ["Live sync", "CSV export", "Safari sign-in"] };
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${zh ? "首页两版方案" : "Two homepage versions"}</title><style>
*{box-sizing:border-box;margin:0}body{font:14px/1.5 Inter,-apple-system,"PingFang SC",sans-serif;background:#f4f4f5;color:#18181b;padding:20px;display:grid;grid-template-columns:1fr 1fr;gap:14px}
h4{font-size:13px;margin-bottom:10px;color:#52525b}.p{border-radius:16px;overflow:hidden;box-shadow:0 0 0 1px #e4e4e7,0 12px 30px -18px #0003;height:560px;display:flex;flex-direction:column}
.a{background:#fff}.b{background:#17201b;color:#f3f6ef}.n{display:flex;justify-content:space-between;padding:16px 20px;font-weight:600;font-size:12px}.n i{display:flex;gap:10px;font-style:normal;font-weight:400;opacity:.6}
.h{padding:26px 18px 18px}.h h1{font-size:25px;line-height:1.15;letter-spacing:-.02em}.h p{margin:10px 0 16px;opacity:.7;font-size:13px}.btn{display:inline-block;padding:8px 16px;border-radius:9px;font-size:13px;font-weight:600;background:#18181b;color:#fff}.b .btn{background:#cfe8a9;color:#17201b}.l{margin-left:12px;font-size:12px;opacity:.7}
.g{display:flex;flex-wrap:wrap;gap:6px;margin-top:18px}.g span{white-space:nowrap;border-radius:99px;padding:3px 9px;font-size:10px;font-weight:500;box-shadow:inset 0 0 0 1px #e4e4e7;color:#52525b}.b .g span{box-shadow:inset 0 0 0 1px #34443a;color:#b9c7b4}
.a .h{text-align:center}.a .g{justify-content:center}
.w{flex:1;margin:4px 18px 0;border-radius:12px 12px 0 0;background:#fafafa;box-shadow:0 0 0 1px #e4e4e7;overflow:hidden}.b .w{background:#1f2b24;box-shadow:0 0 0 1px #34443a}
.w b{display:flex;gap:4px;padding:9px 10px;border-bottom:1px solid #e4e4e7}.b .w b{border-color:#34443a}.w b i{width:6px;height:6px;border-radius:50%;background:#d4d4d8}.b .w b i{background:#3d5045}
.r{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #f0f0f1}.b .r{border-color:#27352d}.r u{width:10px;height:10px;border-radius:50%;box-shadow:inset 0 0 0 1.5px #a1a1aa;flex:none}.r.d u{background:#18181b;box-shadow:none}.b .r u{box-shadow:inset 0 0 0 1.5px #6f8275}.b .r.d u{background:#cfe8a9;box-shadow:none}
.r s{height:6px;border-radius:3px;background:#d4d4d8}.b .r s{background:#3d5045}.r s+s{margin-left:auto;width:22px;opacity:.6}</style></head><body>
${[["a", c.a, c.ta, c.sa], ["b", c.b, c.tb, c.sb]].map(([k, name, t, sub]) => `<div><h4>${name}</h4><div class="p ${k}"><div class="n">Acme<i><span>—</span><span>—</span></i></div><div class="h"><h1>${t}</h1><p>${sub}</p><span class="btn">${c.cta}</span><span class="l">${c.more}</span><div class="g">${c.f.map((x) => `<span>${x}</span>`).join("")}</div></div><div class="w"><b><i></i><i></i><i></i></b>${[[1, 62], [1, 48], [0, 70], [0, 40], [0, 56], [0, 44], [0, 64], [0, 36]].map(([d, w]) => `<div class="r${d ? " d" : ""}"><u></u><s style="width:${w}%"></s><s></s></div>`).join("")}</div></div></div>`).join("\n")}
</body></html>`;
};

const zh = {
  locale: "zh-CN",
  org: "Acme",
  me: "林晓",
  machine: "Mac Studio",
  spaces: ["夏季发布", "客户增长", "日常运营"],
  bots: {
    pm: { name: "产品助手", handle: "pm", role: "拆任务、写文档、盯发布进度" },
    eng: { name: "开发助手", handle: "eng", role: "修 bug、写测试、准备部署" },
    design: { name: "设计助手", handle: "design", role: "做页面方案和插图" },
    growth: { name: "增长助手", handle: "growth", role: "整理反馈，写周报和邮件" },
  },
  soul: "你是夏季发布的开发助手。先看懂问题再动手，改动越小越好。讲进度时先说结论，再说原因。",
  rules: ["测试没过，不许部署", "上线前先问我，说清楚影响谁", "改数据库结构之前，先给我看迁移脚本", "不要顺手升级别的依赖"],
  memories: [["环境", "测试库在 5433 端口"], ["发布", "周五下午不发版"]],
  chats: {
    pm: { title: "夏季版发布说明", msgs: [
      ["19:02", "user", "我先去吃饭了。发布说明你接着写完，价格和定价页对一遍，弄好了在这儿告诉我。"],
      ["19:26", "agent", "写好了，打开文档就能看。\n\n- **卖点**：从 18 份访谈里挑了大家提得最多的 3 条\n- **价格**：和定价页逐项对过，一致\n- **篇幅**：正好一页\n\n什么时候发？\n\n1. **周四早上 9:00**，邮件能一起发，建议选这个\n2. 先发给 200 位内测用户，周五再全量"],
      ["19:41", "user", "周四早上吧，邮件先给我看一眼"],
      ["19:42", "agent", "好，定在周四 9:00。邮件草稿写完就发在这里。"],
    ] },
    eng: { title: "修复 Safari 登录页空白", msgs: [
      ["18:05", "user", "有用户说 Safari 上登录页一片空白，查一下，修好告诉我。"],
      ["19:18", "agent", "修好了。旧版 Safari 不支持一个新写法，脚本跑不起来，我换成了兼容写法。\n\n- Safari 17、18 都能登录\n- 补了 1 个回归测试，**42 个测试全过**\n\n什么时候部署？\n\n1. **今晚 23:00**，用的人最少，建议选这个\n2. 现在就部署，大约 4 分钟"],
      ["19:21", "user", "今晚 11 点吧"],
      ["19:21", "agent", "好，23:00 部署，完成后在这里告诉你。"],
    ] },
    growth: { title: "本周客服消息整理", msgs: [
      ["23:40", "user", "把这周的 146 条客服消息看一遍，大家抱怨最多的是什么？明早我要看。", -1],
      ["23:41", "agent", "好，我按提到的次数排，每条都附上原话。明早你起来就能看。", -1],
      ["06:10", "agent", "看完了，146 条，排前三的是：\n\n1. **导出不能选列**，31 人提到\n2. **没有单点登录**，12 人，都是企业客户\n3. **手机上搜不到旧对话**，9 人\n\n第 1 条大约 3 天能做完，我建议先做这个。"],
    ] },
    design: { title: "首页两版方案", msgs: [
      ["15:12", "user", "首页给我做两版，一版稳一点，一版大胆一点。"],
      ["15:48", "agent", "两版放在一张画布上，可以直接对比。\n\n- **方案 A**：白底居中，信息清楚，老用户不会陌生\n- **方案 B**：深色底，标题直接点出「离开工位」\n\n我建议选 **B**，一眼就能看懂夏季版主打什么。"],
      ["15:55", "user", "用 B，按钮再大一点"],
      ["15:58", "agent", "改好了，按钮大了一号，手机上也看过了。"],
    ] },
    mail: { title: "发布邮件和社媒文案" },
    csv: { title: "导出 CSV 可以选列", msgs: [
      ["13:50", "user", "导出 CSV 要能选列。照着截图里的样子做，记住上次选了哪些。"],
      ["14:28", "agent", "做好了，和截图一致，选过的列下次会自动勾上。\n\n- 改了 3 个文件，加了 4 个测试，全部通过\n- 一万行的表，导出不到 2 秒\n\n有一件事要你定：第一次导出，默认勾哪些列？\n\n1. **全部勾上**，和现在的结果一样，老用户不会觉得少了东西。建议选这个\n2. 只勾最常用的 6 列，文件更精简"],
      ["14:33", "user", "全部勾上"],
      ["14:35", "agent", "好，已经改成默认全选，测试也过了。"],
    ] },
  },
  doc: { title: "夏季版发布说明", content: "# 夏季版发布说明\n\n这个夏天，我们把大家提得最多的三件事做完了。\n\n## 更新内容\n\n- **多端同步**：电脑、手机和网页看到的进度一样\n- **导出可以选列**：导出 CSV 时，只留你要的那几列\n- **Safari 登录修好了**：Safari 17 和 18 都能正常登录\n\n## 价格\n\n| 方案 | 月费 | 适合谁 |\n| --- | --- | --- |\n| 免费版 | ¥0 | 自己用 |\n| 团队版 | ¥68 / 人 | 2 人以上的团队 |\n\n## 上线前检查\n\n- [x] 价格和定价页一致\n- [x] 链接都能打开\n- [x] 首页方案已选定\n- [ ] 周四 9:00 发布\n" },
  table: {
    name: "用户最想要的功能", columns: ["人数", "状态", "负责人", "全部"], statuses: ["已完成", "进行中", "待排期"],
    rows: [["导出可以选列", 31, 0, "开发助手"], ["单点登录", 12, 2, "林晓"], ["搜索旧对话", 9, 1, "开发助手"], ["Safari 登录", 8, 1, "开发助手"], ["深色模式", 6, 2, "设计助手"], ["批量改负责人", 5, 2, "产品助手"], ["导出成 PDF", 4, 2, "开发助手"]],
  },
  canvasTitle: "首页两版方案",
  tasks: [
    [24, "夏季版发布说明", "in-review", "产品助手", "2026-12-24T09:00"],
    [25, "首页改版，两版选一版", "in-progress", "设计助手", "2026-12-23"],
    [31, "修复 Safari 登录页空白", "in-progress", "开发助手", "2026-12-22T23:00"],
    [27, "发布邮件和社媒文案", "in-progress", "增长助手", "2026-12-23"],
    [28, "确认企业版客户案例授权", "in-progress", "陈默", "2026-12-25"],
    [36, "确定下个版本的范围", "not-started", "林晓", "2026-12-28"],
    [35, "更新帮助文档里的截图", "not-started", "设计助手", "2026-12-26"],
    [30, "导出 CSV 可以选列", "done", "开发助手", "2026-12-22"],
    [26, "整理 18 份用户访谈", "done", "增长助手", "2026-12-20"],
  ],
  people: ["林晓", "陈默"],
};

const en = {
  locale: "en",
  org: "Acme",
  me: "Robin Lin",
  machine: "Mac Studio",
  spaces: ["Summer launch", "Growth", "Operations"],
  bots: {
    pm: { name: "Product PM", handle: "pm", role: "Plans work, writes docs, tracks the launch" },
    eng: { name: "Engineer", handle: "eng", role: "Fixes bugs, writes tests, prepares deploys" },
    design: { name: "Designer", handle: "design", role: "Page concepts and illustrations" },
    growth: { name: "Growth analyst", handle: "growth", role: "Sorts feedback, writes reports and email" },
  },
  soul: "You are the engineer for the summer launch. Understand the problem before you touch code, and keep changes small. Lead with the result, then the reason.",
  rules: ["Never deploy if tests fail", "Ask me before a release, and say who it affects", "Show me the migration before you change the database", "Don't upgrade other dependencies along the way"],
  memories: [["Environment", "The test database is on port 5433"], ["Releases", "No releases on Friday afternoons"]],
  chats: {
    pm: { title: "Summer release notes", msgs: [
      ["19:02", "user", "Heading out for dinner. Finish the release notes, check the prices against the pricing page, and tell me here when it's ready."],
      ["19:26", "agent", "Done. Open the doc to read them.\n\n- **Highlights**: the 3 things people asked for most in 18 interviews\n- **Prices**: match the pricing page, line by line\n- **Length**: exactly one page\n\nWhen should we publish?\n\n1. **Thursday, 9:00 AM**, so the email goes out with it. I'd pick this one.\n2. To 200 beta users first, everyone on Friday"],
      ["19:41", "user", "Thursday morning. Show me the email first."],
      ["19:42", "agent", "Set for Thursday, 9:00 AM. I'll post the email draft here."],
    ] },
    eng: { title: "Fix blank Safari sign-in", msgs: [
      ["18:05", "user", "People are getting a blank sign-in page in Safari. Find out why, fix it, and let me know."],
      ["19:18", "agent", "Fixed. Older Safari versions choked on some new syntax, so the page script stopped. I replaced it.\n\n- Sign-in works in Safari 17 and 18\n- Added a regression test. **All 42 tests pass**\n\nWhen should I deploy?\n\n1. **Tonight at 11 PM**, when the fewest people are on. I'd pick this one.\n2. Right now, about 4 minutes"],
      ["19:21", "user", "11 tonight"],
      ["19:21", "agent", "OK, deploying at 11 PM. I'll post here when it's done."],
    ] },
    growth: { title: "This week's support messages", msgs: [
      ["23:40", "user", "Go through this week's 146 support messages. What do people complain about most? I'll read it in the morning.", -1],
      ["23:41", "agent", "On it. I'll rank them by mentions and quote people directly. It'll be here when you wake up.", -1],
      ["06:10", "agent", "I read all 146. The top three:\n\n1. **Can't choose columns when exporting**: 31 people\n2. **No single sign-on**: 12 people, all enterprise\n3. **Can't find old chats on the phone**: 9 people\n\nThe first takes about 3 days. I'd start there."],
    ] },
    design: { title: "Two homepage versions", msgs: [
      ["15:12", "user", "Make me two homepages: one safe, one bold."],
      ["15:48", "agent", "Both are on one canvas, side by side.\n\n- **Version A**: white and centered. Clear, and familiar to current users\n- **Version B**: dark, with a headline about leaving the desk\n\nI'd go with **B**. You get what the release is about right away."],
      ["15:55", "user", "Go with B. Make the button bigger."],
      ["15:58", "agent", "Done. The button is one size up, and I checked it on a phone too."],
    ] },
    mail: { title: "Launch email and social posts" },
    csv: { title: "Choose columns in CSV export", msgs: [
      ["13:50", "user", "Let people choose columns when they export a CSV. Follow the screenshot, and remember what they picked last time."],
      ["14:28", "agent", "Done. It matches the screenshot, and the last choice is checked next time.\n\n- 3 files changed, 4 new tests, all passing\n- A 10,000-row table exports in under 2 seconds\n\nOne thing for you to decide: which columns are checked the first time?\n\n1. **All of them**, same result as today, so nobody misses a column. I'd pick this one.\n2. Only the 6 most used, for a cleaner file"],
      ["14:33", "user", "All of them"],
      ["14:35", "agent", "OK. All columns are checked by default now, and the tests pass."],
    ] },
  },
  doc: { title: "Summer release notes", content: "# Summer release notes\n\nThis summer we finished the three things you asked for most.\n\n## What's new\n\n- **In sync everywhere**: the same progress on desktop, phone, and web\n- **Choose your columns**: export a CSV with only the ones you need\n- **Safari sign-in is fixed**: it works in Safari 17 and 18\n\n## Pricing\n\n| Plan | Monthly | Best for |\n| --- | --- | --- |\n| Free | $0 | Just you |\n| Team | $9 per person | Teams of 2 or more |\n\n## Before launch\n\n- [x] Prices match the pricing page\n- [x] Every link opens\n- [x] Homepage version picked\n- [ ] Publish Thursday, 9:00 AM\n" },
  table: {
    name: "Most wanted features", columns: ["People", "Status", "Owner", "All"], statuses: ["Done", "In progress", "Planned"],
    rows: [["Pick export columns", 31, 0, "Engineer"], ["Single sign-on", 12, 2, "Robin Lin"], ["Search old chats", 9, 1, "Engineer"], ["Safari sign-in", 8, 1, "Engineer"], ["Dark mode", 6, 2, "Designer"], ["Bulk reassign", 5, 2, "Product PM"], ["Export to PDF", 4, 2, "Engineer"]],
  },
  canvasTitle: "Two homepage versions",
  tasks: [
    [24, "Summer release notes", "in-review", "Product PM", "2026-12-24T09:00"],
    [25, "New homepage: pick one of two", "in-progress", "Designer", "2026-12-23"],
    [31, "Fix blank Safari sign-in", "in-progress", "Engineer", "2026-12-22T23:00"],
    [27, "Launch email and social posts", "in-progress", "Growth analyst", "2026-12-23"],
    [28, "Get approval for the enterprise case study", "in-progress", "Marcus Chen", "2026-12-25"],
    [36, "Decide what's in the next version", "not-started", "Robin Lin", "2026-12-28"],
    [35, "New screenshots for the help docs", "not-started", "Designer", "2026-12-26"],
    [30, "Choose columns in CSV export", "done", "Engineer", "2026-12-22"],
    [26, "Sum up 18 user interviews", "done", "Growth analyst", "2026-12-20"],
  ],
  people: ["Robin Lin", "Marcus Chen"],
};

export const DATA = { zh: { ...zh, canvas: canvas(true) }, en: { ...en, canvas: canvas(false) } };
