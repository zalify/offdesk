import type { HomeCopy } from "./home";

const home: HomeCopy = {
  hero: {
    ecosystemLabel: "自由连接你已经在用的 AI",
    ecosystem: [
      "Claude Code",
      "Codex",
      "Claude",
      "ChatGPT",
      "任意 OAuth MCP"
    ],
    titleBefore: "AI 同事不用坐在电脑前，",
    titleEmph: "你也不用",
    titleAfter: "",
    lead: "把任务交给 Claude Code、Codex，它们在你自己的电脑上干活。遇到要你拍板的事，手机会收到一张卡片，点一下，它们接着干。",
    proof: [
      {
        value: "点一下",
        label: "最多 6 个选项，不用在手机上打字"
      },
      {
        value: "你的电脑",
        label: "代码和文件留在自己机器上"
      },
      {
        value: "MIT 开源",
        label: "Hub、节点和命令行都能自己部署"
      }
    ],
    macCta: "下载 Mac 版",
    howCta: "看它怎么工作",
    macNote: "不用注册账号 · Apple 芯片和 Intel 通用",
    macOthers: {
      before: "也有 ",
      windows: "Windows",
      between: " 和 ",
      linux: "Linux",
      after: " 版"
    },
    phoneLead: "Offdesk 先装在电脑上，手机随后扫码连上。",
    sendCta: "把下载链接发到电脑",
    copyCta: "复制链接",
    copiedCta: "已复制",
    shareTitle: "在 Mac 上安装 Offdesk",
    phoneNote: "已经在电脑上装好了？",
    phoneLink: "安装手机 App",
    stream: {
      label: "Offdesk 任务卡片示例",
      hint: "黄色卡片在等你决定，点个选项试试",
      pause: "暂停滚动",
      play: "继续滚动",
      needs: "待你处理",
      working: "进行中",
      done: "已交付",
      answered: "收到，这就继续",
      col1: [
        {
          kind: "ask",
          ref: "OFF-24",
          who: "产品搭档",
          title: "发布说明写好了，什么时候发？",
          options: [
            "周四 9:00",
            "先发内测组"
          ]
        },
        {
          kind: "done",
          art: "doc",
          ref: "OFF-26",
          who: "增长分析",
          title: "18 份用户访谈，整理成 3 条结论",
          meta: "文档 · 读完 2 分钟"
        },
        {
          kind: "work",
          ref: "OFF-31",
          who: "工程搭档",
          title: "修复 Safari 登录页打不开",
          meta: "第 3 步，共 5 步",
          pct: 60
        },
        {
          kind: "ask",
          ref: "OFF-33",
          who: "工程搭档",
          title: "测试都过了，现在部署吗？",
          options: [
            "部署",
            "等我看一眼"
          ]
        },
        {
          kind: "done",
          art: "canvas",
          ref: "OFF-25",
          who: "设计搭档",
          title: "首页做了两版，推荐左边这版",
          meta: "画布 · 2 个方案"
        }
      ],
      col2: [
        {
          kind: "done",
          art: "check",
          ref: "OFF-30",
          who: "工程搭档",
          title: "导出 CSV 可以自己选列了",
          meta: "42 个测试全部通过"
        },
        {
          kind: "ask",
          ref: "OFF-27",
          who: "增长分析",
          title: "发布邮件用哪个标题？",
          options: [
            "导出功能来了",
            "这周更新了 3 处"
          ]
        },
        {
          kind: "work",
          ref: "OFF-35",
          who: "设计搭档",
          title: "画新手引导的 4 张插图",
          meta: "第 2 步，共 4 步",
          pct: 50
        },
        {
          kind: "done",
          art: "person",
          ref: "OFF-28",
          who: "陈默",
          title: "企业版客户同意公开案例",
          meta: "同事 · 附授权邮件"
        },
        {
          kind: "ask",
          ref: "OFF-36",
          who: "产品搭档",
          title: "两个客户都要单点登录，排进下个版本吗？",
          options: [
            "排进去",
            "先记下来"
          ]
        }
      ]
    }
  },
  assign: {
    heading: "把事交代清楚，AI\u00a0只在要你决定时来问",
    sub: "写清任务和验收标准。AI 自己拆步骤、干完并自查。拿不准的地方带着选项来问你，不会丢一大段话让你自己看。",
    briefLabel: "你写的任务",
    criteriaLabel: "验收标准",
    processLabel: "AI 做了什么",
    whyLabel: "为什么来问你",
    askLabel: "待你处理",
    filesLabel: "交上来的东西",
    checksLabel: "交之前它自己查过",
    replied: "已回复",
    undo: "撤销",
    scenarios: [
      {
        id: "launch",
        tab: "发布新版本",
        ref: "OFF-24",
        brief: "周四前把夏季版的发布说明、官网首页和邮件准备好。重点讲离开工位也能推进工作，价格按陈默定的来。",
        criteria: [
          "说明控制在一页内",
          "首页给两版选",
          "邮件有中英文",
          "价格和定价页一致"
        ],
        process: [
          {
            name: "读 18 份用户访谈，定下重点",
            stat: "3 条主线"
          },
          {
            name: "写说明、画首页、起草邮件",
            stat: "3 份产出"
          },
          {
            name: "对照验收标准自查",
            stat: "4 项通过"
          }
        ],
        why: "东西都备齐了，只剩发布时间。时间会影响客户收到邮件的早晚，得你来定。",
        who: "产品搭档",
        time: "3 分钟前",
        question: "发布说明和首页都检查过了，什么时候正式发？",
        options: [
          {
            label: "周四早上 9:00",
            note: "避开周五，邮件一起发"
          },
          {
            label: "先发给 200 位内测用户",
            note: "收一天反馈再全量"
          },
          {
            label: "明早我再看一遍",
            note: "先存草稿，9:30 提醒你"
          }
        ],
        files: [
          {
            art: "doc",
            name: "夏季版发布说明",
            meta: "文档"
          },
          {
            art: "canvas",
            name: "首页两版方案",
            meta: "画布"
          },
          {
            art: "mail",
            name: "发布邮件草稿",
            meta: "中英文"
          }
        ],
        checks: [
          "价格和定价页逐项核对过",
          "两版首页在手机上都正常",
          "邮件里的链接都能打开",
          "说明一页以内"
        ]
      },
      {
        id: "bug",
        tab: "修线上 bug",
        ref: "OFF-31",
        brief: "有用户说 Safari 上登录页一片空白。找到原因修好，别影响别的浏览器，修完告诉我怎么验证。",
        criteria: [
          "Safari 17 以上能登录",
          "补上回归测试",
          "附修复前后截图",
          "不升级其他依赖"
        ],
        process: [
          {
            name: "在 Safari 里复现",
            stat: "2 次复现"
          },
          {
            name: "定位并修改",
            stat: "改了 2 个文件"
          },
          {
            name: "跑全部测试",
            stat: "42 项通过"
          }
        ],
        why: "部署会影响正在用的人，你定过规矩：上线前先问你。",
        who: "工程搭档",
        time: "刚刚",
        question: "Safari 登录修好了，测试都过了，现在部署吗？",
        options: [
          {
            label: "现在部署",
            note: "大约 4 分钟，部署完告诉你"
          },
          {
            label: "今晚 23:00 再部署",
            note: "避开使用高峰"
          },
          {
            label: "先给我看改动",
            note: "把改动发到手机上"
          }
        ],
        files: [
          {
            art: "code",
            name: "改动内容",
            meta: "2 个文件"
          },
          {
            art: "canvas",
            name: "修复前后截图",
            meta: "图片"
          },
          {
            art: "check",
            name: "测试结果",
            meta: "42 项通过"
          }
        ],
        checks: [
          "Safari 17 和 18 都能登录",
          "Chrome 和 Firefox 没受影响",
          "新加了 1 个回归测试",
          "没有动其他依赖"
        ]
      },
      {
        id: "feedback",
        tab: "整理用户反馈",
        ref: "OFF-26",
        brief: "把这周客服记录和访谈放在一起看，告诉我用户最常抱怨什么，下个版本该先做哪件。",
        criteria: [
          "每条结论附原话",
          "按提到的次数排序",
          "给出建议先做哪件",
          "一页看完"
        ],
        process: [
          {
            name: "读完客服记录和访谈",
            stat: "146 条"
          },
          {
            name: "归类、合并重复的问题",
            stat: "9 类"
          },
          {
            name: "挑出最值得先做的",
            stat: "前 3 条"
          }
        ],
        why: "前两件事工作量差不多，先做哪件是产品取舍，不该由 AI 替你定。",
        who: "增长分析",
        time: "12 分钟前",
        question: "导出和单点登录提到的人最多，下个版本先做哪个？",
        options: [
          {
            label: "先做导出",
            note: "31 人提到，约 3 天"
          },
          {
            label: "先做单点登录",
            note: "12 人提到，都是企业客户"
          },
          {
            label: "两个都排进去",
            note: "版本晚一周发"
          }
        ],
        files: [
          {
            art: "doc",
            name: "本周用户反馈",
            meta: "文档"
          },
          {
            art: "table",
            name: "146 条原话归类",
            meta: "表格"
          },
          {
            art: "check",
            name: "建议先做的 3 件事",
            meta: "清单"
          }
        ],
        checks: [
          "每条结论都能点回原话",
          "重复反馈只算一次",
          "去掉了用户的联系方式",
          "一页以内"
        ]
      }
    ]
  },
  teammates: {
    heading: "AI\u00a0队友和同事\u200b都在一张名单里，分工一眼看清",
    sub: "每位 AI 队友都有档案，写明它管什么、不能碰什么，也记着之前学到的事。都是大白话，随时能改，下次不用从头交代。",
    filterLabel: "按空间筛选",
    listLabel: "示例团队",
    filters: [
      {
        id: "all",
        label: "全部"
      },
      {
        id: "launch",
        label: "夏季发布"
      },
      {
        id: "product",
        label: "产品研发"
      },
      {
        id: "growth",
        label: "客户增长"
      }
    ],
    count: "当前显示 {n} 位",
    ruleLabel: "规矩",
    memoryLabel: "记住了",
    nowLabel: "手上的事",
    timeLabel: "当地时间",
    aiBadge: "AI",
    personBadge: "同事",
    sample: "示例团队",
    people: [
      {
        kind: "ai",
        initial: "产",
        name: "产品搭档",
        role: "拆任务、写文档、盯发布进度",
        spaces: [
          "launch",
          "product"
        ],
        status: "ask",
        rule: "对外发布前先问我",
        memory: "说明控制在一页，先写结论",
        now: "OFF-24 发布说明"
      },
      {
        kind: "ai",
        initial: "设",
        name: "设计搭档",
        role: "做页面方案、画布和插图",
        spaces: [
          "launch"
        ],
        status: "work",
        rule: "每次给两版，说明推荐哪版",
        memory: "按钮不用纯文字样式",
        now: "OFF-35 引导插图"
      },
      {
        kind: "ai",
        initial: "工",
        name: "工程搭档",
        role: "修 bug、写测试、准备部署",
        spaces: [
          "product"
        ],
        status: "work",
        rule: "测试没过不许部署",
        memory: "测试库在 5433 端口",
        now: "OFF-31 Safari 登录"
      },
      {
        kind: "person",
        initial: "陈",
        name: "陈默",
        role: "负责定价和企业客户",
        spaces: [
          "launch",
          "growth"
        ],
        status: "done",
        rule: "",
        memory: "",
        now: "OFF-28 案例授权",
        place: "上海 · 19:20"
      },
      {
        kind: "ai",
        initial: "增",
        name: "增长分析",
        role: "整理反馈、写周报和邮件",
        spaces: [
          "launch",
          "growth"
        ],
        status: "ask",
        rule: "引用用户原话要去掉联系方式",
        memory: "周报周一早上看",
        now: "OFF-27 邮件标题"
      },
      {
        kind: "ai",
        initial: "审",
        name: "代码审查",
        role: "看每一处改动，指出风险",
        spaces: [
          "product"
        ],
        status: "idle",
        rule: "只提意见，不直接改代码",
        memory: "支付相关的改动要看两遍",
        now: "没有进行中的任务"
      },
      {
        kind: "person",
        initial: "林",
        name: "林晓",
        role: "产品负责人，最后拍板",
        spaces: [
          "launch",
          "product",
          "growth"
        ],
        status: "work",
        rule: "",
        memory: "",
        now: "OFF-36 下个版本范围",
        place: "洛杉矶 · 03:20"
      },
      {
        kind: "ai",
        initial: "客",
        name: "客服助手",
        role: "归类来信，起草回复",
        spaces: [
          "growth"
        ],
        status: "work",
        rule: "退款类回复必须由人发出",
        memory: "老用户先道谢再答问题",
        now: "OFF-38 导出问题回复"
      }
    ]
  },
  workflow: {
    heading: "派任务、干活、决定、验收，都在 Offdesk 里",
    sub: "电脑留在工位上干活，你带着手机就行。同一个任务在电脑、手机和网页上看到的都一样。",
    steps: [
      {
        id: "assign",
        title: "派任务",
        body: "新建任务，@ 一位 AI 队友或同事。也可以丢一张截图，让 AI 帮你写成任务。",
        bar: "夏季发布 · 任务列表",
        meta: "2 位同事 · 3 位 AI 队友",
        alt: "Offdesk 任务列表与详情面板：清晰展示人类评论与 AI 发起的待你拍板卡片。"
      },
      {
        id: "run",
        title: "AI 在你的电脑上干活",
        body: "Mac、Windows、Linux 都能连，Claude Code 和 Codex 就在上面跑，文件不用搬走。",
        bar: "连接 · 电脑和 AI",
        meta: "端到端加密",
        alt: "Offdesk 连接面板：左侧为开放 OAuth 2.1 MCP 接入的 Claude Code、Codex、Claude 与 ChatGPT，右侧为端到端加密在线的个人电脑与 iPhone。"
      },
      {
        id: "decide",
        title: "你在手机上决定",
        body: "有事要问你，手机会推送一张卡片。点一个选项，AI 马上接着做。",
        bar: "手机 · 待你处理",
        meta: "iPhone 和 Android",
        alt: "Offdesk iPhone 端真实界面：离开工位时收到的「待你处理」一键拍板卡片。"
      },
      {
        id: "review",
        title: "回来直接看结果",
        body: "文档、画布和文件就摆在对话旁边，不用翻聊天记录找结论。",
        bar: "夏季发布 · 首页方案",
        meta: "对话和产出并排",
        alt: "Offdesk 桌面端真实工作空间：左侧空间与对话列表，中间自然对话与一键决策卡片，右侧同步展开的夏季版发布说明文档。"
      }
    ]
  },
  report: {
    heading: "每天早上 8 点，昨天做完的事都写好了",
    sub: "周一还会多一份周报。谁做完了什么、哪些等你验收、哪些快到期，打开就能看，不用再开会对进度。",
    sample: "示例数据 · Offdesk Cloud",
    sourceLabel: "周报怎么来的",
    sources: [
      "按任务完成时间统计",
      "按任务列表的时区，早上 8:00 生成",
      "早上邮件里也会附一份摘要"
    ],
    kpis: [
      {
        value: "38",
        label: "上周完成"
      },
      {
        value: "4",
        label: "待验收"
      },
      {
        value: "1",
        label: "已逾期"
      },
      {
        value: "6",
        label: "未来 7 天到期"
      }
    ],
    tableTitle: "上周完成的任务",
    tableMeta: "12/14 至 12/20",
    colTask: "任务",
    colWho: "谁做的",
    colDone: "完成时间",
    rows: [
      {
        ref: "OFF-30",
        name: "导出 CSV 可以自选列",
        who: "工程搭档",
        ai: true,
        done: "周五 16:42"
      },
      {
        ref: "OFF-28",
        name: "企业版客户案例授权",
        who: "陈默",
        ai: false,
        done: "周五 11:05"
      },
      {
        ref: "OFF-26",
        name: "整理 18 份用户访谈",
        who: "增长分析",
        ai: true,
        done: "周四 21:30"
      },
      {
        ref: "OFF-25",
        name: "首页两版方案",
        who: "设计搭档",
        ai: true,
        done: "周四 18:12"
      },
      {
        ref: "OFF-22",
        name: "更新定价页说明",
        who: "林晓",
        ai: false,
        done: "周三 10:20"
      }
    ],
    rest: "还有 33 项",
    reviewTitle: "等你验收",
    reviewItems: [
      {
        ref: "OFF-31",
        name: "Safari 登录页修复"
      },
      {
        ref: "OFF-33",
        name: "部署脚本整理"
      },
      {
        ref: "OFF-27",
        name: "发布邮件"
      },
      {
        ref: "OFF-34",
        name: "帮助文档更新"
      }
    ],
    dueTitle: "未来 7 天到期",
    dueDays: [
      {
        day: "一",
        n: 1
      },
      {
        day: "二",
        n: 0
      },
      {
        day: "三",
        n: 2
      },
      {
        day: "四",
        n: 2
      },
      {
        day: "五",
        n: 1
      },
      {
        day: "六",
        n: 0
      },
      {
        day: "日",
        n: 0
      }
    ],
    dueAlt: "未来 7 天到期任务：周一 1 项，周三 2 项，周四 2 项，周五 1 项"
  },
  trust: [
    {
      title: "文件留在你自己的电脑上",
      body: "AI 在你的 Mac、Windows 或 Linux 上运行，代码、内网工具和私有文件不用上传。手机和电脑之间端到端加密。"
    },
    {
      title: "用你已经付费的 AI",
      body: "Claude Code、Codex、Claude、ChatGPT，或其他支持 OAuth 的 MCP 客户端，登录授权一次就能接上，不用复制 API Key。"
    },
    {
      title: "可以完全自己部署",
      body: "Hub、节点和命令行是 MIT 开源的，装在自己的服务器、NAS 或 Mac mini 上就能用，不用注册账号。"
    }
  ],
  download: {
    heading: "先装在电脑上，手机扫码就能连",
    sub: "桌面端和 Android 会自动更新。国内有镜像，下载不用绕路。",
    platforms: [
      {
        name: "macOS",
        detail: "Apple 芯片与 Intel 通用 .dmg",
        action: "下载",
        href: "/download/mac?start=1"
      },
      {
        name: "Windows",
        detail: "Windows 10 / 11 · 用来连接已有的 Hub",
        action: "下载",
        href: "https://offdesk.so/windows"
      },
      {
        name: "Linux",
        detail: "AppImage、.deb 与 .rpm",
        action: "下载",
        href: "https://offdesk.so/linux"
      },
      {
        name: "iPhone",
        detail: "原生 iOS · TestFlight 现已开放",
        action: "TestFlight",
        href: "https://testflight.apple.com/join/rV4ktaGv"
      },
      {
        name: "Android",
        detail: "原生 Android · APK 直装",
        action: "下载 APK",
        href: "https://offdesk.so/apk"
      },
      {
        name: "网页版",
        detail: "打开 app.offdesk.so 即刻使用",
        action: "登录",
        href: "https://app.offdesk.so/sign-in"
      }
    ],
    selfHostSummary: "给技术团队：自托管 Hub 命令与开源代码仓库",
    selfHostLead: "想在 Linux 服务器、NAS、无头 Mac mini 或 Windows 电脑上单独部署本地 Hub，而不安装桌面端？一行命令即可启动：",
    selfHostCommand: "curl -fsSL https://offdesk.so/install | sh",
    selfHostCommandLabel: "macOS / Linux",
    selfHostWindowsCommand: "irm https://offdesk.so/install.ps1 | iex",
    selfHostWindowsLabel: "Windows 10 / 11（PowerShell）",
    copyLabel: "复制",
    copiedLabel: "已复制",
    githubLabel: "前往 GitHub 查看源码 →"
  },
  closing: {
    lines: [
      "把屏幕留给 AI，",
      "把时间还给生活"
    ],
    lead: "先把一件小事交给它，然后出门走走。需要你的时候，手机会告诉你。",
    micro: "不用注册账号，Apple 芯片和 Intel 都能装",
    cloudTitle: "想和团队一起用？",
    cloudLead: "Offdesk Cloud 目前凭邀请注册，留下邮箱，有名额就通知你。"
  }
};

export default home;
