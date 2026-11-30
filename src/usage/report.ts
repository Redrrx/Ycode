import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { ActivityLog } from "../activity/log.ts";
import { buildUsageReport } from "./accounting.ts";
import { registerMainUsage } from "./observer.ts";
import { registerUsageRenderer } from "./renderer.ts";
import { reportSchema, USAGE_ENTRY } from "./schema.ts";

function lastRequestReport(context: ExtensionContext) {
  const branch = context.sessionManager.getBranch();
  for (let index = branch.length - 1; index >= 0; index--) {
    const entry = branch[index];
    if (entry?.type !== "custom" || entry.customType !== USAGE_ENTRY) {
      continue;
    }
    const report = reportSchema.safeParse(entry.data);
    if (report.success && report.data.request && !report.data.display) {
      return report.data;
    }
  }
  return undefined;
}

export function registerUsageReports(pi: ExtensionAPI, log: ActivityLog): void {
  registerMainUsage(pi);
  let requestStartedAt: number | undefined;
  pi.on("before_agent_start", () => {
    requestStartedAt ??= Date.now();
  });
  pi.on("agent_settled", (_event, context) => {
    if (requestStartedAt !== undefined) {
      pi.appendEntry(USAGE_ENTRY, buildUsageReport(context, log, requestStartedAt));
      requestStartedAt = undefined;
    }
  });
  pi.registerCommand("cost", {
    description: "Show the last completed request’s usage by role: /cost last",
    async handler(args, context) {
      if (args.trim() !== "last") {
        context.ui.notify("Usage: /cost last", "info");
        return;
      }
      const report = lastRequestReport(context);
      if (!report) {
        context.ui.notify("No request usage recorded on this branch yet.", "info");
        return;
      }
      pi.appendEntry(USAGE_ENTRY, { ...report, display: true });
    },
  });
  pi.registerCommand("usage", {
    description: "Show session usage by role",
    handler: async (_args, context) => {
      pi.appendEntry(USAGE_ENTRY, buildUsageReport(context, log));
    },
  });
  registerUsageRenderer(pi);
}
