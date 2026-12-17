import type { Dict } from "./en";

const repo = "https://github.com/zalify/offdesk";

const zh: Dict = {
  chrome: {
    skip: "跳到正文",
    homeLabel: "Offdesk 首页",
    navLabel: "主导航",
    nav: {
      download: "下载",
      how: "架构原理",
      away: "远程访问",
      docs: "文档",
      cli: "Agent 与 CLI",
    },
    discordLabel: "Offdesk 的 Discord",
    githubLabel: "Offdesk 的 GitHub",
    language: "语言",
    languageLabel: "语言：{name}。选择其他语言",
    footer: {
      madeBy: "由 {zalify} 打造",
      tagline: "自托管 AI Agent 协作工作台",
      gettingStarted: "快速入门",
      tunnel: "隧道指南",
      security: "安全模型",
      releases: "发布说明",
    },
    copy: "复制",
    copied: "已复制",
    copyFailed: "按 ⌘C",
  },

  home: {
    title: "Offdesk — 离开工位，依然指挥你的 AI 团队",
    description:
      "本地优先、自托管的 AI Agent 协作工作台与远程指挥中心。为每个 Agent 设定角色、规矩与记忆，在桌面端和手机端随时推进实时对话、审批决策、审阅文档画布、任务看板与跨机器文件。",
    hero: {
      badge: "开源 · 本地优先 AI 协作工作台",
      title: "离开工位，<br class=\"sm:hidden\" />依然指挥你的 AI 团队。",
      lead: "把你自己的电脑变成 AI 协作工作台。为每个 Agent 设定角色、规矩与长期记忆，无论在桌面端还是手机上，都能随时推进对话、一键拍板决策、审阅文档画布与任务看板。",
      downloadMac: "下载 Mac 版",
      allDownloads: "全部下载",
      copyInstallLabel: "复制安装命令",
      note: "通用 Mac App（支持 Apple silicon 与 Intel，已签名公证），也可用一行命令在 macOS 或 Linux 上部署自托管 Hub。",
      figcaption: "可交互预览：点击上方标签切换查看 Agent 对话与审批、任务看板、文档与画布，以及跨机器文件管理。",
    },
    workbench: {
      tabs: {
        chat: "Agent 与对话",
        tasks: "任务看板",
        docs: "文档与画布",
        machines: "机器与文件",
      },
      spaceName: "Offdesk",
      online: "Hub 在线 · 3 台机器",
      approvePrompt: "是否立即发布 Offdesk v0.51.0 到 TestFlight 与桌面端？",
      approveHint: "16 项 CI 检查已全部通过 · macOS 公证安装包 + iOS IPA + Android APK 就绪",
      approveBtn: "批准并发布",
      approvedBtn: "已批准 · 发布中",
      holdBtn: "暂缓复核",
      heldBtn: "已暂缓复核",
    },
    proofLabel: "核心特性一览",
    proof: [
      { key: "Agent 档案", value: "角色、规矩与跨会话记忆" },
      { key: "结构化产出", value: "对话、文档、画布与任务看板" },
      { key: "全端原生同步", value: "macOS、Windows、Linux、iOS 与 Android" },
      { key: "不绑定模型", value: "Claude Code、Codex、Gemini 与 OpenCode" },
      { key: "本地优先开源", value: "自托管 SQLite Hub（MIT），可选云同步" },
    ],
    beats: {
      kicker: "工作台能力",
      title: "专为“离开电脑也能推进工作”而设计。",
      items: [
        {
          label: "01 · Agent 档案",
          title: "有角色、有规矩、有记忆的 AI 队友",
          body: "按 Space 组织你的 AI 团队。每个 Agent 都有持续演进的档案——明确职责（Soul）、不可逾越的工程规矩（Rules）与踩坑记忆（Memory），底层兼容 Claude Code、Codex、Gemini CLI 或 OpenCode。",
        },
        {
          label: "02 · 实时对话与在线审批",
          title: "看清晰步骤与结论，而不是翻滚屏日志",
          body: "用结构化线程跟进执行步骤、代码改动与产物链接。当 Agent 遇到需要拍板的产品或发版决策，在手机上点一下卡片就能让它继续推进。",
        },
        {
          label: "03 · 文档、画布与任务看板",
          title: "所有产出沉淀在同一个工作空间",
          body: "Agent 不只是聊天：它直接产出长文档、可交互视觉画布、结构化数据表，并维护任务状态——全部存在你的 Hub SQLite 中，桌面端与手机端天然一致。",
        },
      ],
    },
    start: {
      title: "三步搭好你的 AI 协作工作台。",
      steps: [
        {
          label: "第 01 步",
          title: "在 macOS 或 Linux 上启动 Hub",
          body: "在常开的那台 Mac 上打开 Offdesk，一键设为 Hub：开机自启、异常自愈，自托管无需任何厂商账号。在 Linux 服务器或 NAS 上，一行命令即可安装同样的 Hub：",
        },
        {
          label: "第 02 步",
          title: "扫码配对手机，或浏览器直连",
          body: '用 Offdesk iOS 或 Android App 扫描加密配对码，建立端到端加密连接；也可以运行 <span class="inline-code">offdesk link</span> 生成浏览器访问链接。',
        },
        {
          label: "第 03 步",
          title: "创建 Space 与你的 AI 队友",
          body: "挂载你的项目目录，配置你的 Agent 角色与规矩即可开工。离开工位后，所有对话、文档、画布、任务与后台会话都在你的机器上持续运转。",
        },
      ],
      readGuide: "阅读 Mac 安装指南",
      iphone: "iPhone App",
      android: "Android App",
      orBrowser: "或任意手机浏览器",
    },
    download: {
      title: "桌面端、移动端与自托管服务，全端同步。",
      lead: "Mac App 既是常开机器上的本地 Hub，也是原生工作台客户端；Windows、Linux、iPhone、Android 和浏览器均可无缝连接同一个 Hub。",
      mac: {
        body: "通用安装包，同时支持 Apple silicon 与 Intel，已通过 Developer ID 签名与苹果公证。在常开 Mac 上一键当 Hub，在其他 Mac 上作为客户端。",
        button: "下载 .dmg",
        meta: "macOS 11+ · 通用版 · .dmg",
      },
      windows: {
        body: "原生桌面端工作台客户端，可通过局域网、加密隧道或 offdesk.so 连接你的 Mac / Linux Hub。",
        button: "下载 .msi",
      },
      linux: {
        body: "适用于 Linux 桌面的客户端；若要把 Linux 机器设为常开 Hub，直接使用右侧一行命令安装为系统服务。",
        button: "下载 .AppImage",
        meta: "x64 · .AppImage · .deb 与 .rpm 见{release}",
        release: "发布页面",
      },
      iphone: {
        body: "原生 Swift 壳 + iOS 客户端，通过 TestFlight 安装。打开扫码即可与你的 Hub 建立端到端加密连接。",
        button: "加入 TestFlight",
      },
      android: {
        body: '官方签名 APK 直接安装。现代手机优先选 <span class="inline-code">arm64-v8a</span>，不确定可选 <a href="/apk/universal">通用版</a>。',
        button: "下载 APK",
      },
      cli: {
        title: "Hub、Node 与 CLI",
        body: "单二进制 Rust 套件，适用于无屏服务器、NAS 与 VPS。支持 Linux 与 macOS（x64 / arm64）。",
      },
    },
    how: {
      title: "本地优先 Rust Hub，出站节点，全端原生客户端。",
      items: [
        {
          title: "Hub（SQLite + 同步中心）",
          body: "基于 Rust（Axum + SQLite）构建并内置 Coss UI 网页工作台。统一托管 Space、Agent 档案、对话线程、文档画布与任务状态，并在多设备间实时同步。",
        },
        {
          title: "机器节点（Machine Node）",
          body: "部署在你名下的每台 Mac、Linux 服务器、NAS 或 VPS 上。节点通过 WebSocket 主动向外连接 Hub，无需公网 IP 或开放入站端口，项目文件与底层持久化会话全程留在本地。",
        },
        {
          title: "全端原生与 Web 客户端",
          body: "桌面端采用 Coss UI + Tauri，移动端采用原生 Swift / Android 壳，并配套可脚本化的 Rust CLI。通过端到端加密配对，即使穿过公网隧道也保持端到端私密。",
        },
      ],
      note: "你的源代码、模型密钥与协作记录全部保存在你自己硬件上的 Hub SQLite 中。在结构化对话与交付物界面之下，底层依然由持久化本地会话兜底，网络断开或切出应用都不会中断任务。",
    },
    away: {
      title: "局域网内私密运行，出门也能安全直连。",
      body: [
        "开源 Hub 可直接跑在你的 Mac、Linux 工作站、NAS 或 VPS 上，所有节点出站接入，不需要在路由器上暴露端口。",
        `出门在外需要远程访问？只需在 Hub 旁配合 Cloudflare Tunnel 或 <a href="${repo}/blob/main/docs/setup-public.md#tailscale">Tailscale</a>，即可获得免开端口的 HTTPS 远程连接。`,
        `通过二维码配对的 Offdesk 桌面端与手机端支持 App 与 Hub 之间端到端加密（E2EE），即使经过第三方隧道也无法窥探内容。详见 <a href="${repo}/blob/main/docs/encrypted-connections.md">加密连接指南</a>。`,
      ],
      tunnelGuide: "隧道配置指南",
      lanSetup: "局域网设置",
      pairing: "端到端加密配对",
      cloudSetup: "云端中继说明",
      homeTitle: "自建 Cloudflare Tunnel 远程访问",
      homeBody:
        '在 Cloudflare 控制台将隧道指向 <span class="inline-code">server:4317</span>，把 Token 填入 <span class="inline-code">.env</span> 后启动：',
      copyTunnelLabel: "复制隧道启动命令",
      homeAfter:
        "随后在 Offdesk 手机端扫码即可启用端到端加密连接；如需普通浏览器访问，按教程配置 OAuth 登录即可。",
      cloudBadge: "可选云服务",
      cloudBody:
        "不想折腾网络与隧道？托管版 offdesk.so 提供可选的加密远程中继与团队云端同步服务。本地自托管永远不强制绑定账号：Hub、Node 与 CLI 以 MIT 开源，客户端以 FSL-1.1-MIT 开放源码。",
    },
    more: {
      title: "多台机器、任意 Agent，一部手机随身统筹。",
      machines: {
        title: "把所有机器收进同一个工作台",
        body: "家里的 Mac Studio、公司的 Linux 编译机、NAS 和云主机——在 Offdesk 里点击<strong>添加机器</strong>并粘贴一行接入命令，文件目录、代码仓与 Agent 立刻上线。",
      },
      agents: {
        title: "兼容你正在用的所有 AI 工具",
        body: "Offdesk 不强绑特定厂商或模型，继续用你现有的订阅、本地 dotfiles、MCP 服务与 Git Worktree。",
        anyCli: "任意 CLI / MCP",
      },
      phone: {
        title: "在 iPhone 与 Android 上随时审阅与拍板",
        body: [
          "出门在外也能直接看 Agent 产出的方案文档与视觉画布、检查文件改动、点击内联审批卡片推进流程，并在不同 Space 间自由切换。",
          `需要亲自动手微调时，也能一键切入底层实时会话，并支持自定义快捷按键与一键确认（<a href="${repo}/blob/main/docs/terminal-keys.md">快捷键说明</a>）。`,
          "<strong>iPhone / iPad：</strong>通过公开 TestFlight 安装。<strong>Android：</strong>下载官方签名 APK，支持应用内自动检查更新。",
        ],
        android: "下载 Android APK",
        universal: "下载通用版 APK",
        iphone: "iPhone · TestFlight",
        heroAlt: "Offdesk 桌面端与移动端协同工作界面",
        iosAlt: "Offdesk iPhone App 连接家中 Mac Hub 的实拍画面",
        stillAlt: "手机上的 Offdesk 工作台界面",
        caption: "Offdesk iOS 客户端实时连接家中 Mac Hub。",
      },
    },
    cli: {
      title: "面向自治 Agent 的原生 CLI 与 MCP 工具链。",
      lead: "Agent 可直接通过 offdesk CLI 与 MCP 工具融入工作空间——建任务、写产出文档、发起带选项的决策提问、沉淀长期记忆，同时也完整保留后台会话的脚本化编排能力。",
      body: `每个 Agent 或自动化流水线都可签发独立作用域的 Token，按需命名、随时单独吊销。<a href="${repo}/blob/main/SECURITY.md">查看安全模型</a>`,
      copyLabel: "复制 CLI 示例",
    },
    compare: {
      title: "与同类工具对比",
      note: "各项目信息均依据其公开文档整理，参考来源详见仓库 README。",
      project: "项目",
      columns: [
        "工作台与交付能力",
        "多机统一 Hub",
        "数据与流量归属",
        "Agent 与 CLI 协作",
        "自托管支持",
      ],
      rows: [
        ["Space、Agent 档案、实时对话、文档画布、任务看板、文件与底层会话", "一个 Hub 纳管任意数量机器", "自有 SQLite Hub（可选 offdesk.so）", "工作台 CLI + MCP + 会话编排", "支持（Hub MIT + 客户端 FSL）"],
        ["云端 Claude Code 会话远程查看", "多机聚合在一个列表", "Anthropic 服务器", "未公开文档", "不支持"],
        ["浏览器远程终端", "每台机器独立服务", "自行选择：局域网 / Tailscale / Cloudflare", "仅支持启动命令", "支持，MIT"],
        ["封装 Claude / Codex 的移动端对话", "支持多机 spawn", "默认走厂商云，端到端加密", "create / send / history / wait", "可选，MIT"],
        ["Agent 会话通知与对话", "支持多 Agent", "默认走厂商云", "CLI 与 REST", "可选，Apache-2.0"],
        ["面向 CLI Agent 的终端与 Worktree 管理", "通过 SSH Worktree 管理多机", "默认走厂商中继或局域网", "终端 create / send / read / wait", "支持，MIT"],
      ],
    },
    close: {
      title: "把你的 AI 团队带离工位。",
      lead: "在你的 Mac 或 Linux 上装好 Offdesk，建起你的专属 AI 团队，随时随地保持交付节奏。",
      iphone: "iPhone App",
      android: "Android App",
    },
  },

  tunnel: {
    title: "Offdesk 搭配 Cloudflare Tunnel",
    description:
      "无需开放端口，从任何地方访问家里的 Offdesk Hub：完整的 Cloudflare Tunnel 内网穿透设置指南。",
    heading: "使用 Cloudflare Tunnel",
    lead: "适用于放在 NAS 或家里台式机上的 Hub。<code>cloudflared</code> 运行在 Hub 旁边，<em>主动向外</em>连接 Cloudflare，再由 Cloudflare 通过 HTTPS 提供你的域名。不用端口转发，不用动态 DNS，不用续期证书，而且在 CGNAT 后面也能用，那种环境下连端口转发都做不到。",
    intro: `对于普通浏览器连接，Cloudflare 会终止 HTTPS，能读取终端流量。App 加密配对在 App 和 Hub 之间加了一层加密，因此隧道里传的是加密后的终端内容。这种模式请参照<a href="${repo}/blob/main/docs/encrypted-connections.md">加密连接指南</a>。你也可以改用 <a href="${repo}/blob/main/docs/setup-public.md#tailscale">tailnet</a>：同样的二进制文件，中间没有第三方。`,
    needDomain: "你需要一个托管在 Cloudflare 账户上的域名。免费套餐就够了。",
    create: {
      title: "1. 创建隧道",
      body: "Cloudflare Zero Trust 控制台 → Networks → Tunnels → Create a tunnel → <strong>Cloudflared</strong>。起个名字，然后复制它显示的 token，也就是安装命令里 <code>--token</code> 后面那串长字符串。这个 token 是凭据：任何人拿到它，都能以你的隧道的身份提供流量。",
      hostname: "给隧道添加一个公共主机名：",
      field: "字段",
      value: "值",
      subdomain: "Subdomain / domain",
      serviceType: "Service type",
      url: "URL",
      after:
        "<code>server</code> 是 Hub 在 <code>docker-compose.yml</code> 里的服务名，<code>cloudflared</code> 就是靠它通过 compose 网络访问 Hub。从 Cloudflare 到你机器的这一段在隧道里；从 <code>cloudflared</code> 到 Hub 的这一段不会离开 Docker 网络，所以这里用明文 HTTP 没问题。",
    },
    hub: {
      title: "2. Hub",
      envIntro: "<code>docker-compose.yml</code> 旁边的 <code>.env</code>：",
      // Placeholders inside the .env example; the angle brackets are added
      // by the template.
      secretPlaceholder: "openssl rand -hex 32 的输出",
      tokenPlaceholder: "第 1 步得到的 token",
      oauth: `放在互联网上的 Hub 通过 GitHub 或 Google 登录。按照 <a href="${repo}/blob/main/docs/setup-public.md#2-oauth-callback-urls">VPS 指南</a>原样注册 OAuth 回调 URL：Hub 根据 <code>OFFDESK_BASE_URL</code> 生成它们，用隧道也不会改变这一点。然后：`,
      profile:
        "<code>tunnel</code> profile 负责启动 <code>cloudflared</code>；不加它，就只有 Hub 本身，并且仍然只绑定在 <code>127.0.0.1:4317</code>。确认两者都已启动：",
    },
    machines: {
      title: "3. 机器",
      body: "在浏览器里打开 Hub，选择 <strong>Add host</strong>：它会显示一行已填好注册 token 的命令。在你想访问的机器上运行：",
      after:
        "与 Hub 在同一局域网的机器，流量仍会绕到 Cloudflare 再回来。如果你介意，可以改用 Hub 的局域网地址注册它：机器上的 Node 只需要能访问 Hub，并不在乎你的手机用另一个名字访问同一个 Hub。",
    },
    notes: {
      title: "注意事项",
      items: [
        "<strong>任何找到这个 URL 的人都能登录</strong>，和 VPS 方案一样：任何 GitHub 或 Google 账户都能在你的 Hub 上创建账户，没有白名单。Cloudflare Access 可以在整个主机名前面再加一道登录，但所有不是浏览器的客户端，比如 <code>offdesk-node</code>、CLI、Android App，都需要各自的 Access 服务令牌，而机器上的 Node 没有地方放这个令牌。要么把 Access 策略限定在浏览器路径上，要么不用它，依靠 Hub 自己的登录。",
        "<strong>WebSocket 长连接没问题。</strong>机器上的 Node 每 30 秒发一次 ping，浏览器在应用层发 ping，所以路径上的空闲超时不会悄悄断开终端。",
        "<strong>不要用 quick tunnel</strong>（<code>cloudflared tunnel --url</code>，即 <code>*.trycloudflare.com</code> 主机名），除非只是演示。主机名每次重启都会变，你的 OAuth 回调 URL、每台已注册的机器，以及保存了旧地址的手机都会因此失效。",
      ],
    },
    others: `另外两种方式，即 Caddy 后面的 VPS 和 Tailscale，以及三者之间的取舍，见 <a href="${repo}/blob/main/docs/setup-public.md">docs/setup-public.md</a>。`,
  },

  mac: {
    title: "从一台 Mac 开始使用 Offdesk",
    description: "通过真实 App 截图，完成 Mac 首次安装、打开终端和手机扫码连接。",
    eyebrow: "入门教程 · macOS",
    lead: "把常开着的 Mac 变成主机，然后用手机连接它的终端。第一次先在同一局域网内完成连接。",
    preview: "截图版本说明",
    previewText:
      "配图来自 Mac Mini 上的 0.6.4-rc.1 实测。当前正式版已更新手机配对和远程访问引导；以下文字对应新版，旧截图保留当时的 RC 标识和布局。配对页现在通过 Offdesk App / Browser access 两个选项切换用途，下面的下载按钮提供正式版。",
    download: "下载 Mac 正式版",
    phone: "下载手机 App",
    contents: "本页步骤",
    stepLabel: "第 {n} 步",
    openScreenshot: "打开完整截图",
    before: "开始之前",
    needs: [
      "一台保持开机、联网的 Mac，以及它的登录账户。",
      "手机和 Mac 位于同一个局域网：例如 Mac 接路由器网线，手机连接同一路由器的 Wi-Fi。",
      "手机安装 Offdesk：iPhone / iPad 使用 TestFlight，Android 使用官网 APK。",
    ],
    terms:
      "Hub 是管理连接的主机；Node 让这台机器的终端可用。选择将 Mac 作为 Hub 后，App 会一并安装它们。正常的 App 安装流程不需要额外运行 install.sh，也不需要 Docker。",
    // Each step's title starts with its number, "1. …": the template splits
    // it into the step label and the heading.
    steps: {
      install: {
        title: "1. 下载并安装 Mac App",
        body: "从官网的 <a href='/mac'>Mac 下载入口</a>获取安装包，打开 DMG，将 Offdesk 拖入 Applications，再从安装位置打开 App。不要一直从磁盘映像中运行它。",
        extra:
          "如果你使用标准账户，写入系统 Applications 可能需要管理员密码；也可以安装到自己用户目录下的 Applications 文件夹。截图里的 RC 是测试版名称。",
        alt: "Mac 的 DMG 窗口，包含 Offdesk RC App 和 Applications 文件夹入口。",
        caption: "把 App 拖入 Applications，再打开安装后的副本。",
      },
      choose: {
        title: "2. 选择这台 Mac 作为主机",
        body: "首次打开时，找到 <strong>Which machine is this?</strong>，选择 <strong>The one that stays on → Set this machine up</strong>。这表示你希望手机访问这台 Mac 上的终端。",
        extra:
          "只有已经在别处设置过 Hub、现在仅想从这台 Mac 访问它时，才选 <strong>Just connecting</strong>。首次使用不需要先创建账户。",
      },
      ready: {
        title: "3. 等待 Mac 准备完成",
        body: "新版引导会逐项检查下面四件事。让 App 完成检查，再连接手机；不要因为已经看到一个地址就认为安装完成了。",
        checks: [
          "Hub 已启动并可以响应。",
          "这台 Mac 已注册到 Hub。",
          "本机 Node 已上线。",
          "终端工具 tmux 可用。",
        ],
        extra:
          "完成后会出现 <strong>Connect your phone</strong>，再点击 <strong>Pair an encrypted device</strong> 生成配对码。如果检查失败，使用页面上的重试按钮。如果 macOS 询问是否允许 Offdesk 的入站连接，在你要让手机连接的这台 Mac 上允许它。",
      },
      terminal: {
        title: "4. 打开第一个终端",
        body: "点 <strong>Open my terminal</strong>。如果看到 <strong>No terminals yet</strong>，先查看右上角是否是 <strong>Watching / Viewing</strong>：点击它接管控制，再点 <strong>Start terminal</strong>。如果别的设备正在控制终端，先确认自己确实要接管。",
        extra:
          "在终端输入下面这行并按 Enter，应当看到同样的文字返回。此时运行命令的是 Mac，不是手机。",
        alt: "Offdesk 在测试用户的 Mac 终端运行 echo hello from offdesk，并返回 hello from offdesk。",
        caption: "实际终端输入和输出。右上角的控制状态决定能否创建终端或输入。",
      },
      phone: {
        title: "5. 在手机 App 里扫码",
        body: "在 Mac App 中点击 <strong>Phone</strong> 或 <strong>Show me</strong>，打开配对页。选择 <strong>Offdesk App · Recommended</strong>，点击 <strong>Pair an encrypted device</strong>，再用手机 Offdesk 连接首页的 <strong>Scan QR Code</strong> 扫描新生成的加密配对码。按提示允许使用相机。",
        extra:
          "<strong>Browser access</strong> 选项提供浏览器登录码，手机系统相机可以用浏览器打开。<strong>Offdesk App</strong> 选项生成的加密配对码只供 App 内扫描器读取。一次只选一种用途，不需要扫两个码。配对码过期后，在 Mac 上重新生成。",
        alt: "Mac 上的手机连接弹窗，包含局域网地址、手机 App 下载入口和加密配对按钮；二维码及登录链接已遮挡。",
        caption: "旧版截图的二维码和登录链接已隐藏。0.7.1 中先选择 Offdesk App，再生成自己的配对码。",
        after:
          "配对后，应能看到这台 Mac 和已创建的终端。若没有终端可选，先按上一步在 Mac 创建一个。测试时在手机输入一条简单命令，再退出重开手机 App，确认仍能连接。",
      },
      return: {
        title: "6. 离开 App，再回来",
        body: "退出 Mac App 后，Hub 和 Node 服务仍在后台运行；重新打开 App，可以回到之前的终端。关闭 App 与让电脑休眠、关机或退出 macOS 账户不是同一回事。",
        extra:
          "保持 Mac 开机、登录且联网。局域网地址只适合当前网络；要在外面使用，之后再配置远程连接。这里的扫码步骤本身不会让局域网地址变成公网地址。",
      },
      cloud: {
        title: "7. 可选：通过 Offdesk 账户在外面连接",
        body: "通过 Offdesk（offdesk.so）进行的远程访问当前为邀请制测试服务。在 <a href='https://offdesk.so'>offdesk.so</a> 登录并兑换邀请码，再回到 Mac 的 <strong>Set up remote access</strong>，按步骤登录、核对电脑授权信息。远程地址就绪后，再通过 Offdesk App 模式配对手机。",
        extra:
          "验证完整新用户流程时，请从官网安装最新 macOS 和 Android 正式版。iOS 通过 TestFlight 分发；测试组中的可用版本以 TestFlight 显示为准。远程访问设置完成后关闭手机 Wi-Fi，用蜂窝网络确认终端可连接；Mac 必须保持在线。已配对手机可从顶部标题打开 <strong>Hub &amp; connection</strong>。局域网使用可跳过 Offdesk 账户和邀请码。",
      },
    },
    trouble: "如果界面和教程不一样",
    faqs: [
      [
        "看到 Connect a machine / Generate a token",
        "这说明 Hub 里还没有可用机器，不代表手机应该成为主机。先回到 Mac 检查本机是否已完成设置。旧版 0.6.3 的手动恢复方式是：在这台 Mac 的页面点 Generate a token，把生成的整条命令放到这台 Mac 的系统终端执行。这是旧版故障的恢复方式，不是正常安装的必做步骤。",
      ],
      [
        "扫码后进入登录页，或只输入 IP 无法登录",
        "单独的 IP 地址不包含登录信息。普通登录要使用完整登录链接或它对应的二维码；加密配对则使用 App 内扫描器和加密配对码。不要在群聊里分享完整链接或二维码。",
      ],
      [
        "手机连接不上或出现空白页",
        "确认两台设备确实在同一局域网，二维码选择了手机能访问的网络地址；访客 Wi-Fi 可能隔离设备。先在 Mac 确认终端可用，再检查手机的局域网权限。若扫描后黑屏，退出并重新打开 App，记录 App 版本、手机型号及发生步骤；这不应当是每次连接的必需操作。",
      ],
    ] as [string, string][],
    tested: "这篇教程实际验证到了哪一步？",
    testedIntro:
      "2026 年 9 月 7 日，在 Mac Mini 的新建标准账户 offdesk-test 中测试；该账户没有 Offdesk 配置或服务，未预先执行安装脚本。它不是整台机器恢复出厂设置。9 月 10 日又在同一测试账户中备份并重置 App / Hub 配置，验证 0.7.1-rc.1 的自动设置、加密配对码生成、终端输入和重开恢复。该复测保留了系统工具、浏览器状态和旧 tmux 会话。",
    passed: [
      "下载 DMG、拖入用户 Applications、从 Finder 打开。",
      "App 自动安装 Hub / Node，完成注册、上线和 tmux 检查，再显示二维码。",
      "真实终端命令输入输出。",
      "退出重开 App 后保留终端；单独重启测试 Hub 后重新连接。",
    ],
    pending:
      "本轮尚未完成：手机真机扫码与冷启动、测试账户注销重登，以及正式签名公证包的 Gatekeeper 验收。RC 通过了用户授权的首次运行，不能据此宣称正式安装包验证通过。",
    known:
      "测试中也确认了 Watching 状态会隐藏 Start terminal 按钮的引导问题，因此第 4 步明确写出了接管控制的操作。",
    next: "接下来",
    nextText: "先确认同一局域网内使用顺畅，再阅读加密连接和远程访问说明。",
    encryption: "端到端加密说明",
    lan: "局域网排查",
    allDocs: "所有技术文档",
  },
};

export default zh;
