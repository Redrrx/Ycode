import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { saveRoleModel, type RoleConfig } from "../config/load.ts";
import { decisionModels } from "./decision-provider.ts";

type Role = "worker" | "summarizer" | "decision";
interface Choice {
  provider: string;
  id: string;
  name: string;
}
const off = "Disable Decision";
const searchProviders = new Map([
  ["Search OpenRouter models…", "openrouter"],
  ["Search OpenCode models…", "opencode"],
]);
const key = (m: Choice) => `${m.provider}/${m.id}`;

export function searchModels<T extends Choice>(models: readonly T[], query: string): T[] {
  const words = query.toLowerCase().trim().split(/\s+/u);
  return models.filter((model) => {
    const name = `${key(model)} ${model.name}`.toLowerCase();
    return words.every((word) => name.includes(word));
  });
}

function catalog(role: Role, context: ExtensionContext): Choice[] {
  const registry = context.modelRegistry;
  if (role !== "decision") {
    return registry.getAll();
  }
  const router = registry.getProvider("openrouter");
  return [...registry.getModelsOfType("classifier"), ...(router ? decisionModels(router) : [])];
}

function defaultModels(role: Role, context: ExtensionContext, models: Choice[]) {
  if (role === "decision") {
    return models.filter((m) => context.modelRegistry.getProviderAuthStatus(m.provider).configured);
  }
  if (context.scopedModels.length) {
    return context.scopedModels.map(({ model }) => model);
  }
  return context.modelRegistry.getAvailable();
}

async function chooseModel(role: Role, context: ExtensionContext, search: string) {
  const models = catalog(role, context).filter(
    (m) => !["worker", "summarizer", "decision"].includes(m.provider),
  );
  const choices = new Map(models.map((m) => [key(m), m]));
  const available = defaultModels(role, context, models);
  const actions = [...searchProviders]
    .filter(([, p]) => models.some((m) => m.provider === p))
    .map(([label]) => label);
  let matches = models;
  if (!search) {
    const names = [...new Set(available.map(key).filter((id) => choices.has(id)))].sort();
    const choice = await context.ui.select(`Choose ${role} model`, [
      ...names.slice(0, 1),
      ...actions,
      ...(role === "decision" ? [off] : []),
      ...names.slice(1),
    ]);
    if (!choice) {
      return undefined;
    }
    if (choice === off) {
      return off;
    }
    const provider = searchProviders.get(choice);
    if (!provider) {
      return choices.get(choice);
    }
    const query = await context.ui.input(`Search ${provider} models (name or ID)`);
    if (query === undefined) {
      return undefined;
    }
    search = query;
    matches = models.filter((m) => m.provider === provider);
  }
  const ids = [...new Set(searchModels(matches, search).map(key))].sort();
  if (!ids.length) {
    throw new Error(`No ${role} models match ${JSON.stringify(search)}.`);
  }
  const choice = await context.ui.select(`Choose ${role} model`, ids);
  return choice ? choices.get(choice) : undefined;
}

export async function pickRoleModel(
  role: Role,
  config: RoleConfig,
  context: ExtensionContext,
  search: string,
): Promise<boolean> {
  const model = await chooseModel(role, context, search);
  if (!model) {
    return false;
  }
  if (model === off) {
    await saveRoleModel(role, "");
    delete config[role].provider;
    config[role].model = "";
    context.ui.notify("Decision disabled.", "info");
    return true;
  }
  await saveRoleModel(role, model.id, model.provider);
  Object.assign(config[role], { provider: model.provider, model: model.id });
  const auth = context.modelRegistry.getProviderAuthStatus(model.provider);
  context.ui.notify(
    auth.configured
      ? `${role}: ${key(model)}`
      : `${role}: ${key(model)}. Run /login ${model.provider}.`,
    auth.configured ? "info" : "warning",
  );
  return true;
}
