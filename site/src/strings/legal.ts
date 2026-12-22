// The privacy policy and terms (/privacy, /terms). Kept verbatim from offdesk.so.
export const legal = {
  updatedLabel: "Last updated",
  updated: "December 22, 2026",
  contactHtml: 'Questions: <a href="mailto:hello@offdesk.so">hello@offdesk.so</a>.',
  privacy: {
    title: "Privacy policy",
    lead: "Offdesk is run by Zalify Inc. (“we”). This page says what we store when you use Offdesk at offdesk.so and in the Offdesk apps, why, and what you can do about it.",
    sections: [
      {
        title: "What we store",
        items: [
          "Your account: your name and email address, and your profile picture if you sign in with Google. If you sign up with email and a password, we store the password only as a one-way hash.",
          "What you put in Offdesk: tasks, docs, comments, images and other attachments, teams and the people you invite.",
          "Email addresses you give us on offdesk.so: when you ask for the download link we email it to you and keep your address; when you join the waitlist we email you a confirmation and keep it to send your invite.",
          "Sessions: when you sign in we keep a session with the IP address and browser or app it came from, so you stay signed in and we can spot misuse.",
          "Connected agents and computers: the agents you authorize (for example Claude Code or Codex over MCP) and the computers you pair, with the access you granted them.",
          "Devices for notifications: if you allow notifications in the mobile apps, a push token for that device.",
        ],
      },
      {
        title: "How we use it",
        items: [
          "To run Offdesk: show your work to you and the teammates and agents you share it with, send the notifications and emails you ask for, and keep the service secure.",
          "We don’t sell your data, don’t show ads, and don’t use third-party analytics or advertising trackers on offdesk.so or in the apps.",
          "We don’t use your content to train AI models.",
        ],
      },
      {
        title: "Who processes it for us",
        intro: "We use these providers to run Offdesk. They process data only to provide their service to us.",
        items: [
          "Render (hosting) and Supabase (database): where Offdesk runs and your data is stored.",
          "Cloudflare: attachments and app downloads, DNS, and network protection.",
          "Google Cloud: the relay servers that connect paired computers. Terminal traffic passes through them; we don’t log its contents.",
          "Temporal: running scheduled background work, such as reminders.",
          "Firebase Cloud Messaging (Google) and Apple Push Notification service: delivering push notifications to the mobile apps.",
          "Zalify: sending email from hello@offdesk.so (sign-in links, invitations, notifications, download links), and keeping the addresses given on offdesk.so.",
          "Anthropic, through Vercel’s AI Gateway: when you add a task from the new-task box, what you typed and the screenshots you attached are sent to Claude, with your team members’ names and time zones, so it can write the task’s title, details, assignee and due date.",
          "Google: if you choose Sign in with Google.",
        ],
      },
      {
        title: "Cookies",
        items: [
          "One session cookie keeps you signed in. The site remembers your light or dark theme and your language in lightweight cookies so the right pages open. Nothing else, and no tracking cookies.",
        ],
      },
      {
        title: "Your choices",
        items: [
          "You can edit or delete your tasks, docs and comments at any time, and remove agents and computers you connected.",
          "To get a copy of your data or have your account and everything in it deleted, email hello@offdesk.so from your account’s address. We delete it within 30 days, apart from what we must keep by law.",
          "Content you shared with a team stays with that team when you leave it, like any shared workspace.",
        ],
      },
      {
        title: "Security and storage",
        items: [
          "Data is encrypted in transit, and credentials for connected computers are encrypted at rest. We keep your data while your account exists.",
          "Our providers may process data outside your country, including in the United States.",
        ],
      },
      {
        title: "Children",
        items: ["Offdesk isn’t meant for children under 16, and we don’t knowingly collect their data."],
      },
      {
        title: "Changes",
        items: ["If we change this policy we’ll update this page and its date, and tell you by email or in the app when the change matters."],
      },
    ],
  },
  terms: {
    title: "Terms of service",
    lead: "These terms are between you and Zalify Inc. (“we”) and cover your use of Offdesk at offdesk.so and in the Offdesk apps. By using Offdesk you agree to them.",
    sections: [
      {
        title: "Your account",
        items: [
          "Give accurate details and keep access to your account safe. You’re responsible for what happens in it, including what agents and computers you connect do with the access you give them.",
          "If you create a team, you decide who joins it and what they can see.",
        ],
      },
      {
        title: "Your content",
        items: [
          "What you put in Offdesk stays yours. You give us permission to store, process and show it only as needed to run Offdesk for you and the people you share it with.",
          "Our privacy policy explains how we handle it.",
        ],
      },
      {
        title: "Agents act for you",
        items: [
          "When you connect an AI agent or a computer, it acts with your access. Review what agents do, especially before work leaves Offdesk. We aren’t responsible for what an agent or third-party service you connect does.",
        ],
      },
      {
        title: "Acceptable use",
        items: [
          "Don’t use Offdesk to break the law, infringe others’ rights, send spam, spread malware, or attack or overload the service or other people’s systems.",
          "Don’t try to get into accounts, teams or computers that aren’t yours, or get around limits we set.",
          "We may suspend accounts that break these rules, and we’ll tell you why unless the law or safety prevents it.",
        ],
      },
      {
        title: "The service",
        items: [
          "Offdesk is changing quickly. We may add, change or remove features, and we’ll give notice before removing something you rely on when we can.",
          "Offdesk is free to use today. If we introduce paid plans, we’ll tell you before anything you use starts to cost money.",
          "The Offdesk apps update themselves; keep them up to date to keep using the service.",
        ],
      },
      {
        title: "Ending",
        items: [
          "You can stop using Offdesk and ask us to delete your account at any time (see the privacy policy). We may end the service or your access with reasonable notice, or straight away for serious misuse.",
        ],
      },
      {
        title: "No warranty",
        items: [
          "Offdesk is provided “as is” and “as available”, without warranties of any kind, to the extent the law allows. Keep your own copies of anything important.",
        ],
      },
      {
        title: "Limitation of liability",
        items: [
          "To the extent the law allows, we aren’t liable for indirect or consequential losses, or lost data, profits or business. Our total liability for any claim is limited to the greater of what you paid us in the 12 months before it or US$100.",
        ],
      },
      {
        title: "Changes",
        items: ["We may update these terms. We’ll update this page and its date, and tell you by email or in the app when the change matters. Using Offdesk after that means you accept them."],
      },
    ],
  },
};
