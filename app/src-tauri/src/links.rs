use crate::model::Server;
use anyhow::{anyhow, bail, Result};
use base64::Engine;
use percent_encoding::percent_decode_str;
use serde_json::{json, Value};
use std::collections::HashMap;
use url::Url;
use uuid::Uuid;

fn dec(s: &str) -> String {
    percent_decode_str(s).decode_utf8_lossy().into_owned()
}

fn b64decode(input: &str) -> Result<String> {
    let cleaned: String = input.chars().filter(|c| !c.is_whitespace()).collect();
    let cleaned = cleaned.trim_end_matches('=');
    let url_engine = base64::engine::general_purpose::URL_SAFE_NO_PAD;
    let std_engine = base64::engine::general_purpose::STANDARD_NO_PAD;
    let bytes = url_engine
        .decode(cleaned)
        .or_else(|_| std_engine.decode(cleaned))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

pub fn parse_link(link: &str) -> Result<Server> {
    let link = link.trim();
    let scheme = link
        .split("://")
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match scheme.as_str() {
        "vless" => parse_vless(link),
        "vmess" => parse_vmess(link),
        "trojan" => parse_trojan(link),
        "ss" => parse_ss(link),
        "hysteria2" | "hy2" => parse_hysteria2(link),
        _ => bail!("Поддерживаются ссылки vless://, vmess://, trojan://, ss:// и hysteria2://"),
    }
}

/// Decode a Base64 subscription body (URL-safe or standard, with or without padding).
pub fn decode_subscription_base64(input: &str) -> Result<String> {
    b64decode(input)
}

fn query_map(url: &Url) -> HashMap<String, String> {
    url.query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect()
}

fn value_port(v: Option<&Value>) -> Option<u16> {
    match v? {
        Value::Number(n) => n.as_u64().and_then(|x| u16::try_from(x).ok()),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

fn build_server(
    name: &str,
    host: &str,
    port: u16,
    protocol: &str,
    link: &str,
    outbound: Value,
) -> Server {
    let (country, city, code) = split_name(name);
    let (c1, c2) = badge_colors(name);
    let display = if name.trim().is_empty() {
        format!("{host}:{port}")
    } else {
        name.trim().to_string()
    };
    Server {
        id: Uuid::new_v4().to_string(),
        name: display,
        code,
        country,
        city,
        host: host.to_string(),
        port,
        protocol: protocol.to_string(),
        link: link.to_string(),
        outbound,
        ping: None,
        load: 0,
        favorite: false,
        c1,
        c2,
        ai: String::new(),
        sub_url: String::new(),
    }
}

fn split_name(name: &str) -> (String, String, String) {
    let parts: Vec<&str> = name
        .split(|c| c == '|' || c == '·' || c == '—')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    let country = parts.first().copied().unwrap_or("Сервер").to_string();
    let city = parts.get(1).copied().unwrap_or("").to_string();
    let code = detect_country(name).unwrap_or_else(|| {
        let upper = country.to_uppercase();
        if upper.chars().count() == 2 && upper.chars().all(|c| c.is_ascii_alphabetic()) {
            upper
        } else {
            "VPN".to_string()
        }
    });
    (country, city, code)
}

fn country_from_flag_char(ch: char) -> Option<&'static str> {
    Some(match ch {
        '🇦' => "A", '🇧' => "B", '🇨' => "C", '🇩' => "D", '🇪' => "E",
        '🇫' => "F", '🇬' => "G", '🇭' => "H", '🇮' => "I", '🇯' => "J",
        '🇰' => "K", '🇱' => "L", '🇲' => "M", '🇳' => "N", '🇴' => "O",
        '🇵' => "P", '🇶' => "Q", '🇷' => "R", '🇸' => "S", '🇹' => "T",
        '🇺' => "U", '🇻' => "V", '🇼' => "W", '🇽' => "X", '🇾' => "Y",
        '🇿' => "Z",
        _ => return None,
    })
}

/// Country code from a flag emoji in the server name, then from known
/// Russian/English country names.
pub fn detect_country(name: &str) -> Option<String> {
    let chars: Vec<char> = name.chars().collect();
    for pair in chars.windows(2) {
        if let (Some(a), Some(b)) = (country_from_flag_char(pair[0]), country_from_flag_char(pair[1])) {
            return Some(format!("{a}{b}"));
        }
    }
    let lower = name.to_lowercase();
    Some(match () {
        _ if lower.contains("нидерланд") || lower.contains("netherlands") || lower.contains("holland") => "NL",
        _ if lower.contains("германи") || lower.contains("germany") || lower.contains("deutsch") => "DE",
        _ if lower.contains("великобритани") || lower.contains("британ") || lower.contains("united kingdom") || lower.contains("england") || lower.contains("london") => "GB",
        _ if lower.contains("сша") || lower.contains("usa") || lower.contains("united states") || lower.contains("америк") => "US",
        _ if lower.contains("канада") || lower.contains("canada") => "CA",
        _ if lower.contains("франци") || lower.contains("france") || lower.contains("paris") => "FR",
        _ if lower.contains("итали") || lower.contains("italy") || lower.contains("milano") || lower.contains("milan") => "IT",
        _ if lower.contains("испани") || lower.contains("spain") || lower.contains("madrid") => "ES",
        _ if lower.contains("швейцари") || lower.contains("switzerland") || lower.contains("zurich") => "CH",
        _ if lower.contains("швеци") || lower.contains("sweden") || lower.contains("stockholm") => "SE",
        _ if lower.contains("норвеги") || lower.contains("norway") || lower.contains("oslo") => "NO",
        _ if lower.contains("финлянди") || lower.contains("finland") || lower.contains("helsinki") => "FI",
        _ if lower.contains("дания") || lower.contains("denmark") || lower.contains("copenhagen") => "DK",
        _ if lower.contains("польша") || lower.contains("poland") || lower.contains("warsaw") => "PL",
        _ if lower.contains("турци") || lower.contains("turkey") || lower.contains("turkiye") || lower.contains("istanbul") => "TR",
        _ if lower.contains("япони") || lower.contains("japan") || lower.contains("tokyo") || lower.contains("osaka") => "JP",
        _ if lower.contains("сингапур") || lower.contains("singapore") => "SG",
        _ if lower.contains("гонконг") || lower.contains("hong kong") => "HK",
        _ if lower.contains("коре") || lower.contains("korea") || lower.contains("seoul") => "KR",
        _ if lower.contains("китай") || lower.contains("china") || lower.contains("shanghai") => "CN",
        _ if lower.contains("инди") || lower.contains("india") || lower.contains("mumbai") => "IN",
        _ if lower.contains("австрали") || lower.contains("australia") || lower.contains("sydney") => "AU",
        _ if lower.contains("бразили") || lower.contains("brazil") || lower.contains("sao paulo") => "BR",
        _ if lower.contains("аргентин") || lower.contains("argentina") => "AR",
        _ if lower.contains("мексик") || lower.contains("mexico") => "MX",
        _ if lower.contains("израил") || lower.contains("israel") => "IL",
        _ if lower.contains("оаэ") || lower.contains("emirates") || lower.contains("dubai") => "AE",
        _ if lower.contains("казахстан") || lower.contains("kazakhstan") || lower.contains("almaty") => "KZ",
        _ if lower.contains("украин") || lower.contains("ukraine") || lower.contains("kyiv") || lower.contains("kiev") => "UA",
        _ if lower.contains("беларус") || lower.contains("belarus") || lower.contains("minsk") => "BY",
        _ if lower.contains("молдов") || lower.contains("moldova") || lower.contains("chisinau") => "MD",
        _ if lower.contains("румыни") || lower.contains("romania") || lower.contains("bucharest") => "RO",
        _ if lower.contains("болгари") || lower.contains("bulgaria") || lower.contains("sofia") => "BG",
        _ if lower.contains("чехи") || lower.contains("czech") || lower.contains("prague") => "CZ",
        _ if lower.contains("австри") || lower.contains("austria") || lower.contains("vienna") => "AT",
        _ if lower.contains("бельги") || lower.contains("belgium") || lower.contains("brussels") => "BE",
        _ if lower.contains("португал") || lower.contains("portugal") || lower.contains("lisbon") => "PT",
        _ if lower.contains("греци") || lower.contains("greece") || lower.contains("athens") => "GR",
        _ if lower.contains("ирланди") || lower.contains("ireland") || lower.contains("dublin") => "IE",
        _ if lower.contains("исланди") || lower.contains("iceland") || lower.contains("reykjavik") => "IS",
        _ if lower.contains("эстони") || lower.contains("estonia") || lower.contains("tallinn") => "EE",
        _ if lower.contains("латви") || lower.contains("latvia") || lower.contains("riga") => "LV",
        _ if lower.contains("литв") || lower.contains("lithuania") || lower.contains("vilnius") => "LT",
        _ if lower.contains("серби") || lower.contains("serbia") || lower.contains("belgrade") => "RS",
        _ if lower.contains("хорвати") || lower.contains("croatia") || lower.contains("zagreb") => "HR",
        _ if lower.contains("словени") || lower.contains("slovenia") || lower.contains("ljubljana") => "SI",
        _ if lower.contains("словаки") || lower.contains("slovakia") || lower.contains("bratislava") => "SK",
        _ if lower.contains("венгри") || lower.contains("hungary") || lower.contains("budapest") => "HU",
        _ if lower.contains("армени") || lower.contains("armenia") || lower.contains("yerevan") => "AM",
        _ if lower.contains("грузи") || lower.contains("georgia") || lower.contains("tbilisi") => "GE",
        _ if lower.contains("азербайджан") || lower.contains("azerbaijan") || lower.contains("baku") => "AZ",
        _ if lower.contains("узбек") || lower.contains("uzbek") || lower.contains("tashkent") => "UZ",
        _ if lower.contains("киргиз") || lower.contains("kyrgyz") || lower.contains("bishkek") => "KG",
        _ if lower.contains("таджик") || lower.contains("tajik") || lower.contains("dushanbe") => "TJ",
        _ if lower.contains("монгол") || lower.contains("mongolia") || lower.contains("ulaanbaatar") => "MN",
        _ if lower.contains("таиланд") || lower.contains("thailand") || lower.contains("bangkok") => "TH",
        _ if lower.contains("вьетнам") || lower.contains("vietnam") || lower.contains("hanoi") => "VN",
        _ if lower.contains("малайзи") || lower.contains("malaysia") || lower.contains("kuala lumpur") => "MY",
        _ if lower.contains("индонези") || lower.contains("indonesia") || lower.contains("jakarta") => "ID",
        _ if lower.contains("филиппин") || lower.contains("philippines") || lower.contains("manila") => "PH",
        _ if lower.contains("пакистан") || lower.contains("pakistan") || lower.contains("karachi") => "PK",
        _ if lower.contains("бангладеш") || lower.contains("bangladesh") || lower.contains("dhaka") => "BD",
        _ if lower.contains("шри-ланк") || lower.contains("sri lanka") => "LK",
        _ if lower.contains("непал") || lower.contains("nepal") || lower.contains("kathmandu") => "NP",
        _ if lower.contains("юар") || lower.contains("south africa") || lower.contains("johannesburg") => "ZA",
        _ if lower.contains("египет") || lower.contains("egypt") || lower.contains("cairo") => "EG",
        _ if lower.contains("нигери") || lower.contains("nigeria") || lower.contains("lagos") => "NG",
        _ if lower.contains("кени") || lower.contains("kenya") || lower.contains("nairobi") => "KE",
        _ if lower.contains("марокко") || lower.contains("morocco") || lower.contains("casablanca") => "MA",
        _ if lower.contains("тунис") || lower.contains("tunisia") || lower.contains("tunis") => "TN",
        _ if lower.contains("алжир") || lower.contains("algeria") || lower.contains("algiers") => "DZ",
        _ if lower.contains("саудов") || lower.contains("saudi") || lower.contains("riyadh") => "SA",
        _ if lower.contains("катар") || lower.contains("qatar") || lower.contains("doha") => "QA",
        _ if lower.contains("кувейт") || lower.contains("kuwait") => "KW",
        _ if lower.contains("оман") || lower.contains("oman") || lower.contains("muscat") => "OM",
        _ if lower.contains("иордани") || lower.contains("jordan") || lower.contains("amman") => "JO",
        _ if lower.contains("ливан") || lower.contains("lebanon") || lower.contains("beirut") => "LB",
        _ if lower.contains("ирак") || lower.contains("iraq") || lower.contains("baghdad") => "IQ",
        _ if lower.contains("иран") || lower.contains("iran") || lower.contains("tehran") => "IR",
        _ if lower.contains("новая зеланди") || lower.contains("new zealand") || lower.contains("auckland") => "NZ",
        _ if lower.contains("чили") || lower.contains("chile") || lower.contains("santiago") => "CL",
        _ if lower.contains("колумби") || lower.contains("colombia") || lower.contains("bogota") => "CO",
        _ if lower.contains("перу") || lower.contains("peru") || lower.contains("lima") => "PE",
        _ if lower.contains("венесуэл") || lower.contains("venezuela") || lower.contains("caracas") => "VE",
        _ if lower.contains("эквадор") || lower.contains("ecuador") || lower.contains("quito") => "EC",
        _ if lower.contains("уругвай") || lower.contains("uruguay") || lower.contains("montevideo") => "UY",
        _ if lower.contains("парагвай") || lower.contains("paraguay") || lower.contains("asuncion") => "PY",
        _ if lower.contains("боливи") || lower.contains("bolivia") || lower.contains("la paz") => "BO",
        _ if lower.contains("коста-рик") || lower.contains("costa rica") || lower.contains("san jose") => "CR",
        _ if lower.contains("панама") || lower.contains("panama") => "PA",
        _ if lower.contains("куба") || lower.contains("cuba") || lower.contains("havana") => "CU",
        _ if lower.contains("ямайк") || lower.contains("jamaica") || lower.contains("kingston") => "JM",
        _ if lower.contains("гаити") || lower.contains("haiti") => "HT",
        _ if lower.contains("гондурас") || lower.contains("honduras") => "HN",
        _ if lower.contains("гватемал") || lower.contains("guatemala") => "GT",
        _ if lower.contains("сальвадор") || lower.contains("salvador") => "SV",
        _ if lower.contains("никарагуа") || lower.contains("nicaragua") => "NI",
        _ if lower.contains("белиз") || lower.contains("belize") => "BZ",
        _ if lower.contains("барбадос") || lower.contains("barbados") => "BB",
        _ if lower.contains("багам") || lower.contains("bahamas") => "BS",
        _ if lower.contains("тринидад") || lower.contains("trinidad") => "TT",
        _ if lower.contains("пуэрто-рико") || lower.contains("puerto rico") => "PR",
        _ if lower.contains("бермуд") || lower.contains("bermuda") => "BM",
        _ if lower.contains("гренланди") || lower.contains("greenland") => "GL",
        _ if lower.contains("кипр") || lower.contains("cyprus") || lower.contains("nicosia") => "CY",
        _ if lower.contains("мальта") || lower.contains("malta") || lower.contains("valletta") => "MT",
        _ if lower.contains("люксембург") || lower.contains("luxembourg") => "LU",
        _ if lower.contains("монако") || lower.contains("monaco") => "MC",
        _ if lower.contains("андорра") || lower.contains("andorra") => "AD",
        _ if lower.contains("лихтенштейн") || lower.contains("liechtenstein") => "LI",
        _ if lower.contains("сан-марино") || lower.contains("san marino") => "SM",
        _ if lower.contains("ватикан") || lower.contains("vatican") => "VA",
        _ if lower.contains("косово") || lower.contains("kosovo") => "XK",
        _ if lower.contains("босни") || lower.contains("bosnia") => "BA",
        _ if lower.contains("македони") || lower.contains("macedonia") => "MK",
        _ if lower.contains("черногор") || lower.contains("montenegro") || lower.contains("podgorica") => "ME",
        _ if lower.contains("албани") || lower.contains("albania") || lower.contains("tirana") => "AL",
        _ if lower.contains("молдов") || lower.contains("moldova") => "MD",
        _ if lower.contains("приднестров") || lower.contains("transnistria") => "MD",
        _ if lower.contains("абхази") || lower.contains("abkhazia") => "GE",
        _ if lower.contains("южная осети") || lower.contains("south ossetia") => "GE",
        _ if lower.contains("габон") || lower.contains("gabon") || lower.contains("libreville") => "GA",
        _ if lower.contains("гана") || lower.contains("ghana") || lower.contains("accra") => "GH",
        _ if lower.contains("сенегал") || lower.contains("senegal") || lower.contains("dakar") => "SN",
        _ if lower.contains("судан") || lower.contains("sudan") || lower.contains("khartoum") => "SD",
        _ if lower.contains("эфиопи") || lower.contains("ethiopia") || lower.contains("addis") => "ET",
        _ if lower.contains("танзани") || lower.contains("tanzania") || lower.contains("dar es salaam") => "TZ",
        _ if lower.contains("уганд") || lower.contains("uganda") || lower.contains("kampala") => "UG",
        _ if lower.contains("руанд") || lower.contains("rwanda") || lower.contains("kigali") => "RW",
        _ if lower.contains("мозамбик") || lower.contains("mozambique") || lower.contains("maputo") => "MZ",
        _ if lower.contains("зимбабве") || lower.contains("zimbabwe") || lower.contains("harare") => "ZW",
        _ if lower.contains("ботсван") || lower.contains("botswana") || lower.contains("gaborone") => "BW",
        _ if lower.contains("намиби") || lower.contains("namibia") || lower.contains("windhoek") => "NA",
        _ if lower.contains("эсватини") || lower.contains("eswatini") => "SZ",
        _ if lower.contains("лесото") || lower.contains("lesotho") => "LS",
        _ if lower.contains("маврикий") || lower.contains("mauritius") => "MU",
        _ if lower.contains("мадагаскар") || lower.contains("madagascar") => "MG",
        _ if lower.contains("сомали") || lower.contains("somalia") => "SO",
        _ if lower.contains("джибути") || lower.contains("djibouti") => "DJ",
        _ if lower.contains("эритре") || lower.contains("eritrea") => "ER",
        _ if lower.contains("ливи") || lower.contains("libya") || lower.contains("tripoli") => "LY",
        _ if lower.contains("чад") || lower.contains("chad") => "TD",
        _ if lower.contains("камерун") || lower.contains("cameroon") || lower.contains("yaounde") => "CM",
        _ if lower.contains("кот-д") || lower.contains("ivory coast") => "CI",
        _ if lower.contains("мали") || lower.contains("mali") || lower.contains("bamako") => "ML",
        _ if lower.contains("буркина") || lower.contains("burkina") => "BF",
        _ if lower.contains("нигер") || lower.contains("niger") || lower.contains("niamey") => "NE",
        _ if lower.contains("гвине") || lower.contains("guinea") => "GN",
        _ if lower.contains("сьерра-леоне") || lower.contains("sierra leone") => "SL",
        _ if lower.contains("либери") || lower.contains("liberia") => "LR",
        _ if lower.contains("того") || lower.contains("togo") => "TG",
        _ if lower.contains("бенин") || lower.contains("benin") => "BJ",
        _ if lower.contains("конго") || lower.contains("congo") => "CG",
        _ if lower.contains("ангол") || lower.contains("angola") || lower.contains("luanda") => "AO",
        _ if lower.contains("замби") || lower.contains("zambia") || lower.contains("lusaka") => "ZM",
        _ if lower.contains("малави") || lower.contains("malawi") => "MW",
        _ if lower.contains("бурунди") || lower.contains("burundi") => "BI",
        _ if lower.contains("центральноафрикан") || lower.contains("central african") => "CF",
        _ if lower.contains("экваториальн") || lower.contains("equatorial guinea") => "GQ",
        _ if lower.contains("сан-томе") || lower.contains("sao tome") => "ST",
        _ if lower.contains("кабо-верде") || lower.contains("cape verde") => "CV",
        _ if lower.contains("комор") || lower.contains("comoros") => "KM",
        _ if lower.contains("сейшел") || lower.contains("seychelles") => "SC",
        _ if lower.contains("мальдив") || lower.contains("maldives") => "MV",
        _ if lower.contains("бутан") || lower.contains("bhutan") => "BT",
        _ if lower.contains("мьянма") || lower.contains("myanmar") || lower.contains("yangon") => "MM",
        _ if lower.contains("лаос") || lower.contains("laos") || lower.contains("vientiane") => "LA",
        _ if lower.contains("камбодж") || lower.contains("cambodia") || lower.contains("phnom penh") => "KH",
        _ if lower.contains("бруней") || lower.contains("brunei") => "BN",
        _ if lower.contains("восточный тимор") || lower.contains("timor") => "TL",
        _ if lower.contains("папуа") || lower.contains("papua") => "PG",
        _ if lower.contains("фиджи") || lower.contains("fiji") => "FJ",
        _ if lower.contains("самоа") || lower.contains("samoa") => "WS",
        _ if lower.contains("тонг") || lower.contains("tonga") => "TO",
        _ if lower.contains("вануату") || lower.contains("vanuatu") => "VU",
        _ if lower.contains("соломонов") || lower.contains("solomon") => "SB",
        _ if lower.contains("кирибати") || lower.contains("kiribati") => "KI",
        _ if lower.contains("маршаллов") || lower.contains("marshall") => "MH",
        _ if lower.contains("микронези") || lower.contains("micronesia") => "FM",
        _ if lower.contains("палау") || lower.contains("palau") => "PW",
        _ if lower.contains("науру") || lower.contains("nauru") => "NR",
        _ if lower.contains("тувалу") || lower.contains("tuvalu") => "TV",
        _ if lower.contains("макао") || lower.contains("macao") || lower.contains("macau") => "MO",
        _ if lower.contains("тайвань") || lower.contains("taiwan") || lower.contains("taipei") => "TW",
        _ if lower.contains("палестин") || lower.contains("palestine") => "PS",
        _ if lower.contains("гаити") || lower.contains("haiti") => "HT",
        _ if lower.contains("аруба") || lower.contains("aruba") => "AW",
        _ if lower.contains("кайманов") || lower.contains("cayman") => "KY",
        _ if lower.contains("остров мэн") || lower.contains("isle of man") => "IM",
        _ if lower.contains("джерси") || lower.contains("jersey") => "JE",
        _ if lower.contains("гернси") || lower.contains("guernsey") => "GG",
        _ if lower.contains("гибралтар") || lower.contains("gibraltar") => "GI",
        _ if lower.contains("фарер") || lower.contains("faroe") => "FO",
        _ if lower.contains("свальбард") || lower.contains("svalbard") => "SJ",
        _ if lower.contains("реюньон") || lower.contains("reunion") => "RE",
        _ if lower.contains("мартиник") || lower.contains("martinique") => "MQ",
        _ if lower.contains("гваделуп") || lower.contains("guadeloupe") => "GP",
        _ if lower.contains("французская гвиана") || lower.contains("french guiana") => "GF",
        _ if lower.contains("новая каледони") || lower.contains("new caledonia") => "NC",
        _ if lower.contains("французская полинези") || lower.contains("french polynesia") => "PF",
        _ if lower.contains("уоллис") || lower.contains("wallis") => "WF",
        _ if lower.contains("американское самоа") || lower.contains("american samoa") => "AS",
        _ if lower.contains("гуам") || lower.contains("guam") => "GU",
        _ if lower.contains("северные мариан") || lower.contains("northern mariana") => "MP",
        _ if lower.contains("пуэрто-рико") || lower.contains("puerto rico") => "PR",
        _ if lower.contains("виргинские острова") || lower.contains("virgin islands") => "VG",
        _ if lower.contains("бермуд") || lower.contains("bermuda") => "BM",
        _ if lower.contains("фолкленд") || lower.contains("falkland") => "FK",
        _ if lower.contains("южная георги") || lower.contains("south georgia") => "GS",
        _ if lower.contains("антарктид") || lower.contains("antarctica") => "AQ",
        _ if lower.contains("росси") || lower.contains("russia") || lower.contains("moscow") || lower.contains("москв") => "RU",
        _ => return None,
    }.to_string())
}

fn badge_colors(seed: &str) -> (String, String) {
    let mut h: u32 = 7;
    for b in seed.bytes() {
        h = h.wrapping_mul(31).wrapping_add(b as u32);
    }
    let h1 = h % 360;
    let h2 = (h1 + 45) % 360;
    (
        format!("hsl({h1} 78% 58%)"),
        format!("hsl({h2} 82% 52%)"),
    )
}

fn transport(net: &str, q: &HashMap<String, String>) -> Option<Value> {
    match net {
        "ws" => {
            let raw_path = q.get("path").cloned().unwrap_or_else(|| "/".into());
            let (path, early_data) = match raw_path.split_once("?ed=") {
                Some((p, ed)) => (
                    if p.is_empty() { "/".to_string() } else { p.to_string() },
                    ed.split('&').next().and_then(|n| n.parse::<u32>().ok()),
                ),
                None => (raw_path, None),
            };
            let mut v = json!({ "type": "ws", "path": path });
            if let Some(ed) = early_data.filter(|&n| n > 0) {
                v["max_early_data"] = json!(ed);
                v["early_data_header_name"] = json!("Sec-WebSocket-Protocol");
            }
            if let Some(h) = q.get("host").filter(|h| !h.trim().is_empty()) {
                v["headers"] = json!({ "Host": h.trim() });
            }
            Some(v)
        }
        "grpc" => Some(json!({
            "type": "grpc",
            "service_name": q.get("serviceName").cloned().unwrap_or_default()
        })),
        "http" | "h2" => {
            let mut v = json!({ "type": "http" });
            if let Some(h) = q.get("host").filter(|h| !h.trim().is_empty()) {
                let hosts: Vec<&str> = h.split(',').map(str::trim).filter(|s| !s.is_empty()).collect();
                if !hosts.is_empty() {
                    v["host"] = json!(hosts);
                }
            }
            if let Some(p) = q.get("path").filter(|p| !p.trim().is_empty()) {
                v["path"] = json!(p.trim());
            }
            Some(v)
        }
        "httpupgrade" => Some(json!({
            "type": "httpupgrade",
            "host": q.get("host").cloned().unwrap_or_default(),
            "path": q.get("path").cloned().unwrap_or_else(|| "/".into())
        })),
        _ => None,
    }
}

fn normalize_utls_fp(raw: Option<&String>) -> &'static str {
    let s = raw.map(|v| v.trim().to_ascii_lowercase()).unwrap_or_default();
    match s.as_str() {
        "chrome" => "chrome",
        "firefox" => "firefox",
        "edge" => "edge",
        "safari" => "safari",
        "360" => "360",
        "qq" => "qq",
        "ios" => "ios",
        "android" => "android",
        "random" => "random",
        "randomized" => "randomized",
        _ => "chrome",
    }
}

fn tls_settings(q: &HashMap<String, String>, host: &str, reality: bool) -> Value {
    let sni = q
        .get("sni")
        .or_else(|| q.get("host"))
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| host.to_string());
    let fp = normalize_utls_fp(q.get("fp"));
    let mut tls = json!({
        "enabled": true,
        "server_name": sni,
        "utls": { "enabled": true, "fingerprint": fp }
    });
    let insecure = q
        .get("allowInsecure")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
        || q.get("pcs").map(|v| !v.trim().is_empty()).unwrap_or(false);
    if insecure {
        tls["insecure"] = json!(true);
    }
    if let Some(alpn) = q.get("alpn").filter(|s| !s.is_empty()) {
        tls["alpn"] = json!(alpn
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>());
    }
    if reality {
        tls["reality"] = json!({
            "enabled": true,
            "public_key": q.get("pbk").map(|s| s.trim().to_string()).unwrap_or_default(),
            "short_id": q.get("sid").map(|s| s.trim().to_string()).unwrap_or_default()
        });
    }
    tls
}

fn parse_vless(link: &str) -> Result<Server> {
    // `vless://uuid@host:port?...#name` — the name may contain `#`, which the
    // url crate would treat as another fragment. Keep it as raw text.
    let (body, raw_frag) = match link.find('#') {
        Some(pos) => (&link[..pos], &link[pos + 1..]),
        None => (link, ""),
    };
    let url = Url::parse(body)?;
    let uuid = dec(url.username());
    if uuid.is_empty() {
        bail!("В ссылке нет UUID");
    }
    let host = url
        .host_str()
        .ok_or_else(|| anyhow!("В ссылке нет адреса сервера"))?
        .to_string();
    let port = url.port().unwrap_or(443);
    let q = query_map(&url);
    let name = dec(raw_frag);
    let net = q.get("type").cloned().unwrap_or_else(|| "tcp".into());
    let security = q
        .get("security")
        .cloned()
        .unwrap_or_else(|| "none".into());

    let mut ob = json!({
        "type": "vless",
        "tag": "proxy",
        "server": host.clone(),
        "server_port": port,
        "uuid": uuid,
        "packet_encoding": "xudp",
    });
    if net == "tcp" || net.is_empty() {
        if let Some(flow) = q.get("flow").map(|f| f.trim()).filter(|f| !f.is_empty()) {
            ob["flow"] = json!(flow);
        }
    }
    if let Some(t) = transport(&net, &q) {
        ob["transport"] = t;
    }
    if security == "tls" || security == "reality" {
        let mut tls = tls_settings(&q, &host, security == "reality");
        if net == "grpc" && tls.get("alpn").is_none() {
            tls["alpn"] = json!(["h2"]);
        }
        ob["tls"] = tls;
    }
    Ok(build_server(&name, &host, port, "VLESS", link, ob))
}

fn parse_vmess(link: &str) -> Result<Server> {
    let body = link.trim_start_matches("vmess://");
    let body = body.split('#').next().unwrap_or(body);
    let raw = b64decode(body)?;
    let v: Value =
        serde_json::from_str(&raw).map_err(|_| anyhow!("Не удалось разобрать vmess-ссылку"))?;
    let host = v
        .get("add")
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow!("Нет адреса сервера"))?
        .to_string();
    let port = value_port(v.get("port")).ok_or_else(|| anyhow!("Нет порта"))?;
    let id = v
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow!("Нет UUID"))?
        .to_string();
    let aid = v.get("aid").and_then(Value::as_u64).unwrap_or(0);
    let scy = v
        .get("scy")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or("auto");
    let net = v.get("net").and_then(Value::as_str).unwrap_or("tcp");
    let mut q = HashMap::new();
    q.insert(
        "host".to_string(),
        v.get("host").and_then(Value::as_str).unwrap_or("").to_string(),
    );
    q.insert(
        "path".to_string(),
        v.get("path")
            .and_then(Value::as_str)
            .unwrap_or("/")
            .to_string(),
    );
    if let Some(sni) = v.get("sni").and_then(Value::as_str) {
        q.insert("sni".into(), sni.into());
    }
    let tls_on = v.get("tls").and_then(Value::as_str) == Some("tls");
    let name = v.get("ps").and_then(Value::as_str).unwrap_or("").to_string();

    let mut ob = json!({
        "type": "vmess",
        "tag": "proxy",
        "server": host.clone(),
        "server_port": port,
        "uuid": id,
        "security": scy,
        "alter_id": aid,
    });
    if let Some(t) = transport(net, &q) {
        ob["transport"] = t;
    }
    if tls_on {
        ob["tls"] = tls_settings(&q, &host, false);
    }
    Ok(build_server(&name, &host, port, "VMess", link, ob))
}

fn parse_trojan(link: &str) -> Result<Server> {
    let (body, raw_frag) = match link.find('#') {
        Some(pos) => (&link[..pos], &link[pos + 1..]),
        None => (link, ""),
    };
    let url = Url::parse(body)?;
    let password = dec(url.username());
    if password.is_empty() {
        bail!("В ссылке нет пароля");
    }
    let host = url
        .host_str()
        .ok_or_else(|| anyhow!("В ссылке нет адреса сервера"))?
        .to_string();
    let port = url.port().unwrap_or(443);
    let q = query_map(&url);
    let name = dec(raw_frag);
    let net = q.get("type").cloned().unwrap_or_else(|| "tcp".into());
    let security = q
        .get("security")
        .cloned()
        .unwrap_or_else(|| "tls".into());

    let mut ob = json!({
        "type": "trojan",
        "tag": "proxy",
        "server": host.clone(),
        "server_port": port,
        "password": password,
    });
    if let Some(t) = transport(&net, &q) {
        ob["transport"] = t;
    }
    if security != "none" {
        ob["tls"] = tls_settings(&q, &host, security == "reality");
    }
    Ok(build_server(&name, &host, port, "Trojan", link, ob))
}

fn split_host_port(s: &str) -> Result<(String, u16)> {
    let (host, port) = s
        .rsplit_once(':')
        .ok_or_else(|| anyhow!("Нет порта в ссылке"))?;
    let port = port.trim().parse::<u16>()?;
    let host = host.trim_start_matches('[').trim_end_matches(']').to_string();
    Ok((host, port))
}

fn parse_ss(link: &str) -> Result<Server> {
    let body = &link[5..];
    let (body, frag) = match body.split_once('#') {
        Some((b, f)) => (b, f),
        None => (body, ""),
    };
    let name = dec(frag);
    let body = body.split('?').next().unwrap_or(body);

    let (userinfo, hostport) = if let Some((u, hp)) = body.rsplit_once('@') {
        (u.to_string(), hp.to_string())
    } else {
        let decoded = b64decode(body)?;
        let (u, hp) = decoded
            .rsplit_once('@')
            .ok_or_else(|| anyhow!("Некорректная ss-ссылка"))?;
        (u.to_string(), hp.to_string())
    };

    let (method, password) = if userinfo.contains(':') {
        let (m, p) = userinfo.split_once(':').unwrap();
        (dec(m), dec(p))
    } else {
        let decoded = b64decode(&userinfo)?;
        let (m, p) = decoded
            .split_once(':')
            .ok_or_else(|| anyhow!("Нет метода шифрования"))?;
        (m.to_string(), p.to_string())
    };

    let (host, port) = split_host_port(&hostport)?;
    let ob = json!({
        "type": "shadowsocks",
        "tag": "proxy",
        "server": host.clone(),
        "server_port": port,
        "method": method,
        "password": password,
    });
    Ok(build_server(&name, &host, port, "Shadowsocks", link, ob))
}

fn flag_bool(v: Option<&String>) -> bool {
    v.map(|s| {
        let s = s.trim();
        s == "1" || s.eq_ignore_ascii_case("true") || s.eq_ignore_ascii_case("yes")
    })
    .unwrap_or(false)
}

fn parse_hysteria2(link: &str) -> Result<Server> {
    let normalized = if link.starts_with("hy2://") {
        format!("hysteria2://{}", &link[6..])
    } else {
        link.to_string()
    };
    let (body, raw_frag) = match normalized.find('#') {
        Some(pos) => (&normalized[..pos], &normalized[pos + 1..]),
        None => (normalized.as_str(), ""),
    };
    let url = Url::parse(body)?;
    let password = dec(url.username());
    if password.is_empty() {
        bail!("В ссылке нет пароля");
    }
    let host = url
        .host_str()
        .ok_or_else(|| anyhow!("В ссылке нет адреса сервера"))?
        .to_string();
    let port = url.port().unwrap_or(443);
    let q = query_map(&url);
    let name = dec(raw_frag);

    let sni = q
        .get("sni")
        .or_else(|| q.get("peer"))
        .filter(|s| !s.is_empty())
        .cloned()
        .unwrap_or_else(|| host.clone());
    let mut tls = json!({ "enabled": true, "server_name": sni });
    if let Some(alpn) = q.get("alpn").filter(|s| !s.is_empty()) {
        tls["alpn"] = json!(alpn
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>());
    }
    if flag_bool(q.get("insecure")) || flag_bool(q.get("allowInsecure")) {
        tls["insecure"] = json!(true);
    }
    if let Some(pin) = q.get("pinSHA256").filter(|s| !s.is_empty()) {
        tls["certificate_public_key_sha256"] = json!([pin]);
    }

    let mut ob = json!({
        "type": "hysteria2",
        "tag": "proxy",
        "server": host.clone(),
        "server_port": port,
        "password": password,
        "tls": tls,
    });

    if let Some(obfs) = q.get("obfs").filter(|s| !s.is_empty()) {
        let kind = if obfs.eq_ignore_ascii_case("salamander") {
            "salamander"
        } else {
            obfs.as_str()
        };
        if let Some(pass) = q.get("obfs-password").filter(|s| !s.is_empty()) {
            ob["obfs"] = json!({ "type": kind, "password": pass });
        }
    }
    if let Some(mport) = q
        .get("mport")
        .or_else(|| q.get("ports"))
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        let ranges: Vec<String> = mport
            .split(',')
            .map(|part| part.trim().replace('-', ":"))
            .filter(|part| part.contains(':'))
            .collect();
        if !ranges.is_empty() {
            ob["server_ports"] = json!(ranges);
        }
    }
    if let Some(up) = q.get("upmbps").and_then(|s| s.parse::<f64>().ok()) {
        ob["up_mbps"] = json!(up);
    }
    if let Some(down) = q.get("downmbps").and_then(|s| s.parse::<f64>().ok()) {
        ob["down_mbps"] = json!(down);
    }
    Ok(build_server(&name, &host, port, "Hysteria2", link, ob))
}
