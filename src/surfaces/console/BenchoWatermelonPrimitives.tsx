import React, { useId, useState } from "react";
import {
  motion,
  AnimatePresence,
  useIsPresent,
} from "motion/react";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import { useWorkspaceMotion } from "@/components/workbench/WorkspaceNavigation";

/**
 * ============================================================================
 * PART 1: DATA NORMALIZERS & BUG-FIX HELPERS
 * ============================================================================
 */
export interface NormalizedAuditRow {
  id: string;
  formattedTime: string;
  toolName: string;
  tier: "Green" | "Amber" | "Red";
  argsHash: string;
  decision: string;
  durationMs: number | null;
}

export function formatAuditTimestamp(raw: unknown): string {
  if (raw === null || raw === undefined || raw === "") return "—";
  let date: Date;

  if (typeof raw === "number") {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    date = new Date(ms);
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      const ms = num < 1e12 ? num * 1000 : num;
      date = new Date(ms);
    } else {
      const normalizedIso =
        trimmed.includes(" ") && !trimmed.includes("T")
          ? trimmed.replace(" ", "T") + (trimmed.endsWith("Z") ? "" : "Z")
          : trimmed;
      date = new Date(normalizedIso);
    }
  } else {
    return "—";
  }

  if (isNaN(date.getTime())) return String(raw);

  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

export function normalizeAuditEntry(
  source: object,
  index: number
): NormalizedAuditRow {
  const entry = source as Record<string, unknown>;
  const rawTime =
    entry.created_at ??
    entry.timestamp ??
    entry.time ??
    entry.createdAt ??
    null;

  const rawTool =
    entry.tool_name ??
    entry.action_tool ??
    entry.action ??
    entry.tool ??
    entry.name ??
    "system.op";

  const rawHash =
    entry.args_hash ??
    entry.parameters_hash ??
    entry.params_hash ??
    entry.hash ??
    "—";

  const rawTier = String(
    entry.tier ?? entry.risk_tier ?? entry.riskTier ?? "Green"
  ).toLowerCase();

  const tier: "Green" | "Amber" | "Red" = rawTier.includes("red")
    ? "Red"
    : rawTier.includes("amber") || rawTier.includes("yellow")
    ? "Amber"
    : "Green";

  const rawDecision = String(
    entry.decision ?? entry.outcome ?? entry.status ?? "AUTO"
  ).toUpperCase();

  const durationMs =
    typeof entry.duration_ms === "number"
      ? entry.duration_ms
      : typeof entry.latency_ms === "number"
      ? entry.latency_ms
      : null;

  return {
    id: String(entry.id ?? `audit-${index}`),
    formattedTime: formatAuditTimestamp(rawTime),
    toolName: String(rawTool),
    tier,
    argsHash:
      String(rawHash).length > 16
        ? `${String(rawHash).slice(0, 8)}…${String(rawHash).slice(-6)}`
        : String(rawHash),
    decision: rawDecision,
    durationMs,
  };
}

export function InlineMarkdownText({
  text,
  className = "",
}: {
  text?: string | null;
  className?: string;
}) {
  if (!text) return null;
  const segments = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <span className={className}>
      {segments.map((seg, i) => {
        if (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4) {
          return (
            <strong key={i} className="font-semibold text-zinc-100">
              {seg.slice(2, -2)}
            </strong>
          );
        }
        return <React.Fragment key={i}>{seg}</React.Fragment>;
      })}
    </span>
  );
}

/**
 * ============================================================================
 * PART 2: WATERMELON UI STRUCTURAL PRIMITIVES (ui.watermelon.sh)
 * ============================================================================
 */

/**
 * WATERMELON PRIMITIVE 1: WatermelonBentoCard
 * Neutral Watermelon surface; pointer movement does not imply operator activity.
 * Used for Primary Engine Directive (ProjectsTab), AI Reasoning Engine
 * (SettingsTab), and JSON workbenches (DelphiTab).
 */
export function WatermelonBentoCard({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`relative rounded-2xl watermelon-surface overflow-hidden ${className}`}
    >
      <div className="relative z-10">{children}</div>
    </div>
  );
}

/**
 * WATERMELON PRIMITIVE 2: WatermelonSegmentedTabs
 * Sliding shared-layout (`layoutId`) pill tab bar from Watermelon UI.
 * Used for the 5 sub-tabs in ProjectsTab (`Roadmap & Tasks`, `Code Studio & Files`,
 * `Terminal & Scripts`, `Git & Diff Review`, `Project Settings`), DelphiTab
 * (`JSON`, `Regex`, `JWT & UUID`, `Diff`), and AutomationsTab (`Split`, `Calendar`, `Jobs`).
 */
export interface WatermelonTabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  badge?: string | number;
}

export function WatermelonSegmentedTabs<T extends string = string>({
  tabs,
  activeTab,
  value,
  onChange,
  variant = "pill",
}: {
  tabs: WatermelonTabItem<T>[];
  activeTab?: T;
  value?: T;
  onChange: (next: T) => void;
  variant?: "pill" | "light";
}) {
  const layoutGroupId = useId();
  const currentTab = (activeTab ?? value) as T;
  const { reduced, transition } = useWorkspaceMotion();

  return (
    <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-zinc-900/90 border border-zinc-800/80 select-none">
      {tabs.map((tab) => {
        const isActive = tab.id === currentTab;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            aria-pressed={isActive}
            className={`relative px-3.5 py-1.5 rounded-lg text-xs font-medium transition-[transform,opacity] duration-180 ease-[var(--ease-friday)] flex items-center gap-2 cursor-pointer ${
              isActive
                ? variant === "light"
                  ? "text-zinc-950 font-semibold"
                  : "text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {isActive && (
              <motion.div
                layoutId={reduced ? undefined : `watermelon-tab-${layoutGroupId}`}
                transition={transition}
                className={`absolute inset-0 rounded-lg ${
                  variant === "light"
                    ? "bg-zinc-100 shadow-sm"
                    : "bg-zinc-800/95 border border-zinc-700/70 shadow-sm"
                }`}
              />
            )}
            <span className="relative z-10 flex items-center gap-1.5">
              {tab.icon}
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-zinc-950/60 text-zinc-300 tabular-telemetry">
                  {tab.badge}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * WATERMELON PRIMITIVE 3: WatermelonKpiCard
 * Telemetry metric card with tabular figures and status badge.
 * Used for AutomationsTab (`ACTIVE JOBS`, `EXECUTED (24H)`, `FAILURE RATE`).
 */
export function WatermelonKpiCard({
  label,
  value,
  badgeText,
  badgeTone = "zinc",
}: {
  label: string;
  value: string | number;
  badgeText?: string;
  badgeTone?: "violet" | "emerald" | "zinc" | "amber";
}) {
  const toneClass =
    badgeTone === "emerald"
      ? "text-[hsl(var(--success))]"
      : badgeTone === "amber"
      ? "text-amber-400"
      : badgeTone === "zinc"
      ? "text-zinc-400"
      : "text-[hsl(var(--ink))]";

  return (
    <WatermelonBentoCard className="p-4">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
          {label}
        </span>
        {badgeText && (
          <span className={`text-xs font-mono tabular-telemetry ${toneClass}`}>
            {badgeText}
          </span>
        )}
      </div>
      <div className="text-3xl font-semibold tracking-tight text-zinc-100 tabular-telemetry">
        {value}
      </div>
    </WatermelonBentoCard>
  );
}

/**
 * WATERMELON PRIMITIVE 4: WatermelonCollapsibleDrawer
 * Finite transform/opacity expandable drawer for `Projects on Your Desktop (11)`
 * and ChatTab Native Tool Execution cards (`fs.read`, `compute.aggregate`).
 */
export function WatermelonCollapsibleDrawer({
  header,
  defaultOpen = false,
  children,
  className = "",
}: {
  header: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  const { reduced, transition } = useWorkspaceMotion();

  return (
    <div
      className={`rounded-2xl watermelon-surface overflow-hidden ${className}`}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-controls={bodyId}
        className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-zinc-800/30 transition-[transform,opacity] duration-180 ease-[var(--ease-friday)] cursor-pointer"
      >
        <div className="flex-1 min-w-0">{header}</div>
        <motion.div
          animate={{ rotate: reduced ? 0 : open ? 180 : 0 }}
          transition={transition}
          className="ml-3 text-zinc-400"
        >
          <ChevronDown className="w-4 h-4" />
        </motion.div>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <DisclosureBody key="body" id={bodyId}>{children}</DisclosureBody>
        )}
      </AnimatePresence>
    </div>
  );
}

function DisclosureBody({ children, id }: { children: React.ReactNode; id: string }) {
  const present = useIsPresent();
  const { reduced, transition } = useWorkspaceMotion();
  return <motion.div id={id} inert={!present} initial={{opacity:0,y:reduced ? 0:-4}} animate={{opacity:1,y:0}} exit={{opacity:0,y:reduced ? 0:-4}} transition={transition} className="overflow-hidden border-t border-zinc-800/70"><div className="p-4">{children}</div></motion.div>;
}

/**
 * WATERMELON PRIMITIVE 5: WatermelonStatusBadge
 * Crisp uppercase hardware status pill (`RUST WORKER`, `SQLCIPHER • APPEND-ONLY`,
 * `CREDENTIAL VAULT`, `SDK EXTENSIONS`).
 */
export function WatermelonStatusBadge({
  children,
  tone = "zinc",
}: {
  children: React.ReactNode;
  tone?: "violet" | "emerald" | "amber" | "rose" | "zinc";
}) {
  const styles =
    tone === "emerald"
      ? "bg-[hsl(var(--success))]/15 text-[hsl(var(--success))] border-[hsl(var(--success))]/30"
      : tone === "amber"
      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
      : tone === "rose"
      ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
      : tone === "zinc"
      ? "bg-zinc-800/80 text-zinc-300 border-zinc-700/70"
      : "bg-[hsl(var(--surface-raised))] text-[hsl(var(--ink))] border-[hsl(var(--line))]";

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono uppercase tracking-wider border tabular-telemetry ${styles}`}
    >
      {children}
    </span>
  );
}

/**
 * ============================================================================
 * PART 3: BENCHO TACTILE MICRO-INTERACTION BLOCKS (bencho.dev)
 * ============================================================================
 */

export function LiquidToggle({checked,onChange,size="sm",activeColor:_activeColor,disabled=false}: {checked:boolean;onChange:(next:boolean)=>void;size?:"sm"|"md";activeColor?:string;disabled?:boolean}) {
  const {transition}=useWorkspaceMotion();
  return <button type="button" role="switch" aria-label="Toggle setting" disabled={disabled} aria-checked={checked} onClick={event=>{event.stopPropagation();onChange(!checked)}} className={`relative p-1 rounded-lg border border-[hsl(var(--line))] cursor-pointer disabled:opacity-50 ${size === "sm" ? "w-12 h-8":"w-14 h-10"} ${checked ? "bg-[hsl(var(--ink))]":"bg-[hsl(var(--surface-raised))]"}`}><motion.span initial={false} animate={{x:checked ? 16:0}} transition={transition} className={`block rounded-md ${size === "sm" ? "w-6 h-6":"w-8 h-8"} ${checked ? "bg-[hsl(var(--canvas))]":"bg-[hsl(var(--ink))]"}`}/></button>;
}
export interface MagneticOption<T extends string=string>{value:T;label:string;icon?:React.ReactNode}
export function MagneticSelect<T extends string=string>({options,value,onChange,accent:_accent}:{options:(T|MagneticOption<T>)[];value:T;onChange:(next:T)=>void;accent?:"violet"|"white"|"emerald"}) {
  const {reduced,transition}=useWorkspaceMotion(),id=useId();
  const normalized=options.map(option=>typeof option === "string" ? {value:option,label:option}:option);
  return <div className="inline-flex flex-wrap items-center gap-2 select-none">{normalized.map(option=><motion.button key={option.value} type="button" aria-pressed={option.value === value} onClick={()=>onChange(option.value)} whileTap={{scale:reduced ? 1:.98}} transition={transition} className={`relative px-3 py-2 rounded-lg text-xs border flex gap-2 cursor-pointer ${option.value === value ? "text-[hsl(var(--ink))] border-[hsl(var(--line-strong))]":"text-[hsl(var(--muted))] border-[hsl(var(--line))]"}`}>
    {option.value === value && <motion.span aria-hidden="true" layoutId={reduced ? undefined:`magnetic-${id}`} transition={transition} className="absolute inset-0 rounded-lg bg-[hsl(var(--surface-raised))]"/>}<span className="relative flex gap-2">{option.icon}{option.label}</span></motion.button>)}</div>;
}
export function SloshSlider({label,value,min=0,max=100,step=1,unit="%",onChange}:{label:string;value:number;min?:number;max?:number;step?:number;unit?:string;onChange:(next:number)=>void}) {
  const {transition}=useWorkspaceMotion(),ratio=Math.max(0,Math.min(1,(value-min)/(max-min || 1)));
  return <div className="w-full p-4 rounded-2xl bg-[hsl(var(--surface))] border border-[hsl(var(--line))] select-none"><div className="flex justify-between gap-2 mb-2"><span className="text-xs text-[hsl(var(--muted))]">{label}</span><output className="font-mono text-xs tabular-nums">{value}{unit}</output></div><div className="relative h-8 rounded-lg bg-[hsl(var(--canvas))] overflow-hidden"><motion.div initial={false} animate={{scaleX:ratio}} transition={transition} className="absolute inset-0 origin-left bg-[hsl(var(--ink))] opacity-20"/><input aria-label={label} type="range" min={min} max={max} step={step} value={value} onChange={event=>onChange(event.target.valueAsNumber)} className="relative w-full h-full cursor-ew-resize"/></div></div>;
}
export function SlideConfirm({label="Slide to authorize execution",confirmedLabel="Authorized",onConfirm}:{label?:string;confirmedLabel?:string;onConfirm?:()=>void}) {
  const {transition}=useWorkspaceMotion(),[position,setPosition]=useState(0),[confirmed,setConfirmed]=useState(false);
  const confirm=()=>{if(position>=88 && !confirmed){setConfirmed(true);setPosition(100);onConfirm?.()}};
  return <div className="relative w-[268px] h-12 rounded-lg bg-[hsl(var(--surface))] border border-[hsl(var(--line))] overflow-hidden"><motion.span initial={false} animate={{x:position*2.2}} transition={transition} className="absolute left-1 top-1 w-10 h-10 rounded-lg bg-[hsl(var(--ink))] text-[hsl(var(--canvas))] flex items-center justify-center pointer-events-none">{confirmed ? <Check size={16}/>:<ArrowRight size={16}/>}</motion.span><span className="absolute inset-0 flex items-center justify-center pl-10 text-xs pointer-events-none">{confirmed ? confirmedLabel:label}</span><input type="range" aria-label={label} min={0} max={100} value={position} disabled={confirmed} onChange={event=>setPosition(event.target.valueAsNumber)} onPointerUp={confirm} onKeyDown={event=>{if(event.key === "Enter"){event.preventDefault();confirm()}}} className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize focus-visible:opacity-20"/></div>;
}
export function ProgressTicks({segments=24,completed=true}:{segments?:number;completed?:boolean}) {
  const {reduced,transition}=useWorkspaceMotion();
  return <div className="flex gap-1 my-2">{Array.from({length:Math.max(1,Math.min(64,Math.round(segments)))}).map((_,index)=><motion.div key={index} initial={{opacity:.2,scaleY:reduced ? 1:.6}} animate={{opacity:completed ? 1:.4,scaleY:1}} transition={{...transition,delay:reduced ? 0:Math.min(.04,index*.004)}} className="flex-1 h-2 rounded-sm bg-[hsl(var(--ink))]"/>)}</div>;
}
export function AnimatedTaskRow({id,text,done,onToggle}:{id:string;text:string;done:boolean;onToggle:(id:string)=>void}) {
  const {reduced,transition}=useWorkspaceMotion();
  return <motion.button type="button" onClick={()=>onToggle(id)} whileTap={{scale:reduced ? 1:.99}} transition={transition} className="w-full flex items-center gap-3 px-4 py-3 rounded-lg bg-[hsl(var(--surface))] border border-[hsl(var(--line))] text-left cursor-pointer"><motion.span initial={false} animate={{scale:reduced ? 1:done ? [1,1.1,1]:1}} transition={transition} className={`w-4 h-4 rounded-sm border flex items-center justify-center shrink-0 ${done ? "bg-[hsl(var(--ink))] border-[hsl(var(--ink))]":"border-[hsl(var(--line-strong))]"}`}><AnimatePresence initial={false}>{done && <motion.span key="checked" initial={{scale:reduced ? 1:.8,opacity:0}} animate={{scale:1,opacity:1}} exit={{scale:reduced ? 1:.8,opacity:0}} transition={transition}><Check className="w-3 h-3 text-[hsl(var(--canvas))]"/></motion.span>}</AnimatePresence></motion.span><span className={`relative text-xs ${done ? "text-[hsl(var(--muted))]":"text-[hsl(var(--ink))]"}`}><InlineMarkdownText text={text}/><motion.span initial={false} animate={{scaleX:done ? 1:0}} transition={transition} className="absolute inset-x-0 top-1/2 h-px origin-left bg-[hsl(var(--muted))]"/></span></motion.button>;
}
