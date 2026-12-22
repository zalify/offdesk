import { legal } from "./legal";

const en = {
  meta: {
    siteName: "Offdesk",
    homeTitle: "Offdesk: Mobile vibe coding for the whole project",
    homeDescription: "Claude Code, Codex, and Antigravity run on your computer. Assign tasks, edit tables, and check docs and designs from your phone.",
    featuresTitle: "Features — Offdesk",
    featuresDescription: "Everything in Offdesk: tasks, docs, canvases, AI teammates, the phone app, MCP, and apps for every platform.",
    macTitle: "Install Offdesk on your Mac",
    macDescription: "Download, drag to Applications, open: install the Offdesk desktop app in three steps.",
    privacyTitle: "Privacy policy — Offdesk",
    privacyDescription: "What Offdesk stores, why, who processes it, and how to delete your account.",
    termsTitle: "Terms of service — Offdesk",
    termsDescription: "Terms for using Offdesk at offdesk.so and in the Offdesk apps.",
    ogAlt: "Offdesk: mobile vibe coding, with the whole project in hand",
  },

  chrome: {
    skip: "Skip to content",
    homeLabel: "Offdesk home",
    navLabel: "Main navigation",
    menu: "Menu",
    nav: {
      features: "Features",
    },
    signIn: "Sign in",
    getApp: "Download",
    footer: {
      tagline: "Mobile vibe coding, with the whole project in hand.",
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
    emailed: "You're on the waitlist! We sent a confirmation to {email}. Can't find it? Check your spam folder.",
    invalidEmail: "Please enter a valid email address.",
    limit: "Too many requests. Please try again in a minute.",
    error: "Couldn't submit right now. Please try again in a moment.",
    inviteNote: "Offdesk Cloud is currently invite-only",
    signInLink: "Sign in",
    inviteCodeLink: "Have an invite code?",
    downloadLink: "Download desktop app",
  },

  phoneDownload: {
    label: "Your email",
    placeholder: "Enter your email address",
    submit: "Email me the download link",
    loading: "Sending…",
    success: "Sent to {email}. Open it on your Mac to install Offdesk. Can't find it? Check your spam folder.",
    invalidEmail: "Please enter a valid email address.",
    limit: "Too many requests. Check your inbox and spam folder, or copy the link below.",
    error: "Couldn't send the email. Try again, or copy the link below.",
    or: "Or send it yourself",
    share: "Share",
    copy: "Copy link",
    copied: "Copied",
    shareTitle: "Install Offdesk on your Mac",
  },

  home: {
    hero: {
      titleLine1: "Mobile vibe coding,",
      macCta: "Download for Mac",
      learnCta: "Learn more",
      also: "Also on",
      phoneLead: "Install it on your computer, then scan a QR code with your phone.",
      phoneNote: "Already have it on your computer?",
      phoneLink: "Get the phone app",
    },


    demos: {
      label: "Examples",
      items: [
        { id: "tasks", label: "Assign tasks", line2: "assign work to AI.", lead: "Give AI a task and it works on your computer, writing progress back to the task.", desk: "desk-tasks", phone: "tasks-small", alt: "The same task list on a computer and a phone, with people and AI teammates on it." },
        { id: "agents", label: "Several AIs", line2: "several AIs at work.", lead: "See at a glance what Claude Code, Codex, and Antigravity are each working on.", desk: "desk-rules", phone: "phone-agents", alt: "The phone lists four AI teammates and what each is doing. The computer shows a chat with one of them and the rules you gave it." },
        { id: "reply", label: "Answer AI", line2: "answer AI in a line.", lead: "When unsure, AI asks in the chat with options and a recommendation, then keeps going once you choose.", desk: "desk-work", phone: "phone-eng", alt: "In the chat, AI lists two options and says which it recommends. The user replies and AI carries on." },
        { id: "design", label: "Review designs", line2: "pick designs anywhere.", lead: "AI puts its designs side by side on a canvas so you can pick one from your phone.", desk: "desk-canvas", phone: "phone-canvas", alt: "Two homepage versions side by side on a canvas, with the same canvas open on a phone." },
        { id: "table", label: "Edit tables", line2: "edit tables anywhere.", lead: "Tables AI puts together are the same on your computer and phone, ready to edit on either.", desk: "desk-table", phone: "phone-table", alt: "The same table, Most wanted features, on a computer and a phone, with people, status and owner." },
        { id: "doc", label: "Read docs", line2: "read docs right away.", lead: "Docs AI writes open right in the app, so you can read them away from your computer.", desk: "desk-doc", phone: "phone-doc", alt: "The same doc, Summer release notes, open on a computer and a phone." },
      ],
    },

    why: {
      eyebrow: "Why we built Offdesk",
      title: "More agents make it harder to see where the project stands.",
      p1: "Claude Code is working on one thing, Codex on another, and you're the one keeping track.",
      p2: "Work shouldn't be tied to a desk. That pushed us to build Offdesk: AI chats, tasks, docs, tables, and canvases in one app, on your computer and your phone.",
    },




    download: {
      eyebrow: "Download",
      title: "On your computer, phone, and the web.",
      lead: "Desktop and Android update automatically.",
      platforms: [
        { name: "macOS", detail: "Apple silicon & Intel · Universal .dmg", action: "Download", href: "/download/mac?start=1" },
        { name: "Windows", detail: "Windows 10 & 11 · Connects to an existing Hub", action: "Download", href: "https://offdesk.so/windows" },
        { name: "Linux", detail: "AppImage, .deb & .rpm", action: "Download", href: "https://offdesk.so/linux" },
        { name: "iPhone", detail: "Install with TestFlight", action: "Install", href: "https://testflight.apple.com/join/rV4ktaGv" },
        { name: "Android", detail: "APK file", action: "Download", href: "https://offdesk.so/apk" },
        { name: "Web", detail: "app.offdesk.so", action: "Sign in", href: "https://app.offdesk.so/sign-in" },
      ],
      selfHostSummary: "Host the Hub yourself",
      selfHostLead: "Run the Hub on Linux, a NAS, a Mac mini, or a Windows PC without the desktop app:",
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
    title: "What Offdesk does",
    sections: [
      {
        id: "teammates",
        title: "People, AI teammates, and Spaces",
        items: [
          { title: "A Space per project", body: "Keep each project's people, tasks, and docs together." },
          { title: "AI profiles", body: "Write each AI teammate's Soul, Rules, and Memory in plain language, and edit them anytime." },
          { title: "One task list", body: "Every task has a number, like OFF-24. Mention people or AI, and see due times in your own time zone." },
        ],
      },
      {
        id: "deliverables",
        title: "Tasks, docs, canvases, and files",
        items: [
          { title: "Tasks from screenshots, daily summary", body: "Paste a screenshot and AI drafts the task. Get a summary of yesterday at 8:00 AM." },
          { title: "Docs", body: "Visual Markdown editing that keeps people from overwriting each other." },
          { title: "Canvases", body: "Open designs, diagrams, and page prototypes made by AI, and compare them side by side." },
          { title: "File preview", body: "Open documents, code, spreadsheets, and PDFs from your computer beside the chat." },
        ],
      },
      {
        id: "mobile",
        title: "On your phone",
        items: [
          { title: "The same chat", body: "Start on your computer, continue on your phone." },
          { title: "Email alerts", body: "Get an email for new assignments, comments, mentions, and upcoming due dates." },
          { title: "Pair with a QR code", body: "Scan the code on your computer. The connection is end-to-end encrypted." },
        ],
      },
      {
        id: "agents",
        title: "MCP and your own computers",
        endpointLabel: "MCP endpoint",
        endpoint: "https://app.offdesk.so/api/mcp",
        items: [
          { title: "OAuth sign-in", body: "Authorize Claude Code, Codex, Claude, ChatGPT, or another MCP client once. No API keys." },
          { title: "MCP tools", body: "AI can read and update tasks and docs, claim work (start_work), report progress (post_update), comment (add_comment), and hand over results (finish_work)." },
          { title: "Runs on your own computers", body: "Repositories, local folders, and internal tools stay on your machine." },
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
        title: "Apps",
        items: [
          { title: "macOS, Windows, and Linux", body: "macOS (.dmg for Apple silicon and Intel), Windows (.msi), and Linux (AppImage / .deb / .rpm), with automatic updates." },
          { title: "iPhone and Android", body: "iPhone through TestFlight, Android as an APK." },
          { title: "Web", body: "Open app.offdesk.so in any browser." },
        ],
      },
    ],
    closing: {
      title: "Offdesk Cloud for teams",
      body: "A shared task list, and a summary of yesterday at 8 every morning.",
      primary: "Join waitlist",
      secondary: "Sign in on Web",
    },
  },

  legal,
};

export default en;
