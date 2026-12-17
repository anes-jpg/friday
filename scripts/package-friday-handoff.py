"""Package local FRIDAY continuity guidance and allowlisted working source; never uploads."""
import hashlib
import importlib.util
import json
import re
from pathlib import Path
import zipfile
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "scratch/friday-handoff"
SKILL = ROOT / "skills/friday-continuity"


def digest(content):
    return hashlib.sha256(content).hexdigest()


def verified_archive(destination, entries, manifest, *, expected_records=None):
    # Freeze the small audited planner closure before opening the destination.
    # The bytes checked here are the bytes written, even if a source changes.
    expected_records = expected_records or {}
    pinned_content = {}
    for name, expected in expected_records.items():
        matches = [path for path, entry_name in entries if entry_name == name]
        if len(matches) != 1:
            raise ValueError(f"Required pinned handoff source is missing or duplicated: {name}")
        with matches[0].open("rb") as source:
            content = source.read(expected["size"] + 1)
        if len(content) != expected["size"] or digest(content) != expected["sha256"]:
            raise ValueError(f"Pinned handoff source changed before packaging: {name}")
        pinned_content[name] = content
    records = []
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for path, name in entries:
            content = pinned_content[name] if name in pinned_content else path.read_bytes()
            records.append({"path": name, "size": len(content), "sha256": digest(content)})
            archive.writestr(name, content)
        archive.writestr("HANDOFF-MANIFEST.json", json.dumps({**manifest, "files": records}, indent=2) + "\n")
    with zipfile.ZipFile(destination) as archive:
        if archive.testzip() is not None:
            raise ValueError(f"Archive integrity failed: {destination.name}")
        for record in records:
            if digest(archive.read(record["path"])) != record["sha256"]:
                raise ValueError(f"Archived hash mismatch: {record['path']}")
    return {"file": destination.name, "size": destination.stat().st_size,
            "sha256": digest(destination.read_bytes()), "sourceFileCount": len(records)}


def main():
    spec = importlib.util.spec_from_file_location("friday_release_source", ROOT / "scripts/prepare-preview-release.py")
    release = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(release)
    paths = release.source_candidates()  # Existing allowlist, secret screening and vendor handling.
    required = {"FRIDAY_HANDOFF.md", "skills/friday-continuity/SKILL.md", "src/lib/workbench.ts",
                "src/components/workbench/WorkbenchShell.tsx", "src-tauri/src/companion_setup.rs"}
    if not required.issubset({path.relative_to(ROOT).as_posix() for path in paths}):
        raise ValueError("Required current handoff/source files are missing")
    for page in [ROOT / "FRIDAY_HANDOFF.md", *SKILL.rglob("*.md")]:
        # The skill's real Markdown links are local files; repository source references use code spans.
        for target in re.findall(r"\]\(([^)]+)\)", page.read_text(encoding="utf-8")):
            if "://" not in target and not target.startswith("#") and not (page.parent / target.split("#")[0]).exists():
                raise ValueError(f"Broken handoff link in {page.name}: {target}")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    manifest = {
        "generatedAtUtc": datetime.now(timezone.utc).isoformat(),
        "repositoryBaseCommit": release.git("rev-parse", "HEAD").decode().strip(),
        "includesUncommittedSource": True,
        "notATestCertificate": True,
        "excluded": "Credentials, personal databases, local settings, environments, build outputs and model weights",
        "startHere": "FRIDAY_HANDOFF.md in the working-source archive; friday-continuity/SKILL.md in the skill archive",
    }
    source_entries = [(path, path.relative_to(ROOT).as_posix()) for path in paths]
    skill_entries = [(path, "friday-continuity/" + path.relative_to(SKILL).as_posix())
                     for path in sorted(SKILL.rglob("*")) if path.is_file() and "__pycache__" not in path.parts and not path.is_symlink()]
    results = [
        verified_archive(OUTPUT / "FRIDAY-working-source.zip", source_entries, manifest,
                         expected_records=release.planner_source_records()),
        verified_archive(OUTPUT / "friday-continuity.zip", skill_entries, manifest),
    ]
    (OUTPUT / "SHA256SUMS.txt").write_text("".join(f"{item['sha256']}  {item['file']}\n" for item in results), encoding="ascii")
    print(json.dumps({"output": str(OUTPUT), "artifacts": results}, indent=2))


if __name__ == "__main__":
    main()
