import home from "./home.en";
import { legal } from "./legal";

const en = {
  meta: {
    siteName: "Offdesk",
    homeTitle: "Offdesk: Your AI teammates don't sit at a desk. Neither should you.",
    homeDescription:
      "Hand work to Claude Code, Codex, and other agents on your own computers. When they need a decision, tap an option on your phone.",
    featuresTitle: "Features — Offdesk",
    featuresDescription:
      "Spaces, human & AI teammates, transparent AI dossiers, tasks, docs, interactive canvases, Needs You mobile decisions, open MCP, and local-first computers.",
    macTitle: "Install Offdesk on your Mac",
    macDescription: "Download, drag to Applications, open: install the Offdesk desktop app in three steps.",
    privacyTitle: "Privacy policy — Offdesk",
    privacyDescription: "What Offdesk stores, why, who processes it, and how to delete your account.",
    termsTitle: "Terms of service — Offdesk",
    termsDescription: "Terms for using Offdesk at offdesk.so and in the Offdesk apps.",
    ogAlt: "Offdesk: agents work on your computer. You decide from your phone.",
  },

  chrome: {
    skip: "Skip to content",
    homeLabel: "Offdesk home",
    navLabel: "Main navigation",
    menu: "Menu",
    nav: {
      assign: "Assign",
      teammates: "AI teammates",
      workflow: "How it works",
      report: "Morning report",
      features: "Features",
    },
    signIn: "Sign in",
    getApp: "Download",
    footer: {
      tagline: "Agents work on your computer. You decide from your phone.",
      product: "Product",
      workflow: "How it works",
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

  phoneDownload: {
    label: "Your email",
    placeholder: "Enter your email address",
    submit: "Email me the download link",
    loading: "Sending…",
    success: "Sent to {email}. Open it on your Mac to install Offdesk. Can't find it? Check your spam folder.",
    invalidEmail: "Please enter a valid email address.",
    limit: "We've already sent this a few times. Check your spam folder, or copy the link below.",
    error: "Couldn't send the email. Try again, or copy the link below.",
    or: "Or send it yourself",
    share: "Share",
    copy: "Copy link",
    copied: "Copied",
    shareTitle: "Install Offdesk on your Mac",
  },

  home,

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
