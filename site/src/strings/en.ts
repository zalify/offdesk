import { legal } from "./legal";

const en = {
  meta: {
    siteName: "Offdesk",
    homeTitle: "Offdesk — Your AI teammates don't sit at a desk. Neither should you.",
    homeDescription:
      "The shared workspace for you, your team, and your AI agents. Step away to spend time with family and the real world while your work keeps moving at full speed.",
    featuresTitle: "Features — Offdesk",
    featuresDescription:
      "Spaces, human & AI teammates, transparent AI dossiers, tasks, docs, interactive canvases, Needs You mobile decisions, open MCP, and local-first computers.",
    macTitle: "Install Offdesk on your Mac",
    macDescription: "Download, drag to Applications, open: install the Offdesk desktop app in three steps.",
    privacyTitle: "Privacy policy — Offdesk",
    privacyDescription: "What Offdesk stores, why, who processes it, and how to delete your account.",
    termsTitle: "Terms of service — Offdesk",
    termsDescription: "Terms for using Offdesk at offdesk.so and in the Offdesk apps.",
    ogAlt: "Offdesk — The shared workspace for you, your team, and your AI agents.",
  },

  chrome: {
    skip: "Skip to content",
    homeLabel: "Offdesk home",
    navLabel: "Main navigation",
    menu: "Menu",
    nav: {
      why: "Why Offdesk",
      workspace: "Workspace",
      offdesk: "Off-desk",
      features: "Features",
      cloud: "Offdesk Cloud",
    },
    signIn: "Sign in",
    getApp: "Download",
    joinWaitlist: "Join waitlist",
    footer: {
      tagline: "Your AI teammates don't sit at a desk. Neither should you.",
      product: "Product",
      why: "Why Offdesk",
      features: "All features",
      agents: "MCP & AI agents",
      download: "Download",
      platforms: "Apps",
      mobileApps: "iPhone & Android",
      account: "Account",
      signIn: "Sign in",
      signUp: "Sign up",
      community: "Company",
      discord: "Discord community",
      madeBy: "Made by Zalify",
      privacy: "Privacy",
      terms: "Terms",
      theme: "Theme",
    },
  },

  waitlist: {
    label: "Work email",
    placeholder: "Enter your email address",
    submit: "Join waitlist",
    loading: "Joining…",
    success: "You're on the waitlist! We'll email your invite as soon as a spot opens.",
    already: "You're already on the waitlist—we'll reach out as soon as your invite is ready.",
    invalidEmail: "Please enter a valid email address.",
    error: "Couldn't submit right now. Please try again in a moment.",
    inviteNote: "Offdesk Cloud is currently invite-only",
    signInLink: "Sign in",
    inviteCodeLink: "Have an invite code?",
    downloadLink: "Download desktop app",
  },

  home: {
    hero: {
      badge: "One workspace for you, your team, and your AI",
      titleLine1: "Your AI teammates don't sit at a desk.",
      titleLine2: "Neither should you.",
      lead: "Your agents work on your computer. When they need a decision, you tap it on your phone.",
      macCta: "Download for Mac",
      howCta: "See how it works",
      macNote: "No account needed · Apple silicon and Intel",
      macOthers: { before: "Also for ", windows: "Windows", between: " and ", linux: "Linux", after: "" },
      phoneLead: "Offdesk goes on your computer first. Your phone then connects by scanning a code.",
      sendCta: "Send the link to your Mac",
      copyCta: "Copy link",
      copiedCta: "Copied",
      shareTitle: "Install Offdesk on your Mac",
      phoneNote: "Already have it on your computer?",
      phoneLink: "Get the phone app",
      cloudNote: "Want a shared workspace in the cloud?",
      cloudLink: "Join the Offdesk Cloud waitlist",
      desktopAlt: "Offdesk desktop workspace showing a launch conversation, an inline decision card, and the synced Summer Launch Brief document.",
      mobileAlt: "Offdesk on iPhone showing a one-tap Needs You decision card while away from the desk.",
      ecosystemLabel: "Works with the AI you already use",
      ecosystem: ["Claude Code", "Codex", "Claude", "ChatGPT", "Any OAuth MCP"],
    },

    why: {
      eyebrow: "Why we still built Offdesk",
      title: "The promise of AI isn't keeping you busier at a desk. It's giving your life back.",
      p1: "There are already plenty of tools built to help you juggle ten parallel agent windows at your desk. They're fast—yet they quietly assume one thing: you have to stay glued to your screen all day watching them run.",
      p2: "We built Offdesk from the opposite belief. In the future, your AI teammates don't sit in an office chair, and neither should you. Go have dinner with your family, take a walk, be present in the real world—while keeping extraordinary output.",
      beforeLabel: "Desk-bound AI tools",
      beforeTitle: "Faster work, still chained to the screen",
      beforePoints: [
        "Staring at six parallel windows so nothing goes off track",
        "Digging through hundreds of lines of scrollback to see what changed",
        "Walk away for twenty minutes and every thread stalls waiting on you",
      ],
      afterLabel: "Offdesk",
      afterTitle: "Step away from the desk. Stay at full speed.",
      afterPoints: [
        "Clear rules and memory so AI teammates work the way you expect",
        "Clean tasks, docs, and visual canvases you can scan in ten seconds",
        "One-tap pocket decisions—answer once, put your phone away, enjoy life",
      ],
    },

    teammates: {
      eyebrow: "Trust before you step away",
      title: "Two kinds of teammates, one calm workspace.",
      lead: "You can only leave your desk when you trust your team knows the context and the boundaries. Offdesk puts human colleagues and AI teammates side by side—with transparent dossiers you can shape anytime.",
      shotAlt: "Offdesk Spaces view with human colleagues, AI teammates, and Product PM's Dossier showing Soul, Rules, and Memory.",
      highlights: [
        {
          title: "People & AI in one task list",
          body: "Assign @teammates or @agents to numbered tasks like OFF-24, discuss with screenshots, and track deadlines in everyone's local time zone.",
        },
        {
          title: "Editable AI Dossiers",
          body: "Every AI teammate carries a clear Soul (role), Rules (boundaries), and Memory (what it has learned)—no more repeating the same instructions.",
        },
        {
          title: "Spaces that stay tidy",
          body: "Separate launches, growth, and day-to-day ops into clean Spaces so context never bleeds across projects.",
        },
      ],
    },

    deliverables: {
      eyebrow: "Come back to outcomes, not scrollback",
      title: "Tasks, docs, visual canvases, and files—right beside the chat.",
      lead: "When you return from an afternoon away, you shouldn't have to read fifty messages to see what shipped. Every real deliverable sits neatly beside the conversation.",
      tabs: [
        {
          id: "tasks",
          label: "Tasks & Updates",
          caption: "Numbered tasks (OFF-24), human & AI assignees, timezone-aware due dates, and morning digests—even draft tasks straight from a screenshot.",
          shotAlt: "Offdesk Tasks list and task detail panel with human comments and an inline AI decision card.",
        },
        {
          id: "canvas",
          label: "Docs & Live Canvas",
          caption: "Visual Markdown docs with conflict protection plus interactive visual canvases—compare two concepts side by side and leave feedback in seconds.",
          shotAlt: "Offdesk Live Canvas showing side-by-side homepage concepts next to the conversation.",
        },
        {
          id: "files",
          label: "Files & Previews",
          caption: "Browse and review briefs, spreadsheets, PDFs, and project files directly inside Offdesk without switching apps.",
          shotAlt: "Offdesk Files workspace previewing the Summer Launch Brief Markdown file from Mac Studio.",
        },
      ],
    },

    offdesk: {
      eyebrow: "The off-desk moment",
      title: "One tap when it matters. Phone back in your pocket.",
      lead: "Your AI team runs the routine 90% on its own. When a genuine call needs your taste or approval, Needs You delivers a clean card to your phone—tap once and get right back to the people around you.",
      cards: [
        {
          tag: "Needs You",
          title: "Tap a choice, not a tiny keyboard",
          body: "Up to six clear options, approvals, and handoffs gathered in one place. One tap sends your AI right back to work.",
          shot: "hero-mobile",
          alt: "Offdesk mobile Needs You card with three clear launch timing options.",
        },
        {
          tag: "Read anywhere",
          title: "Review finished briefs in 30 seconds",
          body: "Check launch notes, weekly summaries, and completed checklists cleanly formatted for iPhone and Android.",
          shot: "mobile-reading",
          alt: "Reading the finished Summer Launch Brief cleanly on Offdesk mobile.",
        },
        {
          tag: "Instant pairing",
          title: "Scan once, stay synced with E2EE",
          body: "Pair iPhone (TestFlight) or Android in three seconds with end-to-end encryption. Push arrives immediately, with email fallback.",
          shot: "mobile-pair",
          alt: "Offdesk QR code mobile pairing card with end-to-end encryption badge.",
        },
      ],
    },

    connect: {
      eyebrow: "Your AI. Your computers. Your freedom.",
      title: "Your computers stay at the desk. You don't have to.",
      lead: "One unified Offdesk app—no separate developer tool to juggle. Connect the AI tools you already use over open MCP, and pair your own Mac, Windows, or Linux machines with end-to-end encryption.",
      shotAlt: "Offdesk Connections panel showing OAuth 2.1 MCP clients and end-to-end encrypted personal computers.",
      pillars: [
        {
          badge: "Open MCP · OAuth 2.1",
          title: "Sign in once with your favorite AI",
          body: "Point Claude Code, Codex, Claude, ChatGPT, or any OAuth MCP client to https://app.offdesk.so/api/mcp. No API keys to copy or rotate—agents claim tasks, post updates, ask questions, and hand back finished work.",
        },
        {
          badge: "Local-first · E2EE",
          title: "Private files stay on your own computer",
          body: "Leave Offdesk running on your Mac Studio at work or laptop at home. Local files, private repos, and internal tools run where they belong, synced to your phone through an encrypted channel.",
        },
      ],
    },

    download: {
      eyebrow: "Everywhere you are",
      title: "One Offdesk across desktop, pocket, and browser.",
      lead: "Download the native app or open Offdesk right in your browser. Desktop and Android packages auto-update cleanly.",
      platforms: [
        { name: "macOS", detail: "Apple silicon & Intel · Universal .dmg", action: "Download", href: "/download/mac?start=1" },
        { name: "Windows", detail: "Windows 10 & 11 · Connects to a Hub you already have", action: "Download", href: "https://offdesk.so/windows" },
        { name: "Linux", detail: "AppImage, .deb & .rpm", action: "Download", href: "https://offdesk.so/linux" },
        { name: "iPhone", detail: "Native iOS · Available on TestFlight", action: "TestFlight", href: "https://testflight.apple.com/join/rV4ktaGv" },
        { name: "Android", detail: "Native Android · Direct APK", action: "Get APK", href: "https://offdesk.so/apk" },
        { name: "Web", detail: "Instant access at app.offdesk.so", action: "Sign in", href: "https://app.offdesk.so/sign-in" },
      ],
      closingBadge: "Offdesk Cloud · Invite-only early access",
      closingTitle: "Leave the screen to your agents. Take your time back.",
      closingLead: "Join the waitlist for Offdesk Cloud—we're onboarding teams in batches every week.",
      closingPrimary: "Download Offdesk",
      closingSecondary: "Sign in on Web",
      selfHostSummary: "For technical teams: self-host your own Hub & open-source repository",
      selfHostLead: "Want to run the local Hub directly on a Linux server, NAS, Mac mini or Windows PC without installing the desktop app?",
      selfHostCommand: "curl -fsSL https://offdesk.so/install | sh",
      selfHostCommandLabel: "macOS / Linux",
      selfHostWindowsCommand: "irm https://offdesk.so/install.ps1 | iex",
      selfHostWindowsLabel: "Windows 10 / 11 (PowerShell)",
      copyLabel: "Copy",
      copiedLabel: "Copied",
      githubLabel: "View source on GitHub →",
    },
  },

  macGuide: {
    title: "Install Offdesk in three steps",
    started: "Your download has started. Nothing happening?",
    retry: "Download again",
    idle: "For Apple silicon and Intel. No account needed.",
    download: "Download for Mac",
    others: "Other systems",
    file: "Offdesk.dmg",
    applications: "Applications",
    openTitle: "Open “Offdesk”?",
    openBody: "It’s an app downloaded from the internet.",
    open: "Open",
    steps: [
      { title: "Open the downloaded file", body: "Click the Offdesk .dmg in your browser’s downloads." },
      { title: "Drag it to Applications", body: "Drag the Offdesk icon onto the folder next to it." },
      { title: "Open Offdesk", body: "Open it from Applications. macOS asks once: click Open." },
    ],
    phone: "Leave your phone for now. Once your Mac is set up, it shows you a code to scan.",
  },

  features: {
    eyebrow: "All features",
    title: "Everything in one unified Offdesk.",
    lead: "Built around one simple idea: let your AI teammates handle the screen so you can step away and stay extraordinarily productive.",
    sections: [
      {
        id: "teammates",
        title: "People, AI teammates & Spaces",
        lead: "One shared workspace where human colleagues and AI agents follow the same rhythm.",
        items: [
          { title: "Unified Spaces", body: "Organize launches, growth, and operations into clean Spaces shared with your team and AI teammates." },
          { title: "Transparent AI Dossiers", body: "Define each AI teammate's Soul (role), Rules (hard boundaries), and Memory (accumulated lessons) in plain language." },
          { title: "One list for everyone", body: "Mention @people or @agents on numbered tasks like OFF-24, share screenshots, and see local time zones." },
        ],
      },
      {
        id: "deliverables",
        title: "Tasks, docs, visual canvases & files",
        lead: "Real, scannable deliverables instead of buried chat scrollback.",
        items: [
          { title: "Numbered tasks & morning digests", body: "Every task gets a short ref, clear owner, and due date. Drop screenshots to let AI draft tasks, and get a calm 8:00 AM digest." },
          { title: "Docs right beside tasks", body: "Visual Markdown editing with version conflict protection, inline comments, and instant mobile reading." },
          { title: "Interactive Live Canvases", body: "Review side-by-side visual concepts, diagrams, and interactive page prototypes directly in the workspace." },
          { title: "Remote file preview", body: "Inspect documents, code, spreadsheets, and PDFs on your paired computers without opening another tool." },
        ],
      },
      {
        id: "needs-you",
        title: "Needs You & Off-desk mobile",
        lead: "High-leverage decisions in your pocket—no constant babysitting.",
        items: [
          { title: "One decision inbox", body: "Questions with up to six 1-tap options, approvals, work handed back for review, and blocked runs across all your Spaces." },
          { title: "Instant push + email fallback", body: "Native push on iPhone (TestFlight) and Android arrives immediately; email catches anything you missed." },
          { title: "3-second QR pairing", body: "Pair your phone directly to your computer with end-to-end encryption." },
        ],
      },
      {
        id: "agents",
        title: "Open MCP & your own computers",
        lead: "Connect any OAuth MCP client at https://app.offdesk.so/api/mcp and pair your own Mac, Windows, or Linux machines.",
        endpointLabel: "MCP endpoint",
        endpoint: "https://app.offdesk.so/api/mcp",
        items: [
          { title: "OAuth 2.1, zero API keys", body: "Authorize Claude Code, Codex, Claude app, ChatGPT, or any streamable HTTP MCP client in one click." },
          { title: "Full agent lifecycle tools", body: "Agents can list/update tasks and docs, claim work (start_work), report progress (post_update), ask structured questions (ask_user / wait_for_answer), and hand back finished deliverables (finish_work)." },
          { title: "Local-first privacy", body: "Run agents on your own machines at work or home; files stay local and sync securely with end-to-end encryption." },
        ],
        clientsTitle: "Quick connect",
        clients: [
          { name: "Claude Code", commands: ["claude mcp add --transport http -s user offdesk https://app.offdesk.so/api/mcp"], how: "Then run /mcp inside Claude Code and sign in." },
          { name: "Codex", commands: ["codex mcp add offdesk --url https://app.offdesk.so/api/mcp", "codex mcp login offdesk"], how: "The second command opens the sign-in flow." },
          { name: "Claude app & claude.ai", commands: [], how: "Settings › Connectors › Add custom connector, then paste https://app.offdesk.so/api/mcp." },
          { name: "ChatGPT", commands: [], how: "Settings › Apps & Connectors › Create, paste the URL, and choose OAuth." },
        ],
      },
      {
        id: "apps",
        title: "Apps & platforms",
        lead: "One unified Offdesk app everywhere.",
        items: [
          { title: "macOS, Windows & Linux", body: "Universal macOS (.dmg), Windows (.msi), and Linux (AppImage / .deb / .rpm) desktop apps with built-in auto-updates." },
          { title: "iPhone & Android", body: "Native iPhone app available via TestFlight, plus direct Android APK with push notifications and instant screenshot sharing." },
          { title: "Web at app.offdesk.so", body: "Sign in right from any browser at app.offdesk.so to open your full Offdesk workspace." },
        ],
      },
    ],
    closing: {
      title: "Leave the screen to your agents. Take your time back.",
      body: "Offdesk Cloud is currently invite-only. Join the waitlist and we'll email your invite as soon as a spot opens.",
      primary: "Join waitlist",
      secondary: "Sign in on Web",
    },
  },

  legal,
};

export default en;
