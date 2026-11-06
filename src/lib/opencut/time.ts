/** Adapted from OpenCut Classic wasm/media-time.ts and Rust time/media_time.rs.
 * Copyright 2025-2026 OpenCut, MIT. See docs/notices/opencut-MIT.txt.
 * The supported 24/30/60fps lattice needs no WASM boundary. */
export type MediaTime = number & { readonly __mediaTime: unique symbol }
export type FrameRate = { numerator:number; denominator:number }
export const TICKS_PER_SECOND = 120_000
export const ZERO_MEDIA_TIME = mediaTime({ticks:0})
export function mediaTime({ticks}:{ticks:number}):MediaTime {
  if(!Number.isSafeInteger(ticks))throw new Error("Media time must be a safe integer tick count")
  return ticks as MediaTime
}
export function roundMediaTime({time}:{time:number}):MediaTime {
  const magnitude=Math.round(Math.abs(time))
  return mediaTime({ticks:magnitude === 0 ? 0 : time < 0 ? -magnitude : magnitude})
}
export function mediaTimeFromSeconds({seconds}:{seconds:number}):MediaTime { return roundMediaTime({time:seconds*TICKS_PER_SECOND}) }
export function mediaTimeToSeconds({time}:{time:number}):number { return time/TICKS_PER_SECOND }
export function addMediaTime({a,b}:{a:MediaTime;b:MediaTime}):MediaTime {return mediaTime({ticks:a+b})}
export function subMediaTime({a,b}:{a:MediaTime;b:MediaTime}):MediaTime {return mediaTime({ticks:a-b})}
export function maxMediaTime({a,b}:{a:MediaTime;b:MediaTime}):MediaTime {return a>b ? a:b}
export function minMediaTime({a,b}:{a:MediaTime;b:MediaTime}):MediaTime {return a<b ? a:b}
export function clampMediaTime({time,min,max}:{time:MediaTime;min:MediaTime;max:MediaTime}):MediaTime {return time<min ? min : time>max ? max : time}
export function roundFrameTicks({ticks,fps}:{ticks:number;fps:FrameRate}):number {
  const frameTicks=TICKS_PER_SECOND*fps.denominator/fps.numerator
  return roundMediaTime({time:roundMediaTime({time:ticks/frameTicks})*frameTicks})
}
export function frameRateToFloat(fps:FrameRate):number {return fps.numerator/fps.denominator}
