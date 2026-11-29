import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { saveSkillPaths, type RoleConfig } from "../config/load.ts";
import { discoveredSkills, skillProfile, type SkillRole } from "./skills.ts";

export async function pickSkills(
  role: SkillRole,
  pi: ExtensionAPI,
  config: RoleConfig,
  context: ExtensionContext,
) {
  const profile = skillProfile(role, config, context);
  if (!profile) {
    context.ui.notify(`Choose a ${role} model first.`, "warning");
    return;
  }
  const skills = discoveredSkills(pi, context);
  if (!skills.length) {
    context.ui.notify("Pi has no discovered skills available for model invocation.", "info");
    return;
  }
  const { key, label } = profile;
  for (;;) {
    const paths = new Set(config.skillSelections?.[key]);
    const choices = new Map(
      skills.map((skill) => [
        `[${paths.has(skill.filePath) ? "x" : " "}] ${skill.name}`,
        skill.filePath,
      ]),
    );
    const choice = await context.ui.select(`${role}: ${label} · toggle skills (Esc to close)`, [
      ...choices.keys(),
    ]);
    const path = choice && choices.get(choice);
    if (!path) {
      return;
    }
    if (!paths.delete(path)) {
      paths.add(path);
    }
    config.skillSelections = await saveSkillPaths(key, [...paths]);
  }
}
