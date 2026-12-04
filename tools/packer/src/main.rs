// Usage:
//   cargo run --manifest-path tools/packer/Cargo.toml -- OWNER
// Rewrites the GitHub owner placeholders in the app config and UI.
use std::fs;

fn main() -> std::io::Result<()> {
    let owner = std::env::args().nth(1).unwrap_or_default();
    let owner = owner.trim().to_string();
    if owner.is_empty() || owner.contains('/') || owner.contains(' ') {
        eprintln!("usage: packer <github-owner>");
        std::process::exit(2);
    }
    let root = fs::canonicalize(".")?;
    let app = root.join("app");
    let conf = app.join("src-tauri/tauri.conf.json");
    let mut text = fs::read_to_string(&conf)?;
    text = text.replace("https://github.com/OWNER/sidestep", &format!("https://github.com/{owner}/sidestep"));
    fs::write(&conf, text)?;

    let js = app.join("ui/app.js");
    let mut text = fs::read_to_string(&js)?;
    text = text.replace("https://github.com/OWNER/sidestep", &format!("https://github.com/{owner}/sidestep"));
    text = text.replace("const UPDATER_LABEL = 'GitHub · sidestep';", &format!("const UPDATER_LABEL = 'GitHub · {owner}/sidestep';"));
    fs::write(&js, text)?;
    println!("owner placeholders set to {owner}");
    Ok(())
}