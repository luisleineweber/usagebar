import React, { lazy } from "react";
import ReactDOM from "react-dom/client";
import { error as logError, warn as logWarn } from "@tauri-apps/plugin-log";
import { App } from "./App";
import { LazyView } from "./components/lazy-view";
import "./index.css";

// The tray entry must not load the code of the other windows.
const SettingsWindowApp = lazy(() =>
  import("./settings-window-app").then((module) => ({ default: module.SettingsWindowApp })),
);
const WorkspaceWindowApp = lazy(() =>
  import("./workspace-window-app").then((module) => ({ default: module.WorkspaceWindowApp })),
);

function WindowApp() {
  switch (new URLSearchParams(window.location.search).get("window")) {
    case "settings":
      return (
        <LazyView label="Settings">
          <SettingsWindowApp />
        </LazyView>
      );
    case "workspace":
      return (
        <LazyView label="Workspace">
          <WorkspaceWindowApp />
        </LazyView>
      );
    default:
      return <App />;
  }
}

// Forward console.error and console.warn to Tauri log file
function stringify(arg: unknown): string {
  if (arg === null) return "null";
  if (arg === undefined) return "undefined";
  if (typeof arg === "string") return arg;
  if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

const originalError = console.error;
console.error = (...args: unknown[]) => {
  originalError(...args);
  logError(args.map(stringify).join(" ")).catch(() => {});
};

const originalWarn = console.warn;
console.warn = (...args: unknown[]) => {
  originalWarn(...args);
  logWarn(args.map(stringify).join(" ")).catch(() => {});
};

// UsageBar provides its own provider menu where needed. Never expose the WebView's
// browser actions (save, print, inspect, and similar) in the desktop app.
document.addEventListener("contextmenu", (event) => event.preventDefault(), { capture: true })

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <WindowApp />
  </React.StrictMode>,
);
