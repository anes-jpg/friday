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
import sys
import uuid
from native_build_layout import select_layout
from release_build_provenance import verify_build

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "src-tauri/windows/artwork"
UPGRADE_CODE = "95c00742-095a-5f21-90c2-4b05e4129b44"


def replace_once(source, pattern, replacement):
    result, count = re.subn(pattern, lambda _: replacement, source, count=0, flags=re.MULTILINE | re.DOTALL)
    if count != 1:
        raise ValueError(f"Generated installer changed: expected one match for {pattern}, found {count}")
    return result


def run(*arguments, env=None):
    options = {} if env is None else {"env": env}
    subprocess.run([str(argument) for argument in arguments], cwd=ROOT, check=True, **options)


def sha256_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def promote_packages(layout, staged, output, packages, verification):
    """Prepare both packages and their receipt before replacing any of them."""
    prepared = []
    records = []
    identifier = uuid.uuid4().hex
    for path in packages:
        destination = output / path.relative_to(staged)
        candidate = destination.with_name(destination.name + f".{identifier}.pending")
        backup = destination.with_name(destination.name + f".{identifier}.previous")
        for checked in (path, destination, candidate, backup):
            layout.check_path(checked)
        if not path.is_file():
            raise ValueError(f"Installer compiler did not produce its staged package: {path}")
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, candidate)
        if sha256_file(path) != sha256_file(candidate):
            raise ValueError(f"Installer package copy changed: {path.name}")
        existed = destination.exists()
        if existed:
            shutil.copy2(destination, backup)
        prepared.append((destination, candidate, backup, existed))
        records.append({"path": str(destination), "sha256": sha256_file(candidate),
                        "size": candidate.stat().st_size})
    destination = output / "installer-verification.json"
    candidate = destination.with_name(destination.name + f".{identifier}.pending")
    backup = destination.with_name(destination.name + f".{identifier}.previous")
    for checked in (destination, candidate, backup):
        layout.check_path(checked)
    candidate.write_text(json.dumps({**verification, "assets": records}, indent=2), encoding="utf-8")
    existed = destination.exists()
    if existed:
        shutil.copy2(destination, backup)
    prepared.append((destination, candidate, backup, existed))
    replaced = []
    try:
        for destination, candidate, backup, existed in prepared:
            layout.check_path(destination)
            layout.check_path(candidate)
            candidate.replace(destination)
            replaced.append((destination, backup, existed))
    except (OSError, ValueError) as failure:
        failures = []
        for destination, backup, existed in reversed(replaced):
            try:
                layout.check_path(destination)
                if existed:
                    layout.check_path(backup)
                    backup.replace(destination)
                else:
                    destination.unlink()
            except (OSError, ValueError) as rollback_error:
                failures.append(str(rollback_error))
        if failures:
            raise OSError("Installer promotion failed and rollback is incomplete; retained .previous files: "
                          + "; ".join(failures)) from failure
        raise
    for destination, _, backup, existed in prepared:
        if existed:
            try:
                layout.check_path(backup)
                backup.unlink()
            except (OSError, ValueError) as error:
                print(f"Verified packages promoted; previous backup retained at {backup}: {error}", file=sys.stderr)
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--target-dir", type=Path, help="explicit external native build directory")
    parser.add_argument("--tauri-tools-root", type=Path, default=Path(os.environ.get("LOCALAPPDATA", "")) / "tauri")
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args()
    layout = select_layout(ROOT, args.target_dir)
    output = args.output or (layout.bundle_dir if layout.external else ROOT / "scratch/installer-preview")
    layout.check_path(output)
    output = output.resolve()
    if layout.external and output != layout.bundle_dir:
        raise ValueError("External installer output must be the selected build bundle directory")
    if not layout.external and ROOT not in output.parents:
        raise ValueError("Installer output must stay inside the FRIDAY workspace")
    for relative in ("nsis/friday_1.0.0_x64-setup.exe", "msi/friday_1.0.0_x64_en-US.msi",
                     "installer-verification.json"):
        layout.check_path(output / relative)
    verify_options = {"target_dir": layout.target_dir} if layout.external else {}
    provenance = verify_build(ROOT, **verify_options)
    # Keep failed attempts for diagnosis and never accept a previous attempt's
    # staged EXE/MSI as the result of this invocation. Default paths stay stable.
    work = layout.work_dir / ("branding-" + uuid.uuid4().hex) if layout.external else layout.work_dir
    layout.check_path(work)
    work.mkdir(parents=True, exist_ok=True)
    staged = work / "packages"
    nsis = layout.release_dir / "nsis/x64"
    layout.check_path(nsis / "installer.nsi")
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
        layout.check_path(include)
        layout.check_path(work / include.name)
        shutil.copy2(include, work / include.name)
    layout.check_path(work / "installer.nsi")
    (work / "installer.nsi").write_text(source, encoding="utf-8")

    wix = layout.release_dir / "wix/x64"
    layout.check_path(wix / "main.wxs")
    main_wxs = (wix / "main.wxs").read_text(encoding="utf-8")
    if f'UpgradeCode="{UPGRADE_CODE}"' not in main_wxs:
        raise ValueError("MSI upgrade identity changed; refusing to package")
    main_wxs = replace_once(main_wxs, r'\s*<UI>.*?</UI>', "")
    main_wxs = replace_once(main_wxs, r'<UIRef Id="WixUI_InstallDir"\s*/>', '<UIRef Id="FridayUI" />')
    layout.check_path(work / "main.wxs")
    (work / "main.wxs").write_text(main_wxs, encoding="utf-8")
    layout.check_path(exe)
    layout.check_path(msi)
    exe.parent.mkdir(parents=True, exist_ok=True)
    msi.parent.mkdir(parents=True, exist_ok=True)
    if args.prepare_only:
        print(f"Prepared branded installer sources in {work}")
        return
    tools = args.tauri_tools_root
    compiler_options = {}
    if layout.external:
        layout.check_path(layout.temp_dir)
        layout.temp_dir.mkdir(parents=True, exist_ok=True)
        compiler_options["env"] = layout.environment()
    layout.check_path(wix / "locale.wxl")
    run(tools / "NSIS/makensis.exe", "-V2", work / "installer.nsi", **compiler_options)
    run(tools / "WixTools314/candle.exe", "-nologo", "-arch", "x64", "-out", work / "main.wixobj", work / "main.wxs", **compiler_options)
    run(tools / "WixTools314/candle.exe", "-nologo", "-arch", "x64", f"-dFridayArtwork={ART}", "-out", work / "FridayUI.wixobj", ROOT / "src-tauri/windows/FridayUI.wxs", **compiler_options)
    run(tools / "WixTools314/light.exe", "-nologo", "-ext", str(tools / "WixTools314/WixUIExtension.dll"), "-cultures:en-us",
        "-loc", wix / "locale.wxl", "-out", msi, work / "main.wixobj", work / "FridayUI.wixobj", **compiler_options)
    # A failed MSI validation must not replace just the EXE in the release bundle.
    # Only promote packages once both compilers and WiX validation succeed.
    verify_build(ROOT, provenance, **verify_options)
    for path in (exe, msi):
        layout.check_path(path)
        if not path.is_file():
            raise ValueError(f"Installer compiler did not produce its staged package: {path}")
        layout.check_path(output / path.relative_to(staged))
    layout.check_path(output / "installer-verification.json")
    records = promote_packages(layout, staged, output, (exe, msi), {"upgradeCode":UPGRADE_CODE, "branded":True,
        "visualInspection":"pending: inspect actual wizard before publishing", "payload":"Tauri-generated resource list and existing compiled binary",
        "msiValidation":"passed", "buildProvenance": provenance})
    print(json.dumps(records, indent=2))


if __name__ == "__main__":
    main()
