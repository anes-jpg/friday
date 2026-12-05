# Android alpha build verification — 5 December 2026

The current Android companion built successfully with the installed toolchain and cached dependencies. Debug, release and instrumentation APKs were rebuilt. The debug APK has a valid signature and is available for fresh-device testing; installation and phone behavior have not been observed. Its certificate matches the older public APK, but **differs from the cached November 9 APK, the prepared preview-release APK and the release packager's expected certificate**. It cannot update an installation signed with that other certificate. The release variant remains unsigned. No APK was published, no public download was replaced, and no signing identity was created or changed.

## Fresh build and automated checks

From `android-client`, with the existing Temurin **17.0.19+10** selected process-locally through `JAVA_HOME`:

```powershell
.\gradlew.bat :app:testDebugUnitTest :app:lintDebug :app:lintRelease :app:assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest --offline --no-daemon --max-workers=1 --rerun-tasks --console=plain --show-version
```

The command ran from **2026-12-05T07:48:57.899Z** to **2026-12-05T07:59:04.010Z**, exited **0**, and reported **BUILD SUCCESSFUL in 10m 5s; 128 actionable tasks, 128 executed**. `--rerun-tasks` forced execution instead of accepting the older build reports. All five unit XML reports, both lint XML reports and all three APK timestamps are later than the build start.

- **14 unit tests / 5 classes passed**, with 0 failures, 0 errors and 0 skipped: answer history 3, elapsed time 2, readable answers 2, endpoint validation 4, gateway transport 3. The gateway test includes a real loopback HTTP pairing response; it does not exercise a phone.
- Debug and release lint each reported **0 errors / 17 warnings**. Existing categories are InlinedApi, ModifierParameter, DataExtractionRules, UnusedResources, MonochromeLauncherIcon, UseKtx and UseTomlInstead. Nothing was suppressed.
- Debug, release and instrumentation assembly completed. Instrumentation was **compiled and packaged only**, not run on a device or emulator.
- SDK `aapt2 dump badging` identified both app variants as **`com.friday.mobile`, version 1.1, version code 2, minimum SDK 24, target/compile SDK 36**, launcher `com.example.fridaymobile.MainActivity`. The instrumentation package is `com.friday.mobile.test`.
- SDK `zipalign -c -P 16 4 <apk>` exited **0** for all three outputs. This checks ZIP alignment; it is not physical-device or native ELF compatibility acceptance.
- SDK `apksigner.jar verify --verbose --print-certs` exited **0** for debug and instrumentation, each with one Android Debug RSA-2048 signer and APK Signature Scheme v2. The unsigned release exited **1** with `DOES NOT VERIFY` / missing manifest, as expected for an unsigned build.

The unchanged configuration uses Gradle **9.1.0**, Android Gradle Plugin **9.0.1**, Kotlin **2.3.20**, SDK platform **36** and build-tools **36.0.0**. Gradle kept the existing **2 GiB** daemon heap and used one worker. No packages or toolchains were downloaded. The system Java selection was not changed. Build warnings about SDK XML versions and the unstripped supplied `libandroidx.graphics.path.so` remain; neither prevented assembly. The owned Gradle/Kotlin Java processes exited after the build.

## Exact local artifacts

| Output | Bytes | SHA-256 |
| --- | ---: | --- |
| [Debug APK](../../android-client/app/build/outputs/apk/debug/app-debug.apk) | 20,297,815 | `80a201a30e601e522ec31df95014a0ee35121565372448d456e850b0a78cbb81` |
| [Unsigned release APK](../../android-client/app/build/outputs/apk/release/app-release-unsigned.apk) | 13,370,387 | `a33a2adac0ee25b839f0841a46b8f810b933cac75705a928eb647fd53b23cc14` |
| [Instrumentation APK](../../android-client/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk) | 1,008,154 | `2d217ae8dae390ab96075e488fcc831d1bbb966d364096ce754e8136f06423ca` |

The release APK's bytes match the earlier November output despite fresh packaging. The debug and instrumentation bytes differ from their earlier outputs, including a different signature. There was no version bump or Android source change in this continuation.

## Signing identity and distribution blocker

Fresh SDK verification found two existing debug identities:

| Artifact inspected | App version | Verified certificate SHA-256 |
| --- | --- | --- |
| Today's debug and instrumentation APKs | 1.1 / code 2 for the app | `f8a7edb0ca8fda695c1e292a8774c789558b64d5a65a616b2d754555b4a4da70` |
| `public/friday-mobile.apk` | 1.0 / code 1 | `f8a7edb0ca8fda695c1e292a8774c789558b64d5a65a616b2d754555b4a4da70` |
| Cached November 9 debug APK | 1.1 / code 2 | `dd4ad2336e2afe01985ed58d93935c915a6408e221e687ec0563600a0473b98d` |
| Existing prepared preview-release APK | 1.1 / code 2 | `dd4ad2336e2afe01985ed58d93935c915a6408e221e687ec0563600a0473b98d` |

The current local debug keystore's file metadata dates to **17 October 2026**; this build did not create or replace it. The prior cached November APK hash is `4de8a351a9076aec55f92d081b0d76b38e1ea18212abb0dbe87c905aff6d06ec`; the prepared release APK hash is `3eee4b40301f3825e87d56e85324179ec5c3ea84c272728a502b029ec8b13327`.

`scripts/prepare-preview-release.py` explicitly expects the **`dd4a…b98d`** certificate. Today's APK therefore fails that existing release identity check. The expectation was not weakened. Android checks the installed app's certificate when accepting an update; matching the app ID alone is insufficient. See the [Android signing guidance](https://developer.android.com/studio/publish/app-signing). Today's APK matches the older public APK's identity, but neither that update nor a fresh installation has been tested. It cannot be presented as an update for an installation using the other certificate. The user's currently installed certificate was not inspected.

Distribution paths are distinct:

- Development `/download/app.apk` in `scripts/companion_gateway.py` defaults to the current local debug build; an explicit local `apkPath` can override it.
- `scripts/prepare-preview-release.py` takes the local debug build for its APK release asset, subject to the expected-certificate check above. Its source manifest separately records `public/friday-mobile.apk` as an external resource.
- `public/friday-mobile.apk` remains the older **29,343,079-byte** file with SHA-256 `16e37efa0c775c242768f8720f68cd53415bdff432e51b4f4d94a76479aee67c`. It was not replaced.
- Installed Windows packages do not contain the development Android build-output download path. The currently published release was not queried or changed during this offline verification.

Preserve both update identities and existing user data while deciding the intended distribution identity. This report does not authorize changing signing keys, uninstalling an app, clearing its data or publishing a replacement. A deliberate signed release configuration is still absent.

## Source scope and evidence limits

No Kotlin, Android resource, manifest, dependency or Gradle configuration changes were made. Source inspection did not establish a reproducible Android blocker that justified speculative code edits. The only tracked companion edit is `android-client/README.md`, correcting managed Repair setup and the debug-only checkout-environment fallback.

The prebuild hash capture covered **63 files under `android-client/app/src`**; all 63 hashes and lengths still match, with no added or removed source files in that tree. The capture script accidentally grouped arrays before sorting, omitting **9 build/configuration/wrapper files** from the prebuild manifest. The first verifier incorrectly labelled those uncaptured paths as changed. That failed report is retained as `verification-v1.json`; it is not evidence that the files changed. The corrected report explicitly lists the prebuild coverage gap. A complete **72-file** current manifest is also retained. The Android source/configuration Git status was clean before the gate and remains clean afterward; only the documented README edit is dirty. This is a limited source binding, not a complete pre/post hash attestation of every build input.

Raw evidence lives in ignored `scratch/android-readiness-2026-12-05/`: `gradle-verification.log`, `terminal.json`, `inputs-before.json`, `inputs-after.json`, `inputs-current-all.json`, `verification.json`, `verification-v1.json`, and per-APK signature, alignment and badging logs. The corrected output verifier reports `buildAndPackageChecksPassed: true`, **`releaseIdentityMatches: false`** and **`releaseReadinessPassed: false`**, exiting 1 instead of calling the release ready. Unit/lint reports remain under `android-client/app/build/`.

## Remaining phone acceptance

Physical phone acceptance **was not run in this verification**. No ADB inventory, device installation, emulator creation, pairing, microphone permission, dictation, network routing, update, uninstall or app-data clearing occurred.

When an authorized test phone is available, verify installation/update against the intended certificate without losing data; pairing and revoked/expired-credential recovery; requests and displayed results; explicit amber/red approval, cancel and receipt-specific undo; background/resume and reconnect without command replay; and on-device dictation on supported hardware. The companion also depends on the running Windows gateway, so the matched desktop build needs its own current-source acceptance. These remain required before calling the Android companion fully accepted for alpha.
