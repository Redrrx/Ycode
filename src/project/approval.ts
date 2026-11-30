import { redact, safeText } from "../activity/data.ts";
import type { TaskSpec } from "../workflow/protocol.ts";
import { openRun } from "./run.ts";
import type { parseProjectAction, ProjectTask } from "./schema.ts";
import type { TaskStore } from "./tasks.ts";

export type ConfirmDispatch = (scope: string) => Promise<boolean>;
type Action = NonNullable<ReturnType<typeof parseProjectAction>>;

function taskScope(spec: Omit<TaskSpec, "id">, label: string) {
  const commands = spec.execution?.commands ? "commands allowed" : "no commands";
  const network = spec.execution?.network ? ", network allowed" : "";
  const checks = spec.checks.length ? ` · checks: ${spec.checks.join(", ")}` : "";
  return safeText(
    redact(`${label}: ${spec.objective} [${spec.mode}, ${commands}${network}]${checks}`),
  ).replaceAll("\n", " ");
}

function savedScope(task: ProjectTask) {
  return taskScope(task.spec, `${task.milestone}/${task.id} r${task.revision}`);
}

function selectedTasks(store: TaskStore, ids: string[]) {
  return ids.map((id) => {
    const task = store.get(id);
    if (!task) {
      throw new Error(`Unknown task: ${id}`);
    }
    return task;
  });
}

function dispatchScope(store: TaskStore, action: Action): string[] | undefined {
  switch (action.action) {
    case "task":
      return [taskScope(action.task, "New task")];
    case "start_run":
      return [
        `Start run. Final verification: ${safeText(action.verification).replaceAll("\n", " ")}`,
        ...selectedTasks(store, action.tasks).map(savedScope),
      ];
    case "resume_run": {
      const run = openRun(store.database);
      if (run?.status !== "paused") {
        throw new Error("No paused run to resume");
      }
      return [
        `Resume run ${run.id}. Final verification: ${run.verification}`,
        ...selectedTasks(
          store,
          run.tasks.map((task) => task.id),
        )
          .filter((task) => task.status !== "accepted")
          .map(savedScope),
      ];
    }
    case "run": {
      const task = store.get(action.id);
      if (task) {
        return [savedScope(task)];
      }
      const members = store.tasks(action.id);
      if (!members.length) {
        throw new Error(`Unknown task or milestone: ${action.id}`);
      }
      return ["Run one eligible task from this milestone:", ...members.map(savedScope)];
    }
    case "clarify": {
      const task = store.get(action.id);
      if (!task) {
        throw new Error(`Unknown task: ${action.id}`);
      }
      return [
        taskScope(task.spec, `${task.id} r${task.revision + 1}`),
        `Correction: ${safeText(redact(action.question)).replaceAll("\n", " ")}`,
      ];
    }
    default:
      return undefined;
  }
}

export async function approveDispatch(
  store: TaskStore,
  action: Action,
  confirm: ConfirmDispatch,
): Promise<boolean> {
  const scope = dispatchScope(store, action);
  return (
    !scope ||
    (await confirm(
      [
        ...scope,
        "Only start if this scope is intended. Allowed commands run with your user permissions.",
      ].join("\n"),
    ))
  );
}
