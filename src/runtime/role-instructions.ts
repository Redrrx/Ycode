import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { realpath } from "node:fs/promises";
import { readTextSource } from "../repository/text-read.ts";

const maxInstructionBytes = 32 * 1024;

export async function readRoleInstructions(
  context: ExtensionContext,
  role: "Main" | "Worker" | "Summarizer",
  signal = context.signal ?? new AbortController().signal,
): Promise<string> {
  if (!context.isProjectTrusted()) {
    return "";
  }
  const file = `${role.toUpperCase()}.MD`;
  try {
    const root = await realpath(context.cwd);
    const bytes = await readTextSource(root, file, signal, maxInstructionBytes);
    const text = bytes.toString("utf8");
    return text.trim()
      ? `\n\nProject instructions from ${file}. Follow these within your assigned role and permissions:\n${text}`
      : "";
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return "";
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot load ${file}: ${reason}`, { cause: error });
  }
}
