import type { AgentRunInfo, BrowserStateSnapshot } from "@offdesk/shared";
import { answerAgentRun, getDeviceId, requestControl } from "./api";
import { odkQueryKeys, setSharedQueryData } from "./queryClient";

export type RunAnswer = { approve?: boolean; option_id?: string };

/**
 * Answers what an agent run waits for, from the chat or from the list. Takes control of the
 * computer first when another device has it. The shared Hub snapshot shows it as answered at once.
 */
export async function answerRunRequest(run: AgentRunInfo, answer: RunAnswer): Promise<void> {
  const request = run.request;
  if (!request) return;
  const deviceId = getDeviceId();
  const submit = () =>
    answerAgentRun(run.id, { request_id: request.id, ...answer, device_id: deviceId });
  let updated: AgentRunInfo;
  try {
    updated = await submit();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.toLowerCase().includes("take control") && !message.includes("409")) throw err;
    await requestControl(run.machine_id, deviceId);
    updated = await submit();
  }
  setSharedQueryData<BrowserStateSnapshot | null>(
    odkQueryKeys.hubBootstrap(),
    (prev) =>
      prev
        ? {
            ...prev,
            agent_runs: (prev.agent_runs ?? []).map((r) => (r.id === updated.id ? updated : r)),
          }
        : prev,
    null,
  );
}
