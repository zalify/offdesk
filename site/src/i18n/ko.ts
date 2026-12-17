import type { Dict } from "./en";

const repo = "https://github.com/zalify/offdesk";

const ko: Dict = {
  chrome: {
    skip: "본문으로 건너뛰기",
    homeLabel: "Offdesk 홈",
    navLabel: "주요 메뉴",
    nav: {
      download: "다운로드",
      how: "아키텍처",
      away: "원격 접속",
      docs: "문서",
      cli: "에이전트 & CLI",
    },
    discordLabel: "Offdesk Discord",
    githubLabel: "Offdesk GitHub",
    language: "언어",
    languageLabel: "언어: {name}. 다른 언어 선택",
    footer: {
      madeBy: "{zalify} 제작",
      tagline: "셀프 호스팅 AI 에이전트 워크스페이스",
      gettingStarted: "시작하기",
      tunnel: "터널 가이드",
      security: "보안 모델",
      releases: "릴리스 노트",
    },
    copy: "복사",
    copied: "복사됨",
    copyFailed: "⌘C 누르기",
  },

  home: {
    title: "Offdesk — 책상을 떠나도 이어지는 나만의 AI 팀",
    description:
      "셀프 호스팅 AI 에이전트 워크스페이스 및 모바일 지휘 센터. 각 에이전트에 역할·규칙·기억을 부여하고, 데스크톱과 모바일에서 실시간 대화, 승인, 작업 보드, 문서, 캔버스, 원격 파일을 함께 관리하세요.",
    hero: {
      badge: "오픈소스 · 로컬 우선 AI 워크스페이스",
      title: "책상을 떠나도, 내 AI 팀은 계속 일합니다.",
      lead: "내 컴퓨터를 공유 AI 워크스페이스로 바꾸세요. 각 에이전트에 역할·규칙·기억을 부여하고, 데스크톱과 스마트폰 어디서나 실시간 대화, 원탭 승인, 문서·캔버스, 작업 보드를 지휘할 수 있습니다.",
      downloadMac: "Mac용 다운로드",
      allDownloads: "모든 다운로드",
      copyInstallLabel: "설치 명령 복사",
      note: "Apple Silicon 및 Intel 공용 서명·공증 Mac 앱. macOS / Linux에서는 한 줄 명령으로 셀프 호스팅 Hub를 설치할 수 있습니다.",
      figcaption: "인터랙티브 미리보기: 탭을 눌러 에이전트 대화, 작업 보드, 문서·캔버스, 연결된 머신을 살펴보세요.",
    },
    workbench: {
      tabs: {
        chat: "에이전트 & 대화",
        tasks: "작업 보드",
        docs: "문서 & 캔버스",
        machines: "머신 & 파일",
      },
      spaceName: "Offdesk",
      online: "Hub 온라인 · 3대 연결됨",
      approvePrompt: "Offdesk v0.51.0을 TestFlight 및 데스크톱으로 배포할까요?",
      approveHint: "CI 16개 통과 · macOS 공증 DMG + iOS IPA + Android APK 검증 완료",
      approveBtn: "승인 및 배포",
      approvedBtn: "승인됨 · 배포 중",
      holdBtn: "보류",
      heldBtn: "검토 보류됨",
    },
    proofLabel: "한눈에 보기",
    proof: [
      { key: "에이전트 프로필", value: "역할·규칙·지속 메모리 관리" },
      { key: "구조화된 결과물", value: "스레드·문서·캔버스·작업 보드" },
      { key: "모든 기기 지원", value: "macOS, Windows, Linux, iOS, Android" },
      { key: "모델·도구 자유", value: "Claude Code, Codex, Gemini, OpenCode" },
      { key: "셀프 호스팅", value: "로컬 SQLite Hub(MIT), 클라우드 선택" },
    ],
    beats: {
      kicker: "워크스페이스",
      title: "자리 밖에서도 AI 팀과 협업하도록 설계했습니다.",
      items: [
        {
          label: "01 · 에이전트 프로필",
          title: "역할·규칙·기억을 갖춘 AI 팀원",
          body: "Space 단위로 에이전트를 구성하세요. 역할(Soul), 팀 규칙(Rules), 누적 기억(Memory)이 유지되며 Claude Code, Codex, Gemini CLI, OpenCode와 함께 동작합니다.",
        },
        {
          label: "02 · 실시간 스레드 & 승인",
          title: "끝없는 로그 대신 핵심 단계와 즉각 승인",
          body: "구조화된 작업 단계와 변경 사항을 한눈에 확인하세요. 에이전트가 결정을 요청하면 스마트폰에서 한 번의 탭으로 진행시킬 수 있습니다.",
        },
        {
          label: "03 · 문서·캔버스·작업 보드",
          title: "실제 산출물을 하나의 공간에",
          body: "에이전트가 스펙 문서, 인터랙티브 캔버스, 데이터베이스 테이블과 작업 항목을 직접 업데이트하며, 로컬 SQLite Hub를 통해 모든 기기에 동기화됩니다.",
        },
      ],
    },
    start: {
      title: "세 단계로 시작하세요.",
      steps: [
        {
          label: "단계 01",
          title: "macOS 또는 Linux에서 Hub 실행",
          body: "항상 켜두는 Mac에서 Offdesk를 열어 Hub로 설정하면 자동 실행됩니다. 외부 계정이 필요 없으며, Linux나 NAS에서는 한 줄로 설치됩니다:",
        },
        {
          label: "단계 02",
          title: "스마트폰 페어링 또는 브라우저 접속",
          body: 'Offdesk iOS / Android 앱으로 암호화 QR 코드를 스캔해 종단간 암호화 연결을 맺거나, <span class="inline-code">offdesk link</span>로 브라우저 링크를 여세요.',
        },
        {
          label: "단계 03",
          title: "Space를 만들고 에이전트 배치",
          body: "프로젝트 폴더를 연결하고 에이전트 팀원을 설정하세요. 자리를 비워도 대화, 문서, 파일, 백그라운드 세션이 내 머신에서 계속 유지됩니다.",
        },
      ],
      readGuide: "Mac 가이드 읽기",
      iphone: "iPhone 앱",
      android: "Android 앱",
      orBrowser: "또는 모바일 브라우저",
    },
    download: {
      title: "데스크톱·모바일·웹 네이티브 앱.",
      lead: "Mac 앱은 상시 Hub이자 네이티브 클라이언트입니다. Windows, Linux, iPhone, Android, 브라우저 모두 같은 Hub에 연결됩니다.",
      mac: {
        body: "Apple Silicon 및 Intel 공용 서명·공증 DMG. 상시 Mac에서는 Hub로, 다른 Mac에서는 클라이언트로 동작합니다.",
        button: ".dmg 다운로드",
        meta: "macOS 11+ · 유니버설 · .dmg",
      },
      windows: {
        body: "LAN, 암호화 터널 또는 offdesk.so를 통해 Mac / Linux Hub에 연결하는 네이티브 데스크톱 클라이언트입니다.",
        button: ".msi 다운로드",
      },
      linux: {
        body: "Linux 데스크톱 클라이언트입니다. Linux를 Hub로 사용하려면 오른쪽 한 줄 설치 명령으로 백그라운드 서비스를 실행하세요.",
        button: ".AppImage 다운로드",
        meta: "x64 · .AppImage · .deb 및 .rpm은 {release}",
        release: "릴리스 페이지",
      },
      iphone: {
        body: "TestFlight로 제공되는 네이티브 iOS 앱. QR 스캔으로 종단간 암호화 페어링을 지원합니다.",
        button: "TestFlight 참여",
      },
      android: {
        body: '공식 서명 APK. 최신 기기는 <span class="inline-code">arm64-v8a</span>, 확실하지 않다면 <a href="/apk/universal">범용 빌드</a>를 선택하세요.',
        button: "APK 다운로드",
      },
      cli: {
        title: "Hub, Node & CLI",
        body: "헤드리스 서버, NAS, VPS용 단일 바이너리 Rust 도구 모음. Linux 및 macOS(x64 / arm64).",
      },
    },
    how: {
      title: "로컬 우선 Rust Hub. 아웃바운드 노드. 네이티브 클라이언트.",
      items: [
        {
          title: "Hub (SQLite + 동기화)",
          body: "Coss UI 웹 워크스페이스가 내장된 Rust(Axum + SQLite) 서버. Space, 에이전트 프로필, 스레드, 문서, 캔버스, 작업을 로컬에 저장하고 동기화합니다.",
        },
        {
          title: "머신 노드",
          body: "Mac, Linux 서버, NAS, VPS에 설치합니다. WebSocket 아웃바운드 연결로 포트 포워딩이나 공인 IP 없이 파일과 지속 세션을 로컬에서 유지합니다.",
        },
        {
          title: "네이티브 & 웹 클라이언트",
          body: "데스크톱은 Coss UI + Tauri, 모바일은 네이티브 Swift/Android, 스크립트 가능한 Rust CLI와 E2E 암호화 페어링을 제공합니다.",
        },
      ],
      note: "소스 코드, API 키, 협업 기록은 모두 내 하드웨어의 SQLite Hub에 보관됩니다. 구조화된 UI 아래에서 영속적인 로컬 세션이 동작해 연결이 끊겨도 작업이 중단되지 않습니다.",
    },
    away: {
      title: "LAN에서는 완벽한 프라이버시, 외부에서도 안전한 원격 접속.",
      body: [
        "Mac, Linux, NAS, VPS에서 오픈소스 Hub를 직접 운영하세요. 모든 노드가 아웃바운드로 연결되어 포트 개방이 필요 없습니다.",
        `외부 접속이 필요할 때는 Cloudflare Tunnel 또는 <a href="${repo}/blob/main/docs/setup-public.md#tailscale">Tailscale</a>로 포트 포워딩 없이 HTTPS 접속을 열 수 있습니다.`,
        `페어링된 Offdesk 앱은 터널을 거치더라도 App과 Hub 사이를 종단간 암호화(E2EE)합니다. 자세한 내용은 <a href="${repo}/blob/main/docs/encrypted-connections.md">암호화 연결 가이드</a>를 확인하세요.`,
      ],
      tunnelGuide: "터널 가이드",
      lanSetup: "LAN 설정",
      pairing: "암호화 페어링",
      cloudSetup: "클라우드 릴레이 문서",
      homeTitle: "Cloudflare Tunnel 셀프 호스팅",
      homeBody:
        'Cloudflare Tunnel을 <span class="inline-code">server:4317</span>로 지정하고 토큰을 <span class="inline-code">.env</span>에 넣은 뒤 실행하세요:',
      copyTunnelLabel: "터널 명령 복사",
      homeAfter: "Offdesk 모바일 앱에서 QR을 스캔하면 E2EE 연결이 완료되며, 브라우저 접속은 OAuth를 설정하세요.",
      cloudBadge: "선택형 클라우드",
      cloudBody:
        "네트워크 설정 없이 쓰고 싶다면 호스팅 서비스 offdesk.so에서 암호화 릴레이와 팀 클라우드 동기화를 선택할 수 있습니다. 셀프 호스팅에는 계정이 필요 없습니다(Hub/Node/CLI MIT, 앱 FSL-1.1-MIT).",
    },
    more: {
      title: "모든 머신과 에이전트를 손안에서 지휘하세요.",
      machines: {
        title: "여러 머신을 하나의 워크스페이스로",
        body: "집의 Mac Studio, Linux 빌드 서버, NAS, VPS까지 <strong>Add a machine</strong> 한 줄 명령으로 파일·저장소·에이전트를 즉시 통합합니다.",
      },
      agents: {
        title: "쓰던 AI 런타임 그대로 연결",
        body: "기존 구독, 로컬 dotfiles, MCP 서버, Git worktree를 그대로 활용합니다.",
        anyCli: "모든 CLI / MCP",
      },
      phone: {
        title: "iPhone과 Android에서 언제든 검토하고 승인",
        body: [
          "이동 중에도 에이전트 문서와 캔버스를 검토하고, 파일 변경 사항을 확인하며, 인라인 결정 카드로 즉시 응답하세요.",
          `직접 제어가 필요할 때는 커스텀 단축키 바가 포함된 실시간 세션으로 바로 전환할 수 있습니다(<a href="${repo}/blob/main/docs/terminal-keys.md">키 바 가이드</a>).`,
          "<strong>iPhone &amp; iPad:</strong> 공개 TestFlight로 설치. <strong>Android:</strong> 자체 업데이트가 포함된 서명 APK.",
        ],
        android: "Android APK 다운로드",
        universal: "범용 APK",
        iphone: "iPhone · TestFlight",
        heroAlt: "데스크톱과 모바일에서 실행 중인 Offdesk 워크스페이스",
        iosAlt: "집 Mac Hub에 연결된 Offdesk iPhone 앱",
        stillAlt: "Offdesk 모바일 워크스페이스",
        caption: "집 Mac Hub에 실시간 연결된 Offdesk iOS 앱.",
      },
    },
    cli: {
      title: "자율 에이전트를 위한 네이티브 CLI & MCP 도구.",
      lead: "에이전트는 offdesk CLI와 MCP 도구로 작업 생성, 문서 초안 작성, 선택형 질문, 메모리 저장을 워크스페이스와 직접 연동하며 백그라운드 세션 오케스트레이션도 지원합니다.",
      body: `에이전트별로 독립 토큰을 발급하고 언제든 개별 폐기할 수 있습니다. <a href="${repo}/blob/main/SECURITY.md">보안 모델</a>`,
      copyLabel: "CLI 예제 복사",
    },
    compare: {
      title: "다른 도구와 비교",
      note: "각 프로젝트의 공식 문서를 기준으로 정리했으며 출처는 README에 있습니다.",
      project: "프로젝트",
      columns: [
        "워크스페이스 & 결과물",
        "멀티 머신 Hub",
        "데이터 및 트래픽",
        "에이전트 & CLI 워크플로",
        "셀프 호스팅",
      ],
      rows: [
        ["Space, 에이전트 프로필, 실시간 대화, 문서, 캔버스, 작업, 파일 + 세션", "하나의 Hub로 무제한 머신 연결", "내 SQLite Hub (offdesk.so 선택)", "Workspace CLI + MCP + 세션 오케스트레이션", "지원 (Hub MIT + 앱 FSL)"],
        ["클라우드 기반 Claude Code 세션 뷰어", "여러 머신 세션을 한 목록에 표시", "Anthropic 서버", "문서화되지 않음", "미지원"],
        ["브라우저 원격 터미널", "머신당 서버 1개", "LAN, Tailscale, Cloudflare", "명령 실행만 지원", "지원, MIT"],
        ["Claude & Codex 모바일 채팅 래퍼", "spawn으로 다중 머신", "기본 벤더 클라우드, E2EE", "create / send / history / wait", "선택, MIT"],
        ["에이전트 알림 및 채팅", "다중 에이전트", "기본 벤더 클라우드", "CLI 및 REST", "선택, Apache-2.0"],
        ["CLI 에이전트용 터미널 & Worktree 관리자", "SSH worktree로 다중 지원", "기본 릴레이 또는 LAN", "터미널 create / send / read / wait", "지원, MIT"],
      ],
    },
    close: {
      title: "당신의 AI 워크스페이스를 책상 밖으로.",
      lead: "Mac 또는 Linux에 Offdesk를 설치하고 AI 팀을 구성해 어디서나 작업을 이어가세요.",
      iphone: "iPhone 앱",
      android: "Android 앱",
    },
  },

  tunnel: {
    title: "Cloudflare Tunnel로 Offdesk 원격 접속하기",
    description:
      "포트를 열지 않고 어디서든 집에 있는 Hub에 접속하세요. Offdesk를 위한 Cloudflare Tunnel 전체 설정 가이드입니다.",
    heading: "Cloudflare Tunnel",
    lead: "NAS나 집에 있는 데스크톱에서 돌리는 Hub를 위한 방법입니다. <code>cloudflared</code>가 Hub 옆에서 실행되며 Cloudflare로 <em>나가는</em> 연결을 맺고, Cloudflare가 내 호스트 이름을 HTTPS로 서비스합니다. 포트 포워딩도, 동적 DNS도, 갱신할 인증서도 필요 없고, 포트 포워딩 자체가 불가능한 CGNAT 뒤에서도 동작합니다.",
    intro: `일반 브라우저 연결에서는 Cloudflare가 HTTPS를 종료하므로 터미널 트래픽을 읽을 수 있습니다. 암호화 App 페어링은 App과 Hub 사이에 암호화를 더하므로, 터널은 암호화된 터미널 내용을 전달합니다. 이 방식은 <a href="${repo}/blob/main/docs/encrypted-connections.md">암호화 연결 가이드</a>를 따르세요. 대신 <a href="${repo}/blob/main/docs/setup-public.md#tailscale">tailnet</a>을 쓸 수도 있습니다. 바이너리는 같고, 중간에 아무도 없습니다.`,
    needDomain: "Cloudflare 계정에 연결된 도메인이 필요합니다. 무료 플랜으로 충분합니다.",
    create: {
      title: "1. 터널 만들기",
      body: "Cloudflare Zero Trust 대시보드 → Networks → Tunnels → Create a tunnel → <strong>Cloudflared</strong>. 이름을 정한 다음 표시되는 토큰을 복사하세요. 설치 명령어에서 <code>--token</code> 뒤에 오는 긴 문자열입니다. 이 토큰은 자격 증명입니다. 토큰을 가진 사람은 누구든 내 터널로 트래픽을 서비스할 수 있습니다.",
      hostname: "터널에 공개 호스트 이름을 추가하세요:",
      field: "항목",
      value: "값",
      subdomain: "Subdomain / domain",
      serviceType: "Service type",
      url: "URL",
      after:
        "<code>server</code>는 <code>docker-compose.yml</code>에 정의된 Hub의 서비스 이름이며, <code>cloudflared</code>는 이 이름으로 compose 네트워크를 통해 Hub에 접근합니다. Cloudflare에서 내 머신까지의 구간은 터널 안에 있고, <code>cloudflared</code>에서 Hub까지의 구간은 Docker 네트워크를 벗어나지 않으므로 그 구간은 일반 HTTP로 충분합니다.",
    },
    hub: {
      title: "2. Hub",
      envIntro: "<code>docker-compose.yml</code> 옆의 <code>.env</code>:",
      secretPlaceholder: "openssl rand -hex 32 실행 결과",
      tokenPlaceholder: "1단계에서 받은 토큰",
      oauth: `인터넷에 공개된 Hub는 GitHub나 Google로 로그인합니다. OAuth 콜백 URL은 <a href="${repo}/blob/main/docs/setup-public.md#2-oauth-callback-urls">VPS 가이드</a>와 똑같이 등록하세요. Hub는 <code>OFFDESK_BASE_URL</code>로 콜백 URL을 만들며, 터널을 쓴다고 해서 달라지는 것은 없습니다. 그다음:`,
      profile:
        "<code>cloudflared</code>를 시작하는 것은 <code>tunnel</code> 프로필입니다. 이 프로필이 없으면 Hub만 실행되고, 여전히 <code>127.0.0.1:4317</code>에 바인딩됩니다. 둘 다 실행 중인지 확인하세요:",
    },
    machines: {
      title: "3. 머신",
      body: "브라우저에서 Hub를 열고 <strong>Add host</strong>를 선택하세요. 등록 토큰이 채워진 한 줄 명령어가 표시됩니다. 접속하려는 머신에서:",
      after:
        "Hub와 같은 LAN에 있는 머신도 Cloudflare를 거쳐 돌아옵니다. 이게 신경 쓰인다면 Hub의 LAN 주소로 등록하세요. 머신 에이전트는 Hub에 닿기만 하면 되며, 휴대폰이 같은 Hub에 다른 이름으로 접속한다는 것은 상관하지 않습니다.",
    },
    notes: {
      title: "참고 사항",
      items: [
        "<strong>URL을 아는 사람은 누구나 로그인할 수 있습니다.</strong> VPS 방식과 같습니다. 어떤 GitHub나 Google 계정이든 내 Hub에 계정을 만들 수 있으며, 허용 목록은 없습니다. Cloudflare Access로 호스트 이름 전체 앞에 로그인을 하나 더 둘 수 있지만, 그러면 브라우저가 아닌 모든 것 — <code>offdesk-node</code>, CLI, Android 앱 — 이 각자 Access 서비스 토큰을 가져야 하는데, 머신 에이전트에는 그 토큰을 넣을 곳이 없습니다. Access 정책의 범위를 브라우저 경로로 한정하거나, Access를 쓰지 말고 Hub 자체 로그인에 맡기세요.",
        "<strong>오래 유지되는 WebSocket도 문제없습니다.</strong> 머신 에이전트는 30초마다 ping을 보내고 브라우저는 애플리케이션 계층에서 ping을 보내므로, 경로 중간의 유휴 타임아웃 때문에 터미널이 조용히 끊기지 않습니다.",
        "<strong>데모가 아니라면 퀵 터널은 쓰지 마세요</strong>(<code>cloudflared tunnel --url</code>, <code>*.trycloudflare.com</code> 호스트 이름). 재시작할 때마다 호스트 이름이 바뀌어 OAuth 콜백 URL, 등록된 모든 머신, 이전 주소를 저장해 둔 휴대폰이 모두 무효가 됩니다.",
      ],
    },
    others: `다른 두 방식(Caddy를 앞에 둔 VPS, Tailscale)과 세 방식의 장단점 비교는 <a href="${repo}/blob/main/docs/setup-public.md">docs/setup-public.md</a>에 있습니다.`,
  },

  mac: {
    title: "Mac에서 첫 터미널 열기",
    description: "Mac에 Offdesk를 설치하고, 첫 터미널을 열고, 휴대폰을 연결하는 방법을 스크린샷과 함께 안내합니다.",
    eyebrow: "시작하기 · macOS",
    lead: "계속 켜 두는 Mac을 Hub로 만드세요. 그런 다음 휴대폰에서 그 Mac의 터미널을 여세요. 처음에는 두 기기를 같은 로컬 네트워크에 두고 시작하세요.",
    preview: "스크린샷 안내",
    previewText:
      "이 스크린샷은 Mac Mini에서 0.6.4-rc.1을 테스트하며 찍은 것입니다. 현재 안정 버전에는 개선된 휴대폰 페어링과 원격 접속 설정이 들어 있습니다. 아래 안내는 새 버전을 기준으로 하며, 이전 스크린샷에는 RC 표시와 이전 레이아웃이 그대로 남아 있습니다. 이제 페어링 패널에서 Offdesk App과 Browser access가 분리되어 있습니다. 다운로드 버튼은 안정 버전을 제공합니다.",
    download: "Mac용 다운로드",
    phone: "휴대폰 앱 받기",
    contents: "이 페이지의 내용",
    stepLabel: "{n}단계",
    openScreenshot: "전체 스크린샷 열기",
    before: "시작하기 전에",
    needs: [
      "전원이 계속 켜져 있고 네트워크에 연결된 Mac과, 그 Mac의 macOS 로그인 계정.",
      "같은 로컬 네트워크에 있는 휴대폰과 Mac. 유선으로 연결된 Mac과 같은 공유기의 Wi-Fi에 연결된 휴대폰도 됩니다.",
      "휴대폰의 Offdesk: iPhone / iPad는 TestFlight, Android는 이 사이트의 APK.",
    ],
    terms:
      "Hub는 연결을 관리하고, Node는 머신의 터미널을 사용할 수 있게 해 줍니다. 이 Mac을 Hub로 선택하면 둘 다 설치됩니다. 일반적인 App 설정에서는 install.sh 명령을 따로 실행하거나 Docker를 설치할 필요가 없습니다.",
    steps: {
      install: {
        title: "1. Mac 앱 설치하기",
        body: "<a href='/mac'>Mac 다운로드 페이지</a>에서 디스크 이미지를 받으세요. DMG를 열고 Offdesk를 응용 프로그램 폴더로 드래그한 다음, 설치된 앱을 여세요. 마운트된 디스크 이미지에서 계속 실행하지 마세요.",
        extra:
          "표준 macOS 계정에서는 시스템의 응용 프로그램 폴더에 쓰려면 관리자 암호가 필요할 수 있습니다. 내 홈 디렉터리 안의 응용 프로그램 폴더를 써도 됩니다. 스크린샷의 RC는 테스트 빌드라는 표시입니다.",
        alt: "Offdesk RC와 응용 프로그램 폴더 바로가기가 있는 Mac 디스크 이미지 창.",
        caption: "앱을 응용 프로그램 폴더로 드래그한 다음, 설치된 앱을 실행하세요.",
      },
      choose: {
        title: "2. 이 Mac을 Hub로 만들기",
        body: "<strong>Which machine is this?</strong>에서 <strong>The one that stays on → Set this machine up</strong>을 선택하세요. 휴대폰에서 이 Mac의 터미널에 접속하려면 이 옵션을 선택합니다.",
        extra:
          "다른 곳에 이미 Hub가 있고 이 Mac을 클라이언트로 쓰려는 경우에만 <strong>Just connecting</strong>을 선택하세요. 이 로컬 설정에는 계정을 만들 필요가 없습니다.",
      },
      ready: {
        title: "3. Mac 준비가 끝날 때까지 기다리기",
        body: "새 설정 과정은 휴대폰 연결 화면을 보여 주기 전에 네 가지를 확인합니다. 화면에 주소가 나타났다고 해서 설정이 끝난 것은 아닙니다.",
        checks: [
          "Hub가 실행 중이며 응답합니다.",
          "이 Mac이 Hub에 등록되어 있습니다.",
          "로컬 Node가 온라인 상태입니다.",
          "터미널 도구인 tmux를 사용할 수 있습니다.",
        ],
        extra:
          "준비가 끝나면 <strong>Connect your phone</strong>이 표시됩니다. <strong>Pair an encrypted device</strong>를 선택해 페어링 코드를 생성하세요. 확인에 실패하면 설정 화면의 재시도 버튼을 누르세요. macOS가 Offdesk의 수신 연결 허용 여부를 물으면, 휴대폰으로 접속하려는 Mac에서 허용하세요.",
      },
      terminal: {
        title: "4. 첫 터미널 열기",
        body: "<strong>Open my terminal</strong>을 선택하세요. <strong>No terminals yet</strong>이 보이면 오른쪽 위 컨트롤을 확인하세요. <strong>Watching / Viewing</strong>이라고 표시되어 있으면 클릭해 제어권을 가져온 다음 <strong>Start terminal</strong>을 선택하세요. 다른 기기가 이미 제어권을 갖고 있다면, 정말 넘겨받으려는 것인지 확인하세요.",
        extra:
          "이 줄을 입력하고 Enter를 누르세요. 그 아래에 같은 문구가 출력되어야 합니다. 휴대폰에서 입력하더라도 명령은 Mac에서 실행됩니다.",
        alt: "테스트 계정의 Mac 셸에서 Offdesk로 echo hello from offdesk를 실행하고, 그 아래에 hello from offdesk가 출력된 모습.",
        caption: "입력과 출력이 제대로 동작하는 실제 셸입니다. 터미널을 만들거나 입력할 수 있는지는 제어 상태에 따라 달라집니다.",
      },
      phone: {
        title: "5. 휴대폰 앱으로 스캔하기",
        body: "Mac에서 <strong>Phone</strong> 또는 <strong>Show me</strong>를 선택해 연결 패널을 여세요. <strong>Offdesk App · Recommended</strong>를 선택한 다음 <strong>Pair an encrypted device</strong>를 선택하세요. 휴대폰 App의 연결 화면에서 <strong>Scan QR Code</strong>를 선택하고 새로 생성된 암호화 페어링 코드를 스캔하세요. 카메라 접근을 요청하면 허용하세요.",
        extra:
          "<strong>Browser access</strong>는 휴대폰 기본 카메라로 스캔해 브라우저에서 열 수 있는 로그인 코드를 제공합니다. <strong>Offdesk App</strong>은 App 스캐너용 암호화 페어링 코드를 생성합니다. 한 가지 방식만 고르세요. 두 코드를 모두 스캔할 필요는 없습니다. 페어링 코드가 만료되면 Mac에서 새로 생성하세요.",
        alt: "로컬 주소, 휴대폰 앱 링크, Pair an encrypted device가 있는 Mac의 휴대폰 연결 패널. 로그인 코드와 링크는 가려져 있습니다.",
        caption: "이전 스크린샷은 코드와 로그인 링크를 가렸습니다. 0.7.1에서는 Offdesk App을 선택해 직접 페어링 코드를 생성하세요.",
        after:
          "페어링한 뒤 이 Mac과 그 터미널을 찾으세요. 선택할 터미널이 없으면 이전 단계대로 Mac에서 터미널을 만드세요. 휴대폰에서 짧은 명령을 실행해 본 다음, 휴대폰 App을 종료했다가 다시 열어 다시 연결되는지 확인하세요.",
      },
      return: {
        title: "6. 앱을 닫았다가 터미널로 돌아오기",
        body: "Mac App을 종료해도 Hub와 Node 서비스는 백그라운드에서 계속 실행됩니다. App을 다시 열면 터미널로 돌아갈 수 있습니다. App 종료는 Mac을 잠자기 상태로 두거나, 시스템을 종료하거나, macOS에서 로그아웃하는 것과는 다릅니다.",
        extra:
          "Mac은 전원을 켜 두고, 로그인한 상태로, 네트워크에 연결해 두세요. 로컬 주소는 그 네트워크 안에서 동작합니다. 집 밖에서 Offdesk를 쓸 준비가 되면 원격 접속을 따로 설정하세요. 코드를 스캔한다고 해서 로컬 주소가 인터넷에서 접근 가능해지지는 않습니다.",
      },
      cloud: {
        title: "7. 선택 사항: Offdesk 계정으로 집 밖에서 연결하기",
        body: "Offdesk(offdesk.so)를 통한 원격 접속은 현재 초대 전용 베타입니다. 로그인하고 <a href='https://offdesk.so'>offdesk.so</a>에서 초대를 등록하세요. Mac에서 <strong>Set up remote access</strong>를 선택하고, 로그인 단계를 따라 진행한 뒤 컴퓨터 인증을 확인하세요. 원격 주소가 준비되면 Offdesk App 방식으로 휴대폰을 페어링하세요.",
        extra:
          "처음 사용하는 사람의 전체 과정을 따라 하려면 이 사이트에서 최신 안정 버전의 macOS 앱과 Android 앱을 설치하세요. iOS는 TestFlight로 배포되며, 받을 수 있는 빌드는 테스트 그룹에 따라 다릅니다. 설정을 마친 뒤 Mac은 온라인 상태로 두고 휴대폰의 Wi-Fi를 꺼서 모바일 데이터로 터미널이 열리는지 확인하세요. 페어링된 휴대폰에서는 제목을 눌러 <strong>Hub &amp; connection</strong>을 열 수 있습니다. 로컬 네트워크에서만 쓴다면 Offdesk 계정과 초대는 건너뛰어도 됩니다.",
      },
    },
    trouble: "화면이 다르게 보인다면",
    faqs: [
      [
        "Connect a machine / Generate a token",
        "Hub에 아직 사용할 수 있는 머신이 없다는 뜻입니다. 휴대폰을 호스트로 만들 필요는 없습니다. 먼저 Mac에서 설정을 확인하세요. 이전 0.6.3 버전의 문제라면, 이 Mac에서 Generate a token을 선택하고 생성된 명령 전체를 같은 Mac의 시스템 터미널에서 실행해 수동으로 복구할 수 있습니다. 이는 이전 릴리스를 위한 복구 방법이며, 일반 설치에 필요한 단계가 아닙니다.",
      ],
      [
        "스캔하면 로그인 페이지가 열리거나, IP 주소만으로는 로그인되지 않음",
        "주소에는 로그인 자격 증명이 들어 있지 않습니다. 브라우저 로그인에는 전체 로그인 링크나 그 일반 QR 코드를 쓰세요. 암호화 페어링에는 App의 스캐너로 암호화 페어링 코드를 스캔하세요. 전체 로그인 링크와 QR 코드는 공유 채팅에 올리지 마세요.",
      ],
      [
        "휴대폰이 연결되지 않거나 화면이 비어 있음",
        "두 기기가 같은 로컬 네트워크에 있는지, 선택한 주소에 휴대폰에서 접근할 수 있는지 확인하세요. 게스트 Wi-Fi는 기기끼리 격리할 수 있습니다. Mac에서 터미널이 동작하는지 확인하고, 휴대폰의 로컬 네트워크 권한을 확인하세요. 스캔 후에도 화면이 계속 검은색이라면 App을 종료했다가 다시 열고, App 버전, 휴대폰 모델, 재현 단계를 알려 주세요. 매번 다시 열어야 하는 상황이어서는 안 됩니다.",
      ],
    ] as [string, string][],
    tested: "실제로 무엇을 테스트했나요?",
    testedIntro:
      "2026년 9월 7일, Mac Mini에서 새로 만든 표준 계정 offdesk-test로 테스트했습니다. Offdesk 설정이나 서비스가 없고, 설치 스크립트도 미리 실행하지 않은 상태였습니다. 공장 초기화한 Mac이 아니라 깨끗한 사용자 계정이었습니다. 9월 10일에는 같은 테스트 계정에서 App/Hub 설정을 백업하고 초기화한 뒤, 0.7.1-rc.1의 자동 설정, 암호화 코드 생성, 터미널 입력, 다시 열기를 검증했습니다. 이 후속 테스트에서는 시스템 도구, 브라우저 상태, 이전 tmux 세션이 그대로 남아 있었습니다.",
    passed: [
      "DMG 다운로드, 사용자의 응용 프로그램 폴더로 드래그, Finder에서 실행.",
      "Hub / Node 자동 설치, 머신 등록, 실시간 연결 및 tmux 확인, 이어서 내용이 채워진 QR 코드 표시.",
      "실제 터미널에서의 입력과 출력.",
      "App을 종료했다가 다시 연 뒤의 터미널 유지, 테스트 Hub만 재시작한 뒤의 재연결.",
    ],
    pending:
      "이번 테스트에서 아직 완료하지 못한 항목: 실제 휴대폰에서의 스캔과 완전 종료 후 다시 열기, 테스트 사용자의 로그아웃/로그인, 서명·공증된 정식 배포 패키지의 Gatekeeper 통과. RC의 첫 실행은 사용자가 직접 허용했으며, 이것이 정식 배포 패키지가 통과된다는 증거는 아닙니다.",
    known:
      "온보딩 문제도 하나 재현했습니다. Watching 상태에서는 Start terminal 동작이 숨겨집니다. 다음에 할 일이 분명하도록 4단계에 제어권을 가져오는 동작을 넣었습니다.",
    next: "다음 단계",
    nextText: "먼저 로컬 네트워크에서 익숙해진 다음, 암호화 연결과 원격 접속에 대해 읽어 보세요.",
    encryption: "암호화 연결",
    lan: "로컬 네트워크 문제 해결",
    allDocs: "전체 기술 문서",
  },
};

export default ko;
