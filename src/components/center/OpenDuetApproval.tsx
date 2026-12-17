import React, { useState, useEffect, useCallback } from "react";
import {
  ShieldAlert,
  ShieldCheck,
  Check,
  X,
  AlertTriangle,
  Terminal,
  Globe,
  MousePointer,
  Lock,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type ApprovalRiskTier = "green" | "amber" | "red";

export type ComputerControlActionType =
  | "shell_execution"
  | "browser_navigation"
  | "dom_click"
  | "file_write"
  | "process_termination"
  | "general_tool";

export interface PendingToolApproval {
  id: string;
  toolName: string;
  actionType: ComputerControlActionType;
  target?: string;
  commandOrPayload?: string;
  reason?: string;
  riskTier: ApprovalRiskTier;
  createdAt: number;
  autoTimeoutSeconds?: number;
}

export interface OpenDuetApprovalProps {
  approval: PendingToolApproval;
  onApprove: (id: string, allowForeverSession?: boolean) => void;
  onDeny: (id: string) => void;
  className?: string;
}

const actionTypeIcons: Record<ComputerControlActionType, typeof Terminal> = {
  shell_execution: Terminal,
  browser_navigation: Globe,
  dom_click: MousePointer,
  file_write: Lock,
  process_termination: AlertTriangle,
  general_tool: ShieldCheck,
};

const riskTierStyles: Record<
  ApprovalRiskTier,
  { label: string; badgeClass: string; borderClass: string; icon: typeof ShieldCheck }
> = {
  green: {
    label: "Safe / Auto-Eligible",
    badgeClass: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
    borderClass: "border-emerald-500/20",
    icon: ShieldCheck,
  },
  amber: {
    label: "Supervised Execution",
    badgeClass: "bg-amber-500/10 text-amber-400 border-amber-500/20",
    borderClass: "border-amber-500/30",
    icon: AlertTriangle,
  },
  red: {
    label: "High Impact / System Modification",
    badgeClass: "bg-rose-500/10 text-rose-400 border-rose-500/20",
    borderClass: "border-rose-500/40",
    icon: ShieldAlert,
  },
};

export const OpenDuetApproval: React.FC<OpenDuetApprovalProps> = ({
  approval,
  onApprove,
  onDeny,
  className,
}) => {
  const [expanded, setExpanded] = useState<boolean>(approval.riskTier === "red");
  const [allowForSession, setAllowForSession] = useState<boolean>(false);
  const [secondsRemaining, setSecondsRemaining] = useState<number | null>(
    approval.riskTier === "amber" && approval.autoTimeoutSeconds ? approval.autoTimeoutSeconds : null
  );

  const ActionIcon = actionTypeIcons[approval.actionType] || ShieldCheck;
  const riskMeta = riskTierStyles[approval.riskTier];
  const RiskIcon = riskMeta.icon;

  const handleApprove = useCallback(() => {
    onApprove(approval.id, allowForSession);
  }, [approval.id, allowForSession, onApprove]);

  const handleDeny = useCallback(() => {
    onDeny(approval.id);
  }, [approval.id, onDeny]);

  useEffect(() => {
    if (secondsRemaining === null || secondsRemaining <= 0) return;

    const timer = setInterval(() => {
      setSecondsRemaining((prev) => {
        if (prev === null || prev <= 1) {
          clearInterval(timer);
          // Auto-timeout defaults to auto-approve on amber tier per AGENTS.md §2
          handleApprove();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [secondsRemaining, handleApprove]);

  // Keyboard shortcut listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        handleApprove();
      } else if (e.key === "Escape") {
        e.preventDefault();
        handleDeny();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleApprove, handleDeny]);

  return (
    <div
      role="alertdialog"
      aria-labelledby={`approval-title-${approval.id}`}
      aria-describedby={`approval-desc-${approval.id}`}
      className={cn(
        "relative rounded-xl border bg-surface-raised p-4 transition-[transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] shadow-lg text-ink",
        riskMeta.borderClass,
        className
      )}
    >
      {/* Top Header */}
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-line">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-surface border border-line">
            <ActionIcon className="h-4 w-4 text-ink-muted" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span id={`approval-title-${approval.id}`} className="font-semibold text-sm tracking-tight text-ink">
                {approval.toolName}
              </span>
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider",
                  riskMeta.badgeClass
                )}
              >
                <RiskIcon className="h-3 w-3" />
                {approval.riskTier}
              </span>
            </div>
            {approval.target && (
              <p id={`approval-desc-${approval.id}`} className="text-xs text-ink-muted font-mono truncate max-w-sm mt-0.5">
                {approval.target}
              </p>
            )}
          </div>
        </div>

        {/* Auto timeout countdown badge */}
        {secondsRemaining !== null && secondsRemaining > 0 && (
          <div className="flex items-center gap-1 text-xs text-amber-400 font-mono tabular-telemetry bg-amber-500/10 px-2 py-1 rounded border border-amber-500/20">
            <span>Auto in {secondsRemaining}s</span>
          </div>
        )}
      </div>

      {/* Body / Reason */}
      {approval.reason && (
        <div className="py-2.5 text-xs text-ink-muted leading-relaxed">
          {approval.reason}
        </div>
      )}

      {/* Expandable Command / Payload Details */}
      {approval.commandOrPayload && (
        <div className="my-2 rounded-lg border border-line bg-surface p-2.5">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="flex w-full items-center justify-between text-[11px] font-mono text-ink-muted hover:text-ink transition-colors"
          >
            <span>Payload details</span>
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
          {expanded && (
            <pre className="mt-2 max-h-36 overflow-auto font-mono text-[11px] text-ink/90 whitespace-pre-wrap break-all rounded bg-canvas p-2 border border-line-strong select-text">
              {approval.commandOrPayload}
            </pre>
          )}
        </div>
      )}

      {/* Footer Actions */}
      <div className="flex items-center justify-between gap-3 pt-3 border-t border-line mt-2">
        <label className="flex items-center gap-2 text-xs text-ink-muted cursor-pointer select-none">
          <input
            type="checkbox"
            checked={allowForSession}
            onChange={(e) => setAllowForSession(e.target.checked)}
            className="rounded border-line bg-surface accent-signal h-3.5 w-3.5 cursor-pointer"
          />
          <span>Always allow for this session</span>
        </label>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleDeny}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-muted hover:text-rose-400 hover:border-rose-500/30 hover:bg-rose-500/10 transition-colors"
          >
            <X className="h-3.5 w-3.5" />
            <span>Deny (Esc)</span>
          </button>
          <button
            type="button"
            onClick={handleApprove}
            className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-signal px-3.5 py-1.5 text-xs font-medium text-black hover:opacity-90 active:scale-[0.98] transition-[transform,opacity] duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] shadow-sm"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Approve (⌘↵)</span>
          </button>
        </div>
      </div>
    </div>
  );
};
