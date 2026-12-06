//! A non-secret installation marker, independent of accounts and Keychain.
//! Losing this file rotates the journal writer; it never resets local prose.

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;

const FILE_NAME: &str = "sync-installation-v2.json";
const LOCK_NAME: &str = "sync-installation-v2.lock";

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Identity {
    version: u8,
    installation_id: String,
}

fn random_id() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).map_err(|_| "installation randomness unavailable")?;
    Ok(format!(
        "install-{}",
        bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
    ))
}

fn read_identity(path: &Path) -> Result<String, String> {
    let metadata = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.len() > 1024 {
        return Err("invalid installation identity file".into());
    }
    let mut bytes = Vec::new();
    File::open(path)
        .map_err(|e| e.to_string())?
        .take(1025)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    let value: Identity = serde_json::from_slice(&bytes)
        .map_err(|_| "installation identity is corrupt; restore its local backup")?;
    let suffix = value
        .installation_id
        .strip_prefix("install-")
        .unwrap_or_default();
    if value.version != 2 || suffix.len() != 64 || !suffix.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("unsupported installation identity".into());
    }
    Ok(value.installation_id.to_ascii_lowercase())
}

fn read_existing(path: &Path) -> Result<Option<String>, String> {
    match fs::symlink_metadata(path) {
        Ok(_) => read_identity(path)
            .map(Some)
            .map_err(|_| "DEVICE-IDENTITY-READ".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("DEVICE-IDENTITY-READ".into()),
    }
}

fn load_or_create(root: &Path) -> Result<String, String> {
    let path = root.join(FILE_NAME);
    if let Some(id) = read_existing(&path)? {
        return Ok(id);
    }
    drifting_core::file_io::ensure_parent_directory(&path)
        .map_err(|_| "DEVICE-IDENTITY-STORAGE")?;

    // Take an OS lock across the second read and the atomic rename. First
    // creation no longer depends on hard links being available.
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(root.join(LOCK_NAME))
        .map_err(|_| "DEVICE-IDENTITY-STORAGE")?;
    lock.lock().map_err(|_| "DEVICE-IDENTITY-STORAGE")?;
    if let Some(id) = read_existing(&path)? {
        return Ok(id);
    }

    let id = random_id().map_err(|_| "DEVICE-IDENTITY-RANDOM")?;
    let temporary = root.join(format!(".{id}.tmp"));
    let result: std::io::Result<()> = (|| {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary)?;
        let bytes = serde_json::to_vec(&Identity {
            version: 2,
            installation_id: id.clone(),
        })?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        drifting_core::file_io::durable_replace_file(&temporary, &path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
        return Err("DEVICE-IDENTITY-STORAGE".into());
    }
    Ok(id)
}

#[tauri::command]
pub async fn sync_installation_identity(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = crate::data_paths::app_local_root(&app).map_err(|_| "DEVICE-IDENTITY-PATH")?;
        load_or_create(&root)
    })
    .await
    .map_err(|_| "DEVICE-IDENTITY-WORKER")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn survives_reopen_and_isolated_installations_differ() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let id = load_or_create(a.path()).unwrap();
        assert_eq!(load_or_create(a.path()).unwrap(), id);
        assert_ne!(load_or_create(b.path()).unwrap(), id);
        fs::remove_file(a.path().join(FILE_NAME)).unwrap();
        assert_ne!(load_or_create(a.path()).unwrap(), id);
    }

    #[test]
    fn concurrent_first_reads_converge() {
        let dir = tempfile::tempdir().unwrap();
        let ids = std::thread::scope(|scope| {
            let threads: Vec<_> = (0..12)
                .map(|_| scope.spawn(|| load_or_create(dir.path()).unwrap()))
                .collect();
            threads
                .into_iter()
                .map(|thread| thread.join().unwrap())
                .collect::<Vec<_>>()
        });
        assert!(ids.iter().all(|id| id == &ids[0]));
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
        assert!(dir.path().join(LOCK_NAME).is_file());
    }

    #[test]
    fn corrupt_marker_is_preserved_and_never_silently_rotated() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE_NAME);
        fs::write(&path, b"broken").unwrap();
        assert_eq!(
            load_or_create(dir.path()).unwrap_err(),
            "DEVICE-IDENTITY-READ"
        );
        assert_eq!(fs::read(path).unwrap(), b"broken");
    }

    #[test]
    fn existing_uppercase_marker_is_read_without_replacing_it() {
        let dir = tempfile::tempdir().unwrap();
        let marker = Identity {
            version: 2,
            installation_id: format!("install-{}", "AB".repeat(32)),
        };
        let bytes = serde_json::to_vec(&marker).unwrap();
        let path = dir.path().join(FILE_NAME);
        fs::write(&path, &bytes).unwrap();
        assert_eq!(
            load_or_create(dir.path()).unwrap(),
            marker.installation_id.to_ascii_lowercase()
        );
        assert_eq!(fs::read(path).unwrap(), bytes);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlink_and_creates_owner_only_file() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        load_or_create(other.path()).unwrap();
        assert_eq!(
            fs::metadata(other.path().join(FILE_NAME))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
        symlink(other.path().join(FILE_NAME), dir.path().join(FILE_NAME)).unwrap();
        assert!(load_or_create(dir.path()).is_err());
    }
}
