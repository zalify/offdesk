/**
 * The `snapshot` action's camera (headless Chrome over the DevTools protocol) lives in
 * `@openartifactsai/server-sdk/snapshot`, shared with frame-host's `snapshot` action; this
 * module keeps the type server's own imports where they were.
 */
export { CANDIDATES, findChrome, snapshotPage, snapshotPreview, windowsCandidates, type SnapshotRequest } from '@openartifactsai/server-sdk/snapshot';
