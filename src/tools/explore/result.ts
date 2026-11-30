export interface Finding {
  path: string;
  sourceHash: string;
  kind: "source" | "manifest";
  declarations: { name: string; kind: string; line: number }[];
  references: string[];
  unresolvedReferences: string[];
  referenceAnalysis?: {
    status: "analyzed" | "partial" | "unsupported" | "unavailable";
    total: number;
    offset: number;
    nextOffset: number | null;
    notes?: string[];
  };
  content: string;
  truncated: boolean;
  segment?: { startOffset: number; endOffset: number; startLine: number };
  range?: {
    startLine: number;
    endLine: number;
    nextLine: number | null;
    partialLine?: number;
  };
}

export interface ExplorationResult {
  workspaceId: string;
  goal: string;
  workspace: string;
  scope: string;
  status: "findings" | "partial" | "empty";
  stopReason: string;
  findings: Finding[];
  tree?: string;
  coverage: Record<string, number>;
  decisionCalls: number;
  warnings: string[];
  notices?: string[];
  note: string;
}

export const COVERAGE_NOTE =
  "Paths are workspace-relative. Inventory respects ignore rules and exclusions; it does not prove absence. code_inspect can read any known text path inside scope, including documentation and configuration outside the inventory. Binary or oversized files are rejected. No cross-task source cache.";
