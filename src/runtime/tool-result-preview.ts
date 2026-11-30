import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { redact } from "../activity/data.ts";

const jsonObjectSchema = z.record(z.string(), z.unknown());
const previewCharLimit = 6000;
const structuredPreviewCharLimit = 12000;
const commandStatusSchema = z.object({
  id: z.uuid(),
  status: z.enum(["running", "passed", "failed", "cancelled", "timeout", "interrupted"]),
  exit_code: z.int().nullable(),
});
const redactedString = z.string().transform(redact);
const pathSchema = z.object({ path: redactedString });
const resultMetadataSchema = z.object({
  id: redactedString.optional(),
  status: redactedString.optional(),
  findings: z.array(pathSchema).optional(),
});
const sourceFindingSchema = z.looseObject({
  content: z.string(),
  range: z.looseObject({ startLine: z.number() }).optional(),
  segment: z.looseObject({ startOffset: z.number() }).optional(),
});

export function serializeRedactedToolContent(result: AgentToolResult<unknown>): string {
  return result.content
    .map((item) => (item.type === "text" ? redact(item.text) : `[${item.type} result]`))
    .join("\n");
}
function tryParseJsonObject(text: string) {
  try {
    return jsonObjectSchema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}
function truncateSourceFinding(value: unknown) {
  const item = sourceFindingSchema.safeParse(value).data;
  if (!item || item.content.length <= 2000) {
    return value;
  }
  const head = item.content.slice(0, 2000);
  if (item.range) {
    const end = head.lastIndexOf("\n");
    const count = end < 0 ? 0 : head.slice(0, end + 1).split("\n").length - 1;
    const next = item.range.startLine + count;
    return {
      ...item,
      content: end < 0 ? head : head.slice(0, end + 1),
      truncated: true,
      range: {
        ...item.range,
        endLine: Math.max(item.range.startLine, next - 1),
        nextLine: next,
        ...(count ? {} : { partialLine: next }),
      },
    };
  }
  return {
    ...item,
    content: head,
    truncated: true,
    segment: item.segment
      ? { ...item.segment, endOffset: item.segment.startOffset + head.length }
      : undefined,
  };
}
function formatResultPreview(text: string, resultId: string, isCommand: boolean) {
  const pointer = {
    resultId,
    ...(isCommand ? { commandOutput: { resultId, part: "output" } } : {}),
  };
  const obj = tryParseJsonObject(text);
  if (!obj) {
    return text.length <= previewCharLimit
      ? `${text}\n${JSON.stringify(pointer)}`
      : JSON.stringify({
          ...pointer,
          preview: text.slice(0, previewCharLimit),
          omittedCharacters: text.length - previewCharLimit,
        });
  }
  const all = JSON.stringify({ ...obj, ...pointer });
  if (all.length <= previewCharLimit) {
    return all;
  }
  const findings = z.array(z.unknown()).safeParse(obj.findings).data;
  const reduced = {
    ...obj,
    ...pointer,
    previewOnly: true,
    ...(findings ? { findings: findings.map(truncateSourceFinding) } : {}),
    ...(isCommand
      ? { output: undefined, tail: z.string().catch("").parse(obj.tail).slice(-1500) }
      : {}),
  };
  const rendered = JSON.stringify(reduced);
  if (rendered.length <= structuredPreviewCharLimit) {
    return rendered;
  }
  return JSON.stringify({
    ...pointer,
    previewOnly: true,
    ...commandStatusSchema.safeParse(obj).data,
    preview: rendered.slice(0, previewCharLimit),
  });
}
export function createToolResultPreview(
  result: AgentToolResult<unknown>,
  resultId: string,
  isCommand: boolean,
): AgentToolResult<unknown> {
  const details = resultMetadataSchema.safeParse(result.details).data;
  return {
    content: result.content.map((item) =>
      item.type === "text"
        ? { ...item, text: formatResultPreview(redact(item.text), resultId, isCommand) }
        : item,
    ),
    details,
    isError: result.isError,
    terminate: result.terminate,
    usage: result.usage,
  };
}
