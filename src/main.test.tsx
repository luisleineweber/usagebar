import { describe, expect, it, vi } from "vitest"

const renderMock = vi.fn()
const createRootMock = vi.fn(() => ({ render: renderMock }))

vi.mock("react-dom/client", () => ({
  default: {
    createRoot: createRootMock,
  },
}))

vi.mock("@tauri-apps/plugin-log", () => ({
  error: vi.fn(() => Promise.resolve()),
  warn: vi.fn(() => Promise.resolve()),
}))

vi.mock("@/App", () => ({
  App: () => "app",
}))

vi.mock("@/settings-window-app", () => ({
  SettingsWindowApp: () => "settings",
}))

vi.mock("@/workspace-window-app", () => ({
  WorkspaceWindowApp: () => "workspace",
}))

describe("main", () => {
  it("mounts app", async () => {
    vi.resetModules()
    document.body.innerHTML = '<div id="root"></div>'
    await import("@/main")
    expect(createRootMock).toHaveBeenCalled()
    expect(renderMock).toHaveBeenCalled()

    const contextMenuEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    document.dispatchEvent(contextMenuEvent)
    expect(contextMenuEvent.defaultPrevented).toBe(true)
  }, 30000)
})
