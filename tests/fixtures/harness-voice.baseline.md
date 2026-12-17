# Harness voice browser fixture baseline — December 1, 2026

Before this fixture was authored, source inspection found that the actual native
island branch in `src/components/hud/NotchBar.tsx` rendered only Heard, Plan,
Doing, `utterance.result?.say`, and its original-session navigation button.
It did not render `utterance.awaiting.preview` or `utterance.result.show`.
The non-native branch mounted `VoiceContract`; consequently, tests rendering
`VoiceContract` with an empty Harness workspace did not exercise the real native
island branch and could not establish that its complete review/result was visible.

This is recorded source evidence, not a pre-fix browser execution claim. The
verifier must mount the production `NotchBar` with synthetic Tauri internals in a
separate page, deliver only `NotchStatePayload` through its production state-event
listener, and assert the exact escaped review and full result there. It must keep
the island read-only and verify that its navigation targets the original owner.

All microphone, speech-output, native action, and cross-page transport receipts in
this fixture are explicitly synthetic. No provider, real microphone, filesystem
mutation, native desktop window, native hit testing, or audible speech is verified.

Visual inspection after the initial browser stages found a separate real defect:
the native Notch details panel became invisible under OS reduced motion. A focused
pre-fix run recorded its computed opacity as `0`, while the outer bar remained `1`
and both had no running animations. The panel's base rule relied on its entrance
animation to reach its visible resting state, but reduced motion disables that
animation. `reduced-motion-before-fix.log` and `reduced-motion-failure.json` under
`scratch/harness-voice-2026-12-01` preserve that actual failed assertion. The scoped
CSS repair makes the unanimated base state match the animation's visible end.
