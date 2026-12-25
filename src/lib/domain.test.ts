import { expect, it } from "vitest"
import { snapshots } from "../test/usage-snapshots"

it("preserves explicit zero and unavailable states on the wire", () => {
  const wire = JSON.parse(JSON.stringify(snapshots))
  expect(wire.zero.windows[0].used).toBe(0)
  for (const state of ["unknown", "missing", "unsupported", "inactive"]) {
    expect(wire[state].windows[0]).toEqual({ windowId: "session", state })
  }
  expect(wire.retained.error).toBe(wire.outage.error)
  expect(wire.retained.provenance.freshness).toBe("retained")
  expect(wire.retained.windows).toEqual(wire.healthy.windows)
  expect(wire.outage.windows).toEqual([])
})

it("separates instances, parallel windows and consecutive reset periods", () => {
  const { healthy, personal, simultaneous, afterReset } = snapshots
  expect(healthy.instance.instanceId).not.toBe(personal.instance.instanceId)
  expect(new Set(simultaneous.windows.map((w) => w.windowId)).size).toBe(2)
  expect(Date.parse(healthy.windows[0].resetsAt!)).toBe(afterReset.provenance.observedAtMs)
  expect(afterReset.windows[0].resetsAt).not.toBe(healthy.windows[0].resetsAt)
})
