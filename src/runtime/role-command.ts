import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { effortSchema, validateEffort } from "../config/constants.ts";
import type { WorkflowController } from "../workflow/controller.ts";
import type { RoleConfig } from "../config/load.ts";
import { registerModelCommand } from "./model-command.ts";
import { pickRoleModel } from "./model-picker.ts";
type Role = "worker" | "summarizer";

function selectedModel(role: Role, config: RoleConfig, context: ExtensionContext) {
  const { model: id, provider = role } = config[role];
  if (!id) {
    throw new Error(`Choose a model with /model ${role}.`);
  }
  const model = context.modelRegistry.find(provider, id);
  if (!model) {
    throw new Error(`${role} model unavailable: ${provider}/${id}`);
  }
  return model;
}

async function configureMainEffort(pi: ExtensionAPI, context: ExtensionContext, level?: string) {
  const model = context.model;
  if (!model) {
    context.ui.notify("Choose Main’s model with /model first.", "error");
    return;
  }
  const levels = getSupportedThinkingLevels(model);
  const status = `Main: ${model.provider}/${model.id} · effort: ${pi.getThinkingLevel()}`;
  if (!level && !context.hasUI) {
    context.ui.notify(`${status}\nSupported: ${levels.join(", ")}`, "info");
    return;
  }
  const selected = level ?? (await context.ui.select(status, levels));
  if (!selected) {
    return;
  }
  const parsed = effortSchema.safeParse(selected);
  if (!parsed.success || !levels.includes(parsed.data)) {
    context.ui.notify(`Unsupported Main effort. Supported: ${levels.join(", ")}`, "error");
    return;
  }
  pi.setThinkingLevel(parsed.data);
  context.ui.notify(
    `Main: ${model.provider}/${model.id} · effort: ${pi.getThinkingLevel()}`,
    "info",
  );
}

export function registerRoleCommands(
  pi: ExtensionAPI,
  controller: WorkflowController,
  config: RoleConfig,
  refresh: (context: ExtensionContext) => void,
): void {
  async function configure(role: Role, args: string, context: ExtensionContext) {
    try {
      const words = args.trim().split(/\s+/u).filter(Boolean);
      if (words[0] === "model") {
        if (!(await pickRoleModel(role, config, context, words.slice(1).join(" ")))) {
          return;
        }
        refresh(context);
      }
      const model = selectedModel(role, config, context);
      if (words.length && words[0] !== "model" && words.join(" ") !== "effort") {
        if (words.length !== 2 || words[0] !== "effort") {
          context.ui.notify(`Usage: /${role} [effort <level>]`, "error");
          return;
        }
        const effort = effortSchema.parse(words[1]);
        validateEffort(role, model, effort);
        controller.setEffort(role, effort);
        refresh(context);
      }
      const effort = controller.getRoleConfiguration()[role].effort;
      context.ui.notify(
        `${role}: ${model.provider}/${model.id} · effort: ${effort ?? "model default"}\nSupported: ${getSupportedThinkingLevels(model).join(", ")}`,
        "info",
      );
    } catch (error) {
      context.ui.notify(error instanceof Error ? error.message : String(error), "error");
    }
  }
  for (const role of ["worker", "summarizer"] as const) {
    pi.registerCommand(role, {
      description: `Show ${role} settings, or /${role} model [search terms] to choose a Pi model`,
      handler: async (args, context) => configure(role, args, context),
    });
  }
  registerModelCommand(pi, config, refresh);
  pi.registerCommand("effort", {
    description: "Choose Main’s effort, or /effort <level> [main|worker|summarizer]",
    async handler(args, context) {
      const [level, role, ...rest] = args.trim().split(/\s+/u).filter(Boolean);
      if (!rest.length && (!role || role === "main")) {
        await configureMainEffort(pi, context, level === "main" && !role ? undefined : level);
        return;
      }
      if (!rest.length && (role === "worker" || role === "summarizer")) {
        await configure(role, `effort ${level}`, context);
        return;
      }
      context.ui.notify("Usage: /effort <level> [main|worker|summarizer]", "error");
    },
  });
}
