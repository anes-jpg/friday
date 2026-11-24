import React, { useEffect, useMemo, useState } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { useFridayStore } from "@/lib/store";
import { useFriday } from "@/lib/store";
import { useProjects } from "@/lib/projects";
import { useSavedPlaces } from "@/lib/saved-places";
import { useDailyWork } from "@/lib/daily-work";
import { openWorkRecord, resumeProject } from "@/lib/work-navigation";
import { workspaceRoutes } from "@/surfaces/console/navigation";
import { useWindowMode } from "@/lib/window-mode";
import { useWorkbench } from "@/lib/workbench";
import { toast } from "sonner";
import { ArrowUpRight, FolderOpen, MessageSquare, FileText, Settings2, Clock, Puzzle, Zap, MapPin } from "lucide-react";

export type PaletteAction = {
  id: string;
  label: string;
  group: "Actions" | "Navigation" | "Recent" | "Settings" | "Projects" | "Tasks & notes" | "Saved places" | "Conversations" | "Captures" | "Routines" | "Memory" | "Skills" | "Automations";
  keywords?: string;
  shortcut?: string;
  run: () => void;
};

export interface PaletteProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  actions?: PaletteAction[];
  docked?: boolean;
  onOpenSettings?: () => void;
}

export function Palette({
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  actions: customActions,
  onOpenSettings,
}: PaletteProps) {
  const {
    paletteOpen,
    setPaletteOpen,
    openConsoleTab,
    submitQuery,
    simulateVoiceTurn,
    startVoiceCapture,
    stopVoiceCapture,
    bargeIn,
    mode: inputMode,
    setInputMode,
    orb: orbState,
  } = useFridayStore();

  const isOpen = controlledOpen !== undefined ? controlledOpen : paletteOpen;
  const projects = useProjects(state => state.projects);
  const workspaceItems = useProjects(state => state.items);
  const savedPlaces = useSavedPlaces(state => state.places);
  const threads = useFriday(state => state.threads);
  const facts = useFriday(state => state.facts);
  const skills = useFriday(state => state.skills);
  const automations = useFriday(state => state.automations);
  const fullscreen = useWindowMode(state => state.fullscreen);
  const [search, setSearch] = useState("");
  const [recentIds, setRecentIds] = useState<string[]>(() => {
    try { const stored: unknown = JSON.parse(localStorage.getItem("friday-command-recents-v1") || "[]"); return Array.isArray(stored) ? stored.filter((id: unknown): id is string => typeof id === "string").slice(0, 6) : [] } catch { return [] }
  });
  useEffect(() => { if (isOpen) setSearch("") }, [isOpen]);
  const { captures, routines, preferences } = useDailyWork();
  const handleOpenChange = (nextOpen: boolean) => {
    if (controlledOnOpenChange) {
      controlledOnOpenChange(nextOpen);
    } else {
      setPaletteOpen(nextOpen);
    }
  };

  const defaultActions: PaletteAction[] = useMemo(() => [
    { id: "cmd-stop-all", label: "Stop everything", group: "Actions", keywords: "panic cancel pause automations speech", shortcut: "Ctrl+Alt+Shift+F", run: () => { void useFriday.getState().killSwitch() } },
    { id: "cmd-workspace-files", label: "Open workspace files", group: "Actions", keywords: "file browse import", run: () => window.dispatchEvent(new Event("friday:choose-workspace-files")) },
    { id: "cmd-workspace-explorer", label: "Show or hide project explorer", group: "Actions", keywords: "files folders sidebar", run: () => { const state = useWorkbench.getState(); state.configure({ explorer: !state.layout.explorer }) } },
    { id: "cmd-workspace-horizontal", label: "Split side by side", group: "Actions", keywords: "layout horizontal panes", run: () => useWorkbench.getState().configure({ direction: "horizontal", maximized: "none" }) },
    { id: "cmd-workspace-vertical", label: "Split top and bottom", group: "Actions", keywords: "layout vertical panes", run: () => useWorkbench.getState().configure({ direction: "vertical", maximized: "none" }) },
    { id: "cmd-workspace-save", label: "Save layout", group: "Actions", keywords: "workspace panes", run: () => useWorkbench.getState().saveLayout() },
    { id: "cmd-workspace-restore", label: "Restore layout", group: "Actions", keywords: "workspace panes", run: () => useWorkbench.getState().restoreLayout() },
    { id: "cmd-fullscreen", label: fullscreen ? "Exit fullscreen" : "Enter fullscreen", group: "Actions", shortcut: "F11", run: () => { void useWindowMode.getState().toggleFullscreen() } },
    { id: "cmd-control-room", label: "Open spatial control room", group: "Navigation", shortcut: "Ctrl+Shift+F11", run: () => window.dispatchEvent(new CustomEvent("friday:trigger-hud-boot")) },
    { id: "daily-capture", label: "Quick capture", group: "Actions", shortcut: preferences.shortcut, run: () => useDailyWork.getState().openCapture() },
    { id: "daily-search", label: "Search workspace", group: "Actions", run: () => useDailyWork.setState({ searchOpen: true }) },
    { id: "daily-today", label: "Today — inbox and continue working", group: "Navigation", run: () => openWorkRecord("", "today") },
    { id: "daily-routines", label: "Manage desktop routines", group: "Actions", run: () => useDailyWork.setState({ routineOpen: true }) },
    // --- ACTIONS ---
    {
      id: "cmd-screen-read",
      label: "screen.read — Inspect Active Window & OCR",
      group: "Actions",
      run: () => submitQuery("Inspect active window and extract visible text"),
    },
    {
      id: "cmd-clipboard-get",
      label: "clipboard.get — Read Current Clipboard",
      group: "Actions",
      run: () => submitQuery("Read what is currently in my clipboard"),
    },
    {
      id: "cmd-voice-toggle",
      label: orbState === "listening" ? "voice.stop — Stop Microphone" : "voice.start — Start Microphone",
      group: "Actions",
      shortcut: "Alt+Shift",
      run: () => {
        if (orbState === "listening") {
          stopVoiceCapture();
        } else {
          startVoiceCapture();
        }
      },
    },
    {
      id: "cmd-barge-in",
      label: "voice.stop — Barge-In / Interrupt Speech & Action",
      group: "Actions",
      shortcut: "Esc",
      run: () => bargeIn(),
    },
    {
      id: "cmd-dictation",
      label: `voice.mode — Switch to ${inputMode === "dictation" ? "Command" : "Dictation"} Mode`,
      group: "Actions",
      shortcut: "Alt+Shift+D",
      run: () => setInputMode(inputMode === "dictation" ? "command" : "dictation"),
    },
    {
      id: "cmd-project-mode",
      label: `project.mode — Switch to ${inputMode === "project" ? "Command" : "Project"} Mode`,
      group: "Actions",
      shortcut: "Alt+Shift+P",
      run: () => {
        const nextMode = inputMode === "project" ? "command" : "project";
        setInputMode(nextMode);
        if (nextMode === "project") {
          openConsoleTab("projects");
        }
      },
    },
    {
      id: "cmd-fs-rename",
      label: "fs.move — Rename & Organize Desktop Screenshots",
      group: "Actions",
      run: () => submitQuery("Rename every screenshot on my desktop to its date and move them to Assets"),
    },
    {
      id: "cmd-standup",
      label: "skill:standup-digest — Generate Daily Standup",
      group: "Actions",
      run: () => submitQuery("What did I change yesterday, then write my standup"),
    },
    {
      id: "cmd-focus-block",
      label: "system.focus — Start 45-Minute Focus Block",
      group: "Actions",
      run: () => submitQuery("Start a 45-minute focus block"),
    },
    {
      id: "cmd-shell-test",
      label: "shell.run — Execute Allowlisted Test Suite",
      group: "Actions",
      run: () => submitQuery("Run the tests and only tell me what failed"),
    },
    {
      id: "cmd-voice-sim",
      label: "voice.simulate — Trigger Voice Interaction Demo",
      group: "Actions",
      run: () => simulateVoiceTurn(),
    },

    // --- NAVIGATION ---
    {
      id: "nav-chat",
      label: "Go to Chat / Operator",
      group: "Navigation",
      shortcut: "1",
      run: () => openConsoleTab("chat"),
    },
    {
      id: "nav-automations",
      label: "Go to Automations",
      group: "Navigation",
      shortcut: "2",
      run: () => openConsoleTab("automations"),
    },
    {
      id: "nav-memory",
      label: "Go to Memory Graph",
      group: "Navigation",
      shortcut: "3",
      run: () => openConsoleTab("memory"),
    },
    {
      id: "nav-review",
      label: "Go to Code Review & Diffs",
      group: "Navigation",
      shortcut: "4",
      run: () => openConsoleTab("review"),
    },
    {
      id: "nav-skills",
      label: "Go to Installed Skills",
      group: "Navigation",
      shortcut: "5",
      run: () => openConsoleTab("skills"),
    },
    {
      id: "nav-audit",
      label: "Go to Security Audit Log",
      group: "Navigation",
      shortcut: "6",
      run: () => openConsoleTab("audit"),
    },
    {
      id: "nav-settings",
      label: "Go to System Settings",
      group: "Navigation",
      shortcut: "7",
      run: () => (onOpenSettings ? onOpenSettings() : openConsoleTab("settings")),
    },
    {
      id: "nav-browser",
      label: "Go to Browser Operator",
      group: "Navigation",
      shortcut: "8",
      run: () => openConsoleTab("browser"),
    },
    {
      id: "nav-beast",
      label: "Go to Beast (Code Intelligence & Search)",
      group: "Navigation",
      shortcut: "9",
      run: () => openConsoleTab("beast"),
    },
    {
      id: "nav-delphi",
      label: "Go to Delphi (Developer Workbench)",
      group: "Navigation",
      run: () => openConsoleTab("delphi"),
    },

    // --- RECENT ---
    {
      id: "recent-test",
      label: "Run test harness and check diagnostics",
      group: "Recent",
      run: () => submitQuery("Run cargo check and test suite"),
    },
    {
      id: "recent-git",
      label: "Inspect repository git status",
      group: "Recent",
      run: () => submitQuery("Show modified files and git status"),
    },

    // --- SETTINGS ---
    {
      id: "set-models",
      label: "Configure AI Model Providers & Keys",
      group: "Settings",
      run: () => openConsoleTab("settings"),
    },
    {
      id: "set-voice",
      label: "Configure Microphone, VAD & Wake Word",
      group: "Settings",
      run: () => openConsoleTab("settings"),
    },
    {
      id: "set-audition",
      label: "Audition Voice Profiles (Jessica / Glados / Onyx)",
      group: "Settings",
      run: () => openConsoleTab("settings"),
    },
  ], [
    orbState,
    inputMode,
    stopVoiceCapture,
    startVoiceCapture,
    bargeIn,
    setInputMode,
    submitQuery,
    simulateVoiceTurn,
    openConsoleTab,
    onOpenSettings,
    preferences.shortcut,
    fullscreen,
  ]);

  const openWork = (projectId: string, view: string, itemId?: string) => {
    openWorkRecord(projectId, view, itemId);
  };
  const recordActions: PaletteAction[] = [
    ...facts.map(fact => ({ id: `memory-${fact.id}`, label: fact.subject, keywords: fact.value, group: "Memory" as const, run: () => { sessionStorage.setItem("friday-open-memory", fact.id); openConsoleTab("memory"); window.dispatchEvent(new CustomEvent("friday:open-memory", { detail: fact.id })) } })),
    ...skills.map(skill => ({ id: `skill-${skill.id}`, label: skill.name, keywords: skill.description, group: "Skills" as const, run: () => openConsoleTab("skills") })),
    ...automations.map(automation => ({ id: `automation-${automation.id}`, label: automation.name, group: "Automations" as const, run: () => openConsoleTab("automations") })),
    ...captures.map(capture => ({ id: `capture-${capture.id}`, label: capture.title, group: "Captures" as const, run: () => useDailyWork.getState().openCapture(capture) })),
    ...routines.map(routine => ({ id: `routine-${routine.id}`, label: `Open routine: ${routine.name}`, group: "Routines" as const, run: () => { sessionStorage.setItem("friday-open-routine", routine.id); useDailyWork.setState({ routineOpen: true }) } })),
    ...useDailyWork.getState().resumes.map(record => ({ id: `resume-${record.id}`, label: `Continue ${record.name}`, group: "Projects" as const, run: () => resumeProject(record) })),
    ...projects.map(project => ({ id: `project-${project.id}`, label: project.name, group: "Projects" as const, run: () => openWork(project.id, "overview") })),
    ...workspaceItems.filter(item => ["task", "note"].includes(item.type)).map(item => ({ id: `item-${item.id}`, label: `${item.title} · ${projects.find(project => project.id === item.projectId)?.name || "Project"}`, keywords: item.description, group: "Tasks & notes" as const, run: () => openWork(item.projectId, item.type === "note" ? "notes" : "tasks", item.id) })),
    ...savedPlaces.map(place => ({ id: `place-${place.id}`, label: place.name, group: "Saved places" as const, run: () => { openConsoleTab("map"); window.dispatchEvent(new CustomEvent("friday:select-place", { detail: place })); sessionStorage.setItem("friday-open-place", JSON.stringify(place)); } })),
    ...threads.map(thread => ({ id: `thread-${thread.id}`, label: thread.title, group: "Conversations" as const, run: () => { useFriday.getState().setActiveThread(thread.id); openConsoleTab("chat"); } })),
  ];
  const routeActions: PaletteAction[] = Object.values(workspaceRoutes).flat().filter(route => !defaultActions.some(action => action.id === `nav-${route.id}`)).map(route => ({ id: `nav-${route.id}`, label: `Go to ${route.label}`, group: "Navigation", run: () => openConsoleTab(route.id) }));
  const effectiveActions = customActions || [...defaultActions.filter(action => !action.id.startsWith("recent-")), ...routeActions, ...recordActions];
  const recent = recentIds.flatMap(id => { const action = effectiveActions.find(item => item.id === id); return action ? [{ ...action, id: `recent-${id}`, group: "Recent" as const }] : [] });
  const visibleActions = search.trim() ? effectiveActions : [...recent, ...effectiveActions];
  const groups = ["Recent", "Navigation", "Actions", "Projects", "Tasks & notes", "Captures", "Routines", "Memory", "Skills", "Automations", "Saved places", "Conversations", "Settings"] as const;
  const execute = (action: PaletteAction) => {
    handleOpenChange(false);
    try {
      action.run();
      const id = action.id.replace(/^recent-/, "");
      const next = [id, ...recentIds.filter(item => item !== id)].slice(0, 6);
      setRecentIds(next);
      try { localStorage.setItem("friday-command-recents-v1", JSON.stringify(next)) } catch { /* Commands remain usable without recent storage. */ }
    } catch (failure) { toast.error(failure instanceof Error ? failure.message : String(failure)) }
  };

  return (
    <CommandDialog
      open={isOpen}
      onOpenChange={handleOpenChange}
      title="FRIDAY command palette"
      description="Search your workspace, memories, actions, and destinations"
      className="friday-palette wm-command-palette top-[16vh] translate-y-0 overflow-hidden rounded-2xl p-0 sm:max-w-[560px]"
      showCloseButton={false}
    >
      <div className="wm-command-search">
        <CommandInput
          placeholder="Search files, projects, and commands…"
          value={search}
          onValueChange={setSearch}
          className="wm-command-input"
        />
      </div>
      <CommandList className="wm-command-list">
        <CommandEmpty className="py-6 text-center text-xs text-[hsl(var(--muted))]">
          No matching command.
        </CommandEmpty>
        {groups.map((group, index) => {
          const items = visibleActions.filter((action) => action.group === group);
          if (!items.length) return null;
          return (
            <div key={group}>
              {index > 0 && <CommandSeparator className="my-1 border-[hsl(var(--line))]" />}
              <CommandGroup heading={group}>
                {items.map((action) => {
                  // Watermelon command-search: icon, sentence-case label, trailing keycap.
                  const Icon = group === "Projects" ? FolderOpen : group === "Conversations" ? MessageSquare : group === "Settings" ? Settings2 : group === "Recent" ? Clock : group === "Skills" ? Puzzle : group === "Saved places" ? MapPin : group === "Actions" ? Zap : group === "Navigation" ? ArrowUpRight : FileText;
                  return (
                  <CommandItem
                    key={action.id}
                    value={`${group} ${action.label} ${action.keywords || ""} ${action.id}`}
                    onSelect={() => execute(action)}
                    className="wm-command-row"
                  >
                    <Icon aria-hidden="true" /><span className="truncate">{action.label}</span>
                    {action.shortcut && (
                      <CommandShortcut className="wm-command-shortcut">
                        <kbd>{action.shortcut}</kbd>
                      </CommandShortcut>
                    )}
                  </CommandItem>
                )})}
              </CommandGroup>
            </div>
          );
        })}
      </CommandList>
      <footer className="palette-footer"><span><kbd>↑ ↓</kbd> Navigate <kbd>Enter</kbd> Open</span><span>{effectiveActions.length} destinations & commands <kbd>Esc</kbd> Close</span></footer>
    </CommandDialog>
  );
}

export default Palette;
