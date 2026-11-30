import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ActivityLog } from "../activity/log.ts";
import { registerDebugFooter } from "../usage/footer.ts";
import type { WorkflowController } from "../workflow/controller.ts";
import { installModelAliases } from "./model-command.ts";
import { reloadWithoutYcode } from "./unload.ts";
import { registerWorkerGuard, reportSetupError } from "./main.ts";

export function registerLifecycle(
  pi: ExtensionAPI,
  controller: WorkflowController,
  activity: ActivityLog,
) {
  let enabled = true;
  let ready = false;
  let previousTools: string[] | undefined;
  let disposal: Promise<void> | undefined;
  let restoreEditor: (() => void) | undefined;
  const active = () => enabled && ready;
  const footer = registerDebugFooter(pi, active);
  const dispose = () =>
    (disposal ??= controller.dispose().finally(() => {
      footer.restore();
      restoreEditor?.();
      if (previousTools) {
        pi.setActiveTools(previousTools);
      }
    }));
  registerWorkerGuard(
    pi,
    controller,
    () => enabled,
    () => ready,
  );
  pi.on("session_start", async (_event, context) => {
    previousTools = pi.getActiveTools();
    restoreEditor = installModelAliases(context, () => enabled);
    try {
      activity.restore(context);
      await controller.openProject(context);
      controller.restore();
      ready = true;
      footer.install(context);
    } catch (error) {
      reportSetupError(pi, error);
    }
  });
  pi.on("agent_settled", (event) => {
    if (!active()) {
      return;
    }
    controller.pauseRun(
      event.aborted ? "Execution cancelled; resume explicitly" : "Run paused; resume explicitly",
    );
  });
  pi.on("session_shutdown", async (_event, context) => {
    enabled = false;
    try {
      await dispose();
    } finally {
      context.ui.setStatus("roles", undefined);
      context.ui.setWidget("ycode-tasks", undefined);
    }
  });
  pi.registerCommand("unload", {
    description: "Disable Ycode for this session: /unload ycode",
    async handler(args, context) {
      if (args.trim() && args.trim() !== "ycode") {
        context.ui.notify("Usage: /unload ycode", "error");
        return;
      }
      enabled = false;
      try {
        controller.pauseRun("Ycode unloaded; resume explicitly");
        if (!context.isIdle()) {
          context.abort();
          await context.waitForIdle();
        }
        context.ui.notify("Reloading Pi without Ycode. Use /reload to enable it again.", "info");
        await reloadWithoutYcode(context);
      } finally {
        // Pi can refuse a reload before shutdown. Keep the existing runtime usable in that case.
        enabled = !disposal;
      }
    },
  });
  return { active, enabled: () => enabled };
}
