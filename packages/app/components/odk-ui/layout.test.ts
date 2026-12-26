import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import {
  DetailBar,
  DetailPanel,
  DetailStep,
  DetailTitle,
  ListBody,
  ListDetailPage,
  ListHeader,
  ListLink,
  ListLinks,
  ListPane,
  ListRow,
  ListRowMenu,
  ListSection,
  ListSectionHeading,
  ListTitleMenu,
  PageFrameProvider,
  type PageFrame,
} from "./layout";

const noop = () => {};
const DESKTOP: PageFrame = { density: "dense", split: true };
const FOLDABLE: PageFrame = {
  density: "touch",
  split: true,
  account: createElement("i", { id: "avatar" }),
  navigation: createElement("nav", { id: "navigation" }),
  listWidthClassName: "w-[400px]",
};
const PHONE: PageFrame = { ...FOLDABLE, split: false, navigation: undefined };

function render(node: ReactNode, frame?: PageFrame) {
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialPreference: "zh-CN",
      children: frame ? createElement(PageFrameProvider, { frame, children: node }) : node,
    }),
  );
}

const page = (over: Partial<Parameters<typeof ListDetailPage>[0]> = {}) =>
  createElement(ListDetailPage, {
    label: "产出",
    placeholder: "选一个",
    onCloseDetail: noop,
    detail: createElement(DetailBar, { children: createElement(DetailTitle, { value: "方案" }) }),
    list: createElement(ListHeader, { testId: "x", title: "产出" }),
    ...over,
  });

describe("ListDetailPage", () => {
  it("shows the detail beside the list, with room to expand and no way back", () => {
    for (const frame of [DESKTOP, FOLDABLE]) {
      const html = render(page(), frame);
      expect(html).toContain('data-testid="page-detail"');
      expect(html).toContain('data-testid="detail-expand"');
      expect(html).not.toContain('data-testid="detail-back"');
    }
  });

  it("needs a way back beside the list when one detail opened another", () => {
    expect(render(page({ alwaysBack: true }), DESKTOP)).toContain('data-testid="detail-back"');
  });

  it("says what to do where the detail will be, and only where there is room for it", () => {
    expect(render(page({ detail: null }), DESKTOP)).toContain("选一个");
    const phone = render(page({ detail: null }), PHONE);
    expect(phone).not.toContain('data-testid="page-detail"');
    expect(phone).not.toContain("选一个");
  });

  it("takes the avatar, the navigation and the list's width from the shell", () => {
    const foldable = render(page(), FOLDABLE);
    expect(foldable).toContain('id="avatar"');
    expect(foldable).toContain('id="navigation"');
    expect(foldable).toContain("w-[400px]");
    const desktop = render(page());
    expect(desktop).toContain("w-[296px]");
    expect(desktop).not.toContain('id="avatar"');
  });
});

describe("ListPane", () => {
  it("is a column with the navigation under it, the whole screen on a phone, and stays while hidden", () => {
    const pane = (hidden: boolean) =>
      createElement(ListPane, { testId: "p", hidden, children: "清单" });
    const beside = render(pane(false), FOLDABLE);
    expect(beside).toContain("w-[400px]");
    expect(beside).toContain('<nav id="navigation"');
    expect(beside).toContain('data-testid="p-resizer"');
    expect(render(pane(true), FOLDABLE)).not.toContain('data-testid="p-resizer"');
    expect(render(pane(false), PHONE)).toContain("flex-1");
    expect(render(pane(false), PHONE)).not.toContain('data-testid="p-resizer"');
    expect(render(pane(true), PHONE)).toMatch(/class="[^"]* hidden[ "][^>]*[^>]*>清单/);
  });
});

describe("DetailPanel", () => {
  it("gives the same bar a close button and a lower height in a side panel", () => {
    const html = render(
      createElement(DetailPanel, {
        density: "dense",
        onClose: noop,
        children: createElement(DetailBar),
      }),
    );
    expect(html).toContain('data-testid="detail-close"');
    expect(html).toContain("h-11");
    expect(html).not.toContain('data-testid="detail-back"');
    expect(html).not.toContain('data-testid="detail-expand"');
  });
});

describe("the list's parts", () => {
  const row = createElement(ListRow, {
    title: "方案",
    meta: "你 · 刚刚",
    active: true,
    onOpen: noop,
  });

  it("marks the open row only where it is shown beside the list", () => {
    expect(render(row, DESKTOP)).toContain('aria-current="true"');
    expect(render(row, PHONE)).not.toContain("aria-current");
  });

  it("shows a row's actions as a button of its own on the desktop, and by a long press on touch", () => {
    const withActions = createElement(ListRow, {
      testId: "r",
      title: "方案",
      onOpen: noop,
      onOpenActions: noop,
    });
    expect(render(withActions, DESKTOP)).toContain('data-testid="r-more"');
    expect(render(withActions, FOLDABLE)).not.toContain('data-testid="r-more"');
    expect(render(withActions, PHONE)).not.toContain('data-testid="r-more"');
  });

  it("keeps the unread count of a folded group in sight", () => {
    const group = (collapsed: boolean) =>
      render(
        createElement(ListSection, {
          testId: "g",
          label: "重点",
          named: true,
          count: 1,
          unread: 4,
          collapsed,
          onToggle: noop,
          children: createElement(ListRow, { title: "方案", onOpen: noop }),
        }),
      );
    expect(group(true)).toContain(">4<");
    expect(group(true)).not.toContain("方案");
    expect(group(false)).toContain("方案");
    expect(group(false)).not.toContain(">4<");
  });

  it("folds a group only when it can be", () => {
    const plain = render(
      createElement(ListBody, { children: createElement(ListSectionHeading, { label: "今天" }) }),
    );
    expect(plain).toContain("<h3");
    expect(plain).not.toContain("aria-expanded");
    const folding = render(
      createElement(ListSectionHeading, {
        label: "已完成",
        count: 3,
        collapsed: true,
        onToggle: noop,
      }),
    );
    expect(folding).toContain('aria-expanded="false"');
    expect(folding).toContain(">3<");
  });
});

describe("DetailStep", () => {
  it("gives what was opened within a detail a way back on every screen", () => {
    const step = page({
      detail: createElement(DetailStep, {
        onBack: noop,
        children: createElement(DetailBar, {
          children: createElement(DetailTitle, { value: "终端" }),
        }),
      }),
    });
    for (const frame of [DESKTOP, FOLDABLE]) {
      const html = render(step, frame);
      expect(html).toContain('data-testid="detail-back"');
      expect(html).toContain('data-testid="detail-expand"');
    }
  });
});

describe("ListLinks", () => {
  const links = createElement(ListLinks, {
    label: "电脑",
    children: createElement(ListLink, {
      icon: createElement("svg"),
      title: "终端",
      value: "2 个在运行",
      active: true,
      onOpen: noop,
    }),
  });

  it("marks the open one beside the detail, and points onwards on a phone", () => {
    expect(render(links, DESKTOP)).toContain('aria-current="true"');
    expect(render(links, DESKTOP)).not.toContain("lucide-chevron-right");
    expect(render(links, PHONE)).not.toContain("aria-current");
    expect(render(links, PHONE)).toContain("lucide-chevron-right");
  });
});

describe("ListTitleMenu", () => {
  it("is only a name while there is nothing to choose from", () => {
    const menu = (children?: ReactNode) =>
      render(
        createElement(ListTitleMenu, { label: "切换电脑", title: "Mac mini", children }),
        PHONE,
      );
    expect(menu()).toContain("<h2");
    expect(menu()).not.toContain("aria-haspopup");
    expect(menu(createElement("i"))).toContain("aria-haspopup");
  });
});

describe("ListRowMenu", () => {
  const row = (choices?: ReactNode) =>
    render(
      createElement(ListRow, {
        title: "补上快捷键说明",
        meta: "ACM-3",
        metaEnd: { label: "昨天", tone: "danger" },
        ended: true,
        control: createElement(ListRowMenu, {
          label: "状态：已完成",
          icon: createElement("svg"),
          children: choices,
        }),
        onOpen: noop,
      }),
      PHONE,
    );

  it("is a button of its own beside the row's, or only a picture", () => {
    expect(row(createElement("i")).match(/<button/g)).toHaveLength(2);
    expect(row().match(/<button/g)).toHaveLength(1);
    expect(row()).toContain('role="img"');
  });

  it("strikes through what has ended and marks what is late", () => {
    expect(row()).toContain("line-through");
    expect(row()).toMatch(/text-danger[^>]*>昨天/);
  });
});

describe("ListHeader search controls", () => {
  it("renders inline clear button and Cancel action when a search query is active", () => {
    const html = render(
      createElement(ListHeader, {
        testId: "messages",
        title: "消息",
        search: {
          label: "搜索对话、智能体",
          query: "自动回复",
          onQueryChange: noop,
        },
      }),
      PHONE,
    );
    expect(html).toContain('data-testid="messages-search"');
    expect(html).toContain('data-testid="messages-search-clear"');
    expect(html).toContain('data-testid="messages-search-cancel"');
    expect(html).toContain("取消");
  });

  it("hides the search field and clear controls when closed with empty query", () => {
    const html = render(
      createElement(ListHeader, {
        testId: "messages",
        title: "消息",
        search: {
          label: "搜索对话、智能体",
          query: "",
          onQueryChange: noop,
        },
      }),
      PHONE,
    );
    expect(html).not.toContain('data-testid="messages-search-clear"');
    expect(html).not.toContain('data-testid="messages-search-cancel"');
  });
});
