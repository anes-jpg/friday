# FRIDAY Windows setup

The native setup artwork uses the bundled Archivo Black and Manrope fonts and the monochrome surfaces from `DESIGN.md`. `FridayUI.wxs` supplies the MSI dialogs; the NSIS skin is applied to Tauri's generated installer source. App names, registry keys, upgrade code, shortcuts and the generated resource list are retained.

The stock WiX fallback uses a light text region in `wix-dialog.bmp` and `wix-banner.bmp`, because its native labels are black. The custom `FridayUI` uses separate dark `wix-background.bmp` artwork with explicitly light text styles. Do not reuse the dark full-width bitmap in stock dialogs.

From the repository root, build current sources and validate both packages:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows-installers.ps1
```

Pass `-PythonPath` if the Python environment with Pillow and the companion test packages is somewhere other than `.companion-venv/Scripts/python.exe`. `-TauriToolsRoot` selects an existing Tauri NSIS/WiX tool cache.

If verification passed but packaging stopped because the disk filled up, resume on unchanged app sources with:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows-installers.ps1 -ResumePackaging -CleanDebugCache
```

This removes only `src-tauri/target/debug`, including generated test binaries and incremental caches, and skips the completed verification phase. It preserves release build caches, installers, models and app data. Later test/development builds regenerate the debug directory. Cleanup refuses linked cache paths or active build processes. Add `-WhatIf` to preview without deleting files or running a build. The script requires at least 6 GB free before checks and again before packaging; a completely clean build may need more.

The build checks TypeScript, frontend tests, Python packaging/companion tests and the focused native harness regressions. It then builds the desktop and generates Tauri's packages. Branding compiles into `scratch/installer-build/packages` and copies both packages to `src-tauri/target/release/bundle` only after NSIS, WiX and MSI validation succeed. Its verification record binds the package hashes to that result.

WiX validation requires access to the Windows Installer service. A sandbox error such as `LGHT0217` is a blocked validation, not a passed build. Do not disable validation to publish the package.

Open both setup wizards to inspect text, keyboard navigation, folder selection and cancellation before publishing. A successful compiler run does not establish those behaviors. Setup execution is separate from these build scripts.

`scripts/prepare-preview-release.py` verifies the branded package hashes and includes these sources, artwork and scripts in the source ZIP. It refuses missing or stale validation records and does not reuse historical application test counts. The existing publisher also refuses replacing a published asset with different content; a subsequent preview needs its own release identity.
