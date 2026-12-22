/**
 * What each role may do in an artifact, the way the host's sharing rules
 * allow it, so an editor only offers what the server will accept:
 *
 * - owner: everything, including sending requests to the agent, saving
 *   files to the computer that shares the artifact and calling its
 *   connectors (`mcp`);
 * - editor (a guest who may edit): changes the artifact, removes comments
 *   and restores versions. The owner may also allow agent requests on a host.
 * - commenter: comments (add, reply, resolve, move) on a read-only artifact;
 * - viewer: reads only.
 *
 * Pure.
 */

import type { AgentStatus, Role } from '@openartifactsai/runtime';

/** What a viewer may do. */
export interface RoleAbilities {
  /** Change the artifact (owner or editor). */
  canEdit: boolean;
  /** Add, reply to, resolve and move comments (anyone but a plain viewer). */
  canComment: boolean;
  /** Delete comment threads (owner or editor). */
  canRemoveComments: boolean;
  /** Restore a past version (owner or editor). */
  canRestore: boolean;
  /** May ask by role alone. For comments, also check the live host grant with canSendComment. */
  canAsk: boolean;
  /**
   * Save files through the host's downloads, on the sharing computer (the owner alone; guests get a browser download).
   * Every role on a host whose downloads save in the browser (see `hostAbilities`).
   */
  canSaveToHost: boolean;
  /** Call the connectors (MCP servers) set up on the sharing computer (the owner alone). */
  canUseConnectors: boolean;
}

/** The abilities of a role. An unknown role reads only. */
export function roleAbilities(role: Role | string): RoleAbilities {
  const owner = role === 'owner';
  const edits = owner || role === 'editor';
  const comments = edits || role === 'commenter';
  return { canEdit: edits, canComment: comments, canRemoveComments: edits, canRestore: edits, canAsk: owner, canSaveToHost: owner, canUseConnectors: owner };
}

/**
 * A host reports agent availability per viewer, including changes to the owner's grant for editors.
 * The role alone never grants an editor access. Local hosts report the agent unavailable to all guests.
 */
export function canSendComment(abilities: Pick<RoleAbilities, 'canEdit'> | null | undefined, agent: Pick<AgentStatus, 'available'> | null | undefined): boolean {
  return abilities?.canEdit === true && agent?.available === true;
}

/** How the chrome names a read-only role (`null`: the viewer can edit). */
export function readOnlyLabel(role: Role | string): string | null {
  if (roleAbilities(role).canEdit) return null;
  return role === 'commenter' ? 'Comment only' : 'View only';
}
