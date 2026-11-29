import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TaskActivity } from "../activity/task.ts";
import type { RoleConfig } from "../config/load.ts";
import type { TaskSpec } from "../workflow/protocol.ts";
import type { DecisionClient } from "./client.ts";
import { createDecisionClient } from "./client.ts";
export function createTaskDecisionClient(
  context: ExtensionContext,
  config: RoleConfig,
  taskSpec: TaskSpec,
  activity: TaskActivity,
  id: string,
  signal: AbortSignal,
  unavailable = false,
): DecisionClient {
  const source = config.decision.provider;
  const provider = !source || source === "openrouter" ? "decision" : source;
  const model =
    config.decision.model && context.modelRegistry.getProviderAuthStatus(provider).configured
      ? context.modelRegistry.findOfType("classifier", provider, config.decision.model)
      : undefined;
  const decisions = createDecisionClient(
    (input, requestSignal) => {
      if (!model) {
        throw new Error(`Decision classifier unavailable: ${provider}/${config.decision.model}.`);
      }
      return context.modelRegistry.classify(model, input, { signal: requestSignal });
    },
    signal,
    activity.decisions(id),
    {
      objective: taskSpec.objective.slice(0, 1000),
      constraints: taskSpec.constraints.join("\n").slice(0, 2000),
    },
  );
  decisions.unavailable = unavailable || !model;
  return decisions;
}
