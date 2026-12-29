export const zhCN = {
  // Primary navigation
  "nav.chat": "对话",
  "nav.bots": "智能体",
  "nav.tasks": "任务",
  "nav.docsCanvas": "产出",
  "nav.files": "电脑",
  "nav.settings": "设置",
  "nav.searchPlaceholder": "搜索对话、任务、文件或命令…",

  // Stage tabs
  "stage.canvas": "画布",
  "stage.doc": "产出",
  "stage.task": "任务",
  "stage.files": "文件",
  "stage.terminal": "终端",

  // Confirmation sheet
  "confirm.approvalRequired": "需要确认",
  "confirm.runCommand": "运行命令",
  "confirm.runCommandPrompt": "允许运行命令「{command}」？",
  "confirm.approve": "允许",
  "confirm.decline": "拒绝",
  "confirm.allowSession": "本次会话全部允许",

  // Cloud multi-list tasks
  "tasks.all": "全部任务",
  "tasks.personalLocal": "个人（本地）",
  "tasks.moveToCloud": "移至云端清单",
  "tasks.startChat": "发起对话",
  "tasks.openChat": "打开对话",
  "tasks.defaultRefHint": "默认引用当前任务上下文",
  "tasks.count": "{count} 项任务",

  // Relay
  "relay.direct": "直连",
  "relay.encrypted": "端到端加密",
  "relay.autoSwitch": "自动切换路由",
  "relay.remoteApproval": "远程审批",
  "relay.notConnected": "未连接",
  "relay.connectedVia": "已通过 {mode} 连接",

  // Files
  "files.filterPlaceholder": "筛选文件名或路径…",
  "files.referenceInChat": "在对话中引用",
  "files.startAgentHere": "在此目录启动 Agent",
  "files.openInTerminal": "在终端中打开",

  // Settings — Appearance, Theme & Language (D8)
  "settings.appearanceTitle": "外观与语言",
  "settings.language": "语言",
  "settings.languageFollowSystem": "跟随系统",
  "settings.languageZhCN": "简体中文",
  "settings.languageEnUS": "English",
  "settings.appearanceMode": "外观模式",
  "settings.appearanceSystem": "跟随系统",
  "settings.appearanceLight": "浅色",
  "settings.appearanceDark": "深色",
  "settings.accentTheme": "强调色主题",
  "settings.agentAvatarSet": "AI 员工头像的材质",
  "settings.agentAvatarSetHint": "没有单独选材质的 AI 员工都用这个；每个 AI 员工的形象在它的资料里选",
  "settings.terminalAlwaysDark": "终端始终使用深色表面",
  "settings.terminalAlwaysDarkHint": "在浅色外观下仍保持终端深色高对比显示",
  "settings.sidebarHoverSwitch": "鼠标悬停自动切换",
  "settings.sidebarHoverSwitchHint": "鼠标停在对话、智能体、项目或顶部固定的对话上，就自动打开或切换，无需点击；在项目上滚动滚轮也会切换",
  "settings.accent.monochrome": "黑白",
  "settings.accent.indigo": "靛蓝",
  "settings.accent.blue": "经典蓝",
  "settings.accent.ultramarine": "群青",
  "settings.accent.sky": "晴空蓝",
  "settings.accent.teal": "青碧",
  "settings.accent.emerald": "翡翠绿",
  "settings.accent.amber": "琥珀金",
  "settings.accent.orange": "活力橙",
  "settings.accent.crimson": "绯红",
  "settings.accent.violet": "紫罗兰",

  // Date and time pickers (odk-ui)
  "dateTime.previousMonth": "上个月",
  "dateTime.nextMonth": "下个月",
  "dateTime.openCalendar": "选择日期",
  "dateTime.openTime": "选择时间",
  "dateTime.today": "今天",
  "dateTime.now": "现在",
  "dateTime.clear": "清除",
  "dateTime.clearNamed": "清除{name}",
  "dateTime.done": "完成",
  "dateTime.start": "开始",
  "dateTime.end": "结束",
  "dateTime.hour": "时",
  "dateTime.minute": "分",
  "dateTime.second": "秒",
} as const;

export type MessageKey = keyof typeof zhCN;
export type LocaleMessages = Record<MessageKey, string>;
