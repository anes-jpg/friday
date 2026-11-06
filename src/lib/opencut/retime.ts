/** OpenCut Classic cf5e79e, MIT, Copyright 2025-2026 OpenCut. Source: retime/resolve.ts. Imports adapted for FRIDAY. */
import type { RetimeConfig } from "./types";
import { clampRetimeRate } from "./rate";

// From upstream retime/split.ts, with its resolve import kept in this module.
export function getSourceSpanAtClipTime({clipTime,retime}:{clipTime:number;retime?:RetimeConfig}):number {
	return Math.max(0,getSourceTimeAtClipTime({clipTime,retime}));
}

function getSafeRate({ rate }: { rate: number }): number {
	return clampRetimeRate({ rate });
}

export function getSourceTimeAtClipTime({
	clipTime,
	retime,
}: {
	clipTime: number;
	retime?: RetimeConfig;
}): number {
	return clipTime * getSafeRate({ rate: retime?.rate ?? 1 });
}

export function getClipTimeAtSourceTime({
	sourceTime,
	retime,
}: {
	sourceTime: number;
	retime?: RetimeConfig;
}): number {
	return sourceTime / getSafeRate({ rate: retime?.rate ?? 1 });
}

export function getEffectiveRateAt({
	retime,
}: {
	clipTime?: number;
	retime?: RetimeConfig;
}): number {
	return getSafeRate({ rate: retime?.rate ?? 1 });
}

export function getTimelineDurationForSourceSpan({
	sourceSpan,
	retime,
}: {
	sourceSpan: number;
	retime?: RetimeConfig;
}): number {
	if (sourceSpan <= 0) {
		return 0;
	}
	return sourceSpan / getSafeRate({ rate: retime?.rate ?? 1 });
}
