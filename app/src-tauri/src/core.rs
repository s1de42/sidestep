use crate::model::Server;
use anyhow::{anyhow, bail, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::net::{SocketAddr, TcpListener};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::OnceLock;
use std::time::Duration;

pub const CLASH_API: &str = "http://127.0.0.1:19090";
const PROBE_URL: &str = "https://www.gstatic.com/generate_204";

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn hidden(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

/// Shared, zero-proxy localhost HTTP client reused across 1 Hz polling and delay checks.
pub fn local_http() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .no_proxy()
            .tcp_nodelay(true)
            .pool_max_idle_per_host(36)
            .pool_idle_timeout(Duration::from_secs(30))
            .timeout(Duration::from_secs(6))
            .build()
            .expect("local reqwest client")
    })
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
        if std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(120)).is_ok() {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(120)).await;
    }
    let tail = log_tail(log, 14);
    bail!("ядро не открыло порт {port} за 10 секунд.\n{tail}")
}

pub fn log_tail(path: &Path, lines: usize) -> String {
    let Ok(mut file) = std::fs::File::open(path) else {
        return String::new();
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let start = len.saturating_sub(16 * 1024);
    let _ = file.seek(SeekFrom::Start(start));
    let mut buf = Vec::with_capacity(16 * 1024);
    let _ = file.read_to_end(&mut buf);
    let text = String::from_utf8_lossy(&buf);
    let all: Vec<&str> = text.lines().collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

/// Zero-tree-allocation deserialization of Clash API `/connections` totals:
/// `serde` skips the potentially huge `connections: [...]` array without
/// allocating intermediate `serde_json::Value` nodes on every 1-second tick.
#[derive(Deserialize)]
struct TrafficTotals {
    #[serde(default, rename = "downloadTotal")]
    download_total: u64,
    #[serde(default, rename = "uploadTotal")]
    upload_total: u64,
}

pub async fn traffic() -> (u64, u64) {
    let Ok(resp) = local_http()
        .get(format!("{CLASH_API}/connections"))
        .timeout(Duration::from_millis(900))
        .send()
        .await
    else {
        return (0, 0);
    };
    let Ok(totals) = resp.json::<TrafficTotals>().await else {
        return (0, 0);
    };
    (totals.download_total, totals.upload_total)
}

#[derive(Deserialize)]
struct DelayResp {
    delay: Option<u64>,
}

/// Measure real end-to-end tunnel latency (`generate_204`) on a running Clash API port.
pub async fn clash_proxy_delay(api_port: u16, tag: &str, timeout_ms: u32) -> Option<u32> {
    let url = format!(
        "http://127.0.0.1:{api_port}/proxies/{tag}/delay?timeout={timeout_ms}&url={PROBE_URL}"
    );
    let resp = local_http()
        .get(url)
        .timeout(Duration::from_millis((timeout_ms + 900) as u64))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body = resp.json::<DelayResp>().await.ok()?;
    body.delay.filter(|&d| d > 0).map(|d| d.max(1) as u32)
}

struct ProbeGuard {
    child: Option<Child>,
    cfg_path: std::path::PathBuf,
}

impl Drop for ProbeGuard {
    fn drop(&mut self) {
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
        let _ = std::fs::remove_file(&self.cfg_path);
    }
}

fn free_local_port() -> Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    Ok(listener.local_addr()?.port())
}

/// Test a batch of servers concurrently using a single headless `sing-box` probe instance
/// (`0` inbounds, `auto_detect_interface: true` so it bypasses `tun0` automatically).
/// Accurately tests VLESS Reality, VLESS gRPC, Hysteria2 + Salamander, VMess, Trojan, and SS.
pub async fn probe_servers_batch(
    core_exe: &Path,
    runtime_dir: &Path,
    servers: &[Server],
    ipv6: bool,
    timeout_ms: u32,
) -> Result<HashMap<String, Option<u32>>> {
    let mut results: HashMap<String, Option<u32>> =
        servers.iter().map(|s| (s.id.clone(), None)).collect();
    if servers.is_empty() {
        return Ok(results);
    }

    let api_port = free_local_port()?;
    let strategy = if ipv6 { "prefer_ipv4" } else { "ipv4_only" };
    let mut outbounds: Vec<Value> = Vec::with_capacity(servers.len() + 1);
    let mut tag_to_id: Vec<(String, String)> = Vec::with_capacity(servers.len());

    for (idx, srv) in servers.iter().enumerate() {
        let mut ob = crate::links::parse_link(&srv.link)
            .map(|s| s.outbound)
            .unwrap_or_else(|_| srv.outbound.clone());
        if !ob.is_object() {
            continue;
        }
        let tag = format!("p{idx}");
        ob["tag"] = json!(tag);
        ob["domain_resolver"] = json!({ "server": "dns-local", "strategy": strategy });
        outbounds.push(ob);
        tag_to_id.push((tag, srv.id.clone()));
    }

    if tag_to_id.is_empty() {
        return Ok(results);
    }

    outbounds.push(json!({
        "type": "direct",
        "tag": "direct",
        "domain_resolver": { "server": "dns-local", "strategy": strategy }
    }));

    let cfg = json!({
        "log": { "level": "error" },
        "dns": { "servers": [{ "type": "local", "tag": "dns-local" }] },
        "outbounds": outbounds,
        "route": {
            "final": "direct",
            "auto_detect_interface": true,
            "default_domain_resolver": "dns-local"
        },
        "experimental": {
            "clash_api": {
                "external_controller": format!("127.0.0.1:{api_port}")
            }
        }
    });

    let cfg_path = runtime_dir.join(format!("probe-{api_port}.json"));
    std::fs::write(&cfg_path, serde_json::to_vec(&cfg)?)?;

    let child = spawn_core(core_exe, &cfg_path)?;
    let mut guard = ProbeGuard {
        child: Some(child),
        cfg_path,
    };

    // Wait up to ~2.4s for the lightweight probe Clash API to start listening
    let addr: SocketAddr = format!("127.0.0.1:{api_port}").parse()?;
    let mut ready = false;
    for _ in 0..40 {
        if let Some(c) = guard.child.as_mut() {
            if let Some(st) = c.try_wait()? {
                return Err(anyhow!("проверочное ядро завершилось ({st})"));
            }
        }
        if std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(40)).is_ok() {
            ready = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(45)).await;
    }
    if !ready {
        return Err(anyhow!("проверочное ядро не запустилось вовремя"));
    }

    // Run up to 32 concurrent end-to-end tunnel delay probes
    let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(32));
    let mut tasks = Vec::with_capacity(tag_to_id.len());
    for (tag, id) in tag_to_id {
        let sem_cl = sem.clone();
        tasks.push(tokio::spawn(async move {
            let _permit = sem_cl.acquire_owned().await.ok();
            let ms = clash_proxy_delay(api_port, &tag, timeout_ms).await;
            (id, ms)
        }));
    }

    for t in tasks {
        if let Ok((id, ms)) = t.await {
            results.insert(id, ms);
        }
    }

    drop(guard);
    Ok(results)
}
