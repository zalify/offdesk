import type { Plugin } from 'vite';
import { buildAnimPlayer, buildMotifs, buildOfflinePlayer, buildStageRuntimeFresh } from './build.ts';

export const STAGE_RUNTIME_MODULE = 'virtual:motion-stage-runtime';
export const STAGE_PLAYER_MODULE = 'virtual:motion-stage-player';
export const STAGE_ANIM_MODULE = 'virtual:motion-stage-anim';
const RESOLVED_ANIM = '\0' + STAGE_ANIM_MODULE;
export const STAGE_MOTIFS_MODULE = 'virtual:motion-stage-motifs';
const RESOLVED_MOTIFS = '\0' + STAGE_MOTIFS_MODULE;
const RESOLVED = '\0' + STAGE_RUNTIME_MODULE;
const RESOLVED_PLAYER = '\0' + STAGE_PLAYER_MODULE;

/**
 * Gives the page the stage runtime as a string, `import runtime from 'virtual:motion-stage-runtime'`, and the
 * standalone player a saved page runs, `import player from 'virtual:motion-stage-player'`, and the player for animation
 * files, `import('virtual:motion-stage-anim')`, which a page loads only for a film that uses one, and so are the
 * motifs, `import('virtual:motion-stage-motifs')`.
 */
export function motionStageRuntime(): Plugin {
  let watched = new Set<string>();
  return {
    name: 'motion-stage-runtime',
    resolveId(id) {
      if (id === STAGE_RUNTIME_MODULE) return RESOLVED;
      if (id === STAGE_PLAYER_MODULE) return RESOLVED_PLAYER;
      if (id === STAGE_ANIM_MODULE) return RESOLVED_ANIM;
      if (id === STAGE_MOTIFS_MODULE) return RESOLVED_MOTIFS;
      return null;
    },
    async load(id) {
      if (id === RESOLVED_PLAYER) return 'export default ' + JSON.stringify(await buildOfflinePlayer()) + ';\n';
      if (id === RESOLVED_ANIM) return 'export default ' + JSON.stringify(await buildAnimPlayer()) + ';\n';
      if (id === RESOLVED_MOTIFS) return 'export default ' + JSON.stringify(await buildMotifs()) + ';\n';
      if (id !== RESOLVED) return null;
      const built = await buildStageRuntimeFresh();
      watched = new Set(built.inputs);
      for (const input of built.inputs) this.addWatchFile(input);
      return 'export default ' + JSON.stringify(built.script) + ';\n';
    },
    // A runtime source is not in the page's module graph: its change makes the virtual module stale by hand.
    handleHotUpdate({ file, server }) {
      if (!watched.has(file)) return;
      const module = server.moduleGraph.getModuleById(RESOLVED);
      if (!module) return;
      server.moduleGraph.invalidateModule(module);
      return [module];
    },
  };
}
