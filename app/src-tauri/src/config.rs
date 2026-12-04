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

pub fn build(server: &Server, settings: &Settings, rules: &[Rule], rt: &RuntimePaths) -> Value {
    let mut outbounds = vec![server.outbound.clone()];
    outbounds[0]["tag"] = json!("proxy");
    outbounds.push(json!({ "type": "direct", "tag": "direct" }));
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
            "mtu": 9000,
            "auto_route": true,
            "strict_route": true,
            "stack": "mixed"
        }));
    }

    let mut rule_sets: Vec<Value> = Vec::new();
    let mut route_rules: Vec<Value> = Vec::new();

    if !settings.ipv6 {
        route_rules.push(json!({ "ip_version": 6, "outbound": "block" }));
    }

    if settings.adblock {
        ensure_set("geosite-category-ads-all", &mut rule_sets, rt.rules);
        route_rules.push(json!({
            "rule_set": ["geosite-category-ads-all"],
            "outbound": "block"
        }));
    }

    if settings.mode != "global" && settings.mode != "apps" && settings.bypass_ru {
        ensure_set("geosite-category-ru", &mut rule_sets, rt.rules);
        ensure_set("geoip-ru", &mut rule_sets, rt.rules);
        route_rules.push(json!({ "rule_set": ["geosite-category-ru"], "outbound": "direct" }));
        route_rules.push(json!({ "rule_set": ["geoip-ru"], "outbound": "direct" }));
    }

    if settings.mode == "smart" || settings.mode == "apps" {
        for rule in rules.iter().filter(|r| r.enabled) {
            let mut obj = json!({ "outbound": rule.action });
            match rule.kind.as_str() {
                "domain" => obj["domain"] = json!([rule.value]),
                "domain_suffix" => obj["domain_suffix"] = json!([rule.value]),
                "ip_cidr" => obj["ip_cidr"] = json!([rule.value]),
                "process_name" => obj["process_name"] = json!([rule.value]),
                "rule_set" => {
                    ensure_set(&rule.value, &mut rule_sets, rt.rules);
                    obj["rule_set"] = json!([rule.value]);
                }
                _ => continue,
            }
            route_rules.push(obj);
        }
    }

    let final_out = if settings.mode == "direct" || settings.mode == "apps" {
        "direct"
    } else {
        "proxy"
    };

    let dns = if settings.dns == "system" {
        json!({ "servers": [{ "type": "local", "tag": "dns-local" }] })
    } else {
        let ip = match settings.dns.as_str() {
            "google" => "8.8.8.8",
            _ => "1.1.1.1",
        };
        json!({ "servers": [{ "type": "udp", "tag": "dns-local", "server": ip }] })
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
            "auto_detect_interface": true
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
