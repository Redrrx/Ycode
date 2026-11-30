import {
  ModelRuntime,
  SessionManager,
  SettingsManager,
  createAgentSession,
  createExtensionRuntime,
  type ExtensionContext,
  type ResourceLoader,
  type Skill,
} from "@earendil-works/pi-coding-agent";
import type { TaskActivity } from "../activity/task.ts";
import { validateEffort, WORKER_LIMITS } from "../config/constants.ts";
import type { RoleConfig } from "../config/load.ts";
import type { ProjectDatabase } from "../project/database.ts";
import { createDirectoryStore } from "../project/directories.ts";
import { createExecutionStore } from "../project/execution.ts";
import type { HistoryStore } from "../project/history.ts";
import type { WriteJournal } from "../project/writes.ts";
import { createResultArchive } from "../project/result-archive.ts";
import { createArchiveTools, resultReader } from "../tools/archived.ts";
import { workerPrompt } from "../prompts.ts";
import { createWorkerTools } from "../tools/catalog.ts";
import { createExecutionTools } from "../tools/execution/tools.ts";
import { createSearchState } from "../tools/explore/state.ts";
import { createWorkspaceIndex } from "../tools/explore/workspace-index.ts";
import { workspaceIndex } from "../tools/explore/workspaces.ts";
import { createTaskCompletion } from "../tools/finish.ts";
import { installWorkerUsage } from "../usage/observer.ts";
import type { TaskSpec } from "../workflow/protocol.ts";
import { withRoleEffort } from "./model-effort.ts";
import { installWorkingContext } from "./context.ts";
import { createRoleProvider } from "./providers.ts";
import { readRoleInstructions } from "./role-instructions.ts";
import { skillPrompt, skillTool } from "./skills.ts";
function workerResources(skills: Skill[], instructions: string): ResourceLoader {
  const runtime = createExtensionRuntime();

  return {
    getExtensions: () => ({ extensions: [], errors: [], runtime }),
    getSkills: () => ({ skills, diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => workerPrompt() + instructions + skillPrompt(skills),
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources: () => undefined,
    reload: async () => undefined,
  };
}

async function roleKey(
  context: ExtensionContext,
  role: "worker" | "decision",
  source: string,
  signal: AbortSignal,
) {
  const credentials = await context.modelRegistry
    .getProviderAuth(source)
    .catch((error: unknown) => {
      signal.throwIfAborted();
      if (role === "worker") {
        throw error;
      }
      return undefined;
    });
  const key = credentials?.auth.apiKey;
  if (!key && role === "worker") {
    throw new Error(`Missing Worker credentials. Run /login ${source}.`);
  }
  return key;
}

async function workerRuntime(
  context: ExtensionContext,
  config: RoleConfig,
  signal: AbortSignal,
): Promise<ModelRuntime> {
  const runtime = await ModelRuntime.create({ modelsPath: null, refreshOnCreate: false, signal });

  for (const role of ["worker", "decision"] as const) {
    signal.throwIfAborted();
    if (role === "decision" && !config.decision.model) {
      continue;
    }
    const source = config[role].provider;
    const providerId = source ?? role;
    const provider = context.modelRegistry.getProvider(providerId);
    if (!provider) {
      if (role === "decision") {
        continue;
      }
      throw new Error(`Worker provider unavailable: ${providerId}`);
    }
    if (source && !(role === "decision" && source === "openrouter")) {
      runtime.registerNativeProvider(provider);
      continue;
    }
    const key = await roleKey(context, role, providerId, signal);
    if (key) {
      runtime.registerNativeProvider(
        source ? createRoleProvider(provider, role, config) : provider,
      );
      await runtime.setRuntimeApiKey(role, key);
    }
  }

  return runtime;
}

export async function createWorker(
  context: ExtensionContext,
  config: RoleConfig,
  taskSpec: TaskSpec,
  signal: AbortSignal,
  activity: TaskActivity,
  workspaces = createWorkspaceIndex(),
  journal?: WriteJournal,
  history?: HistoryStore,
  database?: ProjectDatabase,
  revision = 1,
  skills: Skill[] = [],
) {
  if (!config.worker.model) {
    throw new Error("Choose a model with /model worker before starting a task.");
  }
  const runtime = await workerRuntime(context, config, signal);
  const model = runtime.getModel(config.worker.provider ?? "worker", config.worker.model);
  if (!model) {
    throw new Error(`Worker model is unavailable: ${config.worker.model}`);
  }

  const exploration = createSearchState(workspaces);
  const execution =
    database && taskSpec.execution?.commands
      ? createExecutionTools(
          config,
          taskSpec,
          activity,
          exploration,
          createExecutionStore(database, taskSpec.id, revision),
          signal,
        )
      : undefined;
  const completion = createTaskCompletion(taskSpec, () =>
    (execution?.completedCheckRuns() ?? []).map((item) => item.check),
  );
  const archive = createResultArchive(context.cwd, taskSpec.id, revision);
  const capture = createArchiveTools(archive);
  const customTools = [
    resultReader(archive),
    ...createWorkerTools(config, taskSpec, activity, exploration, journal, {
      history,
      directories: database ? { store: createDirectoryStore(database), revision } : undefined,
      execution,
      completion,
    }),
    ...(skills.length ? [skillTool(() => skills)] : []),
  ].map(capture.wrap);
  const tools = customTools.map((tool) => tool.name);

  signal.throwIfAborted();
  const created = await createAgentSession({
    cwd: context.cwd,
    model,
    modelRuntime: runtime,
    thinkingLevel: validateEffort("worker", model, config.worker.effort),
    resourceLoader: workerResources(skills, await readRoleInstructions(context, "Worker", signal)),
    sessionManager: SessionManager.inMemory(context.cwd),
    settingsManager: SettingsManager.inMemory({
      compaction: { enabled: false },
      retry: { enabled: true, maxRetries: WORKER_LIMITS.providerRetries },
    }),
    tools,
    customTools,
  });
  const { agent } = created.session;
  agent.streamFunction = withRoleEffort(agent.streamFunction, config.worker.effort);
  capture.install(created.session);
  completion.install(created.session);
  installWorkerUsage(created.session);
  installWorkingContext(created.session, exploration, (usage) => activity.contextProjection(usage));
  return { ...created, archive, workspaces: workspaceIndex(exploration), execution, completion };
}
