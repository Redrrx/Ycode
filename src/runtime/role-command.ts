import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { effortSchema, requireEffort } from "../config/constants.ts";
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
          context.ui.notify(`Usage: /${role} [effort <level|clear>]`, "error");
          return;
        }
        const effort =
          words[1] === "clear"
            ? undefined
            : requireEffort(role, model, effortSchema.parse(words[1]));
        controller.setEffort(role, effort);
        refresh(context);
      }
      const effort = controller.getRoleConfiguration()[role].effort;
      context.ui.notify(
        `${role}: ${model.provider}/${model.id} · effort ${effort ?? "not selected"}\nSupported: ${getSupportedThinkingLevels(model).join(", ")}`,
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
    description: "Set project effort: /effort <level|clear> <worker|summarizer>",
    async handler(args, context) {
      const [level, role, ...rest] = args.trim().split(/\s+/u);
      if (!level || (role !== "worker" && role !== "summarizer") || rest.length) {
        context.ui.notify("Usage: /effort <level|clear> <worker|summarizer>", "error");
        return;
      }
      await configure(role, `effort ${level}`, context);
    },
  });
}
