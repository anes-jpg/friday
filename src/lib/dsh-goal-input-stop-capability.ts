/** Root may enable this only after the exact native and plugin Stop paths pass acceptance. */
export const dshGoalInputStopAcceptance: Readonly<{ available: boolean; reason: string }> = Object.freeze({
  available: false,
  reason: "Exact captured-goal Stop is unavailable until its native and plugin paths are verified.",
})
