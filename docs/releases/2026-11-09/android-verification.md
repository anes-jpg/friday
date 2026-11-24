# Android build verification — 9 November 2026

The current Android source produced a new **installable debug-signed APK** and an **unsigned release APK**. The repository's release build type has no signing configuration. No release key was created, no signing identity was substituted, and nothing was published. No Android source or dependency changes were needed for this build.

Physical phone checks are **deferred at the user's request because the phone is broken**. The initial read-only `adb devices -l` inventory found no connected device/emulator; the installed emulator reported no configured AVDs. No installation, launch, pairing, microphone/dictation, network, instrumentation execution, uninstall or data clearing occurred. There was no further ADB polling after the deferral.

## Artifacts

| Output | Bytes | Signing / state |
| --- | ---: | --- |
| [app-debug.apk](../../../android-client/app/build/outputs/apk/debug/app-debug.apk) | 20,354,495 | New build; verified Android Debug signer, APK Signature Scheme v2. This is the installable local-testing artifact. |
| [app-release-unsigned.apk](../../../android-client/app/build/outputs/apk/release/app-release-unsigned.apk) | 13,370,387 | New release-variant build; unsigned and not directly installable. |
| [app-debug-androidTest.apk](../../../android-client/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk) | 1,008,154 | Instrumentation APK task validated as up-to-date; existing bytes retained. Verified with the same debug signer. Tests were not run on a device. |

SHA-256 hashes of the actual output files:

```text
4de8a351a9076aec55f92d081b0d76b38e1ea18212abb0dbe87c905aff6d06ec  app-debug.apk
a33a2adac0ee25b839f0841a46b8f810b933cac75705a928eb647fd53b23cc14  app-release-unsigned.apk
2b3f66f24340f04122fbe70ded196540de9c32f4a9f2ca1117ed75c6b5bb1586  app-debug-androidTest.apk
```

The app metadata extracted with SDK `aapt2 dump badging` is `com.friday.mobile`, version **1.1**, version code **2**, minimum SDK **24**, target/compile SDK **36**, launcher `com.example.fridaymobile.MainActivity`. Both app variants contain `arm64-v8a`, `armeabi-v7a`, `x86` and `x86_64` native library entries. No version bump was made and no public release definition was changed.

## Signing and package checks

SDK build-tools 36.0.0 `apksigner.jar verify --verbose --print-certs` verified the debug and instrumentation APKs with one signer:

```text
Certificate subject: C=US, O=Android, CN=Android Debug
Certificate SHA-256: dd4ad2336e2afe01985ed58d93935c915a6408e221e687ec0563600a0473b98d
Signature scheme: APK v2
Key: RSA, 2048 bits
```

The derived certificate matches the existing preview/debug update identity. This supports signature continuity; an actual in-place device update was not tested. The unsigned release APK correctly returned verifier exit 1 with `DOES NOT VERIFY` / `Missing META-INF/MANIFEST.MF`. That is expected for this unsigned output and is not a signed release claim.

`zipalign -c -P 16 4 <apk>` returned exit 0 for all three APKs without modifying them. This checks ZIP entry alignment, not hardware compatibility or every native ELF segment's page-size compatibility.

## Build and test evidence

Existing toolchain: Temurin **17.0.19+10**, Gradle wrapper **9.1.0**, Android Gradle Plugin **9.0.1**, Kotlin **2.3.20**, Android SDK platform **36** and build-tools **36.0.0**. The wrapper used the existing offline dependency cache. No packages were installed or downloaded.

From `android-client`, with the existing JDK 17 selected through `JAVA_HOME`:

```powershell
.\gradlew.bat :app:testDebugUnitTest :app:lintDebug :app:lintRelease :app:assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest --console=plain --offline
.\gradlew.bat :app:testDebugUnitTest --rerun --console=plain --offline
```

- Combined build/lint: **BUILD SUCCESSFUL in 3m 30s**, 128 actionable tasks: 49 executed, 7 from cache, 72 up-to-date. Debug APK and unsigned release APK were repackaged. The unchanged instrumentation APK packaging task was up-to-date.
- Fresh explicit unit-test rerun: **BUILD SUCCESSFUL in 21s**, test task executed. Fresh XML reports contain **14 tests / 5 classes, 0 failures, 0 errors, 0 skipped**: answer history 3, elapsed time 2, readable answer 2, endpoint validation 4, main view-model 3.
- Debug and release lint: **0 errors / 18 warnings each**. Release analysis ran freshly; debug analysis was already current. Existing warnings include inlined API/target level, Compose modifier ordering, backup configuration and unused resources. Nothing was suppressed.
- Kotlin daemon marker-file access was denied by the sandbox. Gradle automatically compiled without that daemon and the build succeeded. The release packager also reported that `libandroidx.graphics.path.so` could not be stripped and was packaged as supplied. These warnings did not require source changes.
- The configured task inventory includes `testDebugUnitTest` and `connectedDebugAndroidTest`; it does not expose a release unit-test variant. The connected-device task was intentionally not run after the user's deferral.

Raw build/rerun logs remain in ignored `scratch/releases-2026-11-09/android/`. Gradle unit XML and lint reports remain under `android-client/app/build/`. The Windows build's frozen source inputs were not edited.

## Next Android step

When the user has a working authorized test phone, preserve its app data while installing/updating the debug APK, then run the existing instrumentation test and verify pairing, reviewed actions, the Doing timer across background/resume, reconnect/cancel, and local dictation on supported hardware. A separately signed release artifact requires an intentional release signing configuration using the intended identity; that decision was not invented during this build.
