import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { AsyncLocalStorage } from "node:async_hooks";

// Pi reimports the extension on reload. Share the key, not the enabled state, across sessions.
const key = Symbol.for("ycode.unload-context");
const shared: typeof globalThis & { [key]?: AsyncLocalStorage<{ unloading: boolean }> } =
  globalThis;
shared[key] ??= new AsyncLocalStorage<{ unloading: boolean }>();
const reloadScope = shared[key];

export function isUnloadingYcode(): boolean {
  return reloadScope.getStore()?.unloading === true;
}

export async function reloadWithoutYcode(context: ExtensionCommandContext): Promise<void> {
  const scope = { unloading: true };
  try {
    await reloadScope.run(scope, () => context.reload());
  } finally {
    scope.unloading = false;
  }
}
