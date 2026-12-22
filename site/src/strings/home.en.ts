import type { HomeCopy } from "./home";

const home: HomeCopy = {
  hero: {
    ecosystemLabel: "Works with the AI you already use",
    ecosystem: [
      "Claude Code",
      "Codex",
      "Claude",
      "ChatGPT",
      "Any OAuth MCP"
    ],
    titleBefore: "Your AI teammates don't sit at a desk. ",
    titleEmph: "Neither should you.",
    titleAfter: "",
    lead: "Hand work to Claude Code or Codex on your own computer. Open the chat on your phone to see how it's going. Reply, and the agent keeps going.",
    proof: [
      {
        value: "Same chat",
        label: "Pick up on your phone where you left off"
      },
      {
        value: "Your computers",
        label: "Code and files stay on your own machines"
      },
      {
        value: "MIT licensed",
        label: "Self-host Hub, node, and CLI"
      }
    ],
    macCta: "Download for Mac",
    howCta: "See how it works",
    macNote: "No account needed · Apple silicon and Intel",
    macOthers: {
      before: "Also for ",
      windows: "Windows",
      between: " and ",
      linux: "Linux",
      after: ""
    },
    phoneLead: "Offdesk goes on your computer first. Your phone then connects by scanning a code.",
    phoneNote: "Already have it on your computer?",
    phoneLink: "Get the phone app",
    stream: {
      label: "Sample tasks and chats from Offdesk",
      hint: "The yellow bubbles are your replies",
      pause: "Pause scrolling",
      play: "Resume scrolling",
      working: "In progress",
      done: "Delivered",
      col1: [
        {
          kind: "chat",
          ref: "OFF-24",
          who: "Product PM",
          title: "Release notes are ready. When do they go out?",
          options: [
            "Thu 9:00 AM. I'd pick this one.",
            "Beta group first"
          ],
          reply: "Thursday"
        },
        {
          kind: "done",
          art: "doc",
          ref: "OFF-26",
          who: "Growth analyst",
          title: "18 user interviews, boiled down to 3 findings",
          meta: "Doc · 2 min read"
        },
        {
          kind: "work",
          ref: "OFF-31",
          who: "Engineer",
          title: "Fix the blank sign-in page in Safari",
          meta: "Step 3 of 5",
          pct: 60
        },
        {
          kind: "chat",
          ref: "OFF-33",
          who: "Engineer",
          title: "All tests pass. Deploy now?",
          options: [
            "Deploy now, about 4 minutes",
            "Wait until you've seen the change"
          ],
          reply: "Go ahead"
        },
        {
          kind: "done",
          art: "canvas",
          ref: "OFF-25",
          who: "Designer",
          title: "Two homepage versions. I'd pick the left one.",
          meta: "Canvas · 2 options"
        }
      ],
      col2: [
        {
          kind: "done",
          art: "check",
          ref: "OFF-30",
          who: "Engineer",
          title: "CSV export lets you choose columns",
          meta: "All 42 tests pass"
        },
        {
          kind: "chat",
          ref: "OFF-27",
          who: "Growth analyst",
          title: "Which subject line for the launch email?",
          options: [
            "\"Export is here.\" I'd pick this one.",
            "\"3 updates this week\""
          ],
          reply: "The first one"
        },
        {
          kind: "work",
          ref: "OFF-35",
          who: "Designer",
          title: "Draw 4 onboarding illustrations",
          meta: "Step 2 of 4",
          pct: 50
        },
        {
          kind: "done",
          art: "person",
          ref: "OFF-28",
          who: "Marcus Chen",
          title: "Enterprise customer approved the case study",
          meta: "Colleague · email attached"
        },
        {
          kind: "chat",
          ref: "OFF-36",
          who: "Product PM",
          title: "Two customers want SSO. Put it in the next release?",
          options: [
            "Add it",
            "Save it for later. I'd pick this one."
          ],
          reply: "Later is fine"
        }
      ],
      chat: "Chat"
    }
  },
  assign: {
    heading: "Say what you need. AI does the work and only asks when needed.",
    sub: "Write a short brief and say what done looks like. Your AI teammate does the work and checks it. When it needs a decision, it lists the options and its recommendation in the chat.",
    briefLabel: "Your brief",
    criteriaLabel: "What done looks like",
    processLabel: "What the AI did",
    whyLabel: "Why it's asking you",
    filesLabel: "Delivered so far",
    checksLabel: "Checked before handing over",
    scenarios: [
      {
        id: "launch",
        tab: "Ship a release",
        ref: "OFF-24",
        brief: "Get the summer release notes, homepage, and email ready by Thursday. Lead with working away from your desk. Use the pricing Marcus approved.",
        criteria: [
          "Notes fit on one page",
          "Two homepage options",
          "Email in English and Chinese",
          "Prices match the pricing page"
        ],
        process: [
          {
            name: "Read 18 interviews and picked the angle",
            stat: "3 themes"
          },
          {
            name: "Wrote notes, designed pages, drafted email",
            stat: "3 files"
          },
          {
            name: "Checked against your criteria",
            stat: "4 of 4"
          }
        ],
        why: "Everything is ready except the launch date. That sets when customers hear from you, so it's your call.",
        who: "Product PM",
        time: "3 min ago",
        question: "The notes and homepage are checked. When should we publish?",
        options: [
          {
            label: "Thursday, 9:00 AM",
            note: "Skips Friday. Email goes out too."
          },
          {
            label: "200 beta users first",
            note: "A day of feedback, then everyone"
          },
          {
            label: "Let me read it tomorrow",
            note: "Saved as draft, reminder at 9:30"
          }
        ],
        files: [
          {
            art: "doc",
            name: "Summer release notes",
            meta: "Doc"
          },
          {
            art: "canvas",
            name: "Two homepage options",
            meta: "Canvas"
          },
          {
            art: "mail",
            name: "Launch email draft",
            meta: "2 languages"
          }
        ],
        checks: [
          "Every price matches the pricing page",
          "Both homepages work on a phone",
          "All links in the email open",
          "Notes fit on one page"
        ],
        reply: "Thursday morning. Show me the email first.",
        after: "Set for Thursday, 9:00 AM. The email draft is below."
      },
      {
        id: "bug",
        tab: "Fix a live bug",
        ref: "OFF-31",
        brief: "Users report a blank sign-in page in Safari. Find out why and fix it without breaking other browsers. Tell me how to verify it.",
        criteria: [
          "Sign-in works in Safari 17+",
          "Add a regression test",
          "Before and after screenshots",
          "No other dependency upgrades"
        ],
        process: [
          {
            name: "Reproduced it in Safari",
            stat: "2 of 2 tries"
          },
          {
            name: "Found the cause and fixed it",
            stat: "2 files"
          },
          {
            name: "Ran the full test suite",
            stat: "42 passed"
          }
        ],
        why: "Deploying affects active users right now. Your rule says to ask first.",
        who: "Engineer",
        time: "Just now",
        question: "Safari sign-in is fixed and all tests pass. Deploy now?",
        options: [
          {
            label: "Deploy now",
            note: "About 4 minutes. I'll update you."
          },
          {
            label: "Tonight at 11:00 PM",
            note: "After peak hours"
          },
          {
            label: "Show me the change",
            note: "Sends the diff to your phone"
          }
        ],
        files: [
          {
            art: "code",
            name: "Code diff",
            meta: "2 files"
          },
          {
            art: "canvas",
            name: "Before and after",
            meta: "Images"
          },
          {
            art: "check",
            name: "Test results",
            meta: "42 passed"
          }
        ],
        checks: [
          "Sign-in works in Safari 17 and 18",
          "Chrome and Firefox unaffected",
          "1 new regression test",
          "No other dependencies touched"
        ],
        reply: "11 tonight",
        after: "Deploying at 11:00 PM. I'll post here when it's done."
      },
      {
        id: "feedback",
        tab: "Sort user feedback",
        ref: "OFF-26",
        brief: "Read this week's support tickets and interviews together. Tell me what users complain about most and what to build first in the next release.",
        criteria: [
          "A quote behind each finding",
          "Ranked by mentions",
          "One clear recommendation",
          "Fits on one page"
        ],
        process: [
          {
            name: "Read tickets and interviews",
            stat: "146 notes"
          },
          {
            name: "Grouped them and merged duplicates",
            stat: "9 groups"
          },
          {
            name: "Picked what's worth doing first",
            stat: "Top 3"
          }
        ],
        why: "The top two take similar effort. Picking which goes first is a product call, so you decide.",
        who: "Growth analyst",
        time: "12 min ago",
        question: "Export and SSO come up most. Which goes first?",
        options: [
          {
            label: "Export first",
            note: "31 people asked, about 3 days"
          },
          {
            label: "SSO first",
            note: "12 people asked, all enterprise"
          },
          {
            label: "Do both",
            note: "Release moves back a week"
          }
        ],
        files: [
          {
            art: "doc",
            name: "This week's feedback",
            meta: "Doc"
          },
          {
            art: "table",
            name: "146 quotes, sorted",
            meta: "Table"
          },
          {
            art: "check",
            name: "3 things to do first",
            meta: "Checklist"
          }
        ],
        checks: [
          "Every finding links to its quote",
          "Duplicates counted once",
          "Contact details removed",
          "Fits on one page"
        ],
        reply: "Export first. Put SSO on the plan.",
        after: "Created the export task and added SSO to the plan."
      }
    ],
    chatLabel: "Chat",
    recommended: "Recommended",
    you: "You"
  },
  teammates: {
    heading: "AI teammates and colleagues on one roster, each with a clear job",
    sub: "Every AI teammate has a profile: what it handles, what it cannot do, and what it has learned. Edit it in plain language anytime so you never brief from scratch.",
    filterLabel: "Filter by Space",
    listLabel: "Sample team",
    filters: [
      {
        id: "all",
        label: "Everyone"
      },
      {
        id: "launch",
        label: "Summer launch"
      },
      {
        id: "product",
        label: "Product"
      },
      {
        id: "growth",
        label: "Growth"
      }
    ],
    count: "Showing {n}",
    ruleLabel: "Rule",
    memoryLabel: "Remembers",
    nowLabel: "Working on",
    timeLabel: "Local time",
    aiBadge: "AI",
    personBadge: "Colleague",
    sample: "Sample team",
    people: [
      {
        kind: "ai",
        initial: "P",
        name: "Product PM",
        role: "Plans tasks, writes docs, tracks launches",
        spaces: [
          "launch",
          "product"
        ],
        status: "work",
        rule: "Ask me before anything goes public",
        memory: "One page, conclusion first",
        now: "OFF-24 Release notes"
      },
      {
        kind: "ai",
        initial: "D",
        name: "Designer",
        role: "Page concepts, canvases, illustrations",
        spaces: [
          "launch"
        ],
        status: "work",
        rule: "Always show two options and pick one",
        memory: "No text-only buttons",
        now: "OFF-35 Onboarding art"
      },
      {
        kind: "ai",
        initial: "E",
        name: "Engineer",
        role: "Fixes bugs, writes tests, preps deploys",
        spaces: [
          "product"
        ],
        status: "work",
        rule: "No deploy until tests pass",
        memory: "Test database is on port 5433",
        now: "OFF-31 Safari sign-in"
      },
      {
        kind: "person",
        initial: "M",
        name: "Marcus Chen",
        role: "Pricing and enterprise customers",
        spaces: [
          "launch",
          "growth"
        ],
        status: "done",
        rule: "",
        memory: "",
        now: "OFF-28 Case study",
        place: "New York · 7:20 PM"
      },
      {
        kind: "ai",
        initial: "G",
        name: "Growth analyst",
        role: "Feedback, weekly reports, emails",
        spaces: [
          "launch",
          "growth"
        ],
        status: "review",
        rule: "Strip contact details from quotes",
        memory: "Weekly report is read Monday morning",
        now: "OFF-27 Subject line"
      },
      {
        kind: "ai",
        initial: "R",
        name: "Code reviewer",
        role: "Reviews every change and flags risk",
        spaces: [
          "product"
        ],
        status: "idle",
        rule: "Comment only, never edit code",
        memory: "Read payment changes twice",
        now: "Nothing in progress"
      },
      {
        kind: "person",
        initial: "L",
        name: "Lena Hart",
        role: "Product lead, makes the final call",
        spaces: [
          "launch",
          "product",
          "growth"
        ],
        status: "work",
        rule: "",
        memory: "",
        now: "OFF-36 Next release scope",
        place: "Los Angeles · 4:20 PM"
      },
      {
        kind: "ai",
        initial: "S",
        name: "Support helper",
        role: "Sorts tickets and drafts replies",
        spaces: [
          "growth"
        ],
        status: "work",
        rule: "A person sends every refund reply",
        memory: "Thank longtime users first",
        now: "OFF-38 Export replies"
      }
    ]
  },
  workflow: {
    heading: "Assign, run, reply, and review in Offdesk",
    sub: "Your computer stays at the desk and keeps working. You take your phone. Every task looks the same on desktop, phone, and web.",
    steps: [
      {
        id: "assign",
        title: "Assign the task",
        body: "Create a task and @mention an AI teammate or colleague. Or drop in a screenshot and let AI write the brief.",
        bar: "Summer launch · Tasks",
        meta: "2 colleagues · 3 AI teammates"
      },
      {
        id: "run",
        title: "AI works on your computer",
        body: "Connect a Mac, Windows PC, or Linux machine. Claude Code and Codex run right next to your files.",
        bar: "Computers",
        meta: "End-to-end encrypted"
      },
      {
        id: "decide",
        title: "Reply from your phone",
        body: "The same chat is on your phone, with the question and the AI's pick. Reply, and the agent keeps going.",
        bar: "Phone · Chat",
        meta: "iPhone and Android"
      },
      {
        id: "review",
        title: "Come back to results",
        body: "Docs, canvases, and files sit beside the chat. No need to scroll back for them.",
        bar: "Summer launch · Release notes",
        meta: "Chat and output side by side"
      }
    ],
    screens: {
      sample: "Sample",
      newTask: "New task",
      status: {
        review: "In review",
        work: "In progress",
        todo: "To do",
        done: "Delivered"
      },
      machines: [
        {
          name: "Mac Studio",
          place: "Office",
          runs: [
            {
              who: "Engineer",
              agent: "Claude Code",
              doing: "Running tests"
            },
            {
              who: "Product PM",
              agent: "Codex",
              doing: "Writing release notes"
            }
          ]
        },
        {
          name: "Linux server",
          place: "Server room",
          runs: [
            {
              who: "Code reviewer",
              agent: "Claude Code",
              doing: "Idle"
            }
          ]
        }
      ],
      online: "Online",
      phoneTitle: "Summer release notes",
      phoneIntro: "The release notes are ready. Prices match the pricing page.",
      phoneChat: {
        title: "When should we publish?",
        options: ["Thursday, 9:00 AM. I'd pick this one.", "200 beta users first"],
        reply: "Thursday morning",
        after: "Set for Thursday, 9:00 AM.",
      },
      phoneInput: "Message…",
      docTitle: "Summer release notes",
      docMeta: "Drafted by Product PM · updated 3 min ago",
      docPoints: [
        "Desktop, phone, and web stay in sync",
        "CSV export lets you choose columns",
        "Safari sign-in is fixed"
      ],
      docAsk: "Shorter, please. One page at most.",
      docReply: "Done. It fits on one page now.",
      tasks: [
        {
          ref: "OFF-24",
          name: "Summer release notes",
          who: "Product PM",
          ai: true,
          due: "Today 7:00 PM",
          status: "work"
        },
        {
          ref: "OFF-25",
          name: "Two homepage options",
          who: "Designer",
          ai: true,
          due: "Tomorrow 11:00 AM",
          status: "work"
        },
        {
          ref: "OFF-27",
          name: "Launch email",
          who: "Growth analyst",
          ai: true,
          due: "Thu 9:00 AM",
          status: "review"
        },
        {
          ref: "OFF-28",
          name: "Enterprise case study approval",
          who: "Marcus Chen",
          ai: false,
          due: "Fri 2:00 PM",
          status: "todo"
        },
        {
          ref: "OFF-26",
          name: "Summarize 18 user interviews",
          who: "Growth analyst",
          ai: true,
          due: "Finished",
          status: "done"
        }
      ]
    }
  },
  report: {
    heading: "At 8:00 every morning, yesterday is already written up",
    sub: "Mondays include a weekly report. See who finished what, what needs your review, and what's due soon. Skip the status meeting.",
    sample: "Sample data · Offdesk Cloud",
    sourceLabel: "How it's put together",
    sources: [
      "Counted by when tasks were done",
      "Ready at 8:00 AM in the list's time zone",
      "Summary in your morning email"
    ],
    kpis: [
      {
        value: "38",
        label: "Done last week"
      },
      {
        value: "4",
        label: "Waiting for review"
      },
      {
        value: "1",
        label: "Overdue"
      },
      {
        value: "6",
        label: "Due in the next 7 days"
      }
    ],
    tableTitle: "Done last week",
    tableMeta: "Dec 14 – Dec 20",
    colTask: "Task",
    colWho: "Done by",
    colDone: "Finished",
    rows: [
      {
        ref: "OFF-30",
        name: "Choose columns in CSV export",
        who: "Engineer",
        ai: true,
        done: "Fri 4:42 PM"
      },
      {
        ref: "OFF-28",
        name: "Enterprise case study approval",
        who: "Marcus Chen",
        ai: false,
        done: "Fri 11:05 AM"
      },
      {
        ref: "OFF-26",
        name: "Summarize 18 user interviews",
        who: "Growth analyst",
        ai: true,
        done: "Thu 9:30 PM"
      },
      {
        ref: "OFF-25",
        name: "Two homepage options",
        who: "Designer",
        ai: true,
        done: "Thu 6:12 PM"
      },
      {
        ref: "OFF-22",
        name: "Update the pricing page",
        who: "Lena Hart",
        ai: false,
        done: "Wed 10:20 AM"
      }
    ],
    rest: "33 more",
    reviewTitle: "Waiting for your review",
    reviewItems: [
      {
        ref: "OFF-31",
        name: "Safari sign-in fix"
      },
      {
        ref: "OFF-33",
        name: "Deploy script cleanup"
      },
      {
        ref: "OFF-27",
        name: "Launch email"
      },
      {
        ref: "OFF-34",
        name: "Help docs update"
      }
    ],
    dueTitle: "Due in the next 7 days",
    dueDays: [
      {
        day: "Mon",
        n: 1
      },
      {
        day: "Tue",
        n: 0
      },
      {
        day: "Wed",
        n: 2
      },
      {
        day: "Thu",
        n: 2
      },
      {
        day: "Fri",
        n: 1
      },
      {
        day: "Sat",
        n: 0
      },
      {
        day: "Sun",
        n: 0
      }
    ],
    dueAlt: "Tasks due in the next 7 days: 1 on Monday, 2 on Wednesday, 2 on Thursday, 1 on Friday"
  },
  trust: [
    {
      title: "Files stay on your own computers",
      body: "Agents run on your Mac, Windows PC, or Linux machine. Code, internal tools, and private files don't need to be uploaded. Phone and computer connect over end-to-end encryption."
    },
    {
      title: "Use the AI you already pay for",
      body: "Connect Claude Code, Codex, Claude, ChatGPT, or any MCP client that supports OAuth. Sign in once. No API keys to copy."
    },
    {
      title: "Host all of it yourself",
      body: "The Hub, node, and CLI are open source under the MIT license. Run them on your own server, NAS, or Mac mini. No account required."
    }
  ],
  download: {
    heading: "Install on your computer, then scan to add your phone",
    sub: "Desktop and Android apps update automatically.",
    platforms: [
      {
        name: "macOS",
        detail: "Apple silicon & Intel · Universal .dmg",
        action: "Download",
        href: "/download/mac?start=1"
      },
      {
        name: "Windows",
        detail: "Windows 10 & 11 · Connects to a Hub you already have",
        action: "Download",
        href: "https://offdesk.so/windows"
      },
      {
        name: "Linux",
        detail: "AppImage, .deb & .rpm",
        action: "Download",
        href: "https://offdesk.so/linux"
      },
      {
        name: "iPhone",
        detail: "Native iOS · Available on TestFlight",
        action: "TestFlight",
        href: "https://testflight.apple.com/join/rV4ktaGv"
      },
      {
        name: "Android",
        detail: "Native Android · Direct APK",
        action: "Get APK",
        href: "https://offdesk.so/apk"
      },
      {
        name: "Web",
        detail: "Instant access at app.offdesk.so",
        action: "Sign in",
        href: "https://app.offdesk.so/sign-in"
      }
    ],
    selfHostSummary: "For technical teams: self-host your own Hub & open-source repository",
    selfHostLead: "Want to run the local Hub directly on a Linux server, NAS, Mac mini or Windows PC without installing the desktop app?",
    selfHostCommand: "curl -fsSL https://offdesk.so/install | sh",
    selfHostCommandLabel: "macOS / Linux",
    selfHostWindowsCommand: "irm https://offdesk.so/install.ps1 | iex",
    selfHostWindowsLabel: "Windows 10 / 11 (PowerShell)",
    copyLabel: "Copy",
    copiedLabel: "Copied",
    githubLabel: "View source on GitHub →"
  },
  closing: {
    lines: [
      "Leave the screen to your agents.",
      "Take your time back."
    ],
    lead: "Hand off one small task and go for a walk. Check your phone whenever you want to see how it's going.",
    micro: "No account needed. Works on Apple silicon and Intel.",
    cloudTitle: "Want to use it with your team?",
    cloudLead: "Offdesk Cloud is invite-only for now. Leave your email and we'll reach out when a spot opens."
  }
};

export default home;
