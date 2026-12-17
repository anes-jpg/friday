import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { QueryClientProvider } from "@tanstack/react-query";
import { workspaceQueryClient } from "./lib/query";
import "./styles/theme.css";
import "./styles/operator-refinement.css";
import { useProjects } from "./lib/projects";
import { useSavedPlaces } from "./lib/saved-places";
import { FridayMotion } from "./components/motion/FridayMotion";
import "./styles/motion-system.css";
import "./styles/frosted-shell.css";
import "./styles/frosted-chat.css";
import "./styles/frosted-workspaces.css";
import "./styles/brand-studio.css";
import "./styles/client-follow-ups.css";
import "./styles/run-recovery.css";
import "./styles/command-center.css";
import "./styles/notch-bar.css";

function startupWindowKind(): "workspace" | "notch" | "unavailable" {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return "workspace";
  try {
    const metadata = (window as unknown as {
      __TAURI_INTERNALS__?: {
        metadata?: { currentWindow?: { label?: unknown }; currentWebview?: { label?: unknown } };
      };
    }).__TAURI_INTERNALS__?.metadata;
    // Native identity takes precedence over URL surface hints and the webview fallback.
    const label = metadata?.currentWindow?.label || metadata?.currentWebview?.label;
    if (typeof label !== "string" || !label) return "unavailable";
    return label === "notch" ? "notch" : "workspace";
  } catch {
    // An unidentified native window must not start a second workspace accidentally.
    return "unavailable";
  }
}

const windowKind = startupWindowKind();
if (windowKind === "workspace") {
  void useProjects.getState().hydrate().then(() => useSavedPlaces.getState().hydrate());
}
const application = windowKind === "unavailable"
  ? <div className="grid h-full place-items-center p-6" role="alert">FRIDAY could not identify this window. Close it and reopen FRIDAY.</div>
  : <App />;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={workspaceQueryClient}>
      {windowKind === "workspace" ? <FridayMotion>{application}</FridayMotion> : application}
    </QueryClientProvider>
  </React.StrictMode>
);
