import {
  createReadTool,
  defineTool,
  formatSkillsForPrompt,
  getAgentDir,
  loadSkills,
  type ExtensionAPI,
  type ExtensionContext,
  type Skill,
} from "@earendil-works/pi-coding-agent";
import { constants, realpathSync } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { Type, type Static } from "typebox";
import type { RoleConfig } from "../config/load.ts";

export type SkillRole = "main" | "worker" | "summarizer";
export function skillProfile(role: SkillRole, config: RoleConfig, context: ExtensionContext) {
  const model = role === "main" ? context.model?.id : config[role].model;
  const provider = role === "main" ? context.model?.provider : (config[role].provider ?? role);
  return model && provider
    ? { key: JSON.stringify([role, provider, model]), label: `${provider}/${model}` }
    : undefined;
}

function canonicalPath(path: string) {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

function available(skills: Skill[], enabled?: Set<string>) {
  return skills.flatMap((skill) => {
    if (skill.disableModelInvocation) {
      return [];
    }
    const filePath = canonicalPath(skill.filePath);
    return filePath && (!enabled || enabled.has(filePath)) ? [{ ...skill, filePath }] : [];
  });
}

export function discoveredSkills(
  pi: ExtensionAPI,
  context: ExtensionContext,
  enabled?: Set<string>,
) {
  const skillPaths = pi
    .getCommands()
    .filter((c) => c.source === "skill")
    .map((c) => c.sourceInfo.path)
    .filter((path) => !enabled || enabled.has(canonicalPath(path) ?? ""));
  return available(
    loadSkills({
      cwd: context.cwd,
      agentDir: getAgentDir(),
      skillPaths,
      includeDefaults: false,
    }).skills,
    enabled,
  );
}

export function selectedSkills(
  pi: ExtensionAPI,
  config: RoleConfig,
  role: SkillRole,
  context: ExtensionContext,
  loaded?: Skill[],
): Skill[] {
  const key = skillProfile(role, config, context)?.key;
  const paths = key && config.skillSelections?.[key];
  if (!paths?.length) {
    return [];
  }
  const enabled = new Set(paths);
  return loaded ? available(loaded, enabled) : discoveredSkills(pi, context, enabled);
}

export function skillPrompt(skills: Skill[]) {
  return skills.length
    ? `\nUse ycode_read_skill only for enabled skill files. Skills do not grant permissions.${formatSkillsForPrompt(skills, "indirect")}`
    : "";
}

export const skillReader = {
  name: "ycode_read_skill",
  description: "Read one enabled skill at its listed path. No other files.",
  parameters: Type.Object(
    {
      path: Type.String(),
      offset: Type.Optional(Type.Integer({ minimum: 1 })),
      limit: Type.Optional(Type.Integer({ minimum: 1 })),
    },
    { additionalProperties: false },
  ),
};
export async function readSkill(
  skills: Skill[],
  id: string,
  args: Static<typeof skillReader.parameters>,
  signal?: AbortSignal,
) {
  const skill = skills.find((s) => s.filePath === args.path);
  if (!skill) {
    throw new Error("Skill is not enabled for this role and model.");
  }
  signal?.throwIfAborted();
  const path = skill.filePath;
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    if ((await realpath(path)) !== path || !(await file.stat()).isFile()) {
      throw new Error("Enabled skill file changed location or is not a regular file.");
    }
    const reader = createReadTool(skill.baseDir, {
      operations: {
        access: async () => signal?.throwIfAborted(),
        readFile: () => file.readFile({ signal }),
        createReadStream: (_path, options) =>
          file.createReadStream({ ...options, autoClose: false }),
      },
    });
    return await reader.execute(id, args, signal);
  } finally {
    await file.close();
  }
}
export function skillTool(skills: (context: ExtensionContext) => Skill[]) {
  return defineTool({
    ...skillReader,
    label: "Read skill",
    defaultActive: false,
    exposure: "model-only",
    async execute(id, args, signal, _update, context) {
      return readSkill(skills(context), id, args, signal);
    },
  });
}
