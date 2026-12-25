import { describe, expect, it } from "vitest"

import {
  selectAttention,
  selectCapacity,
  type CapacityWindow,
  type ProviderCapacity,
} from "@/lib/overview-presentation"
import { HOUR, NOW, codex, progress, provider, session, weekly } from "@/test/overview-fixtures"

function attentionText(capacity: ProviderCapacity): string | undefined {
  return selectAttention([{ plugin: codex, capacity }]).items[0]?.text
}

function atRisk(label: string, runsOutMs: number | null): CapacityWindow {
  return {
    label,
    window: { windowId: label, state: "known", used: 90, limit: 100, format: { kind: "percent" } },
    freshness: "fresh",
    resetPassed: false,
    isExhausted: false,
    risk: {
      runsOutMs,
      runsOutText: runsOutMs === null ? null : `Runs out in ${runsOutMs / HOUR}h 0m`,
    },
    paceText: null,
  }
}

const capacityOf = (...windows: CapacityWindow[]): ProviderCapacity => ({
  freshness: "fresh",
  hasData: true,
  windows,
  moreWindows: [],
  otherLines: [],
})

describe("limits at risk", () => {
  it("names the limit that runs out first, with the time shown for that limit", () => {
    // Weekly: 4 of 7 days, 90 used, so about 10h 40m. Session: 3 of 5 hours, 90 used, so 20m.
    const plugin = provider("codex", "Codex", [weekly(90), session(90)])
    const capacity = selectCapacity(plugin, "used", NOW)
    expect(capacity.windows.map((item) => item.risk?.runsOutText)).toEqual([
      "Runs out in 10h 40m",
      "Runs out in 20m",
    ])
    expect(attentionText(capacity)).toBe("Session: runs out in 20m at this pace")
  })

  it("compares times and not their text", () => {
    expect(
      attentionText(capacityOf(atRisk("Weekly", 10 * HOUR), atRisk("Session", 2 * HOUR)))
    ).toBe("Session: runs out in 2h 0m at this pace")
  })

  it.each([
    ["first", [atRisk("Session", null), atRisk("Weekly", HOUR)]],
    ["last", [atRisk("Weekly", HOUR), atRisk("Session", null)]],
  ])("prefers a known time when the unknown one is %s", (_, windows) => {
    expect(attentionText(capacityOf(...windows))).toBe("Weekly: runs out in 1h 0m at this pace")
  })

  it("keeps the first limit when no time is known", () => {
    expect(attentionText(capacityOf(atRisk("Session", null), atRisk("Weekly", null)))).toBe(
      "Session may run out before the reset"
    )
  })

  it("keeps the list order for equal times", () => {
    expect(attentionText(capacityOf(atRisk("Weekly", HOUR), atRisk("Session", HOUR)))).toBe(
      "Weekly: runs out in 1h 0m at this pace"
    )
  })

  it("ignores limits that are not at risk", () => {
    const plugin = provider("codex", "Codex", [progress("Credits", 1), session(90)])
    expect(attentionText(selectCapacity(plugin, "used", NOW))).toMatch(/^Session:/)
  })
})
