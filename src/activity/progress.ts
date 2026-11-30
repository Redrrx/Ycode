import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { eq, sql } from "drizzle-orm";
import { dependencyGraphSchema } from "../workflow/protocol.ts";
import { readRun } from "../project/run.ts";
import type { ProjectDatabase } from "../project/database.ts";
import { tables } from "../project/tables.ts";
import { redact, safeText } from "./data.ts";
import { showText } from "./viewer.ts";

export function progressRows(database?: ProjectDatabase) {
  const t = tables.tasks;
  if (!database) {
    return [];
  }
  const m = tables.milestones;
  const verification = readRun(database)?.verification;
  const rows = database.orm
    .select({
      id: t.id,
      status: t.status,
      revision: t.revision,
      milestone: m.id,
      milestoneStatus: m.status,
      milestoneDependencies: m.dependencies,
      taskDependencies: sql<string>`coalesce(json_extract(${t.spec}, '$.dependsOn'), '[]')`,
      objective: sql<string>`substr(json_extract(${t.spec}, '$.objective'), 1, 160)`,
    })
    .from(t)
    .innerJoin(m, eq(m.id, t.milestone))
    .orderBy(m.sequence, t.position, t.sequence)
    .all();
  const accepted = new Set<string>();
  for (const row of rows) {
    if (row.status === "accepted") {
      accepted.add(row.id);
    }
    if (row.milestoneStatus === "accepted") {
      accepted.add(row.milestone);
    }
  }
  return rows.map((row) => ({
    ...row,
    final: row.id === verification,
    blockers: [
      ...dependencyGraphSchema.parse(JSON.parse(row.taskDependencies)),
      ...dependencyGraphSchema.parse(JSON.parse(row.milestoneDependencies)),
    ].filter((id) => !accepted.has(id)),
  }));
}

type Rows = ReturnType<typeof progressRows>;
function taskLine(row: Rows[number]): string {
  const status = row.status === "finished" ? "awaiting review" : row.status;
  const waiting =
    row.status === "ready" && row.blockers.length
      ? `waiting for ${row.blockers.join(", ")}`
      : status;
  return safeText(
    `${row.milestone} / ${row.id} r${row.revision} [${waiting}]${row.final ? " final verification:" : ""} ${row.objective}`,
  ).replaceAll("\n", " ");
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

export function registerProgress(
  pi: ExtensionAPI,
  rows: () => Rows,
  active: () => boolean,
  detail: (id: string) => string | undefined,
): void {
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
        const labels = tasks.map(taskLine);
        const choice = await context.ui.select("Project tasks (select to inspect)", labels);
        const task = choice && tasks[labels.indexOf(choice)];
        const report = task && detail(task.id);
        if (report) {
          await showText(context, safeText(redact(report)), "Task and check results");
        }
      } else {
        context.ui.notify("No project tasks yet.", "info");
      }
    },
  });
}
