use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Component, Path, PathBuf};

const COMMIT: &str = "83c62e30d87daa70216dab6b984d00d20d96d585";

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryFont {
    family: String,
    style: String,
    full_name: String,
    file: String,
    bytes: usize,
    sha256: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryFamily {
    id: String,
    name: String,
    category: String,
    subsets: Vec<String>,
    license: String,
    license_sha256: String,
    fonts: Vec<LibraryFont>,
}

#[derive(Deserialize, Serialize)]
pub struct FontCatalog {
    version: u8,
    source: String,
    commit: String,
    families: Vec<LibraryFamily>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryOriginal {
    font: LibraryFont,
    bytes: Vec<u8>,
    license_text: String,
    license_sha256: String,
    source_url: String,
    commit: String,
}

fn library_root() -> Result<PathBuf, String> {
    let local =
        std::env::var_os("LOCALAPPDATA").ok_or("Local font library storage is unavailable.")?;
    Ok(PathBuf::from(local)
        .join("FRIDAY/font-library")
        .join(format!("google-fonts-{}", &COMMIT[..12])))
}

fn read_confined(root: &Path, relative: &str, limit: usize) -> Result<Vec<u8>, String> {
    let path = Path::new(relative);
    if path
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
        || relative.contains(':')
        || relative.contains('\\')
    {
        return Err("Invalid font library path.".into());
    }
    let canonical_root = root
        .canonicalize()
        .map_err(|_| "The local font library is not installed.")?;
    let target = root
        .join(path)
        .canonicalize()
        .map_err(|_| "The selected font library file is missing.")?;
    if !target.starts_with(&canonical_root) {
        return Err("Font library files must stay inside the installed collection.".into());
    }
    let file = std::fs::File::open(target).map_err(|error| error.to_string())?;
    if !file
        .metadata()
        .map_err(|error| error.to_string())?
        .is_file()
    {
        return Err("Select an ordinary font library file.".into());
    }
    let mut bytes = Vec::new();
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.is_empty() || bytes.len() > limit {
        return Err("Font library file exceeds its size limit.".into());
    }
    Ok(bytes)
}

fn valid_hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn catalog_at(root: &Path) -> Result<FontCatalog, String> {
    let catalog: FontCatalog =
        serde_json::from_slice(&read_confined(root, "catalog.json", 2_000_000)?).map_err(|_| {
            "The local font catalog is unreadable. Restore the verified collection."
        })?;
    if catalog.version != 1
        || catalog.commit != COMMIT
        || catalog.source != "https://github.com/google/fonts"
        || catalog.families.len() > 512
    {
        return Err("Unsupported font library catalog.".into());
    }
    let mut ids = std::collections::HashSet::new();
    for family in &catalog.families {
        let prefix = format!("ofl/{}/", family.id);
        if family.id.is_empty()
            || family.id.len() > 100
            || !family
                .id
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
            || !ids.insert(&family.id)
            || family.name.is_empty()
            || family.name.len() > 200
            || family.category.len() > 40
            || family.subsets.len() > 64
            || family.subsets.iter().any(|subset| subset.len() > 100)
            || family.license != format!("{prefix}OFL.txt")
            || !valid_hash(&family.license_sha256)
            || family.fonts.is_empty()
            || family.fonts.len() > 64
        {
            return Err("Invalid font family metadata.".into());
        }
        let mut files = std::collections::HashSet::new();
        for font in &family.fonts {
            let filename = font
                .file
                .strip_prefix(&prefix)
                .ok_or("Font belongs to a different family.")?;
            if filename.is_empty()
                || filename.contains(['/', '\\', ':'])
                || filename.len() > 200
                || !filename.ends_with(".ttf")
                || !files.insert(&font.file)
                || font.bytes == 0
                || font.bytes > 8_000_000
                || !valid_hash(&font.sha256)
                || font.family.is_empty()
                || font.family.len() > 200
                || font.full_name.len() > 200
                || font.style.len() > 100
            {
                return Err("Invalid font file metadata.".into());
            }
        }
    }
    Ok(catalog)
}

fn sha256(bytes: &[u8]) -> Result<String, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Security::Cryptography::{BCryptHash, BCRYPT_SHA256_ALG_HANDLE};
        let mut digest = [0u8; 32];
        let status = unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, bytes, &mut digest) };
        if status.0 < 0 {
            return Err("Windows could not verify the font original.".into());
        }
        Ok(digest.iter().map(|byte| format!("{byte:02x}")).collect())
    }
    #[cfg(not(windows))]
    {
        let _ = bytes;
        Err("The local font library requires Windows.".into())
    }
}

fn original_at(root: &Path, family_id: &str, file: &str) -> Result<LibraryOriginal, String> {
    let catalog = catalog_at(root)?;
    let family = catalog
        .families
        .iter()
        .find(|family| family.id == family_id)
        .ok_or("This font family is not in the installed collection.")?;
    let font = family
        .fonts
        .iter()
        .find(|font| font.file == file)
        .ok_or("This font is not in the selected family.")?;
    let bytes = read_confined(root, &font.file, 8_000_000)?;
    if bytes.len() != font.bytes
        || sha256(&bytes)? != font.sha256
        || !bytes.starts_with(&[0, 1, 0, 0])
    {
        return Err("The saved font bytes changed. Restore the verified original.".into());
    }
    let license_bytes = read_confined(root, &family.license, 32_000)?;
    if sha256(&license_bytes)? != family.license_sha256 {
        return Err("The font license bytes changed. Restore the verified original.".into());
    }
    let license_text =
        String::from_utf8(license_bytes).map_err(|_| "The font license is unreadable.")?;
    if !license_text
        .to_uppercase()
        .contains("SIL OPEN FONT LICENSE")
    {
        return Err("The selected family has no verified OFL license.".into());
    }
    Ok(LibraryOriginal {
        font: font.clone(),
        bytes,
        license_text,
        license_sha256: family.license_sha256.clone(),
        source_url: format!("https://github.com/google/fonts/tree/{COMMIT}/ofl/{family_id}"),
        commit: catalog.commit,
    })
}

#[tauri::command]
pub async fn font_library_catalog() -> Result<FontCatalog, String> {
    tokio::task::spawn_blocking(|| catalog_at(&library_root()?))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn font_library_original(
    family_id: String,
    file: String,
) -> Result<LibraryOriginal, String> {
    tokio::task::spawn_blocking(move || original_at(&library_root()?, &family_id, &file))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("friday-font-library-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(root.join("ofl/testfont")).unwrap();
        let font = [0u8, 1, 0, 0, 1, 2, 3, 4];
        let license = b"SIL OPEN FONT LICENSE Version 1.1";
        std::fs::write(root.join("ofl/testfont/Regular.ttf"), font).unwrap();
        std::fs::write(root.join("ofl/testfont/OFL.txt"), license).unwrap();
        let catalog = serde_json::json!({"version":1,"source":"https://github.com/google/fonts","commit":COMMIT,"families":[{"id":"testfont","name":"Test Font","category":"SANS_SERIF","subsets":["latin","arabic"],"license":"ofl/testfont/OFL.txt","licenseSha256":sha256(license).unwrap(),"fonts":[{"family":"Test Font","style":"Regular","fullName":"Test Font Regular","file":"ofl/testfont/Regular.ttf","bytes":font.len(),"sha256":sha256(&font).unwrap()}]}]});
        std::fs::write(
            root.join("catalog.json"),
            serde_json::to_vec(&catalog).unwrap(),
        )
        .unwrap();
        root
    }

    #[test]
    fn font_library_original_preserves_font_and_license() {
        let root = fixture();
        let original = original_at(&root, "testfont", "ofl/testfont/Regular.ttf").unwrap();
        assert_eq!(original.bytes, [0, 1, 0, 0, 1, 2, 3, 4]);
        assert!(original.license_text.contains("SIL OPEN FONT LICENSE"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn font_library_rejects_changed_font_and_license() {
        let root = fixture();
        std::fs::write(root.join("ofl/testfont/Regular.ttf"), b"changed").unwrap();
        assert!(original_at(&root, "testfont", "ofl/testfont/Regular.ttf").is_err());
        std::fs::write(
            root.join("ofl/testfont/Regular.ttf"),
            [0, 1, 0, 0, 1, 2, 3, 4],
        )
        .unwrap();
        std::fs::write(root.join("ofl/testfont/OFL.txt"), b"changed").unwrap();
        assert!(original_at(&root, "testfont", "ofl/testfont/Regular.ttf").is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn font_library_refuses_arbitrary_files_and_foreign_family() {
        let root = fixture();
        for file in [
            "../catalog.json",
            "C:/Windows/win.ini",
            "ofl/other/Regular.ttf",
            "ofl/testfont/OFL.txt",
        ] {
            assert!(original_at(&root, "testfont", file).is_err());
            assert!(read_confined(&root, file, 1).is_err());
        }
        assert!(original_at(&root, "other", "ofl/testfont/Regular.ttf").is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn font_library_catalog_does_not_read_all_originals() {
        let root = fixture();
        std::fs::remove_file(root.join("ofl/testfont/Regular.ttf")).unwrap();
        assert_eq!(catalog_at(&root).unwrap().families.len(), 1);
        assert!(original_at(&root, "testfont", "ofl/testfont/Regular.ttf").is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "Requires the explicitly provisioned local font collection"]
    fn font_library_installed_collection_reads_verified_arabic_and_latin() {
        let root = library_root().unwrap();
        let catalog = catalog_at(&root).unwrap();
        assert!(catalog.families.len() >= 200);
        for id in ["amiri", "inter"] {
            let family = catalog
                .families
                .iter()
                .find(|family| family.id == id)
                .unwrap();
            let original = original_at(&root, id, &family.fonts[0].file).unwrap();
            assert_eq!(original.bytes.len(), family.fonts[0].bytes);
            assert!(original.license_text.contains("SIL OPEN FONT LICENSE"));
        }
    }
}
