import type { AssistantMessage } from "@earendil-works/pi-ai";
import type {
  ContextWithSystemEvent,
  ExtensionAPI,
  ExtensionContext,
  Skill,
} from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { validateEffort, SESSION_ENTRIES } from "../config/constants.ts";
import { parseProjectAction } from "../project/schema.ts";
import { inspectWorkspace, type WorkspaceFacts } from "../project/workspace.ts";
import { mainPrompt, reviewPrompt } from "../prompts.ts";
import type { WorkflowController } from "../workflow/controller.ts";
import { readRoleInstructions } from "./role-instructions.ts";
import { selectedSkills, skillPrompt, skillReader, skillTool } from "./skills.ts";
import { stripWorkflow } from "../workflow/protocol.ts";
export function mainResponseText(text: string, reviewing = false): string {
  if (!text.includes("<workflow>") && !text.includes("</workflow>")) {
    return reviewing ? "" : stripWorkflow(text);
  }
  try {
    const directive = parseProjectAction(text);
    if (!directive) {
      return "";
    }
    if (directive.action === "project_reply") {
      return directive.question ?? "";
    }
    return ["task", "run", "start_run", "resume_run", "clarify"].includes(directive.action)
      ? "Requesting approval to start Worker."
      : "";
  } catch {
    return "";
  }
}

export function mainResponse(message: AssistantMessage, reviewing: boolean): AssistantMessage {
  const text = message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
  return {
    ...message,
    content: [
      ...message.content.filter((block) => block.type !== "text"),
      {
        type: "text",
        text:
          message.stopReason === "error" || message.stopReason === "aborted"
            ? ""
            : mainResponseText(text, reviewing),
      },
    ],
  };
}

export function reportSetupError(pi: ExtensionAPI, error: unknown): void {
  pi.sendMessage({
    customType: SESSION_ENTRIES.setupError,
    content: error instanceof Error ? error.message : String(error),
    display: true,
  });
}

export function registerWorkerGuard(
  pi: ExtensionAPI,
  controller: WorkflowController,
  enabled: () => boolean,
  ready: () => boolean,
): void {
  pi.on("input", async (_event, context) => {
    if (!enabled()) {
      return;
    }
    const block = (message: string) => {
      if (context.hasUI) {
        context.ui.notify(message, "error");
      } else {
        reportSetupError(pi, message);
      }
      return { action: "handled" as const };
    };
    const { worker } = controller.getRoleConfiguration();
    if (!worker.model) {
      return block("Choose a Worker model with /model worker.");
    }
    if (!ready()) {
      return block(
        "Ycode storage is unavailable. Fix the startup error and /reload, or /unload ycode to use normal Pi.",
      );
    }
    const provider = worker.provider ?? "worker";
    const model = context.modelRegistry.find(provider, worker.model);
    if (!model) {
      return block("Worker model unavailable. Run /model worker.");
    }
    try {
      if (!context.modelRegistry.hasConfiguredAuth(model)) {
        return block(`Missing Worker credentials. Run /login ${provider}.`);
      }
      validateEffort("worker", model, worker.effort);
    } catch (error) {
      return block(error instanceof Error ? error.message : String(error));
    }
    return undefined;
  });
}

function stateSections(
  sections: Record<string, string | null> | undefined,
  project: unknown,
  review: string,
  skills: Skill[],
) {
  const result = { ...sections };
  delete result.skills;
  if (skills.length) {
    result.skills = skillPrompt(skills);
  }
  delete result.project_state;
  delete result.worker_review;
  if (project) {
    result.project_state = JSON.stringify(project);
  }
  if (review) {
    result.worker_review = review;
  }
  return result;
}

function currentEntries(messages: ContextWithSystemEvent["messages"], revision?: number) {
  return {
    lastSystem: messages.findLastIndex((message) => message.role === "system"),
    lastResult: messages.findLastIndex(
      (message) =>
        message.role === "custom" &&
        message.customType === SESSION_ENTRIES.workerResult &&
        z.string().safeParse(message.content).data?.startsWith("Worker result"),
    ),
    lastState: messages.findLastIndex(
      (message) =>
        message.role === "custom" &&
        message.customType === SESSION_ENTRIES.workflowState &&
        revision !== undefined &&
        z.object({ stateRevision: z.number() }).safeParse(message.details).data?.stateRevision ===
          revision,
    ),
  };
}

export function registerMainGuards(
  pi: ExtensionAPI,
  controller: WorkflowController,
  enabled: () => boolean,
): void {
  let workspace: WorkspaceFacts | undefined;
  let discovered: Skill[] = [];
  const mainSkills = (context: ExtensionContext) =>
    enabled()
      ? selectedSkills(pi, controller.getRoleConfiguration(), "main", context, discovered)
      : [];
  pi.registerTool(skillTool(mainSkills));
  pi.on("before_agent_start", async (event, context) => {
    if (!enabled()) {
      return;
    }
    discovered = event.systemPromptOptions.skills;
    const tools = mainSkills(context).length ? [skillReader.name] : [];
    pi.setActiveTools(tools);
    controller.startRequest();
    workspace = await inspectWorkspace(context.cwd);

    event.systemPromptOptions.customPrompt = mainPrompt();
    event.systemPromptOptions.forceSystemPrompt = undefined;
    event.systemPromptOptions.skills = [];
    event.systemPromptOptions.selectedTools = tools;
    event.systemPromptOptions.customPrompt += await readRoleInstructions(context, "Main");
  });
  pi.on("context_with_system", (event, context) => {
    if (!enabled()) {
      return;
    }
    const { lastSystem, lastResult, lastState } = currentEntries(
      event.messages,
      controller.getProjectRevision(),
    );
    const snapshot = controller.getProjectSnapshot(workspace);
    const skills = mainSkills(context);
    return {
      messages: event.messages
        .map((message, index) =>
          message.role === "system"
            ? {
                ...message,
                toolsAdded: index === lastSystem && skills.length ? [skillReader] : [],
                toolsRemoved: [],
                sections: stateSections(
                  message.sections,
                  index === lastSystem ? snapshot : undefined,
                  index === lastSystem ? reviewPrompt(controller.getPendingReview()) : "",
                  index === lastSystem ? skills : [],
                ),
              }
            : message,
        )
        .filter(
          (message, index) =>
            message.role !== "custom" ||
            ((message.customType !== SESSION_ENTRIES.workerResult || index === lastResult) &&
              (message.customType !== SESSION_ENTRIES.workflowState || index === lastState)),
        ),
    };
  });
  pi.on("tool_call", (event) => {
    if (!enabled() || event.toolName === skillReader.name) {
      return;
    }
    return {
      block: true,
      reason:
        "Main has no repository tools. Delegate repository work through the workflow protocol.",
    };
  });
}
