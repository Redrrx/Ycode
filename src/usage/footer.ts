import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { safeText } from "../activity/data.ts";

function entryUsage(entry: SessionEntry) {
  if (entry.type === "usage" || entry.type === "compaction" || entry.type === "branch_summary") {
    return entry.usage;
  }
  if (
    entry.type === "message" &&
    (entry.message.role === "assistant" || entry.message.role === "toolResult")
  ) {
    return entry.message.usage;
  }
  return undefined;
}

function sessionCost(entries: SessionEntry[]): string {
  let total = 0;
  let estimated = false;
  for (const entry of entries) {
    const usage = entryUsage(entry);
    if (!usage) {
      continue;
    }
    if (!Number.isFinite(usage.cost?.total)) {
      return "USD unavailable";
    }
    total += usage.cost.total;
    estimated ||= usage.cost.totalFromProvider !== true;
  }
  return `USD ${total.toFixed(3)}${estimated ? " (est.)" : ""}`;
}

function installCostFooter(context: ExtensionContext, onDispose: () => void) {
  const session = context.sessionManager;
  context.ui.setFooter((tui, theme, data) => {
    const unsubscribe = data.onBranchChange(() => tui.requestRender());
    let leaf: string | null | undefined;
    let cost = "";
    let name: string | undefined;
    return {
      invalidate() {
        leaf = undefined;
      },
      dispose() {
        unsubscribe();
        onDispose();
      },
      render(width) {
        const current = session.getLeafId();
        if (leaf !== current) {
          cost = sessionCost(session.getEntries());
          name = session.getSessionName();
          leaf = current;
        }
        const branch = data.getGitBranch();
        const location =
          session.getCwd() + (branch ? ` (${branch})` : "") + (name ? ` • ${name}` : "");
        const statuses = [...data.getExtensionStatuses().values()].join(" ");
        return [location, cost, statuses]
          .filter(Boolean)
          .map((line) =>
            truncateToWidth(theme.fg("dim", safeText(line).replaceAll("\n", " ")), width),
          );
      },
    };
  });
}

export function registerDebugFooter(pi: ExtensionAPI, active: () => boolean) {
  let debug = false;
  let restore: (() => void) | undefined;
  const install = (context: ExtensionContext) => {
    if (context.mode !== "tui" || debug || restore) {
      return;
    }
    installCostFooter(context, () => {
      restore = undefined;
    });
    restore = () => context.ui.setFooter(undefined);
  };
  pi.registerCommand("ycodedebug", {
    description: "Toggle Pi's detailed usage footer for this session: /ycodedebug [on|off]",
    async handler(args, context) {
      if (!active() || context.mode !== "tui") {
        context.ui.notify("/ycodedebug requires an active Ycode TUI session.", "warning");
        return;
      }
      const value = args.trim();
      if (value && value !== "on" && value !== "off") {
        context.ui.notify("Usage: /ycodedebug [on|off]", "warning");
        return;
      }
      debug = value ? value === "on" : !debug;
      if (debug) {
        restore?.();
      } else {
        install(context);
      }
      context.ui.notify(debug ? "Detailed Pi footer on." : "USD-only usage footer on.", "info");
    },
  });
  return { install, restore: () => restore?.() };
}
