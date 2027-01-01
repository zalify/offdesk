/**
 * odk-ui 的页面布局示例：同一个页面，换一个 PageFrame 就是另一端。只在开发服务器里打开，不进正式构建：
 *   pnpm --filter @offdesk/app dev:web  →  http://localhost:8081/examples/page-layout.html
 */
import "../global.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Bot, CheckSquare, FileText, Folder, FolderInput, MessageSquare, Paperclip, Pencil, Plus, Table2, Trash2 } from "lucide-react";
import {
  AppSheet,
  AppSidebar,
  SidebarGlance,
  ActionsDivider,
  ActionsGroup,
  ActionsItem,
  ActionsMenu,
  ComposerActions,
  ComposerAsk,
  ComposerAskOption,
  ComposerAskOptions,
  ComposerCard,
  ComposerChoice,
  ComposerChoices,
  ComposerDock,
  ComposerSeat,
  ComposerSendButton,
  ComposerStart,
  ComposerTextarea,
  ConfirmDeleteDialog,
  DetailBar,
  DetailBarAction,
  DetailBarButton,
  DetailBarMenu,
  DetailBody,
  DetailPane,
  DetailProperties,
  DetailProperty,
  DetailTabs,
  DetailTitle,
  FilterChips,
  ListAnswers,
  ListAvatar,
  ListBody,
  ListCount,
  ListDetailPage,
  ListEmpty,
  ListHeader,
  ListLoading,
  FormChoice,
  FormName,
  FormPage,
  FormText,
  FormTool,
  ListHeaderAction,
  ListHost,
  ListLink,
  ListLinks,
  ListPins,
  ListRow,
  ListTile,
  ListTiles,
  ListSection,
  ListRows,
  ListState,
  ListTitleMenu,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  PageFrameProvider,
  SegmentedControl,
  SegmentedControlItem,
  usePageFrame,
  type ActionsAt,
  type PageFrame,
} from "@/components/odk-ui";
import { AgentFigure } from "@/components/AgentFigure.web";
import { AgentPortrait } from "@/components/AgentPortrait.web";
import { I18nProvider } from "@/lib/i18n";

const Avatar = () => (
  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-foreground text-sm font-semibold text-background">
    我
  </span>
);

const FRAMES: Record<
  "phone" | "foldable" | "desktop",
  { label: string; width: string; frame: PageFrame }
> = {
  phone: {
    label: "手机",
    width: "w-[390px]",
    frame: { density: "touch", split: false, account: <Avatar /> },
  },
  foldable: {
    label: "折叠屏",
    width: "w-[820px]",
    frame: {
      density: "touch",
      split: true,
      account: <Avatar />,
      navigation: (
        <div className="shrink-0 border-t border-border p-4 text-center text-xs text-muted-foreground">
          导航
        </div>
      ),
      listWidthClassName: "w-[clamp(300px,46%,420px)]",
    },
  },
  desktop: { label: "电脑", width: "w-full", frame: { density: "dense", split: true } },
};

const ITEMS = [
  { id: "a", kind: "doc", title: "发布说明", meta: "你 · 刚刚" },
  { id: "b", kind: "table", title: "投放数据", meta: "4 行 · 1 小时" },
  {
    id: "c",
    kind: "doc",
    title: "一个很长很长的标题，在每一端都只占一行，放不下就省略",
    meta: "Acme · 昨天",
  },
] as const;

/** 页面只写内容，不知道自己在哪一端。 */
/** 按窗口宽度，不按上面选的那一端：手机和折叠屏是整页，电脑是弹窗 */
function ExampleForm({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [list, setList] = useState("shop");
  return (
    <FormPage
      open={open}
      testId="example-form"
      title="新建任务"
      submitLabel="创建任务"
      submitShort="创建"
      canSubmit={Boolean(name.trim())}
      onSubmit={onClose}
      onClose={onClose}
      onCancel={onClose}
      tools={<FormTool icon={<Paperclip />} label="添加附件" short="附件" onClick={() => {}} />}
      choice={
        <FormChoice
          label="创建到列表"
          value={list}
          options={[
            { value: "shop", label: "ACM · 网店", short: "网店" },
            { value: "me", label: "ME · 个人", short: "个人" },
          ]}
          onChange={setList}
        />
      }
    >
      <FormName label="任务标题" short="任务标题" placeholder="例如：换首页的图" value={name} onChange={setName} onEnter={onClose} />
      <FormText label="补充说明（可选）" short="补充说明（可选）" placeholder="背景、要求或链接" value={text} onChange={setText} onEnter={onClose} />
    </FormPage>
  );
}

function ExamplePage() {
  const [items, setItems] = useState<
    { id: string; kind: "doc" | "table"; title: string; meta: string }[]
  >([...ITEMS]);
  const [kind, setKind] = useState<"all" | "doc" | "table">("all");
  const [query, setQuery] = useState("");
  const loading = false;
  const [openId, setOpenId] = useState<string | null>(null);
  const [folded, setFolded] = useState(false);
  const [place, setPlace] = useState("示例");
  const { density } = usePageFrame();
  const [panel, setPanel] = useState<"comments" | "history" | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionsAt, setActionsAt] = useState<ActionsAt | null>(null);
  const [group, setGroup] = useState("本周");
  const [pins, setPins] = useState(["网站开发", "写作", "测试"]);
  const [unfolded, setUnfolded] = useState(false);
  const [draft, setDraft] = useState("");
  const [asking, setAsking] = useState(true);
  const [starting, setStarting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [to, setTo] = useState("网站开发");
  const pin = (name: string) => ({
    id: name,
    title: name,
    count: name === "测试" ? 1 : 0,
    picture: (
      <ListAvatar size="lg">
        <AgentPortrait agent={{ name }} />
      </ListAvatar>
    ),
  });
  const open = items.find((item) => item.id === openId) ?? null;
  const shown = items.filter(
    (item) => (kind === "all" || item.kind === kind) && item.title.includes(query),
  );
  return (
    <ListDetailPage
      label="示例"
      placeholder="选一个，在这里看内容"
      onCloseDetail={() => {
        setOpenId(null);
        setStarting(false);
      }}
      list={
        <>
          <ListHeader
            testId="example"
            title={
              <ListTitleMenu label="切换" title={place}>
                <MenuRadioGroup value={place} onValueChange={(next) => setPlace(String(next))}>
                  {["示例", "另一处"].map((name) => (
                    <MenuRadioItem key={name} value={name} closeOnClick>
                      {name}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </ListTitleMenu>
            }
            search={{ label: "搜索", query, onQueryChange: setQuery }}
          >
            <ListHeaderAction label="新建任务" onClick={() => setAdding(true)}>
              <CheckSquare />
            </ListHeaderAction>
            <ListHeaderAction label="新建" onClick={() => setStarting(true)}>
              <Plus />
            </ListHeaderAction>
          </ListHeader>
          <ExampleForm open={adding} onClose={() => setAdding(false)} />
          <ListBody
            top={
              <>
                <ListPins
                  testId="example-pins"
                  label="置顶"
                  pins={pins.map(pin)}
                  others={["设计", "客服"].map(pin)}
                  actions={[{ id: "new", label: "新智能体", icon: <Plus />, onSelect: () => {} }]}
                  expanded={unfolded}
                  onToggle={() => setUnfolded((prev) => !prev)}
                  onOpen={() => {}}
                  onOpenActions={(_, at) => setActionsAt(at)}
                  onReorder={setPins}
                />
                <FilterChips
                  testId="example"
                  label="类型"
                  items={[
                    { id: "all", label: "全部" },
                    { id: "doc", label: "文档" },
                    { id: "table", label: "表格" },
                  ]}
                  value={kind}
                  onChange={setKind}
                />
              </>
            }
          >
            <ListSection label="等你处理" count={2}>
              <ListRow
                who={
                  <ListAvatar size="line">
                    <AgentPortrait agent={{ name: "数据分析" }} />
                  </ListAvatar>
                }
                title="12 月月报"
                time="刚刚"
                meta="退款要不要算进月报？"
                metaTone="attention"
                answers={
                  <ListAnswers
                    choices={["算进去", "单独列"].map((label) => ({
                      key: `example:${label}`,
                      label,
                      onChoose: () => {},
                    }))}
                    onOpen={() => {}}
                  />
                }
                onOpen={() => {}}
              />
              <ListRow
                title="升级依赖"
                time="6 分钟"
                meta="做完了，等你确认"
                metaTone="attention"
                onOpen={() => {}}
              />
            </ListSection>
            <ListTiles>
              {["新年邮件", "首页改版"].map((title, i) => (
                <ListTile
                  key={title}
                  title={title}
                  meta="刚刚"
                  cover={
                    <span
                      className={`block size-full ${i ? "bg-emerald-200" : "bg-orange-200"}`}
                    />
                  }
                  picture={
                    <ListAvatar size="xs">
                      <AgentPortrait agent={{ name: title }} />
                    </ListAvatar>
                  }
                  onOpen={() => {}}
                />
              ))}
            </ListTiles>
            {/* The first load: in place of everything in the list, never beside half of it */}
            {loading ? <ListLoading /> : null}
            {shown.length === 0 ? <ListEmpty>没有找到</ListEmpty> : null}
            <ListSection label="普通分组" count={shown.length}>
              {shown.map((item) => (
              <ListRow
                key={item.id}
                icon={item.kind === "doc" ? <FileText /> : <Table2 />}
                title={item.title}
                meta={item.meta}
                active={item.id === openId}
                onOpen={() => {
                  setOpenId(item.id);
                  setStarting(false);
                }}
              />
              ))}
            </ListSection>
            <ListSection
              label="能收起的分组"
              named
              count={2}
              unread={3}
              collapsed={folded}
              onToggle={() => setFolded((prev) => !prev)}
            >
              <ListRow
                who={
                  <ListAvatar size="line">
                    <AgentPortrait agent={{ name: "写作" }} />
                  </ListAvatar>
                }
                title="长按或右键看操作"
                time="刚刚"
                meta="周报写好了"
                metaTone="new"
                metaEnd={<ListCount quiet count={3} label="3 条未读" />}
                onOpen={() => {}}
                onOpenActions={setActionsAt}
              />
              <ListRow
                from="↳ 首页改版"
                title="从别的对话分出来，正在做"
                working="工作中"
                meta="正在改导航"
                onOpen={() => {}}
              />
              <ListRow
                picture={
                  <ListAvatar plain>
                    <Bot />
                  </ListAvatar>
                }
                title="右边写状态"
                meta="项目经理"
                trailing={<ListState>空闲</ListState>}
                onOpen={() => {}}
              />
            </ListSection>
            <ActionsMenu
              at={actionsAt}
              onClose={() => setActionsAt(null)}
              title="长按或右键看操作"
            >
              <ActionsItem icon={<Pencil />} onSelect={() => {}}>
                重命名
              </ActionsItem>
              <ActionsGroup icon={<FolderInput />} label="移入分组" value={group}>
                {["本周", "以后"].map((name) => (
                  <ActionsItem
                    key={name}
                    icon={<Folder />}
                    checked={name === group}
                    onSelect={() => setGroup(name)}
                  >
                    {name}
                  </ActionsItem>
                ))}
              </ActionsGroup>
              <ActionsDivider />
              <ActionsItem icon={<Trash2 />} destructive onSelect={() => {}}>
                删除
              </ActionsItem>
            </ActionsMenu>
            <ListHost
              title="Acme 的电脑"
              meta="在线 · 2 个智能体在工作"
              figures={["网站开发", "数据分析"].map((name) => (
                <AgentFigure key={name} agent={{ name }} pose="working" />
              ))}
              meters={[
                { label: "处理器", percent: 34 },
                { label: "内存", percent: 61 },
                { label: "磁盘", percent: 94, alert: "磁盘快满了" },
              ]}
              onOpen={() => {}}
            />
            <ListLinks titled label="固定入口">
              <ListLink icon={<Folder />} title="文件" onOpen={() => {}} />
              <ListLink icon={<Table2 />} title="数据" value="3 个在运行" onOpen={() => {}} />
            </ListLinks>
          </ListBody>
        </>
      }
      detail={
        starting ? (
          <>
            <DetailBar>
              <DetailTitle value="新对话" />
            </DetailBar>
            <ComposerStart
              title="今天要做什么？"
              figure={
                <AgentFigure
                  key={to}
                  agent={{ name: to }}
                  className="rounded-t-[22px] rounded-b-none"
                />
              }
              composer={
                <ComposerDock>
                  <ComposerCard>
                    <ComposerTextarea
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      placeholder={`给${to}发消息`}
                    />
                    <ComposerActions className="justify-end">
                      <ComposerSendButton isZh disabled={!draft} onClick={() => setDraft("")} />
                    </ComposerActions>
                  </ComposerCard>
                </ComposerDock>
              }
            >
              <ComposerChoices label="交给谁">
                {["网站开发", "写作", "测试", "设计", "客服", "数据分析"].map((name) => (
                  <ComposerChoice
                    key={name}
                    label={name}
                    picture={
                      <ListAvatar>
                        <AgentPortrait agent={{ name }} />
                      </ListAvatar>
                    }
                    chosen={name === to}
                    onChoose={() => setTo(name)}
                  />
                ))}
              </ComposerChoices>
            </ComposerStart>
          </>
        ) : open && panel ? (
          <DetailPane density={density} onClose={() => setPanel(null)}>
            <DetailBar>
              <DetailTabs
                label="侧面板"
                testId="example-tab"
                items={[
                  { id: "comments", label: "评论", count: 3 },
                  { id: "history", label: "历史" },
                ]}
                value={panel}
                onChange={setPanel}
              />
            </DetailBar>
            <DetailBody>
              <p className="m-0 text-sm leading-relaxed">关闭按钮由 DetailPane 决定。</p>
            </DetailBody>
          </DetailPane>
        ) : open ? (
          <>
            <DetailBar
              actions={
                <>
                  <DetailBarButton primary>保存</DetailBarButton>
                  <DetailBarAction label="去它出自的对话" text="去对话" onClick={() => {}}>
                    <MessageSquare />
                  </DetailBarAction>
                  <DetailBarAction label="评论" onClick={() => setPanel("comments")}>
                    <MessageSquare />
                  </DetailBarAction>
                </>
              }
              menu={
                <DetailBarMenu>
                  <MenuItem variant="destructive" onClick={() => setDeleting(true)}>
                    <Trash2 />
                    <span>删除</span>
                  </MenuItem>
                </DetailBarMenu>
              }
            >
              <DetailTitle
                value={open.title}
                meta="网站开发 · 刚刚"
                picture={
                  <ListAvatar size="sm">
                    <AgentPortrait agent={{ name: "网站开发" }} />
                  </ListAvatar>
                }
                onRename={(title) =>
                  setItems((prev) =>
                    prev.map((item) => (item.id === open.id ? { ...item, title } : item)),
                  )
                }
              />
            </DetailBar>
            <DetailBody className="gap-3">
              <DetailProperties>
                <DetailProperty label="状态">进行中</DetailProperty>
                <DetailProperty label="交给">数据分析</DetailProperty>
                <DetailProperty label="截止">周五</DetailProperty>
                <DetailProperty label="列表" disabled>
                  Acme 网站
                </DetailProperty>
              </DetailProperties>
              <p className="m-0 text-body leading-relaxed">返回、展开、按钮大小都由组件决定。</p>
            </DetailBody>
            <ComposerDock>
              <ComposerCard
                seat={
                  <ComposerSeat
                    figure={
                      <AgentFigure
                        agent={{ name: "数据分析" }}
                        pose={asking ? "asking" : "done"}
                        className="rounded-t-lg rounded-b-none"
                      />
                    }
                  >
                    <span className="font-semibold">{asking ? "问你一件事" : "做完了"}</span>
                  </ComposerSeat>
                }
              >
                {asking ? (
                  <ComposerAsk title="退款要不要算进月报？">
                    <ComposerAskOptions>
                      <ComposerAskOption
                        label="算进去"
                        detail="和财务一致"
                        onChoose={() => setAsking(false)}
                      />
                      <ComposerAskOption
                        label="单独列"
                        detail="渠道之间更好比"
                        onChoose={() => setAsking(false)}
                      />
                    </ComposerAskOptions>
                  </ComposerAsk>
                ) : null}
                <ComposerTextarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="发消息…"
                />
                <ComposerActions className="justify-end">
                  <ComposerSendButton isZh disabled={!draft} onClick={() => setDraft("")} />
                </ComposerActions>
              </ComposerCard>
            </ComposerDock>
            <ConfirmDeleteDialog
              name={open.title}
              open={deleting}
              onClose={() => setDeleting(false)}
              onDelete={() => setItems((prev) => prev.filter((item) => item.id !== open.id))}
            />
          </>
        ) : null
      }
    />
  );
}

/** The desktop's sidebar: folded, or open with the chats in it. */
function ExampleDesktop() {
  const [folded, setFolded] = useState(true);
  const [page, setPage] = useState<"chat" | "doc">("doc");
  return (
    <>
      <AppSidebar
        label="主导航"
        folded={folded}
        onFoldedChange={setFolded}
        account={<Avatar />}
        create={{ label: "新对话", shortcut: "⌘N", onCreate: () => {} }}
        items={[
          { id: "chat", label: "消息", icon: <MessageSquare />, count: 2, countLabel: "2 个对话有新消息" },
          { id: "doc", label: "产出", icon: <FileText /> },
        ]}
        value={page}
        onSelect={setPage}
        glances={
          <div className="flex flex-col items-center gap-[7px] pt-3">
            <SidebarGlance
              label="12 月月报，退款要不要算进月报？"
              asking
              picture={<AgentFigure agent={{ name: "数据分析" }} pose="asking" />}
              onOpen={() => {}}
            />
            <SidebarGlance
              label="首页改版，正在改导航"
              picture={<AgentFigure agent={{ name: "网站开发" }} pose="working" />}
              onOpen={() => {}}
            />
          </div>
        }
        computer={{ name: "Acme 的电脑", online: true }}
        settings={{ label: "设置", current: false, onOpen: () => {} }}
      >
        <ListBody>
          <ListRows>
            <ListRow
              picture={
                <ListAvatar>
                  <AgentPortrait agent={{ name: "网站开发" }} />
                </ListAvatar>
              }
              title="首页改版"
              meta="正在改导航"
              metaTone="live"
              onOpen={() => {}}
            />
          </ListRows>
        </ListBody>
      </AppSidebar>
      <AppSheet>
        <ExamplePage />
      </AppSheet>
    </>
  );
}

function Examples() {
  const [end, setEnd] = useState<keyof typeof FRAMES>(() =>
    window.innerWidth < 680 ? "phone" : window.innerWidth <= 1024 ? "foldable" : "desktop",
  );
  const { width, frame } = FRAMES[end];
  return (
    <main className="flex h-dvh flex-col items-center gap-3 bg-background p-4 font-sans text-foreground">
      <SegmentedControl aria-label="哪一端">
        {(Object.keys(FRAMES) as (keyof typeof FRAMES)[]).map((id) => (
          <SegmentedControlItem key={id} aria-pressed={id === end} onClick={() => setEnd(id)}>
            {FRAMES[id].label}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <div
        className={`flex min-h-0 max-w-full flex-1 overflow-hidden rounded-xl border border-border ${width}`}
      >
        <PageFrameProvider key={end} frame={frame}>
          {end === "desktop" ? <ExampleDesktop /> : <ExamplePage />}
        </PageFrameProvider>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <I18nProvider initialPreference="zh-CN">
    <Examples />
  </I18nProvider>,
);
