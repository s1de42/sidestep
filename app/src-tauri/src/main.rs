#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod core;
mod links;
mod model;
mod store;
mod sub;
mod sysproxy;

use model::{Connection, Rule, Server, Settings, Snapshot};
use std::path::PathBuf;
use std::process::Child;
use std::sync::Mutex;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager, State};

struct AppState {
    settings: Mutex<Settings>,
    servers: Mutex<Vec<Server>>,
    rules: Mutex<Vec<Rule>>,
    conn: Mutex<Connection>,
    child: Mutex<Option<Child>>,
    proxy_on: Mutex<bool>,
    fail_closed: Mutex<bool>,
    paths: store::Paths,
    core_version: String,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn stop_process(state: &AppState) {
    if let Some(mut child) = state.child.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn disable_proxy(state: &AppState) {
    let was_on = *state.proxy_on.lock().unwrap();
    if was_on {
        let _ = sysproxy::set_system_proxy(false, 0);
        *state.proxy_on.lock().unwrap() = false;
    }
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn kill_processes(names: &[String]) {
    for name in names {
        let name = name.trim();
        if name.is_empty() || name.eq_ignore_ascii_case("sidestep.exe") {
            continue;
        }
        let mut cmd = std::process::Command::new("taskkill");
        cmd.args(["/F", "/T", "/IM", name]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let _ = cmd.status();
    }
}

fn server_label(server: &Server) -> String {
    let country = server.country.trim();
    let city = server.city.trim();
    let mut label = String::new();
    if !country.is_empty() {
        label.push_str(country);
    }
    if !city.is_empty() {
        if !label.is_empty() {
            label.push_str(", ");
        }
        label.push_str(city);
    }
    if label.is_empty() {
        label = server.name.clone();
    }
    label
}

fn build_tray_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let state = app.state::<AppState>();
    let conn = state.conn.lock().unwrap().clone();
    let servers = state.servers.lock().unwrap().clone();
    let settings = state.settings.lock().unwrap().clone();

    let connected = conn.state == "on" || conn.state == "connecting";
    let current = conn
        .server_id
        .clone()
        .or_else(|| settings.last_server.clone());
    let current_name = current
        .as_ref()
        .and_then(|id| servers.iter().find(|s| &s.id == id))
        .map(server_label);
    let status_text = if connected {
        match current_name {
            Some(name) => format!("Подключено: {name}"),
            None => "Подключено".to_string(),
        }
    } else if conn.state == "error" {
        "Ошибка подключения".to_string()
    } else {
        "Не подключено".to_string()
    };

    let status = MenuItem::with_id(app, "status", status_text, false, None::<&str>)?;
    let toggle = MenuItem::with_id(
        app,
        "toggle",
        if connected {
            "Отключиться"
        } else {
            "Подключиться"
        },
        true,
        None::<&str>,
    )?;
    let open = MenuItem::with_id(app, "open", "Открыть SideStep", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;

    let server_menu = Submenu::new(app, "Сервер", true)?;
    if servers.is_empty() {
        let empty = MenuItem::with_id(
            app,
            "no-servers",
            "Серверы не добавлены",
            false,
            None::<&str>,
        )?;
        server_menu.append(&empty)?;
    } else {
        for server in &servers {
            let checked = current.as_deref() == Some(server.id.as_str());
            let item = CheckMenuItem::with_id(
                app,
                format!("srv:{}", server.id),
                server_label(server),
                true,
                checked,
                None::<&str>,
            )?;
            server_menu.append(&item)?;
        }
    }

    Menu::with_items(
        app,
        &[&status, &sep1, &toggle, &server_menu, &sep2, &open, &quit],
    )
}

fn rebuild_tray(app: &tauri::AppHandle) {
    let Some(tray) = app.tray_by_id("sidestep") else {
        return;
    };
    if let Ok(menu) = build_tray_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
}

fn resolve_core(app: &tauri::AppHandle) -> anyhow::Result<PathBuf> {
    use tauri::path::BaseDirectory;
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(path) = app
        .path()
        .resolve("binaries/sing-box.exe", BaseDirectory::Resource)
    {
        candidates.push(path);
    }
    if let Some(dir) = option_env!("CARGO_MANIFEST_DIR") {
        candidates.push(PathBuf::from(dir).join("binaries/sing-box.exe"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("binaries/sing-box.exe"));
            candidates.push(parent.join("sing-box.exe"));
        }
    }
    for candidate in &candidates {
        if candidate.exists() {
            return Ok(candidate.clone());
        }
    }
    anyhow::bail!("sing-box.exe не найден рядом с приложением")
}

fn resolve_rules(app: &tauri::AppHandle) -> PathBuf {
    use tauri::path::BaseDirectory;
    if let Ok(path) = app
        .path()
        .resolve("binaries/rules", BaseDirectory::Resource)
    {
        if path.exists() {
            return path;
        }
    }
    if let Some(dir) = option_env!("CARGO_MANIFEST_DIR") {
        let path = PathBuf::from(dir).join("binaries/rules");
        if path.exists() {
            return path;
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let path = parent.join("binaries/rules");
            if path.exists() {
                return path;
            }
        }
    }
    PathBuf::new()
}

#[tauri::command]
fn get_state(state: State<'_, AppState>) -> Snapshot {
    Snapshot {
        settings: state.settings.lock().unwrap().clone(),
        servers: state.servers.lock().unwrap().clone(),
        rules: state.rules.lock().unwrap().clone(),
        connection: state.conn.lock().unwrap().clone(),
        core_version: state.core_version.clone(),
        data_dir: state.paths.root.to_string_lossy().into_owned(),
        running: state.child.lock().unwrap().is_some(),
    }
}

#[tauri::command]
fn save_settings(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    mut settings: Settings,
) -> Result<Settings, String> {
    if settings.tun && settings.system_proxy {
        settings.system_proxy = false;
    }
    if settings.mode != "direct" {
        settings.mode = "rules".into();
    }
    let old = state.settings.lock().unwrap().clone();
    if settings.subscriptions.is_empty() && !old.subscriptions.is_empty() {
        settings.subscriptions = old.subscriptions.clone();
    }
    store::write_json(&state.paths.settings, &settings).map_err(|e| e.to_string())?;

    if old.compact != settings.compact {
        apply_compact_size(&app, settings.compact);
    }

    if old.glass != settings.glass {
        if let Some(window) = app.get_webview_window("main") {
            apply_glass(&window, settings.glass);
        }
    }

    if old.autostart != settings.autostart {
        if let Err(err) = sysproxy::set_autostart(settings.autostart) {
            eprintln!("autostart: {err}");
        }
    }

    let connected = state.conn.lock().unwrap().state == "on";
    if connected && old.system_proxy != settings.system_proxy {
        let _ = sysproxy::set_system_proxy(settings.system_proxy, settings.port);
        *state.proxy_on.lock().unwrap() = settings.system_proxy;
    }

    *state.settings.lock().unwrap() = settings.clone();
    let _ = app.emit("settings-changed", &settings);
    rebuild_tray(&app);
    Ok(settings)
}

#[tauri::command]
fn add_server(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    link: String,
) -> Result<Server, String> {
    let server = links::parse_link(&link).map_err(|e| format!("{e:#}"))?;
    let mut servers = state.servers.lock().unwrap();
    if let Some(existing) = servers.iter().find(|s| s.link == server.link) {
        return Ok(existing.clone());
    }
    servers.push(server.clone());
    store::write_json(&state.paths.servers, &*servers).map_err(|e| e.to_string())?;
    drop(servers);
    rebuild_tray(&app);
    Ok(server)
}

#[tauri::command]
async fn import_subscription(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    url: String,
) -> Result<Vec<Server>, String> {
    let sub_url = url.trim().to_string();
    let link_list = sub::fetch(&sub_url).await.map_err(|e| format!("{e:#}"))?;
    let mut added: Vec<Server> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    {
        let mut servers = state.servers.lock().unwrap();
        for link in &link_list {
            match links::parse_link(link) {
                Ok(mut server) => {
                    server.sub_url = sub_url.clone();
                    if let Some(existing) = servers.iter_mut().find(|s| s.link == server.link) {
                        existing.sub_url = sub_url.clone();
                        added.push(existing.clone());
                    } else {
                        servers.push(server.clone());
                        added.push(server);
                    }
                }
                Err(err) => errors.push(format!("{err:#}")),
            }
        }
        store::write_json(&state.paths.servers, &*servers).map_err(|e| e.to_string())?;
    }
    if !added.is_empty() && !sub_url.is_empty() {
        let mut settings = state.settings.lock().unwrap();
        if !settings.subscriptions.iter().any(|u| u == &sub_url) {
            settings.subscriptions.push(sub_url);
            let _ = store::write_json(&state.paths.settings, &*settings);
        }
    }
    rebuild_tray(&app);
    if added.is_empty() {
        let detail = errors.first().cloned().unwrap_or_else(|| "нет серверов".into());
        return Err(format!("Не удалось импортировать: {detail}"));
    }
    Ok(added)
}

#[tauri::command]
async fn update_subscriptions(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<Server>, String> {
    let mut urls = state.settings.lock().unwrap().subscriptions.clone();
    if urls.is_empty() {
        let servers = state.servers.lock().unwrap();
        for s in servers.iter() {
            if !s.sub_url.is_empty() && !urls.iter().any(|u| u == &s.sub_url) {
                urls.push(s.sub_url.clone());
            }
        }
        drop(servers);
        if !urls.is_empty() {
            let mut settings = state.settings.lock().unwrap();
            settings.subscriptions = urls.clone();
            let _ = store::write_json(&state.paths.settings, &*settings);
        }
    }
    if urls.is_empty() {
        return Err("Нет сохранённых подписок — сначала импортируй ссылку".into());
    }
    let mut fetched: Vec<(String, Vec<Server>)> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    for url in &urls {
        match sub::fetch(url).await {
            Ok(list) => {
                let mut parsed = Vec::new();
                for link in &list {
                    if let Ok(mut s) = links::parse_link(link) {
                        s.sub_url = url.clone();
                        parsed.push(s);
                    }
                }
                if !parsed.is_empty() {
                    fetched.push((url.clone(), parsed));
                }
            }
            Err(err) => errors.push(format!("{err:#}")),
        }
    }
    if fetched.is_empty() {
        let detail = errors.first().cloned().unwrap_or_else(|| "не удалось загрузить".into());
        return Err(format!("Ошибка обновления подписки: {detail}"));
    }
    let all = {
        let mut servers = state.servers.lock().unwrap();
        for (url, fresh) in fetched {
            let mut updated_group: Vec<Server> = Vec::with_capacity(fresh.len());
            for mut srv in fresh {
                if let Some(old) = servers.iter().find(|o| o.link == srv.link) {
                    srv.id = old.id.clone();
                    srv.favorite = old.favorite;
                    srv.ping = old.ping;
                    srv.ai = old.ai.clone();
                }
                updated_group.push(srv);
            }
            servers.retain(|s| s.sub_url != url);
            servers.extend(updated_group);
        }
        store::write_json(&state.paths.servers, &*servers).map_err(|e| e.to_string())?;
        servers.clone()
    };
    rebuild_tray(&app);
    Ok(all)
}

#[tauri::command]
fn delete_server(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let active = state.conn.lock().unwrap().server_id.as_deref() == Some(id.as_str());
    if active {
        stop_process(&state);
        disable_proxy(&state);
    }
    let mut servers = state.servers.lock().unwrap();
    servers.retain(|s| s.id != id);
    store::write_json(&state.paths.servers, &*servers).map_err(|e| e.to_string())?;
    drop(servers);
    if active {
        let out = {
            let mut conn = state.conn.lock().unwrap();
            *conn = Connection::default();
            conn.clone()
        };
        let _ = app.emit("connection-changed", out);
    }
    rebuild_tray(&app);
    Ok(())
}

#[tauri::command]
fn toggle_favorite(state: State<'_, AppState>, id: String, favorite: bool) -> Result<(), String> {
    let mut servers = state.servers.lock().unwrap();
    if let Some(server) = servers.iter_mut().find(|s| s.id == id) {
        server.favorite = favorite;
    }
    store::write_json(&state.paths.servers, &*servers).map_err(|e| e.to_string())
}

async fn start_core(
    app: &tauri::AppHandle,
    state: &AppState,
    id: &str,
) -> anyhow::Result<()> {
    let server = state
        .servers
        .lock()
        .unwrap()
        .iter()
        .find(|s| s.id == id)
        .cloned()
        .ok_or_else(|| anyhow::anyhow!("Сервер не найден"))?;
    let settings = state.settings.lock().unwrap().clone();
    let rules = state.rules.lock().unwrap().clone();

    stop_process(state);
    disable_proxy(state);
    *state.fail_closed.lock().unwrap() = false;

    {
        let mut conn = state.conn.lock().unwrap();
        conn.state = "connecting".into();
        conn.server_id = Some(id.to_string());
        conn.since = None;
        conn.down = 0;
        conn.up = 0;
        conn.error = None;
    }

    state.paths.ensure()?;
    let _ = std::fs::write(&state.paths.log, b"");
    let log = state.paths.log.to_string_lossy().into_owned();
    let cache = state.paths.cache.to_string_lossy().into_owned();
    let rule_dir = state.paths.rules_dir.to_string_lossy().into_owned();
    let cfg = config::build(
        &server,
        &settings,
        &rules,
        &config::RuntimePaths {
            log: &log,
            cache: &cache,
            rules: &rule_dir,
        },
    );
    std::fs::write(&state.paths.config, serde_json::to_vec_pretty(&cfg)?)?;

    let mut child = core::spawn_core(&state.paths.core_exe, &state.paths.config)?;
    core::wait_ready(&mut child, settings.port, &state.paths.log).await?;
    *state.child.lock().unwrap() = Some(child);

    if settings.system_proxy && !settings.tun {
        sysproxy::set_system_proxy(true, settings.port)?;
        *state.proxy_on.lock().unwrap() = true;
    }

    {
        let mut conn = state.conn.lock().unwrap();
        conn.state = "on".into();
        conn.since = Some(now_ms());
    }

    let updated = {
        let mut s = state.settings.lock().unwrap();
        s.last_server = Some(id.to_string());
        s.clone()
    };
    let _ = store::write_json(&state.paths.settings, &updated);
    let _ = app.emit(
        "connection-changed",
        state.conn.lock().unwrap().clone(),
    );
    Ok(())
}

async fn connect_impl(
    app: &tauri::AppHandle,
    state: &AppState,
    id: &str,
) -> Result<Connection, String> {
    if let Err(err) = start_core(app, state, id).await {
        stop_process(state);
        disable_proxy(state);
        let message = format!("{err:#}");
        let out = {
            let mut conn = state.conn.lock().unwrap();
            conn.state = "error".into();
            conn.error = Some(message.clone());
            conn.clone()
        };
        let _ = app.emit("connection-changed", out);
        return Err(message);
    }
    Ok(state.conn.lock().unwrap().clone())
}

fn disconnect_impl(app: &tauri::AppHandle, state: &AppState) -> Connection {
    stop_process(state);
    disable_proxy(state);
    *state.fail_closed.lock().unwrap() = false;
    let out = {
        let mut conn = state.conn.lock().unwrap();
        *conn = Connection::default();
        conn.clone()
    };
    let _ = app.emit("connection-changed", out.clone());
    out
}

fn spawn_connect(app: tauri::AppHandle, id: String) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        if let Err(err) = connect_impl(&app, &state, &id).await {
            eprintln!("tray connect: {err}");
        }
        rebuild_tray(&app);
    });
}

#[tauri::command]
async fn connect(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<Connection, String> {
    let result = connect_impl(&app, &state, &id).await;
    rebuild_tray(&app);
    result
}

#[tauri::command]
fn disconnect(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<Connection, String> {
    let out = disconnect_impl(&app, &state);
    rebuild_tray(&app);
    Ok(out)
}

#[tauri::command]
async fn status(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Connection, String> {
    let mut conn = state.conn.lock().unwrap().clone();
    let mut crashed = false;
    if conn.state == "on" {
        {
            let mut guard = state.child.lock().unwrap();
            if let Some(child) = guard.as_mut() {
                if let Ok(Some(code)) = child.try_wait() {
                    let tail = core::log_tail(&state.paths.log, 12);
                    conn.state = "error".into();
                    conn.error = Some(format!("Ядро остановилось ({code}).\n{tail}"));
                    *guard = None;
                    crashed = true;
                }
            }
        }
        if conn.state == "on" {
            let (down, up) = core::traffic().await;
            conn.down = down;
            conn.up = up;
        }
        *state.conn.lock().unwrap() = conn.clone();
    }
    if crashed {
        let settings = state.settings.lock().unwrap().clone();
        if settings.kill_switch {
            // Fail closed: keep the system proxy enabled, close the apps the
            // user asked us to close, and optionally exit SideStep itself.
            kill_processes(&settings.kill_switch_apps);
            let _ = app.emit("connection-changed", conn.clone());
            if settings.kill_switch_exit {
                *state.fail_closed.lock().unwrap() = true;
                app.exit(0);
                return Ok(conn);
            }
            rebuild_tray(&app);
        } else {
            disable_proxy(&state);
            rebuild_tray(&app);
        }
    }
    Ok(conn)
}

#[tauri::command]
async fn ping_server(state: State<'_, AppState>, id: String) -> Result<u32, String> {
    let (host, port) = {
        let servers = state.servers.lock().unwrap();
        let server = servers
            .iter()
            .find(|s| s.id == id)
            .ok_or_else(|| "Сервер не найден".to_string())?;
        (server.host.clone(), server.port)
    };
    let started = std::time::Instant::now();
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(3),
        tokio::net::TcpStream::connect((host.as_str(), port)),
    )
    .await;
    match result {
        Ok(Ok(_)) => {
            let ms = started.elapsed().as_millis() as u32;
            let mut servers = state.servers.lock().unwrap();
            if let Some(server) = servers.iter_mut().find(|s| s.id == id) {
                server.ping = Some(ms);
            }
            let _ = store::write_json(&state.paths.servers, &*servers);
            Ok(ms)
        }
        _ => Err("Сервер не ответил".into()),
    }
}

/// Ask an AI provider's front page. `via_proxy` sends the request through the
/// running sing-box mixed inbound instead of the plain internet.
async fn ai_probe(domain: &str, via_proxy: Option<u16>) -> bool {
    let mut builder = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::limited(3));
    if let Some(port) = via_proxy {
        if let Ok(proxy) = reqwest::Proxy::http(format!("http://127.0.0.1:{port}")) {
            builder = builder.proxy(proxy);
        }
    }
    let Ok(client) = builder.build() else {
        return false;
    };
    match client.get(format!("https://{domain}/")).send().await {
        Ok(resp) => {
            let code = resp.status().as_u16();
            let body = resp.text().await.unwrap_or_default().to_lowercase();
            if body.contains("not available in your")
                || body.contains("unsupported country")
                || body.contains("not supported in your")
                || body.contains("unavailable in your")
                || body.contains("access denied")
            {
                return false;
            }
            // 403 is usually a geo/Cloudflare block; 401/404 still proves that
            // the provider answered from this exit.
            matches!(code, 200..=399 | 401 | 404)
        }
        Err(_) => false,
    }
}

/// Check whether a server reaches ChatGPT / Claude / Gemini.
/// Opens the tunnel for the check when nothing is connected, then closes it.
#[tauri::command]
async fn check_ai(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: Option<String>,
) -> Result<serde_json::Value, String> {
    let settings = state.settings.lock().unwrap().clone();
    let active = state.conn.lock().unwrap().server_id.clone();
    let target = id
        .clone()
        .or(active)
        .or_else(|| settings.last_server.clone())
        .or_else(|| state.servers.lock().unwrap().first().map(|s| s.id.clone()))
        .ok_or_else(|| "Нет сервера для проверки".to_string())?;
    let was_on = state.conn.lock().unwrap().state == "on";
    let original = state.conn.lock().unwrap().server_id.clone();
    if was_on && original.as_deref() != Some(target.as_str()) {
        disconnect_impl(&app, &state);
    }
    if !(was_on && original.as_deref() == Some(target.as_str())) {
        connect_impl(&app, &state, &target).await?;
    }
    let via = Some(settings.port);
    let chatgpt = ai_probe("chatgpt.com", via).await;
    let claude = ai_probe("claude.ai", via).await;
    let gemini = ai_probe("gemini.google.com", via).await;
    if !(was_on && original.as_deref() == Some(target.as_str())) {
        disconnect_impl(&app, &state);
    }
    if was_on {
        if let Some(original) = original {
            if original != target {
                let _ = connect_impl(&app, &state, &original).await;
            }
        }
    }
    {
        let mut servers = state.servers.lock().unwrap();
        if let Some(server) = servers.iter_mut().find(|s| s.id == target) {
            let label = match (chatgpt || claude, gemini) {
                (true, true) => "AI+",
                (true, false) => "AI",
                (false, true) => "Gemini",
                _ => "",
            };
            server.ai = label.to_string();
        }
        let _ = store::write_json(&state.paths.servers, &*servers);
    }
    Ok(serde_json::json!({
        "chatgpt": chatgpt,
        "claude": claude,
        "gemini": gemini
    }))
}

#[tauri::command]
fn set_rule_enabled(state: State<'_, AppState>, id: String, enabled: bool) -> Result<(), String> {
    let mut rules = state.rules.lock().unwrap();
    if let Some(rule) = rules.iter_mut().find(|r| r.id == id) {
        rule.enabled = enabled;
    }
    store::write_json(&state.paths.rules, &*rules).map_err(|e| e.to_string())
}

#[tauri::command]
fn add_rule(
    state: State<'_, AppState>,
    kind: String,
    value: String,
    action: String,
) -> Result<Rule, String> {
    let value = value.trim().to_string();
    if value.is_empty() {
        return Err("Укажи домен, IP или тег набора".into());
    }
    let rule = Rule::new(&kind, &value, &action, "");
    let mut rules = state.rules.lock().unwrap();
    rules.push(rule.clone());
    store::write_json(&state.paths.rules, &*rules).map_err(|e| e.to_string())?;
    Ok(rule)
}

#[tauri::command]
fn delete_rule(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let mut rules = state.rules.lock().unwrap();
    rules.retain(|r| r.id != id);
    store::write_json(&state.paths.rules, &*rules).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_logs(state: State<'_, AppState>, lines: Option<usize>) -> String {
    core::log_tail(&state.paths.log, lines.unwrap_or(60))
}

/// Make the whole window slightly see-through (Win32 layered window).
/// Unlike DWM acrylic/Mica this keeps the WebView2 content fully painted.
fn apply_glass(window: &tauri::WebviewWindow, enabled: bool) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetLayeredWindowAttributes, SetWindowLongPtrW, GWL_EXSTYLE, LWA_ALPHA,
            WS_EX_LAYERED,
        };
        let Ok(handle) = window.hwnd() else { return };
        let hwnd = handle.0 as HWND;
        unsafe {
            let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            if enabled {
                let style = style | WS_EX_LAYERED as isize;
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style);
                // ~91% opaque: desktop shows through the window, text stays crisp.
                SetLayeredWindowAttributes(hwnd, 0, 232, LWA_ALPHA);
            } else {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style & !(WS_EX_LAYERED as isize));
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (window, enabled);
    }
}

/// Open (or focus) the separate traffic window (created lazily to save ~80 MB RAM).
#[tauri::command]
fn open_traffic_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("traffic") {
        window.show().map_err(|e| e.to_string())?;
        let _ = window.set_focus();
        return Ok(());
    }
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        "traffic",
        tauri::WebviewUrl::App("traffic.html".into()),
    )
    .title("SideStep — трафик")
    .inner_size(860.0, 600.0)
    .min_inner_size(560.0, 420.0)
    .decorations(false)
    .resizable(true)
    .center()
    .build()
    .map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    Ok(())
}

fn apply_compact_size(app: &tauri::AppHandle, compact: bool) {
    if let Some(window) = app.get_webview_window("main") {
        let size = if compact {
            tauri::LogicalSize::new(836.0, 548.0)
        } else {
            tauri::LogicalSize::new(1180.0, 780.0)
        };
        let _ = window.set_size(tauri::Size::Logical(size));
    }
}

#[tauri::command]
fn set_compact_window(app: tauri::AppHandle, compact: bool) -> Result<(), String> {
    apply_compact_size(&app, compact);
    Ok(())
}

/// Check the configured update endpoint. Returns the new version when an
/// update is available, `None` when the app is already up to date.
#[tauri::command]
async fn check_update(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await {
        Ok(Some(update)) => Ok(Some(update.version.clone())),
        Ok(None) => Ok(None),
        Err(err) => Err(format!("{err:#}")),
    }
}

/// Download and install the pending update, then restart the app.
#[tauri::command]
async fn install_update(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;
    let updater = app.updater().map_err(|e| e.to_string())?;
    let update = updater
        .check()
        .await
        .map_err(|e| format!("{e:#}"))?
        .ok_or_else(|| "Обновлений нет".to_string())?;
    let app_handle = app.clone();
    update
        .download_and_install(
            |_chunk, _total| {},
            move || {
                let state = app_handle.state::<AppState>();
                stop_process(&state);
                disable_proxy(&state);
            },
        )
        .await
        .map_err(|e| format!("{e:#}"))?;
    app.restart();
}

fn selftest() -> anyhow::Result<()> {
    use std::net::SocketAddr;
    use std::time::Duration;

    let core_exe = if let Some(dir) = option_env!("CARGO_MANIFEST_DIR") {
        PathBuf::from(dir).join("binaries/sing-box.exe")
    } else {
        std::env::current_exe()?
            .parent()
            .map(|p| p.join("binaries/sing-box.exe"))
            .ok_or_else(|| anyhow::anyhow!("нет пути к exe"))?
    };
    if !core_exe.exists() {
        anyhow::bail!("sing-box.exe не найден: {}", core_exe.display());
    }
    let rules_dir = core_exe
        .parent()
        .map(|p| p.join("rules"))
        .unwrap_or_default();

    let link = "vless://11111111-2222-3333-4444-555555555555@example.com:443?security=reality&sni=www.microsoft.com&pbk=jNXHt1yRo0vDuchQlIP6Z0ZvjT3KtzVI-T4E7RoLJS0&sid=0123456789abcdef&type=tcp&flow=xtls-rprx-vision#Selftest";
    let server = links::parse_link(link)?;
    let mut settings = Settings::default();
    settings.port = 20899;
    settings.system_proxy = false;
    settings.adblock = true;
    settings.bypass_ru = true;
    let rules = model::default_rules();

    let root = std::env::temp_dir().join("sidestep-selftest");
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root)?;
    let paths = store::Paths::new(root.clone(), core_exe.clone(), rules_dir.clone());
    paths.ensure()?;

    let log = paths.log.to_string_lossy().into_owned();
    let cache = paths.cache.to_string_lossy().into_owned();
    let rule_dir = paths.rules_dir.to_string_lossy().into_owned();
    let cfg = config::build(
        &server,
        &settings,
        &rules,
        &config::RuntimePaths {
            log: &log,
            cache: &cache,
            rules: &rule_dir,
        },
    );
    std::fs::write(&paths.config, serde_json::to_vec_pretty(&cfg)?)?;

    let checked = std::process::Command::new(&core_exe)
        .arg("check")
        .arg("-c")
        .arg(&paths.config)
        .output()?;
    println!("sing-box check: {}", checked.status);
    let err = String::from_utf8_lossy(&checked.stderr);
    if !err.trim().is_empty() {
        println!("{err}");
    }
    if !checked.status.success() {
        anyhow::bail!("sing-box check завершился с ошибкой");
    }

    let mut child = core::spawn_core(&core_exe, &paths.config)?;
    let addr: SocketAddr = format!("127.0.0.1:{}", settings.port).parse()?;
    let mut ready = false;
    for _ in 0..80 {
        if let Some(status) = child.try_wait()? {
            anyhow::bail!(
                "ядро завершилось: {status}\n{}",
                core::log_tail(&paths.log, 14)
            );
        }
        if std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok() {
            ready = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    let _ = child.kill();
    let _ = child.wait();
    if !ready {
        anyhow::bail!(
            "ядро не открыло порт {}\n{}",
            settings.port,
            core::log_tail(&paths.log, 14)
        );
    }

    println!(
        "SELFTEST OK: {} | config: {}",
        core::version(&core_exe).unwrap_or_else(|_| "sing-box".into()),
        paths.config.display()
    );
    Ok(())
}

#[cfg(windows)]
fn is_elevated() -> bool {
    use std::ffi::c_void;
    extern "system" {
        fn GetCurrentProcess() -> *mut c_void;
        fn CloseHandle(h: *mut c_void) -> i32;
        fn OpenProcessToken(proc: *mut c_void, access: u32, token: *mut *mut c_void) -> i32;
        fn GetTokenInformation(
            token: *mut c_void,
            class: u32,
            info: *mut c_void,
            len: u32,
            ret_len: *mut u32,
        ) -> i32;
    }
    unsafe {
        let mut token: *mut c_void = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), 0x0008, &mut token) == 0 {
            return false;
        }
        let mut elev: u32 = 0;
        let mut ret: u32 = 0;
        let ok = GetTokenInformation(token, 20, &mut elev as *mut u32 as *mut c_void, 4, &mut ret);
        CloseHandle(token);
        ok != 0 && elev != 0
    }
}

#[cfg(not(windows))]
fn is_elevated() -> bool {
    true
}

#[tauri::command]
fn relaunch_as_admin(state: State<'_, AppState>) -> Result<bool, String> {
    if is_elevated() {
        return Ok(false);
    }
    #[cfg(windows)]
    {
        use std::ffi::c_void;
        use std::os::windows::ffi::OsStrExt;
        extern "system" {
            fn ShellExecuteW(
                hwnd: *mut c_void,
                op: *const u16,
                file: *const u16,
                params: *const u16,
                dir: *const u16,
                show: i32,
            ) -> isize;
        }
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let to_wide = |s: &std::ffi::OsStr| -> Vec<u16> {
            s.encode_wide().chain(std::iter::once(0)).collect()
        };
        let op = to_wide(std::ffi::OsStr::new("runas"));
        let file = to_wide(exe.as_os_str());
        let params = to_wide(std::ffi::OsStr::new("--wait-restart"));
        stop_process(&state);
        disable_proxy(&state);
        let rc = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                op.as_ptr(),
                file.as_ptr(),
                params.as_ptr(),
                std::ptr::null(),
                1,
            )
        };
        if rc <= 32 {
            return Err("Для режима TUN нужны права администратора".into());
        }
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_millis(120));
            std::process::exit(0);
        });
        Ok(true)
    }
    #[cfg(not(windows))]
    {
        let _ = state;
        Ok(false)
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--wait-restart") {
        std::thread::sleep(std::time::Duration::from_millis(850));
    }
    if args.iter().any(|a| a == "--fetch-sub") {
        let url = args.get(2).cloned().unwrap_or_default();
        match tauri::async_runtime::block_on(sub::fetch(&url)) {
            Ok(list) => {
                let mode = args.get(3).cloned().unwrap_or_default();
                if mode == "reencode" {
                    let body = list.join("\n");
                    let b64 = {
                        use base64::Engine;
                        base64::engine::general_purpose::STANDARD.encode(body.as_bytes())
                    };
                    let out = std::env::temp_dir().join("quattro-clean.txt");
                    let _ = std::fs::write(&out, b64);
                    println!("wrote {} links -> {}", list.len(), out.display());
                    return;
                }
                let mut ok = std::collections::BTreeMap::<String, usize>::new();
                let mut bad = 0usize;
                for link in &list {
                    match links::parse_link(link) {
                        Ok(server) => {
                            let key = if server.protocol == "Hysteria2" {
                                "hysteria2".to_string()
                            } else {
                                server.protocol.clone()
                            };
                            *ok.entry(key).or_default() += 1;
                        }
                        Err(err) => {
                            bad += 1;
                            if bad <= 3 {
                                eprintln!("BAD: {err:#}");
                            }
                        }
                    }
                }
                println!("subscription: {} links, parsed: {ok:?}, failed: {bad}", list.len());
            }
            Err(err) => eprintln!("FETCH FAILED: {err:#}"),
        }
        return;
    }

    if std::env::args().any(|a| a == "--parse-links") {
        let path = std::env::args().nth(2).unwrap_or_default();
        let raw = std::fs::read_to_string(&path).unwrap_or_default();
        let list = sub::parse(&raw);
        let mut ok = std::collections::BTreeMap::<String, usize>::new();
        let mut bad = 0usize;
        let mut sample = String::new();
        for link in &list {
            match links::parse_link(link) {
                Ok(server) => {
                    let key = if server.protocol == "Hysteria2" {
                        "hysteria2".to_string()
                    } else {
                        server.protocol.clone()
                    };
                    *ok.entry(key).or_default() += 1;
                    if sample.is_empty() && server.protocol == "Hysteria2" {
                        sample = serde_json::to_string_pretty(&server).unwrap_or_default();
                    }
                }
                Err(err) => {
                    bad += 1;
                    if bad <= 5 {
                        eprintln!("BAD: {err:#} | {}", &link[..link.len().min(120)]);
                    }
                }
            }
        }
        println!("total: {} ok: {ok:?} bad: {bad}", list.len());
        println!("{sample}");
        return;
    }

    if std::env::args().any(|a| a == "--selftest") {
        if let Err(err) = selftest() {
            eprintln!("SELFTEST FAILED: {err:#}");
            std::process::exit(1);
        }
        return;
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            std::fs::create_dir_all(&dir)?;
            let core_exe = resolve_core(app.handle())?;
            let rules_dir = resolve_rules(app.handle());
            let paths = store::Paths::new(dir, core_exe, rules_dir);
            paths.ensure()?;

            let mut settings: Settings = store::read_json(&paths.settings);
            if settings.tun && settings.system_proxy {
                settings.system_proxy = false;
            }
            if settings.mode != "direct" {
                settings.mode = "rules".into();
            }
            let _ = store::write_json(&paths.settings, &settings);
            let _ = sysproxy::clear_stale(settings.port);
            let _ = sysproxy::set_autostart(settings.autostart);
            let servers: Vec<Server> = store::read_json(&paths.servers);
            let rules: Vec<Rule> = {
                let existing: Vec<Rule> = store::read_json(&paths.rules);
                if existing.is_empty() {
                    let defaults = model::default_rules();
                    let _ = store::write_json(&paths.rules, &defaults);
                    defaults
                } else {
                    existing
                }
            };
            let core_version = core::version(&paths.core_exe).unwrap_or_else(|_| "sing-box".into());

            app.manage(AppState {
                settings: Mutex::new(settings),
                servers: Mutex::new(servers),
                rules: Mutex::new(rules),
                conn: Mutex::new(Connection::default()),
                child: Mutex::new(None),
                proxy_on: Mutex::new(false),
                fail_closed: Mutex::new(false),
                paths,
                core_version,
            });
            let compact = app
                .state::<AppState>()
                .settings
                .lock()
                .unwrap()
                .compact;
            apply_compact_size(app.handle(), compact);

            let glass = app
                .state::<AppState>()
                .settings
                .lock()
                .unwrap()
                .glass;
            if let Some(window) = app.get_webview_window("main") {
                apply_glass(&window, glass);
            }
            if let Some(window) = app.get_webview_window("traffic") {
                // Closing the traffic window only hides it, so it can be
                // reopened instantly without recreating the webview.
                let handle = window.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        eprintln!("[traffic] close requested -> hide");
                        api.prevent_close();
                        let _ = handle.hide();
                    }
                });
            }

            let menu = build_tray_menu(app.handle())?;
            let tray = tauri::tray::TrayIconBuilder::with_id("sidestep")
                .icon(
                    app.default_window_icon()
                        .cloned()
                        .ok_or("у приложения нет иконки")?,
                )
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| {
                    let id = event.id.as_ref().to_string();
                    match id.as_str() {
                        "open" => show_main(app),
                        "quit" => {
                            let state = app.state::<AppState>();
                            stop_process(&state);
                            disable_proxy(&state);
                            app.exit(0);
                        }
                        "toggle" => {
                            let state = app.state::<AppState>();
                            let connected = {
                                let conn = state.conn.lock().unwrap();
                                conn.state == "on" || conn.state == "connecting"
                            };
                            if connected {
                                disconnect_impl(app, &state);
                                rebuild_tray(app);
                            } else {
                                let target = {
                                    let settings = state.settings.lock().unwrap();
                                    settings.last_server.clone()
                                }
                                .or_else(|| {
                                    state
                                        .servers
                                        .lock()
                                        .unwrap()
                                        .first()
                                        .map(|s| s.id.clone())
                                });
                                if let Some(target) = target {
                                    spawn_connect(app.clone(), target);
                                } else {
                                    show_main(app);
                                }
                            }
                        }
                        _ if id.starts_with("srv:") => {
                            let server_id = id["srv:".len()..].to_string();
                            spawn_connect(app.clone(), server_id);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let tauri::tray::TrayIconEvent::Click {
                        button: tauri::tray::MouseButton::Left,
                        button_state: tauri::tray::MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;
            std::mem::forget(tray);

            if std::env::args().any(|a| a == "--open-traffic") {
                if let Err(err) = open_traffic_window(app.handle().clone()) {
                    eprintln!("traffic window: {err}");
                }
                // The window is created hidden by the config; give the webview
                // a moment to initialise before forcing it on screen.
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1200));
                    if let Some(window) = handle.get_webview_window("traffic") {
                        let shown = window.show();
                        let _ = window.set_focus();
                        eprintln!("[traffic] delayed show: {shown:?}");
                    }
                });
            }

            if std::env::args().any(|a| a == "--minimized") {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "traffic" {
                    return;
                }
                eprintln!("[window] close requested: {}", window.label());
                let app = window.app_handle();
                let state = app.state::<AppState>();
                let to_tray = state.settings.lock().unwrap().minimize_to_tray;
                if to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    stop_process(&state);
                    disable_proxy(&state);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_state,
            save_settings,
            add_server,
            import_subscription,
            update_subscriptions,
            delete_server,
            toggle_favorite,
            connect,
            disconnect,
            status,
            ping_server,
            set_rule_enabled,
            add_rule,
            delete_rule,
            get_logs,
            check_update,
            install_update,
            open_traffic_window,
            set_compact_window,
            check_ai,
            relaunch_as_admin
        ])
        .build(tauri::generate_context!())
        .expect("error while building SideStep")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                let state = app.state::<AppState>();
                stop_process(&state);
                if !*state.fail_closed.lock().unwrap() {
                    disable_proxy(&state);
                }
            }
        });
}
