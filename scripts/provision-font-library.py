import argparse
import concurrent.futures
import ctypes
import hashlib
import json
import os
from pathlib import Path
import re
import struct
import time
import urllib.parse
import urllib.request


COMMIT = "83c62e30d87daa70216dab6b984d00d20d96d585"
FAMILIES = """
abel abrilfatface acme alegreya alegreyasans alexandria alice almarai amiri
amiriquran anton archivo archivoblack arefruqaa arefruqaaink arimo assistant asul
atkinsonhyperlegible atkinsonhyperlegiblemono atkinsonhyperlegiblenext audiowide baloo2 baloobhaijaan2 barlow barlowcondensed barlowsemicondensed
bebasneue belgrano berkshireswash bevan biorhyme bitter blackopsone bodonimoda boogaloo
bricolagegrotesque bungee cabin cabincondensed cairo cairoplay cardo catamaran changa
chivo chivomono cinzel comfortaa commissioner contrailone cormorant cormorantgaramond cormorantinfant
courgette crimsonpro crimsontext cuprum dmmono dmsans dmserifdisplay dmseriftext domine
dosis ebgaramond economica elmessiri epilogue exo exo2 faustina figtree
firacode firamono firasans fjallaone frankruhllibre fraunces fredoka gabarito geist
geistmono gelasio glegoo gruppo halant hammersmithone harmattan heebo hind
ibmplexmono ibmplexsans ibmplexsansarabic ibmplexsanscondensed ibmplexsanshebrew ibmplexserif inconsolata instrumentsans instrumentserif
inter italiana josefinsans josefinslab jost kanit karla katibeh khand
koulen lateef lemonada lexend lexenddeca lexendmega librebaskerville librefranklin limelight
literata lobster lora lustria mada manrope marcellus marhey martel
mavenpro merriweather merriweathersans michroma mirza montserrat mplus1 mukta mulish
newsreader notokufiarabic notonaskharabic notonastaliqurdu notosans notosansarabic notoserif notoserifdisplay nunito
nunitosans oldstandardtt onest opensans orbitron oswald outfit overpass overpassmono
oxygen patuaone philosopher playfairdisplay plusjakartasans pontanosans poppins prata pridi
prompt prozalibre ptmono ptsans ptserif publicsans qahiri questrial quicksand
rajdhani rakkas raleway ramabhadra redhatdisplay redhatmono redhattext reemkufi reemkufifun
reemkufiink righteous roboto robotocondensed robotomono robotoserif rokkitt rubik rubikmonoone
rufina russoone sansita sarabun scheherazadenew sen sharetechmono sigmar slabo27px
sora sourcecodepro sourcesans3 sourceserif4 spacegrotesk spacemono spectral spinnaker squadaone
staatliches syne tajawal teko tenorsans thabit titilliumweb urbanist vazirmatn
vollkorn worksans yanonekaffeesatz yantramanav yesevaone zain zillaslab
""".split()


def fetch(url, limit):
    request = urllib.request.Request(url, headers={"User-Agent": "FRIDAY-font-library/1.0"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                if response.geturl().split("/")[2] not in {"api.github.com", "raw.githubusercontent.com"}:
                    raise ValueError("Unexpected font source redirect")
                data = response.read(limit + 1)
                if len(data) > limit:
                    raise ValueError("Font source exceeded size limit")
                return data
        except (OSError, TimeoutError):
            if attempt == 2:
                raise
            time.sleep(attempt + 1)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verified_file(root, entry):
    relative = Path(entry["path"])
    if relative.is_absolute() or ".." in relative.parts or len(relative.parts) != 3:
        raise ValueError("Invalid source font path")
    target = root / relative
    data = target.read_bytes() if target.exists() else fetch(
        f"https://raw.githubusercontent.com/google/fonts/{COMMIT}/{urllib.parse.quote(entry['path'])}", 8_000_000
    )
    blob_hash = hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()
    if blob_hash != entry["sha"] or len(data) != entry["size"]:
        raise ValueError(f"Pinned source hash mismatch: {relative}")
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as output:
            output.write(data)
    return target, data


def font_names(data):
    if len(data) < 12 or data[:4] != b"\0\1\0\0":
        raise ValueError("Not an SFNT TrueType font")
    tables = struct.unpack_from(">H", data, 4)[0]
    if tables > 256 or 12 + tables * 16 > len(data):
        raise ValueError("Invalid font directory")
    for index in range(tables):
        tag, _, offset, length = struct.unpack_from(">4sIII", data, 12 + index * 16)
        if offset + length > len(data):
            raise ValueError("Invalid font table bounds")
        if tag == b"name":
            table = data[offset:offset + length]
    if "table" not in locals() or len(table) < 6:
        raise ValueError("Font has no name table")
    _, count, strings = struct.unpack_from(">HHH", table)
    names = {}
    for index in range(count):
        if 6 + (index + 1) * 12 > len(table):
            raise ValueError("Invalid font name record")
        platform, _, language, name_id, length, offset = struct.unpack_from(">HHHHHH", table, 6 + index * 12)
        if strings + offset + length > len(table):
            raise ValueError("Invalid font name string")
        if name_id in {1, 2, 4, 6, 16, 17} and (name_id not in names or language == 1033):
            raw = table[strings + offset:strings + offset + length]
            names[name_id] = raw.decode("utf-16-be" if platform in {0, 3} else "mac_roman").strip("\0")
    if not names.get(1) or not names.get(4):
        raise ValueError("Font family/full name is missing")
    return {"family": names.get(16, names[1]), "style": names.get(17, names.get(2, "Regular")), "fullName": names[4], "postscriptName": names.get(6, "")}


def download_library(root):
    tree = json.loads(fetch(f"https://api.github.com/repos/google/fonts/git/trees/{COMMIT}?recursive=1", 24_000_000))
    if tree.get("truncated"):
        raise ValueError("Official font tree is truncated")
    entries = {entry["path"]: entry for entry in tree["tree"] if entry["type"] == "blob"}
    selected = sorted({family for family in FAMILIES if f"ofl/{family}/OFL.txt" in entries and f"ofl/{family}/METADATA.pb" in entries})

    def family_files(family):
        prefix = f"ofl/{family}/"
        candidates = [entry for path, entry in entries.items() if path.startswith(prefix) and len(path.split("/")) == 3 and path.lower().endswith(".ttf") and 0 < entry["size"] <= 8_000_000]
        if not candidates:
            raise ValueError(f"No eligible original fonts: {family}")
        license_path, license_data = verified_file(root, entries[prefix + "OFL.txt"])
        if b"SIL OPEN FONT LICENSE" not in license_data.upper():
            raise ValueError(f"Missing expected license: {family}")
        _, metadata_data = verified_file(root, entries[prefix + "METADATA.pb"])
        metadata = metadata_data.decode("utf-8")
        family_name = re.search(r'^name:\s*"([^"]+)"', metadata, re.MULTILINE)
        category = re.search(r'^category:\s*"([^"]+)"', metadata, re.MULTILINE)
        subsets = re.findall(r'^subsets:\s*"([^"]+)"', metadata, re.MULTILINE)
        fonts = []
        for entry in sorted(candidates, key=lambda item: item["path"]):
            target, data = verified_file(root, entry)
            fonts.append({**font_names(data), "file": target.relative_to(root).as_posix(), "bytes": len(data), "sha256": digest(data), "gitBlobSha1": entry["sha"]})
        return {"id": family, "name": family_name.group(1) if family_name else fonts[0]["family"], "category": category.group(1) if category else "OTHER", "subsets": subsets, "license": license_path.relative_to(root).as_posix(), "licenseSha256": digest(license_data), "fonts": fonts}

    families, failures = [], []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as executor:
        pending = {executor.submit(family_files, family): family for family in selected}
        for future in concurrent.futures.as_completed(pending):
            try:
                families.append(future.result())
            except Exception as error:
                failures.append({"id": pending[future], "error": str(error)})
            print(json.dumps({"completed": len(families), "failed": len(failures), "total": len(selected)}), flush=True)
    families.sort(key=lambda item: item["name"].casefold())
    manifest = {"version": 1, "source": "https://github.com/google/fonts", "commit": COMMIT, "families": families, "failures": failures, "missingRequested": sorted(set(FAMILIES) - set(selected))}
    (root / "catalog.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    if failures:
        raise ValueError("Some font families failed; see catalog.json")
    return manifest


def verify_library(root, catalog):
    for family in catalog["families"]:
        if digest((root / family["license"]).read_bytes()) != family["licenseSha256"]:
            raise ValueError("License integrity mismatch")
        for font in family["fonts"]:
            data = (root / font["file"]).read_bytes()
            if len(data) != font["bytes"] or digest(data) != font["sha256"]:
                raise ValueError("Font integrity mismatch")
            font_names(data)
    return {"families": len(catalog["families"]), "fonts": sum(len(family["fonts"]) for family in catalog["families"]), "bytes": sum(font["bytes"] for family in catalog["families"] for font in family["fonts"])}


def install_library(root, catalog):
    import winreg
    destination = Path(os.environ["LOCALAPPDATA"]) / "Microsoft/Windows/Fonts"
    destination.mkdir(parents=True, exist_ok=True)
    registry_path = r"Software\Microsoft\Windows NT\CurrentVersion\Fonts"
    gdi = ctypes.WinDLL("gdi32", use_last_error=True)
    gdi.AddFontResourceExW.argtypes = [ctypes.c_wchar_p, ctypes.c_uint, ctypes.c_void_p]
    gdi.AddFontResourceExW.restype = ctypes.c_int
    inventory_path = root / "windows-installation.json"
    inventory = json.loads(inventory_path.read_text(encoding="utf-8")) if inventory_path.exists() else {"version": 1, "entries": []}
    known = {entry["sha256"] for entry in inventory["entries"]}
    with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, registry_path, 0, winreg.KEY_READ | winreg.KEY_WRITE) as registry:
        for family in catalog["families"]:
            for font in family["fonts"]:
                target = destination / f"FRIDAY-GF-{font['sha256'][:24]}.ttf"
                if target.exists() and digest(target.read_bytes()) != font["sha256"]:
                    raise ValueError("Existing installation bytes differ; refusing replacement")
                if not target.exists():
                    with target.open("xb") as output:
                        output.write((root / font["file"]).read_bytes())
                key = f"FRIDAY {font['fullName']} [{font['sha256'][:12]}] (TrueType)"
                try:
                    previous, _ = winreg.QueryValueEx(registry, key)
                    if previous != str(target):
                        raise ValueError("Existing font registry value differs; refusing replacement")
                except FileNotFoundError:
                    winreg.SetValueEx(registry, key, 0, winreg.REG_SZ, str(target))
                if font["sha256"] not in known:
                    loaded = gdi.AddFontResourceExW(str(target), 0, None)
                    inventory["entries"].append({"family": family["name"], "fullName": font["fullName"], "file": str(target), "registryKey": key, "sha256": font["sha256"], "sessionFacesLoaded": loaded})
                    known.add(font["sha256"])
                    inventory_path.write_text(json.dumps(inventory, ensure_ascii=False, indent=2), encoding="utf-8")
                    if loaded == 0:
                        raise ValueError(f"Windows did not load font: {font['fullName']}")
    user = ctypes.WinDLL("user32", use_last_error=True)
    user.SendMessageTimeoutW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_ssize_t, ctypes.c_uint, ctypes.c_uint, ctypes.POINTER(ctypes.c_size_t)]
    result = ctypes.c_size_t()
    user.SendMessageTimeoutW(0xFFFF, 0x001D, 0, 0, 2, 5000, ctypes.byref(result))
    return {"installedFiles": len(inventory["entries"]), "sessionFacesLoaded": sum(entry["sessionFacesLoaded"] for entry in inventory["entries"])}


def verify_installation(root, catalog):
    import winreg
    inventory = json.loads((root / "windows-installation.json").read_text(encoding="utf-8"))
    expected = {font["sha256"] for family in catalog["families"] for font in family["fonts"]}
    installed = {entry["sha256"] for entry in inventory["entries"]}
    if expected != installed:
        raise ValueError("Windows installation inventory is incomplete")
    destination = (Path(os.environ["LOCALAPPDATA"]) / "Microsoft/Windows/Fonts").resolve()
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows NT\CurrentVersion\Fonts") as registry:
        for entry in inventory["entries"]:
            target = Path(entry["file"]).resolve()
            if target.parent != destination or digest(target.read_bytes()) != entry["sha256"]:
                raise ValueError("Installed font path or bytes changed")
            value, kind = winreg.QueryValueEx(registry, entry["registryKey"])
            if kind != winreg.REG_SZ or value != str(target) or entry["sessionFacesLoaded"] <= 0:
                raise ValueError("Installed font registration does not match its inventory")
    return {"verifiedInstalledFiles": len(installed)}


def main():
    parser = argparse.ArgumentParser(description="Download, verify and optionally install a pinned open-license font library for the current Windows user.")
    parser.add_argument("--root", type=Path, default=Path(os.environ.get("LOCALAPPDATA", ".")) / "FRIDAY/font-library" / f"google-fonts-{COMMIT[:12]}")
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--install", action="store_true")
    parser.add_argument("--verify-installed", action="store_true")
    args = parser.parse_args()
    root = args.root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    catalog = download_library(root) if args.download else json.loads((root / "catalog.json").read_text(encoding="utf-8"))
    report = {"root": str(root), "commit": COMMIT, **verify_library(root, catalog)}
    if args.install:
        report.update(install_library(root, catalog))
    if args.verify_installed:
        report.update(verify_installation(root, catalog))
    (root / "verification.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report), flush=True)


if __name__ == "__main__":
    main()
