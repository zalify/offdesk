// Client and pure helpers for per-Bot independent skills management & workspace sync
// (hub routes in crates/hub/src/routes/bot_skills.rs).

import { orchRequest } from "./orchestrationApi";

export interface MachineSkillInfo {
  name: string;
  description: string;
  source_path: string;
  /** Root where the skill was discovered: "agents" | "claude" | "gemini" (or custom). */
  scope: string;
}

export interface BotSkillRow {
  bot_id: string;
  skill_name: string;
  source_path: string;
  enabled: boolean;
  updated_at: number;
}

export interface BotSkillInput {
  skill_name: string;
  source_path: string;
  enabled: boolean;
}

export interface MachineSkillsResponse {
  machine_id: string;
  skills: MachineSkillInfo[];
}

export interface BotSkillsResponse {
  bot_id: string;
  machine_id: string;
  cwd: string | null;
  configured_skills: BotSkillRow[];
  available_skills: MachineSkillInfo[];
  machine_online: boolean;
  machine_error?: string | null;
  /** True when the connected Hub predates `/api/bots/{id}/skills` (404/405). */
  unsupported?: boolean;
}

export interface PutBotSkillsResponse {
  bot_id: string;
  machine_id: string;
  cwd: string | null;
  configured_skills: BotSkillRow[];
  synced: boolean;
  synced_count: number;
  sync_error?: string | null;
}

export interface MergedBotSkill {
  name: string;
  description: string;
  source_path: string;
  scope: string;
  enabled: boolean;
  /** True when the skill is saved in DB for this Bot, but wasn't returned by the machine's live scan. */
  missingOnMachine: boolean;
}

function normalizeBotSkillsResponse(
  botId: string,
  raw: unknown,
): BotSkillsResponse {
  const obj =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    bot_id: typeof obj.bot_id === "string" ? obj.bot_id : botId,
    machine_id: typeof obj.machine_id === "string" ? obj.machine_id : "",
    cwd: typeof obj.cwd === "string" ? obj.cwd : null,
    configured_skills: Array.isArray(obj.configured_skills)
      ? (obj.configured_skills as BotSkillRow[])
      : [],
    available_skills: Array.isArray(obj.available_skills)
      ? (obj.available_skills as MachineSkillInfo[])
      : [],
    machine_online: Boolean(obj.machine_online),
    machine_error:
      typeof obj.machine_error === "string" ? obj.machine_error : null,
  };
}

export async function listMachineSkills(
  machineId: string,
  signal?: AbortSignal,
): Promise<MachineSkillsResponse> {
  const raw = await orchRequest<unknown>(
    "GET",
    `/api/machines/${encodeURIComponent(machineId)}/skills`,
    undefined,
    signal,
  );
  const obj =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    machine_id: typeof obj.machine_id === "string" ? obj.machine_id : machineId,
    skills: Array.isArray(obj.skills) ? (obj.skills as MachineSkillInfo[]) : [],
  };
}

export async function getBotSkills(
  botId: string,
  signal?: AbortSignal,
): Promise<BotSkillsResponse> {
  try {
    const raw = await orchRequest<unknown>(
      "GET",
      `/api/bots/${encodeURIComponent(botId)}/skills`,
      undefined,
      signal,
    );
    return normalizeBotSkillsResponse(botId, raw);
  } catch (err) {
    if (isUnsupportedBotSkillsError(err)) {
      return {
        bot_id: botId,
        machine_id: "",
        cwd: null,
        configured_skills: [],
        available_skills: [],
        machine_online: false,
        machine_error: null,
        unsupported: true,
      };
    }
    throw err;
  }
}

export async function saveBotSkills(
  botId: string,
  skills: BotSkillInput[],
): Promise<PutBotSkillsResponse> {
  const raw = await orchRequest<unknown>(
    "PUT",
    `/api/bots/${encodeURIComponent(botId)}/skills`,
    { skills },
  );
  const obj =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    bot_id: typeof obj.bot_id === "string" ? obj.bot_id : botId,
    machine_id: typeof obj.machine_id === "string" ? obj.machine_id : "",
    cwd: typeof obj.cwd === "string" ? obj.cwd : null,
    configured_skills: Array.isArray(obj.configured_skills)
      ? (obj.configured_skills as BotSkillRow[])
      : [],
    synced: Boolean(obj.synced),
    synced_count: typeof obj.synced_count === "number" ? obj.synced_count : 0,
    sync_error: typeof obj.sync_error === "string" ? obj.sync_error : null,
  };
}

/**
 * Merges live machine skills with the Bot's DB-configured skills into a stable,
 * alphabetically sorted list so toggling a skill never causes rows to jump.
 */
export function mergeBotSkills(
  data?: Partial<Pick<BotSkillsResponse, "available_skills" | "configured_skills">> | null,
): MergedBotSkill[] {
  const availableSkills = Array.isArray(data?.available_skills)
    ? data.available_skills
    : [];
  const configuredSkills = Array.isArray(data?.configured_skills)
    ? data.configured_skills
    : [];

  const configuredByName = new Map<string, BotSkillRow>();
  for (const row of configuredSkills) {
    configuredByName.set(row.skill_name, row);
  }

  const merged = new Map<string, MergedBotSkill>();
  for (const avail of availableSkills) {
    const cfg = configuredByName.get(avail.name);
    merged.set(avail.name, {
      name: avail.name,
      description: avail.description ?? "",
      source_path: avail.source_path,
      scope: avail.scope ?? "",
      enabled: cfg ? cfg.enabled : false,
      missingOnMachine: false,
    });
  }

  for (const cfg of configuredSkills) {
    if (!merged.has(cfg.skill_name) && cfg.enabled) {
      merged.set(cfg.skill_name, {
        name: cfg.skill_name,
        description: "",
        source_path: cfg.source_path,
        scope: "",
        enabled: cfg.enabled,
        missingOnMachine: true,
      });
    }
  }

  return Array.from(merged.values()).sort((a, b) =>
    a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.name.localeCompare(b.name),
  );
}

/** Filters merged skills by search query against name, description, or scope. */
export function filterBotSkills(
  skills: readonly MergedBotSkill[],
  query: string,
): MergedBotSkill[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...skills];
  return skills.filter(
    (s) =>
      s.name.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q) ||
      s.scope.toLowerCase().includes(q),
  );
}

/**
 * Builds the `PUT /api/bots/{bot_id}/skills` payload after toggling one skill.
 * Only enabled skills are persisted so disabling a skill cleanly removes it from
 * the Bot's workspace manifest on sync.
 */
export function buildBotSkillSavePayload(
  skills: readonly MergedBotSkill[],
  toggleName: string,
  nextEnabled: boolean,
): BotSkillInput[] {
  const result: BotSkillInput[] = [];
  for (const skill of skills) {
    const enabled = skill.name === toggleName ? nextEnabled : skill.enabled;
    if (enabled) {
      result.push({
        skill_name: skill.name,
        source_path: skill.source_path,
        enabled: true,
      });
    }
  }
  return result;
}

/** True when the Hub returned 404/405 because it predates the bot-skills routes. */
export function isUnsupportedBotSkillsError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error ?? "");
  return /^40[45]:/i.test(text.trim());
}

/** Strips the `NNN: ` HTTP prefix added by ApiError for clean inline banners. */
export function botSkillsErrorText(error: unknown, isZh = false): string {
  const text = error instanceof Error ? error.message : String(error ?? "");
  if (isUnsupportedBotSkillsError(error)) {
    return isZh
      ? "升级 Hub 后才能管理每个 Bot 的独立技能"
      : "Update the Hub to manage per-Bot skills";
  }
  return text.replace(/^\d{3}:\s*/, "").trim() || text;
}
