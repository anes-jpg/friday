import React from "react";
import { FridayOrb } from "@/components/orb/FridayOrb";
import type { OrbState } from "@/components/orb/orb-core";
import { cn } from "@/lib/utils";

export interface AiCoreProps {
  hasMessages: boolean;
  status?: OrbState;
  isPaused?: boolean;
  onOrbClick?: () => void;
  label?: string;
  className?: string;
}

/**
 * AiCore.tsx — Reactive Atmospheric 3D Orb Core (Zen Full <-> 48x48 Compact Transition)
 * Sourced from alimaandev/Friday v4 & thinkingorbs (#75, #77–#79).
 * - When hasMessages === false: Hero Zen Mode orb in the center.
 * - When hasMessages === true: Smoothly transitions to 48x48 compact orb in top-left.
 * - Complies with 0% idle CPU and Sub-Frame Law (120-220ms transitions).
 */
export const AiCore: React.FC<AiCoreProps> = ({
  hasMessages,
  status = "base",
  isPaused = false,
  onOrbClick,
  label = "FRIDAY Atmospheric Orb Core",
  className,
}) => {
  return (
    <div
      role="region"
      aria-label={label}
      data-has-messages={hasMessages}
      className={cn(
        "relative transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] select-none",
        hasMessages
          ? "w-12 h-12 flex items-center justify-center rounded-xl bg-surface/90 border border-line shadow-sm p-0.5"
          : "w-full min-h-[320px] sm:min-h-[400px] flex flex-col items-center justify-center p-8",
        className
      )}
    >
      {/* Orb Element Container with smooth scale transition */}
      <div
        className={cn(
          "transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] flex items-center justify-center cursor-pointer",
          hasMessages
            ? "w-12 h-12 transform scale-100"
            : "w-40 h-40 sm:w-48 sm:h-48 transform hover:scale-105 active:scale-95"
        )}
        onClick={onOrbClick}
      >
        <FridayOrb
          state={status}
          size={hasMessages ? 44 : 160}
          speed={status === "base" ? 1.0 : 1.3}
          paused={isPaused}
          label={label}
          halftoneMode={true}
        />
      </div>

      {/* Zen Mode Text when hasMessages === false */}
      {!hasMessages && (
        <div className="mt-6 flex flex-col items-center text-center animate-in fade-in duration-200">
          <span className="text-xs font-mono uppercase tracking-widest text-ink-muted">
            Zen Mode · Ready
          </span>
          <p className="mt-1 text-sm text-ink font-medium max-w-xs">
            Speak or type a prompt to start execution.
          </p>
        </div>
      )}
    </div>
  );
};
