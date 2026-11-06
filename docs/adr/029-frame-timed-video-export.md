# ADR 029 — Frame-timed local video export

Date: 6 November 2026. Status: accepted for the requested motion/video editor.

Add `mediabunny` 1.65.2, licensed MPL-2.0, for WebCodecs encoding and WebM muxing.
It is loaded only during video export. Its two transitive dependencies provide
browser API types; no server, subscription, remote rendering or provider change
is involved. Preserve its license and link to the exact published source version.

Actual decoded-frame testing found that MediaRecorder's asynchronous encoder
startup inserted a static prefix before a one-second keyframed sequence. Merely
checking the file header/size missed this timing error. CanvasSource supplies
explicit frame timestamps and durations; BufferTarget produces a seekable local
WebM. Imported audio is mixed offline and encoded as Opus. Unsupported codecs,
decode failures and cancellation remain visible; a failed export retains the draft.

This supersedes ADR 028's real-time recorder approach. Playback remains explicit
and stops on hiding/unmounting. Export yields between frames and cancels when
hidden or unmounted. Editor content has its own authored timing; UI transitions
continue to follow FRIDAY's design laws. Verify actual decoded pixels, sequence
duration, audio track presence, media imports and portable project round-trips.
