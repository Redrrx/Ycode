import {
  CustomEditor,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { RoleConfig } from "../config/load.ts";
import { pickRoleModel } from "./model-picker.ts";
import { pickSkills } from "./skill-picker.ts";

const alias = (text: string) =>
  /^\/model\s+((?:main|worker|summarizer|decision)\s+skills|worker|summarizer|decision)$/u.exec(
    text.trim(),
  )?.[1];

export function registerModelCommand(
  pi: ExtensionAPI,
  config: RoleConfig,
  refresh: (context: ExtensionContext) => void,
) {
  pi.registerCommand("ycode-model", {
    description:
      "Choose a role model, or toggle skills with /model <main|worker|summarizer> skills",
    async handler(args, context) {
      const [role, ...action] = args.trim().split(/\s+/u);
      try {
        if (
          action.join(" ") === "skills" &&
          (role === "main" || role === "worker" || role === "summarizer")
        ) {
          await pickSkills(role, pi, config, context);
          return;
        }
        if (action.length || (role !== "worker" && role !== "summarizer" && role !== "decision")) {
          context.ui.notify(
            "Use /model <worker|summarizer|decision> or /model <main|worker|summarizer> skills. Decision has no skills.",
            "warning",
          );
          return;
        }
        if (await pickRoleModel(role, config, context, "")) {
          refresh(context);
        }
      } catch (error) {
        context.ui.notify(error instanceof Error ? error.message : String(error), "error");
      }
    },
  });
}

export function installModelAliases(context: ExtensionContext, enabled: () => boolean) {
  if (context.mode !== "tui") {
    return undefined;
  }
  context.ui.addAutocompleteProvider((next) => ({
    triggerCharacters: next.triggerCharacters,
    getSuggestions: (lines, ...args) =>
      enabled() && lines.length === 1 && alias(lines[0] ?? "")
        ? Promise.resolve(null)
        : next.getSuggestions(lines, ...args),
    applyCompletion: (...args) => next.applyCompletion(...args),
    shouldTriggerFileCompletion: (...args) => next.shouldTriggerFileCompletion?.(...args) ?? true,
  }));
  const previous = context.ui.getEditorComponent();
  const factory: NonNullable<typeof previous> = (tui, theme, keys) => {
    const editor =
      previous?.(tui, theme, keys) ??
      new CustomEditor(tui, theme, keys, { embedWorkingStatus: true });
    let submit = editor.onSubmit;
    Object.defineProperty(editor, "onSubmit", {
      configurable: true,
      get: () => (text: string) => {
        const role = enabled() && alias(text);
        return submit?.(role ? `/ycode-model ${role}` : text);
      },
      set: (handler: typeof submit) => {
        submit = handler;
      },
    });
    return editor;
  };
  context.ui.setEditorComponent(factory);
  return () => {
    if (context.ui.getEditorComponent() === factory) {
      context.ui.setEditorComponent(previous);
    }
  };
}
