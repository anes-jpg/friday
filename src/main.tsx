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

void useProjects.getState().hydrate().then(() => useSavedPlaces.getState().hydrate());

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={workspaceQueryClient}><FridayMotion><App /></FridayMotion></QueryClientProvider>
  </React.StrictMode>
);
