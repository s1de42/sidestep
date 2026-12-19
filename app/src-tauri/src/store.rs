use serde::{de::DeserializeOwned, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub fn read_json<T: DeserializeOwned + Default>(path: &Path) -> T {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn write_json<T: Serialize>(path: &Path, value: &T) -> anyhow::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let bytes = serde_json::to_vec_pretty(value)?;
    fs::write(path, bytes)?;
    Ok(())
}

/// Compact JSON writer for large collections (`servers.json`) — ~35% smaller
/// and significantly faster to serialize/write than pretty-printed JSON.
pub fn write_json_compact<T: Serialize>(path: &Path, value: &T) -> anyhow::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let bytes = serde_json::to_vec(value)?;
    fs::write(path, bytes)?;
    Ok(())
}

#[derive(Debug, Clone)]
pub struct Paths {
    pub root: PathBuf,
    pub settings: PathBuf,
    pub servers: PathBuf,
    pub rules: PathBuf,
    pub runtime: PathBuf,
    pub config: PathBuf,
    pub log: PathBuf,
    pub cache: PathBuf,
    pub core_exe: PathBuf,
    pub rules_dir: PathBuf,
}

impl Paths {
    pub fn new(root: PathBuf, core_exe: PathBuf, rules_dir: PathBuf) -> Self {
        let runtime = root.join("runtime");
        Self {
            settings: root.join("settings.json"),
            servers: root.join("servers.json"),
            rules: root.join("rules.json"),
            config: runtime.join("config.json"),
            log: runtime.join("core.log"),
            cache: runtime.join("cache.db"),
            runtime,
            root,
            core_exe,
            rules_dir,
        }
    }

    pub fn ensure(&self) -> anyhow::Result<()> {
        fs::create_dir_all(&self.runtime)?;
        Ok(())
    }
}
