use crate::model::{Rule, Server, Settings};
use serde_json::{json, Value};

pub struct RuntimePaths<'a> {
    pub log: &'a str,
    pub cache: &'a str,
    pub rules: &'a str,
}

fn rule_set_url(tag: &str) -> Option<String> {
    if let Some(rest) = tag.strip_prefix("geosite-") {
        Some(format!(
            "https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-{rest}.srs"
        ))
    } else if let Some(rest) = tag.strip_prefix("geoip-") {
        Some(format!(
            "https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-{rest}.srs"
        ))
    } else {
        None
    }
}

fn ensure_set(tag: &str, sets: &mut Vec<Value>, rules_dir: &str) {
    if sets.iter().any(|s| s["tag"] == json!(tag)) {
        return;
    }
    let local = std::path::Path::new(rules_dir).join(format!("{tag}.srs"));
    if local.exists() {
        sets.push(json!({
            "type": "local",
            "tag": tag,
            "format": "binary",
            "path": local.to_string_lossy()
        }));
        return;
    }
    if let Some(url) = rule_set_url(tag) {
        sets.push(json!({
            "type": "remote",
            "tag": tag,
            "format": "binary",
            "url": url,
            "download_detour": "direct"
        }));
    }
}

/// Domains that always go into the tunnel while a rules profile is on:
/// popular AI services (both Chinese and the rest of the world).
pub const AI_SET_CHN: &str = "geosite-category-ai-cn";
pub const AI_SET_WORLD: &str = "geosite-category-ai-!cn";

fn clean_domain(raw: &str) -> String {
    let s = raw.trim().to_lowercase();
    let s = s.strip_prefix("https://").or_else(|| s.strip_prefix("http://")).unwrap_or(&s);
    let s = s.split('/').next().unwrap_or(s);
    let s = s.trim_start_matches("*.").trim_start_matches('.');
    s.trim().to_string()
}

pub fn build(server: &Server, settings: &Settings, rules: &[Rule], rt: &RuntimePaths) -> Value {
    let domain_strategy = if settings.ipv6 { "prefer_ipv4" } else { "ipv4_only" };
    let fresh_ob = crate::links::parse_link(&server.link)
        .map(|s| s.outbound)
        .unwrap_or_else(|_| server.outbound.clone());
    let mut outbounds = vec![fresh_ob];
    outbounds[0]["tag"] = json!("proxy");
    outbounds[0]["domain_resolver"] = json!({ "server": "dns-local", "strategy": domain_strategy });
    outbounds.push(json!({
        "type": "direct",
        "tag": "direct",
        "domain_resolver": { "server": "dns-local", "strategy": domain_strategy }
    }));
    outbounds.push(json!({ "type": "block", "tag": "block" }));

    let mut inbounds = vec![json!({
        "type": "mixed",
        "tag": "mixed-in",
        "listen": "127.0.0.1",
        "listen_port": settings.port
    })];
    if settings.tun {
        inbounds.push(json!({
            "type": "tun",
            "tag": "tun-in",
            "address": ["172.19.0.1/30"],
            "mtu": 1420,
            "auto_route": true,
            "strict_route": true,
            "stack": "system"
        }));
    }

    let mut rule_sets: Vec<Value> = Vec::new();
    let mut route_rules: Vec<Value> = Vec::new();

    // Sniff TLS/HTTP/QUIC metadata so domain/rule_set rules work in TUN and mixed-in modes.
    route_rules.push(json!({ "action": "sniff" }));

    if !settings.ipv6 {
        route_rules.push(json!({ "ip_version": 6, "outbound": "block" }));
    }

    let by_rules = settings.mode == "rules" || settings.mode == "smart";

    // Explicit user rules come first so custom direct/proxy/block rules always win over built-in sets.
    if by_rules {
        for rule in rules.iter().filter(|r| r.enabled && r.kind != "profile") {
            let mut obj = json!({ "outbound": rule.action });
            match rule.kind.as_str() {
                "domain" => {
                    let v = clean_domain(&rule.value);
                    if v.is_empty() { continue; }
                    obj["domain"] = json!([v]);
                }
                "domain_suffix" => {
                    let v = clean_domain(&rule.value);
                    if v.is_empty() { continue; }
                    obj["domain_suffix"] = json!([v]);
                }
                "ip_cidr" => obj["ip_cidr"] = json!([rule.value.trim()]),
                "process_name" => obj["process_name"] = json!([rule.value.trim()]),
                "rule_set" => {
                    let value = rule.value.trim().trim_start_matches("geosite:").trim_start_matches("geoip:");
                    ensure_set(value, &mut rule_sets, rt.rules);
                    obj["rule_set"] = json!([value]);
                }
                _ => continue,
            }
            route_rules.push(obj);
        }
    }

    if by_rules && settings.adblock {
        ensure_set("geosite-category-ads-all", &mut rule_sets, rt.rules);
        route_rules.push(json!({
            "rule_set": ["geosite-category-ads-all"],
            "outbound": "block"
        }));
    }

    if by_rules && settings.bypass_ru {
        ensure_set("geosite-category-ru", &mut rule_sets, rt.rules);
        ensure_set("geoip-ru", &mut rule_sets, rt.rules);
        route_rules.push(json!({ "rule_set": ["geosite-category-ru"], "outbound": "direct" }));
        route_rules.push(json!({ "rule_set": ["geoip-ru"], "outbound": "direct" }));
    }

    // Named rule profiles (Popular AI / Base set / Social networks).
    if by_rules {
        for profile in rules.iter().filter(|r| r.enabled && r.kind == "profile") {
            match profile.value.as_str() {
                "ai" => {
                    ensure_set(AI_SET_WORLD, &mut rule_sets, rt.rules);
                    ensure_set(AI_SET_CHN, &mut rule_sets, rt.rules);
                    let mut ai = json!({ "outbound": "proxy" });
                    ai["domain_keyword"] = json!([
                        "chatgpt", "openai", "claude", "anthropic", "gemini", "bard",
                        "perplexity", "copilot", "mistral", "deepseek", "groq",
                        "huggingface", "midjourney", "suno", "poe.com", "kimi", "qwen"
                    ]);
                    route_rules.push(ai);
                    route_rules.push(json!({
                        "rule_set": [AI_SET_WORLD, AI_SET_CHN],
                        "outbound": "proxy"
                    }));
                }
                "base" => {
                    for tag in ["cloudflare", "discord", "meta", "openai", "telegram", "tiktok", "whatsapp", "youtube"] {
                        ensure_set(&format!("geosite-{tag}"), &mut rule_sets, rt.rules);
                    }
                    let mut domains = json!({ "outbound": "proxy" });
                    domains["domain"] = json!([
                        "1e100.net", "bcvcdn.com", "cdninstagram.com", "chatgpt.com",
                        "discord.com", "discord.gg", "discordapp.com", "discordapp.net",
                        "fbcdn.net", "googlevideo.com", "instagram.com", "tiktok.tv",
                        "twitch.tv", "whatsapp.com", "youtube.com", "yting.com"
                    ]);
                    route_rules.push(domains);
                    route_rules.push(json!({
                        "rule_set": [
                            "geosite-cloudflare", "geosite-discord", "geosite-meta", "geosite-openai",
                            "geosite-telegram", "geosite-tiktok", "geosite-whatsapp", "geosite-youtube"
                        ],
                        "outbound": "proxy"
                    }));
                }
                "social" => {
                    for tag in ["discord", "github", "google", "meta", "openai", "spotify", "telegram", "tiktok", "vk", "whatsapp"] {
                        ensure_set(&format!("geosite-{tag}"), &mut rule_sets, rt.rules);
                    }
                    route_rules.push(json!({
                        "rule_set": [
                            "geosite-discord", "geosite-github", "geosite-google", "geosite-meta",
                            "geosite-openai", "geosite-spotify", "geosite-telegram", "geosite-tiktok",
                            "geosite-vk", "geosite-whatsapp"
                        ],
                        "outbound": "proxy"
                    }));
                }
                _ => {}
            }
        }
    }

    let final_out = "direct";

    let dns = if settings.dns == "system" {
        json!({ "servers": [{ "type": "local", "tag": "dns-local" }] })
    } else {
        let ip = match settings.dns.as_str() {
            "google" => "8.8.8.8",
            _ => "1.1.1.1",
        };
        json!({ "servers": [{ "type": "https", "tag": "dns-local", "server": ip, "path": "/dns-query" }] })
    };

    json!({
        "log": {
            "level": "info",
            "timestamp": true,
            "output": rt.log
        },
        "dns": dns,
        "inbounds": inbounds,
        "outbounds": outbounds,
        "route": {
            "rules": route_rules,
            "rule_set": rule_sets,
            "final": final_out,
            "find_process": true,
            "default_domain_resolver": "dns-local",
            "auto_detect_interface": settings.tun
        },
        "experimental": {
            "cache_file": { "enabled": true, "path": rt.cache },
            "clash_api": {
                "external_controller": "127.0.0.1:19090",
                "default_mode": "Rule"
            }
        }
    })
}
