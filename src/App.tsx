import React, { useEffect, useState, useRef } from "react";
import { useFridayStore, useFriday, acceptRunEvent, recordLatency } from "@/lib/store";
import { acceptVoiceCommand, acceptVoicePartial, acceptVoiceState } from "@/lib/voice-events";
import type { VoiceStateEvent, VoiceTranscriptEvent } from "@/lib/voice-recording";
import type { RunEvent } from "@/lib/workspace-native";
import { invokeCommand } from "@/lib/ipc";
import { playInstantAcousticCue } from "@/lib/phrasebank";
import { isAudioActive } from "@/lib/kokoro";
import { VoiceShortcut } from "@/lib/voice-shortcut";

import { Palette } from "@/surfaces/palette/Palette";
import { DailyWorkHost } from "@/components/work/DailyWorkHost";
import { ChatArtifactHost } from "@/components/chat/ChatArtifactShelf";
import { WorkbenchContextMenu } from "@/components/workbench/WorkbenchContextMenu";
import { runWorkbenchContextAction } from "@/lib/workbench-context-actions";
import { FridayOSShell } from "@/surfaces/os/FridayOSShell";
import { useWindowMode } from "@/lib/window-mode";
import { useSettings } from "@/lib/settings";
import { useExtensions } from "@/lib/extensions";
import { subscribeNotchExtensionPublisher } from "@/lib/notch-extension-surfaces";
import { surfaceLabel } from "@/lib/ipc";
import { shouldShowGuide } from "@/lib/onboarding";
import { AsciiLoader } from "@/components/ui/ascii-loader";
import { emitFridayNotchFullscreenReady, FRIDAY_NOTCH_STATE_EVENT, FRIDAY_NOTCH_STATE_REQUEST_EVENT, notchStateSnapshot, NotchBar } from "@/components/hud/NotchBar";
import { applyNotchAction, FRIDAY_NOTCH_ACTION_EVENT, type NotchAction } from "@/lib/notch-bridge";
import { toast } from "sonner";

const OnboardingModal = React.lazy(() =>
  import("@/surfaces/onboarding/OnboardingModal").then((m) => ({ default: m.OnboardingModal }))
);
const LandingShowcase = React.lazy(() =>
  import("@/surfaces/landing/LandingShowcase").then((m) => ({ default: m.LandingShowcase }))
);

const getTauriWindowLabel = (): string => {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    return "browser";
  }
  try {
    const internals = (window as unknown as {
      __TAURI_INTERNALS__?: {
        metadata?: {
          currentWindow?: { label?: string };
          currentWebview?: { label?: string };
        };
      };
    }).__TAURI_INTERNALS__;
    return (
      internals?.metadata?.currentWindow?.label ||
      internals?.metadata?.currentWebview?.label ||
      "main"
    );
  } catch {
    return "main";
  }
};

export const App: React.FC = () => {
  const {
    tab: activeSurface,
    setActiveSurface,
    setActiveConsoleTab,
    paletteOpen,
    setPaletteOpen,
    startVoiceCapture,
    stopVoiceCapture,
    bargeIn,
    updateAudioRms,
    loadBackendData,
    orb: orbState,
    setOrbState,
    mode: inputMode,
    setInputMode,
    wakeWord,
  } = useFridayStore();
  const spatialHudActive = useWindowMode((s) => s.spatial);
  const windowError = useWindowMode((s) => s.error);

  const [windowLabel, setWindowLabel] = useState<string>(() => getTauriWindowLabel());
  const [showShowcase, setShowShowcase] = useState<boolean>(false);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(shouldShowGuide);
  const [voiceShortcut] = useState(() => new VoiceShortcut(getTauriWindowLabel() === "browser" ? "browser" : "native"));
  const isNotchWindow = windowLabel === "notch";

  useEffect(() => {
    if (isNotchWindow) return;
    const revealFullscreen = () => {
      emitFridayNotchFullscreenReady();
    };
    const handleTriggerHudBoot = async () => {
      if (useWindowMode.getState().spatial) await useWindowMode.getState().exitSpatial();
      else if (await useWindowMode.getState().enterSpatial()) emitFridayNotchFullscreenReady();
    };
    const handleFullscreenKey = (event: KeyboardEvent) => {
      if (event.key !== "F11" || event.repeat) return;
      event.preventDefault();
      if (event.ctrlKey && event.shiftKey) {
        if (useWindowMode.getState().spatial) void useWindowMode.getState().exitSpatial();
        else void handleTriggerHudBoot();
      } else void useWindowMode.getState().toggleFullscreen();
    };
    const syncFullscreen = () => {
      const fullscreen = Boolean(document.fullscreenElement);
      useWindowMode.getState().sync(fullscreen);
      if (!fullscreen && useWindowMode.getState().spatial) void useWindowMode.getState().exitSpatial();
    };
    window.addEventListener("keydown", handleFullscreenKey);
    document.addEventListener("fullscreenchange", syncFullscreen);
    let disposed = false;
    let unlistenResize: (() => void) | undefined;
    if ("__TAURI_INTERNALS__" in window) {
      void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
        const nativeWindow = getCurrentWindow();
        const sync = async () => {
          try { const fullscreen = await nativeWindow.isFullscreen(); if (!disposed) useWindowMode.getState().sync(fullscreen); }
          catch (error) { console.warn("Window state unavailable", error); }
        };
        await sync();
        const stop = await nativeWindow.onResized(() => { void sync(); });
        if (disposed) stop(); else unlistenResize = stop;
      });
    }
    window.addEventListener("friday:trigger-hud-boot", handleTriggerHudBoot);
    window.addEventListener("friday:fullscreen-ready", revealFullscreen);
    return () => {
      window.removeEventListener("keydown", handleFullscreenKey);
      disposed = true;
      unlistenResize?.();
      document.removeEventListener("fullscreenchange", syncFullscreen);
      window.removeEventListener("friday:trigger-hud-boot", handleTriggerHudBoot);
      window.removeEventListener("friday:fullscreen-ready", revealFullscreen);
    };
  }, [isNotchWindow]);

  const handleExitHud = async () => {
    await useWindowMode.getState().exitSpatial();
  };

  const handleWorkbenchContextAction = (action: Parameters<typeof runWorkbenchContextAction>[0]) => {
    void runWorkbenchContextAction(action).catch((failure: unknown) => {
      toast.error("Could not complete that action", { description: failure instanceof Error ? failure.message : String(failure) });
    });
  };

  useEffect(() => {
    const handleOpenOnboarding = () => setShowOnboarding(true);
    window.addEventListener("friday:open-onboarding", handleOpenOnboarding);


    return () => {
      window.removeEventListener("friday:open-onboarding", handleOpenOnboarding);
    };
  }, [startVoiceCapture, stopVoiceCapture]);

  useEffect(() => {
    if (isNotchWindow) {
      void useSettings.getState().hydrate();
      return;
    }
    void useSettings.getState().hydrate();
    void useExtensions.getState().hydrate();
    loadBackendData();
    if (wakeWord.enabled) {
      invokeCommand("start_wake_word", { sensitivity: wakeWord.sensitivity }).catch(() => {});
    }
    try {
      if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
        import("@tauri-apps/api/webviewWindow").then(({ getCurrentWebviewWindow }) => {
          const win = getCurrentWebviewWindow();
          if (win?.label) {
            setWindowLabel(win.label);
          }
        });
      }
    } catch {
      // Browser fallback
    }
  }, [isNotchWindow, setActiveSurface, loadBackendData]);

  useEffect(() => {
    if (!isNotchWindow) return subscribeNotchExtensionPublisher();
  }, [isNotchWindow]);

  // The native Notch is a separate webview, so mirror only its bounded voice/work
  // snapshot instead of assuming Zustand state is shared between windows.
  useEffect(() => {
    if (isNotchWindow || !("__TAURI_INTERNALS__" in window)) return;
    let disposed = false;
    let stopRequest: (() => void) | undefined;
    let stopAction: (() => void) | undefined;
    let lastSignature = "";
    const emitSnapshot = async (force = false) => {
      const payload = notchStateSnapshot();
      const signature = JSON.stringify(payload);
      if ((!force && signature === lastSignature) || disposed) return;
      lastSignature = signature;
      try {
        const { emitTo } = await import("@tauri-apps/api/event");
        if (!disposed) await emitTo("notch", FRIDAY_NOTCH_STATE_EVENT, payload);
      } catch {
        // The browser fixture and early native startup can lack the event bridge.
      }
    };
    const unsubscribe = useFriday.subscribe(() => { void emitSnapshot(); });
    const unsubscribeSettings = useSettings.subscribe(() => { void emitSnapshot(); });
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      stopRequest = await listen(FRIDAY_NOTCH_STATE_REQUEST_EVENT, () => { void emitSnapshot(true); });
      if (disposed) { stopRequest(); return; }
      stopAction = await listen<NotchAction>(FRIDAY_NOTCH_ACTION_EVENT, event => { if (!disposed) applyNotchAction(event.payload); });
      if (disposed) stopAction();
      else void emitSnapshot();
    }).catch(() => {});
    return () => {
      disposed = true;
      unsubscribe();
      unsubscribeSettings();
      stopRequest?.();
      stopAction?.();
    };
  }, [isNotchWindow]);

  // Active audio RMS and speech monitoring (0% CPU at idle per Constitution)
  useEffect(() => {
    if (isNotchWindow) return;
    if (orbState === "idle") return;

    let mounted = true;
    const interval = setInterval(async () => {
      if (!mounted) return;

      try {
        const audioData = await invokeCommand<{ mic_rms: number; output_rms: number }>("get_audio_rms");
        if (audioData && typeof audioData.mic_rms === "number") {
          updateAudioRms(audioData.mic_rms);
        }
      } catch {
        // ignore
      }

      if (orbState === "speaking") {
        try {
          const speaking = await invokeCommand<boolean>("is_speaking");
          if (!speaking && !isAudioActive() && mounted) {
            setOrbState("idle");
          }
        } catch {
          // ignore
        }
      }
    }, 60);

    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [isNotchWindow, orbState, setOrbState, updateAudioRms]);

  // Global OS-level hotkey and voice event listeners dispatched from Tauri backend
  useEffect(() => {
    if (isNotchWindow) return;
    const unlisten: (() => void)[] = [];
    let disposed = false;
    const register = (stop: () => void) => { if (disposed) stop(); else unlisten.push(stop); };

    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      import("@tauri-apps/api/event").then(({ listen }) => {
        void listen<RunEvent>("run-event", event => acceptRunEvent(event.payload)).then(register);
        void listen<VoiceStateEvent>("friday://voice-state", event => acceptVoiceState(event.payload)).then(register);
        const handleVoiceToggleShortcut = (state: string) => {
          const action = state === "pressed"
            ? voiceShortcut.press("native", useFriday.getState().orb === "listening")
            : state === "released" ? voiceShortcut.release("native") : null;
          if (action === "start") startVoiceCapture();
          if (action === "stop") stopVoiceCapture();
        };

        listen<string>("global-shortcut-voice-toggle", (event) => {
          handleVoiceToggleShortcut(event.payload);
        }).then(register);

        listen<string>("global-shortcut-alt-space", (event) => {
          handleVoiceToggleShortcut(event.payload);
        }).then(register);

        listen<string>("global-shortcut-console", () => {
          // No-op for now, dashboard is always visible
        }).then(register);

        listen<string>("global-shortcut-dictation", () => {
          setInputMode(useFriday.getState().mode === "dictation" ? "command" : "dictation");
        }).then(register);

        listen<string>("switch-console-tab", (event) => {
          if (event.payload) {
            setActiveConsoleTab(event.payload as "chat" | "automations" | "skills" | "memory" | "audit" | "settings");
          }
        }).then(register);

        listen<{ wake_word: string; timestamp_ms: number } | string>("friday://wake-word-detected", () => {
          playInstantAcousticCue();
          setOrbState("listening");
          useFriday.getState().setOrb("listening");
          useFriday.getState().setPartial("Listening...");
          // Keep the current app focused; the Notch mirrors capture activity.
          startVoiceCapture();
        }).then(register);

        listen<VoiceTranscriptEvent>("friday://voice-partial", event => acceptVoicePartial(event.payload)).then(register);
        listen<VoiceTranscriptEvent>("friday://voice-command", event => { void acceptVoiceCommand(event.payload); }).then(register);
      });
    }

    return () => {
      disposed = true;
      unlisten.forEach((fn) => fn());
    };
  }, [isNotchWindow, windowLabel, setActiveConsoleTab, setInputMode, setOrbState, startVoiceCapture, stopVoiceCapture]);

  useEffect(() => {
    if (isNotchWindow) return;
    const handleOpenConsole = () => setActiveConsoleTab("chat");
    const handleKeyDown = (e: KeyboardEvent) => {
      // Panic Kill Switch: Ctrl+Alt+Shift+F
      if (e.ctrlKey && e.altKey && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        void useFridayStore.getState().killSwitch();
        return;
      }

      // Command Palette Toggle: Ctrl+K / Cmd+K (window-level)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(!paletteOpen);
        return;
      }

      // Instant Voice Barge-In / Interrupt on Escape
      if (e.key === "Escape" && orbState !== "idle") {
        e.preventDefault();
        bargeIn();
        return;
      }

      // Toggle Console: Alt+Shift+Space (No-op in new architecture as it's always open)
      if (e.altKey && e.shiftKey && e.code === "Space") {
        e.preventDefault();
        return;
      }

      // Toggle Dictation Mode: Alt+Shift+D (§"Three modes, never ambiguous")
      if (e.altKey && e.shiftKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        setInputMode(inputMode === "dictation" ? "command" : "dictation");
        return;
      }

      // Toggle Project Mode: Alt+Shift+P
      if (e.altKey && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        const nextMode = inputMode === "project" ? "command" : "project";
        setInputMode(nextMode);
        if (nextMode === "project") {
          setActiveConsoleTab("projects");
        }
        return;
      }

      // Primary Voice Push-To-Talk & Toggle: Alt+Shift (with Alt+Space fallback)
      const isAltShiftPress =
        (e.altKey && (e.key === "Shift" || e.code === "ShiftLeft" || e.code === "ShiftRight")) ||
        (e.shiftKey && (e.key === "Alt" || e.code === "AltLeft" || e.code === "AltRight"));

      const isAltSpacePress = e.altKey && !e.shiftKey && (e.code === "Space" || e.key === " ");

      if (isAltShiftPress || isAltSpacePress) {
        e.preventDefault();
        e.stopPropagation();
        if (windowLabel!=="browser") return
        const action = voiceShortcut.press("browser", useFriday.getState().orb === "listening");
        if (action === "start") startVoiceCapture();
        if (action === "stop") stopVoiceCapture();
        return;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (windowLabel !== "browser") return;
      // Process keyup if it was initiated as an Alt+Shift or Alt+Space PTT
      const isAltShiftOrSpaceRelease =
        e.key === "Shift" ||
        e.key === "Alt" ||
        e.code === "ShiftLeft" ||
        e.code === "ShiftRight" ||
        e.code === "AltLeft" ||
        e.code === "AltRight" ||
        e.code === "Space" ||
        e.key === " ";

      if (isAltShiftOrSpaceRelease) {
        if (voiceShortcut.release("browser") === "stop") {
          e.preventDefault();
          e.stopPropagation();
          stopVoiceCapture();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    window.addEventListener("keyup", handleKeyUp, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      window.removeEventListener("keyup", handleKeyUp, { capture: true });
    };
  }, [isNotchWindow, windowLabel, activeSurface, paletteOpen, setPaletteOpen, orbState, inputMode, setInputMode, startVoiceCapture, stopVoiceCapture, bargeIn]);

  if (isNotchWindow) {
    return (
      <div className="friday-notch-window" aria-label="FRIDAY command island host">
        <NotchBar />
      </div>
    );
  }


  return (
    <div className="friday-app-root relative w-full h-full overflow-hidden font-sans bg-[hsl(var(--canvas))]">
      <FridayOSShell active={spatialHudActive} onExitFullscreen={handleExitHud} />
      {windowError && <div className="window-error" role="alert">Window mode could not change: {windowError}</div>}

      {windowLabel === "browser" && <NotchBar />}

      <Palette />
      <DailyWorkHost />
      <ChatArtifactHost />
      <WorkbenchContextMenu enabled={windowLabel === "main" || windowLabel === "browser"} onAction={handleWorkbenchContextAction} />
      <React.Suspense fallback={null}>
        {showOnboarding && (
          <OnboardingModal
            isOpen={showOnboarding}
            onClose={() => setShowOnboarding(false)}
          />
        )}
        {showShowcase && (
          <LandingShowcase
            isOpen={showShowcase}
            onClose={() => setShowShowcase(false)}
            onLaunchBar={() => {
              setShowShowcase(false);
            }}
            onLaunchConsole={() => {
              setShowShowcase(false);
            }}
          />
        )}
      </React.Suspense>
    </div>
  );
};

export default App;

