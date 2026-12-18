import type { Dict } from "./en";

const repo = "https://github.com/zalify/offdesk";

const zh: Dict = {
  chrome: {
    "skip": "跳到正文",
    "homeLabel": "Offdesk 首页",
    "navLabel": "主导航",
    "nav": {
      "download": "下载",
      "how": "产品特性",
      "away": "隐私与安全",
      "docs": "使用指南",
      "cli": "开发者"
    },
    "discordLabel": "Offdesk 的 Discord",
    "githubLabel": "Offdesk 的 GitHub",
    "language": "语言",
    "languageLabel": "语言：{name}。选择其他语言",
    "footer": {
      "madeBy": "由 {zalify} 打造",
      "tagline": "你和 AI 团队的协作工作台",
      "gettingStarted": "Mac 上手指南",
      "tunnel": "远程访问指南",
      "security": "安全说明",
      "releases": "版本发布"
    },
    "copy": "复制",
    "copied": "已复制",
    "copyFailed": "按 ⌘C"
  },

  home: {
    "title": "Offdesk — 你和 AI 团队的协作工作台",
    "description": "像用 Slack 和 Notion 一样和你的 AI 团队一起工作。按空间组织项目，给 AI 队友设定角色与记忆，在对话中直接沉淀文档、画布与任务，出门在外也能用手机随时审批推进。",
    "hero": {
      "badge": "免费开源 · 支持 Mac、iPhone、Android 与网页",
      "title": "你和 AI 团队的<br class=\"sm:hidden\" />协作工作台。",
      "lead": "像用 Slack 和 Notion 一样，和你的 AI 队友一起把事做成。按项目空间分工对话、共创文档与画布、跟进任务进度——即使离开电脑，手机上也能随时查看与拍板。",
      "downloadMac": "下载 Mac 版",
      "allDownloads": "查看全部客户端",
      "copyInstallLabel": "复制安装命令",
      "note": "免费使用 · 数据留在你自己的电脑上 · 无需注册云端账号即可开始",
      "figcaption": "点一点试试：切换查看「团队对话」「任务看板」「文档与画布」和「手机协同」。"
    },
    "workbench": {
      "tabs": {
        "chat": "团队对话",
        "tasks": "任务看板",
        "docs": "文档与画布",
        "machines": "手机协同"
      },
      "spaceName": "新品发布",
      "online": "3 位 AI 队友在线",
      "approvePrompt": "Q2 发布方案和首页视觉稿已就绪，现在同步给大家吗？",
      "approveHint": "Maya 已更新发布简报、排期表与用户 FAQ · 附带 2 张视觉方案",
      "approveBtn": "批准并同步",
      "approvedBtn": "已同步给团队",
      "holdBtn": "留条修改意见",
      "heldBtn": "已标记待修改",
      "chatMsg1": "已整理好 Q2 发布简报，并把官网首屏文案改得更通俗了。",
      "chatMsg1Tag": "文档已更新",
      "chatMsg2": "画布里准备了 3 版干净明亮的视觉方向，点开就能对比。",
      "chatMsg2Tag": "互动画布",
      "sidebarSpaces": "工作空间",
      "sidebarTeammates": "AI 队友",
      "roleProduct": "产品",
      "roleDesign": "设计",
      "roleEng": "工程",
      "tasksHeader": "新品发布 · 任务",
      "task1": "敲定 Q2 发布公告文案",
      "task2": "评审新版官网视觉方案",
      "task3": "整理用户上手常见问题 FAQ",
      "task4": "向候补名单发放首批内测邀请",
      "docTitle": "Q2 产品发布计划",
      "docSummary": "把产品定位、视觉素材、传播文案与上线节奏集中在一份活文档里，由你的 AI 队友持续同步更新。",
      "canvasTitle": "视觉概念画布",
      "mobileTitle": "与手机端实时同步",
      "mobileCardTitle": "今天向 500 位候补用户开放内测吗？",
      "mobileCardHint": "来自 Maya · 2 分钟前"
    },
    "proofLabel": "为什么选择 Offdesk",
    "proof": [
      {
        "key": "项目空间",
        "value": "按业务清晰分空间管理"
      },
      {
        "key": "AI 队友",
        "value": "固定角色、规矩与长期记忆"
      },
      {
        "key": "文档与画布",
        "value": "对话直接沉淀为真实交付物"
      },
      {
        "key": "手机随时控",
        "value": "出门也能看进度、一键拍板"
      },
      {
        "key": "数据私有",
        "value": "默认运行在你自己的电脑上"
      }
    ],
    "beats": {
      "kicker": "安静、顺手的一体化空间",
      "title": "像 Slack 一样沟通，像 Notion 一样沉淀。",
      "items": [
        {
          "label": "空间与 AI 队友",
          "title": "给每位 AI 队友清晰的分工与记忆",
          "body": "按产品、设计、调研或研发组建你的 AI 团队。一次定好角色、工作规矩与偏好，它们会在每次协作中持续记住你的习惯，越用越默契。"
        },
        {
          "label": "文档、画布与任务",
          "title": "让聊天直接变成可交付的成果",
          "body": "不用再把 AI 的回复到处复制粘贴。方案文档、视觉画布、结构化表格和任务看板都在同一个空间里实时更新、随时查阅。"
        },
        {
          "label": "随时随地推进",
          "title": "离开工位，事情也不会卡住",
          "body": "午饭前布置好任务，出门喝咖啡或在路上时，打开手机就能浏览最新稿件、点一下审批卡片，让 AI 队友继续往下推进。"
        }
      ]
    },
    "start": {
      "title": "两分钟，开启你的 AI 协作空间。",
      "steps": [
        {
          "label": "第 1 步",
          "title": "在 Mac 上打开 Offdesk",
          "body": "下载安装 Mac 版并点击开始，Offdesk 会自动在你的电脑上建好专属工作空间——不需要配服务器，也不用折腾命令行。"
        },
        {
          "label": "第 2 步",
          "title": "手机扫一扫，立即连上",
          "body": "打开 iPhone 或 Android 版 Offdesk 扫一下 Mac 上的二维码，两端自动建立端到端加密连接，随时同步。"
        },
        {
          "label": "第 3 步",
          "title": "创建空间，邀请你的 AI 队友",
          "body": "接入你正在用的 Claude、OpenAI 或 Gemini 账号，选好项目目录或目标，就可以像和真人同事一样开始协作。"
        }
      ],
      "readGuide": "查看 Mac 上手指南",
      "iphone": "iPhone 版",
      "android": "Android 版",
      "orBrowser": "或用浏览器直接打开"
    },
    "download": {
      "title": "一个工作空间，全设备无缝同步。",
      "lead": "从 Mac 开始最省心，随后在 Windows、Linux、iPhone、Android 或浏览器里随时接着做。",
      "mac": {
        "body": "最推荐的起步方式：在你的 Mac 上直接托管私有工作空间，同时也是流畅的原生桌面客户端。",
        "button": "下载 Mac 版",
        "meta": "macOS 11+ · 支持 Apple Silicon 与 Intel"
      },
      "windows": {
        "body": "原生 Windows 桌面客户端，随时连接并同步你的工作空间。",
        "button": "下载 Windows 版"
      },
      "linux": {
        "body": "Linux 桌面客户端；如果你习惯在 Linux 主机或家用服务器上长期运行，也支持一键部署。",
        "button": "下载 Linux 版",
        "meta": "AppImage · .deb 与 .rpm 见{release}",
        "release": "版本发布页"
      },
      "iphone": {
        "body": "通过 TestFlight 安装原生 iPhone / iPad 版，出门在外随时审阅文档与回复审批。",
        "button": "加入 iPhone 内测"
      },
      "android": {
        "body": "原生 Android 安装包，支持应用内检查更新。不确定机型可选 <a href=\"/apk/universal\">通用版 APK</a>。",
        "button": "下载 Android 版"
      },
      "cli": {
        "title": "服务器与命令行版",
        "body": "如果你更喜欢部署在 Linux 服务器、NAS 或云主机上，可用一行命令安装轻量开源服务。"
      }
    },
    "how": {
      "title": "数据归你所有，体验简单如常。",
      "items": [
        {
          "title": "文件与记录留在你自己的电脑",
          "body": "不像纯云端工具把一切都存在别人服务器上，你的对话、文档、任务与项目文件默认全部存在你自己电脑的本地数据库中。"
        },
        {
          "title": "继续用你熟悉的 AI 订阅",
          "body": "自由搭配 Claude、Codex、Gemini、OpenCode 等工具，随时切换模型，你的空间、文档和队友记忆都完整保留。"
        },
        {
          "title": "手机远程连接自动端到端加密",
          "body": "通过二维码配对后的手机与桌面端全程端到端加密，出门在外也能安心查看项目资料与拍板决策。"
        }
      ],
      "note": "出门在外不想自己折腾网络？可选配 offdesk.so 加密远程中继服务，数据仍留在你本地电脑上。"
    },
    "away": {
      "title": "给开发者与自托管用户。",
      "body": [
        "在极简易用的协作界面之下，Offdesk 由开源 Rust 引擎（MIT）驱动，内置本地 SQLite、出站多机节点与完整的 CLI / MCP 能力。",
        "你可以搭配 Cloudflare Tunnel、<a href=\"https://github.com/zalify/offdesk/blob/main/docs/setup-public.md#tailscale\">Tailscale</a> 或可选的 <a href=\"https://github.com/zalify/offdesk/blob/main/docs/managed-connections.md\">加密云中继</a> 实现任意地点的远程访问。",
        "所有已配对客户端默认采用 <a href=\"https://github.com/zalify/offdesk/blob/main/docs/encrypted-connections.md\">端到端加密（E2EE）</a>，即使经过第三方隧道也保持内容私密。"
      ],
      "tunnelGuide": "隧道指南",
      "lanSetup": "局域网设置",
      "pairing": "加密原理",
      "cloudSetup": "远程中继说明",
      "homeTitle": "使用 Docker + Cloudflare Tunnel 自托管",
      "homeBody": "将隧道指向 <span class=\"inline-code\">server:4317</span>，在 <span class=\"inline-code\">.env</span> 中填入 Token 后启动：",
      "copyTunnelLabel": "复制隧道命令",
      "homeAfter": "也可以直接在任意 macOS / Linux 机器上用一行命令安装单二进制服务。",
      "cloudBadge": "可选",
      "cloudBody": "本地自托管永远无需云端账号；如果你希望免配置远程访问或团队云同步，可按需选择托管版 offdesk.so。"
    },
    "more": {
      "title": "把整个工作空间装进口袋。",
      "machines": {
        "title": "随时接入你的其他电脑",
        "body": "家里放一台 Mac、公司放一台 Linux？一步就能把多台电脑接入同一个空间，跨设备文件与队友统一管理。"
      },
      "agents": {
        "title": "兼容你手头所有的 AI 工具",
        "body": "继续使用你现有的订阅与工作流，Offdesk 帮你把它们收进同一个安静整洁的界面。",
        "anyCli": "以及更多"
      },
      "phone": {
        "title": "在电脑上开个头，在手机上把关收尾。",
        "body": [
          "出门在外打开手机，就能读完 AI 队友整理好的方案文档、浏览视觉画布、查看任务进度，并在需要决定时轻轻一点。",
          "无论是喝咖啡、通勤还是临时外出，你的团队节奏都不会因为你离开键盘而停下来。",
          "<strong>iPhone / iPad：</strong>通过公开 TestFlight 几秒安装。<strong>Android：</strong>官方签名安装包，支持应用内自动检查更新。"
        ],
        "android": "下载 Android 版",
        "universal": "通用版 APK",
        "iphone": "加入 iPhone 内测",
        "heroAlt": "Offdesk 桌面端与手机端协同界面",
        "iosAlt": "Offdesk iPhone 客户端连接工作空间",
        "stillAlt": "Offdesk 移动端工作空间",
        "caption": "iPhone 上的 Offdesk——私密连接你自己的电脑。"
      }
    },
    "cli": {
      "title": "面向开发者的 CLI 与 MCP 扩展。",
      "lead": "Agent 与自动化脚本可以直接通过 offdesk CLI 与 MCP 创建任务、发布文档、发起决策提问并沉淀长期记忆。",
      "body": "支持按 Agent 签发独立作用域 Token，随时单独吊销。<a href=\"https://github.com/zalify/offdesk/blob/main/SECURITY.md\">查看安全模型</a>",
      "copyLabel": "复制 CLI 示例"
    },
    "compare": {
      "title": "与其他方案的区别",
      "note": "面向普通创作者与团队打造的完整 AI 协作空间，而不只是远程命令行或单一模型聊天框。",
      "project": "产品",
      "columns": [
        "核心体验",
        "手机端体验",
        "数据归属",
        "支持的 AI",
        "开源与自托管"
      ],
      "rows": [
        [
          "空间、AI 队友、对话、文档、画布、任务与文件一体",
          "原生 iPhone 与 Android（端到端加密）",
          "默认留在自己电脑（可选云中继）",
          "Claude、Codex、Gemini、OpenCode 等",
          "支持（Hub MIT + 客户端开源可见）"
        ],
        [
          "云端 Claude 会话远程查看",
          "网页 / Claude App",
          "厂商云端",
          "仅 Claude Code",
          "不支持"
        ],
        [
          "浏览器远程终端",
          "手机浏览器终端",
          "单机自托管",
          "命令行程序",
          "支持（MIT）"
        ],
        [
          "编程 CLI 移动端对话壳",
          "移动端 App",
          "默认走厂商云",
          "Claude 与 Codex",
          "可选（MIT）"
        ],
        [
          "Agent 状态提醒与聊天",
          "手机与网页通知",
          "默认走厂商云",
          "受支持的 Agent",
          "可选（Apache-2.0）"
        ],
        [
          "面向开发者的终端与 Worktree 管理",
          "偏桌面端",
          "中继或局域网",
          "CLI Agent",
          "支持（MIT）"
        ]
      ]
    },
    "close": {
      "title": "换一种更从容的方式，和 AI 一起工作。",
      "lead": "免费下载 Offdesk，几分钟建起你的 AI 团队——无论在不在工位，事情都能稳步推进。",
      "iphone": "iPhone 内测版",
      "android": "Android 安装包"
    }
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
