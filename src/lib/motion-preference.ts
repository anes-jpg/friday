export type MotionPreference = "system" | "full" | "reduced"
export interface MotionAppearance { reducedMotion: boolean; motion?: MotionPreference }

/** Older settings only recorded the explicit reduce switch. Off meant System. */
export function motionPreference(appearance: MotionAppearance): MotionPreference {
  return appearance.motion ?? (appearance.reducedMotion ? "reduced" : "system")
}

export function reduceMotion(appearance: MotionAppearance, systemReduced: boolean): boolean {
  const preference = motionPreference(appearance)
  return preference === "reduced" || (preference === "system" && systemReduced)
}

export function applyMotionPreference(appearance: MotionAppearance) {
  const preference = motionPreference(appearance)
  document.documentElement.classList.toggle("full-motion", preference === "full")
  document.documentElement.classList.toggle("reduce-motion", preference === "reduced")
}
