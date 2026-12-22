#!/usr/bin/env node
/**
 * frame-host: the type server of an original hosted artifact type — a
 * folder (`OPEN_ARTIFACTS_TYPE_DIR`) whose index.html declares itself in an inline
 * `// artifact.json` block. The daemon derives this entry for such a type
 * (runtime `frame`); it can also be started by hand with `OPEN_ARTIFACTS_TYPE_DIR` set.
 * A page type (`openArtifacts.style: "page"` in its artifact-type.json) runs in
 * page mode instead: each artifact's own index.html is its page.
 * Every artifact's page runs on its own origin, `<id>.frame.localhost:<port>`. The server also answers by name
 * (`<label>.type.localhost`, `<id>.frame.localhost`) on the daemon's port, where the daemon passes its pages' requests
 * on, so one forwarded port reaches them.
 * A restricted type (`OPEN_ARTIFACTS_TYPE_RESTRICTED=1`, set by the daemon for a type of
 * an untrusted root: installed, or a project not trusted yet) has its page's origin
 * answer with a Content-Security-Policy (its own origin, inline scripts and styles,
 * `data:`, `blob:` and the manifest's `openArtifacts.network`), and its page framed
 * with a `sandbox` (no popups, no top navigation).
 * In page mode one artifact may be restricted on its own (a page made with a template the person did not write, until
 * they lift it): the daemon's Type API says so (`restricted`), and that page runs as an installed type's would, reaching
 * only the template's origins, with no capability beyond the template's. When the daemon cannot say, it runs restricted.
 * Its actions are the frame core's (`info` and the reserved `open-artifacts.*`) and
 * `snapshot`, a PNG of the page drawn by this computer's headless Chrome; a page type's also
 * `capture`, a web page mirrored into the artifact's folder (src/frame/capture-action.ts).
 * Nothing of the type folder is run here: its declaration is read as literal data.
 *
 * Runs from source (`node packages/server-sdk/bin/frame-host.ts`) or as the
 * bundle `scripts/build.mjs --only frame` writes to `dist/daemon/frame-host/`.
 */
import { basename, resolve } from 'node:path';
import { mountFrameSite, readDeclaration } from '../src/frame/index.ts';
import { localFrameActions } from '../src/frame/snapshot-action.ts';
import { localPageActions } from '../src/frame/capture-action.ts';
import { installedTypeCsp, networkOrigins } from '@openartifactsai/protocol';
import { serve, typeManifest, type SiteContext } from '../src/serve.ts';

const dir = resolve(process.env.OPEN_ARTIFACTS_TYPE_DIR ?? process.cwd());
const manifest = typeManifest(dir);
// A page type (`openArtifacts.style: "page"`) has no index.html of its own: page mode runs each artifact's.
const page = manifest.openArtifacts?.style === 'page';
if (!page && !readDeclaration(dir)) {
  process.stderr.write(`${dir}/index.html has no // artifact.json declaration: not an original artifact type.\n`);
  process.exit(2);
}
const restricted = process.env.OPEN_ARTIFACTS_TYPE_RESTRICTED === '1';
const allowedNetworkOrigins = networkOrigins(manifest);
const contentSecurityPolicy = restricted ? installedTypeCsp(allowedNetworkOrigins) : null;

/**
 * Page mode, a type of this computer: whether this one artifact is restricted (`TypeApiArtifact.restricted`). Asked of
 * the daemon at each mount; a daemon that cannot answer leaves it restricted with nothing granted (fails closed). A
 * server started by hand, with no daemon to ask, restricts nothing.
 */
async function artifactRestriction(ctx: SiteContext): Promise<{ network: string[]; capabilities: string[] } | null> {
  if (!page || restricted || !ctx.daemon.available) return null;
  try {
    const own = (await ctx.daemon.artifact(ctx.id)).restricted;
    if (!own) return null;
    const network = networkOrigins({ openArtifacts: { network: Array.isArray(own.network) ? own.network : [] } });
    const capabilities = Array.isArray(own.capabilities) ? own.capabilities.filter((c): c is string => typeof c === 'string') : [];
    return { network, capabilities };
  } catch (error) {
    ctx.log(`restriction unknown (${(error as Error)?.message ?? error}): the page runs restricted`);
    return { network: [], capabilities: [] };
  }
}

await serve({
  mountSite: async (root, ctx) => {
    const own = await artifactRestriction(ctx);
    if (own) {
      return mountFrameSite(root, {
        ...ctx, typeDir: dir, page, restricted: true,
        contentSecurityPolicy: installedTypeCsp(own.network), allowedNetworkOrigins: own.network, capabilityLimit: own.capabilities,
      });
    }
    return mountFrameSite(root, { ...ctx, typeDir: dir, page, contentSecurityPolicy, allowedNetworkOrigins, restricted });
  },
  // The core's actions and `snapshot` (this computer's headless Chrome), and for a page type `capture` (a web page
  // mirrored into the folder): a hosted site serves `frameActions` alone.
  actions: page ? localPageActions : localFrameActions,
  // The type id: the daemon passes it; by hand, the folder name (as the daemon would derive it).
  type: process.env.OPEN_ARTIFACTS_TYPE ?? basename(dir),
  version: manifest.version ?? '0',
  contentHosts: true,
  // Its pages build their addresses from the request: the daemon may hand them out on its own port, by name.
  localNames: true,
  archive: true,
});
