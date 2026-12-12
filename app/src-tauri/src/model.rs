use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    pub id: String,
    pub name: String,
    pub code: String,
    pub country: String,
    pub city: String,
    pub host: String,
    pub port: u16,
    pub protocol: String,
    pub link: String,
    #[serde(default)]
    pub outbound: Value,
    #[serde(default)]
    pub ping: Option<u32>,
    #[serde(default)]
    pub load: u8,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub c1: String,
    #[serde(default)]
    pub c2: String,
    #[serde(default)]
    pub ai: String,
    #[serde(default)]
    pub sub_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub theme: String,
    pub accent: String,
    pub accent2: String,
    pub port: u16,
    pub dns: String,
    pub mode: String,
    pub tun: bool,
    pub system_proxy: bool,
    pub kill_switch: bool,
    pub kill_switch_exit: bool,
    pub kill_switch_apps: Vec<String>,
    pub autostart: bool,
    pub auto_connect: bool,
    pub minimize_to_tray: bool,
    pub ipv6: bool,
    pub adblock: bool,
    pub bypass_ru: bool,
    pub animations: bool,
    pub compact: bool,
    pub glass: bool,
    pub last_server: Option<String>,
    #[serde(default)]
    pub subscriptions: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "dark".into(),
            accent: "#7c6cff".into(),
            accent2: "#2fd6ff".into(),
            port: 20808,
            dns: "cloudflare".into(),
            mode: "rules".into(),
            tun: false,
            system_proxy: true,
            kill_switch: false,
            kill_switch_exit: false,
            kill_switch_apps: Vec::new(),
            autostart: false,
            auto_connect: false,
            minimize_to_tray: true,
            ipv6: true,
            adblock: true,
            bypass_ru: false,
            animations: true,
            compact: false,
            glass: true,
            last_server: None,
            subscriptions: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub id: String,
    pub kind: String,
    pub value: String,
    pub action: String,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub note: String,
}

fn yes() -> bool {
    true
}

impl Rule {
    pub fn new(kind: &str, value: &str, action: &str, note: &str) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            kind: kind.into(),
            value: value.into(),
            action: action.into(),
            enabled: true,
            note: note.into(),
        }
    }
}

pub fn default_rules() -> Vec<Rule> {
    vec![
        Rule::new("domain_suffix", "youtube.com", "proxy", "видео"),
        Rule::new("domain_suffix", "openai.com", "proxy", "нейросети"),
        Rule::new("domain_suffix", "ozon.ru", "direct", "маркетплейс"),
        Rule::new("ip_cidr", "192.168.0.0/16", "direct", "локальная сеть"),
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub state: String,
    pub server_id: Option<String>,
    pub since: Option<u64>,
    pub down: u64,
    pub up: u64,
    pub error: Option<String>,
}

impl Default for Connection {
    fn default() -> Self {
        Self {
            state: "off".into(),
            server_id: None,
            since: None,
            down: 0,
            up: 0,
            error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub settings: Settings,
    pub servers: Vec<Server>,
    pub rules: Vec<Rule>,
    pub connection: Connection,
    pub core_version: String,
    pub data_dir: String,
    pub running: bool,
}
