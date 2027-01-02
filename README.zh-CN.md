<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/logo-dark.svg">
    <img src="docs/media/logo.svg" alt="Offdesk" height="48">
  </picture>
</p>

<h1 align="center">招一支 AI 团队<br>工作留给它们，你先撤</h1>

<p align="center">
  <a href="https://offdesk.so/zh">官网</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#设计决策">设计决策</a> ·
  <a href="#架构">架构</a> ·
  <a href="https://offdesk.so/discord">Discord</a>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <b>简体中文</b> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.es.md">Español</a>
</p>

<p align="center">
  <img src="site/public/_site/shots/results-zh.webp" alt="Offdesk 桌面端：左边是消息列表，中间是和设计助手的对话，右边的画布上是它做的两版首页，一上一下。" width="880">
</p>

<p align="center">
  <img src="site/public/_site/shots/messages-small-zh.webp" alt="手机上的消息列表：最上面是四位 Agent，下面是等你处理的两件事，再往下是按天排的对话。" width="32%">
  <img src="site/public/_site/shots/phone-eng-zh.webp" alt="手机上和开发助手的对话：登录页修好了，它问什么时候部署。" width="32%">
  <img src="site/public/_site/shots/phone-outputs-zh.webp" alt="手机上的产出页：文档和画布标着是哪位 Agent 做的，还有一张表格。" width="32%">
</p>

Offdesk 在你自己的电脑上运行一支 AI Agent 团队。每个 Agent 都有各自的角色、规则和记忆，干活用的是你电脑上已经装好、登录了个人订阅的编程 CLI：Claude Code、Codex 或 Antigravity。Agent 会接取任务、彼此交接工作，产出文档、表格和画布，你在电脑或手机上都能直接打开。

Offdesk 开源，可以自己部署，局域网内使用无需账号。这份 README 讲的是 Offdesk 是怎么做的、为什么这样设计；如果想看产品介绍，请访问 [offdesk.so/zh](https://offdesk.so/zh)。

## 快速开始

在一台常开的电脑上装好 Offdesk，创建一个 Agent，再用手机扫码即可开始。

| | | |
|---|---|---|
| **macOS** | [offdesk.so/mac](https://offdesk.so/mac) | 通用架构 `.dmg`，已签名并公证。可作 Hub 或客户端。 |
| **Windows** | [offdesk.so/windows](https://offdesk.so/windows) | x64 `.msi`。客户端；要部署 Hub 请用下方的 PowerShell 命令。 |
| **Linux** | [offdesk.so/linux](https://offdesk.so/linux) | x64 `.AppImage`；`.deb` 和 `.rpm` 见[发布页](https://offdesk.so/desktop)。可作 Hub 或客户端；运行 Hub 需要 tmux。 |
| **iPhone** | [TestFlight](https://testflight.apple.com/join/rV4ktaGv) | |
| **Android** | [offdesk.so/apk](https://offdesk.so/apk) | arm64；如果不确定，可选[通用 APK](https://offdesk.so/apk/universal)。 |

如果要在 NAS、VPS 或无桌面环境的机器上安装（不装桌面端）：

```bash
# macOS、Linux
curl -fsSL https://offdesk.so/install | sh
```

```powershell
# Windows 10 1809+ 和 Windows 11，无需 WSL
irm https://offdesk.so/install.ps1 | iex
```

安装脚本会把 Hub、Node 和 CLI 装到机器上，以服务的方式运行它们，完成本机注册，并打印一条带二维码的登录链接。任何拿到这条链接的人都能直接登录。安装参数、Docker 部署以及添加更多机器的方法见 [docs/self-hosting.md](docs/self-hosting.md)。网络配置方面，局域网访问见 [docs/setup-lan.md](docs/setup-lan.md)，从外网连接见 [docs/setup-public.md](docs/setup-public.md)，Windows 宿主机相关说明见 [docs/windows.md](docs/windows.md)。

## 设计决策

下面八个决定影响了整套代码。每条都会说明代价，或者做到哪里为止。

### Agent 直接运行真实的 CLI

每个 Agent 本质上都是你本机真实终端会话里跑着的 Claude Code、Codex 或 Antigravity：在 macOS 和 Linux 上用 tmux，在 Windows 上用 Offdesk 基于 ConPTY 自己实现的 PTY 守护进程。Offdesk 启动引擎后，直接往里面输入内容。因为没有重写引擎的运行循环，也没有去代理模型请求，你的登录态、配置、MCP 服务、代码仓库和各种工具，用起来都跟你手动跑 CLI 时一模一样。任意对话都可以切到终端视图，由你直接接管键盘。代价是维护负担：只要各个编程 CLI 的行为发生变化，Offdesk 就得跟着适配。

### 聊天界面只是视图，不是另一份副本

编程 CLI 本身就会把对话写进磁盘上的会话文件。Node 直接读取这个文件，把它转成聊天界面：展示对话内容，每次工具调用缩成一行，不包含工具输出，也不包含模型的思考过程。对于活跃中的 Agent，Node 每 250 ms 检查一次文件，只读取自上次之后追加的字节。整件事只有这一份记录，由引擎自己保管：你发出的消息，要等它出现在会话文件里，才算收到。带来的后果是，完整对话只留在运行该 Agent 的那台机器上，机器一旦离线就无法查看。

### 状态靠主动上报，不靠猜

Agent 上报状态走两条路：一条是 Claude Code、Codex 和 Antigravity 调用的 hook，另一条是 `offdesk run …`。这些数据都发往本机的一个 Unix socket，只有你当前的系统用户有权限打开。这个 socket 只负责接收上报：往里发什么都无法控制终端，Agent 往里写数据也不需要 token。在 hook 覆盖不到的地方，Node 会去读终端屏幕，但只识别特定信号，比如确认提示，或者 Antigravity 的状态栏。它绝不会把没动静当成「已完成」。这么做的代价是，如果 Offdesk 没有为某个引擎做适配，它就只是终端里跑着的一个程序，不会显示任何状态。

### Agent 的生命周期独立于会话

在 Hub 里，Agent 脱离具体对话而存在，它由名称、角色和一份档案构成。档案里存着人设（Soul）、规则（Rules）、记忆（Memory）以及未关闭的工作项——人设定义它是谁，记忆记录它学到的东西。这样设计之后，你可以随时把同一个 Agent 切换到别的引擎，同时和它开好几个对话，也可以让空闲的 Agent 退出以释放内存，等新消息进来时再带着原来的终端 ID 唤醒。Claude Code 会通过会话 hook 读取这份档案，上下文压缩后也会重新注入；其他引擎则会收到一行提示，让它自己运行 `offdesk dossier`。

你和 Agent 都可以编辑它的人设和规则，但如果 Agent 删掉了某条规则，你依然能看到。团队规则只有你能改。需要说明的是，规则只是写给模型的指令，不是访问控制。Hub 会在能校验的地方做检查：从对话里提取的记忆，必须附上对应的原文引用。

### 交接意味着责任转移

运行 `offdesk handoff @eng "…" --done-means "…"` 会创建一个由接收方负责的工作项，同时定好验收条件。接收方完成后要把工作项交回审核，并附上证据：代码改动交 PR 或 diff，其他工作附一份说明。发起方负责验收，同意就通过，不认可就打回。如果只是问问题、不移交责任，用 `offdesk question`。

每个工作项都保留一份只追加的日志，来回沟通发生在你能直接点开的普通对话里，双方用的引擎也不必一致。其他 Agent 发来的内容会注明来自队友，不是你说的。为了防死循环，系统设了两道限制：每个 Agent 最多积压 20 条未送达消息，1 分钟内向同一个 Agent 发送完全相同的消息会被拒绝。

### 向活跃终端输入是受保护的写入

往正在运行的终端里直接敲内容很容易出事：时机没卡准，发过去的一行可能会在裸 shell 里直接执行，或者把弹窗给确认掉。因此，无论是投递 Agent 发来的消息，还是把你对它提问的回复送进去，Hub 都会先确认四件事：机器可达、那里正运行着一个引擎、当前没有人在打字、屏幕上没有确认提示。只要有一项不满足，Hub 就会先暂存消息。

每条消息最多只输入一次。如果 Hub 无法判断某次发送有没有真正送进去，它不会重发——宁可漏发，也不冒重复写入的风险。

### 产出物放在对话之外

文档、表格和画布在 Hub 里是带版本、评论和链接的独立记录，而不是埋在聊天记录里的附件。Agent 用 CLI（`offdesk draft`、`offdesk db`、`offdesk artifact`）写入这些内容，你可以在对话旁边直接打开，下一个 Agent 读的也是同一份记录。产出物存在 Hub 里，而不是会话文件里，所以换个对话或者交接之后照样能打开。

代码不走这条路：仓库和 Agent 直接写在磁盘上的文件都留在原来的机器上，要放进 Hub 得由 Agent 或你主动存进去。

### 机器主动向外连接

每个 Node 会向 Hub 建立一条出站 WebSocket 连接，所以连在酒店路由器后面的笔记本、藏在 NAT 后面的 NAS 都不需要开放入站端口。手机和桌面端 App 扫描带有 Hub 公钥的二维码完成配对；之后 App 到 Hub 的流量全部端到端加密（Noise IK、X25519、ChaCha20-Poly1305）。外出时，可选的 Offdesk 中继会帮忙转发它读不了的记录，但它依然能看到 IP 地址、通信时间和数据大小。

另外两条路径不是端到端加密的：普通浏览器会话需要靠 HTTPS 保护，远程机器上 Node 到 Hub 的链路则需要 TLS 或私有网络。

## 架构

你只需要跑一个 Hub，并在每台运行 Agent 的机器上各跑一个 Node。其余所有组件都是 Hub 的客户端。

```mermaid
flowchart TB
  app["桌面端和手机 App"]
  relay["Offdesk 中继（可选）"]
  web["浏览器、offdesk CLI"]
  subgraph hub ["Hub：只有一个，跑在你自己的机器上"]
    direction LR
    api["登录、API、路由"] --- team["Agent、任务、交接、产出物"] --- db[("SQLite 和文件存储")]
  end
  subgraph node ["Node：每台机器一个"]
    direction LR
    pty["终端会话"] --- engines["Claude Code、Codex、Antigravity"] --- files["代码仓库、会话文件"]
  end
  cloud["Offdesk Cloud（可选）"]
  app -- "端到端加密" --> hub
  app -. "人在外面时" .-> relay
  relay -. "密文" .-> hub
  web -- "HTTPS、WebSocket" --> hub
  hub <-- "WebSocket，由 Node 主动发起" --> node
  hub <-. "团队共享任务" .-> cloud
```

| 组件 | 路径 | 技术栈 | 职责 |
|---|---|---|---|
| Hub，`offdesk-hub` | [`crates/hub`](crates/hub) | Rust、Axum、SQLite | 负责登录、路由、Agent 及其档案、任务、交接、例行任务和产出物；Web UI 也直接由自身二进制文件提供服务 |
| Node，`offdesk-node` | [`crates/machine`](crates/machine) | Rust、tmux 或 PTY 守护进程 | 管理终端会话、启动和唤醒引擎、读取会话文件、文件访问以及 Agent 浏览器 |
| CLI，`offdesk` | [`crates/cli`](crates/cli) | Rust | 供 Agent 汇报、交接和写入产出物，也供你编写脚本调用；同时是一个 MCP 服务端（`offdesk mcp`） |
| 协议 | [`crates/protocol`](crates/protocol) | Rust | 上述三个组件共用的传输类型，带具名能力标识，保证不同版本混用时仍能正常工作 |
| 加密 | [`crates/secure`](crates/secure) | Rust、Snow | App 与 Hub 之间的 Noise 通道 |
| Web UI | [`packages/app`](packages/app) | React、Vite、TanStack Query、Zustand | 浏览器、桌面端和手机端共用的一套界面 |
| 终端渲染器 | [`crates/native-term`](crates/native-term)、[`crates/term-wasm`](crates/term-wasm) | Rust、wgpu、WebAssembly | 在原生端和浏览器中绘制终端 |
| 应用外壳 | [`packages/desktop`](packages/desktop) | Tauri 2 | macOS、Windows、Linux、Android、iOS |

### 发送一条消息后会发生什么

```mermaid
sequenceDiagram
  participant You as 你
  participant Hub
  participant Node
  participant Agent as Agent CLI
  You->>Hub: 消息
  Note over Hub: 如果 Agent 处于休眠状态<br/>先唤醒它
  Hub->>Node: 将内容输入终端 T
  Node->>Agent: 输入文本，然后回车
  Agent-->>Node: hook：工作中
  Agent->>Agent: 追加写入自己的会话文件
  Node-->>Hub: 会话文件中新增的行
  Hub-->>You: 所有已打开设备上的聊天随之更新
  Agent-->>Node: hook：空闲
```

Agent 之间的交接走的也是同一条路径，区别在于向终端输入前会先执行写入保护检查。如果你的消息始终没有出现在会话文件里，应用会提供重试选项。

### 数据存在哪

| 数据 | 存放位置 | 说明 |
|---|---|---|
| 代码、仓库、本地文件 | 所在机器 | Agent 直接在原地读取 |
| 完整对话记录 | 所在机器上引擎自己的会话文件 | Hub 按需拉取。例外是不在终端里运行的对话，它的事件由 Hub 存储 |
| 终端输出与滚动历史 | 所在机器的终端会话 | Hub 不存储 |
| Agent、档案、任务、交接、文档、表格、画布 | Hub 的 SQLite 数据库，较大的文件放在旁边的内容寻址存储里 | 在你自己的硬件上 |
| 最新消息预览，以及用来提取记忆的对话摘录 | Hub | 从会话文件派生 |
| 密钥 | Hub 的密钥库，用 ChaCha20-Poly1305 加密保存 | |
| 团队共享任务 | Offdesk Cloud（仅在接入后使用） | 托管服务，闭源 |

引擎发给模型服务商的内容不受影响，和你自己跑 CLI 时一样会发出去。

### 更新与恢复

重启或更新 Hub 或 Node 不会停掉正在运行的 Agent，因为终端运行在独立的进程里。机器重启后，Node 会重新拉起终端，并恢复 Claude Code 和 Codex 会话。

如果 Hub 是通过桌面端安装的，它会自行更新：先校验每个新二进制文件的哈希值，再重启，如果新版本起不来，就把旧二进制文件换回去。App 里的界面则以签名包的形式单独更新，启动失败的包会回退到上一个版本。细节见 [docs/web-ui-updates.md](docs/web-ui-updates.md) 和 [docs/releasing.md](docs/releasing.md)。

## 用脚本驱动

Agent 汇报进度、交接工作用的就是这个 CLI，你自己的 shell 脚本也可以用同一套命令。

```bash
# 在新终端里启动引擎并持续跟踪
offdesk start studio --agent codex --cwd ~/work/app --prompt "修一下挂掉的测试"
offdesk runs --waiting

# 在 Agent 内部调用：交接任务、提问、汇报结果
offdesk handoff @eng "修复 Safari 登录页白屏" --done-means "Safari 17 和 18 能正常登录，并补上测试"
offdesk ask "什么时候发布？" --option "今晚 11 点" --option "现在" --recommended "今晚 11 点"
offdesk run done "已修复并测过" --link https://github.com/acme/app/pull/42

# 也可以控制任意一台机器上的任意终端程序
T=$(offdesk open nas --cwd ~/work/app --cmd "npm test" --json | jq -r .id)
offdesk wait $T --silence 5000 --timeout 600
offdesk read $T --lines 80
```

完整参考见 [docs/cli.md](docs/cli.md)。其他自动化接口还包括 [Agent 浏览器](docs/agent-browser.md)（由 Agent 操控的 Chromium，需要人工处理时会交给你接手）、[webhook](docs/webhooks.md)，以及用来接入你自己的服务器的[桥接协议](docs/agent-bridge-protocol.md)。

## 安全模型

拥有完整权限的 token 等同于在所有已注册机器上执行远程代码的权限，要像保管 SSH 私钥一样保管它。给外部集成用的 token 可以限制为仅用于 Agent 运行，并按权限范围、机器、目录和速率加约束。凡是没有明确对它们开放的路由，都会直接拒绝。

Agent 以你的系统用户身份运行，访问的是你的文件，拥有的是你的权限。边界就是 Agent 自身的权限模式，Offdesk 默认不会在外面再套一层沙箱。详情见 [SECURITY.md](SECURITY.md) 和 [docs/encrypted-connections.md](docs/encrypted-connections.md)。这套加密实现尚未经过独立审计。

## 开源与 Offdesk Cloud

这个仓库里的代码都用 [MIT 协议](LICENSE)：Hub、Node、CLI、Web UI，以及桌面端和手机端应用。第三方组件保留各自的许可证，包括 [Coss UI](packages/app/COSS-UI-LICENSE.md)（MIT）、[Open Artifacts](vendor/open-artifacts/LICENSE)（Apache-2.0）和[内置字体](packages/app/public/fonts)。Offdesk 名称和标识的使用规则见 [TRADEMARKS.md](TRADEMARKS.md)。

Offdesk Cloud（[offdesk.so](https://offdesk.so)）是一项独立的闭源托管服务，目前仅限受邀使用。它提供团队共享任务列表、前一日的晨间摘要，以及加密中继。不接入它，Hub 也能正常使用。

## 致谢

Offdesk 的界面用 [Coss UI](https://coss.com/ui) 搭建。它是一套 MIT 协议的开源组件库，底层是 [Base UI](https://base-ui.com)。感谢 Coss UI 的作者们。

## 参与贡献

构建步骤见 [docs/building.md](docs/building.md)，仓库结构、本地环境搭建和测试说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。提 bug 请到 [Issues](https://github.com/zalify/offdesk/issues)，有问题可以到 [Discord](https://offdesk.so/discord) 交流。
