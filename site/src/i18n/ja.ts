import type { Dict } from "./en";

const repo = "https://github.com/zalify/offdesk";

const ja: Dict = {
  chrome: {
    "skip": "本文へスキップ",
    "homeLabel": "Offdesk ホーム",
    "navLabel": "メインナビゲーション",
    "nav": {
      "download": "ダウンロード",
      "how": "特徴",
      "away": "プライバシー",
      "docs": "ガイド",
      "cli": "開発者向け"
    },
    "discordLabel": "Offdesk の Discord",
    "githubLabel": "Offdesk の GitHub",
    "language": "言語",
    "languageLabel": "言語：{name}。別の言語を選択",
    "footer": {
      "madeBy": "{zalify} 制作",
      "tagline": "あなたと AI チームのためのワークスペース",
      "gettingStarted": "Mac はじめに",
      "tunnel": "リモートアクセス",
      "security": "セキュリティ",
      "releases": "リリース"
    },
    "copy": "コピー",
    "copied": "コピー完了",
    "copyFailed": "⌘C"
  },

  home: {
    "title": "Offdesk — あなたと AI チームが一緒に働くワークスペース",
    "description": "Slack や Notion のように、AI チームメイトと会話しながらドキュメント・キャンバス・タスクを進められるワークスペース。外出先でもスマホから確認と承認ができます。",
    "hero": {
      "badge": "無料・オープンソース · Mac・iPhone・Android・Web 対応",
      "title": "あなたと AI チームが<br class=\"sm:hidden\" />一緒に働くワークスペース。",
      "lead": "Slack や Notion のように自然な使い心地で、AI チームメイトとプロジェクトを進行。会話からドキュメント・キャンバス・タスクがそのまま形になり、席を離れてもスマホから確認・承認できます。",
      "downloadMac": "Mac 版をダウンロード",
      "allDownloads": "すべてのプラットフォーム",
      "copyInstallLabel": "Copy install command",
      "note": "無料で開始 · クラウドアカウント不要 · データはあなたのパソコンに安全に保存",
      "figcaption": "インタラクティブ体験：チャット・タスク・ドキュメント＆キャンバス・モバイル連携を切り替えてお試しください。"
    },
    "workbench": {
      "tabs": {
        "chat": "チームチャット",
        "tasks": "タスク",
        "docs": "ドキュメント＆キャンバス",
        "machines": "モバイル連携"
      },
      "spaceName": "新製品ローンチ",
      "online": "AI チームメイト 3 名稼働中",
      "approvePrompt": "Q2 ローンチ計画とビジュアル案をチームへ共有しますか？",
      "approveHint": "Maya が計画書・スケジュール・FAQ を更新 · ビジュアル案 2 点を添付",
      "approveBtn": "承認して共有",
      "approvedBtn": "チームに共有済み",
      "holdBtn": "メモを残す",
      "heldBtn": "修正待ちに設定",
      "chatMsg1": "Finished the Q2 launch brief and polished the homepage story.",
      "chatMsg1Tag": "Doc ready",
      "chatMsg2": "Updated the visual concept board with 3 clean layout options.",
      "chatMsg2Tag": "Canvas",
      "sidebarSpaces": "Spaces",
      "sidebarTeammates": "AI Teammates",
      "roleProduct": "Product",
      "roleDesign": "Design",
      "roleEng": "Engineering",
      "tasksHeader": "Q2 Launch · Tasks",
      "task1": "Finalize Q2 launch announcement",
      "task2": "Review homepage visual mockups",
      "task3": "Prepare customer onboarding FAQ",
      "task4": "Open beta invites to waitlist",
      "docTitle": "Q2 Product Launch Brief",
      "docSummary": "A single shared plan covering positioning, launch assets, customer messaging, and rollout milestones—kept up to date by your AI teammates.",
      "canvasTitle": "Visual Concept Board",
      "mobileTitle": "Synced to your phone",
      "mobileCardTitle": "Open beta to 500 waitlist users?",
      "mobileCardHint": "Asked by Maya · 2m ago"
    },
    "proofLabel": "Why teams choose Offdesk",
    "proof": [
      {
        "key": "Spaces",
        "value": "Organize every project cleanly"
      },
      {
        "key": "AI Teammates",
        "value": "Clear roles, rules & memory"
      },
      {
        "key": "Docs & Canvases",
        "value": "Real deliverables, not just chat"
      },
      {
        "key": "Phone Ready",
        "value": "Review and approve anywhere"
      },
      {
        "key": "Private",
        "value": "Runs on your own computer"
      }
    ],
    "beats": {
      "kicker": "ひとつの落ち着いた空間で完結",
      "title": "Slack のように話し、Notion のように積み上がる。",
      "items": [
        {
          "label": "スペース＆AI チーム",
          "title": "AI チームメイトごとに明確な役割を",
          "body": "企画・デザイン・リサーチ・開発などの役割やルール、記憶を一度設定するだけ。使うほどあなたの好みを理解して動きます。"
        },
        {
          "label": "ドキュメント・キャンバス・タスク",
          "title": "会話がそのまま成果物になる",
          "body": "チャットからコピペする必要はありません。計画書、ビジュアルキャンバス、タスク一覧が同じ空間に整理されます。"
        },
        {
          "label": "デスクを離れても安心",
          "title": "外出先からワンタップで前進",
          "body": "ランチ前に依頼した仕事のドラフトを移動中にスマホで確認し、承認ボタンひとつで次のステップへ進められます。"
        }
      ]
    },
    "start": {
      "title": "2 分でワークスペースを開始。",
      "steps": [
        {
          "label": "Step 1",
          "title": "Open Offdesk on your Mac",
          "body": "Download the Mac app and click Get Started. Offdesk sets up your private workspace right on your computer—no server setup, no cloud account needed."
        },
        {
          "label": "Step 2",
          "title": "Connect your phone with one scan",
          "body": "Open the Offdesk iPhone or Android app and scan the QR code on your Mac. Your devices connect directly with automatic end-to-end encryption."
        },
        {
          "label": "Step 3",
          "title": "Create a Space and start collaborating",
          "body": "Bring your existing Claude, OpenAI, or Gemini accounts, add a project folder or goal, and let your AI teammates start drafting, organizing, and shipping."
        }
      ],
      "readGuide": "Mac ガイドを見る",
      "iphone": "iPhone アプリ",
      "android": "Android アプリ",
      "orBrowser": "またはブラウザで開く"
    },
    "download": {
      "title": "すべてのデバイスで、ひとつのワークスペース。",
      "lead": "Start on your Mac, then stay in sync from Windows, Linux, iPhone, Android, or any browser.",
      "mac": {
        "body": "The easiest way to start. Runs your private workspace on your Mac and works as your desktop app everywhere else.",
        "button": "Mac 版をダウンロード",
        "meta": "macOS 11+ · Apple silicon & Intel"
      },
      "windows": {
        "body": "Native Windows desktop app that connects seamlessly to your workspace.",
        "button": "Windows 版をダウンロード"
      },
      "linux": {
        "body": "Desktop app for Linux, or host your workspace on any Linux computer or home server.",
        "button": "Linux 版をダウンロード",
        "meta": "AppImage · .deb & .rpm on {release}",
        "release": "Releases"
      },
      "iphone": {
        "body": "Review drafts, chat with teammates, and approve decisions on the go via TestFlight.",
        "button": "iPhone ベータに参加"
      },
      "android": {
        "body": "Native Android app with built-in updates. Download the <a href=\"/apk/universal\">universal APK</a> if unsure.",
        "button": "Android 版をダウンロード"
      },
      "cli": {
        "title": "Headless Server & CLI",
        "body": "Prefer running on a Linux server, NAS, or VPS? Install the lightweight open-source server in one line."
      }
    },
    "how": {
      "title": "プライベートで、ずっと使いやすい。",
      "items": [
        {
          "title": "Your files stay on your computer",
          "body": "Unlike cloud-only tools, your workspace, notes, tasks, and project files live in a private local database on your own machine—you always own your data."
        },
        {
          "title": "Works with the AI you already pay for",
          "body": "Connect Claude, Codex, Gemini, OpenCode, or any CLI assistant using your own subscriptions. Switch models anytime without losing your Spaces, docs, or memory."
        },
        {
          "title": "Encrypted sync to your phone",
          "body": "When you pair your iPhone or Android app via QR code, everything between your phone and computer is end-to-end encrypted."
        }
      ],
      "note": "Want zero network setup when traveling? Optional offdesk.so cloud relay keeps your phone connected anywhere while keeping your files local."
    },
    "away": {
      "title": "開発者・セルフホスト向け機能",
      "body": [
        "Under the calm workspace sits a fast, open-source Rust engine (MIT) with local SQLite storage, outbound WebSocket machine nodes, and full CLI + MCP tooling.",
        "Access your home workspace anywhere with Cloudflare Tunnel, <a href=\"https://github.com/zalify/offdesk/blob/main/docs/setup-public.md#tailscale\">Tailscale</a>, or our optional <a href=\"https://github.com/zalify/offdesk/blob/main/docs/managed-connections.md\">encrypted cloud relay</a>.",
        "Paired apps keep traffic <a href=\"https://github.com/zalify/offdesk/blob/main/docs/encrypted-connections.md\">end-to-end encrypted</a> even across third-party tunnels."
      ],
      "tunnelGuide": "Tunnel guide",
      "lanSetup": "LAN setup",
      "pairing": "Encryption model",
      "cloudSetup": "Cloud relay",
      "homeTitle": "Self-host with Docker & Cloudflare Tunnel",
      "homeBody": "Point a tunnel at <span class=\"inline-code\">server:4317</span>, add your token to <span class=\"inline-code\">.env</span>, and run:",
      "copyTunnelLabel": "Copy tunnel commands",
      "homeAfter": "Or run the single-line Rust installer on any macOS or Linux machine.",
      "cloudBadge": "Optional",
      "cloudBody": "Self-hosting never requires an account. Hosted offdesk.so is purely optional if you want zero-config remote relay and team cloud sync."
    },
    "more": {
      "title": "ワークスペースをポケットに入れて持ち歩こう。",
      "machines": {
        "title": "Connect more computers anytime",
        "body": "Have a Mac at home and a Linux workstation at the office? Add another computer in one step and reach all your folders and AI teammates in one place."
      },
      "agents": {
        "title": "Bring the AI tools you love",
        "body": "Keep using your favorite AI subscriptions and tools—Offdesk brings them together in one calm interface.",
        "anyCli": "And more"
      },
      "phone": {
        "title": "Start at your desk. Finish from your phone.",
        "body": [
          "Read clean summaries, review visual canvases and documents, check task progress, and tap once when a teammate asks for your input.",
          "Whether you are grabbing coffee, commuting, or away from your laptop, your AI team never gets stuck waiting for you.",
          "<strong>iPhone &amp; iPad:</strong> install in seconds via TestFlight. <strong>Android:</strong> direct signed APK with automatic update checks."
        ],
        "android": "Download Android",
        "universal": "Universal APK",
        "iphone": "Get iPhone Beta",
        "heroAlt": "Offdesk running on desktop and phone",
        "iosAlt": "Offdesk iPhone app connected to a workspace",
        "stillAlt": "Offdesk mobile workspace",
        "caption": "Offdesk on iPhone—connected privately to your computer."
      }
    },
    "cli": {
      "title": "Scriptable CLI & MCP for power users.",
      "lead": "AI agents and custom workflows can create tasks, publish docs, ask structured questions, and save team memory directly via the offdesk CLI and MCP.",
      "body": "Scoped per-agent tokens can be revoked anytime. <a href=\"https://github.com/zalify/offdesk/blob/main/SECURITY.md\">Read security model</a>",
      "copyLabel": "Copy CLI example"
    },
    "compare": {
      "title": "How Offdesk compares",
      "note": "Designed as a full collaborative AI workspace—not just a remote shell or single-vendor chat.",
      "project": "Product",
      "columns": [
        "What it gives you",
        "Mobile experience",
        "Your data",
        "Works with",
        "Open & self-hosted"
      ],
      "rows": [
        [
          "Spaces, AI teammates, chat, docs, canvases, tasks & files",
          "Native iPhone & Android apps (E2EE)",
          "Private on your computer (optional cloud)",
          "Claude, Codex, Gemini, OpenCode & more",
          "Yes (MIT Hub + FSL apps)"
        ],
        [
          "Cloud viewer for Claude sessions",
          "Web / Claude app",
          "Vendor cloud",
          "Claude Code only",
          "No"
        ],
        [
          "Remote terminal in a browser",
          "Mobile browser terminal",
          "Self-hosted per machine",
          "Terminal commands",
          "Yes (MIT)"
        ],
        [
          "Mobile chat wrapper for coding CLIs",
          "Mobile app",
          "Vendor cloud by default",
          "Claude & Codex",
          "Optional (MIT)"
        ],
        [
          "Agent status alerts & chat",
          "Mobile & web alerts",
          "Vendor cloud by default",
          "Supported agents",
          "Optional (Apache-2.0)"
        ],
        [
          "Terminal & git worktree manager",
          "Desktop focused",
          "Relay or LAN",
          "CLI agents",
          "Yes (MIT)"
        ]
      ]
    },
    "close": {
      "title": "AI と働く、もっと穏やかな毎日へ。",
      "lead": "Offdesk を無料でダウンロードして、数分であなた専属の AI チームを立ち上げましょう。",
      "iphone": "iPhone ベータ",
      "android": "Android APK"
    }
  },

  tunnel: {
    title: "Cloudflare Tunnel 経由で Offdesk を使う",
    description:
      "ポートを開けずに、自宅の Hub にどこからでもアクセス。Offdesk を Cloudflare Tunnel で使うためのセットアップ手順をひととおり解説します。",
    heading: "Cloudflare Tunnel",
    lead: "NAS や自宅のデスクトップで動く Hub 向けです。<code>cloudflared</code> は Hub の隣で動き、Cloudflare へ<em>外向きに</em>接続します。Cloudflare はそのホスト名を HTTPS で配信します。ポートフォワーディングも、ダイナミック DNS も、証明書の更新も不要で、ポート開放がそもそもできない CGNAT の内側でも動きます。",
    intro: `通常のブラウザ接続では、Cloudflare が HTTPS を終端するため、ターミナルの通信を読める状態になります。App の暗号化ペアリングを使うと App と Hub の間に暗号化が加わり、トンネルを流れるターミナルの内容は暗号化されたままになります。このモードについては<a href="${repo}/blob/main/docs/encrypted-connections.md">暗号化接続ガイド</a>に従ってください。代わりに <a href="${repo}/blob/main/docs/setup-public.md#tailscale">tailnet</a> を使うこともできます。バイナリは同じで、間に誰も入りません。`,
    needDomain: "Cloudflare アカウントにドメインが必要です。無料プランで十分です。",
    create: {
      title: "1. トンネルを作成",
      body: "Cloudflare Zero Trust ダッシュボード → Networks → Tunnels → Create a tunnel → <strong>Cloudflared</strong>。名前を付けたら、表示されるトークンをコピーします。インストールコマンドの <code>--token</code> の後ろにある長い文字列です。このトークンは認証情報です。持っている人は誰でも、あなたのトンネルとして通信を配信できます。",
      hostname: "トンネルにパブリックホスト名を追加します：",
      field: "項目",
      value: "値",
      subdomain: "Subdomain / domain",
      serviceType: "Service type",
      url: "URL",
      after:
        "<code>server</code> は <code>docker-compose.yml</code> における Hub のサービス名で、<code>cloudflared</code> は compose ネットワーク上でこの名前を使って Hub に到達します。Cloudflare からあなたのマシンまではトンネルの中を通り、<code>cloudflared</code> から Hub までは Docker ネットワークの外に出ないので、そこは平文の HTTP で問題ありません。",
    },
    hub: {
      title: "2. Hub",
      envIntro: "<code>docker-compose.yml</code> の隣に置く <code>.env</code>：",
      // Placeholders inside the .env example; the angle brackets are added
      // by the template.
      secretPlaceholder: "openssl rand -hex 32 の出力",
      tokenPlaceholder: "ステップ 1 のトークン",
      oauth: `インターネット上の Hub には、GitHub か Google でサインインします。OAuth のコールバック URL は、<a href="${repo}/blob/main/docs/setup-public.md#2-oauth-callback-urls">VPS ガイド</a>のとおり正確に登録してください。Hub は <code>OFFDESK_BASE_URL</code> からこれらを組み立てるので、トンネルを使ってもそこは変わりません。続いて：`,
      profile:
        "<code>tunnel</code> プロファイルが <code>cloudflared</code> を起動します。指定しないと Hub だけが起動し、<code>127.0.0.1:4317</code> にバインドされたままです。両方が起動していることを確認します：",
    },
    machines: {
      title: "3. マシン",
      body: "ブラウザで Hub を開き、<strong>Add host</strong> を選ぶと、登録トークン入りの 1 行が表示されます。接続したいマシンで次を実行します：",
      after:
        "Hub と同じ LAN にあるマシンでも、通信はいったん Cloudflare を経由して戻ってきます。気になる場合は、代わりに Hub の LAN アドレスで登録してください。マシン側のエージェントは Hub に到達できればよく、スマホが同じ Hub に別の名前で到達していても関係ありません。",
    },
    notes: {
      title: "注意点",
      items: [
        "<strong>URL を見つけた人なら誰でもサインインできます。</strong>VPS の場合と同じく、GitHub か Google のアカウントがあれば誰でもあなたの Hub にアカウントを作成できます。許可リストはありません。Cloudflare Access でホスト名全体の前に 2 つ目のログインを置くこともできますが、その場合ブラウザ以外のもの（<code>offdesk-node</code>、CLI、Android アプリ）はそれぞれ専用の Access サービストークンが必要になり、マシン側のエージェントにはそれを設定する場所がありません。Access のポリシーをブラウザのパスだけに限定するか、Access を使わずに Hub 自身のサインインに任せてください。",
        "<strong>長時間の WebSocket 接続も問題ありません。</strong>マシン側のエージェントは 30 秒ごとに ping を送り、ブラウザはアプリケーション層で ping を送るので、経路上のアイドルタイムアウトでターミナルが黙って切れることはありません。",
        "<strong>デモ以外でクイックトンネルは使わないでください</strong>（<code>cloudflared tunnel --url</code>、<code>*.trycloudflare.com</code> のホスト名）。再起動のたびにホスト名が変わり、OAuth のコールバック URL、登録済みのすべてのマシン、古いホスト名を保存したスマホがすべて使えなくなります。",
      ],
    },
    others: `残りの 2 つの方法（Caddy の背後に置く VPS と Tailscale）と、3 つの方法それぞれのトレードオフ：<a href="${repo}/blob/main/docs/setup-public.md">docs/setup-public.md</a>。`,
  },

  mac: {
    title: "Mac で最初のターミナルを開く",
    description: "Mac に Offdesk をインストールし、最初のターミナルを開いて、スマホを接続するまでをスクリーンショット付きで解説するガイド。",
    eyebrow: "はじめに · macOS",
    lead: "常時稼働する Mac を Hub にして、そのターミナルをスマホから開きます。まずは両方のデバイスを同じローカルネットワークにつないで始めましょう。",
    preview: "スクリーンショットについて",
    previewText:
      "これらのスクリーンショットは、Mac Mini で 0.6.4-rc.1 をテストしたときのものです。現在の安定版では、スマホのペアリングとリモートアクセスのセットアップが更新されています。以下の手順は新しいバージョンに沿っており、古いスクリーンショットには RC の表記と当時のレイアウトが残っています。ペアリングパネルでは、Offdesk App と Browser access が分かれるようになりました。ダウンロードボタンからは安定版を入手できます。",
    download: "Mac 版をダウンロード",
    phone: "スマホアプリを入手",
    contents: "このページの内容",
    stepLabel: "ステップ {n}",
    openScreenshot: "スクリーンショットを拡大",
    before: "始める前に",
    needs: [
      "電源を入れたままネットワークにつないでおける Mac と、その macOS のログインアカウント。",
      "同じローカルネットワーク上のスマホと Mac。有線接続の Mac と、同じルーターの Wi-Fi につないだスマホでも構いません。",
      "スマホに入れた Offdesk：iPhone / iPad なら TestFlight、Android ならこのサイトの APK。",
    ],
    terms:
      "Hub は接続を管理し、Node はマシンのターミナルを使えるようにします。この Mac を Hub に選ぶと、両方がインストールされます。通常の App のセットアップでは、install.sh コマンドや Docker を別途使う必要はありません。",
    // Each step's title starts with its number, "1. …": the template splits
    // it into the step label and the heading.
    steps: {
      install: {
        title: "1. Mac アプリをインストール",
        body: "<a href='/mac'>Mac のダウンロードページ</a>からディスクイメージを入手します。DMG を開いて Offdesk を「アプリケーション」フォルダにドラッグし、インストールしたほうを開きます。マウントしたディスクイメージから起動したままにしないでください。",
        extra:
          "macOS の標準アカウントでは、システムの「アプリケーション」フォルダへの書き込みに管理者のパスワードが必要な場合があります。自分のホームディレクトリ内の「アプリケーション」フォルダを使うこともできます。スクリーンショットの RC は、テスト用ビルドであることを示しています。",
        alt: "Offdesk RC と「アプリケーション」フォルダへのショートカットが入った、Mac のディスクイメージのウィンドウ。",
        caption: "アプリを「アプリケーション」にドラッグし、インストールしたほうを起動します。",
      },
      choose: {
        title: "2. この Mac を Hub にする",
        body: "<strong>Which machine is this?</strong> で <strong>The one that stays on → Set this machine up</strong> を選びます。この Mac で動くターミナルにスマホからアクセスしたい場合は、こちらを選んでください。",
        extra:
          "<strong>Just connecting</strong> を選ぶのは、すでに別の場所に Hub があり、この Mac をクライアントとして使いたい場合だけです。このローカルセットアップでは、アカウントを作成する必要はありません。",
      },
      ready: {
        title: "3. Mac の準備が終わるまで待つ",
        body: "更新されたセットアップでは、スマホの接続画面を表示する前に 4 つの項目を確認します。画面にアドレスが表示されただけでは、セットアップが完了したとは限りません。",
        checks: [
          "Hub が起動して応答している。",
          "この Mac が Hub に登録されている。",
          "ローカルの Node がオンラインになっている。",
          "ターミナルツールの tmux が使える。",
        ],
        extra:
          "準備ができると <strong>Connect your phone</strong> が表示されます。<strong>Pair an encrypted device</strong> を選んでペアリングコードを生成してください。確認に失敗した場合は、セットアップ画面の再試行を使ってください。Offdesk に受信接続を許可するか macOS に聞かれたら、スマホからアクセスしたい Mac では許可してください。",
      },
      terminal: {
        title: "4. 最初のターミナルを開く",
        body: "<strong>Open my terminal</strong> を選びます。<strong>No terminals yet</strong> と表示された場合は、右上のコントロールを確認してください。<strong>Watching / Viewing</strong> と表示されていれば、クリックして操作権を取得してから <strong>Start terminal</strong> を選びます。ほかのデバイスがすでに操作権を持っている場合は、本当に引き継ぐつもりか確認してください。",
        extra:
          "次の行を入力して Enter を押します。その下に同じ言葉が返ってくるはずです。スマホから入力しても、コマンドは Mac 上で実行されます。",
        alt: "テストアカウントの Mac のシェルで echo hello from offdesk を実行し、その下に hello from offdesk が返ってきた Offdesk の画面。",
        caption: "入出力が機能する本物のシェル。ターミナルを作成したり入力したりできるかは、操作権の状態で決まります。",
      },
      phone: {
        title: "5. スマホアプリでスキャン",
        body: "Mac で <strong>Phone</strong> または <strong>Show me</strong> を選び、接続パネルを開きます。<strong>Offdesk App · Recommended</strong> を選んでから、<strong>Pair an encrypted device</strong> を選びます。スマホの App の接続画面で <strong>Scan QR Code</strong> を選び、生成されたばかりの暗号化ペアリングコードを読み取ります。カメラへのアクセスを求められたら許可してください。",
        extra:
          "<strong>Browser access</strong> は、スマホの標準カメラでブラウザから開けるサインインコードを表示します。<strong>Offdesk App</strong> は、App のスキャナー用の暗号化ペアリングコードを生成します。どちらか一方のモードを選んでください。両方のコードを読み取る必要はありません。ペアリングコードの有効期限が切れたら、Mac で新しく生成してください。",
        alt: "ローカルアドレス、スマホアプリへのリンク、Pair an encrypted device が表示された Mac のスマホ接続パネル。サインインコードとリンクは非表示。",
        caption: "古いスクリーンショットでは、コードとサインインリンクを隠しています。0.7.1 では Offdesk App を選び、自分のペアリングコードを生成してください。",
        after:
          "ペアリングしたら、この Mac とそのターミナルを探します。選べるターミナルがない場合は、前のステップの手順で Mac 上に作成してください。スマホから短いコマンドを試し、スマホの App を終了して開き直し、再接続できることを確認します。",
      },
      return: {
        title: "6. アプリを閉じて、ターミナルに戻る。",
        body: "Mac の App を終了しても、Hub と Node のサービスはバックグラウンドで動き続けます。App を開き直せばターミナルに戻れます。App の終了は、Mac のスリープ、シャットダウン、macOS からのログアウトとは異なります。",
        extra:
          "Mac は電源を入れ、ログインしたまま、ネットワークにつないでおいてください。ローカルアドレスはそのネットワーク内で使えます。外出先で Offdesk を使う準備ができたら、リモートアクセスを別途セットアップしてください。コードを読み取っても、ローカルアドレスがインターネットから到達可能になるわけではありません。",
      },
      cloud: {
        title: "7. オプション：Offdesk アカウントで外出先から接続",
        body: "Offdesk（offdesk.so）によるリモートアクセスは現在、招待制のベータです。サインインし、<a href='https://offdesk.so'>offdesk.so</a> で招待を使ってください。Mac で <strong>Set up remote access</strong> を選び、サインインの手順に従って、コンピュータの認可を確認します。リモートアドレスが準備できたら、Offdesk App モードでスマホをペアリングします。",
        extra:
          "新規ユーザーとしての一連の流れを試すには、このサイトから最新の安定版の macOS アプリと Android アプリをインストールしてください。iOS は TestFlight で配信しており、利用できるビルドはテストグループによって異なります。セットアップ後、Mac をオンラインにしたままスマホの Wi-Fi をオフにし、モバイルデータ通信でターミナルを確認します。ペアリング済みのスマホでは、タイトルから <strong>Hub &amp; connection</strong> を開けます。ローカルネットワークで使うだけなら、Offdesk アカウントも招待も不要です。",
      },
    },
    trouble: "画面が違って見える場合",
    faqs: [
      [
        "Connect a machine / Generate a token",
        "Hub にまだ使えるマシンがありません。スマホをホストにする必要はありません。まず Mac のセットアップを確認してください。古い 0.6.3 の問題については、この Mac で Generate a token を選び、生成されたコマンド全体を同じ Mac のシステムの「ターミナル」で実行すれば、手動で復旧できます。これは古いリリース向けの復旧手順で、通常のインストールに必要な手順ではありません。",
      ],
      [
        "スキャンするとサインインページが開く、または IP アドレスだけではサインインできない",
        "アドレスだけにはサインイン用の認証情報が含まれていません。ブラウザでサインインするには、完全なサインインリンクか、その通常の QR コードを使ってください。暗号化ペアリングには、App のスキャナーで暗号化ペアリングコードを読み取ります。完全なサインインリンクや QR コードは、共有チャットに貼らないでください。",
      ],
      [
        "スマホが接続できない、または画面が空白になる",
        "両方のデバイスが同じローカルネットワークにあり、選択したアドレスにスマホから到達できるか確認してください。ゲスト Wi-Fi ではデバイスが分離されることがあります。Mac でターミナルが動くことを確かめ、スマホのローカルネットワークの権限を確認してください。スキャン後も画面が黒いままなら、App を終了して開き直し、App のバージョン、スマホの機種、手順を報告してください。毎回開き直さなければならないのは想定外の動作です。",
      ],
    ] as [string, string][],
    tested: "実際に何をテストしたか",
    testedIntro:
      "2026年9月7日、Mac Mini 上で新しく作成した標準アカウント offdesk-test を使ってテストしました。Offdesk の設定やサービスはなく、事前にインストーラースクリプトも実行していません。これはクリーンなユーザーアカウントであり、工場出荷状態にリセットした Mac ではありません。9月10日には、同じテストアカウントで App/Hub の設定をバックアップしてリセットし、0.7.1-rc.1 の自動セットアップ、暗号化コードの生成、ターミナル入力、開き直しを検証しました。この追加テストでは、システムツール、ブラウザの状態、古い tmux セッションは残したままでした。",
    passed: [
      "DMG のダウンロード、ユーザーの「アプリケーション」フォルダへのドラッグ、Finder からの起動。",
      "Hub / Node の自動インストール、マシンの登録、ライブ接続と tmux のチェック、その後の QR コードの表示。",
      "本物のターミナルでの入出力。",
      "App を終了して開き直した後のターミナルの永続性と、テスト用 Hub だけを再起動した後の再接続。",
    ],
    pending:
      "今回のテストで未完了の項目：実機のスマホでのスキャンとコールドスタートでの開き直し、テストユーザーのログアウト / ログイン、署名・公証済みの製品版パッケージを Gatekeeper が受け入れるかの確認。RC の初回起動はユーザーが許可したもので、製品版の配布が受け入れられることの証明にはなりません。",
    known:
      "オンボーディングの不備も再現しました。Watching の状態では Start terminal のアクションが表示されません。次にすべきことが明確になるよう、ステップ 4 に操作権を取得する手順を入れています。",
    next: "次のステップ",
    nextText: "まずはローカルネットワークで使い慣れてから、暗号化接続とリモートアクセスについて読んでください。",
    encryption: "暗号化接続",
    lan: "ローカルネットワークのトラブルシューティング",
    allDocs: "技術ドキュメント一覧",
  },
};

export default ja;
