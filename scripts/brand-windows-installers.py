"""Skin fresh Tauri-generated setup sources while retaining its payload and identity.

Run after `pnpm tauri build --bundles nsis,msi`, through build-windows-installers.ps1.
Uses the existing Tauri NSIS/WiX tools. Never runs or installs the resulting packages.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from release_build_provenance import verify_build

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "src-tauri/windows/artwork"
UPGRADE_CODE = "95c00742-095a-5f21-90c2-4b05e4129b44"


def replace_once(source, pattern, replacement):
    result, count = re.subn(pattern, lambda _: replacement, source, count=0, flags=re.MULTILINE | re.DOTALL)
    if count != 1:
        raise ValueError(f"Generated installer changed: expected one match for {pattern}, found {count}")
    return result


def run(*arguments):
    subprocess.run([str(argument) for argument in arguments], cwd=ROOT, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "scratch/installer-preview")
    parser.add_argument("--tauri-tools-root", type=Path, default=Path(os.environ.get("LOCALAPPDATA", "")) / "tauri")
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args()
    output = args.output.resolve()
    if ROOT not in output.parents:
        raise ValueError("Installer output must stay inside the FRIDAY workspace")
    provenance = verify_build(ROOT)
    work = ROOT / "scratch/installer-build"
    work.mkdir(parents=True, exist_ok=True)
    staged = work / "packages"
    nsis = ROOT / "src-tauri/target/release/nsis/x64"
    source = (nsis / "installer.nsi").read_text(encoding="utf-8")
    for name, value in {"INSTALLERICON": ROOT / "src-tauri/icons/icon.ico", "UNINSTALLERICON": ROOT / "src-tauri/icons/icon.ico",
            "SIDEBARIMAGE": ART / "nsis-sidebar.bmp", "HEADERIMAGE": ART / "nsis-header.bmp"}.items():
        source = replace_once(source, rf'^!define {name} "[^"\r\n]*"$', f'!define {name} "{value}"')
    exe = staged / "nsis/friday_1.0.0_x64-setup.exe"
    msi = staged / "msi/friday_1.0.0_x64_en-US.msi"
    source = replace_once(source, r'^!define OUTFILE "[^"\r\n]*"$', f'!define OUTFILE "{exe}"')
    skin = '''; FRIDAY visual identity. Keep PRODUCTNAME and registry keys unchanged.
!define MUI_BGCOLOR "151716"
!define MUI_TEXTCOLOR "F4F3EF"
!define MUI_HEADER_TRANSPARENT_TEXT
!define MUI_WELCOMEPAGE_TITLE "Install FRIDAY"
!define MUI_WELCOMEPAGE_TEXT "A voice-first operator for Windows.$\\r$\\n$\\r$\\nSetup installs FRIDAY and its local speech assets. You can choose any compatible model provider when you open the app.$\\r$\\n$\\r$\\nDevelopment preview for Windows 10 / 11, x64."
!define MUI_FINISHPAGE_TITLE "FRIDAY is installed"
!define MUI_FINISHPAGE_TEXT "Open FRIDAY to connect your model provider, configure your microphone and pair an Android phone.$\\r$\\n$\\r$\\nUse Settings to change these choices at any time."
Caption "FRIDAY setup"
SetFont "Segoe UI" 10
'''
    source = replace_once(source, r'^!include MUI2\.nsh$', skin + "\n!include MUI2.nsh")
    source = replace_once(source, r'^BrandingText "[^"\r\n]*"$', 'BrandingText "FRIDAY · Windows operator"')
    for include in nsis.glob("*.nsh"):
        shutil.copy2(include, work / include.name)
    (work / "installer.nsi").write_text(source, encoding="utf-8")

    main_wxs = (ROOT / "src-tauri/target/release/wix/x64/main.wxs").read_text(encoding="utf-8")
    if f'UpgradeCode="{UPGRADE_CODE}"' not in main_wxs:
        raise ValueError("MSI upgrade identity changed; refusing to package")
    main_wxs = replace_once(main_wxs, r'\s*<UI>.*?</UI>', "")
    main_wxs = replace_once(main_wxs, r'<UIRef Id="WixUI_InstallDir"\s*/>', '<UIRef Id="FridayUI" />')
    (work / "main.wxs").write_text(main_wxs, encoding="utf-8")
    exe.parent.mkdir(parents=True, exist_ok=True)
    msi.parent.mkdir(parents=True, exist_ok=True)
    if args.prepare_only:
        print(f"Prepared branded installer sources in {work}")
        return
    tools = args.tauri_tools_root
    run(tools / "NSIS/makensis.exe", "-V2", work / "installer.nsi")
    run(tools / "WixTools314/candle.exe", "-nologo", "-arch", "x64", "-out", work / "main.wixobj", work / "main.wxs")
    run(tools / "WixTools314/candle.exe", "-nologo", "-arch", "x64", f"-dFridayArtwork={ART}", "-out", work / "FridayUI.wixobj", ROOT / "src-tauri/windows/FridayUI.wxs")
    run(tools / "WixTools314/light.exe", "-nologo", "-ext", str(tools / "WixTools314/WixUIExtension.dll"), "-cultures:en-us",
        "-loc", ROOT / "src-tauri/target/release/wix/x64/locale.wxl", "-out", msi, work / "main.wixobj", work / "FridayUI.wixobj")
    # A failed MSI validation must not replace just the EXE in the release bundle.
    # Only promote packages once both compilers and WiX validation succeed.
    verify_build(ROOT, provenance)
    records = []
    for path in (exe, msi):
        destination = output / path.relative_to(staged)
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, destination)
        records.append({"path":str(destination), "sha256":hashlib.sha256(destination.read_bytes()).hexdigest(), "size":destination.stat().st_size})
    (output / "installer-verification.json").write_text(json.dumps({"upgradeCode":UPGRADE_CODE, "branded":True, "assets":records,
        "visualInspection":"pending: inspect actual wizard before publishing", "payload":"Tauri-generated resource list and existing compiled binary",
        "msiValidation":"passed", "buildProvenance": provenance}, indent=2), encoding="utf-8")
    print(json.dumps(records, indent=2))


if __name__ == "__main__":
    main()
