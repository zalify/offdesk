// The sample team, chats, tasks and files shown in the homepage's screenshots.
// The app is the real one; only this data is made up.

/** The design canvas: one artboard per homepage version, a desktop page each. */
const canvas = (zh) => {
  const c = zh
    ? { a: "方案 A", b: "方案 B", ta: "夏季版来了", tb: "离开工位，<br>工作接着走", sa: "电脑、手机、网页，同一份进度。", sb: "电脑留在桌上，你带着手机就行。", cta: "免费下载", more: "看看有什么新的", nav: ["功能", "价格", "帮助"], sign: "登录", l: "夏季发布", side: ["今天", "夏季发布", "客户增长", "日常运营"], cols: ["待办", "进行中", "完成"], cards: [["确认案例授权", "更新截图"], ["发布邮件", "手机画面"], ["发布说明", "核对价格", "选定首页"]], r: ["写完发布说明", "核对价格", "选定首页", "发布邮件", "更新截图"], done: "完成 3 / 5" }
    : { a: "Version A", b: "Version B", ta: "The summer release", tb: "Leave the desk.<br>Work goes on.", sa: "Desktop, phone, and web, always in step.", sb: "Your computer stays. You take the phone.", cta: "Download free", more: "See what's new", nav: ["Features", "Pricing", "Help"], sign: "Sign in", l: "Summer launch", side: ["Today", "Summer launch", "Growth", "Operations"], cols: ["To do", "Doing", "Done"], cards: [["Customer story", "Screenshots"], ["Launch email", "Phone layout"], ["Release notes", "Check prices", "Pick a homepage"]], r: ["Release notes", "Check prices", "Pick a homepage", "Launch email", "Screenshots"], done: "3 of 5 done" };
  const mark = (fill, dot) => `<svg width="34" height="34" viewBox="0 0 34 34"><rect width="34" height="34" rx="10" fill="${fill}"/><path d="M9.5 24 17 9.5 24.500 24" fill="none" stroke="${dot}" stroke-width="3.600" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const nav = (fill, dot) => `<div class="n"><b>${mark(fill, dot)}Acme</b><i>${c.nav.map((x) => `<span>${x}</span>`).join("")}<em>${c.sign}</em></i></div>`;
  const list = c.r.map((x, i) => `<div class="r${i < 3 ? " d" : ""}"><u></u>${x}</div>`).join("");
  const phone = `<div class="ph"><div class="sc"><small>9:41</small><h3>${c.l}</h3><p>${c.done}</p><div class="bar"><s></s></div>${list}</div></div>`;
  const base = `*{box-sizing:border-box;margin:0}body{font:22px/1.5 Inter,-apple-system,"PingFang SC",sans-serif;width:1280px;height:800px;overflow:hidden;position:relative}
.n{position:relative;z-index:2;display:flex;justify-content:space-between;align-items:center;padding:30px 56px}.n b{display:flex;align-items:center;gap:12px;font-size:25px;font-weight:680;letter-spacing:-.02em}.n i{display:flex;align-items:center;gap:38px;font-style:normal;font-size:20px}.n em{font-style:normal;font-weight:600;border-radius:99px;padding:8px 22px}
h1{font-weight:720;letter-spacing:-.035em;line-height:1.1}.btn{display:inline-block;border-radius:99px;font-weight:620}.l{margin-left:28px;font-weight:500}
.ph{position:absolute;border-radius:46px;background:#101312;padding:9px;box-shadow:0 34px 70px rgba(10,20,15,.34),0 0 0 1.5px rgba(255,255,255,.12)}.sc{border-radius:38px;height:100%;padding:16px 22px;overflow:hidden;background:#fff;color:#17201b}.sc small{display:block;font-size:14px;font-weight:650}.sc h3{margin-top:18px;font-size:27px;letter-spacing:-.02em}.sc p{font-size:16px;color:#78837b}
.bar{height:8px;border-radius:9px;background:#e9eee6;margin:14px 0 12px}.bar s{display:block;width:60%;height:100%;border-radius:9px;background:#3f9b62}
.r{display:flex;align-items:center;gap:13px;height:52px;font-size:18px;font-weight:520;white-space:nowrap}.r u{width:23px;height:23px;border-radius:50%;box-shadow:inset 0 0 0 2px #c3cbc2;flex:none}.r.d{color:#939d94}.r.d u{box-shadow:none;background:#3f9b62 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 23 23'%3E%3Cpath d='m7 11.800 3.200 3.200L16 8.600' fill='none' stroke='%23fff' stroke-width='2.400' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")}`;
  const page = (css, body) => `<!doctype html><html><head><meta charset="utf-8"><style>${base}${css}</style></head><body>${body}</body></html>`;
  const tint = ["#f3b562", "#6aa9f4", "#3f9b62"];
  const A = page(
    `body{background:#fff;color:#18181b}.n i{color:#52525b}.n em{color:#18181b;background:#f4f4f5}
.h{text-align:center;padding-top:34px}h1{font-size:92px}.h p{margin:14px 0 28px;font-size:28px;color:#63636b}.btn{background:#18181b;color:#fff;padding:15px 36px;font-size:23px}.l{color:#52525b}
.glow{position:absolute;left:90px;right:90px;bottom:-190px;height:520px;border-radius:50%;background:radial-gradient(closest-side,#d8ead0,#eef5e6 60%,transparent)}
.win{position:absolute;left:150px;top:450px;width:900px;height:420px;border-radius:20px 20px 0 0;background:#fff;box-shadow:0 30px 80px rgba(30,50,35,.18),0 0 0 1.5px #e4e7e2;display:flex;overflow:hidden}
.sd{width:200px;background:#f7f8f5;padding:22px 16px;border-right:1.5px solid #eceee9;font-size:18px;color:#5d665f}.sd div{padding:8px 14px;border-radius:10px;white-space:nowrap}.sd .on{background:#e3eedd;color:#1f4d31;font-weight:600}
.bd{flex:1;display:flex;gap:18px;padding:22px 24px}.co{flex:1;min-width:0}.co h4{display:flex;align-items:center;gap:9px;font-size:17px;font-weight:600;color:#5d665f;margin-bottom:12px}.co h4 u{width:11px;height:11px;border-radius:50%}
.cd{border-radius:13px;box-shadow:0 0 0 1.5px #e8ebe5,0 3px 8px rgba(30,50,35,.05);padding:14px 16px;margin-bottom:12px;font-size:18px;font-weight:540;white-space:nowrap;overflow:hidden}.cd s{display:block;width:62%;height:8px;border-radius:9px;background:#eceee9;margin-top:12px}
.ph{right:96px;top:396px;width:250px;height:500px}.ph h3{font-size:24px;white-space:nowrap}`,
    `${nav("#18181b", "#fff")}<div class="h"><h1>${c.ta}</h1><p>${c.sa}</p><span class="btn">${c.cta}</span><span class="l">${c.more}</span></div><div class="glow"></div>
<div class="win"><div class="sd">${c.side.map((x, i) => `<div${i === 1 ? ' class="on"' : ""}>${x}</div>`).join("")}</div><div class="bd">${c.cols.map((x, i) => `<div class="co"><h4><u style="background:${tint[i]}"></u>${x}</h4>${c.cards[i].map((t) => `<div class="cd">${t}<s></s></div>`).join("")}</div>`).join("")}</div></div>${phone}`,
  );
  const B = page(
    `body{background:#10231d;color:#fbf6e9}.sky{position:absolute;inset:0}.n i{color:#dbe3d3}.n em{color:#10231d;background:#fbf6e9}
.h{position:absolute;z-index:2;left:56px;top:186px;width:760px}h1{font-size:${zh ? 112 : 100}px}.h p{margin:26px 0 40px;font-size:29px;color:#d5decf}.btn{background:#ffc978;color:#2a1c08;padding:21px 50px;font-size:28px}.l{color:#fbf6e9}
.ph{right:112px;top:138px;width:318px;height:600px;transform:rotate(5deg)}.sc{padding:20px 26px}.sc h3{font-size:31px}.r{height:62px;font-size:21px}`,
    `<svg class="sky" viewBox="0 0 1280 800"><defs><linearGradient id="k" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stop-color="#10231d"/><stop offset=".52" stop-color="#245043"/><stop offset=".8" stop-color="#c98a55"/><stop offset="1" stop-color="#f6c27a"/></linearGradient><radialGradient id="g"><stop offset="0" stop-color="#ffe2a8" stop-opacity=".75"/><stop offset="1" stop-color="#ffe2a8" stop-opacity="0"/></radialGradient></defs>
<rect width="1280" height="800" fill="url(#k)"/><circle cx="930" cy="520" r="400" fill="url(#g)"/><circle cx="930" cy="520" r="128" fill="#ffdc97"/>
<path d="M0 640C160 560 290 590 430 622S720 560 880 590s260-60 400-30v240H0z" fill="#4b7a5f"/><path d="M0 690c190-60 330 10 520-10s300-70 470-34 200 10 290-14v168H0z" fill="#2c5a47"/><path d="M0 742c220-50 420 24 640 2s420-60 640-16v72H0z" fill="#173a2e"/>
<g fill="#173a2e"><path d="m150 742 26-92 26 92zM206 744l20-70 20 70zM96 744l18-62 18 62zM640 748l22-80 22 80zM690 746l16-58 16 58z"/></g></svg>${nav("#fbf6e9", "#10231d")}<div class="h"><h1>${c.tb}</h1><p>${c.sb}</p><span class="btn">${c.cta}</span><span class="l">${c.more}</span></div>${phone}`,
  );
  const boards = { "A.html": { x: 0, y: 0, w: 1280, h: 800, title: c.a }, "B.html": { x: 0, y: 940, w: 1280, h: 800, title: c.b } };
  return {
    "project/canvas.json": JSON.stringify({ boards, order: Object.keys(boards) }),
    "project/A.html": A,
    "project/B.html": B,
  };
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
      ["19:26", "agent", "写好了：[夏季版发布说明](odk://draft/d0c00001)\n\n- **卖点**：从 18 份访谈里挑了大家提得最多的 3 条\n- **价格**：和定价页逐项对过，一致\n- **篇幅**：正好一页\n\n什么时候发？\n\n1. **周四早上 9:00**，邮件能一起发，建议选这个\n2. 先发给 200 位内测用户，周五再全量"],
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
      ["15:48", "agent", "两版放在一张画布上，可以直接对比：[首页两版方案](odk://open-artifact/oa_homepage)\n\n- **方案 A**：白底居中，信息清楚，老用户不会陌生\n- **方案 B**：深色底，标题直接点出「离开工位」\n\n我建议选 **B**，一眼就能看懂夏季版主打什么。"],
      ["15:55", "user", "用 B，按钮再大一点"],
      ["15:58", "agent", "改好了，按钮大了一号，手机上也看过了。"],
    ] },
    csv: { title: "导出 CSV 可以选列", msgs: [
      ["13:50", "user", "导出 CSV 要能选列。照着截图里的样子做，记住上次选了哪些。"],
      ["14:28", "agent", "做好了，和截图一致，选过的列下次会自动勾上。\n\n- 改了 3 个文件，加了 4 个测试，全部通过\n- 一万行的表，导出不到 2 秒\n\n有一件事要你定：第一次导出，默认勾哪些列？\n\n1. **全部勾上**，和现在的结果一样，老用户不会觉得少了东西。建议选这个\n2. 只勾最常用的 6 列，文件更精简"],
      ["14:33", "user", "全部勾上"],
      ["14:35", "agent", "好，已经改成默认全选，测试也过了。"],
    ] },
  },
  // The other conversations in the list: [agent, title, who spoke last, what they said, when, more]
  others: {
    mail: ["growth", "发布邮件和社媒文案", "agent", "邮件草稿好了。标题用哪一个？", 2, { ask: ["夏季版来了", "离开工位，工作接着走"] }],
    phone: ["design", "方案 B 的手机画面", "agent", "手机画面做好了，按钮也跟着放大了。", 11, { side: "design" }],
    search: ["eng", "手机上搜索旧对话", "agent", "搜索结果按时间排好了，正在补测试。", 4, { working: true }],
    help: ["design", "帮助文档换新截图", "agent", "12 张截图换了 7 张，剩下的接着换。", 16, { working: true }],
    csv: ["eng", "导出 CSV 可以选列", "agent", "好，已经改成默认全选，测试也过了。", 309],
    interviews: ["growth", "整理 18 份用户访谈", "agent", "18 份都看完了，提得最多的三件事写在文档里。", 1610],
    pricing: ["pm", "定价页改成新价格", "user", "可以，就按这版上", 1725],
    sso: ["pm", "单点登录排到哪个版本", "agent", "建议放到下个版本，先把 12 家企业客户的要求问清楚。", 3100],
    tests: ["eng", "测试跑得太慢", "agent", "从 6 分钟降到 2 分钟，没有删任何测试。", 4400],
  },
  handed: "手机画面做好了，按钮也跟着放大了。",
  doc: { title: "夏季版发布说明", content: "# 夏季版发布说明\n\n这个夏天，我们把大家提得最多的三件事做完了。\n\n## 更新内容\n\n- **多端同步**：电脑、手机和网页看到的进度一样\n- **导出可以选列**：导出 CSV 时，只留你要的那几列\n- **Safari 登录修好了**：Safari 17 和 18 都能正常登录\n\n## 价格\n\n| 方案 | 月费 | 适合谁 |\n| --- | --- | --- |\n| 免费版 | ¥0 | 自己用 |\n| 团队版 | ¥68 / 人 | 2 人以上的团队 |\n\n## 上线前检查\n\n- [x] 价格和定价页一致\n- [x] 链接都能打开\n- [x] 首页方案已选定\n- [ ] 周四 9:00 发布\n" },
  docs: [
    ["growth", "本周客服消息：大家抱怨最多的三件事", "# 本周客服消息\n\n看完 146 条，按提到的人数排。\n\n## 1. 导出不能选列（31 人）\n\n> 每次导出都要先删掉二十几列。\n\n## 2. 没有单点登录（12 人）\n\n都是企业客户。\n\n## 3. 手机上搜不到旧对话（9 人）\n"],
    ["growth", "发布邮件草稿", "# 离开工位，工作接着走\n\n你好，\n\n夏季版今天上线。最想告诉你三件事：\n\n- 电脑、手机和网页，进度一直同步\n- 导出 CSV 可以只选要的列\n- Safari 登录修好了\n\n打开 Acme 就能用上。\n"],
    ["growth", "18 份用户访谈的要点", "# 18 份用户访谈\n\n| 大家想要的 | 提到的人 |\n| --- | --- |\n| 换台设备也能接着做 | 11 |\n| 导出能选列 | 9 |\n| Safari 能登录 | 7 |\n"],
  ],
  table: {
    name: "用户最想要的功能", columns: ["人数", "状态", "负责人", "全部"], statuses: ["已完成", "进行中", "待排期"],
    rows: [["导出可以选列", 31, 0, "开发助手"], ["单点登录", 12, 2, "林晓"], ["搜索旧对话", 9, 1, "开发助手"], ["Safari 登录", 8, 1, "开发助手"], ["深色模式", 6, 2, "设计助手"], ["批量改负责人", 5, 2, "产品助手"], ["导出成 PDF", 4, 2, "开发助手"]],
  },
  canvasTitle: "首页两版方案",
  tasks: [
    [24, "夏季版发布说明", "in-review", "产品助手", "2026-07-23T09:00"],
    [25, "首页改版，两版选一版", "in-progress", "设计助手", "2026-07-22"],
    [31, "修复 Safari 登录页空白", "in-progress", "开发助手", "2026-07-21T23:00"],
    [27, "发布邮件和社媒文案", "in-progress", "增长助手", "2026-07-22"],
    [28, "确认企业版客户案例授权", "in-progress", "陈默", "2026-07-24"],
    [36, "确定下个版本的范围", "not-started", "林晓", "2026-07-27"],
    [32, "手机上搜索旧对话", "in-progress", "开发助手", "2026-07-24"],
    [35, "帮助文档换新截图", "in-progress", "设计助手", "2026-07-25"],
    [30, "导出 CSV 可以选列", "done", "开发助手", "2026-07-21"],
    [26, "整理 18 份用户访谈", "done", "增长助手", "2026-07-19"],
  ],
  people: ["林晓", "陈默"],
  brief: "写一页夏季版发布说明，周四早上 9:00 和邮件一起发。\n\n**要写清楚**\n\n- 大家提得最多的三件事，用他们自己的说法\n- 两个方案的价格，和定价页一致\n\n**写完之后**\n\n- [x] 价格和定价页对一遍\n- [x] 链接都点一遍\n- [ ] 周四 9:00 发布",
  comments: [
    ["产品助手", "开始写了。卖点从 18 份访谈里挑。", "18:20"],
    ["产品助手", "写好了，正好一页，价格和定价页逐项对过。等你看过就能发。", "19:26"],
    ["林晓", "看过了，周四早上发。邮件也给我看一眼。", "19:41"],
  ],
  skills: [["release-notes", "按固定格式写发布说明"], ["safe-deploy", "部署前跑测试、留好回滚办法"]],
};

const en = {
  locale: "en",
  org: "Acme",
  me: "Robin Lin",
  machine: "Mac Studio",
  spaces: ["Summer launch", "Growth", "Operations"],
  bots: {
    pm: { name: "Product", handle: "pm", role: "Plans work, writes docs, tracks the launch" },
    eng: { name: "Engineer", handle: "eng", role: "Fixes bugs, writes tests, prepares deploys" },
    design: { name: "Designer", handle: "design", role: "Page concepts and illustrations" },
    growth: { name: "Growth", handle: "growth", role: "Sorts feedback, writes reports and email" },
  },
  soul: "You are the engineer for the summer launch. Understand the problem before you touch code, and keep changes small. Lead with the result, then the reason.",
  rules: ["Never deploy if tests fail", "Ask me before a release, and say who it affects", "Show me the migration before you change the database", "Don't upgrade other dependencies along the way"],
  memories: [["Environment", "The test database is on port 5433"], ["Releases", "No releases on Friday afternoons"]],
  chats: {
    pm: { title: "Summer release notes", msgs: [
      ["19:02", "user", "Heading out for dinner. Finish the release notes, check the prices against the pricing page, and tell me here when it's ready."],
      ["19:26", "agent", "Done: [Summer release notes](odk://draft/d0c00001)\n\n- **Highlights**: the 3 things people asked for most in 18 interviews\n- **Prices**: match the pricing page, line by line\n- **Length**: exactly one page\n\nWhen should we publish?\n\n1. **Thursday, 9:00 AM**, so the email goes out with it. I'd pick this one.\n2. To 200 beta users first, everyone on Friday"],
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
      ["15:48", "agent", "Both are on one canvas, easy to compare: [Two homepage versions](odk://open-artifact/oa_homepage)\n\n- **Version A**: white and centered. Clear, and familiar to current users\n- **Version B**: dark, with a headline about leaving the desk\n\nI'd go with **B**. You get what the release is about right away."],
      ["15:55", "user", "Go with B. Make the button bigger."],
      ["15:58", "agent", "Done. The button is one size up, and I checked it on a phone too."],
    ] },
    csv: { title: "Choose columns in CSV export", msgs: [
      ["13:50", "user", "Let people choose columns when they export a CSV. Follow the screenshot, and remember what they picked last time."],
      ["14:28", "agent", "Done. It matches the screenshot, and the last choice is checked next time.\n\n- 3 files changed, 4 new tests, all passing\n- A 10,000-row table exports in under 2 seconds\n\nOne thing for you to decide: which columns are checked the first time?\n\n1. **All of them**, same result as today, so nobody misses a column. I'd pick this one.\n2. Only the 6 most used, for a cleaner file"],
      ["14:33", "user", "All of them"],
      ["14:35", "agent", "OK. All columns are checked by default now, and the tests pass."],
    ] },
  },
  // The other conversations in the list: [agent, title, who spoke last, what they said, when, more]
  others: {
    mail: ["growth", "Launch email and social posts", "agent", "The email draft is ready. Which subject line?", 2, { ask: ["The summer release", "Leave the desk. Work goes on."] }],
    phone: ["design", "Version B on a phone", "agent", "The phone version is done, with the bigger button.", 11, { side: "design" }],
    search: ["eng", "Search old chats on the phone", "agent", "Results are sorted by date. Adding tests now.", 4, { working: true }],
    help: ["design", "New screenshots for the help docs", "agent", "7 of 12 replaced, working through the rest.", 16, { working: true }],
    csv: ["eng", "Choose columns in CSV export", "agent", "OK. All columns are checked by default now, and the tests pass.", 309],
    interviews: ["growth", "Sum up 18 user interviews", "agent", "All 18 read. The top three requests are in the doc.", 1610],
    pricing: ["pm", "New prices on the pricing page", "user", "Looks good, go with this one", 1725],
    sso: ["pm", "When to ship single sign-on", "agent", "I'd plan it for the next version and ask the 12 enterprise customers first.", 3100],
    tests: ["eng", "Tests take too long", "agent", "Down from 6 minutes to 2, without removing a test.", 4400],
  },
  handed: "The phone version is done, with the bigger button.",
  doc: { title: "Summer release notes", content: "# Summer release notes\n\nThis summer we finished the three things you asked for most.\n\n## What's new\n\n- **In sync everywhere**: the same progress on desktop, phone, and web\n- **Choose your columns**: export a CSV with only the ones you need\n- **Safari sign-in is fixed**: it works in Safari 17 and 18\n\n## Pricing\n\n| Plan | Monthly | Best for |\n| --- | --- | --- |\n| Free | $0 | Just you |\n| Team | $9 per person | Teams of 2 or more |\n\n## Before launch\n\n- [x] Prices match the pricing page\n- [x] Every link opens\n- [x] Homepage version picked\n- [ ] Publish Thursday, 9:00 AM\n" },
  docs: [
    ["growth", "Support messages: the top three complaints", "# This week's support messages\n\nAll 146 read, ranked by how many people brought it up.\n\n## 1. Can't choose columns when exporting (31)\n\n> I delete twenty columns after every export.\n\n## 2. No single sign-on (12)\n\nAll enterprise customers.\n\n## 3. Can't find old chats on the phone (9)\n"],
    ["growth", "Launch email draft", "# Leave the desk. Work goes on.\n\nHi there,\n\nThe summer release is out today. Three things to know:\n\n- Desktop, phone, and web are always in step\n- Pick only the columns you need in a CSV export\n- Safari sign-in is fixed\n\nOpen Acme to try it.\n"],
    ["growth", "Notes from 18 user interviews", "# 18 user interviews\n\n| What people want | Mentions |\n| --- | --- |\n| Pick up work on another device | 11 |\n| Choose columns when exporting | 9 |\n| Sign in with Safari | 7 |\n"],
  ],
  table: {
    name: "Most wanted features", columns: ["People", "Status", "Owner", "All"], statuses: ["Done", "In progress", "Planned"],
    rows: [["Pick export columns", 31, 0, "Engineer"], ["Single sign-on", 12, 2, "Robin Lin"], ["Search old chats", 9, 1, "Engineer"], ["Safari sign-in", 8, 1, "Engineer"], ["Dark mode", 6, 2, "Designer"], ["Bulk reassign", 5, 2, "Product"], ["Export to PDF", 4, 2, "Engineer"]],
  },
  canvasTitle: "Two homepage versions",
  tasks: [
    [24, "Summer release notes", "in-review", "Product", "2026-07-23T09:00"],
    [25, "New homepage: pick one of two", "in-progress", "Designer", "2026-07-22"],
    [31, "Fix blank Safari sign-in", "in-progress", "Engineer", "2026-07-21T23:00"],
    [27, "Launch email and social posts", "in-progress", "Growth", "2026-07-22"],
    [28, "Get approval for the enterprise case study", "in-progress", "Marcus Chen", "2026-07-24"],
    [36, "Decide what's in the next version", "not-started", "Robin Lin", "2026-07-27"],
    [32, "Search old chats on the phone", "in-progress", "Engineer", "2026-07-24"],
    [35, "New screenshots for the help docs", "in-progress", "Designer", "2026-07-25"],
    [30, "Choose columns in CSV export", "done", "Engineer", "2026-07-21"],
    [26, "Sum up 18 user interviews", "done", "Growth", "2026-07-19"],
  ],
  people: ["Robin Lin", "Marcus Chen"],
  brief: "One page of release notes for the summer release, out Thursday at 9:00 AM with the email.\n\n**What to cover**\n\n- The three things people asked for most, in their words\n- Prices for both plans, matching the pricing page\n\n**Before it goes out**\n\n- [x] Check the prices against the pricing page\n- [x] Open every link\n- [ ] Publish Thursday, 9:00 AM",
  comments: [
    ["Product", "Started. Picking the highlights from the 18 interviews.", "18:20"],
    ["Product", "Done, exactly one page. Prices match the pricing page. Ready when you've read it.", "19:26"],
    ["Robin Lin", "Read it. Thursday morning works. Show me the email too.", "19:41"],
  ],
  skills: [["release-notes", "Writes release notes in our format"], ["safe-deploy", "Runs the tests and keeps a way back before a deploy"]],
};

export const DATA = { zh: { ...zh, canvas: canvas(true) }, en: { ...en, canvas: canvas(false) } };
