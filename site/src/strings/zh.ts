import type { Strings } from "./index";
import { legal } from "./legal";

const zh: Strings = {
  meta: {
    siteName: "Offdesk",
    homeTitle: "Offdesk：移动式 vibe coding，手机上推进整个项目",
    homeDescription: "Claude Code、Codex 和 Antigravity 在你的电脑上干活。派任务、改表格、看文档和设计稿，拿起手机就能做。",
    featuresTitle: "功能总览 — Offdesk",
    featuresDescription: "Offdesk 的任务、文档、画布、AI 队友、手机端、MCP 接入和各平台应用。",
    macTitle: "在 Mac 上安装 Offdesk",
    macDescription: "下载、拖进「应用程序」、打开：三步装好 Offdesk 桌面端。",
    privacyTitle: "隐私政策 — Offdesk",
    privacyDescription: "Offdesk 保存什么、为什么保存、由谁处理，以及如何删除你的账号。",
    termsTitle: "服务条款 — Offdesk",
    termsDescription: "使用 offdesk.so 与 Offdesk 各端应用的条款。",
    ogAlt: "Offdesk：移动式 vibe coding，手机上推进整个项目",
  },

  chrome: {
    skip: "跳到正文",
    homeLabel: "Offdesk 首页",
    navLabel: "主导航",
    menu: "菜单",
    nav: {
      features: "功能",
    },
    signIn: "登录",
    getApp: "下载应用",
    footer: {
      tagline: "移动式 vibe coding，手机上推进整个项目。",
      product: "产品",
      why: "为什么做它",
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
    submit: "加入 waitlist",
    loading: "提交中…",
    success: "已加入 Offdesk Cloud waitlist，开放名额时会发邮件给你。",
    already: "你已经在 waitlist 里了，开放名额时会发邮件给你。",
    emailed: "已加入 waitlist，确认邮件已发到 {email}。没收到？请看看垃圾邮件。",
    invalidEmail: "请输入有效的邮箱地址。",
    limit: "操作过于频繁，请一分钟后再试。",
    error: "提交暂时遇到问题，请稍后再试。",
    inviteNote: "Offdesk Cloud 目前是邀请制",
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
      titleLine1: "移动式 vibe coding，",
      macCta: "下载 Mac 版",
      learnCta: "了解更多",
      also: "也有",
      phoneLead: "先在电脑上安装，再用手机扫码连上。",
      phoneNote: "已经在电脑上装好了？",
      phoneLink: "安装手机 App",
    },


    demos: {
      label: "示例",
      items: [
        { id: "tasks", label: "派任务", line2: "手机上把活派给 AI。", lead: "建个任务交给 AI，它在你电脑上做，进度写回任务里。", desk: "desk-tasks", phone: "tasks-small", alt: "电脑和手机上是同一张任务表，人和 AI 的任务排在一起。" },
        { id: "agents", label: "多个 AI", line2: "几个 AI 同时干活。", lead: "Claude Code、Codex 和 Antigravity 各做各的，谁在做什么一眼看清。", desk: "desk-rules", phone: "phone-agents", alt: "手机上列着四个 AI 和各自在做的事；电脑上是其中一个 AI 的对话和你给它定的规矩。" },
        { id: "reply", label: "回复 AI", line2: "AI 来问，回一句就行。", lead: "AI 拿不准时会在对话里列出选项和建议，选一个它就接着做。", desk: "desk-work", phone: "phone-eng", alt: "AI 在对话里列出两个选项并说明推荐哪个，用户回了一句，AI 接着做。" },
        { id: "design", label: "看设计稿", line2: "路上就能看设计稿。", lead: "AI 做的两版页面并排放在画布上，手机上直接挑。", desk: "desk-canvas", phone: "phone-canvas", alt: "画布上并排放着两版首页，手机上打开的是同一张画布。" },
        { id: "table", label: "改表格", line2: "表格随手改。", lead: "AI 整理的表格，电脑和手机上是同一份，都能改。", desk: "desk-table", phone: "phone-table", alt: "电脑和手机上打开同一张表格《用户最想要的功能》，带人数、状态和负责人。" },
        { id: "doc", label: "看文档", line2: "文档打开就能看。", lead: "AI 写的文档在 App 里直接打开，不用等回到电脑前。", desk: "desk-doc", phone: "phone-doc", alt: "电脑和手机上打开同一篇文档《夏季版发布说明》。" },
      ],
    },

    why: {
      eyebrow: "为什么做 Offdesk",
      title: "AI 越用越多，项目却越来越难看清。",
      p1: "Claude Code 在做一件事，Codex 在做另一件，进度全靠你自己记。",
      p2: "工作不该被工位限制。这推动我们开发了 Offdesk：AI 对话、任务、文档、表格和画布都在一个 App 里，电脑和手机上都能用。",
    },




    download: {
      eyebrow: "下载",
      title: "电脑、手机、网页都能用。",
      lead: "桌面端和 Android 自动更新，国内有镜像。",
      platforms: [
        { name: "macOS", detail: "Apple 芯片与 Intel 通用 .dmg", action: "下载", href: "/download/mac?start=1" },
        { name: "Windows", detail: "Windows 10 / 11 · 连接已有 Hub", action: "下载", href: "https://offdesk.so/windows" },
        { name: "Linux", detail: "AppImage、.deb 与 .rpm", action: "下载", href: "https://offdesk.so/linux" },
        { name: "iPhone", detail: "通过 TestFlight 安装", action: "安装", href: "https://testflight.apple.com/join/rV4ktaGv" },
        { name: "Android", detail: "APK 安装包", action: "下载", href: "https://offdesk.so/apk" },
        { name: "网页版", detail: "app.offdesk.so", action: "登录", href: "https://app.offdesk.so/sign-in" },
      ],
      selfHostSummary: "自己部署 Hub",
      selfHostLead: "不装桌面端，也可以在 Linux、NAS、Mac mini 或 Windows 电脑上单独运行 Hub：",
      selfHostCommand: "curl -fsSL https://offdesk.so/install | sh",
      selfHostCommandLabel: "macOS / Linux",
      selfHostWindowsCommand: "irm https://offdesk.so/install.ps1 | iex",
      selfHostWindowsLabel: "Windows 10 / 11（PowerShell）",
      copyLabel: "复制",
      copiedLabel: "已复制",
      githubLabel: "在 GitHub 上看源码 →",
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
    title: "Offdesk 能做什么",
    sections: [
      {
        id: "teammates",
        title: "同事、AI 队友和空间",
        items: [
          { title: "按项目分空间", body: "产品、增长、运营各用一个空间，人、任务和文档不混在一起。" },
          { title: "AI 档案", body: "用大白话写每位 AI 队友的人设、规则和记忆，随时能改。" },
          { title: "共用任务表", body: "每个任务有编号（如 OFF-24），可以 @ 同事或 AI，截止时间按各自时区显示。" },
        ],
      },
      {
        id: "deliverables",
        title: "任务、文档、画布和文件",
        items: [
          { title: "截图建任务，每日总结", body: "贴一张截图，AI 帮你起草任务。每天早上 8 点收到昨天的总结。" },
          { title: "文档", body: "可视化 Markdown 编辑，多人同时改也不会互相覆盖。" },
          { title: "画布", body: "AI 做的设计稿、架构图和页面原型可以直接点开，并排对比。" },
          { title: "文件预览", body: "在对话旁边打开电脑里的文档、代码、表格和 PDF。" },
        ],
      },
      {
        id: "mobile",
        title: "手机端",
        items: [
          { title: "同一个对话", body: "电脑上的对话，手机上接着聊。" },
          { title: "邮件提醒", body: "任务派给你、有人评论或提到你、任务快到期时，会发邮件。" },
          { title: "扫码配对", body: "用手机扫电脑上的二维码，连接端到端加密。" },
        ],
      },
      {
        id: "agents",
        title: "MCP 和你自己的电脑",
        endpointLabel: "MCP 服务地址",
        endpoint: "https://app.offdesk.so/api/mcp",
        items: [
          { title: "OAuth 登录", body: "授权一次就能接入 Claude Code、Codex、Claude、ChatGPT 或其他 MCP 客户端，不用填 API Key。" },
          { title: "MCP 工具", body: "AI 可以读写任务和文档，领任务（start_work）、报进度（post_update）、写评论（add_comment）、交成果（finish_work）。" },
          { title: "在你自己的电脑上运行", body: "代码库、本地文件夹和内网工具都留在你的电脑上。" },
        ],
        clientsTitle: "快速接入",
        clients: [
          { name: "Claude Code", commands: ["claude mcp add --transport http -s user offdesk https://app.offdesk.so/api/mcp"], how: "然后在 Claude Code 里运行 /mcp 登录。" },
          { name: "Codex", commands: ["codex mcp add offdesk --url https://app.offdesk.so/api/mcp", "codex mcp login offdesk"], how: "第二条命令会自动打开浏览器完成登录。" },
          { name: "Claude 应用与 claude.ai", commands: [], how: "设置 › 连接器 › 添加自定义连接器，粘贴 https://app.offdesk.so/api/mcp。" },
          { name: "ChatGPT", commands: [], how: "设置 › 应用与连接器 › 创建，填入地址并选择 OAuth。" },
        ],
      },
      {
        id: "apps",
        title: "各平台应用",
        items: [
          { title: "macOS、Windows 和 Linux", body: "macOS（.dmg，Apple 芯片和 Intel 通用）、Windows（.msi）、Linux（AppImage / .deb / .rpm），自动更新。" },
          { title: "iPhone 和 Android", body: "iPhone 通过 TestFlight 安装，Android 下载 APK。" },
          { title: "网页版", body: "在浏览器里打开 app.offdesk.so。" },
        ],
      },
    ],
    closing: {
      title: "团队使用 Offdesk Cloud",
      body: "共享任务表，每天早上 8 点收到昨天的总结。",
      primary: "加入 waitlist",
      secondary: "登录网页版",
    },
  },

  legal,
};

export default zh;
