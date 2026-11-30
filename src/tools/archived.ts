import {
  defineTool,
  type AgentSession,
  type AgentToolResult,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { AsyncLocalStorage } from "node:async_hooks";
import { Type } from "typebox";
import { TOOL_NAMES } from "../config/constants.ts";
import type { ArchivedCall, ResultArchive } from "../project/result-archive.ts";
import { createToolResultPreview } from "../runtime/tool-result-preview.ts";

const activeCall = new AsyncLocalStorage<ArchivedCall>();
export function openCommandOutputArchive(runId: string) {
  return activeCall.getStore()?.openCommandOutput(runId);
}

export function resultReader(archive: ResultArchive) {
  return defineTool({
    name: TOOL_NAMES.readResult,
    label: "Read Stored Result",
    description:
      "Read a redacted page of an earlier tool result in this task revision. Use part=output to read combined stdout and stderr after a command exits. Use part=result for the tool response. Use the returned nextCursor. Reading history does not inspect live files or verify checks.",
    parameters: Type.Object(
      {
        resultId: Type.String({ format: "uuid" }),
        part: Type.Optional(Type.Union([Type.Literal("result"), Type.Literal("output")])),
        cursor: Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
        limit: Type.Optional(Type.Integer({ minimum: 4, maximum: 8192 })),
      },
      { additionalProperties: false },
    ),
    executionMode: "sequential",
    async execute(_id, args, signal) {
      const data = await archive.read(args, signal);
      return { content: [{ type: "text", text: JSON.stringify(data) }], details: undefined };
    },
  });
}

export function createArchiveTools(archive: ResultArchive) {
  const pending = new Map<string, ArchivedCall>();
  function install(session: AgentSession) {
    session.subscribe((event) => {
      if (event.type === "tool_execution_start") {
        pending.set(event.toolCallId, archive.begin(event.toolName, event.toolCallId, event.args));
      }
      if (event.type === "tool_execution_end") {
        const call = pending.get(event.toolCallId);
        pending.delete(event.toolCallId);
        if (call) {
          call.saveResult(event.result);
          call.complete(event.isError);
        }
      }
    });
  }
  function wrap(tool: ToolDefinition): ToolDefinition {
    return {
      ...tool,
      async execute(id, args, signal, onUpdate, ctx) {
        const call = pending.get(id) ?? archive.begin(tool.name, id, args);
        pending.delete(id);
        let result: AgentToolResult<unknown>;
        try {
          result = await activeCall.run(call, () =>
            tool.execute(
              id,
              args,
              signal,
              (update) => {
                call.update(update);
                onUpdate?.(createToolResultPreview(update, call.resultId, false));
              },
              ctx,
            ),
          );
        } catch (error) {
          call.saveError(error);
          const message = error instanceof Error ? error.message : String(error);
          result = {
            content: [{ type: "text", text: message }],
            details: undefined,
            isError: true,
          };
        }
        call.saveResult(result);
        call.complete(result.isError);
        if (tool.name === TOOL_NAMES.readResult && !result.isError) {
          return result;
        }
        return createToolResultPreview(result, call.resultId, tool.name === TOOL_NAMES.command);
      },
    };
  }
  return { install, wrap };
}
