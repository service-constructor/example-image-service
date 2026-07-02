// Saga demo scenarios. The mini-app picks one; it travels in the quote metadata
// (metadata.scenario) and the platform echoes it to /execute, so this service
// can drive every path the orchestrator supports:
//
//   sync-success      /execute -> SUCCESS                       -> COMPLETED
//   sync-fail         /execute -> FAILED                        -> RELEASED (refund)
//   async-success     /execute -> PENDING, webhook SUCCESS      -> COMPLETED
//   async-fail        /execute -> PENDING, webhook FAILED       -> RELEASED (refund)
//   retry-success     /execute -> 503 for N attempts then OK    -> COMPLETED
//   retry-exhausted   /execute -> 503 every attempt             -> RELEASED (retries exhausted)
//   reconcile-done    /execute -> PENDING, no webhook, /status DONE     -> COMPLETED (reconciler)
//   reconcile-notdone /execute -> PENDING, no webhook, /status NOT_DONE -> RELEASED  (reconciler)
//   stuck-unknown     /execute -> PENDING, no webhook, /status UNKNOWN  -> stays PENDING

export type ScenarioId =
  | "sync-success"
  | "sync-fail"
  | "async-success"
  | "async-fail"
  | "retry-success"
  | "retry-exhausted"
  | "reconcile-done"
  | "reconcile-notdone"
  | "stuck-unknown";

export interface ScenarioDef {
  id: ScenarioId;
  title: string;
  // How /execute resolves the order.
  kind: "sync" | "async-callback" | "async-reconcile" | "retry";
  // For sync: the immediate verdict. For retry: the eventual verdict.
  verdict: "SUCCESS" | "FAILED";
  // For retry scenarios: how many leading attempts return 503 before verdict.
  // retry-exhausted uses Infinity (always 503).
  failAttempts?: number;
  // For async-reconcile: what /status reports (drives the reconciler).
  reconcileStatus?: "DONE" | "NOT_DONE" | "UNKNOWN";
}

export const SCENARIOS: Record<ScenarioId, ScenarioDef> = {
  "sync-success": { id: "sync-success", title: "Sync · success", kind: "sync", verdict: "SUCCESS" },
  "sync-fail": { id: "sync-fail", title: "Sync · fail (refund)", kind: "sync", verdict: "FAILED" },
  "async-success": { id: "async-success", title: "Async webhook · success", kind: "async-callback", verdict: "SUCCESS" },
  "async-fail": { id: "async-fail", title: "Async webhook · fail (refund)", kind: "async-callback", verdict: "FAILED" },
  "retry-success": { id: "retry-success", title: "Retry then success", kind: "retry", verdict: "SUCCESS", failAttempts: 2 },
  "retry-exhausted": { id: "retry-exhausted", title: "Retry exhausted (refund)", kind: "retry", verdict: "FAILED", failAttempts: Infinity },
  "reconcile-done": { id: "reconcile-done", title: "Recovery · reconciler DONE", kind: "async-reconcile", verdict: "SUCCESS", reconcileStatus: "DONE" },
  "reconcile-notdone": { id: "reconcile-notdone", title: "Recovery · reconciler NOT_DONE", kind: "async-reconcile", verdict: "FAILED", reconcileStatus: "NOT_DONE" },
  "stuck-unknown": { id: "stuck-unknown", title: "Stuck · status UNKNOWN", kind: "async-reconcile", verdict: "FAILED", reconcileStatus: "UNKNOWN" },
};

export const DEFAULT_SCENARIO: ScenarioId = "sync-success";

export function resolveScenario(id: string | undefined): ScenarioDef {
  if (id && id in SCENARIOS) return SCENARIOS[id as ScenarioId];
  return SCENARIOS[DEFAULT_SCENARIO];
}
