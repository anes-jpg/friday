import React from "react";
import {
  Mic,
  MicOff,
  Lock,
  Cpu,
  Radio,
  AlertCircle,
  Volume2,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type FridayOrbState = "idle" | "offline" | "listening" | "thinking" | "speaking" | "error";

export const TITLE_CASE_STATUS_LABELS: Record<FridayOrbState, string> = {
  idle: "Idle",
  offline: "Offline",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
  error: "Error",
};

export interface TopBarProps {
  status: FridayOrbState;
  modelName?: string;
  isBlackoutMode?: boolean;
  isMuted?: boolean;
  onToggleMute?: () => void;
  onToggleBlackout?: () => void;
  cpuPercent?: number;
  memoryMb?: number;
  latencyMs?: number;
  className?: string;
}

const statusToneStyles: Record<
  FridayOrbState,
  { dotClass: string; badgeClass: string; icon: typeof Radio }
> = {
  idle: {
    dotClass: "bg-ink-muted/50",
    badgeClass: "bg-surface border-line text-ink-muted",
    icon: Radio,
  },
  offline: {
    dotClass: "bg-ink-muted/30",
    badgeClass: "bg-surface/50 border-line text-ink-muted/60",
    icon: Radio,
  },
  listening: {
    dotClass: "bg-signal animate-pulse",
    badgeClass: "bg-signal/10 border-signal/30 text-signal",
    icon: Mic,
  },
  thinking: {
    dotClass: "bg-signal animate-pulse",
    badgeClass: "bg-signal/10 border-signal/30 text-signal",
    icon: Radio,
  },
  speaking: {
    dotClass: "bg-signal animate-pulse",
    badgeClass: "bg-signal/10 border-signal/30 text-signal",
    icon: Volume2,
  },
  error: {
    dotClass: "bg-rose-500",
    badgeClass: "bg-rose-500/10 border-rose-500/30 text-rose-400",
    icon: AlertCircle,
  },
};

export const TopBar: React.FC<TopBarProps> = ({
  status,
  modelName = "FRIDAY Operator",
  isBlackoutMode = false,
  isMuted = false,
  onToggleMute,
  onToggleBlackout,
  cpuPercent,
  memoryMb,
  latencyMs,
  className,
}) => {
  const statusLabel = TITLE_CASE_STATUS_LABELS[status] || "Idle";
  const tone = statusToneStyles[status] || statusToneStyles.idle;
  const StatusIcon = tone.icon;

  return (
    <header
      role="banner"
      aria-label="FRIDAY Navigation and Telemetry TopBar"
      className={cn(
        "flex items-center justify-between px-4 py-2.5 bg-surface border-b border-line text-ink select-none",
        className
      )}
    >
      {/* Left: Identity, Status Label, and Blackout Seal */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-xs tracking-wider uppercase font-mono text-ink">
            FRIDAY
          </span>
          <span className="text-line-strong font-mono text-xs">/</span>
          <span className="text-xs text-ink-muted font-mono truncate max-w-[140px] sm:max-w-xs">
            {modelName}
          </span>
        </div>

        {/* Friendly Title Case Status Badge */}
        <div
          aria-live="polite"
          className={cn(
            "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-medium tracking-tight transition-[transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
            tone.badgeClass
          )}
        >
          <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", tone.dotClass)} />
          <StatusIcon className="h-3 w-3 shrink-0" />
          <span>{statusLabel}</span>
        </div>

        {/* Blackout Mode PRIVATE Seal */}
        {isBlackoutMode && (
          <div
            role="status"
            aria-label="Blackout privacy mode active"
            title="Blackout Mode Active: Outbound network blocked, forcing local execution"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-amber-400 text-[10px] font-mono font-semibold uppercase tracking-wider"
          >
            <Lock className="h-2.5 w-2.5" />
            <span>PRIVATE</span>
          </div>
        )}
      </div>

      {/* Right: Telemetry & Quick Toggles */}
      <div className="flex items-center gap-3">
        {/* Hardware & Latency Telemetry */}
        {(cpuPercent !== undefined || memoryMb !== undefined || latencyMs !== undefined) && (
          <div className="hidden md:flex items-center gap-2.5 text-[11px] text-ink-muted font-mono tabular-telemetry">
            {cpuPercent !== undefined && (
              <span className="flex items-center gap-1">
                <Cpu className="h-3 w-3 text-ink-muted/60" />
                <span>{cpuPercent}%</span>
              </span>
            )}
            {memoryMb !== undefined && (
              <span>{(memoryMb / 1024).toFixed(1)}GB</span>
            )}
            {latencyMs !== undefined && (
              <span className="text-signal">{latencyMs}ms</span>
            )}
          </div>
        )}

        {/* Blackout Mode Button */}
        {onToggleBlackout && (
          <button
            type="button"
            onClick={onToggleBlackout}
            aria-pressed={isBlackoutMode}
            title={isBlackoutMode ? "Disable Blackout mode" : "Enable Blackout privacy seal"}
            className={cn(
              "p-1.5 rounded-lg border text-xs transition-colors",
              isBlackoutMode
                ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                : "border-line bg-surface-raised text-ink-muted hover:text-ink hover:border-line-strong"
            )}
          >
            <Lock className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Microphone Toggle */}
        {onToggleMute && (
          <button
            type="button"
            onClick={onToggleMute}
            aria-pressed={isMuted}
            aria-label={isMuted ? "Unmute microphone" : "Mute microphone"}
            title={isMuted ? "Unmute microphone" : "Mute microphone"}
            className={cn(
              "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors",
              isMuted
                ? "border-rose-500/30 bg-rose-500/10 text-rose-400"
                : "border-line bg-surface-raised text-ink-muted hover:text-ink hover:border-line-strong"
            )}
          >
            {isMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{isMuted ? "Muted" : "Active"}</span>
          </button>
        )}
      </div>
    </header>
  );
};
