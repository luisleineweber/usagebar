import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const tauri = vi.hoisted(() => ({ isVisible: vi.fn(), listen: vi.fn() }))
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }))
vi.mock("@tauri-apps/api/event", () => ({ listen: tauri.listen }))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isVisible: tauri.isVisible }),
}))

import { useLiveResource } from "@/hooks/use-live-resource"
import { createTauriEvents, type TauriEvents } from "@/test/tauri-events"

const EVENT = "usage-data:changed"
const EVENTS = [EVENT]

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error | string) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

describe("useLiveResource", () => {
  let events: TauriEvents
  const load = vi.fn<(key: string) => Promise<string>>()

  beforeEach(() => {
    events = createTauriEvents()
    tauri.listen.mockImplementation(events.listen)
    tauri.isVisible.mockResolvedValue(true)
  })

  const render = (initialProps = { key: "a", enabled: true }) =>
    renderHook(
      ({ key, enabled }) =>
        useLiveResource({ key, load: () => load(key), events: EVENTS, enabled }),
      { initialProps }
    )
  const focus = () => act(async () => void window.dispatchEvent(new Event("focus")))

  it("moves from loading to ready, and to refreshing after an event", async () => {
    load.mockResolvedValueOnce("one")
    const { result } = render()
    expect(result.current.state).toEqual({ status: "loading" })
    await waitFor(() => expect(result.current.state).toMatchObject({ data: "one" }))

    const second = deferred<string>()
    load.mockReturnValueOnce(second.promise)
    await events.emit(EVENT)
    expect(result.current.state).toMatchObject({ status: "ready", data: "one", refreshing: true })
    await act(async () => second.resolve("two"))
    expect(result.current.state).toMatchObject({ status: "ready", data: "two", refreshing: false })
  })

  it("keeps the last data next to the error of a failed refresh", async () => {
    load.mockResolvedValueOnce("one").mockRejectedValue("database is locked")
    const { result } = render()
    await waitFor(() => expect(result.current.state.status).toBe("ready"))
    for (let failure = 0; failure < 2; failure += 1) {
      await events.emit(EVENT)
      expect(result.current.state).toMatchObject({
        status: "error",
        message: "database is locked",
        retained: { data: "one" },
      })
    }
  })

  it("has no retained data when the first load fails", async () => {
    load.mockRejectedValueOnce("no such command")
    const { result } = render()
    await waitFor(() =>
      expect(result.current.state).toEqual({
        status: "error",
        message: "no such command",
        retained: null,
      })
    )
    load.mockResolvedValueOnce("one")
    await act(() => result.current.reload())
    expect(result.current.state).toMatchObject({ status: "ready", data: "one" })
  })

  it("ignores the late answer of an older key", async () => {
    const old = deferred<string>()
    load.mockReturnValueOnce(old.promise).mockResolvedValueOnce("new")
    const { result, rerender } = render()
    await waitFor(() => expect(load).toHaveBeenCalledWith("a"))
    rerender({ key: "b", enabled: true })
    await waitFor(() => expect(result.current.state).toMatchObject({ data: "new" }))
    await act(async () => old.resolve("old"))
    expect(result.current.state).toMatchObject({ status: "ready", data: "new" })
  })

  it("joins events during a request into one more request", async () => {
    const first = deferred<string>()
    load.mockReturnValueOnce(first.promise).mockResolvedValue("latest")
    const { result } = render()
    await waitFor(() => expect(load).toHaveBeenCalledOnce())
    for (let count = 0; count < 5; count += 1) await events.emit(EVENT)
    expect(load).toHaveBeenCalledOnce()
    await act(async () => first.resolve("first"))
    await waitFor(() => expect(result.current.state).toMatchObject({ data: "latest" }))
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("resolves a reload only after the newest request", async () => {
    load.mockResolvedValueOnce("one")
    const { result } = render()
    await waitFor(() => expect(result.current.state.status).toBe("ready"))
    const older = deferred<string>()
    const newer = deferred<string>()
    load.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    const settled = vi.fn()
    await act(async () => {
      void result.current.reload().then(settled)
      void result.current.reload()
      older.resolve("older")
    })
    expect(settled).not.toHaveBeenCalled()
    await act(async () => newer.resolve("newer"))
    expect(settled).toHaveBeenCalledOnce()
    expect(result.current.state).toMatchObject({ data: "newer" })
  })

  it("loads nothing in a hidden window and catches up on focus", async () => {
    tauri.isVisible.mockResolvedValue(false)
    load.mockResolvedValue("one")
    const { result } = render()
    await waitFor(() => expect(tauri.isVisible).toHaveBeenCalled())
    await events.emit(EVENT)
    expect(load).not.toHaveBeenCalled()

    tauri.isVisible.mockResolvedValue(true)
    await focus()
    await waitFor(() => expect(result.current.state.status).toBe("ready"))
    expect(load).toHaveBeenCalledOnce()
    await focus()
    expect(load).toHaveBeenCalledOnce()
  })

  it("loads nothing while it is disabled and only missed changes afterwards", async () => {
    load.mockResolvedValue("one")
    const { result, rerender } = render({ key: "a", enabled: false })
    await waitFor(() => expect(events.count(EVENT)).toBe(1))
    await events.emit(EVENT)
    expect(load).not.toHaveBeenCalled()

    rerender({ key: "a", enabled: true })
    await waitFor(() => expect(result.current.state.status).toBe("ready"))
    rerender({ key: "a", enabled: false })
    rerender({ key: "a", enabled: true })
    await act(async () => {})
    expect(load).toHaveBeenCalledOnce()
  })

  it("refreshes old data on focus", async () => {
    load.mockResolvedValue("one")
    const { result } = render()
    await waitFor(() => expect(result.current.state.status).toBe("ready"))
    const now = Date.now()
    vi.spyOn(Date, "now").mockReturnValue(now + 120_000)
    await focus()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("unsubscribes on unmount, also when the subscription settles later", async () => {
    load.mockResolvedValue("one")
    const { unmount } = render()
    await waitFor(() => expect(events.count(EVENT)).toBe(1))
    unmount()
    expect(events.count(EVENT)).toBe(0)

    const late = deferred<() => void>()
    const unlisten = vi.fn()
    tauri.listen.mockReturnValueOnce(late.promise)
    render().unmount()
    await act(async () => late.resolve(unlisten))
    expect(unlisten).toHaveBeenCalledOnce()
  })
})
