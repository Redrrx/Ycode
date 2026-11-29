import type { AssistantMessage, ToolResultMessage, Usage } from "@earendil-works/pi-ai";
import type { Skill } from "@earendil-works/pi-coding-agent";
import { Assert } from "typebox/value";
import { readSkill, skillReader } from "./skills.ts";

export async function summarySkillResults(
  response: AssistantMessage,
  skills: Skill[],
  remaining: number,
  signal: AbortSignal,
) {
  const calls = response.content.filter((block) => block.type === "toolCall");
  if (!calls.length || calls.length > remaining) {
    throw new Error("Invalid Summarizer skill read count or read limit reached.");
  }
  const results: ToolResultMessage[] = [];
  for (const call of calls) {
    if (call.name !== skillReader.name) {
      throw new Error(`Unknown Summarizer tool: ${call.name}`);
    }
    Assert(skillReader.parameters, call.arguments);
    signal.throwIfAborted();
    const { content } = await readSkill(skills, call.id, call.arguments, signal);
    results.push({
      role: "toolResult",
      toolName: call.name,
      toolCallId: call.id,
      content,
      isError: false,
      timestamp: Date.now(),
    });
  }
  return results;
}

function optionalSum(a?: number, b?: number) {
  return a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
}
export function summaryUsage(a: Usage | undefined, b: Usage): Usage {
  if (!a) {
    return b;
  }
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    cacheWrite1h: optionalSum(a.cacheWrite1h, b.cacheWrite1h),
    reasoning: optionalSum(a.reasoning, b.reasoning),
    totalTokens: a.totalTokens + b.totalTokens,
    cost: {
      input: a.cost.input + b.cost.input,
      output: a.cost.output + b.cost.output,
      cacheRead: a.cost.cacheRead + b.cost.cacheRead,
      cacheWrite: a.cost.cacheWrite + b.cost.cacheWrite,
      total: a.cost.total + b.cost.total,
      totalFromProvider: a.cost.totalFromProvider === true && b.cost.totalFromProvider === true,
    },
  };
}
