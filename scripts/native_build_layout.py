"""Select native output paths without reading evidence or creating directories."""
import argparse
import json
import os
from pathlib import Path
import stat
import tomllib

WINDOWS_TARGET = "x86_64-pc-windows-msvc"
WINDOWS_CMD_UNSAFE_PATH_CHARS = frozenset("&^%!()")
LAYOUT_ENVIRONMENT = ("CARGO_TARGET_DIR", "CARGO_BUILD_TARGET_DIR",
                      "CARGO_BUILD_BUILD_DIR", "CARGO_BUILD_TARGET")


def checked_path(path):
    """Check lexical ancestors before resolution so junctions cannot disappear."""
    path = Path(path)
    if not path.is_absolute() or ".." in path.parts:
        raise ValueError("Build paths must be absolute without parent traversal")
    current = Path(path.anchor)
    for part in path.parts[1:]:
        current /= part
        try:
            metadata = current.lstat()
        except FileNotFoundError:
            continue
        if (stat.S_ISLNK(metadata.st_mode) or getattr(metadata, "st_file_attributes", 0)
                & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)):
            raise ValueError(f"Build path contains a link/reparse point: {current}")
        if current != path and not stat.S_ISDIR(metadata.st_mode):
            raise ValueError(f"Build path ancestor is not a directory: {current}")
    return path.resolve()


class BuildLayout:
    def __init__(self, root, target_dir=None):
        self.root = checked_path(Path(root).absolute())
        self.external = target_dir is not None
        if self.external:
            raw = Path(target_dir)
            if (not raw.is_absolute() or raw == Path(raw.anchor)
                    or (os.name == "nt" and raw.anchor.startswith("\\"))
                    # pnpm is invoked through its Windows .cmd shim. Reject command
                    # processor metacharacters so a selected path cannot alter the
                    # argument/environment parsing of a child build process.
                    or any(any(ord(char) < 32 or char in '<>:"|?*{}'
                               or char in WINDOWS_CMD_UNSAFE_PATH_CHARS for char in part)
                           or part.endswith((".", " ")) for part in raw.parts[1:])):
                raise ValueError("External target must be an absolute dedicated local directory")
            self.target_dir = checked_path(raw)
            if (self.target_dir == self.root or self.target_dir.is_relative_to(self.root)
                    or self.root.is_relative_to(self.target_dir)):
                raise ValueError("External target must not overlap the FRIDAY workspace")
        else:
            self.target_dir = checked_path(self.root / "src-tauri/target")
        if self.target_dir.exists() and not self.target_dir.is_dir():
            raise ValueError("Native target must be a directory")
        self.build_dir = self.target_dir
        self.target_triple = WINDOWS_TARGET if self.external else None
        self.release_dir = self.target_dir / WINDOWS_TARGET / "release" if self.external else self.target_dir / "release"
        self.bundle_dir = self.release_dir / "bundle"
        self.work_dir = self.target_dir / "friday-packaging" if self.external else self.root / "scratch/installer-build"
        self.temp_dir = self.target_dir / "friday-temp" if self.external else None
        self.record_path = self.release_dir / "build-provenance.json"
        self.override_path = self.work_dir / "tauri-build-config.json"
        self.release_upload_dir = self.target_dir / "friday-release-upload" if self.external else self.root / "scratch/release-upload"
        for path in (self.release_dir, self.bundle_dir, self.work_dir, self.record_path,
                     self.override_path, self.release_upload_dir):
            self.check_path(path)
        if self.temp_dir is not None:
            self.check_path(self.temp_dir)

    def check_path(self, path):
        path = Path(path)
        boundary = self.target_dir if self.external else self.root
        if not path.is_absolute() or not path.is_relative_to(boundary):
            raise ValueError(f"Build output leaves selected layout: {path}")
        resolved = checked_path(path)
        if not resolved.is_relative_to(boundary):
            raise ValueError(f"Build output leaves selected layout: {path}")
        return resolved

    def identity(self):
        return {"mode": "external" if self.external else "workspace",
                "targetDir": self.target_dir.as_posix(), "buildDir": self.build_dir.as_posix(),
                "targetTriple": self.target_triple, "releaseDir": self.release_dir.as_posix()}

    def cargo_args(self):
        return (["--target", WINDOWS_TARGET, "--target-dir", str(self.target_dir),
                 "--config", "build.build-dir=" + json.dumps(self.build_dir.as_posix(), ensure_ascii=False)]
                if self.external else [])

    def tauri_args(self):
        return (["--target", WINDOWS_TARGET, "--", *self.cargo_args()[2:]]
                if self.external else [])

    def environment_overrides(self):
        if not self.external:
            return {}
        return {"CARGO_TARGET_DIR": str(self.target_dir), "CARGO_BUILD_TARGET_DIR": str(self.target_dir),
                "CARGO_BUILD_BUILD_DIR": str(self.build_dir), "CARGO_BUILD_TARGET": WINDOWS_TARGET,
                "TEMP": str(self.temp_dir), "TMP": str(self.temp_dir), "TMPDIR": str(self.temp_dir)}

    def environment(self):
        return {**os.environ, **self.environment_overrides()}

    def validate_default_configuration(self):
        if self.external:
            return
        for key in LAYOUT_ENVIRONMENT:
            if os.environ.get(key):
                raise ValueError(f"Ambient {key} changes native layout; use an explicit --target-dir")
        cargo_home = Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo"))
        directories = {cargo_home, self.root / "src-tauri/.cargo", self.root / ".cargo"}
        directories.update(parent / ".cargo" for parent in self.root.parents)
        for directory in directories:
            for filename in ("config", "config.toml"):
                config_path = directory / filename
                if config_path.is_file():
                    config = tomllib.loads(config_path.read_text(encoding="utf-8"))
                    if "include" in config:
                        raise ValueError(f"Cargo configuration includes another file: {config_path}; use an explicit --target-dir")
                    if set(config.get("build", {})) & {"target", "target-dir", "build-dir"}:
                        raise ValueError(f"Cargo configuration changes native layout: {config_path}; use an explicit --target-dir")

    def as_dict(self):
        return {"external": self.external, **{key: str(value) if value is not None else None for key, value in (
            ("targetDir", self.target_dir), ("buildDir", self.build_dir),
            ("targetTriple", self.target_triple), ("releaseDir", self.release_dir),
            ("bundleDir", self.bundle_dir), ("workDir", self.work_dir),
            ("tempDir", self.temp_dir), ("recordPath", self.record_path),
            ("overridePath", self.override_path), ("releaseUploadDir", self.release_upload_dir))},
            "cargoArgs": self.cargo_args(), "tauriArgs": self.tauri_args(),
            "environment": self.environment_overrides()}


def select_layout(root, target_dir=None):
    layout = BuildLayout(root, target_dir)
    layout.validate_default_configuration()
    return layout


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target-dir", type=Path)
    args = parser.parse_args()
    print(json.dumps(select_layout(Path(__file__).resolve().parents[1], args.target_dir).as_dict()))


if __name__ == "__main__":
    main()
