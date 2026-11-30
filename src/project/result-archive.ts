import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  constants,
  createWriteStream,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { open, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { redact } from "../activity/data.ts";
import { STORAGE_DIRECTORY } from "../config/constants.ts";
import { serializeRedactedToolContent } from "../runtime/tool-result-preview.ts";
import type { CommandExitStatus } from "./execution.ts";

const idSchema = z.uuid();
const cap = 8192;
const textContent = z.object({ type: z.literal("text"), text: z.string() });
const imageContent = z.object({ type: z.literal("image"), data: z.string(), mimeType: z.string() });
const stored = z.object({
  content: z.array(z.discriminatedUnion("type", [textContent, imageContent])),
});
function save(path: string, value: unknown) {
  writeFileSync(path, JSON.stringify(value), { flag: "wx", mode: 0o600, flush: true });
}
function errorRecord(error: unknown) {
  return error instanceof Error
    ? { name: error.name, message: error.message, stack: error.stack }
    : (error ?? null);
}
function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
function privateDir(parent: string, name: string) {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (realpathSync(dir) !== dir) {
    throw new Error("Invalid tool archive directory");
  }
  return dir;
}

function writeAll(fd: number, data: Buffer): void {
  for (let offset = 0; offset < data.length;) {
    const length = writeSync(fd, data, offset, data.length - offset);
    if (!length) {
      throw new Error("Unable to store command output");
    }
    offset += length;
  }
}

function createCommandOutputWriter(dir: string, runId: string) {
  const fd = openSync(join(dir, "output.raw"), "wx", 0o600);
  let complete = true;
  return {
    append(data: Buffer) {
      try {
        writeAll(fd, data);
      } catch (error) {
        complete = false;
        throw error;
      }
    },
    finish(exitStatus: CommandExitStatus) {
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      if (complete) {
        save(join(dir, "output.complete"), { run: runId, ...exitStatus });
      }
    },
  };
}

async function* redactedLines(input: AsyncIterable<unknown>) {
  const fragments: string[] = [];
  for await (const chunk of input) {
    const lines = z.string().parse(chunk).split("\n");
    const last = lines.pop() ?? "";
    for (const line of lines) {
      fragments.push(line);
      yield redact(fragments.join("")) + "\n";
      fragments.length = 0;
    }
    fragments.push(last);
  }
  if (fragments.length) {
    yield redact(fragments.join(""));
  }
}

async function prepareView(dir: string, part: "result" | "output", signal?: AbortSignal) {
  if (!existsSync(join(dir, `${part}.complete`))) {
    throw new Error("Stored result is incomplete or unavailable");
  }
  const dest = join(dir, `${part}.view`);
  if (existsSync(dest)) {
    return dest;
  }
  const tmp = join(dir, randomUUID() + ".tmp");
  try {
    if (part === "output") {
      await pipeline(
        (await openView(join(dir, "output.raw"))).createReadStream({ encoding: "utf8" }),
        redactedLines,
        createWriteStream(tmp, { flags: "wx", mode: 0o600 }),
        { signal },
      );
    } else {
      const file = await openView(join(dir, "result.json"));
      const json = await file.readFile({ encoding: "utf8", signal }).finally(() => file.close());
      const data = stored.parse(JSON.parse(json));
      await writeFile(tmp, serializeRedactedToolContent({ ...data, details: undefined }), {
        flag: "wx",
        mode: 0o600,
        signal,
      });
    }
    renameSync(tmp, dest);
  } finally {
    if (existsSync(tmp)) {
      unlinkSync(tmp);
    }
  }
  return dest;
}

export const archiveReadSchema = z
  .object({
    resultId: idSchema,
    part: z.enum(["result", "output"]).default("result"),
    cursor: z.int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
    limit: z.int().min(4).max(cap).default(4096),
  })
  .strict();
type ReadRequest = z.input<typeof archiveReadSchema>;
function page(buffer: Buffer, cursor: number, limit: number, total: number) {
  if (cursor > total || ((buffer[0] ?? 0) & 0xc0) === 0x80) {
    throw new Error("Invalid result cursor");
  }
  let length = Math.min(buffer.length, limit);
  while (length && ((buffer[length] ?? 0) & 0xc0) === 0x80) {
    length--;
  }
  return {
    text: buffer.subarray(0, length).toString("utf8"),
    nextCursor: cursor + length < total ? cursor + length : null,
  };
}
async function readPage(
  dir: string,
  request: z.output<typeof archiveReadSchema>,
  signal?: AbortSignal,
) {
  if (!existsSync(join(dir, "result.complete"))) {
    throw new Error("Unknown or incomplete result for this task revision");
  }
  const { part, cursor, limit } = request;
  const path = await prepareView(dir, part, signal);
  const file = await openView(path);
  try {
    const total = (await file.stat()).size;
    const data = Buffer.alloc(limit + 1);
    const { bytesRead } = await file.read(data, 0, data.length, cursor);
    return page(data.subarray(0, bytesRead), cursor, limit, total);
  } finally {
    await file.close();
  }
}
async function openView(path: string) {
  if (realpathSync(path) !== path) {
    throw new Error("Invalid archive file");
  }
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK,
  );
  const stat = await file.stat().catch(async (error: unknown) => {
    await file.close();
    throw error;
  });
  if (!stat.isFile() || stat.nlink !== 1) {
    await file.close();
    throw new Error("Invalid archive file");
  }
  return file;
}

function archiveDirectory(root: string, task: string, revision: number, profile: string) {
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  const fields = [
    STORAGE_DIRECTORY,
    "projects",
    hash(realpathSync(root)),
    "worker-results",
    hash(JSON.stringify([task, revision])),
  ];
  return fields.reduce(privateDir, realpathSync(profile));
}

export function createResultArchive(
  root: string,
  task: string,
  revision: number,
  profile = getAgentDir(),
) {
  const scope = archiveDirectory(root, task, revision, profile);
  let failure: Error | undefined;
  function checked<T>(action: () => T): T {
    if (failure) {
      throw failure;
    }
    try {
      return action();
    } catch (cause) {
      failure = new Error("Worker tool archive write failed; result may be incomplete", { cause });
      throw failure;
    }
  }
  return {
    assertHealthy() {
      if (failure) {
        throw failure;
      }
    },
    begin(tool: string, callId: string, args: unknown) {
      return checked(() => {
        const resultId = randomUUID();
        const dir = join(scope, resultId);
        mkdirSync(dir, { mode: 0o700 });
        save(join(dir, "call.json"), { tool, callId, task, revision, args });
        return {
          resultId,
          update(value: unknown) {
            checked(() =>
              appendFileSync(join(dir, "updates.jsonl"), JSON.stringify(value) + "\n", {
                mode: 0o600,
              }),
            );
          },
          saveError(error: unknown) {
            checked(() => save(join(dir, "error.json"), errorRecord(error)));
          },
          saveResult(result: unknown) {
            checked(() => save(join(dir, "result.json"), result));
          },
          complete(isError = false) {
            checked(() => save(join(dir, "result.complete"), { isError }));
          },
          openCommandOutput(runId: string) {
            const writer = checked(() => createCommandOutputWriter(dir, runId));
            return {
              append: (data: Buffer) => checked(() => writer.append(data)),
              finish(exitStatus: CommandExitStatus) {
                try {
                  writer.finish(exitStatus);
                } catch (cause) {
                  failure = new Error("Failed to finalize archived command output", { cause });
                  throw failure;
                }
              },
            };
          },
        };
      });
    },
    async read(args: ReadRequest, signal?: AbortSignal) {
      const request = archiveReadSchema.parse(args);
      signal?.throwIfAborted();
      const dir = join(scope, request.resultId);
      if (!existsSync(dir) || realpathSync(dir) !== dir) {
        throw new Error("Unknown result for this task revision");
      }
      return readPage(dir, request, signal);
    },
  };
}
export type ResultArchive = ReturnType<typeof createResultArchive>;
export type ArchivedCall = ReturnType<ResultArchive["begin"]>;
