import type { Api, Context, Model, Usage } from "@earendil-works/pi-ai";
import { normalizeContext, retryAssistantCall } from "@earendil-works/pi-ai";
import { estimateTokens, type ExtensionContext, type Skill } from "@earendil-works/pi-coding-agent";
import type { ActivityLog } from "../activity/log.ts";
import { validateEffort, SUMMARIZER_LIMITS } from "../config/constants.ts";
import type { RoleConfig } from "../config/load.ts";
import { summarizerSystemPrompt } from "../prompts.ts";
import type { SummaryCall } from "../usage/summarization.ts";
import { readRoleInstructions } from "./role-instructions.ts";
import { skillPrompt, skillReader } from "./skills.ts";
import { summarySkillResults, summaryUsage } from "./summary-skills.ts";
import { summaryRequest, summaryText } from "./summary-request.ts";
function outputBudget(model: Model<Api>, context: Context): number {
  const estimatedInput = context.messages.reduce(
    (sum, message) => sum + estimateTokens(message),
    0,
  );
  const remaining = model.contextWindow - estimatedInput - SUMMARIZER_LIMITS.contextMargin;
  if (remaining < SUMMARIZER_LIMITS.minimumOutput) {
    throw new Error(
      `Summarizer input estimate ${estimatedInput} does not fit ${model.id} (${model.contextWindow} context). Select a larger Summarizer model; no input was removed.`,
    );
  }
  return Math.min(model.maxTokens, remaining);
}

export async function summarize(
  context: ExtensionContext,
  config: RoleConfig,
  activity: ActivityLog,
  prompt: string,
  parentSignal: AbortSignal,
  label: string,
  skills: Skill[] = [],
) {
  const signal = AbortSignal.any([
    parentSignal,
    AbortSignal.timeout(config.limits.summarizerTimeoutSeconds * 1000),
  ]);
  signal.throwIfAborted();
  if (!config.summarizer.model) {
    throw new Error("Choose a model with /model summarizer to enable summaries.");
  }
  const provider = config.summarizer.provider ?? "summarizer";
  const model = context.modelRegistry.find(provider, config.summarizer.model);
  if (!model) {
    throw new Error(
      `Summarizer model unavailable: ${config.summarizer.model}. No model was substituted.`,
    );
  }
  const effort = validateEffort("summarizer", model, config.summarizer.effort);
  const instructions = await readRoleInstructions(context, "Summarizer", signal);
  const request = normalizeContext({
    systemPrompt: summarizerSystemPrompt + instructions + skillPrompt(skills),
    tools: skills.length ? [skillReader] : undefined,
    messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
  });
  if (!context.modelRegistry.hasConfiguredAuth(model)) {
    throw new Error(`Missing Summarizer credentials. Run /login ${provider}.`);
  }
  const calls: SummaryCall[] = [];
  let usage: Usage | undefined;
  const next = (maxTokens: number) =>
    retryAssistantCall(
      async () => {
        const result = await summaryRequest(context, activity, model, request, {
          signal,
          effort,
          maxTokens,
          label,
        });
        calls.push(result.call);
        usage = summaryUsage(usage, result.response.usage);
        return result.response;
      },
      {
        enabled: true,
        maxRetries: SUMMARIZER_LIMITS.providerRetries,
        baseDelayMs: SUMMARIZER_LIMITS.retryDelayMs,
      },
      signal,
    );
  let remaining: number = SUMMARIZER_LIMITS.skillReads;
  for (;;) {
    const response = await next(outputBudget(model, request));
    if (!skills.length || response.stopReason !== "toolUse") {
      return { text: summaryText(response, signal), usage, calls };
    }
    const results = await summarySkillResults(response, skills, remaining, signal);
    remaining -= results.length;
    request.messages.push(response, ...results);
  }
}
