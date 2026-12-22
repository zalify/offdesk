import type { Strings } from "./index";
import { legal } from "./legal";

const zh: Strings = {
  meta: {
    siteName: "Offdesk",
    homeTitle: "Offdesk — AI 同事不用坐在电脑前。你也不用。",
    homeDescription:
      "你、团队和 AI 队友共享的工作空间。去陪家人、见朋友、走进真实世界，关键时刻手机轻点拍板，离开工位依然保持超高生产力。",
    featuresTitle: "功能总览 — Offdesk",
    featuresDescription:
      "统一空间、人类与 AI 队友协作、透明 AI 档案、任务/文档/互动画布、待你处理手机一键拍板、开放 MCP 与本地隐私电脑。",
    macTitle: "在 Mac 上安装 Offdesk",
    macDescription: "下载、拖进「应用程序」、打开：三步装好 Offdesk 桌面端。",
    privacyTitle: "隐私政策 — Offdesk",
    privacyDescription: "Offdesk 保存什么、为什么保存、由谁处理，以及如何删除你的账号。",
    termsTitle: "服务条款 — Offdesk",
    termsDescription: "使用 offdesk.so 与 Offdesk 各端应用的条款。",
    ogAlt: "Offdesk — 你、团队和 AI 队友共享的工作空间。",
  },

  chrome: {
    skip: "跳到正文",
    homeLabel: "Offdesk 首页",
    navLabel: "主导航",
    menu: "菜单",
    nav: {
      why: "为什么是 Offdesk",
      workspace: "工作空间",
      offdesk: "离开工位",
      features: "功能总览",
      cloud: "Offdesk Cloud",
    },
    signIn: "登录",
    getApp: "下载应用",
    joinWaitlist: "加入 Waitlist",
    footer: {
      tagline: "AI 同事不用坐在电脑前。你也不用。",
      product: "产品",
      why: "为什么是 Offdesk",
      features: "全部功能",
      agents: "MCP 与 AI 接入",
      download: "下载应用",
      platforms: "各端应用",
      mobileApps: "iPhone 与 Android",
      account: "账号",
      signIn: "登录",
      signUp: "注册",
      community: "更多",
      discord: "Discord 社区",
      madeBy: "Zalify 出品",
      privacy: "隐私政策",
      terms: "服务条款",
      theme: "外观",
    },
  },

  waitlist: {
    label: "常用邮箱",
    placeholder: "输入你的邮箱地址",
    submit: "加入 Waitlist",
    loading: "提交中…",
    success: "已加入 Offdesk Cloud 候补名单！新一批名额开放时我们会第一时间发邮件邀请你。",
    already: "你已经在候补名单中了，开放名额时我们会第一时间邮件通知你。",
    emailed: "已加入候补名单，确认邮件已发送到 {email}。没收到？请检查垃圾邮件。",
    invalidEmail: "请输入有效的邮箱地址。",
    limit: "操作过于频繁，请一分钟后再试。",
    error: "提交暂时遇到问题，请稍后再试。",
    inviteNote: "Offdesk Cloud 目前为邀请制内测",
    signInLink: "已有账号登录",
    inviteCodeLink: "用邀请码注册",
    downloadLink: "直接下载桌面端",
  },

  phoneDownload: {
    label: "你的邮箱",
    placeholder: "输入你的邮箱地址",
    submit: "把下载链接发到邮箱",
    loading: "发送中…",
    success: "已发送到 {email}。在 Mac 上打开邮件即可安装。没收到？请检查垃圾邮件。",
    invalidEmail: "请输入有效的邮箱地址。",
    limit: "操作过于频繁。请先检查收件箱和垃圾邮件，或复制下方链接。",
    error: "邮件发送失败。请重试，或复制下方链接。",
    or: "或者自己发到电脑",
    share: "分享",
    copy: "复制链接",
    copied: "已复制",
    shareTitle: "在 Mac 上安装 Offdesk",
  },

  home: {
    hero: {
      badge: "你、团队与 AI 队友共享的工作空间",
      titleLine1: "AI 同事不用坐在电脑前。",
      titleLine2: "你也不用。",
      lead: "让智能体在你的电脑上干活。需要你决定时，在手机上点一下。",
      macCta: "下载 Mac 版",
      howCta: "看它怎么工作",
      macNote: "不用注册账号 · Apple 芯片和 Intel 通用",
      macOthers: { before: "也有 ", windows: "Windows", between: " 和 ", linux: "Linux", after: " 版" },
      phoneLead: "Offdesk 先装在电脑上，手机随后扫码连上。",
      phoneNote: "已经在电脑上装好了？",
      phoneLink: "安装手机 App",
      cloudNote: "团队想用云端空间？",
      cloudLink: "加入 Offdesk Cloud 候补名单",
      desktopAlt: "Offdesk 桌面端真实工作空间：左侧空间与对话列表，中间自然对话与一键决策卡片，右侧同步展开的夏季版发布说明文档。",
      mobileAlt: "Offdesk iPhone 端真实界面：离开工位时收到的「待你处理」一键拍板卡片。",
      ecosystemLabel: "自由连接你已经在用的 AI",
      ecosystem: ["Claude Code", "Codex", "Claude", "ChatGPT", "任意 OAuth MCP"],
    },

    why: {
      eyebrow: "为什么我们还要做 Offdesk",
      title: "AI 时代真正的红利，不是让你在桌前更忙，而是把时间还给生活。",
      p1: "市面上已经有很多强大的工具，能帮你同时开十个 AI 窗口、盯着终端飞快干活。它们很强，却默认了一件事：你必须一直坐在电脑前，寸步不离地守着它们。",
      p2: "我们做 Offdesk 的初心恰恰相反。在未来，你的 AI 同事不需要工位，你也不该被锁在工位上。去陪家人、出门散步、享受现实世界里的真实时刻，同时依然保持甚至超越以往的产出——这就是我们叫它 Offdesk 的原因。",
      beforeLabel: "被绑在桌前的 AI 工具",
      beforeTitle: "效率高了，人却更离不开屏幕",
      beforePoints: [
        "同时盯六个并行窗口，生怕哪一个跑偏",
        "翻几百行滚动日志，只为确认做到哪一步",
        "人一离开工位二十分钟，所有进度就卡在半路",
      ],
      afterLabel: "Offdesk",
      afterTitle: "离开工位，工作照常全速推进",
      afterPoints: [
        "立好 AI 档案与规矩，放心交给团队自主推进",
        "只看清晰的任务、文档与画布，十秒掌握全局",
        "关键决策手机轻点一下，放回口袋，继续回到当下",
      ],
    },

    teammates: {
      eyebrow: "放心离开的前提",
      title: "两种队友，同一个工作空间。规矩立好了，才敢真正放手。",
      lead: "你之所以离不开屏幕，是因为 AI 每次都要重新交代背景。在 Offdesk，人类同事和 AI 队友在同一个空间并排协作，每位 AI 都有透明可改的工作档案。",
      shotAlt: "Offdesk 空间与智能体界面：人类同事与 AI 队友并排协作，右侧展示产品搭档的人设、规则与长期记忆档案。",
      highlights: [
        {
          title: "人与 AI，同一份任务列表",
          body: "无论是同事还是 AI 队友，都能被 @ 派活、挂在带短编号的任务（如 OFF-24）上，评论附图、按各自时区看截止时间。",
        },
        {
          title: "透明可调教的 AI 工作档案",
          body: "随时查看并修改每位 AI 的人设（Soul）、规矩（Rules）与长期记忆（Memory）——规矩定清楚，越共事越懂你。",
        },
        {
          title: "按项目自然隔离的 Spaces",
          body: "夏季发布、客户增长、日常运营各自独立成空间，人员、AI 与文档井井有条，互不干扰。",
        },
      ],
    },

    deliverables: {
      eyebrow: "回来只看结果，不翻聊天记录",
      title: "任务、文档、画布与文件，整齐摆在对话旁边。",
      lead: "离开工位半天回来，不需要在几十屏聊天记录里翻找结论。AI 产出的真实交付物，已经整整齐齐摆在工作区右侧等你审阅。",
      tabs: [
        {
          id: "tasks",
          label: "任务与进展",
          caption: "带短编号（OFF-24）的共享任务、人与 AI 共同推进、按时区显示截止时间与每日晨间摘要——甚至随手丢张截图就能让 AI 起草任务。",
          shotAlt: "Offdesk 任务列表与详情面板：清晰展示人类评论与 AI 发起的待你拍板卡片。",
        },
        {
          id: "canvas",
          label: "文档与互动画布",
          caption: "所见即所得 Markdown 文档（带版本防覆盖），加上 AI 直接生成的视觉方案与原型画布，并排对比、十秒定稿。",
          shotAlt: "Offdesk 实时互动画布：在对话右侧直接预览并对比两版首页视觉方案。",
        },
        {
          id: "files",
          label: "文件与成果预览",
          caption: "不用在十个文件夹和软件之间切来切去，方案文档、表格、PDF 与项目文件直接在 Offdesk 里清晰审阅。",
          shotAlt: "Offdesk 文件浏览与预览界面：直接审阅办公室 Mac Studio 上的夏季版发布说明文档。",
        },
      ],
    },

    offdesk: {
      eyebrow: "真正的 Off-desk 时刻",
      title: "关键时刻手机轻点一下，放回口袋，继续陪身边的人。",
      lead: "AI 自主跑完 90% 的日常推进；只有真正需要你做判断时，才在「待你处理」里递上一张干净卡片——点完即继续，不打断你的生活。",
      cards: [
        {
          tag: "待你处理",
          title: "轻点选项，不用在手机上敲长字",
          body: "AI 提问（最多 6 个清晰选项）、重要操作审批与成果验收全部收拢于此。点一下，AI 立刻接着干。",
          shot: "hero-mobile",
          alt: "Offdesk 手机端「待你处理」一键决策卡片，清晰列出三个发布时间选项。",
        },
        {
          tag: "随时查阅",
          title: "30 秒读完整理好的交付摘要",
          body: "餐桌旁、散步路上或通勤途中，打开 iPhone 或 Android 就能舒服读完 AI 写好的发布说明与检查清单。",
          shot: "mobile-reading",
          alt: "在 Offdesk 手机端清爽阅读《夏季版发布说明》与上线检查清单。",
        },
        {
          tag: "扫码秒连",
          title: "扫一下连上电脑，端到端加密",
          body: "iPhone（TestFlight 现已开放）与 Android 均已就绪；重要消息原生推送直达，错过还有邮件兜底。",
          shot: "mobile-pair",
          alt: "Offdesk 扫码配对手机界面，带端到端加密标识。",
        },
      ],
    },

    connect: {
      eyebrow: "你的 AI，你的电脑，你的自由",
      title: "电脑留在工位安静干活，人可以去任何地方。",
      lead: "只有一个统一的 Offdesk，不再拆分云端和终端工具。通过开放 MCP 接入你已在用的 AI，再连上你自己的电脑——文件留在本地，人在哪都能稳稳掌控。",
      shotAlt: "Offdesk 连接面板：左侧为开放 OAuth 2.1 MCP 接入的 Claude Code、Codex、Claude 与 ChatGPT，右侧为端到端加密在线的个人电脑与 iPhone。",
      pillars: [
        {
          badge: "开放 MCP · OAuth 2.1",
          title: "一次登录授权，接上你已在用的 AI",
          body: "把 Claude Code、Codex、Claude、ChatGPT 或任意 MCP 客户端指向 https://app.offdesk.so/api/mcp。不用复制粘贴 API Key，AI 即可自动领任务、报进度、发提问、交作业。",
        },
        {
          badge: "本地优先 · 端到端加密",
          title: "私有文件与代码，始终留在你自己的电脑里",
          body: "把 Offdesk 开在办公室的 Mac Studio 或家里的笔记本上。本地文件、私有项目与内网工具原地运行不上传云端，通过端到端加密通道与你的手机实时联动。",
        },
      ],
    },

    download: {
      eyebrow: "全平台同步",
      title: "一个 Offdesk，打通桌面、手机与网页。",
      lead: "下载原生应用，或在浏览器里直接打开。桌面端与 Android 均支持自动更新，国内镜像高速直连。",
      platforms: [
        { name: "macOS", detail: "Apple 芯片与 Intel 通用 .dmg", action: "下载", href: "/download/mac?start=1" },
        { name: "Windows", detail: "Windows 10 / 11 · 用来连接已有的 Hub", action: "下载", href: "https://offdesk.so/windows" },
        { name: "Linux", detail: "AppImage、.deb 与 .rpm", action: "下载", href: "https://offdesk.so/linux" },
        { name: "iPhone", detail: "原生 iOS · TestFlight 现已开放", action: "TestFlight", href: "https://testflight.apple.com/join/rV4ktaGv" },
        { name: "Android", detail: "原生 Android · APK 直装", action: "下载 APK", href: "https://offdesk.so/apk" },
        { name: "网页版", detail: "打开 app.offdesk.so 即刻使用", action: "登录", href: "https://app.offdesk.so/sign-in" },
      ],
      closingBadge: "Offdesk Cloud · 邀请制内测",
      closingTitle: "把屏幕留给 AI，把时间还给生活。",
      closingLead: "目前仅限邀请注册，留下邮箱加入 Waitlist，我们每周按批次发送内测邀请码。",
      closingPrimary: "下载 Offdesk",
      closingSecondary: "登录网页版",
      selfHostSummary: "给技术团队：自托管 Hub 命令与开源代码仓库",
      selfHostLead: "想在 Linux 服务器、NAS、无头 Mac mini 或 Windows 电脑上单独部署本地 Hub，而不安装桌面端？一行命令即可启动：",
      selfHostCommand: "curl -fsSL https://offdesk.so/install | sh",
      selfHostCommandLabel: "macOS / Linux",
      selfHostWindowsCommand: "irm https://offdesk.so/install.ps1 | iex",
      selfHostWindowsLabel: "Windows 10 / 11（PowerShell）",
      copyLabel: "复制",
      copiedLabel: "已复制",
      githubLabel: "前往 GitHub 查看源码 →",
    },
  },

  macGuide: {
    title: "三步装好 Offdesk",
    started: "下载已经开始。没有反应？",
    retry: "重新下载",
    idle: "Apple 芯片和 Intel 通用，不用注册账号。",
    download: "下载 Mac 版",
    others: "其他系统",
    file: "Offdesk.dmg",
    applications: "应用程序",
    openTitle: "打开“Offdesk”？",
    openBody: "这是从互联网下载的 App。",
    open: "打开",
    steps: [
      { title: "打开下载好的文件", body: "在浏览器的下载列表里，点 Offdesk 的 .dmg 文件。" },
      { title: "拖进「应用程序」", body: "把 Offdesk 图标拖到右边的文件夹。" },
      { title: "打开 Offdesk", body: "从「应用程序」里打开。系统会问一次，点「打开」。" },
    ],
    phone: "手机先不用管。电脑装好后，会给你一个二维码。",
  },

  features: {
    eyebrow: "全部功能",
    title: "一个统一的 Offdesk，装下人、团队与 AI 的全部协作。",
    lead: "围绕一个简单初心打造：让 AI 队友替你守在屏幕前，你去享受真实生活，同时保持超高生产力。",
    sections: [
      {
        id: "teammates",
        title: "人类同事、AI 队友与空间（Spaces）",
        lead: "在一个共享工作空间里，人与 AI 用同一套清晰的协作语言。",
        items: [
          { title: "按项目清晰分区的 Spaces", body: "把产品发布、客户增长、日常运营分到不同空间，人与 AI 队友、任务和文档自然隔离。" },
          { title: "透明可调教的 AI 档案", body: "用大白话定义每位 AI 队友的人设（Soul）、规矩（Rules）和长期记忆（Memory），随时可改。" },
          { title: "人与 AI 同一份任务列表", body: "带短编号（如 OFF-24），支持 @ 派活、评论附图，并按每位成员所在时区显示截止时间。" },
        ],
      },
      {
        id: "deliverables",
        title: "任务、文档、互动画布与文件",
        lead: "离开工位再回来，一眼看到整齐的成果，而不是翻不完的聊天记录。",
        items: [
          { title: "任务清单与晨间摘要", body: "随手贴一张截图就能让 AI 起草任务；每天早 8 点自动汇总团队和 AI 的最新进展。" },
          { title: "紧挨对话的文档协作", body: "所见即所得 Markdown 编辑、多人协作版本防覆盖，在手机上同样清爽易读。" },
          { title: "实时互动画布（Live Canvas）", body: "让 AI 直接产出可点击评审的视觉方案、架构图和页面原型，并排对比快速拍板。" },
          { title: "本地与工作区文件预览", body: "无需切换软件，直接在工作区右侧审阅文档、代码、表格与 PDF。" },
        ],
      },
      {
        id: "needs-you",
        title: "待你处理与手机端体验",
        lead: "不在电脑前，也能用最低打扰做出关键决定。",
        items: [
          { title: "所有待拍板事项汇聚一处", body: "AI 发起的带选项提问（最多 6 个一键选项）、操作审批、待验收成果与受阻卡点全部集中呈现。" },
          { title: "原生推送 + 邮件兜底", body: "iPhone（TestFlight）与 Android 推送即时送达；若未及时查看，系统自动发邮件提醒。" },
          { title: "3 秒扫码加密配对", body: "手机扫一下桌面二维码即可建立端到端加密连接，安全省心。" },
        ],
      },
      {
        id: "agents",
        title: "开放 MCP 与你自己的电脑",
        lead: "通过 https://app.offdesk.so/api/mcp 连接常用 AI，并无缝联动你的 Mac / Windows / Linux 电脑。",
        endpointLabel: "MCP 服务地址",
        endpoint: "https://app.offdesk.so/api/mcp",
        items: [
          { title: "OAuth 2.1，告别手动填 API Key", body: "点一次登录授权，就能把 Claude Code、Codex、Claude、ChatGPT 或任意 MCP 客户端接入工作空间。" },
          { title: "完整协作工具集", body: "支持读取与更新任务文档、领任务（start_work）、报进度（post_update）、发起提问（ask_user / wait_for_answer）和提交成果（finish_work）。" },
          { title: "本地优先与端到端加密", body: "私有代码库、本地文件夹和内网工具留在你自己电脑上原地运行，不上传第三方服务器。" },
        ],
        clientsTitle: "快速接入",
        clients: [
          { name: "Claude Code", commands: ["claude mcp add --transport http -s user offdesk https://app.offdesk.so/api/mcp"], how: "然后在 Claude Code 里运行 /mcp 完成登录授权。" },
          { name: "Codex", commands: ["codex mcp add offdesk --url https://app.offdesk.so/api/mcp", "codex mcp login offdesk"], how: "第二条命令会自动打开浏览器完成登录。" },
          { name: "Claude 应用与 claude.ai", commands: [], how: "设置 › 连接器 › 添加自定义连接器，粘贴 https://app.offdesk.so/api/mcp。" },
          { name: "ChatGPT", commands: [], how: "设置 › 应用与连接器 › 创建，填入地址并选择 OAuth。" },
        ],
      },
      {
        id: "apps",
        title: "全平台应用",
        lead: "一个统一的 Offdesk，覆盖所有设备。",
        items: [
          { title: "macOS、Windows 与 Linux", body: "提供 Apple 芯片/Intel 通用包（.dmg）、Windows（.msi）与 Linux（AppImage / .deb / .rpm），支持静默自动更新。" },
          { title: "iPhone 与 Android", body: "iPhone 原生应用已上线 TestFlight；Android 提供直装 APK，支持原生推送和系统截图分享建任务。" },
          { title: "网页版 app.offdesk.so", body: "在任意浏览器打开 app.offdesk.so 即可直达你的完整工作空间。" },
        ],
      },
    ],
    closing: {
      title: "把屏幕留给 AI，把时间还给生活。",
      body: "Offdesk Cloud 目前为邀请制内测，留下邮箱加入 Waitlist，名额开放后第一时间邀请你。",
      primary: "加入 Waitlist",
      secondary: "登录网页版",
    },
  },

  legal,
};

export default zh;
