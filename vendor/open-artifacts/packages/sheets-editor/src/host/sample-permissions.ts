import type { SampleCapability, SampleGrantState } from '@openartifactsai/runtime';

/** Where a permission stands: `granted` (asking opens no dialog), `prompt` (it would ask), `denied` (not to be had). */
export type PagePermissionState = 'granted' | 'prompt' | 'denied';

/** The page's permissions, as the features that ask a model read them (`agent/sampling.ts`). */
export interface PagePermissions {
  state(name: string): Promise<PagePermissionState>;
  request(names: readonly string[]): Promise<Record<string, PagePermissionState>>;
}

const permissionOf = (state: SampleGrantState): PagePermissionState => (state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : 'prompt');

/**
 * The permissions of `sample`. A background ask (a version's summary, rows asked for ahead) reads `state` and goes only
 * once the person's grants cover the artifact, so it never opens a consent dialog by itself. `request` is for what the
 * person just did (describing an imported file's charts): it asks them in the Shell's consent dialog, without a model
 * call, when the runtime can (`sample.request()`), and otherwise reads the state.
 */
export function samplePermissions(sample: (Pick<SampleCapability, 'state'> & Partial<Pick<SampleCapability, 'request'>>) | null): PagePermissions {
  const stateOf = async (name: string): Promise<PagePermissionState> => {
    if (name !== 'sample' || sample === null) return 'denied';
    return permissionOf(await sample.state().catch(() => 'none' as const));
  };
  const requestOf = async (name: string): Promise<PagePermissionState> => {
    if (name !== 'sample' || sample === null) return 'denied';
    if (!sample.request) return stateOf(name);
    return permissionOf(await sample.request().catch(() => 'none' as const));
  };
  return {
    state: stateOf,
    request: async (names) => Object.fromEntries(await Promise.all([...new Set(names)].map(async (name) => [name, await requestOf(name)] as const))),
  };
}
