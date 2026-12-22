/**
 * The bridge to an Open Artifacts Shell framing this page
 * (`createShellBridge`, `@openartifactsai/editor-kit`). Each part of the page
 * sets its own part of the report (sync owns `saved`, `leaveLosesWork` and
 * `hasContent`); commands fan out to every handler. Outside a Shell every
 * call is a no-op.
 */

import { createShellBridge } from '@openartifactsai/editor-kit';
import { maybeSession } from './session.ts';

export const { useShellDraws, setShellReport, onShellCommand, startShell } = createShellBridge(() => maybeSession()?.shell);
