use anyhow::{anyhow, Context, Result};
use std::collections::HashSet;
use std::time::Duration;

/// Returns true when a string looks like a remote subscription (http/https).
#[allow(dead_code)]
pub fn is_url(text: &str) -> bool {
    let t = text.trim().to_ascii_lowercase();
    t.starts_with("http://") || t.starts_with("https://")
}

/// Fetch a subscription page and extract proxy links from it.
/// The page may be plain text (one link per line) or Base64-encoded.
pub async fn fetch(text: &str) -> Result<Vec<String>> {
    let url = text.trim();
    let resp = match reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("SideStep/0.1")
        .build()?
        .get(url)
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(20))
            .user_agent("SideStep/0.1")
            .build()?
            .get(url)
            .send()
            .await
            .with_context(|| format!("не удалось загрузить {url}"))?,
    };
    let status = resp.status();
    if !status.is_success() {
        return Err(anyhow!("сервер ответил {status}"));
    }
    let body = resp.text().await?;
    let links = parse(&body);
    if links.is_empty() {
        return Err(anyhow!("в ответе не найдено ни одной прокси-ссылки"));
    }
    Ok(links)
}

/// Extract proxy links from raw subscription text.
pub fn parse(raw: &str) -> Vec<String> {
    let text = raw.trim();
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    collect(text, &mut out, &mut seen);

    // The page may be Base64 (subscription standard). Try every candidate
    // contiguous chunk of Base64 characters (whitespace may break it apart).
    if !out.iter().any(|l| l.contains("://")) {
        let mut chunk = String::new();
        for ch in text.chars() {
            if ch.is_ascii_alphanumeric() || ch == '+' || ch == '/' || ch == '=' || ch == '-' || ch == '_' {
                chunk.push(ch);
            } else {
                decode_chunk(&chunk, &mut out, &mut seen);
                chunk.clear();
            }
        }
        decode_chunk(&chunk, &mut out, &mut seen);
    }
    out.retain(|l| l.contains("://"));
    out
}

fn decode_chunk(chunk: &str, out: &mut Vec<String>, seen: &mut HashSet<String>) {
    if chunk.len() < 32 {
        return;
    }
    if let Ok(decoded) = crate::links::decode_subscription_base64(chunk) {
        if decoded.contains("://") {
            collect(&decoded, out, seen);
        }
    }
}

fn collect(text: &str, out: &mut Vec<String>, seen: &mut HashSet<String>) {
    use base64::Engine as _;
    let std_engine = base64::engine::general_purpose::STANDARD;
    let url_engine = base64::engine::general_purpose::URL_SAFE;

    let mut current = String::new();
    let mut lines: Vec<String> = Vec::new();
    for ch in text.chars() {
        if ch == '\n' || ch == '\r' {
            if !current.trim().is_empty() {
                lines.push(current.trim().to_string());
            }
            current.clear();
        } else {
            current.push(ch);
        }
    }
    if !current.trim().is_empty() {
        lines.push(current.trim().to_string());
    }

    for line in lines {
        if line.contains("://") {
            if seen.insert(line.clone()) {
                out.push(line);
            }
            continue;
        }
        // A line that is itself a Base64 blob (mis-wrapped subscription) is
        // decoded and processed as its own set of lines.
        if line.len() > 24 && line.chars().all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '/' || c == '=' || c == '-' || c == '_') {
            if let Ok(bytes) = std_engine
                .decode(line.trim_end_matches('='))
                .or_else(|_| url_engine.decode(line.trim_end_matches('=')))
            {
                if let Ok(text) = String::from_utf8(bytes) {
                    collect(&text, out, seen);
                    continue;
                }
            }
        }
        if seen.insert(line.clone()) {
            out.push(line);
        }
    }
}
