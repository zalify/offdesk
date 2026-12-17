import type { Dict } from "./en";

const repo = "https://github.com/zalify/offdesk";

const ja: Dict = {
  chrome: {
    skip: "本文へスキップ",
    homeLabel: "Offdesk ホーム",
    navLabel: "メインナビゲーション",
    nav: {
      download: "ダウンロード",
      how: "アーキテクチャ",
      away: "リモートアクセス",
      docs: "ドキュメント",
      cli: "Agent & CLI",
    },
    discordLabel: "Offdesk の Discord",
    githubLabel: "Offdesk の GitHub",
    language: "言語",
    languageLabel: "言語：{name}。別の言語を選択",
    footer: {
      madeBy: "{zalify} 制作",
      tagline: "セルフホスト AI エージェント・ワークスペース",
      gettingStarted: "はじめに",
      tunnel: "トンネルガイド",
      security: "セキュリティ",
      releases: "リリースノート",
    },
    copy: "コピー",
    copied: "コピー完了",
    copyFailed: "⌘C を押してください",
  },

  home: {
    title: "Offdesk — デスクを離れても、AI チームと仕事が進む",
    description:
      "セルフホスト対応の AI エージェント・ワークスペース＆リモート司令塔。各エージェントに役割・ルール・記憶を持たせ、デスクトップやスマホからライブ会話・承認・タスク・ドキュメント・キャンバス・ファイルを統合管理。",
    hero: {
      badge: "オープンソース · ローカルファースト AI ワークスペース",
      title: "デスクを離れても、AI チームを自在に指揮。",
      lead: "自分のマシンを AI 協働ワークスペースに。エージェントごとに役割・ルール・記憶を設定し、デスクトップでもスマホでもライブ会話、意思決定の承認、ドキュメント・キャンバス、タスク看板を一元管理できます。",
      downloadMac: "Mac 版をダウンロード",
      allDownloads: "すべてのダウンロード",
      copyInstallLabel: "インストールコマンドをコピー",
      note: "Apple Silicon / Intel 両対応の署名・公証済み Mac アプリ。macOS / Linux では 1 行コマンドでセルフホスト Hub を導入できます。",
      figcaption: "インタラクティブプレビュー：タブを切り替えてエージェント会話・タスク・ドキュメント＆キャンバス・接続マシンを確認できます。",
    },
    workbench: {
      tabs: {
        chat: "エージェント＆会話",
        tasks: "タスク看板",
        docs: "ドキュメント＆キャンバス",
        machines: "マシン＆ファイル",
      },
      spaceName: "Offdesk",
      online: "Hub オンライン · 3 台接続中",
      approvePrompt: "Offdesk v0.51.0 を TestFlight とデスクトップに公開しますか？",
      approveHint: "全 16 件の CI チェック完了 · macOS 公証 DMG + iOS IPA + Android APK 準備完了",
      approveBtn: "承認して公開",
      approvedBtn: "承認済み · 公開中",
      holdBtn: "保留して確認",
      heldBtn: "保留中",
    },
    proofLabel: "主な特徴",
    proof: [
      { key: "Agent プロフィール", value: "役割・ルール・長期記憶を保持" },
      { key: "構造化アウトプット", value: "会話・ドキュメント・キャンバス・看板" },
      { key: "マルチデバイス", value: "macOS・Windows・Linux・iOS・Android" },
      { key: "任意の AI ランタイム", value: "Claude Code・Codex・Gemini・OpenCode" },
      { key: "セルフホスト", value: "ローカル SQLite Hub（MIT）、クラウド任意" },
    ],
    beats: {
      kicker: "ワークスペース",
      title: "机の前を離れても AI との協働が止まらない。",
      items: [
        {
          label: "01 · Agent プロフィール",
          title: "役割・ルール・記憶を持つ AI チームメイト",
          body: "Space ごとにエージェントを編成。役割（Soul）、守るべき規約（Rules）、過去の学び（Memory）を永続化し、Claude Code / Codex / Gemini CLI / OpenCode で一貫して稼働します。",
        },
        {
          label: "02 · ライブスレッド＆承認",
          title: "生ログではなく、進捗と意思決定に集中",
          body: "構造化されたステップと差分をリアルタイム表示。エージェントが判断を仰ぐ場面でも、スマホの承認カードをタップするだけで進行できます。",
        },
        {
          label: "03 · ドキュメント・キャンバス・タスク",
          title: "すべての成果物をひとつの空間に集約",
          body: "仕様書やレポート、インタラクティブなビジュアルキャンバス、データテーブル、タスク進捗をあなたの Hub SQLite に保存し、全端末で同期します。",
        },
      ],
    },
    start: {
      title: "3 ステップでワークスペースを起動。",
      steps: [
        {
          label: "ステップ 01",
          title: "macOS または Linux に Hub を起動",
          body: "常時稼働の Mac で Offdesk を開き Hub に設定するだけ。外部アカウントは不要です。Linux サーバーや NAS では 1 行コマンドで導入できます：",
        },
        {
          label: "ステップ 02",
          title: "スマホをペアリング、またはブラウザで接続",
          body: 'iOS / Android アプリで暗号化 QR コードを読み取れば E2E 暗号化接続が完了。<span class="inline-code">offdesk link</span> でブラウザログイン用リンクも発行できます。',
        },
        {
          label: "ステップ 03",
          title: "Space と AI チームを作成",
          body: "プロジェクトフォルダを紐づけ、エージェントを配置してタスクを委任。席を離れても会話・ドキュメント・ファイル・バックグラウンドセッションは動き続けます。",
        },
      ],
      readGuide: "Mac ガイドを読む",
      iphone: "iPhone アプリ",
      android: "Android アプリ",
      orBrowser: "またはスマホのブラウザから",
    },
    download: {
      title: "デスクトップ・モバイル・Web のネイティブ体験。",
      lead: "Mac アプリは常時稼働 Hub とクライアントの両方を兼ねます。Windows・Linux・iPhone・Android・ブラウザから同じ Hub にシームレス接続。",
      mac: {
        body: "Apple Silicon と Intel 対応のユニバーサル DMG（署名・公証済み）。常時稼働 Mac では Hub として、他の Mac ではクライアントとして動作。",
        button: ".dmg をダウンロード",
        meta: "macOS 11+ · ユニバーサル · .dmg",
      },
      windows: {
        body: "LAN・暗号化トンネル・offdesk.so 経由で Mac / Linux の Hub に接続するネイティブデスクトップクライアント。",
        button: ".msi をダウンロード",
      },
      linux: {
        body: "Linux デスクトップ向けクライアント。Linux を Hub として運用する場合は右の 1 行インストーラーでサービス化できます。",
        button: ".AppImage をダウンロード",
        meta: "x64 · .AppImage · .deb / .rpm は{release}",
        release: "リリースページ",
      },
      iphone: {
        body: "TestFlight で配布中のネイティブ iOS アプリ。QR スキャンで Hub と E2E 暗号化ペアリングできます。",
        button: "TestFlight に参加",
      },
      android: {
        body: '署名済み APK。通常は <span class="inline-code">arm64-v8a</span>、迷う場合は <a href="/apk/universal">ユニバーサル版</a> を選択してください。',
        button: "APK をダウンロード",
      },
      cli: {
        title: "Hub・Node・CLI",
        body: "ヘッドレスサーバー・NAS・VPS 向けの単一バイナリ Rust ツール群。Linux / macOS（x64 / arm64）。",
      },
    },
    how: {
      title: "ローカルファースト Rust Hub。アウトバウンド接続。ネイティブ UI。",
      items: [
        {
          title: "Hub（SQLite + 同期）",
          body: "Coss UI ワークスペースを内蔵した Rust（Axum + SQLite）サーバー。Space・エージェント情報・スレッド・ドキュメント・キャンバス・タスクを安全に管理します。",
        },
        {
          title: "マシンノード",
          body: "Mac・Linux・NAS・VPS に導入。WebSocket で Hub へアウトバウンド接続するためポート開放や固定 IP は不要。ファイルと持続セッションをローカルに保持します。",
        },
        {
          title: "ネイティブ＆Web クライアント",
          body: "デスクトップは Coss UI + Tauri、モバイルはネイティブ Swift / Android、さらにスクリプト対応の Rust CLI を備え、E2E 暗号化ペアリングに対応します。",
        },
      ],
      note: "ソースコード・API キー・履歴はすべて自分のハードウェア上の SQLite Hub に保存されます。構造化 UI の下では永続的なローカルセッションが動作し、回線断でも作業が途切れません。",
    },
    away: {
      title: "LAN 内は完全プライベート。外出先からも安全にアクセス。",
      body: [
        "オープンソースの Hub を Mac・Linux・NAS・VPS で運用。全ノードがアウトバウンド接続するためルーターのポート開放は不要です。",
        `外出先からは Cloudflare Tunnel または <a href="${repo}/blob/main/docs/setup-public.md#tailscale">Tailscale</a> でポート開放なしの HTTPS 接続が可能です。`,
        `ペアリング済みの Offdesk アプリは Hub と E2E 暗号化通信を行うため、トンネル経由でも安全です。詳しくは <a href="${repo}/blob/main/docs/encrypted-connections.md">暗号化接続ガイド</a> を参照してください。`,
      ],
      tunnelGuide: "トンネルガイド",
      lanSetup: "LAN 設定",
      pairing: "E2E 暗号化ペアリング",
      cloudSetup: "クラウド中継ドキュメント",
      homeTitle: "Cloudflare Tunnel でセルフホスト",
      homeBody:
        'Cloudflare Tunnel の転送先を <span class="inline-code">server:4317</span> に設定し、トークンを <span class="inline-code">.env</span> に入れて起動します：',
      copyTunnelLabel: "トンネルコマンドをコピー",
      homeAfter: "Offdesk モバイルアプリで QR を読み取れば E2E 暗号化接続、ブラウザ利用時は OAuth を設定してください。",
      cloudBadge: "任意クラウド",
      cloudBody:
        "ネットワーク設定を省きたい場合は、ホスト版 offdesk.so で暗号化リレーとチーム同期を利用できます。セルフホストにアカウントは不要（Hub/Node/CLI は MIT、アプリは FSL-1.1-MIT）。",
    },
    more: {
      title: "すべてのマシンとエージェントを、手のひらに。",
      machines: {
        title: "複数マシンをひとつのワークスペースへ",
        body: "自宅の Mac Studio、Linux ビルドサーバー、NAS、VPS まで。<strong>Add a machine</strong> から 1 行コマンドを貼るだけでファイルとエージェントが即座に統合されます。",
      },
      agents: {
        title: "愛用中の AI ランタイムをそのまま活用",
        body: "既存のサブスクリプション、ローカルの dotfiles、MCP サーバー、Git worktree をそのまま活かせます。",
        anyCli: "任意の CLI / MCP",
      },
      phone: {
        title: "iPhone・Android からいつでも確認＆承認",
        body: [
          "外出先でもエージェントのドラフトやキャンバス、ファイル差分を確認し、承認カードで即座にフィードバックできます。",
          `直接操作が必要なときは、カスタマイズ可能なショートカットキー付きのライブセッションへワンタップで切り替えられます（<a href="${repo}/blob/main/docs/terminal-keys.md">キーバー設定</a>）。`,
          "<strong>iPhone / iPad：</strong>公開 TestFlight から導入。<strong>Android：</strong>アプリ内更新対応の署名済み APK。",
        ],
        android: "Android APK をダウンロード",
        universal: "ユニバーサル APK",
        iphone: "iPhone · TestFlight",
        heroAlt: "デスクトップとモバイルで動作する Offdesk ワークスペース",
        iosAlt: "自宅 Mac Hub に接続中の Offdesk iPhone アプリ",
        stillAlt: "モバイル版 Offdesk ワークスペース",
        caption: "自宅の Mac Hub に接続された Offdesk iOS アプリ。",
      },
    },
    cli: {
      title: "自律エージェント向けのネイティブ CLI＆MCP ツール。",
      lead: "エージェントは offdesk CLI と MCP ツールを通じて、タスク管理・ドキュメント作成・選択肢付き質問・記憶の更新をワークスペースと直接連携。さらにバックグラウンドセッションの自動制御にも対応します。",
      body: `エージェントごとにスコープ付きトークンを発行し、いつでも個別に失効できます。<a href="${repo}/blob/main/SECURITY.md">セキュリティモデル</a>`,
      copyLabel: "CLI 例をコピー",
    },
    compare: {
      title: "他ツールとの比較",
      note: "各プロジェクトの公開ドキュメントに基づきます。出典は README に記載しています。",
      project: "プロジェクト",
      columns: [
        "ワークスペース＆成果物",
        "マルチマシン Hub",
        "データと通信経路",
        "Agent・CLI 連携",
        "セルフホスト",
      ],
      rows: [
        ["Space・Agent プロフィール・ライブ会話・ドキュメント・キャンバス・タスク・ファイル＋セッション", "1 つの Hub で台数無制限", "自分の SQLite Hub（offdesk.so 任意）", "Workspace CLI + MCP + セッション制御", "対応（Hub MIT + アプリ FSL）"],
        ["クラウド型 Claude Code セッション表示", "複数マシンのセッション一覧", "Anthropic サーバー", "記載なし", "非対応"],
        ["ブラウザ向けリモートターミナル", "マシンごとにサーバー起動", "LAN・Tailscale・Cloudflare", "コマンド起動のみ", "対応（MIT）"],
        ["Claude / Codex ラップ型モバイルチャット", "spawn で複数マシン対応", "既定はベンダークラウド（E2EE）", "create / send / history / wait", "任意（MIT）"],
        ["エージェント通知＆チャット", "複数エージェント対応", "既定はベンダークラウド", "CLI・REST", "任意（Apache-2.0）"],
        ["CLI エージェント向けターミナル＆Worktree 管理", "SSH worktree で複数対応", "既定はリレーまたは LAN", "ターミナル create / send / read / wait", "対応（MIT）"],
      ],
    },
    close: {
      title: "AI ワークスペースを、デスクの外へ。",
      lead: "Mac または Linux に Offdesk を導入し、あなた専属の AI チームをどこからでも指揮しましょう。",
      iphone: "iPhone アプリ",
      android: "Android アプリ",
    },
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
