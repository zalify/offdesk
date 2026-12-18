import { resolveCloudWebApiOrigin } from "./runtimeMode";

export type CloudSocialProvider = "google" | "github";

export interface CloudAuthConfig {
  providers: CloudSocialProvider[];
  email: boolean;
}

export interface CloudWebUser {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  username?: string | null;
}

export interface CloudWebMe {
  user: CloudWebUser;
  account?: { id: string; enabled: boolean } | null;
  accountId?: string | null;
}

export interface CloudWebTeam {
  id: string;
  name: string;
  slug: string;
  key?: string | null;
  role?: string;
  org?: { id: string; name: string; slug: string } | null;
}

export interface CloudWebTask {
  id: string;
  ref?: string | null;
  title: string;
  description?: string | null;
  text?: string | null;
  kind?: "task" | "doc" | string;
  status: string;
  teamId?: string | null;
  dueDate?: string | null;
  updatedAt?: string;
  createdAt?: string;
}

export interface CloudNeedsYouOption {
  id?: string;
  label: string;
  description?: string | null;
}

export interface CloudNeedsYouItem {
  id: string;
  requestId?: string;
  taskId?: string | null;
  taskRef?: string | null;
  taskTitle?: string | null;
  agent?: string | null;
  computer?: string | null;
  kind?: string;
  question?: string | null;
  prompt?: string | null;
  options?: (string | CloudNeedsYouOption)[];
  createdAt?: string;
}

export interface CloudBridgeDevice {
  id: string;
  name?: string | null;
  hostname?: string | null;
  online?: boolean;
  lastSeenAt?: string | null;
}

export interface CloudOAuthPublicClient {
  client_name?: string;
  client_uri?: string;
  logo_uri?: string;
}

export interface CloudTeamInvitation {
  id?: string;
  organizationId: string;
  organizationName: string;
  inviterEmail: string;
  email: string;
}

export interface CloudPublicDoc {
  title: string;
  text: string | null;
  updatedAt: string;
  images: Array<{ url: string; width: number; height: number }>;
}

export interface CloudPublicCanvasBoard {
  id: string;
  title?: string;
  name?: string;
  w?: number;
  h?: number;
  width?: number;
  height?: number;
  url?: string;
  src?: string;
  html?: string;
}

export interface CloudPublicCanvas {
  id: string;
  title: string;
  updatedAt?: string;
  boards?: CloudPublicCanvasBoard[];
  artboards?: CloudPublicCanvasBoard[];
}

export interface CloudReleaseAsset {
  name: string;
  size: number | null;
  url: string;
}

export interface CloudUnifiedAppRelease {
  version: string | null;
  tag: string | null;
  releasedAt: string | null;
  releaseUrl: string;
  iosTestFlightUrl: string;
  fallback: boolean;
  files: {
    mac?: CloudReleaseAsset;
    windows?: CloudReleaseAsset;
    windowsMsi?: CloudReleaseAsset;
    linuxAppImage?: CloudReleaseAsset;
    linuxDeb?: CloudReleaseAsset;
    linuxRpm?: CloudReleaseAsset;
    androidArm64?: CloudReleaseAsset;
    androidUniversal?: CloudReleaseAsset;
  };
}

export class CloudWebApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "CloudWebApiError";
    this.status = status;
    this.code = code;
  }
}

export interface CloudWebClientOptions {
  apiOrigin?: string;
  fetchImpl?: typeof fetch;
}

export function createCloudWebClient(options: CloudWebClientOptions = {}) {
  const apiOrigin = (options.apiOrigin ?? resolveCloudWebApiOrigin()).replace(/\/+$/, "");
  const fetcher = options.fetchImpl ?? globalThis.fetch.bind(globalThis);

  const buildUrl = (path: string) => {
    const clean = path.startsWith("/") ? path : `/${path}`;
    if (!apiOrigin) return clean;
    // Same-origin relative calls avoid unnecessary preflight when running directly on offdesk.so
    if (typeof window !== "undefined" && window.location?.origin === apiOrigin) {
      return clean;
    }
    return `${apiOrigin}${clean}`;
  };

  async function request<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
    const hasBody = body !== undefined;
    const res = await fetcher(buildUrl(path), {
      method,
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
      },
      ...(hasBody ? { body: JSON.stringify(body) } : {}),
    });

    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const code =
        typeof parsed?.code === "string"
          ? parsed.code
          : typeof parsed?.error === "string"
            ? parsed.error
            : undefined;
      const message =
        typeof parsed?.message === "string"
          ? parsed.message
          : code ?? `Request failed (${res.status})`;
      throw new CloudWebApiError(message, res.status, code);
    }

    return (parsed ?? {}) as T;
  }

  return {
    apiOrigin,

    getAuthConfig: () => request<CloudAuthConfig>("GET", "/api/auth-config"),

    async getMe(): Promise<CloudWebMe | null> {
      try {
        return await request<CloudWebMe>("GET", "/api/me");
      } catch (err) {
        if (err instanceof CloudWebApiError && err.status === 401) return null;
        throw err;
      }
    },

    signInEmail: (input: { email: string; password: string; callbackURL?: string }) =>
      request<{ redirect?: boolean; url?: string; user?: CloudWebUser }>("POST", "/api/auth/sign-in/email", {
        email: input.email,
        password: input.password,
        ...(input.callbackURL ? { callbackURL: input.callbackURL } : {}),
      }),

    signUpEmail: (input: { name: string; email: string; password: string; callbackURL?: string }) =>
      request<{ redirect?: boolean; url?: string; user?: CloudWebUser }>("POST", "/api/auth/sign-up/email", {
        name: input.name,
        email: input.email,
        password: input.password,
        ...(input.callbackURL ? { callbackURL: input.callbackURL } : {}),
      }),

    signInSocial: (input: { provider: CloudSocialProvider; callbackURL: string; errorCallbackURL: string }) =>
      request<{ url?: string; redirect?: boolean }>("POST", "/api/auth/sign-in/social", input),

    signOut: () => request<Record<string, unknown>>("POST", "/api/auth/sign-out", {}),

    requestPasswordReset: (input: { email: string; redirectTo?: string }) =>
      request<Record<string, unknown>>("POST", "/api/auth/request-password-reset", {
        email: input.email,
        redirectTo: input.redirectTo ?? "/reset-password",
      }),

    resetPassword: (input: { newPassword: string; token: string }) =>
      request<Record<string, unknown>>("POST", "/api/auth/reset-password", input),

    getOAuthPublicClient: (clientId: string) =>
      request<CloudOAuthPublicClient>("GET", `/api/auth/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`),

    respondOAuthConsent: (accept: boolean) =>
      request<{ redirect?: boolean; url?: string; redirectURI?: string }>("POST", "/api/auth/oauth2/consent", { accept }),

    getTeamInvitation: (id: string) =>
      request<CloudTeamInvitation>("GET", `/api/auth/organization/get-invitation?id=${encodeURIComponent(id)}`),

    acceptTeamInvitation: (invitationId: string) =>
      request<Record<string, unknown>>("POST", "/api/auth/organization/accept-invitation", { invitationId }),

    rejectTeamInvitation: (invitationId: string) =>
      request<Record<string, unknown>>("POST", "/api/auth/organization/reject-invitation", { invitationId }),

    getPublicDoc: (token: string) =>
      request<CloudPublicDoc>("GET", `/api/public/docs/${encodeURIComponent(token)}`),

    getPublicCanvas: (token: string) =>
      request<CloudPublicCanvas>("GET", `/api/public/canvases/${encodeURIComponent(token)}`),

    getUnifiedAppRelease: () =>
      request<CloudUnifiedAppRelease>("GET", "/api/app-release"),

    redeemInvitation: (invitation: string) =>
      request<{ account: { id: string; enabled: boolean } }>("POST", "/api/access", { invitation }),

    submitWaitlist: (input: { email: string; lang: "zh" | "en" }) =>
      request<{ ok: boolean; already?: boolean }>("POST", "/api/waitlist", input),

    listTeams: async (): Promise<CloudWebTeam[]> => {
      const res = await request<{ teams?: CloudWebTeam[] }>("GET", "/api/teams");
      return Array.isArray(res.teams) ? res.teams : [];
    },

    listTasks: async (teamId?: string | null): Promise<CloudWebTask[]> => {
      const qs = teamId ? `?team=${encodeURIComponent(teamId)}` : "";
      const res = await request<CloudWebTask[] | { tasks?: CloudWebTask[] }>("GET", `/api/tasks${qs}`);
      if (Array.isArray(res)) return res;
      return Array.isArray(res.tasks) ? res.tasks : [];
    },

    listDocs: async (teamId?: string | null): Promise<CloudWebTask[]> => {
      const params = new URLSearchParams({ kind: "doc" });
      if (teamId) params.set("team", teamId);
      const res = await request<CloudWebTask[] | { tasks?: CloudWebTask[]; docs?: CloudWebTask[] }>(
        "GET",
        `/api/tasks?${params.toString()}`,
      );
      if (Array.isArray(res)) return res;
      if (Array.isArray(res.docs)) return res.docs;
      return Array.isArray(res.tasks) ? res.tasks : [];
    },

    createTask: (input: { title: string; description?: string; teamId?: string | null; status?: string }) =>
      request<CloudWebTask>("POST", "/api/tasks", {
        title: input.title,
        ...(input.description ? { description: input.description } : {}),
        ...(input.teamId ? { teamId: input.teamId } : {}),
        ...(input.status ? { status: input.status } : {}),
      }),

    updateTask: (input: { id: string; status?: string; title?: string; description?: string }) =>
      request<CloudWebTask>("PUT", "/api/tasks", input),

    listNeedsYou: async (): Promise<CloudNeedsYouItem[]> => {
      const res = await request<CloudNeedsYouItem[] | { items?: CloudNeedsYouItem[] }>("GET", "/api/needs-you");
      if (Array.isArray(res)) return res;
      return Array.isArray(res.items) ? res.items : [];
    },

    answerRequest: (requestId: string, body: { option?: string; text?: string; approve?: boolean }) =>
      request<Record<string, unknown>>("POST", `/api/agent-requests/${encodeURIComponent(requestId)}/answer`, body),

    listBridges: async (): Promise<CloudBridgeDevice[]> => {
      const res = await request<CloudBridgeDevice[] | { bridges?: CloudBridgeDevice[] }>("GET", "/api/bridges");
      if (Array.isArray(res)) return res;
      return Array.isArray(res.bridges) ? res.bridges : [];
    },
  };
}

export type CloudWebClient = ReturnType<typeof createCloudWebClient>;
