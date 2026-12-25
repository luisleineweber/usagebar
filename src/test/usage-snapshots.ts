import type { QuotaWindow, UsageSnapshot } from "../lib/domain"

const observedAtMs = Date.parse("2026-06-01T10:00:00Z")
const session = (used: number): QuotaWindow => ({
  windowId: "session",
  state: "known",
  used,
  limit: 100,
  format: { kind: "percent" },
  resetsAt: "2026-06-01T11:00:00Z",
  periodDurationMs: 18_000_000,
})

const healthy: UsageSnapshot = {
  version: 1,
  instance: { providerId: "codex", instanceId: "work" },
  provenance: { source: "provider", observedAtMs, freshness: "fresh" },
  windows: [session(45)],
}

export const snapshots = {
  healthy,
  personal: {
    ...healthy,
    instance: { providerId: "codex", instanceId: "personal" },
    windows: [session(12)],
  },
  missing: { ...healthy, windows: [{ windowId: "session", state: "missing" }] },
  unknown: { ...healthy, windows: [{ windowId: "session", state: "unknown" }] },
  unsupported: { ...healthy, windows: [{ windowId: "session", state: "unsupported" }] },
  inactive: { ...healthy, windows: [{ windowId: "session", state: "inactive" }] },
  zero: { ...healthy, windows: [session(0)] },
  exhausted: { ...healthy, windows: [session(100)] },
  stale: { ...healthy, provenance: { ...healthy.provenance, freshness: "stale" } },
  retained: {
    ...healthy,
    provenance: { ...healthy.provenance, freshness: "retained" },
    error: "providerResponse",
  },
  outage: { ...healthy, windows: [], error: "providerResponse" },
  simultaneous: {
    ...healthy,
    windows: [
      session(45),
      {
        ...session(75),
        windowId: "weekly",
        periodDurationMs: 604_800_000,
        resetsAt: "2026-06-07T11:00:00Z",
      },
    ],
  },
  afterReset: {
    ...healthy,
    provenance: { ...healthy.provenance, observedAtMs: observedAtMs + 3_600_000 },
    windows: [{ ...session(0), resetsAt: "2026-06-01T16:00:00Z" }],
  },
} satisfies Record<string, UsageSnapshot>
