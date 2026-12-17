// English, the source language. Its shape is the type every other
// dictionary must match: a missing, extra or renamed key is a type error, and
// src/i18n/index.ts also checks the shape when the site builds.
//
// Every string shown as page text is HTML and may contain inline markup
// (<a>, <strong>, <em>, <code>, <span class="inline-code">), so a literal "<"
// is written &lt;. Strings used as attributes or metadata (title,
// description, *Label, *Alt, alt) and the .env placeholders are plain text. Placeholders in {braces} are filled in
// by the template. Commands, flags, paths, code and product names stay in
// English in every language.

const repo = "https://github.com/zalify/offdesk";

const en = {
  chrome: {
    skip: "Skip to content",
    homeLabel: "Offdesk home",
    navLabel: "Main",
    nav: {
      download: "Download",
      how: "Architecture",
      away: "Remote access",
      docs: "Docs",
      cli: "Agents & CLI",
    },
    discordLabel: "Offdesk on Discord",
    githubLabel: "Offdesk on GitHub",
    language: "Language",
    languageLabel: "Language: {name}. Choose another language",
    footer: {
      madeBy: "made by {zalify}",
      tagline: "self-hosted AI agent workspace",
      gettingStarted: "Getting started",
      tunnel: "Tunnel guide",
      security: "Security",
      releases: "Release notes",
    },
    copy: "Copy",
    copied: "Copied",
    copyFailed: "Press ⌘C",
  },

  home: {
    title: "Offdesk — Your AI team, off the desk",
    description:
      "Self-hosted AI agent workspace and remote command center. Give each agent a role, rules, and memory—collaborate across live threads, tasks, docs, canvases, and files on your own machines from desktop or phone.",
    hero: {
      badge: "Open Source · Local-First AI Workspace",
      title: "Your AI team, off the desk.",
      lead: "Turn your own machines into a shared AI workspace. Give each agent a role, rules, and memory—then collaborate across live threads, tasks, docs, and canvases from your desktop or phone.",
      downloadMac: "Download for Mac",
      allDownloads: "All downloads",
      copyInstallLabel: "Copy the install command",
      note: "Signed and notarized universal Mac app (Apple silicon & Intel). Or install the self-hosted Hub on macOS or Linux in one line.",
      figcaption: "Interactive preview: switch tabs to inspect live agent threads, task boards, docs & canvases, and connected machines.",
    },
    workbench: {
      tabs: {
        chat: "Agents & Chat",
        tasks: "Tasks & Boards",
        docs: "Docs & Canvas",
        machines: "Machines & Files",
      },
      spaceName: "Offdesk",
      online: "Hub Online · 3 machines",
      approvePrompt: "Ready to ship Offdesk v0.51.0 to TestFlight and Desktop?",
      approveHint: "All 16 CI checks passed · macOS notarized DMG + iOS IPA + Android APK verified",
      approveBtn: "Approve & Ship",
      approvedBtn: "Approved · Shipping",
      holdBtn: "Hold for review",
      heldBtn: "Held for review",
    },
    proofLabel: "At a glance",
    proof: [
      { key: "Agent Dossiers", value: "Soul, rules & persistent memory" },
      { key: "Deliverables", value: "Threads, docs, canvases & boards" },
      { key: "Every Device", value: "macOS, Windows, Linux, iOS & Android" },
      { key: "Any AI Runtime", value: "Claude Code, Codex, Gemini & OpenCode" },
      { key: "Self-Hosted", value: "Local SQLite Hub (MIT), optional cloud" },
    ],
    beats: {
      kicker: "Workspace",
      title: "Built for collaborating with AI away from your desk.",
      items: [
        {
          label: "01 · Agent Dossiers",
          title: "Teammates with soul, rules, and memory",
          body: "Organize agents into Spaces. Each agent keeps a living dossier—its role, non-negotiable team rules, and memory of past decisions—across Claude Code, Codex, Gemini CLI, or OpenCode.",
        },
        {
          label: "02 · Live Threads & Approvals",
          title: "Steer work from anywhere, not raw logs",
          body: "Follow structured progress steps and diffs instead of scrolling endless TTY output. When an agent hits a product or release decision, tap once on your phone to unblock it.",
        },
        {
          label: "03 · Docs, Canvases & Tasks",
          title: "Real deliverables in one shared workspace",
          body: "Agents write specs, render interactive visual canvases, maintain structured tables, and update work items—all stored in your Hub SQLite and synced across every device.",
        },
      ],
    },
    start: {
      title: "Up and running in three steps.",
      steps: [
        {
          label: "Step 01",
          title: "Start the Hub on macOS or Linux",
          body: "Open the Mac app on the computer that stays on and choose it as your Hub—it runs at login and restarts automatically, with zero vendor account required. On Linux or a NAS, one line installs the same Hub:",
        },
        {
          label: "Step 02",
          title: "Pair your phone or open in a browser",
          body: 'Scan the encrypted pairing code from the Offdesk iOS or Android app for end-to-end encrypted access, or generate a browser sign-in link with <span class="inline-code">offdesk link</span>.',
        },
        {
          label: "Step 03",
          title: "Create a Space and bring your agents",
          body: "Connect your project folders, define your agent teammates, and start delegating tasks. Walk away from your desk—every thread, file, doc, and session stays live on your machines.",
        },
      ],
      readGuide: "Read the Mac guide",
      iphone: "iPhone app",
      android: "Android app",
      orBrowser: "or any mobile browser",
    },
    download: {
      title: "Native apps for desktop, mobile, and the web.",
      lead: "The Mac app doubles as your always-on Hub and native workspace client. Windows, Linux, iPhone, Android, and browsers connect seamlessly to the same Hub.",
      mac: {
        body: "Universal DMG for Apple silicon and Intel, signed with Developer ID and notarized. Acts as your local Hub on an always-on Mac, or a workspace client anywhere else.",
        button: "Download .dmg",
        meta: "macOS 11+ · Universal · .dmg",
      },
      windows: {
        body: "Native desktop workspace client connecting to your Mac or Linux Hub over LAN, encrypted relay, or offdesk.so.",
        button: "Download .msi",
      },
      linux: {
        body: "Desktop client for Linux workstations. Want this Linux machine to host the Hub? Use the one-line installer to run it as a background service.",
        button: "Download .AppImage",
        meta: "x64 · .AppImage · .deb and .rpm on {release}",
        release: "the release page",
      },
      iphone: {
        body: "Native Swift + WebView iOS app via TestFlight. Scan your Hub's QR code for encrypted pairing and manage agents on the go.",
        button: "Join TestFlight",
      },
      android: {
        body: 'Direct signed APK. Choose <span class="inline-code">arm64-v8a</span> for modern phones, or <a href="/apk/universal">universal</a> if unsure.',
        button: "Download APK",
      },
      cli: {
        title: "Hub, Node & CLI",
        body: "Single-binary Rust suite for headless servers, NAS boxes, and VPS hosts. Linux and macOS, x64 and arm64.",
      },
    },
    how: {
      title: "Local-first Rust Hub. Outbound nodes. Native clients.",
      items: [
        {
          title: "Hub (SQLite + Sync)",
          body: "A fast Rust server (Axum + SQLite) with the Coss UI web workspace embedded. Stores Spaces, agent dossiers, threads, docs, canvases, tasks, and routes live connections across all your devices.",
        },
        {
          title: "Machine Nodes",
          body: "Install on every Mac, Linux server, NAS, or VPS you own. Nodes dial outbound over WebSocket—no inbound ports or public IP required—keeping project files, worktrees, and persistent tmux/agent sessions alive locally.",
        },
        {
          title: "Native & Web Clients",
          body: "Built with Coss UI and Tauri on desktop, native Swift/Android shells on mobile, plus a scriptable Rust CLI. End-to-end encrypted app pairing keeps your workspace private even over public tunnels.",
        },
      ],
      note: "Your source code, API keys, and workspace history live in your own SQLite Hub on your own hardware. Beneath the structured chat and deliverables UI, background agent processes still run in durable local sessions that survive disconnects.",
    },
    away: {
      title: "Private on your LAN. Reachable from anywhere.",
      body: [
        "Run the open-source Hub on your Mac, Linux workstation, NAS, or VPS. All machine nodes dial outbound to your Hub, so nothing needs an exposed router port.",
        `Need access away from home? Pair your Hub with Cloudflare Tunnel or <a href="${repo}/blob/main/docs/setup-public.md#tailscale">Tailscale</a> for zero-port-forwarding HTTPS access across your devices.`,
        `Paired Offdesk desktop and mobile apps encrypt traffic end to end between App and Hub—even across third-party tunnels. Read the <a href="${repo}/blob/main/docs/encrypted-connections.md">encrypted connection guide</a>.`,
      ],
      tunnelGuide: "Tunnel guide",
      lanSetup: "LAN setup",
      pairing: "Encrypted pairing",
      cloudSetup: "Cloud relay docs",
      homeTitle: "Self-host with Cloudflare Tunnel",
      homeBody:
        'Point a Cloudflare Tunnel at <span class="inline-code">server:4317</span>, add your token to <span class="inline-code">.env</span>, and start the stack:',
      copyTunnelLabel: "Copy the tunnel commands",
      homeAfter:
        "Scan the pairing QR code from the Offdesk mobile app for E2EE access, or configure OAuth for browser access.",
      cloudBadge: "Optional Cloud",
      cloudBody:
        "Prefer zero infrastructure setup? Hosted Offdesk at offdesk.so adds optional managed encrypted relay and team cloud sync. Self-hosting never requires an offdesk.so account: the Hub, node, and CLI are MIT licensed, and the apps are source-available under FSL-1.1-MIT.",
    },
    more: {
      title: "Every machine, every agent, one mobile command center.",
      machines: {
        title: "Unify all your machines",
        body: "Mac Studio at home, Linux build box, NAS, and cloud VPS. Click <strong>Add a machine</strong> in Offdesk and paste one join command—its files, repos, and agents appear immediately.",
      },
      agents: {
        title: "Bring your own AI runtimes",
        body: "Offdesk works with the agents and subscriptions you already pay for—your local dotfiles, MCP servers, and git worktrees stay untouched.",
        anyCli: "Any CLI / MCP",
      },
      phone: {
        title: "Stay in the loop from iPhone and Android",
        body: [
          "Review structured agent drafts, inspect diffs and project files, answer inline decision cards, and switch between Spaces while away from your keyboard.",
          `Need direct hands-on control? Drop straight into the live underlying session with customizable shortcut keys and quick confirmation controls (<a href="${repo}/blob/main/docs/terminal-keys.md">key bar guide</a>).`,
          "<strong>iPhone &amp; iPad:</strong> install via public TestFlight. <strong>Android:</strong> download the signed APK with built-in updates.",
        ],
        android: "Download Android APK",
        universal: "Universal APK",
        iphone: "iPhone · TestFlight",
        heroAlt: "Offdesk workspace running across desktop and mobile",
        iosAlt: "Offdesk iPhone app showing a live AI coding agent session",
        stillAlt: "Offdesk mobile workspace connected to a home Mac Hub",
        caption: "Real Offdesk mobile app connected to a home Mac Hub.",
      },
    },
    cli: {
      title: "Native CLI & MCP tools for autonomous agents.",
      lead: "Agents collaborate directly with the workspace using the offdesk CLI and MCP tools—tracking work items, publishing long-form drafts, asking structured multiple-choice questions, and persisting memory—while still supporting scriptable session orchestration.",
      body: `Scoped tokens grant explicit access per agent or automation pipeline and can be revoked individually at any time. <a href="${repo}/blob/main/SECURITY.md">Security model</a>`,
      copyLabel: "Copy CLI example",
    },
    compare: {
      title: "How Offdesk compares",
      note: "Based on each project's public documentation. Sources are listed in the repository README.",
      project: "Project",
      columns: [
        "Workspace & deliverables",
        "Multi-machine Hub",
        "Where data lives",
        "Agent & CLI workflow",
        "Self-hosted",
      ],
      rows: [
        ["Spaces, agent dossiers, live threads, docs, canvases, tasks, files + sessions", "Unlimited machines behind one Hub", "Your own SQLite Hub (optional offdesk.so)", "Workspace CLI + MCP + session orchestration", "Yes, MIT Hub + FSL apps"],
        ["Cloud-hosted Claude Code session viewer", "Sessions from several machines in one list", "Anthropic servers", "Not documented", "No"],
        ["Browser remote terminal", "One server per machine", "Your choice: LAN, Tailscale, Cloudflare", "Launches commands only", "Yes, MIT"],
        ["Wrapped Claude & Codex mobile chat", "Multiple machines via spawn", "Vendor cloud by default, E2EE", "create / send / history / wait", "Optional, MIT"],
        ["Agent session notifications & chat", "Multiple agents", "Vendor cloud by default", "CLI and REST", "Optional, Apache-2.0"],
        ["Terminal + git worktree manager for CLI agents", "Multiple via SSH worktrees", "Vendor relay by default or LAN", "Terminal create / send / read / wait", "Yes, MIT"],
      ],
    },
    close: {
      title: "Take your AI workspace off the desk.",
      lead: "Install Offdesk on your Mac or Linux machine, set up your AI teammates, and keep shipping from anywhere.",
      iphone: "iPhone app",
      android: "Android app",
    },
  },

  tunnel: {
    title: "Offdesk behind a Cloudflare Tunnel",
    description:
      "Reach the hub at home from anywhere, with no port opened: the full Cloudflare Tunnel setup for Offdesk.",
    heading: "A Cloudflare Tunnel",
    lead: "For a hub on a NAS or a desktop at home. <code>cloudflared</code> runs next to the hub and dials <em>out</em> to Cloudflare, which then serves your hostname over HTTPS. No port forwarding, no dynamic DNS, no certificate to renew, and it works behind CGNAT where forwarding a port is not even possible.",
    intro: `For ordinary browser connections, Cloudflare terminates HTTPS and can read terminal traffic. Encrypted App pairing adds encryption between the App and Hub, so the tunnel carries encrypted terminal content. Follow the <a href="${repo}/blob/main/docs/encrypted-connections.md">encrypted connection guide</a> for that mode. You can also use a <a href="${repo}/blob/main/docs/setup-public.md#tailscale">tailnet</a> instead: same binaries, nobody in the middle.`,
    needDomain: "You need a domain on a Cloudflare account. The free plan is enough.",
    create: {
      title: "1. Create the tunnel",
      body: "Cloudflare Zero Trust dashboard → Networks → Tunnels → Create a tunnel → <strong>Cloudflared</strong>. Name it, then copy the token it shows you — the long string after <code>--token</code> in the install command. That token is a credential: anyone holding it can serve traffic as your tunnel.",
      hostname: "Add a public hostname to the tunnel:",
      field: "Field",
      value: "Value",
      subdomain: "Subdomain / domain",
      serviceType: "Service type",
      url: "URL",
      after:
        "<code>server</code> is the hub's service name in <code>docker-compose.yml</code>, which is how <code>cloudflared</code> reaches it over the compose network. The hop from Cloudflare to your machine is inside the tunnel; the hop from <code>cloudflared</code> to the hub never leaves the Docker network, so plain HTTP there is fine.",
    },
    hub: {
      title: "2. Hub",
      envIntro: "<code>.env</code> next to <code>docker-compose.yml</code>:",
      // Placeholders inside the .env example; the angle brackets are added
      // by the template.
      secretPlaceholder: "output of: openssl rand -hex 32",
      tokenPlaceholder: "the token from step 1",
      oauth: `A hub on the internet signs in through GitHub or Google. Register the OAuth callback URLs exactly as in <a href="${repo}/blob/main/docs/setup-public.md#2-oauth-callback-urls">the VPS guide</a> — the hub builds them from <code>OFFDESK_BASE_URL</code>, and nothing about a tunnel changes that. Then:`,
      profile:
        "The <code>tunnel</code> profile is what starts <code>cloudflared</code>; without it you get the hub alone, still bound to <code>127.0.0.1:4317</code>. Check both are up:",
    },
    machines: {
      title: "3. Machines",
      body: "Open the hub in a browser and choose <strong>Add host</strong>: it shows one line with a registration token filled in. On the machine you want to reach:",
      after:
        "A machine on the same LAN as the hub still goes out to Cloudflare and back. If that bothers you, register it with the hub's LAN address instead — the machine agent only needs to reach the hub, and it does not care that your phone reaches the same hub by a different name.",
    },
    notes: {
      title: "Notes",
      items: [
        "<strong>Sign-in is open to anyone who finds the URL</strong>, same as the VPS path: any GitHub or Google account can create an account on your hub. There is no allowlist. Cloudflare Access can put a second login in front of the whole hostname, but everything that is not a browser — <code>offdesk-node</code>, the CLI, the Android app — then needs an Access service token of its own, and the machine agent has nowhere to put one. Either scope the Access policy to the browser paths, or leave it off and rely on the hub's own sign-in.",
        "<strong>Long-lived WebSockets are fine.</strong> Machine agents ping every 30 seconds and browsers ping at the application layer, so idle timeouts along the path do not silently drop terminals.",
        "<strong>Do not use a quick tunnel</strong> (<code>cloudflared tunnel --url</code>, the <code>*.trycloudflare.com</code> hostnames) for anything but a demo. The hostname changes every restart, which invalidates your OAuth callback URLs, every registered machine, and any phone that has the old one saved.",
      ],
    },
    others: `The other two routes — a VPS behind Caddy, and Tailscale — with the trade-offs between all three: <a href="${repo}/blob/main/docs/setup-public.md">docs/setup-public.md</a>.`,
  },

  mac: {
    title: "Your first terminal, from a Mac",
    description: "A screenshot guide to installing Offdesk on a Mac, opening your first terminal, and connecting your phone.",
    eyebrow: "Getting started · macOS",
    lead: "Make the Mac that stays on your hub. Then open its terminal from your phone. Start with both devices on the same local network.",
    preview: "About the screenshots",
    previewText:
      "These screenshots come from our Mac Mini test of 0.6.4-rc.1. The current stable release includes updated phone pairing and remote access setup. The instructions below follow the new version; the older screenshots retain their RC labels and layout. The pairing panel now separates Offdesk App from Browser access. The download button serves the stable release.",
    download: "Download for Mac",
    phone: "Get the phone app",
    contents: "On this page",
    stepLabel: "step {n}",
    openScreenshot: "Open full screenshot",
    before: "Before you start",
    needs: [
      "A Mac that can stay powered on and connected, and its macOS login account.",
      "Your phone and Mac on the same local network. A wired Mac and a phone on the same router’s Wi-Fi work too.",
      "Offdesk on your phone: TestFlight for iPhone / iPad, or the Android APK from this site.",
    ],
    terms:
      "The Hub manages connections; the Node makes a machine’s terminals available. Choosing this Mac as the Hub installs both. The normal App setup does not need a separate install.sh command or Docker.",
    // Each step's title starts with its number, "1. …": the template splits
    // it into the step label and the heading.
    steps: {
      install: {
        title: "1. Install the Mac app",
        body: "Get the disk image from the <a href='/mac'>Mac download page</a>. Open the DMG, drag Offdesk into Applications, then open the installed copy. Do not keep running it from the mounted disk image.",
        extra:
          "A standard macOS account may need an administrator’s password to write to the system Applications folder. You can also use an Applications folder inside your own home directory. RC in the screenshot identifies our test build.",
        alt: "The Mac disk image window containing Offdesk RC and an Applications folder shortcut.",
        caption: "Drag the app into Applications, then launch the installed copy.",
      },
      choose: {
        title: "2. Make this Mac the hub",
        body: "At <strong>Which machine is this?</strong>, choose <strong>The one that stays on → Set this machine up</strong>. Choose this when you want your phone to reach terminals running on this Mac.",
        extra:
          "Choose <strong>Just connecting</strong> only if you already have a Hub elsewhere and want to use this Mac as a client. You do not need to create an account for this local setup.",
      },
      ready: {
        title: "3. Let the Mac finish getting ready",
        body: "The updated setup checks four things before showing the phone connection screen. An address appearing on screen alone does not prove setup is finished.",
        checks: [
          "The Hub is running and responding.",
          "This Mac is registered with the Hub.",
          "The local Node is online.",
          "The terminal tool, tmux, is available.",
        ],
        extra:
          "Once ready, you will see <strong>Connect your phone</strong>. Choose <strong>Pair an encrypted device</strong> to generate the pairing code. If a check fails, use the retry action on the setup screen. If macOS asks whether Offdesk can accept incoming connections, allow it on the Mac you want your phone to reach.",
      },
      terminal: {
        title: "4. Open your first terminal",
        body: "Choose <strong>Open my terminal</strong>. If you see <strong>No terminals yet</strong>, check the top-right control: if it says <strong>Watching / Viewing</strong>, click it to take control, then choose <strong>Start terminal</strong>. If another device already has control, make sure you intend to take over.",
        extra:
          "Type this line and press Enter. You should see the words returned below it. Commands run on your Mac, even when you type them on your phone.",
        alt: "Offdesk running echo hello from offdesk in the test account’s Mac shell, with hello from offdesk returned below.",
        caption: "A real shell, with working input and output. Control status determines whether you can create a terminal or type.",
      },
      phone: {
        title: "5. Scan from the phone app",
        body: "On the Mac, choose <strong>Phone</strong> or <strong>Show me</strong> to open the connection panel. Select <strong>Offdesk App · Recommended</strong>, then <strong>Pair an encrypted device</strong>. In the phone App’s connection screen, choose <strong>Scan QR Code</strong> and scan the newly generated encrypted pairing code. Allow camera access when prompted.",
        extra:
          "<strong>Browser access</strong> provides a sign-in code your phone’s system camera can open in a browser. <strong>Offdesk App</strong> generates an encrypted pairing code for the App’s scanner. Choose one mode; you do not need to scan both codes. Generate a new pairing code on the Mac if it expires.",
        alt: "The Mac phone connection panel with a local address, phone app links and Pair an encrypted device; the sign-in code and link are hidden.",
        caption: "The older screenshot hides its code and sign-in link. In 0.7.1, select Offdesk App and generate your own pairing code.",
        after:
          "After pairing, look for this Mac and its terminal. If there is no terminal to select, create one on the Mac using the previous step. Try a short command from the phone, then quit and reopen the phone App to check it connects again.",
      },
      return: {
        title: "6. Close the app. Come back to your terminal.",
        body: "Quitting the Mac App leaves the Hub and Node services running in the background. Reopening the App lets you return to the terminal. Quitting the App is different from putting the Mac to sleep, shutting it down, or logging out of macOS.",
        extra:
          "Keep the Mac powered on, logged in and connected. A local address works on that network; set up remote access separately when you are ready to use Offdesk away from home. Scanning a code does not make a local address reachable over the internet.",
      },
      cloud: {
        title: "7. Optional: connect away from home with your Offdesk account",
        body: "Remote access through Offdesk (offdesk.so) is currently an invite-only beta. Sign in and redeem your invitation at <a href='https://offdesk.so'>offdesk.so</a>. On the Mac, choose <strong>Set up remote access</strong>, follow the sign-in steps and verify the computer authorization. Once the remote address is ready, pair your phone using the Offdesk App mode.",
        extra:
          "For the full new-user journey, install the latest stable macOS and Android apps from this site. iOS is distributed through TestFlight; available builds depend on your testing group. After setup, turn off the phone’s Wi-Fi and check the terminal over mobile data while the Mac stays online. A paired phone opens <strong>Hub &amp; connection</strong> from its title. Local-network use can skip the Offdesk account and invitations.",
      },
    },
    trouble: "If your screen looks different",
    faqs: [
      [
        "Connect a machine / Generate a token",
        "The Hub has no usable machine yet; your phone does not need to become a host. Check setup on the Mac first. For the older 0.6.3 issue, a manual recovery is to choose Generate a token on this Mac and run the full generated command in this same Mac’s system Terminal. This is a recovery path for the older release, not a required step of normal installation.",
      ],
      [
        "Scanning opens a sign-in page, or the IP address alone does not sign in",
        "An address alone contains no sign-in credentials. Use the complete sign-in link or its ordinary QR code for browser sign-in. Use the App’s scanner with the encrypted pairing code for encrypted pairing. Keep full sign-in links and QR codes out of shared chats.",
      ],
      [
        "The phone cannot connect, or the screen is blank",
        "Check that both devices are on the same local network and that the selected address is reachable from the phone. Guest Wi-Fi may isolate devices. Confirm the terminal works on the Mac and check the phone’s local-network permission. If the screen stays black after scanning, quit and reopen the App, then report the App version, phone model and steps. Reopening should not be required every time.",
      ],
    ] as [string, string][],
    tested: "What did we actually test?",
    testedIntro:
      "On September 7, 2026, we tested on a Mac Mini using a new standard account, offdesk-test, with no Offdesk configuration or services and no installer script run beforehand. This was a clean user account, not a factory-reset Mac. On September 10 we backed up and reset App/Hub configuration in that test account and verified 0.7.1-rc.1 automatic setup, encrypted code generation, terminal input and reopening. That follow-up retained system tools, browser state and old tmux sessions.",
    passed: [
      "DMG download, drag into the user’s Applications folder, and launch from Finder.",
      "Automatic Hub / Node installation, machine registration, live connection and tmux checks, followed by a populated QR code.",
      "Input and output in a real terminal.",
      "Terminal persistence after quitting and reopening the App, and reconnection after restarting only the test Hub.",
    ],
    pending:
      "Not yet completed in this run: physical-phone scanning and cold reopen, test-user logout/login, and Gatekeeper acceptance of the signed, notarized production package. The user authorized the RC’s first launch; that is not proof of production distribution acceptance.",
    known:
      "We also reproduced an onboarding gap: Watching hides the Start terminal action. Step 4 includes the take-control action so you have a clear next step.",
    next: "Keep going",
    nextText: "Get comfortable on the local network first, then read about encrypted connections and remote access.",
    encryption: "Encrypted connections",
    lan: "Local-network troubleshooting",
    allDocs: "All technical docs",
  },
};

export type Dict = typeof en;
export default en;
