import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { sql } from "drizzle-orm";
import type { ProjectDatabase } from "../project/database.ts";
import { tables } from "../project/tables.ts";
import { safeText } from "./data.ts";

export function progressRows(database?: ProjectDatabase) {
  const t = tables.tasks;
  return (
    database?.orm
      .select({
        id: t.id,
        status: t.status,
        objective: sql<string>`substr(json_extract(${t.spec}, '$.objective'), 1, 160)`,
      })
      .from(t)
      .orderBy(t.sequence)
      .all() ?? []
  );
}

type Rows = ReturnType<typeof progressRows>;
const labels: Record<string, string> = { accepted: "done", ready: "todo", finished: "review" };
function taskLine(row: Rows[number]): string {
  return safeText(`[${labels[row.status] ?? row.status}] ${row.id}: ${row.objective}`).replaceAll(
    "\n",
    " ",
  );
}

export function showProgress(context: ExtensionContext, rows: Rows): void {
  if (!context.hasUI) {
    return;
  }
  const open = rows.filter((row) => row.status !== "accepted" && row.status !== "stopped");
  const visible = [
    ...open.filter((row) => row.status === "running"),
    ...open.filter((row) => row.status !== "running" && row.status !== "ready"),
    ...open.filter((row) => row.status === "ready"),
    ...rows.filter((row) => row.status === "accepted" || row.status === "stopped").slice(-4),
  ].slice(0, 4);
  const accepted = rows.filter((row) => row.status === "accepted").length;
  const lines = [
    `Project tasks: ${accepted}/${rows.length} accepted · /tasks`,
    ...visible.map(taskLine),
  ];
  context.ui.setWidget("ycode-tasks", rows.length ? lines : undefined);
}

export function registerProgress(pi: ExtensionAPI, rows: () => Rows, active: () => boolean): void {
  const refresh = (_event: unknown, context: ExtensionContext) => {
    if (active() && context.hasUI) {
      showProgress(context, rows());
    }
  };
  pi.on("session_start", refresh);
  pi.on("session_tree", refresh);
  pi.on("turn_end", refresh);
  pi.registerCommand("tasks", {
    description: "Show the project task list",
    async handler(_args, context) {
      if (!active()) {
        context.ui.notify("Ycode is not active.", "info");
        return;
      }
      const tasks = rows();
      if (tasks.length) {
        await context.ui.select("Project tasks (read only)", tasks.map(taskLine));
      } else {
        context.ui.notify("No project tasks yet.", "info");
      }
    },
  });
}
