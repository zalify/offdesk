import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Briefcase,
  Building2,
  Cloud,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  Sparkles,
} from "lucide-react";
import type { LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import type { CloudTeamMember } from "@/lib/cloudClient";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  filterAgentsByUnifiedScope,
  type UnifiedSpace,
} from "@/lib/unifiedSpaces";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsList,
  TabsTab,
  UnstyledAction,
} from "@/components/odk-ui";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export const PIXEL_OFFICE_ALL_SPACE_ID = "__all__";
export const PIXEL_OFFICE_UNASSIGNED_SPACE_ID = "__unassigned__";

const SPACE_COLOR_PRESETS = [
  "#2563eb",
  "#059669",
  "#7c3aed",
  "#d97706",
  "#e11d48",
  "#0891b2",
] as const;

export interface PixelOfficeAgentCounts {
  working: number;
  waiting: number;
  idle: number;
  offline: number;
  total: number;
}

export interface PixelAgentSeat {
  deskX: number;
  deskY: number;
  agentX: number;
  agentY: number;
  inLounge: boolean;
}

const SHIRT_PALETTE = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#0ea5e9",
  "#14b8a6",
  "#f97316",
] as const;

const HAIR_PALETTE = [
  "#1f2937",
  "#78350f",
  "#111827",
  "#312e81",
  "#4c1d95",
  "#374151",
] as const;

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function filterAgentsBySpace(
  agents: readonly PrecisionAgentMember[],
  spaceId: string,
): PrecisionAgentMember[] {
  if (!spaceId || spaceId === PIXEL_OFFICE_ALL_SPACE_ID) {
    return [...agents];
  }
  if (spaceId === PIXEL_OFFICE_UNASSIGNED_SPACE_ID) {
    return agents.filter((a) => !a.spaceId);
  }
  return agents.filter((a) => a.spaceId === spaceId);
}

export function computeOfficeAgentCounts(
  agents: readonly PrecisionAgentMember[],
): PixelOfficeAgentCounts {
  let working = 0;
  let waiting = 0;
  let idle = 0;
  let offline = 0;
  for (const agent of agents) {
    if (agent.status === "working") working += 1;
    else if (agent.status === "waiting") waiting += 1;
    else if (agent.status === "offline") offline += 1;
    else idle += 1;
  }
  return { working, waiting, idle, offline, total: agents.length };
}

/**
 * Deterministic 2D pixel office seat assignment on a 384×240 logical pixel grid
 * (rendered at 3× HiDPI = 1152×720 for razor-sharp pixel art & crisp text).
 * Working & waiting agents sit at desks; idle & offline agents chill in the lounge.
 */
export function computePixelAgentSeat(
  index: number,
  status: PrecisionAgentMember["status"],
): PixelAgentSeat {
  const cols = 3;
  const col = index % cols;
  const row = Math.floor(index / cols) % 2;
  const deskX = 24 + col * 78;
  const deskY = 78 + row * 78;
  const inLounge = status === "idle" || status === "offline";
  const loungeCol = index % 2;
  const loungeRow = Math.floor(index / 2) % 3;
  const loungeX = 278 + loungeCol * 38;
  const loungeY = 144 + loungeRow * 28;
  return {
    deskX,
    deskY,
    agentX: inLounge ? loungeX : deskX + 20,
    agentY: inLounge ? loungeY : deskY + 18,
    inLounge,
  };
}

export interface PrecisionPixelOfficeProps {
  agents: readonly PrecisionAgentMember[];
  spaces?: readonly SpaceInfo[];
  /** Unified local + Offdesk Cloud spaces (takes precedence over raw `spaces` when provided). */
  unifiedSpaces?: readonly UnifiedSpace[];
  /** Top-level Org display name (e.g. "Zalify" from Better Auth Org, or user-customized HQ name). */
  orgName?: string;
  onRenameOrg?: (nextName: string) => void;
  threads?: readonly LocalAgentTaskRecord[];
  selectedSpaceId?: string;
  onSelectSpace?: (spaceId: string) => void;
  onCreateSpace?: (input: { name: string; color?: string }) => Promise<SpaceInfo | void>;
  onMoveAgentToSpace?: (agentId: string, spaceId: string | null) => Promise<void>;
  cloudSignedIn?: boolean;
  onPromoteSpaceToCloud?: (space: UnifiedSpace) => Promise<void>;
  cloudTeamMembers?: readonly CloudTeamMember[];
  onOpenAgentWorkspace: (agent: PrecisionAgentMember) => void;
  onOpenAgentChat: (agent: PrecisionAgentMember) => void;
  onNewAgent?: () => void;
  onNewTask?: () => void;
  className?: string;
}

const LOGICAL_WIDTH = 384;
const LOGICAL_HEIGHT = 240;
/** 3× HiDPI scale: keeps 3×3 pixel art crisp while rendering native-sharp Chinese/English text. */
const PIXEL_SCALE = 3;
const CANVAS_WIDTH = LOGICAL_WIDTH * PIXEL_SCALE;
const CANVAS_HEIGHT = LOGICAL_HEIGHT * PIXEL_SCALE;

function statusBadgeVariant(
  status: PrecisionAgentMember["status"],
): "success" | "warning" | "secondary" | "outline" {
  switch (status) {
    case "working":
      return "success";
    case "waiting":
      return "warning";
    case "offline":
      return "outline";
    case "idle":
    default:
      return "secondary";
  }
}

function statusLabel(
  status: PrecisionAgentMember["status"],
  isZh: boolean,
): string {
  switch (status) {
    case "working":
      return isZh ? "工作中" : "Working";
    case "waiting":
      return isZh ? "等你确认" : "Needs you";
    case "offline":
      return isZh ? "离线" : "Offline";
    case "idle":
    default:
      return isZh ? "空闲中" : "Idle";
  }
}

export function PrecisionPixelOffice({
  agents,
  spaces = [],
  unifiedSpaces,
  orgName,
  onRenameOrg,
  threads = [],
  selectedSpaceId: controlledSpaceId,
  onSelectSpace,
  onCreateSpace,
  onMoveAgentToSpace,
  cloudSignedIn = false,
  onPromoteSpaceToCloud,
  cloudTeamMembers = [],
  onOpenAgentWorkspace,
  onOpenAgentChat,
  onNewAgent,
  onNewTask,
  className,
}: PrecisionPixelOfficeProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const resolvedOrgName = orgName?.trim() || (isZh ? "我的总部" : "My HQ");

  const resolvedSpaces = useMemo<UnifiedSpace[]>(() => {
    if (unifiedSpaces && unifiedSpaces.length > 0) return [...unifiedSpaces];
    return spaces.map((s) => ({
      id: s.id,
      name: s.name,
      kind: "local" as const,
      color: s.color || "#2563eb",
      localSpaceId: s.id,
      cloudListId: null,
      cloudListKey: null,
      orgId: null,
      orgName: null,
      orgSlug: null,
      openTaskCount: 0,
    }));
  }, [spaces, unifiedSpaces]);

  const [renameOrgOpen, setRenameOrgOpen] = useState(false);
  const [orgNameDraft, setOrgNameDraft] = useState(resolvedOrgName);

  const [internalSpaceId, setInternalSpaceId] = useState<string>(
    PIXEL_OFFICE_ALL_SPACE_ID,
  );
  const activeSpaceId = controlledSpaceId ?? internalSpaceId;
  const handleSelectSpace = (next: string) => {
    if (controlledSpaceId === undefined) {
      setInternalSpaceId(next);
    }
    onSelectSpace?.(next);
  };

  // New Office Space dialog state
  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState("");
  const [newSpaceColor, setNewSpaceColor] = useState<string>(
    SPACE_COLOR_PRESETS[0],
  );
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [spaceError, setSpaceError] = useState<string | null>(null);

  // Move agent to Space state
  const [movingAgentId, setMovingAgentId] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [promotingSpaceId, setPromotingSpaceId] = useState<string | null>(null);
  const [promoteNotice, setPromoteNotice] = useState<{
    tone: "error" | "success";
    text: string;
  } | null>(null);

  useEffect(() => {
    setPromoteNotice(null);
  }, [activeSpaceId]);

  const visibleAgents = useMemo(
    () => filterAgentsByUnifiedScope(agents, activeSpaceId, resolvedSpaces),
    [activeSpaceId, agents, resolvedSpaces],
  );

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(
    () => visibleAgents[0]?.id ?? null,
  );

  useEffect(() => {
    if (visibleAgents.length === 0) {
      setSelectedAgentId(null);
      return;
    }
    if (!visibleAgents.some((a) => a.id === selectedAgentId)) {
      setSelectedAgentId(visibleAgents[0].id);
    }
  }, [selectedAgentId, visibleAgents]);

  const selectedAgent = useMemo(
    () =>
      visibleAgents.find((a) => a.id === selectedAgentId) ??
      visibleAgents[0] ??
      null,
    [selectedAgentId, visibleAgents],
  );

  const counts = useMemo(
    () => computeOfficeAgentCounts(visibleAgents),
    [visibleAgents],
  );

  const hasUnassigned = useMemo(
    () => resolvedSpaces.length > 0 && agents.some((a) => !a.spaceId),
    [agents, resolvedSpaces.length],
  );

  const activeSpaceObj = useMemo(
    () => resolvedSpaces.find((s) => s.id === activeSpaceId) ?? null,
    [activeSpaceId, resolvedSpaces],
  );

  const spaceNameById = useMemo(() => {
    const map = new Map<string, UnifiedSpace>();
    for (const s of resolvedSpaces) {
      map.set(s.id, s);
      if (s.localSpaceId) map.set(s.localSpaceId, s);
      if (s.cloudListId) map.set(s.cloudListId, s);
    }
    return map;
  }, [resolvedSpaces]);

  const threadById = useMemo(() => {
    const map = new Map<string, LocalAgentTaskRecord>();
    for (const rec of threads) map.set(rec.id, rec);
    return map;
  }, [threads]);

  const selectedAgentActiveThread = useMemo(() => {
    if (!selectedAgent) return null;
    const ids = selectedAgent.sessionIds ?? [selectedAgent.terminalId];
    for (const id of ids) {
      const st = selectedAgent.sessionStatuses?.[id];
      if (st === "waiting" || st === "working") {
        const matched = threadById.get(id);
        if (matched) return matched;
      }
    }
    return (
      threadById.get(selectedAgent.terminalId) ??
      ids.map((id) => threadById.get(id)).find(Boolean) ??
      null
    );
  }, [selectedAgent, threadById]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const visibleAgentsRef = useRef(visibleAgents);
  visibleAgentsRef.current = visibleAgents;
  const selectedIdRef = useRef<string | null>(selectedAgent?.id ?? null);
  selectedIdRef.current = selectedAgent?.id ?? null;

  const wallSignText = useMemo(() => {
    if (activeSpaceObj) return activeSpaceObj.name.toUpperCase().slice(0, 14);
    if (activeSpaceId === PIXEL_OFFICE_UNASSIGNED_SPACE_ID) {
      return isZh ? "未分组空间" : "UNASSIGNED";
    }
    return `${resolvedOrgName.toUpperCase().slice(0, 11)} HQ`;
  }, [activeSpaceId, activeSpaceObj, isZh, resolvedOrgName]);

  const wallAccentColor = activeSpaceObj?.color || "#2563eb";

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let tick = 0;
    const S = PIXEL_SCALE;

    const px = (x: number, y: number, w: number, h: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(
        Math.round(x * S),
        Math.round(y * S),
        Math.round(w * S),
        Math.round(h * S),
      );
    };

    const drawRoundedPill = (
      cx: number,
      cy: number,
      w: number,
      h: number,
      r: number,
      fill: string,
      stroke?: string,
    ) => {
      const x = cx - w / 2;
      const y = cy;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    };

    const drawDesk = (x: number, y: number, active: boolean, frame: number) => {
      px(x - 2, y + 18, 56, 5, "rgba(0,0,0,0.28)");
      px(x, y, 52, 18, "#8c6239");
      px(x + 1, y + 1, 50, 14, "#a67c52");
      px(x + 2, y + 18, 4, 4, "#5c3d22");
      px(x + 46, y + 18, 4, 4, "#5c3d22");
      px(x + 14, y - 10, 24, 15, "#111827");
      px(x + 16, y - 8, 20, 11, active ? "#0f172a" : "#1e293b");
      px(x + 24, y + 5, 4, 3, "#374151");
      if (active) {
        const shift = frame % 3;
        px(x + 18, y - 6, 10 + shift * 2, 2, "#38bdf8");
        px(x + 18, y - 3, 14 - shift * 2, 2, "#4ade80");
        px(x + 18, y, 8 + shift, 2, "#a78bfa");
      } else {
        px(x + 23, y - 3, 6, 2, "#475569");
      }
      px(x + 18, y + 9, 16, 4, "#334155");
    };

    const drawPlant = (x: number, y: number) => {
      px(x + 3, y + 12, 10, 8, "#b45309");
      px(x + 2, y + 10, 12, 3, "#d97706");
      px(x + 4, y + 2, 8, 8, "#15803d");
      px(x + 2, y + 5, 12, 5, "#22c55e");
      px(x + 6, y, 4, 4, "#4ade80");
    };

    const drawLounge = (frame: number) => {
      px(264, 118, 108, 106, "#3b354a");
      px(268, 122, 100, 98, "#473f59");
      px(274, 92, 88, 16, "#5c3d22");
      px(276, 94, 84, 10, "#7c5330");
      px(284, 80, 14, 14, "#374151");
      px(286, 82, 10, 6, "#111827");
      px(288, 89, 6, 4, "#f8fafc");
      const sOff = frame % 2;
      px(290, 76 - sOff, 2, 2, "rgba(255,255,255,0.55)");
      px(293, 73 - sOff, 2, 2, "rgba(255,255,255,0.35)");
      px(348, 132, 16, 52, "#6d28d9");
      px(351, 136, 10, 44, "#8b5cf6");

      // Crisp HiDPI lounge header label (top-left of rug, never collides with agents)
      ctx.font = "600 16px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillStyle = "rgba(226, 232, 240, 0.58)";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText("LOUNGE · IDLE", 274 * S, 125 * S);
    };

    const drawAgent = (
      agent: PrecisionAgentMember,
      seat: PixelAgentSeat,
      isSelected: boolean,
      frame: number,
    ) => {
      const x = seat.agentX;
      const y = seat.agentY;
      const h = hashString(agent.id || agent.name);
      const shirt =
        agent.status === "offline"
          ? "#64748b"
          : SHIRT_PALETTE[h % SHIRT_PALETTE.length];
      const hair = HAIR_PALETTE[(h >> 3) % HAIR_PALETTE.length];
      const bob =
        agent.status === "working"
          ? frame % 2
          : frame % 4 === 0
            ? 1
            : 0;

      if (isSelected) {
        px(x - 4, y + 12, 20, 8, "rgba(59,130,246,0.35)");
        ctx.strokeStyle = "#60a5fa";
        ctx.lineWidth = 2.5;
        ctx.strokeRect((x - 4.5) * S, (y - 14.5) * S, 21 * S, 34 * S);
      }

      px(x + 1, y + 14, 10, 3, "rgba(0,0,0,0.35)");
      px(x + 2, y + 10, 3, 5, "#1e293b");
      px(x + 7, y + 10, 3, 5, "#1e293b");
      px(x + 1, y + 3 + bob, 10, 8, shirt);

      if (agent.status === "working") {
        const armShift = frame % 2 === 0 ? -1 : 1;
        px(x - 1, y + 4 + armShift, 2, 4, "#fcd5b5");
        px(x + 11, y + 4 - armShift, 2, 4, "#fcd5b5");
      } else if (agent.status === "waiting") {
        px(x + 11, y - 2 + bob, 2, 6, "#fcd5b5");
        px(x - 1, y + 5 + bob, 2, 4, "#fcd5b5");
      } else {
        px(x - 1, y + 5 + bob, 2, 4, "#fcd5b5");
        px(x + 11, y + 5 + bob, 2, 4, "#fcd5b5");
        if (agent.status === "idle") {
          px(x + 12, y + 6 + bob, 3, 4, "#ffffff");
        }
      }

      px(x + 2, y - 6 + bob, 8, 8, "#fcd5b5");
      px(x + 1, y - 8 + bob, 10, 3, hair);
      px(x + 1, y - 6 + bob, 2, 3, hair);
      px(x + 3, y - 3 + bob, 2, 2, "#111827");
      px(x + 7, y - 3 + bob, 2, 2, "#111827");

      // Status bubble above head
      const by = y - 21 + (frame % 2);
      if (agent.status === "working") {
        px(x - 1, by, 14, 9, "#16a34a");
        px(x, by + 1, 12, 7, "#dcfce7");
        const dotIdx = frame % 3;
        px(x + 2, by + 4, 2, 2, dotIdx === 0 ? "#15803d" : "#86efac");
        px(x + 5, by + 4, 2, 2, dotIdx === 1 ? "#15803d" : "#86efac");
        px(x + 8, by + 4, 2, 2, dotIdx === 2 ? "#15803d" : "#86efac");
      } else if (agent.status === "waiting") {
        px(x + 1, by - 1, 10, 10, "#d97706");
        px(x + 2, by, 8, 8, "#fef3c7");
        px(x + 5, by + 1, 2, 4, "#b45309");
        px(x + 5, by + 6, 2, 1, "#b45309");
      } else if (agent.status === "idle") {
        drawRoundedPill(
          (x + 6) * S,
          by * S,
          36,
          22,
          6,
          "#f1f5f9",
          "#64748b",
        );
        ctx.font = "700 14px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillStyle = "#334155";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("zZ", (x + 6) * S, by * S + 11.5);
      }

      // Crisp HiDPI nameplate pill (native text resolution — crystal clear!)
      const label = agent.name.slice(0, 10);
      ctx.font =
        '600 18px -apple-system, BlinkMacSystemFont, "PingFang SC", "Inter", sans-serif';
      const tw = ctx.measureText(label).width;
      const pillW = Math.max(48, tw + 18);
      const pillH = 26;
      const centerX = (x + 6) * S;
      const pillY = (y + 18) * S;
      drawRoundedPill(
        centerX,
        pillY,
        pillW,
        pillH,
        7,
        isSelected ? "rgba(30, 58, 138, 0.94)" : "rgba(15, 23, 42, 0.88)",
        isSelected ? "#60a5fa" : "rgba(148, 163, 184, 0.35)",
      );
      ctx.fillStyle = isSelected ? "#e0f2fe" : "#f8fafc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, centerX, pillY + pillH / 2 + 0.5);
    };

    const renderFrame = () => {
      const frame = Math.floor(tick / 18);
      const currentAgents = visibleAgentsRef.current;

      ctx.imageSmoothingEnabled = false;

      px(0, 0, LOGICAL_WIDTH, 44, "#1f2636");
      px(0, 42, LOGICAL_WIDTH, 3, "#111827");

      for (let ty = 45; ty < LOGICAL_HEIGHT; ty += 16) {
        for (let tx = 0; tx < LOGICAL_WIDTH; tx += 16) {
          const alt = (tx / 16 + Math.floor(ty / 16)) % 2 === 0;
          px(tx, ty, 16, 16, alt ? "#30394d" : "#2b3447");
        }
      }

      // Wall sign with crisp HiDPI title
      px(14, 10, 104, 22, "#111827");
      px(16, 12, 100, 18, wallAccentColor);
      ctx.font =
        '700 22px ui-monospace, SFMono-Regular, Menlo, "PingFang SC", monospace';
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(wallSignText, 22 * S, 21 * S);

      // Window
      px(130, 8, 64, 24, "#0f172a");
      px(133, 11, 27, 18, "#38bdf8");
      px(164, 11, 27, 18, "#38bdf8");
      px(136, 14, 10, 3, "rgba(255,255,255,0.45)");
      px(168, 14, 8, 3, "rgba(255,255,255,0.45)");

      // Whiteboard
      px(210, 8, 56, 26, "#cbd5e1");
      px(212, 10, 52, 22, "#f8fafc");
      px(216, 13, 8, 7, "#fde047");
      px(227, 13, 8, 7, "#93c5fd");
      px(238, 13, 8, 7, "#86efac");
      px(216, 23, 28, 2, "#94a3b8");

      drawPlant(6, 48);
      drawPlant(244, 48);
      drawLounge(frame);

      const deskCount = Math.max(4, Math.min(6, currentAgents.length));
      for (let i = 0; i < deskCount; i += 1) {
        const agent = currentAgents[i];
        const seat = computePixelAgentSeat(i, agent?.status ?? "idle");
        const deskActive = Boolean(
          agent && (agent.status === "working" || agent.status === "waiting"),
        );
        drawDesk(seat.deskX, seat.deskY, deskActive, frame);
      }

      currentAgents.forEach((agent, idx) => {
        const seat = computePixelAgentSeat(idx, agent.status);
        drawAgent(agent, seat, agent.id === selectedIdRef.current, frame);
      });

      tick += 1;
      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [wallAccentColor, wallSignText]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * LOGICAL_WIDTH;
    const my = ((e.clientY - rect.top) / rect.height) * LOGICAL_HEIGHT;
    for (let i = 0; i < visibleAgents.length; i += 1) {
      const agent = visibleAgents[i];
      const seat = computePixelAgentSeat(i, agent.status);
      if (
        mx >= seat.agentX - 12 &&
        mx <= seat.agentX + 26 &&
        my >= seat.agentY - 24 &&
        my <= seat.agentY + 28
      ) {
        setSelectedAgentId(agent.id);
        return;
      }
    }
  };

  const handleCreateSpaceSubmit = async () => {
    const trimmed = newSpaceName.trim();
    if (!trimmed || !onCreateSpace || creatingSpace) return;
    setCreatingSpace(true);
    setSpaceError(null);
    try {
      const created = await onCreateSpace({
        name: trimmed,
        color: newSpaceColor,
      });
      setNewSpaceName("");
      setNewSpaceOpen(false);
      if (created && typeof created === "object" && "id" in created) {
        handleSelectSpace(created.id);
      }
    } catch (err) {
      setSpaceError(
        err instanceof Error
          ? err.message
          : isZh
            ? "创建空间失败，请重试"
            : "Failed to create Space",
      );
    } finally {
      setCreatingSpace(false);
    }
  };

  const handleMoveSpaceChange = async (nextVal: string | null) => {
    if (!selectedAgent || !onMoveAgentToSpace || !nextVal) return;
    const targetSpaceId =
      nextVal === PIXEL_OFFICE_UNASSIGNED_SPACE_ID ? null : nextVal;
    if ((selectedAgent.spaceId ?? null) === targetSpaceId) return;
    setMovingAgentId(selectedAgent.id);
    setMoveError(null);
    try {
      await onMoveAgentToSpace(selectedAgent.id, targetSpaceId);
    } catch (err) {
      setMoveError(
        err instanceof Error
          ? err.message
          : isZh
            ? "移动智能体失败，请重试"
            : "Failed to move agent",
      );
    } finally {
      setMovingAgentId(null);
    }
  };

  return (
    <section
      className={cn(
        "flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background-secondary",
        className,
      )}
      data-testid="precision-pixel-office"
      aria-label={isZh ? "像素空间" : "Pixel Space"}
    >
      {/* Top Coss UI Tabs Space Switcher + Live Status Summary */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-outline bg-surface px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Tabs
            value={activeSpaceId}
            onValueChange={(val) => {
              if (typeof val === "string") handleSelectSpace(val);
            }}
            className="min-w-0 max-w-full overflow-x-auto"
          >
            <TabsList size="sm" className="w-max">
              <TabsTab
                value={PIXEL_OFFICE_ALL_SPACE_ID}
                data-testid="pixel-office-space-all"
              >
                <span className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-foreground text-[10px] font-bold text-background">
                  {(resolvedOrgName[0] ?? "O").toUpperCase()}
                </span>
                <span>{resolvedOrgName}</span>
                <Badge variant="secondary" size="sm">
                  {agents.length}
                </Badge>
              </TabsTab>
              {resolvedSpaces.map((space) => {
                const count = filterAgentsByUnifiedScope(
                  agents,
                  space.id,
                  resolvedSpaces,
                ).length;
                return (
                  <TabsTab
                    key={space.id}
                    value={space.id}
                    data-testid={`pixel-office-space-${space.id}`}
                  >
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: space.color || "#2563eb" }}
                    />
                    <span>{space.name}</span>
                    {space.kind === "cloud" ? (
                      <Cloud size={11} className="shrink-0 text-brand" />
                    ) : null}
                    <Badge variant="secondary" size="sm">
                      {count}
                    </Badge>
                  </TabsTab>
                );
              })}
              {hasUnassigned ? (
                <TabsTab
                  value={PIXEL_OFFICE_UNASSIGNED_SPACE_ID}
                  data-testid="pixel-office-space-unassigned"
                >
                  <span>{isZh ? "未分组" : "Unassigned"}</span>
                  <Badge variant="secondary" size="sm">
                    {agents.filter((a) => !a.spaceId).length}
                  </Badge>
                </TabsTab>
              ) : null}
            </TabsList>
          </Tabs>

          {onRenameOrg ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setOrgNameDraft(resolvedOrgName);
                setRenameOrgOpen(true);
              }}
              title={isZh ? "自定义组织/总部名称" : "Rename Org"}
              data-testid="pixel-office-rename-org"
            >
              <Pencil size={11} strokeWidth={1.9} />
            </Button>
          ) : null}

          {onCreateSpace ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                setSpaceError(null);
                setNewSpaceOpen(true);
              }}
              data-testid="pixel-office-new-space"
            >
              <Building2 size={12} strokeWidth={1.9} />
              <span>{isZh ? "新建空间" : "New Space"}</span>
            </Button>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Badge variant="success" size="sm">
            {isZh ? `${counts.working} 工作中` : `${counts.working} working`}
          </Badge>
          {counts.waiting > 0 ? (
            <Badge variant="warning" size="sm">
              {isZh ? `${counts.waiting} 等确认` : `${counts.waiting} waiting`}
            </Badge>
          ) : null}
          <Badge variant="secondary" size="sm">
            {isZh ? `${counts.idle} 空闲` : `${counts.idle} idle`}
          </Badge>
          {activeSpaceObj &&
          activeSpaceObj.kind === "local" &&
          cloudSignedIn &&
          onPromoteSpaceToCloud ? (
            <Button
              variant="outline"
              size="xs"
              disabled={promotingSpaceId === activeSpaceObj.id}
              onClick={async () => {
                setPromotingSpaceId(activeSpaceObj.id);
                setPromoteNotice(null);
                try {
                  await onPromoteSpaceToCloud(activeSpaceObj);
                  setPromoteNotice({
                    tone: "success",
                    text: isZh
                      ? `「${activeSpaceObj.name}」已升级为云端空间`
                      : `"${activeSpaceObj.name}" synced to Cloud Space`,
                  });
                } catch (err) {
                  setPromoteNotice({
                    tone: "error",
                    text:
                      err instanceof Error
                        ? err.message
                        : isZh
                          ? "升级为云端空间失败，请稍后重试"
                          : "Failed to sync Space to Cloud",
                  });
                } finally {
                  setPromotingSpaceId(null);
                }
              }}
              data-testid="pixel-office-promote-cloud-space"
            >
              {promotingSpaceId === activeSpaceObj.id ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Cloud size={12} strokeWidth={1.9} />
              )}
              <span>{isZh ? "升级为云端空间" : "Sync to Cloud"}</span>
            </Button>
          ) : null}

          {onNewAgent ? (
            <Button
              variant="outline"
              size="xs"
              onClick={onNewAgent}
              data-testid="pixel-office-new-agent"
            >
              <Plus size={12} strokeWidth={2} />
              <span>{isZh ? "新建智能体" : "New Agent"}</span>
            </Button>
          ) : null}
        </div>
      </header>

      {promoteNotice ? (
        <div className="shrink-0 px-3.5 pt-2.5">
          <Alert
            variant={promoteNotice.tone === "error" ? "error" : "success"}
            className="flex items-center justify-between gap-3 py-2"
          >
            <AlertDescription className="text-xs">
              {promoteNotice.text}
            </AlertDescription>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setPromoteNotice(null)}
            >
              {isZh ? "知道了" : "Dismiss"}
            </Button>
          </Alert>
        </div>
      ) : null}

      {/* Main Content: 2D Pixel Office Canvas + Right Inspector */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3.5 overflow-y-auto p-3.5 lg:grid-cols-[minmax(0,1fr)_316px] lg:overflow-hidden">
        {/* Left: Pixel Verse Stage */}
        <CardFrame className="flex min-h-[280px] flex-col overflow-hidden">
          <CardPanel className="flex min-h-0 flex-1 flex-col overflow-hidden p-0">
            <div className="flex shrink-0 items-center justify-between border-b border-border-outline bg-surface px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Sparkles size={14} className="shrink-0 text-brand" />
                <span className="text-[13px] font-semibold text-foreground">
                  {activeSpaceObj
                    ? isZh
                      ? `${resolvedOrgName} · ${activeSpaceObj.name}`
                      : `${resolvedOrgName} · ${activeSpaceObj.name}`
                    : isZh
                      ? `${resolvedOrgName} · 像素空间`
                      : `${resolvedOrgName} · Pixel Space`}
                </span>
              </div>
              <span className="text-xs text-foreground-muted">
                {isZh
                  ? "点击像素小人查看实时状态"
                  : "Click a pixel agent to inspect status"}
              </span>
            </div>
            <div className="relative flex min-h-0 flex-1 items-center justify-center bg-[#1b2230] p-3">
              <canvas
                ref={canvasRef}
                width={CANVAS_WIDTH}
                height={CANVAS_HEIGHT}
                onClick={handleCanvasClick}
                data-testid="pixel-office-canvas"
                className="max-h-full max-w-full cursor-pointer rounded-lg shadow-lg"
                style={{
                  aspectRatio: `${LOGICAL_WIDTH} / ${LOGICAL_HEIGHT}`,
                  width: "100%",
                }}
              />
            </div>
          </CardPanel>
        </CardFrame>

        {/* Right: Selected Agent Inspector & Space Roster */}
        <CardFrame className="flex min-h-0 flex-col overflow-hidden">
          <CardPanel className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-3.5">
            {selectedAgent ? (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[15px] font-semibold text-foreground">
                        {selectedAgent.name}
                      </span>
                      {selectedAgent.handle ? (
                        <span className="truncate font-mono text-xs text-foreground-muted">
                          @{selectedAgent.handle}
                        </span>
                      ) : null}
                    </div>
                    {selectedAgent.role ? (
                      <p className="mt-0.5 line-clamp-2 text-xs text-foreground-secondary">
                        {selectedAgent.role}
                      </p>
                    ) : null}
                  </div>
                  <Badge
                    variant={statusBadgeVariant(selectedAgent.status)}
                    size="sm"
                    className="shrink-0"
                  >
                    {statusLabel(selectedAgent.status, isZh)}
                  </Badge>
                </div>

                {/* Space & Session Metadata */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedAgent.spaceId &&
                  spaceNameById.get(selectedAgent.spaceId) ? (
                    <Badge variant="outline" size="sm">
                      {spaceNameById.get(selectedAgent.spaceId)?.name}
                    </Badge>
                  ) : null}
                  {selectedAgent.engine ? (
                    <Badge variant="mono" size="sm">
                      {selectedAgent.engine}
                    </Badge>
                  ) : null}
                  <Badge variant="secondary" size="sm">
                    {isZh
                      ? `${selectedAgent.sessionIds?.length ?? 1} 个会话`
                      : `${selectedAgent.sessionIds?.length ?? 1} sessions`}
                  </Badge>
                </div>

                {/* Move Agent to another Office Space */}
                {onMoveAgentToSpace ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-xs font-medium text-foreground-muted">
                      <span>{isZh ? "所属空间" : "Space"}</span>
                      {movingAgentId === selectedAgent.id ? (
                        <Loader2 size={12} className="animate-spin text-brand" />
                      ) : null}
                    </div>
                    {(() => {
                      const unassignedLabel = isZh
                        ? "默认空间（未分组）"
                        : "Default Space (Unassigned)";
                      const moveSpaceItems: Record<string, string> = {
                        [PIXEL_OFFICE_UNASSIGNED_SPACE_ID]: unassignedLabel,
                      };
                      for (const space of resolvedSpaces) {
                        moveSpaceItems[space.id] =
                          space.kind === "cloud"
                            ? `${space.name} (${isZh ? "云端" : "Cloud"})`
                            : space.name;
                      }
                      const currentSpaceVal =
                        selectedAgent.spaceId ?? PIXEL_OFFICE_UNASSIGNED_SPACE_ID;
                      const currentSpaceLabel =
                        moveSpaceItems[currentSpaceVal] ?? unassignedLabel;
                      return (
                        <Select
                          items={moveSpaceItems}
                          value={currentSpaceVal}
                          disabled={movingAgentId === selectedAgent.id}
                          onValueChange={(val) => void handleMoveSpaceChange(val)}
                        >
                          <SelectTrigger
                            size="sm"
                            data-testid="pixel-office-move-space-select"
                          >
                            <SelectValue
                              placeholder={
                                isZh ? "选择所属空间" : "Select Space"
                              }
                            >
                              {currentSpaceLabel}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectPopup>
                            <SelectItem value={PIXEL_OFFICE_UNASSIGNED_SPACE_ID}>
                              {unassignedLabel}
                            </SelectItem>
                            {resolvedSpaces.map((space) => (
                              <SelectItem key={space.id} value={space.id}>
                                {moveSpaceItems[space.id]}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      );
                    })()}
                    {moveError ? (
                      <span className="text-xs text-danger" role="alert">
                        {moveError}
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {/* Current Activity / Task Card */}
                <div className="rounded-lg border border-border-outline bg-background p-2.5 text-xs">
                  <div className="mb-1 font-medium text-foreground-muted">
                    {isZh ? "当前工作状态" : "Current Activity"}
                  </div>
                  {selectedAgentActiveThread ? (
                    <div className="flex flex-col gap-1">
                      <div className="font-mono text-[11px] font-semibold text-brand">
                        {selectedAgent.sessionTaskRefs?.[
                          selectedAgentActiveThread.id
                        ] ?? selectedAgentActiveThread.ref}
                      </div>
                      <div className="line-clamp-2 text-foreground">
                        {cleanConversationTitle(selectedAgentActiveThread.title)}
                      </div>
                    </div>
                  ) : (
                    <div className="text-foreground-secondary">
                      {selectedAgent.status === "idle"
                        ? isZh
                          ? "当前在茶水区待命，随时可指派新任务。"
                          : "Idle in the lounge, ready for a new task."
                        : isZh
                          ? "在线待命，点击下方进入工作区或对话。"
                          : "Online. Open workspace or chat below."}
                    </div>
                  )}
                </div>

                {/* Quick Actions */}
                <div className="flex flex-col gap-1.5">
                  <Button
                    variant="default"
                    size="sm"
                    className="w-full"
                    onClick={() => onOpenAgentChat(selectedAgent)}
                    data-testid="pixel-office-open-chat"
                  >
                    <MessageSquare size={14} strokeWidth={1.8} />
                    <span>{isZh ? "进入对话" : "Open Chat"}</span>
                  </Button>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onOpenAgentWorkspace(selectedAgent)}
                      data-testid="pixel-office-open-workspace"
                    >
                      <Briefcase size={13} strokeWidth={1.8} />
                      <span>{isZh ? "工作区" : "Workspace"}</span>
                    </Button>
                    {onNewTask ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={onNewTask}
                        data-testid="pixel-office-new-task"
                      >
                        <Plus size={13} strokeWidth={1.8} />
                        <span>{isZh ? "新建任务" : "New Task"}</span>
                      </Button>
                    ) : null}
                  </div>
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-xs text-foreground-muted">
                <span>
                  {isZh
                    ? "当前空间还没有智能体"
                    : "No agents in this Space yet"}
                </span>
                {onNewAgent ? (
                  <Button variant="outline" size="sm" onClick={onNewAgent}>
                    <Plus size={13} />
                    <span>{isZh ? "新建智能体" : "New Agent"}</span>
                  </Button>
                ) : null}
              </div>
            )}

            {/* Space Member Roster */}
            {visibleAgents.length > 0 ? (
              <div className="flex flex-col gap-1.5 border-t border-border-outline pt-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground-muted">
                  {isZh
                    ? `本空间成员 (${visibleAgents.length})`
                    : `Space Roster (${visibleAgents.length})`}
                </div>
                <div className="flex flex-col gap-1">
                  {visibleAgents.map((agent) => {
                    const isSel = agent.id === selectedAgent?.id;
                    return (
                      <UnstyledAction
                        key={agent.id}
                        onClick={() => setSelectedAgentId(agent.id)}
                        data-testid={`pixel-office-roster-${agent.id}`}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors",
                          isSel
                            ? "border-brand/50 bg-brand-soft/60 text-foreground"
                            : "border-border-outline bg-surface text-foreground-secondary hover:bg-background",
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={cn(
                              "size-2 shrink-0 rounded-full",
                              agent.status === "working"
                                ? "bg-emerald-500"
                                : agent.status === "waiting"
                                  ? "bg-amber-500"
                                  : "bg-slate-400",
                            )}
                          />
                          <span className="truncate font-medium text-foreground">
                            {agent.name}
                          </span>
                        </div>
                        <span className="shrink-0 text-[11px] text-foreground-muted">
                          {statusLabel(agent.status, isZh)}
                        </span>
                      </UnstyledAction>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {/* Cloud Team Human Members (when viewing a Cloud-backed Space) */}
            {cloudTeamMembers.length > 0 ? (
              <div className="flex flex-col gap-1.5 border-t border-border-outline pt-3">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-foreground-muted">
                  <span>
                    {isZh
                      ? `云端团队成员 (${cloudTeamMembers.length})`
                      : `Cloud Team (${cloudTeamMembers.length})`}
                  </span>
                  <Cloud size={11} className="text-brand" />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {cloudTeamMembers.map((member) => (
                    <Badge key={member.id} variant="outline" size="sm">
                      <span>{member.name}</span>
                      {member.role ? (
                        <span className="ml-1 opacity-60">{member.role}</span>
                      ) : null}
                    </Badge>
                  ))}
                </div>
              </div>
            ) : null}
          </CardPanel>
        </CardFrame>
      </div>

      {/* Rename Org Dialog */}
      <Dialog
        open={renameOrgOpen}
        onOpenChange={setRenameOrgOpen}
        data-testid="pixel-office-rename-org-dialog"
        maxWidth="sm"
      >
        <DialogHeader>
          <DialogTitle>
            {isZh ? "自定义组织（Org）名称" : "Customize Org Name"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? "作为所有空间顶层的总览名称（例如 Zalify / 我的工作室）。"
              : "Displayed as the top-level overview across all your Spaces."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Input
            size="sm"
            value={orgNameDraft}
            onChange={(e) => setOrgNameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onRenameOrg?.(orgNameDraft.trim());
                setRenameOrgOpen(false);
              }
            }}
            placeholder={isZh ? "例如：Zalify" : "e.g. Zalify"}
          />
        </DialogBody>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRenameOrgOpen(false)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="default"
            size="sm"
            onClick={() => {
              onRenameOrg?.(orgNameDraft.trim());
              setRenameOrgOpen(false);
            }}
          >
            {isZh ? "保存" : "Save"}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Create New Office Space Dialog */}
      <Dialog
        open={newSpaceOpen}
        onOpenChange={(next) => {
          if (!creatingSpace) setNewSpaceOpen(next);
        }}
        data-testid="pixel-office-new-space-dialog"
        maxWidth="sm"
      >
        <DialogHeader>
          <DialogTitle>
            {isZh ? "新建空间（Space）" : "New Space"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? "为不同项目（如 ODK、Zalify）创建独立空间，隔离开各自的智能体团队。"
              : "Create an isolated Space for each project (e.g. ODK, Zalify)."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-foreground-secondary">
              {isZh ? "空间名称" : "Space Name"}
            </label>
            <Input
              size="sm"
              value={newSpaceName}
              disabled={creatingSpace}
              onChange={(e) => setNewSpaceName(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void handleCreateSpaceSubmit();
                }
              }}
              placeholder={isZh ? "例如：ODK / Zalify" : "e.g. ODK / Zalify"}
              data-testid="pixel-office-new-space-name"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-foreground-secondary">
              {isZh ? "主题色标" : "Accent Color"}
            </label>
            <div className="flex items-center gap-2">
              {SPACE_COLOR_PRESETS.map((color) => (
                <UnstyledAction
                  key={color}
                  onClick={() => setNewSpaceColor(color)}
                  aria-label={color}
                  className={cn(
                    "flex size-7 items-center justify-center rounded-full border-2 transition-transform",
                    newSpaceColor === color
                      ? "scale-110 border-foreground"
                      : "border-transparent",
                  )}
                >
                  <span
                    className="size-5 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                </UnstyledAction>
              ))}
            </div>
          </div>
          {spaceError ? (
            <div className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
              {spaceError}
            </div>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={creatingSpace}
            onClick={() => setNewSpaceOpen(false)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={!newSpaceName.trim() || creatingSpace}
            onClick={() => void handleCreateSpaceSubmit()}
            data-testid="pixel-office-new-space-submit"
          >
            {creatingSpace ? (
              <>
                <Loader2 size={13} className="animate-spin" />
                <span>{isZh ? "创建中…" : "Creating…"}</span>
              </>
            ) : (
              <>
                <Plus size={13} strokeWidth={2} />
                <span>{isZh ? "创建空间" : "Create Space"}</span>
              </>
            )}
          </Button>
        </DialogFooter>
      </Dialog>
    </section>
  );
}

export default PrecisionPixelOffice;
