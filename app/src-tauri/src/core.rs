use anyhow::{bail, Result};
use std::io::{Read, Seek, SeekFrom};
use std::net::SocketAddr;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::Duration;

pub const CLASH_API: &str = "http://127.0.0.1:19090";

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn hidden(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

pub fn spawn_core(exe: &Path, config: &Path) -> Result<Child> {
    let mut cmd = Command::new(exe);
    cmd.arg("run")
        .arg("-c")
        .arg(config)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    hidden(&mut cmd);
    Ok(cmd.spawn()?)
}

pub fn version(exe: &Path) -> Result<String> {
    let mut cmd = Command::new(exe);
    cmd.arg("version");
    hidden(&mut cmd);
    let out = cmd.output()?;
    let text = String::from_utf8_lossy(&out.stdout);
    Ok(text
        .lines()
        .next()
        .unwrap_or("sing-box")
        .trim()
        .to_string())
}

pub async fn wait_ready(child: &mut Child, port: u16, log: &Path) -> Result<()> {
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse()?;
    for _ in 0..80 {
        if let Some(status) = child.try_wait()? {
            let tail = log_tail(log, 14);
            bail!("ядро завершилось ({status}).\n{tail}");
        }
        if std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok() {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
    let tail = log_tail(log, 14);
    bail!("ядро не открыло порт {port} за 12 секунд.\n{tail}")
}

pub fn log_tail(path: &Path, lines: usize) -> String {
    let Ok(mut file) = std::fs::File::open(path) else {
        return String::new();
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let start = len.saturating_sub(16 * 1024);
    let _ = file.seek(SeekFrom::Start(start));
    let mut buf = String::new();
    let _ = file.read_to_string(&mut buf);
    let all: Vec<&str> = buf.lines().collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

pub async fn traffic() -> (u64, u64) {
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_millis(1200))
        .build()
    else {
        return (0, 0);
    };
    let Ok(resp) = client
        .get(format!("{CLASH_API}/connections"))
        .send()
        .await
    else {
        return (0, 0);
    };
    let Ok(v) = resp.json::<serde_json::Value>().await else {
        return (0, 0);
    };
    (
        v["downloadTotal"].as_u64().unwrap_or(0),
        v["uploadTotal"].as_u64().unwrap_or(0),
    )
}
