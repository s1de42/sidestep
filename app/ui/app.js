'use strict';

/* ============================================================
   SideStep VPN — UI bridge
   Works inside Tauri (real core) and in a browser (demo mode).
   ============================================================ */

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const app = $('#app');

const TAURI = window.__TAURI__;
const invoke = TAURI && TAURI.core ? TAURI.core.invoke : null;
const tauriWin = TAURI && TAURI.window ? TAURI.window.getCurrentWindow() : null;
const DEMO = !invoke;

const DEFAULT_SETTINGS = {
  theme: 'black',
  accent: '#ffffff',
  port: 20808,
  dns: 'system',
  mode: 'rules',
  tun: false,
  systemProxy: true,
  killSwitch: false,
  killSwitchExit: false,
  killSwitchApps: [],
  autostart: false,
  autoConnect: false,
  minimizeToTray: true,
  ipv6: true,
  adblock: true,
  bypassRu: false,
  animations: true,
  compact: false,
  glass: true,
  lastServer: null,
  subscriptions: []
};

const MODE_HINTS = {
  rules: 'Через VPN идут <b>только добавленные сайты и приложения</b>, остальное — напрямую. Выбирай профили и правила ниже.',
  direct: 'Весь трафик идёт <b>напрямую</b>. VPN подключён, но правила не применяются.'
};

const TRUSTED_ACCENTS = new Set(['#ffffff', '#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#a855f7', '#14b8a6', '#141519']);
function isTrustedAccent(v){
  return TRUSTED_ACCENTS.has(String(v || '').toLowerCase()) || /^#[0-9a-f]{6}$/i.test(String(v || ''));
}

let S = {
  settings: { ...DEFAULT_SETTINGS },
  servers: [],
  rules: [],
  connection: { state: 'off', serverId: null, since: null, down: 0, up: 0, error: null },
  coreVersion: '',
  dataDir: '',
  running: false
};

// Set by a GitHub release build: the updater plugin is configured in the app
// and points at https://github.com/<owner>/sidestep/releases.
const UPDATER_URL = 'https://github.com/s1de42/sidestep/releases/latest';
const UPDATER_LABEL = 'GitHub · s1de42/sidestep';
const UPDATES_ENABLED = UPDATER_URL.indexOf('OWNER') === -1;

let selectedId = null;
let sortMode = 'ping'; // 'ping' | 'order' | 'fav'
let query = '';
let lastState = 'off';
let lastErrorShown = '';
let prevTraffic = { down: 0, up: 0, at: 0 };
let speeds = { down: 0, up: 0 };
let chartHistory = new Array(34).fill(0);
let polling = false;
let busy = false;
let bgRunning = false;
let trafficChannel = null;

/* ---------------- helpers ---------------- */
function clone(x){ return JSON.parse(JSON.stringify(x)); }
function sleep(ms){ return new Promise(r => setTimeout(r, ms)); }
function esc(v){
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function errText(e){
  if (!e) return 'Неизвестная ошибка';
  if (typeof e === 'string') return e;
  if (e.message) return e.message;
  try { return JSON.stringify(e); } catch (_) { return String(e); }
}
function toast(msg){
  $('#toastText').textContent = msg;
  $('#toast').classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => $('#toast').classList.remove('show'), 2600);
}
function fmtTime(s){
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
  return h ? h + ':' + mm + ':' + ss : mm + ':' + ss;
}

/* ---------------- flags ---------------- */
const FLAG_RE = /[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/;
const FLAG_RE_G = /[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g;

const NAME_TO_CODE = {
  'нидерланды': 'NL', 'нидерланд': 'NL', 'netherlands': 'NL', 'holland': 'NL',
  'германия': 'DE', 'germany': 'DE', 'deutschland': 'DE',
  'великобритания': 'GB', 'британия': 'GB', 'united kingdom': 'GB', 'england': 'GB',
  'сша': 'US', 'usa': 'US', 'united states': 'US', 'америка': 'US',
  'канада': 'CA', 'canada': 'CA',
  'франция': 'FR', 'france': 'FR',
  'италия': 'IT', 'italy': 'IT',
  'испания': 'ES', 'spain': 'ES',
  'швейцария': 'CH', 'switzerland': 'CH',
  'швеция': 'SE', 'sweden': 'SE',
  'норвегия': 'NO', 'norway': 'NO',
  'финляндия': 'FI', 'finland': 'FI',
  'дания': 'DK', 'denmark': 'DK',
  'польша': 'PL', 'poland': 'PL',
  'турция': 'TR', 'turkey': 'TR', 'türkiye': 'TR',
  'япония': 'JP', 'japan': 'JP',
  'сингапур': 'SG', 'singapore': 'SG',
  'гонконг': 'HK', 'hong kong': 'HK',
  'корея': 'KR', 'korea': 'KR',
  'китай': 'CN', 'china': 'CN',
  'индия': 'IN', 'india': 'IN',
  'австралия': 'AU', 'australia': 'AU',
  'бразилия': 'BR', 'brazil': 'BR',
  'аргентина': 'AR', 'argentina': 'AR',
  'мексика': 'MX', 'mexico': 'MX',
  'израиль': 'IL', 'israel': 'IL',
  'оаэ': 'AE', 'emirates': 'AE', 'dubai': 'AE',
  'казахстан': 'KZ', 'kazakhstan': 'KZ',
  'украина': 'UA', 'ukraine': 'UA',
  'беларусь': 'BY', 'belarus': 'BY',
  'молдова': 'MD', 'moldova': 'MD',
  'румыния': 'RO', 'romania': 'RO',
  'болгария': 'BG', 'bulgaria': 'BG',
  'чехия': 'CZ', 'czech': 'CZ',
  'австрия': 'AT', 'austria': 'AT',
  'бельгия': 'BE', 'belgium': 'BE',
  'португалия': 'PT', 'portugal': 'PT',
  'греция': 'GR', 'greece': 'GR',
  'ирландия': 'IE', 'ireland': 'IE',
  'исландия': 'IS', 'iceland': 'IS',
  'эстония': 'EE', 'estonia': 'EE',
  'латвия': 'LV', 'latvia': 'LV',
  'литва': 'LT', 'lithuania': 'LT',
  'сербия': 'RS', 'serbia': 'RS',
  'хорватия': 'HR', 'croatia': 'HR',
  'словения': 'SI', 'slovenia': 'SI',
  'словакия': 'SK', 'slovakia': 'SK',
  'венгрия': 'HU', 'hungary': 'HU',
  'армения': 'AM', 'armenia': 'AM',
  'грузия': 'GE', 'georgia': 'GE',
  'азербайджан': 'AZ', 'azerbaijan': 'AZ',
  'узбекистан': 'UZ', 'uzbekistan': 'UZ',
  'киргизия': 'KG', 'kyrgyzstan': 'KG',
  'таджикистан': 'TJ', 'tajikistan': 'TJ',
  'монголия': 'MN', 'mongolia': 'MN',
  'таиланд': 'TH', 'thailand': 'TH',
  'вьетнам': 'VN', 'vietnam': 'VN',
  'малайзия': 'MY', 'malaysia': 'MY',
  'индонезия': 'ID', 'indonesia': 'ID',
  'филиппины': 'PH', 'philippines': 'PH',
  'пакистан': 'PK', 'pakistan': 'PK',
  'бангладеш': 'BD', 'bangladesh': 'BD',
  'шри-ланка': 'LK', 'sri lanka': 'LK',
  'непал': 'NP', 'nepal': 'NP',
  'юар': 'ZA', 'south africa': 'ZA',
  'египет': 'EG', 'egypt': 'EG',
  'нигерия': 'NG', 'nigeria': 'NG',
  'кения': 'KE', 'kenya': 'KE',
  'марокко': 'MA', 'morocco': 'MA',
  'тунис': 'TN', 'tunisia': 'TN',
  'алжир': 'DZ', 'algeria': 'DZ',
  'саудовская аравия': 'SA', 'saudi': 'SA',
  'катар': 'QA', 'qatar': 'QA',
  'кувейт': 'KW', 'kuwait': 'KW',
  'оман': 'OM', 'oman': 'OM',
  'иордания': 'JO', 'jordan': 'JO',
  'ливан': 'LB', 'lebanon': 'LB',
  'ирак': 'IQ', 'iraq': 'IQ',
  'иран': 'IR', 'iran': 'IR',
  'новая зеландия': 'NZ', 'new zealand': 'NZ',
  'чили': 'CL', 'chile': 'CL',
  'колумбия': 'CO', 'colombia': 'CO',
  'перу': 'PE', 'peru': 'PE',
  'венесуэла': 'VE', 'venezuela': 'VE',
  'эквадор': 'EC', 'ecuador': 'EC',
  'уругвай': 'UY', 'uruguay': 'UY',
  'парагвай': 'PY', 'paraguay': 'PY',
  'боливия': 'BO', 'bolivia': 'BO',
  'коста-рика': 'CR', 'costa rica': 'CR',
  'панама': 'PA', 'panama': 'PA',
  'куба': 'CU', 'cuba': 'CU',
  'ямайка': 'JM', 'jamaica': 'JM',
  'гаити': 'HT', 'haiti': 'HT',
  'гондурас': 'HN', 'honduras': 'HN',
  'гватемала': 'GT', 'guatemala': 'GT',
  'сальвадор': 'SV', 'salvador': 'SV',
  'никарагуа': 'NI', 'nicaragua': 'NI',
  'белиз': 'BZ', 'belize': 'BZ',
  'барбадос': 'BB', 'barbados': 'BB',
  'багамские острова': 'BS', 'bahamas': 'BS',
  'тринидад': 'TT', 'trinidad': 'TT',
  'пуэрто-рико': 'PR', 'puerto rico': 'PR',
  'бермудские острова': 'BM', 'bermuda': 'BM',
  'гренландия': 'GL', 'greenland': 'GL',
  'кипр': 'CY', 'cyprus': 'CY',
  'мальта': 'MT', 'malta': 'MT',
  'люксембург': 'LU', 'luxembourg': 'LU',
  'монако': 'MC', 'monaco': 'MC',
  'андорра': 'AD', 'andorra': 'AD',
  'лихтенштейн': 'LI', 'liechtenstein': 'LI',
  'сан-марино': 'SM', 'san marino': 'SM',
  'ватикан': 'VA', 'vatican': 'VA',
  'косово': 'XK', 'kosovo': 'XK',
  'босния и герцеговина': 'BA', 'bosnia': 'BA',
  'северная македония': 'MK', 'macedonia': 'MK',
  'черногория': 'ME', 'montenegro': 'ME',
  'албания': 'AL', 'albania': 'AL',
  'габон': 'GA', 'gabon': 'GA',
  'гана': 'GH', 'ghana': 'GH',
  'сенегал': 'SN', 'senegal': 'SN',
  'судан': 'SD', 'sudan': 'SD',
  'эфиопия': 'ET', 'ethiopia': 'ET',
  'танзания': 'TZ', 'tanzania': 'TZ',
  'уганда': 'UG', 'uganda': 'UG',
  'руанда': 'RW', 'rwanda': 'RW',
  'мозамбик': 'MZ', 'mozambique': 'MZ',
  'зимбабве': 'ZW', 'zimbabwe': 'ZW',
  'ботсвана': 'BW', 'botswana': 'BW',
  'намибия': 'NA', 'namibia': 'NA',
  'эсватини': 'SZ', 'eswatini': 'SZ',
  'лесото': 'LS', 'lesotho': 'LS',
  'маврикий': 'MU', 'mauritius': 'MU',
  'мадагаскар': 'MG', 'madagascar': 'MG',
  'сомали': 'SO', 'somalia': 'SO',
  'джибути': 'DJ', 'djibouti': 'DJ',
  'эритрея': 'ER', 'eritrea': 'ER',
  'ливия': 'LY', 'libya': 'LY',
  'чад': 'TD', 'chad': 'TD',
  'камерун': 'CM', 'cameroon': 'CM',
  'мали': 'ML', 'mali': 'ML',
  'буркина-фасо': 'BF', 'burkina': 'BF',
  'нигер': 'NE', 'niger': 'NE',
  'гвинея': 'GN', 'guinea': 'GN',
  'сьерра-леоне': 'SL', 'sierra leone': 'SL',
  'либерия': 'LR', 'liberia': 'LR',
  'того': 'TG', 'togo': 'TG',
  'бенин': 'BJ', 'benin': 'BJ',
  'конго': 'CG', 'congo': 'CG',
  'ангола': 'AO', 'angola': 'AO',
  'замбия': 'ZM', 'zambia': 'ZM',
  'малави': 'MW', 'malawi': 'MW',
  'бурунди': 'BI', 'burundi': 'BI',
  'коморы': 'KM', 'comoros': 'KM',
  'сейшелы': 'SC', 'seychelles': 'SC',
  'мальдивы': 'MV', 'maldives': 'MV',
  'бутан': 'BT', 'bhutan': 'BT',
  'мьянма': 'MM', 'myanmar': 'MM',
  'лаос': 'LA', 'laos': 'LA',
  'камбоджа': 'KH', 'cambodia': 'KH',
  'бруней': 'BN', 'brunei': 'BN',
  'фиджи': 'FJ', 'fiji': 'FJ',
  'самоа': 'WS', 'samoa': 'WS',
  'тонга': 'TO', 'tonga': 'TO',
  'вануату': 'VU', 'vanuatu': 'VU',
  'соломоновы острова': 'SB', 'solomon': 'SB',
  'кирибати': 'KI', 'kiribati': 'KI',
  'маршалловы острова': 'MH', 'marshall': 'MH',
  'микронезия': 'FM', 'micronesia': 'FM',
  'палау': 'PW', 'palau': 'PW',
  'науру': 'NR', 'nauru': 'NR',
  'тувалу': 'TV', 'tuvalu': 'TV',
  'макао': 'MO', 'macao': 'MO', 'macau': 'MO',
  'тайвань': 'TW', 'taiwan': 'TW',
  'палестина': 'PS', 'palestine': 'PS',
  'аруба': 'AW', 'aruba': 'AW',
  'каймановы острова': 'KY', 'cayman': 'KY',
  'остров мэн': 'IM', 'isle of man': 'IM',
  'джерси': 'JE', 'jersey': 'JE',
  'гернси': 'GG', 'guernsey': 'GG',
  'гибралтар': 'GI', 'gibraltar': 'GI',
  'фарерские острова': 'FO', 'faroe': 'FO',
  'свальбард': 'SJ', 'svalbard': 'SJ',
  'реюньон': 'RE', 'reunion': 'RE',
  'мартиника': 'MQ', 'martinique': 'MQ',
  'гваделупа': 'GP', 'guadeloupe': 'GP',
  'новая каледония': 'NC', 'new caledonia': 'NC',
  'французская полинезия': 'PF', 'french polynesia': 'PF',
  'гуам': 'GU', 'guam': 'GU',
  'россия': 'RU', 'russia': 'RU', 'москва': 'RU',
  'авто': 'EU'
};

const CODES = new Set(('AD AE AF AG AI AL AM AO AR AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ES ET FI FJ FM FO FR GA GB GD GE GH GL GM GN GP GQ GR GT GU GW HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MK ML MM MN MO MQ MR MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK PL PR PS PT PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VE VG VN VU WS YE ZA ZM ZW').split(' '));

function codeFromFlag(str){
  const m = String(str || '').match(FLAG_RE);
  if (!m) return null;
  const c = Array.from(m[0]);
  const a = c[0].codePointAt(0) - 0x1F1E6 + 65;
  const b = c[1].codePointAt(0) - 0x1F1E6 + 65;
  return String.fromCharCode(a) + String.fromCharCode(b);
}

function countryCode(s){
  if (!s) return null;
  if (s._cc !== undefined) return s._cc;
  let code = codeFromFlag(s.name) || codeFromFlag(s.country);
  if (!code){
    const hay = ((s.country || '') + ' ' + (s.name || '') + ' ' + (s.city || '')).toLowerCase();
    for (const [word, cc] of Object.entries(NAME_TO_CODE)){
      if (hay.includes(word)){ code = cc; break; }
    }
  }
  if (!code){
    const m = String(s.code || '').toUpperCase().match(/^[A-Z]{2}$/);
    if (m && CODES.has(m[0])) code = m[0];
  }
  if (!code){
    const m2 = String(s.name || '').match(/^([A-Z]{2})\b/);
    if (m2 && CODES.has(m2[1])) code = m2[1];
  }
  s._cc = code || null;
  return s._cc;
}

function flagHtml(s, cls, id){
  const code = countryCode(s);
  const idAttr = id ? ' id="' + id + '"' : '';
  if (!code) return `<span class="flag ${cls || ''} xx"${idAttr}>?</span>`;
  const lc = code.toLowerCase();
  return `<span class="flag ${cls || ''}"${idAttr}><i style="background-image:url('flags/${lc}.svg')"></i></span>`;
}

function cleanName(name){
  return String(name || '').replace(FLAG_RE_G, '').replace(/[\u2B50\u26A1\uFE0F\u25B6\uD83C-\uDBFF\uDC00-\uDFFF\u2190-\u21FF\u2300-\u23FF]/g, '').replace(/\s+/g, ' ').trim();
}

function protoShort(s){
  if (s && s._proto) return s._proto;
  const ob = (s && s.outbound) || {};
  const tls = ob.tls || {};
  let res;
  if (s.protocol === 'Hysteria2') res = 'HY2';
  else if (s.protocol === 'Shadowsocks') res = 'SS';
  else {
    let extra = '';
    if (tls.enabled) extra = tls.reality && tls.reality.enabled ? ' Reality' : ' TLS';
    res = s.protocol + extra;
  }
  if (s) s._proto = res;
  return res;
}

function ensureServerMeta(s){
  if (!s) return;
  if (s._metaLink === s.link) return;
  s._metaLink = s.link;
  s._cc = undefined;
  s._proto = undefined;
  const cc = countryCode(s) || '';
  s._cleanCountry = cleanName(s.country && s.country !== 'Сервер' ? s.country : s.name) || s.host;
  s._cleanRowName = cleanName(s.country || s.name) || s.host;
  s._cleanCity = s.city && s.city !== s.protocol ? cleanName(s.city) : '';
  s._title = s._cleanCity ? (s._cleanCountry + ', ' + s._cleanCity) : s._cleanCountry;
  const pr = protoShort(s);
  s._search = (s._cleanRowName + ' ' + s._cleanCity + ' ' + (s.code || '') + ' ' + (s.name || '') + ' ' + (s.host || '') + ' ' + (s.protocol || '') + ' ' + pr + ' ' + cc).toLowerCase();
}

function serverTitle(s){
  if (!s) return 'Сервер';
  ensureServerMeta(s);
  return s._title;
}

function currentServer(){
  return S.servers.find(s => s.id === selectedId)
      || S.servers.find(s => s.id === S.settings.lastServer)
      || S.servers[0] || null;
}

/* ---------------- API (Tauri or demo) ---------------- */
async function api(cmd, args){
  if (!DEMO) return invoke(cmd, args || {});
  return demoApi(cmd, args || {});
}

function demoServerFromLink(link, i){
  const scheme = (link.split('://')[0] || 'vless').toUpperCase();
  let host = 'example.com', port = 443, name = 'Сервер ' + (i + 1);
  const m = link.match(/@([^:/?#]+):(\d+)/);
  if (m){ host = m[1]; port = +m[2]; }
  const frag = link.split('#')[1];
  if (frag){ try { name = decodeURIComponent(frag); } catch (_) {} }
  const parts = cleanName(name).split(/[|·—]/).map(s => s.trim()).filter(Boolean);
  return {
    id: 'demo-' + Date.now() + '-' + i,
    name,
    code: '',
    country: parts[0] || cleanName(name),
    city: parts[1] || host,
    host,
    port,
    protocol: scheme === 'HY2' ? 'Hysteria2' : scheme,
    link,
    outbound: {},
    ping: 20 + Math.floor(Math.random() * 90),
    load: 0,
    favorite: false,
    c1: '', c2: '', ai: ''
  };
}

async function demoApi(cmd, a){
  switch (cmd){
    case 'get_state':
      return clone(S);
    case 'save_settings':
      S.settings = clone(a.settings);
      return clone(S.settings);
    case 'add_server': {
      const link = String(a.link || '').trim();
      if (!link) throw new Error('Пустая ссылка');
      if (/^https?:\/\//i.test(link)) throw new Error('Это подписка — используй «Импорт подписки»');
      const s = demoServerFromLink(link, S.servers.length);
      const dup = S.servers.find(x => x.link === link);
      if (dup) return clone(dup);
      S.servers.push(s);
      return clone(s);
    }
    case 'import_subscription': {
      if (!/^https?:\/\//i.test(String(a.url || '').trim())) throw new Error('Это не ссылка на подписку');
      const out = [];
      for (const name of ['🇳🇱 Нидерланды | Амстердам | VLESS', '🇩🇪 Германия | Франкфурт | Hysteria2', '🇫🇮 Финляндия | Хельсинки | VLESS']){
        const s = demoServerFromLink(`vless://demo@example.com:443#${encodeURIComponent(name)}`, S.servers.length);
        S.servers.push(s);
        out.push(clone(s));
      }
      return out;
    }
    case 'delete_server':
      S.servers = S.servers.filter(s => s.id !== a.id);
      if (S.connection.serverId === a.id) S.connection = { state: 'off', serverId: null, since: null, down: 0, up: 0, error: null };
      return null;
    case 'toggle_favorite': {
      const s = S.servers.find(x => x.id === a.id);
      if (s) s.favorite = !!a.favorite;
      return null;
    }
    case 'connect':
      await sleep(850);
      S.connection = { state: 'on', serverId: a.id, since: Date.now(), down: 0, up: 0, error: null };
      return clone(S.connection);
    case 'disconnect':
      S.connection = { state: 'off', serverId: null, since: null, down: 0, up: 0, error: null };
      return clone(S.connection);
    case 'status':
      if (S.connection.state === 'on'){
        S.connection.down += 2_000_000 + Math.floor(Math.random() * 5_000_000);
        S.connection.up += 400_000 + Math.floor(Math.random() * 1_200_000);
      }
      return clone(S.connection);
    case 'ping_server': {
      await sleep(280);
      const s = S.servers.find(x => x.id === a.id);
      const ms = 18 + Math.floor(Math.random() * 90);
      if (s) s.ping = ms;
      return ms;
    }
    case 'ping_servers': {
      await sleep(320);
      return (a.ids || []).map(id => {
        const s = S.servers.find(x => x.id === id);
        const ms = 18 + Math.floor(Math.random() * 90);
        if (s) s.ping = ms;
        return { id, ping: ms };
      });
    }
    case 'connect_fastest': {
      await sleep(750);
      const pick = S.servers[0];
      if (!pick) throw new Error('Список серверов пуст');
      pick.ping = 24;
      S.connection = { state: 'on', serverId: pick.id, since: Date.now(), down: 0, up: 0, error: null };
      return clone(S.connection);
    }
    case 'add_rule': {
      const r = {
        id: 'rule-' + Date.now() + '-' + Math.floor(Math.random() * 999),
        kind: a.kind, value: a.value, action: a.action, enabled: true, note: ''
      };
      S.rules.push(r);
      return clone(r);
    }
    case 'set_rule_enabled': {
      const r = S.rules.find(x => x.id === a.id);
      if (r) r.enabled = !!a.enabled;
      return null;
    }
    case 'open_traffic_window':
      return null;
    case 'set_compact_window':
      return null;
    case 'check_ai': {
      await sleep(1400);
      const s = a.id ? S.servers.find(x => x.id === a.id) : S.servers.find(x => x.id === S.settings.lastServer);
      const chatgpt = Math.random() > 0.15;
      const claude = Math.random() > 0.2;
      const gemini = Math.random() > 0.1;
      if (s) s.ai = (chatgpt || claude) && gemini ? 'AI+' : (chatgpt || claude) ? 'AI' : gemini ? 'Gemini' : '';
      return { chatgpt, claude, gemini };
    }
    case 'delete_rule':
      S.rules = S.rules.filter(r => r.id !== a.id);
      return null;
    case 'get_logs':
      return 'Демо-режим: интерфейс открыт в браузере, ядро sing-box не запущено.\nЗапусти SideStep.exe, чтобы проверить реальное подключение.';
    case 'check_update':
      return null;
    case 'install_update':
      throw new Error('Демо-режим: установка недоступна');
    default:
      throw new Error('Неизвестная команда: ' + cmd);
  }
}

/* ---------------- navigation ---------------- */
function syncTopNavGlider(){
  const nav = $('#topNav');
  const glider = $('#topNavGlider');
  if (!nav || !glider) return;
  const active = $('.nav-btn.active', nav);
  if (!active){ glider.style.opacity = '0'; return; }
  glider.style.opacity = '1';
  glider.style.width = active.offsetWidth + 'px';
  glider.style.transform = `translate3d(${active.offsetLeft}px, 0, 0)`;
}

function syncTopHud(){
  const modeEl = $('#topHudMode');
  const valEl = $('#topHudVal');
  if (modeEl){
    const m = S.settings && S.settings.tun ? 'TUN' : 'PROXY';
    if (modeEl.textContent !== m) modeEl.textContent = m;
  }
  if (!valEl) return;
  const st = (S.connection && S.connection.state) || 'off';
  let txt = 'STANDBY';
  if (st === 'connecting') txt = 'HANDSHAKE…';
  else if (st === 'error') txt = 'FAULT';
  else if (st === 'on'){
    txt = `↓${speeds.down.toFixed(1)} ↑${speeds.up.toFixed(1)} Мб/с`;
  }
  if (valEl.textContent !== txt) valEl.textContent = txt;
}

function go(page){
  $$('.nav-btn[data-page]').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + page));
  $('.content').scrollTop = 0;
  hideTip();
  syncTopNavGlider();
}
$$('.nav-btn[data-page]').forEach(b => b.addEventListener('click', () => go(b.dataset.page)));
$$('[data-goto]').forEach(b => b.addEventListener('click', () => go(b.dataset.goto)));
$('#topHud')?.addEventListener('click', () => {
  const onConnect = $('#page-connect')?.classList.contains('active');
  if (!onConnect) go('connect');
  else openTraffic();
});
window.addEventListener('keydown', (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key === '1'){ e.preventDefault(); go('connect'); }
  else if (e.key === '2'){ e.preventDefault(); go('rules'); }
  else if (e.key === '3'){ e.preventDefault(); go('settings'); }
});
if (window.ResizeObserver && $('#topNav')){
  new ResizeObserver(() => syncTopNavGlider()).observe($('#topNav'));
}
requestAnimationFrame(syncTopNavGlider);

/* ---------------- theme / accent ---------------- */
const mqLight = window.matchMedia('(prefers-color-scheme: light)');
let themePref = 'black';

function resolveTheme(pref){
  if (pref === 'system') return mqLight.matches ? 'light' : 'black';
  return ['black', 'dark', 'light'].includes(pref) ? pref : 'black';
}
function accentInk(hex){
  const c = String(hex || '#ffffff').replace('#', '');
  const full = c.length === 3 ? c.split('').map(x => x + x).join('') : c.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16), g = parseInt(full.slice(2, 4), 16), b = parseInt(full.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? '#000000' : '#ffffff';
}
function applyTheme(pref, persist){
  themePref = pref || 'black';
  document.documentElement.dataset.theme = resolveTheme(themePref);
  $$('#themeSeg button').forEach(b => b.classList.toggle('on', b.dataset.theme === themePref));
  if (persist){
    try { localStorage.setItem('sidestep.theme', themePref); } catch (_) {}
  }
  if (window.EyeBG) EyeBG.invalidate();
}
// Accent colours come from persisted state/bridge output and are inserted into
// a CSS custom property. Only a plain hex colour is allowed through.
function applyAccent(hex, persist){
  const color = isTrustedAccent(hex) ? hex : '#ffffff';
  document.documentElement.style.setProperty('--accent', color);
  document.documentElement.style.setProperty('--accent-ink', accentInk(color));
  $$('#swatches .swatch').forEach(sw => sw.classList.toggle('on', sw.dataset.accent.toLowerCase() === color.toLowerCase()));
  const picker = $('#accentPicker');
  if (picker && picker.value.toLowerCase() !== color.toLowerCase()) picker.value = color;
  if (persist){
    try { localStorage.setItem('sidestep.accent', color); } catch (_) {}
  }
  if (window.EyeBG) EyeBG.invalidate();
}
mqLight.addEventListener('change', () => { if (themePref === 'system') applyTheme('system', false); });

/* ---------------- settings ---------------- */
function applySettings(s){
  S.settings = { ...DEFAULT_SETTINGS, ...s };
  S.settings.killSwitchApps = Array.isArray(S.settings.killSwitchApps) ? S.settings.killSwitchApps : [];
  applyTheme(S.settings.theme, true);
  applyAccent(S.settings.accent, true);

  $$('[data-field]').forEach(el => {
    const key = el.dataset.field;
    if (!(key in S.settings)) return;
    if (el.type === 'checkbox') el.checked = !!S.settings[key];
  });

  const port = $('#setPort');
  if (port && document.activeElement !== port) port.value = S.settings.port;
  const dns = $('#setDns');
  if (dns) dns.value = S.settings.dns;

  $$('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === S.settings.mode));
  const netSeg = $('#netModeSeg');
  if (netSeg){
    const netMode = S.settings.tun ? 'tun' : 'proxy';
    netSeg.dataset.netMode = netMode;
    $$('button', netSeg).forEach(b => b.classList.toggle('on', b.dataset.net === netMode));
  }
  const mh = $('#modeHint');
  if (mh) mh.innerHTML = MODE_HINTS[S.settings.mode] || MODE_HINTS.rules;

  document.documentElement.classList.toggle('no-anim', !S.settings.animations);
  if (S.settings.animations) startBg(); else stopBg();
  document.documentElement.classList.toggle('compact', !!S.settings.compact);

  syncKillApps();

  const core = S.coreVersion || '';
  let short = core.replace(/^sing-box\s*(version\s*)?/i, '').trim();
  if (/^sing-box$/i.test(short)) short = '';
  const coreLabel = short ? 'sing-box ' + short : 'sing-box';
  const vp = $('#verPill');
  if (vp) vp.textContent = 'v0.1.10 · ' + coreLabel;
  syncTopHud();
  requestAnimationFrame(syncTopNavGlider);
  const ac = $('#aboutCore');
  if (ac) ac.textContent = 'Рабочая версия · ' + coreLabel + ' · Windows';
  const updSource = $('#updSource');
  if (updSource) updSource.textContent = UPDATER_LABEL;
}

async function saveSettings(patch, opts){
  opts = opts || {};
  if (patch.mode === 'rules' && !(('tun' in patch) ? patch.tun : S.settings.tun)){
    patch.systemProxy = true;
  }
  S.settings = { ...S.settings, ...patch };
  applySettings(S.settings);
  try {
    const saved = await api('save_settings', { settings: S.settings });
    applySettings(saved);
    if (opts.toast) toast(opts.toast);
    return saved;
  } catch (e){
    toast('Не удалось сохранить настройки: ' + errText(e));
    throw e;
  }
}

async function switchNetMode(useTun){
  if (!!S.settings.tun === !!useTun) return;
  const patch = useTun ? { tun: true, systemProxy: false } : { tun: false, systemProxy: true };
  const label = useTun ? 'Режим TUN: включено' : 'Системный прокси: включено';
  try {
    await saveSettings(patch, { toast: label });
    if (useTun && !DEMO){
      try {
        const restarting = await api('relaunch_as_admin');
        if (restarting){
          toast('Перезапуск с правами администратора…');
          return;
        }
      } catch (err){
        await saveSettings({ tun: false, systemProxy: true }).catch(() => {});
        toast(errText(err));
        return;
      }
    }
    if (S.connection.state === 'on'){
      toast('Изменение применится после переподключения');
    }
  } catch (_) {}
}

const netModeSegEl = $('#netModeSeg');
if (netModeSegEl){
  netModeSegEl.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-net]');
    if (!b) return;
    switchNetMode(b.dataset.net === 'tun');
  });
}

$$('[data-field]').forEach(el => {
  el.addEventListener('change', () => {
    const key = el.dataset.field;
    const value = el.type === 'checkbox' ? el.checked : el.value;
    if (key === 'systemProxy' && !value && S.settings.mode === 'rules'){
      el.checked = true;
      toast('В режиме «По правилам» системный прокси обязателен');
      return;
    }
    const patch = { [key]: value };
    if (key === 'tun' && value) patch.systemProxy = false;
    if (key === 'systemProxy' && value) patch.tun = false;
    const labels = {
      killSwitch: 'Kill Switch', killSwitchExit: 'Закрывать SideStep',
      tun: 'Режим TUN', autostart: 'Автозапуск',
      minimizeToTray: 'Сворачивание в трей', autoConnect: 'Автоподключение',
      systemProxy: 'Системный прокси', ipv6: 'IPv6', adblock: 'Блокировка рекламы',
      bypassRu: 'Обход РФ', animations: 'Анимации', compact: 'Компактный режим', glass: 'Прозрачность'
    };
    const name = labels[key] || key;
    const msg = value ? name + ': включено' : name + ': выключено';
    saveSettings(patch, { toast: msg }).then(async () => {
      if (key === 'tun' && value){
        try {
          const restarting = await api('relaunch_as_admin');
          if (restarting){
            toast('Перезапуск с правами администратора…');
            return;
          }
        } catch (err){
          await saveSettings({ tun: false, systemProxy: true }).catch(() => {});
          toast(errText(err));
          return;
        }
      }
      if ((key === 'tun' || key === 'systemProxy' || key === 'killSwitch') && S.connection.state === 'on'){
        toast('Изменение применится после переподключения');
      }
    }).catch(() => {});
  });
});

$('#setPort').addEventListener('change', (e) => {
  const n = Number(e.target.value);
  if (!Number.isInteger(n) || n < 1024 || n > 65535){
    toast('Порт должен быть от 1024 до 65535');
    e.target.value = S.settings.port;
    return;
  }
  saveSettings({ port: n }, { toast: 'Порт сохранён' }).then(() => {
    if (S.connection.state === 'on') toast('Переподключись, чтобы использовать новый порт');
  }).catch(() => {});
});

$('#setDns').addEventListener('change', (e) => {
  saveSettings({ dns: e.target.value }, { toast: 'DNS обновлён' }).catch(() => {});
});

$('#themeSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-theme]');
  if (!b) return;
  if (b.dataset.theme === 'light' && S.settings.accent === '#ffffff'){
    saveSettings({ theme: 'light', accent: '#141519' }, { toast: 'Тема: светлая' }).catch(() => {});
    return;
  }
  if (b.dataset.theme !== 'light' && S.settings.accent === '#141519'){
    saveSettings({ theme: b.dataset.theme, accent: '#ffffff' }, { toast: 'Тема: ' + b.textContent.trim() }).catch(() => {});
    return;
  }
  applyTheme(b.dataset.theme, true);
  saveSettings({ theme: b.dataset.theme }, { toast: 'Тема: ' + b.textContent.trim() }).catch(() => {});
});

$('#swatches').addEventListener('click', (e) => {
  const sw = e.target.closest('.swatch');
  if (!sw) return;
  applyAccent(sw.dataset.accent, true);
  saveSettings({ accent: sw.dataset.accent }, { toast: 'Акцентный цвет обновлён' }).catch(() => {});
});

$('#accentPicker').addEventListener('input', (e) => {
  applyAccent(e.target.value, true);
});
$('#accentPicker').addEventListener('change', (e) => {
  saveSettings({ accent: e.target.value }, { toast: 'Акцентный цвет: ' + e.target.value }).catch(() => {});
});

$('#checkUpdates').addEventListener('click', async () => {
  const btn = $('#checkUpdates');
  btn.disabled = true;
  btn.textContent = 'Проверяем…';
  try {
    if (!UPDATES_ENABLED || DEMO){
      await sleep(800);
      const short = (S.coreVersion || 'sing-box').replace(/^sing-box\s*(version\s*)?/i, '').trim() || 'sing-box';
      toast('SideStep 0.1.10 · sing-box ' + short + ' — актуально');
      return;
    }
    const version = await api('check_update');
    if (!version){
      toast('У тебя последняя версия — обновлений нет');
      return;
    }
    openUpdater(version);
  } catch (e){
    toast('Не удалось проверить обновления: ' + errText(e));
  } finally {
    btn.disabled = false;
    btn.textContent = 'Проверить';
  }
});

let pendingVersion = null;

function openUpdater(version){
  pendingVersion = version;
  $('#updVersion').textContent = 'v' + version;
  $('#updCurrent').textContent = 'v0.1.10';
  $('#updNotes').textContent = 'Скачается новая версия с GitHub, установится и SideStep перезапустится. Твои серверы, правила и настройки сохранятся.';
  openModal('updateModal');
}

$('#updInstall').addEventListener('click', async () => {
  const btn = $('#updInstall');
  btn.disabled = true;
  $('#updNotes').textContent = 'Скачиваем и устанавливаем…';
  try {
    await api('install_update');
  } catch (e){
    $('#updNotes').textContent = 'Ошибка: ' + errText(e);
    btn.disabled = false;
  }
});

  $$('#modeSeg button').forEach(b => b.addEventListener('click', () => {
    const patch = { mode: b.dataset.mode };
    if (b.dataset.mode === 'rules' && !S.settings.tun) patch.systemProxy = true;
    saveSettings(patch, { toast: 'Режим: ' + b.textContent.trim() }).then(() => {
      if (S.connection.state === 'on') toast('Правила применятся после переподключения');
    }).catch(() => {});
  }));

/* ---------------- connection ---------------- */
let lastConnServerId = null;
let lastConnRendered = false;
function renderConnection(conn){
  S.connection = conn || { state: 'off' };
  const st = S.connection.state || 'off';
  const changed = st !== lastState;
  const curId = S.connection.serverId || selectedId || null;
  const srvChanged = curId !== lastConnServerId;
  lastState = st;
  lastConnServerId = curId;

  if ((st === 'on' || st === 'connecting') && S.connection.serverId){
    if (selectedId !== S.connection.serverId){
      selectedId = S.connection.serverId;
      S.settings.lastServer = S.connection.serverId;
    }
  }

  app.dataset.state = st === 'error' ? 'off' : st;
  if (window.EyeBG) EyeBG.setState(st);

  const pill = $('#statusPill');
  const txt = $('#statusText');
  pill.classList.remove('on', 'busy');
  const btn = $('#connectBtn');

  const connSrv = S.servers.find(s => s.id === S.connection.serverId) || currentServer();
  if (window.asciiTerm){
    asciiTerm.render(st, {
      title: connSrv ? serverTitle(connSrv) : '',
      error: st === 'error' ? (S.connection.error || 'core stopped').split('\n')[0] : ''
    });
  }
  const setHero = (t) => window.heroText ? heroText('#heroState', t, changed) : ($('#heroState').textContent = t);
  if (window.heroText) heroText(txt, st === 'on' ? 'Защищено' : st === 'connecting' ? 'Подключение' : st === 'error' ? 'Ошибка' : 'Не подключено', changed);

  if (st === 'on'){
    pill.classList.add('on');
    if (!window.heroText) txt.textContent = 'Защищено';
    btn.textContent = 'Отключить';
    btn.classList.remove('primary');
    const srv = S.servers.find(s => s.id === S.connection.serverId) || currentServer();
    setHero(srv ? serverTitle(srv) : 'Защищено');
    $('#heroSub').textContent = srv
      ? 'Трафик шифруется · ' + protoShort(srv) + ' · IP скрыт'
      : 'Трафик шифруется, IP скрыт.';
    if (changed){
      prevTraffic = { down: 0, up: 0, at: 0 };
      chartHistory = new Array(34).fill(0);
      lastErrorShown = '';
    }
  } else if (st === 'connecting'){
    pill.classList.add('busy');
    if (!window.heroText) txt.textContent = 'Подключение';
    btn.textContent = 'Отмена';
    btn.classList.remove('primary');
    const srv = S.servers.find(s => s.id === S.connection.serverId) || currentServer();
    setHero('Подключение…');
    $('#heroSub').textContent = srv
      ? 'Устанавливаем туннель до ' + serverTitle(srv)
      : 'Устанавливаем защищённый туннель…';
    if (changed){
      speeds = { down: 0, up: 0 };
      prevTraffic = { down: 0, up: 0, at: 0 };
      lastErrorShown = '';
    }
  } else if (st === 'error'){
    if (!window.heroText) txt.textContent = 'Ошибка';
    btn.textContent = 'Подключить';
    btn.classList.add('primary');
    setHero('Не удалось подключиться');
    const first = (S.connection.error || 'Ядро остановилось').split('\n')[0];
    $('#heroSub').textContent = first;
    resetTraffic();
    if (S.connection.error && S.connection.error !== lastErrorShown){
      lastErrorShown = S.connection.error;
      showLogs('Ошибка подключения');
    }
  } else {
    if (!window.heroText) txt.textContent = 'Не подключено';
    btn.textContent = 'Подключить';
    btn.classList.add('primary');
    const srv = currentServer();
    setHero(srv ? 'Готово к подключению' : 'Нет сервера');
    $('#heroSub').textContent = srv
      ? 'Выбран: ' + serverTitle(srv) + ' · ' + protoShort(srv)
      : 'Сначала добавь сервер — вставь ссылку или подписку';
    resetTraffic();
  }
  if (changed || srvChanged || !lastConnRendered){
    lastConnRendered = true;
    updateHeroServer();
    renderServers();
  }
  sendTrafficState();
  syncTopHud();
}

let trafficZeroed = false;
const downRef = { v: '' }, upRef = { v: '' };

function setStatHtml(id, html, prevRef){
  if (prevRef.v === html) return;
  prevRef.v = html;
  const el = $(id);
  if (el) el.innerHTML = html;
}

function resetTraffic(){
  speeds = { down: 0, up: 0 };
  prevTraffic = { down: 0, up: 0, at: 0 };
  if (trafficZeroed) return;
  trafficZeroed = true;
  chartHistory = new Array(34).fill(0);
  setStatHtml('#statDown', '0.0<small>Мбит/с</small>', downRef);
  setStatHtml('#statUp', '0.0<small>Мбит/с</small>', upRef);
  const stEl = $('#statTime');
  if (stEl && stEl.textContent !== '00:00') stEl.textContent = '00:00';
  drawSpark();
}

function updateTraffic(conn){
  const now = Date.now();
  if (conn.state !== 'on'){
    resetTraffic();
    return;
  }
  trafficZeroed = false;
  if (prevTraffic.at && conn.down >= prevTraffic.down && conn.up >= prevTraffic.up){
    const dt = Math.max(0.25, (now - prevTraffic.at) / 1000);
    speeds.down = (conn.down - prevTraffic.down) * 8 / 1e6 / dt;
    speeds.up = (conn.up - prevTraffic.up) * 8 / 1e6 / dt;
  } else {
    speeds = { down: 0, up: 0 };
  }
  prevTraffic = { down: conn.down, up: conn.up, at: now };
  setStatHtml('#statDown', speeds.down.toFixed(1) + '<small>Мбит/с</small>', downRef);
  setStatHtml('#statUp', speeds.up.toFixed(1) + '<small>Мбит/с</small>', upRef);
  chartHistory.push(Math.max(0, speeds.down));
  chartHistory.shift();
  if (!document.hidden){
    drawSpark();
    if (window.asciiTerm) asciiTerm.traffic(speeds.down, chartHistory);
    syncTopHud();
  }
}

function drawSpark(){
  const W = 260, H = 46, pad = 4;
  const max = Math.max(5, ...chartHistory);
  const step = W / (chartHistory.length - 1);
  const pts = chartHistory.map((v, i) => [i * step, H - pad - (v / max) * (H - pad * 2)]);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
  const ln = $('#netLine'), ar = $('#netArea');
  const hasData = chartHistory.some(v => v > 0.01);
  if (ln){ ln.setAttribute('d', hasData ? line : 'M0,' + (H - 4) + ' L' + W + ',' + (H - 4)); ln.style.opacity = hasData ? '1' : '.2'; }
  if (ar){ ar.setAttribute('d', line + ' L' + W + ',' + H + ' L0,' + H + ' Z'); ar.style.opacity = hasData ? '1' : '0'; }
}

async function doConnect(id){
  if (busy) return;
  busy = true;
  S.connection = { ...S.connection, state: 'connecting', serverId: id, error: null };
  renderConnection(S.connection);
  try {
    const conn = await api('connect', { id });
    const finalId = conn.serverId || id;
    if (finalId !== id) selectedId = finalId;
    renderConnection(conn);
    const connectedSrv = S.servers.find(s => s.id === finalId);
    toast('Подключено: ' + serverTitle(connectedSrv));
    setTimeout(async () => {
      if (S.connection.state !== 'on' || S.connection.serverId !== finalId) return;
      const ms = await pingServer(finalId, true);
      if (ms == null && S.connection.state === 'on' && S.connection.serverId === finalId){
        toast('Туннель поднят, но сервер не отвечает — нажми «Авто» или выбери другой');
      }
    }, 600);
  } catch (e){
    const msg = errText(e);
    S.connection = { state: 'error', serverId: id, since: null, down: 0, up: 0, error: msg };
    renderConnection(S.connection);
    toast('Не удалось подключиться');
  } finally {
    busy = false;
  }
}

async function doDisconnect(){
  if (busy) return;
  busy = true;
  try {
    const conn = await api('disconnect');
    renderConnection(conn);
    toast('Соединение закрыто');
  } catch (e){
    toast('Не удалось отключиться: ' + errText(e));
  } finally {
    busy = false;
  }
}

function toggleConnection(){
  const st = S.connection.state;
  if (st === 'connecting' || busy) return;
  if (st === 'on'){ doDisconnect(); return; }
  if (!S.servers.length){
    openModal('serverModal');
    toast('Сначала добавь сервер');
    return;
  }
  doConnect(currentServer().id);
}

$('#connectBtn').addEventListener('click', toggleConnection);

async function checkAI(){
  const s = currentServer();
  if (!s){ openModal('serverModal'); return; }
  const btn = $('#aiBtn');
  if (btn){ btn.disabled = true; btn.textContent = 'ИИ…'; }
  const el = $('#quickPing');
  if (el){ el.textContent = 'проверяем ИИ…'; el.style.color = 'var(--dim)'; }
  try {
    const r = await api('check_ai', { id: s.id });
    const label = (r.chatgpt || r.claude) && r.gemini ? 'AI+' : (r.chatgpt || r.claude) ? 'AI' : r.gemini ? 'Gemini' : '';
    s.ai = label;
    renderServers();
    updateHeroServer();
    if (el){
      el.textContent = label ? 'ИИ: ' + label : 'ИИ: нет доступа';
      el.style.color = label ? 'var(--ok)' : 'var(--bad)';
    }
    toast(label ? 'Сервер работает с ИИ: ' + label : 'Claude и Gemini недоступны через этот сервер');  } catch (e){
    toast('Не удалось проверить ИИ: ' + errText(e));
  } finally {
    if (btn){ btn.disabled = false; btn.textContent = 'ИИ'; }
  }
}
$('#aiBtn').addEventListener('click', checkAI);

$('#pingBtn').addEventListener('click', async (e) => {
  const s = currentServer();
  if (!s){ openModal('serverModal'); return; }
  const btn = e.currentTarget;
  btn.disabled = true;
  $('#quickPing').textContent = 'проверяем…';
  $('#quickPing').style.color = 'var(--dim)';
  const ms = await pingServer(s.id, true);
  btn.disabled = false;
  const el = $('#quickPing');
  if (ms != null){
    el.textContent = 'пинг ' + ms + ' мс';
    el.style.color = ms < 50 ? 'var(--ok)' : ms < 100 ? 'var(--warn)' : 'var(--bad)';
    toast('Пинг: ' + ms + ' мс');
  } else {
    el.textContent = 'нет ответа';
    el.style.color = 'var(--bad)';
  }
});

let pollTicks = 0;
async function poll(){
  if (polling) return;
  pollTicks++;
  if (document.hidden){
    if (S.connection.state !== 'on' || (pollTicks % 3) !== 0) return;
  }
  polling = true;
  try {
    const conn = await api('status');
    updateTraffic(conn);
    renderConnection(conn);
    if (!document.hidden && conn.state === 'on' && conn.since){
      const tStr = fmtTime((Date.now() - conn.since) / 1000);
      const stEl = $('#statTime');
      if (stEl && stEl.textContent !== tStr) stEl.textContent = tStr;
    }
  } catch (_) {
    /* core not ready or app closing — keep last state */
  } finally {
    polling = false;
  }
}

/* ---------------- traffic window ---------------- */
let trafficOpened = false;
function trafficPayload(){
  const activeSrv = S.servers.find(s => s.id === (S.connection.serverId || selectedId));
  return {
    connection: S.connection,
    servers: activeSrv ? [{ id: activeSrv.id, name: cleanName(activeSrv.name), country: cleanName(activeSrv.country), code: countryCode(activeSrv) || '', host: activeSrv.host, port: activeSrv.port, protocol: protoShort(activeSrv), ping: activeSrv.ping }] : []
  };
}
function sendTrafficState(){
  if (!trafficChannel || !trafficOpened) return;
  try { trafficChannel.postMessage(trafficPayload()); } catch (_) {}
}

async function openTraffic(){
  trafficOpened = true;
  if (DEMO){ window.open('traffic.html', 'sidestep-traffic', 'width=820,height=660'); return; }
  try {
    await api('open_traffic_window');
    setTimeout(sendTrafficState, 300);
  } catch (e){
    toast('Не удалось открыть окно трафика: ' + errText(e));
  }
}
$('#openTraffic')?.addEventListener('click', openTraffic);
$('#openTraffic2')?.addEventListener('click', openTraffic);
trafficChannel = new BroadcastChannel('sidestep-traffic');

/* ---------------- servers ---------------- */
let srvLimit = 100;
const srvSearchEl = $('#srvSearch');
if (srvSearchEl){
  srvSearchEl.addEventListener('input', (e) => {
    query = e.target.value || '';
    srvLimit = 100;
    renderServers();
  });
}
function filteredServers(){
  const q = query.trim().toLowerCase();
  const items = [];
  for (let i = 0; i < S.servers.length; i++){
    const s = S.servers[i];
    if (sortMode === 'fav' && !s.favorite) continue;
    ensureServerMeta(s);
    if (q && !s._search.includes(q)) continue;
    items.push(s);
  }
  if (sortMode === 'ping' || sortMode === 'fav'){
    items.sort((a, b) => {
      if (a.ping == null && b.ping == null) return 0;
      if (a.ping == null) return 1;
      if (b.ping == null) return -1;
      return a.ping - b.ping;
    });
  }
  return items;
}

function rowHtml(s, cur){
  ensureServerMeta(s);
  const live = S.connection.state === 'on' && S.connection.serverId === s.id;
  const pv = s.ping == null ? '<span class="pg" style="color:var(--dim)">—</span>'
    : `<span class="pg ${s.ping < 80 ? 'g' : s.ping < 180 ? 'y' : 'r'}">${s.ping} мс</span>`;
  const name = s._cleanRowName;
  return `<div class="tbl-row ${cur && s.id === cur.id ? 'sel' : ''}" data-id="${esc(s.id)}" role="button" tabindex="0" title="Подключиться: ${esc(s._title)}">
    ${flagHtml(s)}
    <span class="nm"><b>${esc(name)}${s.ai ? ' <span class="ai-badge">' + esc(s.ai) + '</span>' : ''}${s.favorite ? ' <span style="color:var(--warn);font-size:9px">★</span>' : ''}${live ? '<span class="live"></span>' : ''}</b><em>${esc(s._cleanCity) || esc(s.host)} · ${esc(s.host)}:${s.port}</em></span>
    <span class="pr">${esc(s._proto)}</span>
    ${pv}
    <span class="st ${s.favorite ? 'on' : ''}" data-fav="${esc(s.id)}" title="${s.favorite ? 'Убрать из избранного' : 'В избранное'}">★</span>
    <span class="tools"><button class="del" data-del="${esc(s.id)}" title="Удалить">×</button></span>
  </div>`;
}

function emptyHtml(){
  return `<div class="empty" style="margin:12px">
    <b>Пока нет серверов</b>
    <p>Добавь ссылку vless://, hysteria2://, vmess://, trojan:// или ss:// — или импортируй подписку.</p>
    <button class="btn primary" data-add-server>Добавить сервер</button>
  </div>`;
}

function renderServers(){
  const items = filteredServers();
  const cur = currentServer();
  let html;
  if (!S.servers.length){
    html = emptyHtml();
  } else if (!items.length){
    html = sortMode === 'fav' && !query.trim()
      ? '<div style="padding:22px;text-align:center;color:var(--dim);font-size:12px">Нет избранных серверов — нажми ★ у нужного сервера</div>'
      : '<div style="padding:22px;text-align:center;color:var(--dim);font-size:12px">Ничего не найдено</div>';
  } else {
    const shown = items.slice(0, srvLimit);
    html = shown.map(s => rowHtml(s, cur)).join('');
    if (items.length > shown.length){
      html += `<div style="padding:10px;text-align:center"><button class="btn sm" data-more-servers>Показать ещё (осталось ${items.length - shown.length})</button></div>`;
    }
  }
  const list = $('#srvList');
  if (list) list.innerHTML = html;
}

function plural(n, one, few, many){
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function updateHeroServer(){
  const s = currentServer();
  const holder = $('#scFlag');
  if (!s){
    if (holder) holder.outerHTML = '<span class="flag big xx" id="scFlag">—</span>';
    $('#scName').textContent = 'Нет сервера';
    $('#scCity').textContent = 'Добавь ссылку в разделе «Серверы»';
    $('#quickPing').textContent = '';
    return;
  }
  if (holder){
    const tmp = document.createElement('div');
    tmp.innerHTML = flagHtml(s, 'big', 'scFlag');
    holder.replaceWith(tmp.firstElementChild);
  }
  $('#scName').textContent = cleanName(s.country || s.name) || s.host;
  $('#scCity').textContent = protoShort(s)
    + (s.city && s.city !== s.protocol ? ' · ' + cleanName(s.city) : '')
    + (s.ai ? ' · ИИ: ' + s.ai : '');
  const qp = $('#quickPing');
  qp.textContent = s.ping == null ? '' : 'пинг ' + s.ping + ' мс';
}

function selectServer(id, notify, connectNow){
  if (!S.servers.some(s => s.id === id)) return;
  selectedId = id;
  renderServers();
  updateHeroServer();
  if (S.settings.lastServer !== id){
    S.settings.lastServer = id;
    api('save_settings', { settings: S.settings }).catch(() => {});
  }
  if (notify) toast('Сервер: ' + serverTitle(currentServer()));
  if (connectNow && S.connection.state !== 'connecting' && !busy){
    if (S.connection.state === 'on' && S.connection.serverId === id){
      toast('Уже подключено: ' + serverTitle(currentServer()));
      return;
    }
    doConnect(id);
  }
}

function serverListClick(e){
  if (e.target.closest('[data-more-servers]')){ srvLimit += 150; renderServers(); return; }
  const del = e.target.closest('[data-del]');
  if (del){ e.stopPropagation(); deleteServer(del.dataset.del); return; }
  const fav = e.target.closest('[data-fav]');
  if (fav){ e.stopPropagation(); toggleFav(fav.dataset.fav); return; }
  if (e.target.closest('[data-add-server]')){ openModal('serverModal'); return; }
  const row = e.target.closest('.tbl-row');
  if (row) selectServer(row.dataset.id, false, true);
}

$('#srvList').addEventListener('click', serverListClick);

async function toggleFav(id){
  const s = S.servers.find(x => x.id === id);
  if (!s) return;
  s.favorite = !s.favorite;
  renderServers();
  try { await api('toggle_favorite', { id, favorite: s.favorite }); }
  catch (err){ toast('Не удалось сохранить избранное'); }
}

async function deleteServer(id){
  const s = S.servers.find(x => x.id === id);
  if (!s) return;
  if (!confirm('Удалить сервер «' + serverTitle(s) + '»?')) return;
  try {
    await api('delete_server', { id });
    const wasActive = S.connection.serverId === id;
    S.servers = S.servers.filter(x => x.id !== id);
    if (wasActive) S.connection = { state: 'off', serverId: null, since: null, down: 0, up: 0, error: null };
    selectedId = S.servers[0] ? S.servers[0].id : null;
    renderServers();
    renderConnection(S.connection);
    toast('Сервер удалён');
  } catch (e){
    toast('Не удалось удалить: ' + errText(e));
  }
}

async function pingServer(id, silent){
  try {
    const ms = await api('ping_server', { id });
    const s = S.servers.find(x => x.id === id);
    if (s) s.ping = ms;
    renderServers();
    updateHeroServer();
    return ms;
  } catch (e){
    const s = S.servers.find(x => x.id === id);
    if (s) s.ping = null;
    renderServers();
    updateHeroServer();
    if (!silent) toast('Сервер не ответил');
    return null;
  }
}

let pingingAll = false;
let cancelPingAll = false;

async function pingAll(silent){
  if (!S.servers.length) return;
  const btn = $('#pingAll');
  if (pingingAll){
    cancelPingAll = true;
    return;
  }
  pingingAll = true;
  cancelPingAll = false;
  const total = S.servers.length;
  if (!silent) toast('Реальная проверка ' + total + ' ' + plural(total, 'сервера', 'серверов', 'серверов') + '…');
  const byId = new Map(S.servers.map(s => [s.id, s]));
  const batchSize = 36;
  let done = 0;
  try {
    for (let i = 0; i < S.servers.length; i += batchSize){
      if (cancelPingAll) break;
      const slice = S.servers.slice(i, i + batchSize);
      if (btn) btn.textContent = `Стоп (${done}/${total})`;
      try {
        const res = await api('ping_servers', { ids: slice.map(s => s.id) });
        if (Array.isArray(res)){
          for (const r of res){
            const srv = byId.get(r.id);
            if (srv) srv.ping = r.ping == null ? null : r.ping;
          }
        }
      } catch (_){
        for (const s of slice) s.ping = null;
      }
      done = Math.min(total, i + slice.length);
      renderServers();
      updateHeroServer();
    }
    if (!silent){
      const alive = S.servers.filter(s => s.ping != null).length;
      toast(cancelPingAll
        ? `Проверка остановлена (${alive} доступно)`
        : `Готово: доступно ${alive} из ${total}`);
    }
  } finally {
    pingingAll = false;
    cancelPingAll = false;
    if (btn) btn.textContent = 'Пинг';
  }
}

async function connectFastest(){
  if (busy) return;
  if (!S.servers.length){
    openModal('serverModal');
    toast('Сначала добавь сервер');
    return;
  }
  const btn = $('#autoFastestBtn');
  busy = true;
  if (btn){ btn.disabled = true; btn.textContent = 'Авто…'; }
  S.connection = { ...S.connection, state: 'connecting', serverId: null, error: null };
  renderConnection(S.connection);
  toast('Ищем самый быстрый рабочий сервер…');
  try {
    const conn = await api('connect_fastest');
    try {
      const snap = await api('get_state');
      if (snap && Array.isArray(snap.servers)) S.servers = snap.servers;
    } catch (_) {}
    if (conn && conn.serverId) selectedId = conn.serverId;
    renderServers();
    renderConnection(conn);
    const srv = S.servers.find(s => s.id === conn.serverId);
    toast('Автоподбор: ' + serverTitle(srv) + (srv && srv.ping ? ' (' + srv.ping + ' мс)' : ''));
  } catch (e){
    S.connection = { state: 'off', serverId: selectedId, since: null, down: 0, up: 0, error: null };
    renderConnection(S.connection);
    toast(errText(e));
  } finally {
    busy = false;
    if (btn){ btn.disabled = false; btn.textContent = 'Авто'; }
  }
}

const autoFastestEl = $('#autoFastestBtn');
if (autoFastestEl) autoFastestEl.addEventListener('click', connectFastest);

const sortWrapEl = $('#sortWrap');
const sortBtnEl = $('#sortBtn');
const sortMenuEl = $('#sortMenu');
const sortLabelEl = $('#sortLabel');
const SORT_LABELS = { fav: 'Избранные', order: 'Порядок', ping: 'Пинг' };

function closeSortMenu(){
  if (!sortWrapEl) return;
  sortWrapEl.classList.remove('open');
  if (sortBtnEl) sortBtnEl.setAttribute('aria-expanded', 'false');
}

function setSortMode(mode){
  sortMode = SORT_LABELS[mode] ? mode : 'ping';
  if (sortLabelEl) sortLabelEl.textContent = 'Сортировка: ' + SORT_LABELS[sortMode];
  if (sortMenuEl){
    $$('.sort-opt', sortMenuEl).forEach(o => o.classList.toggle('on', o.dataset.sort === sortMode));
  }
  closeSortMenu();
  renderServers();
}

if (sortBtnEl){
  sortBtnEl.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = sortWrapEl.classList.toggle('open');
    sortBtnEl.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
}
if (sortMenuEl){
  sortMenuEl.addEventListener('click', (e) => {
    const opt = e.target.closest('.sort-opt[data-sort]');
    if (!opt) return;
    e.stopPropagation();
    setSortMode(opt.dataset.sort);
  });
}
document.addEventListener('click', closeSortMenu);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSortMenu(); });

$('#pingAll').addEventListener('click', () => pingAll(false));

/* ---------------- modals ---------------- */
function openModal(id){
  const el = document.getElementById(id);
  if (el) el.hidden = false;
}
function closeModal(id){
  const el = document.getElementById(id);
  if (el) el.hidden = true;
}
$$('[data-close]').forEach(b => b.addEventListener('click', () => closeModal(b.dataset.close)));
$$('.modal-back').forEach(back => {
  back.addEventListener('mousedown', (e) => { if (e.target === back) back.hidden = true; });
});

$('#addServer').addEventListener('click', () => openModal('serverModal'));
$('#importSub').addEventListener('click', () => openModal('subModal'));

$('#linkAdd').addEventListener('click', async () => {
  const input = $('#linkInput');
  const raw = input.value.trim();
  if (!raw){ toast('Вставь ссылку на сервер'); input.focus(); return; }
  if (/^https?:\/\//i.test(raw)){
    closeModal('serverModal');
    $('#subInput').value = raw.split(/\s+/)[0];
    openModal('subModal');
    toast('Похоже на подписку — импортируем');
    return;
  }
  const links = raw.split(/\s+/).map(s => s.trim()).filter(Boolean);
  const btn = $('#linkAdd');
  btn.disabled = true;
  btn.textContent = 'Добавляем…';
  let added = 0, firstError = '';
  let last = null;

  for (const link of links){
    try {
      const server = await api('add_server', { link });
      if (!S.servers.some(x => x.id === server.id)) S.servers.push(server);
      last = server;
      added++;
    } catch (e){
      if (!firstError) firstError = errText(e);
    }
  }

  btn.disabled = false;
  btn.textContent = 'Добавить';

  if (added){
    input.value = '';
    closeModal('serverModal');
    if (last) selectedId = last.id;
    renderServers();
    toast('Добавлено: ' + added + ' ' + plural(added, 'сервер', 'сервера', 'серверов'));
    if (firstError) toast('Часть ссылок пропущена: ' + firstError);
  } else {
    toast(firstError || 'Не удалось добавить сервер');
  }
});

$('#subAdd').addEventListener('click', async () => {
  const input = $('#subInput');
  const url = input.value.trim();
  if (!/^https?:\/\//i.test(url)){ toast('Вставь ссылку http:// или https://'); input.focus(); return; }
  const btn = $('#subAdd');
  btn.disabled = true;
  btn.textContent = 'Загружаем…';
  try {
    const list = await api('import_subscription', { url });
    const known = new Set(S.servers.map(s => s.id));
    for (const s of list) if (!known.has(s.id)) S.servers.push(s);
    if (!Array.isArray(S.settings.subscriptions)) S.settings.subscriptions = [];
    if (list.length && !S.settings.subscriptions.includes(url)) S.settings.subscriptions.push(url);
    input.value = '';
    closeModal('subModal');
    if (list.length && !S.settings.lastServer){
      selectedId = list[0].id;
      S.settings.lastServer = list[0].id;
    }
    renderServers();
    renderConnection(S.connection);
    toast('Импортировано: ' + list.length + ' ' + plural(list.length, 'сервер', 'сервера', 'серверов'));
    if (list.length <= 100) setTimeout(() => pingAll(true), 600);
  } catch (e){
    toast('Не удалось импортировать: ' + errText(e));
  } finally {
    btn.disabled = false;
    btn.textContent = 'Импортировать';
  }
});

const updSubsBtn = $('#updateSubs');
if (updSubsBtn){
  updSubsBtn.addEventListener('click', async () => {
    updSubsBtn.disabled = true;
    updSubsBtn.textContent = 'Обновляем…';
    try {
      const list = await api('update_subscriptions');
      S.servers = Array.isArray(list) ? list : S.servers;
      if (S.servers.length && (!selectedId || !S.servers.some(s => s.id === selectedId))){
        selectedId = S.servers[0].id;
        S.settings.lastServer = selectedId;
      }
      renderServers();
      renderConnection(S.connection);
      toast('Подписка обновлена: ' + S.servers.length + ' ' + plural(S.servers.length, 'сервер', 'сервера', 'серверов'));
      if (S.servers.length && S.servers.length <= 100) setTimeout(() => pingAll(true), 500);
    } catch (e){
      toast(errText(e));
    } finally {
      updSubsBtn.disabled = false;
      updSubsBtn.textContent = 'Обновить';
    }
  });
}

/* ---------------- rules ---------------- */
function ruleKindLabel(kind){
  return {
    domain: 'domain', domain_suffix: 'domain_suffix', ip_cidr: 'ip_cidr',
    process_name: 'process', rule_set: 'rule_set', profile: 'профиль'
  }[kind] || kind;
}

const PROFILE_LABELS = {
  ai: 'Popular AI',
  base: 'Базовый набор',
  social: 'Social Networks'
};
const PROFILE_IDS = { ai: 'profile-ai', base: 'profile-base', social: 'profile-social' };
function ruleActionChip(action){
  if (action === 'direct') return '<span class="chip direct">Напрямую</span>';
  if (action === 'block') return '<span class="chip block">Блок</span>';
  return '<span class="chip proxy">Через VPN</span>';
}

function renderRules(){
  const list = $('#ruleList');
  if (!list) return;
  if (!S.rules.length){
    list.innerHTML = '<div style="padding:16px 0;text-align:center;color:var(--dim);font-size:12px">Правил пока нет — добавь домен, IP или процесс</div>';
  } else {
    list.innerHTML = S.rules.map(r => {
      const isProfile = r.kind === 'profile';
      const title = isProfile
        ? '<b>' + esc(PROFILE_LABELS[r.value] || r.value) + '</b> <em>' + (r.value === 'ai' ? 'нейросети' : r.value === 'base' ? 'соцсети, видео, мессенджеры' : '10 категорий') + '</em>'
        : '<span class="mono">' + esc(ruleKindLabel(r.kind)) + ':' + esc(r.value) + '</span>' + (r.note ? '<em>' + esc(r.note) + '</em>' : '');
      return `
      <div class="rule-row ${isProfile ? 'profile' : ''}">
        <div class="ic"><svg viewBox="0 0 24 24">${isProfile
          ? '<path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"/>'
          : '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/>'}</svg></div>
        <div class="dom">${title}</div>
        <label class="switch"><input type="checkbox" data-rule-toggle="${esc(r.id)}" ${r.enabled ? 'checked' : ''}><span class="track"></span></label>
        ${isProfile ? '<span class="chip proxy">Через VPN</span>' : ruleActionChip(r.action)}
        ${isProfile
          ? '<span style="width:22px"></span>'
          : '<button class="del" data-rule-del="' + esc(r.id) + '" title="Удалить"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>'}
      </div>`;
    }).join('');
  }
  syncAppToggles();
  syncProfiles();
}

function syncAppToggles(){
  $$('[data-app]').forEach(cb => {
    const rule = S.rules.find(r =>
      r.kind === 'process_name' &&
      String(r.value).toLowerCase() === cb.dataset.app.toLowerCase() &&
      r.action === cb.dataset.action);
    cb.checked = !!(rule && rule.enabled);
  });
}

function syncProfiles(){
  $$('[data-profile]').forEach(cb => {
    const rule = S.rules.find(r => r.kind === 'profile' && r.value === cb.dataset.profile);
    cb.checked = !!(rule && rule.enabled);
  });
}

$$('[data-profile]').forEach(cb => {
  cb.addEventListener('change', async () => {
    const id = cb.dataset.profile;
    const existing = S.rules.find(r => r.kind === 'profile' && r.value === id);
    try {
      if (cb.checked){
        if (!existing){
          const rule = await api('add_rule', { kind: 'profile', value: id, action: 'proxy' });
          if (!S.rules.some(r => r.id === rule.id)) S.rules.push(rule);
        } else if (!existing.enabled){
          existing.enabled = true;
          await api('set_rule_enabled', { id: existing.id, enabled: true });
        }
        toast('Профиль включён: ' + (PROFILE_LABELS[id] || id));
      } else if (existing){
        await api('delete_rule', { id: existing.id });
        S.rules = S.rules.filter(r => r.id !== existing.id);
        toast('Профиль выключен: ' + (PROFILE_LABELS[id] || id));
      }
      renderRules();
      syncProfiles();
      if (S.connection.state === 'on') toast('Правила применятся после переподключения');
    } catch (e){
      cb.checked = !cb.checked;
      toast('Не удалось сохранить профиль');
    }
  });
});

$('#ruleList').addEventListener('change', async (e) => {
  const cb = e.target.closest('[data-rule-toggle]');
  if (!cb) return;
  const r = S.rules.find(x => x.id === cb.dataset.ruleToggle);
  if (!r) return;
  r.enabled = cb.checked;
  try { await api('set_rule_enabled', { id: r.id, enabled: r.enabled }); }
  catch (err){ toast('Не удалось сохранить правило'); }
  toast(cb.checked ? 'Правило включено' : 'Правило выключено');
});

$('#ruleList').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-rule-del]');
  if (!del) return;
  const id = del.dataset.ruleDel;
  const rule = S.rules.find(r => r.id === id);
  if (rule && rule.kind === 'profile') return;
  try {
    await api('delete_rule', { id });
    S.rules = S.rules.filter(r => r.id !== id);
    renderRules();
    toast('Правило удалено');
  } catch (err){
    toast('Не удалось удалить правило');
  }
});

function rulePlaceholder(kind){
  return kind === 'process_name'
    ? 'например, chrome.exe'
    : kind === 'ip_cidr'
      ? 'например, 10.0.0.0/8'
      : kind === 'rule_set'
        ? 'например, geosite-category-ru'
        : 'например, youtube.com';
}

function openRuleModal(kind){
  $('#ruleKind').value = kind || 'domain_suffix';
  $('#ruleAction').value = 'proxy';
  $('#ruleValue').value = '';
  $('#ruleValue').placeholder = rulePlaceholder(kind || 'domain_suffix');
  openModal('ruleModal');
  setTimeout(() => $('#ruleValue').focus(), 60);
}

$('#ruleKind').addEventListener('change', (e) => {
  $('#ruleValue').placeholder = rulePlaceholder(e.target.value);
});

$('#addRule').addEventListener('click', () => openRuleModal('domain_suffix'));
$('#addAppRule').addEventListener('click', () => openRuleModal('process_name'));

$('#ruleSave').addEventListener('click', async () => {
  const kind = $('#ruleKind').value;
  const value = $('#ruleValue').value.trim();
  const action = $('#ruleAction').value;
  if (!value){ toast('Укажи значение правила'); return; }
  try {
    const rule = await api('add_rule', { kind, value, action });
    if (!S.rules.some(r => r.id === rule.id)) S.rules.push(rule);
    renderRules();
    closeModal('ruleModal');
    toast('Правило добавлено');
    if (S.connection.state === 'on') toast('Правило применится после переподключения');
  } catch (e){
    toast('Не удалось добавить: ' + errText(e));
  }
});

/* ---------------- app rules ---------------- */
$$('[data-app]').forEach(cb => {
  cb.addEventListener('change', async () => {
    const proc = cb.dataset.app;
    const action = cb.dataset.action;
    const sameProc = r => r.kind === 'process_name' && String(r.value).toLowerCase() === proc.toLowerCase();
    const existing = S.rules.find(r => sameProc(r) && r.action === action);
    const conflicts = S.rules.filter(r => sameProc(r) && r.action !== action);

    try {
      if (cb.checked){
        for (const r of conflicts){
          await api('delete_rule', { id: r.id });
          S.rules = S.rules.filter(x => x.id !== r.id);
        }
        if (!existing){
          const rule = await api('add_rule', { kind: 'process_name', value: proc, action });
          if (!S.rules.some(r => r.id === rule.id)) S.rules.push(rule);
        } else if (!existing.enabled){
          existing.enabled = true;
          await api('set_rule_enabled', { id: existing.id, enabled: true });
        }
        toast(proc + ' → ' + (action === 'direct' ? 'напрямую' : 'через VPN'));
      } else {
        const all = S.rules.filter(sameProc);
        for (const r of all){
          await api('delete_rule', { id: r.id });
          S.rules = S.rules.filter(x => x.id !== r.id);
        }
        toast(proc + ' → по общим правилам');
      }
      renderRules();
    } catch (e){
      cb.checked = !cb.checked;
      toast('Не удалось сохранить правило приложения');
    }
  });
});

/* ---------------- kill switch apps ---------------- */
function ksApps(){
  return Array.isArray(S.settings.killSwitchApps) ? S.settings.killSwitchApps.slice() : [];
}
function renderKsCustom(){
  const el = $('#ksCustom');
  if (!el) return;
  const common = new Set($$('[data-ksapp]').map(cb => cb.dataset.ksapp.toLowerCase()));
  const custom = ksApps().filter(x => !common.has(x.toLowerCase()));
  el.innerHTML = custom.map(x =>
    `<span class="ks-chip">${esc(x)}<button data-ksremove="${esc(x)}" title="Убрать">×</button></span>`
  ).join('');
}
function syncKillApps(){
  const list = ksApps().map(x => x.toLowerCase());
  $$('[data-ksapp]').forEach(cb => {
    cb.checked = list.includes(cb.dataset.ksapp.toLowerCase());
  });
  renderKsCustom();
}

$$('[data-ksapp]').forEach(cb => cb.addEventListener('change', () => {
  const set = new Set(ksApps());
  const name = cb.dataset.ksapp;
  if (cb.checked){
    set.add(name);
  } else {
    for (const x of [...set]) if (x.toLowerCase() === name.toLowerCase()) set.delete(x);
  }
  saveSettings({ killSwitchApps: [...set] }, {
    toast: cb.checked ? name + ' закроется при обрыве' : name + ' останется открытым'
  }).catch(() => {});
}));

$('#ksAppAdd').addEventListener('click', () => {
  let name = $('#ksAppInput').value.trim();
  if (!name){ toast('Укажи имя процесса'); return; }
  if (!/\.exe$/i.test(name)) name += '.exe';
  const set = new Set(ksApps());
  if ([...set].some(x => x.toLowerCase() === name.toLowerCase())){
    toast('Это приложение уже в списке');
    return;
  }
  set.add(name);
  $('#ksAppInput').value = '';
  saveSettings({ killSwitchApps: [...set] }, { toast: name + ' добавлен в Kill Switch' }).catch(() => {});
});
$('#ksAppInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter'){ e.preventDefault(); $('#ksAppAdd').click(); }
});

$('#ksCustom').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ksremove]');
  if (!b) return;
  const name = b.dataset.ksremove;
  const set = ksApps().filter(x => x.toLowerCase() !== name.toLowerCase());
  saveSettings({ killSwitchApps: set }, { toast: name + ' убран из Kill Switch' }).catch(() => {});
});

/* ---------------- logs ---------------- */
$('#openLogs').addEventListener('click', () => showLogs('Последние строки sing-box.'));
async function showLogs(sub){
  try {
    const text = await api('get_logs', { lines: 90 });
    $('#logText').value = text || 'Журнал пуст.';
  } catch (_){
    $('#logText').value = 'Не удалось прочитать журнал ядра.';
  }
  $('#logSub').textContent = sub || 'Последние строки sing-box.';
  openModal('logModal');
}

$('#logCopy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('#logText').value);
    toast('Журнал скопирован');
  } catch (_){
    $('#logText').select();
    document.execCommand('copy');
    toast('Журнал скопирован');
  }
});

/* ---------------- titlebar ---------------- */
if (tauriWin){
  $('#winMin').addEventListener('click', () => tauriWin.minimize());
  $('#winMax').addEventListener('click', () => tauriWin.toggleMaximize());
  $('#winClose').addEventListener('click', () => tauriWin.close());
} else {
  $('#winMin').addEventListener('click', () => toast('Доступно в приложении SideStep'));
  $('#winMax').addEventListener('click', () => toast('Доступно в приложении SideStep'));
  $('#winClose').addEventListener('click', () => toast('Доступно в приложении SideStep'));
}

/* ---------------- tooltips ---------------- */
const tipEl = document.createElement('div');
tipEl.className = 'tip';
document.body.appendChild(tipEl);
let tipTarget = null;

function showTip(el){
  if (!el || !el.dataset.tip) return;
  tipTarget = el;
  tipEl.textContent = el.dataset.tip;
  tipEl.classList.add('show');
  const r = el.getBoundingClientRect();
  const t = tipEl.getBoundingClientRect();
  let x = r.left + r.width / 2 - t.width / 2;
  x = Math.max(10, Math.min(x, window.innerWidth - t.width - 10));
  let y = r.top - t.height - 9;
  if (y < 8) y = r.bottom + 9;
  tipEl.style.left = x + 'px';
  tipEl.style.top = y + 'px';
}
function hideTip(){
  tipTarget = null;
  tipEl.classList.remove('show');
}
document.addEventListener('pointerover', (e) => {
  const q = e.target.closest && e.target.closest('.hintq');
  if (q) showTip(q);
});
document.addEventListener('pointerout', (e) => {
  const q = e.target.closest && e.target.closest('.hintq');
  if (q && q === tipTarget) hideTip();
});
document.addEventListener('focusin', (e) => {
  const q = e.target.closest && e.target.closest('.hintq');
  if (q) showTip(q);
});
document.addEventListener('focusout', hideTip);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape'){
    hideTip();
    $$('.modal-back').forEach(m => m.hidden = true);
  }
});
document.querySelector('.content').addEventListener('scroll', hideTip, { passive: true });
window.addEventListener('resize', hideTip);

/* ---------------- background: ASCII eye (see eye.js) ---------------- */
function bgFit(){ if (window.EyeBG) EyeBG.fit(); }
function bgDraw(){ if (window.EyeBG) EyeBG.draw(); }
function startBg(){ bgRunning = true; if (window.EyeBG) EyeBG.setAnimated(true); }
function stopBg(){ bgRunning = false; if (window.EyeBG) EyeBG.setAnimated(false); }

/* ---------------- cursor spotlight ----------------
   A soft light that follows the pointer over the dot field. It is pure CSS
   (two custom properties on the backdrop) so it never runs a canvas frame. */
const spotlightEl = $('#spotlight');
let spotX = window.innerWidth / 2, spotY = window.innerHeight * 0.42;
let spotTX = spotX, spotTY = spotY;
let spotVisible = false;

// The glow trails the pointer with a soft ease and sleeps at 0 FPS when idle.
let spotRAF = 0;
function spotLoop(){
  spotRAF = 0;
  if (document.hidden || !spotVisible) return;
  spotX += (spotTX - spotX) * 0.14;
  spotY += (spotTY - spotY) * 0.14;
  if (spotlightEl) spotlightEl.style.transform = 'translate3d(' + spotX.toFixed(1) + 'px,' + spotY.toFixed(1) + 'px,0)';
  if (Math.abs(spotTX - spotX) + Math.abs(spotTY - spotY) > 0.3){
    spotRAF = requestAnimationFrame(spotLoop);
  }
}

document.addEventListener('pointermove', (e) => {
  spotTX = e.clientX;
  spotTY = e.clientY;
  if (spotlightEl && !spotVisible){ spotlightEl.classList.add('on'); spotVisible = true; }
  if (!spotRAF && !document.hidden) spotRAF = requestAnimationFrame(spotLoop);
}, { passive: true });

document.addEventListener('pointerleave', () => {
  if (spotlightEl){ spotlightEl.classList.remove('on'); spotVisible = false; }
  if (spotRAF){ cancelAnimationFrame(spotRAF); spotRAF = 0; }
});

/* ---------------- boot ---------------- */
function normalizeState(){
  S.settings = { ...DEFAULT_SETTINGS, ...(S.settings || {}) };
  if (S.settings.mode !== 'direct') S.settings.mode = 'rules';
  S.settings.killSwitchApps = Array.isArray(S.settings.killSwitchApps) ? S.settings.killSwitchApps : [];
  S.servers = Array.isArray(S.servers) ? S.servers : [];
  S.rules = Array.isArray(S.rules) ? S.rules : [];
  S.connection = S.connection || { state: 'off' };
  if (!S.connection.state) S.connection.state = 'off';
}

async function boot(){
  try {
    S = await api('get_state');
  } catch (e){
    toast('Не удалось загрузить состояние: ' + errText(e));
  }
  normalizeState();

  const last = S.settings.lastServer;
  selectedId = (last && S.servers.some(s => s.id === last))
    ? last
    : (S.servers[0] ? S.servers[0].id : null);

  bgFit();
  applySettings(S.settings);
  applyTheme(S.settings.theme, false);
  applyAccent(S.settings.accent, false);
  bgDraw();
  startBg();
  renderServers();
  renderRules();
  renderConnection(S.connection);
  resetTraffic();

  setInterval(poll, 1000);

  if (TAURI && TAURI.event && TAURI.event.listen){
    TAURI.event.listen('connection-changed', (ev) => {
      if (ev && ev.payload) renderConnection(ev.payload);
    }).catch(() => {});
    TAURI.event.listen('auto-failover', async (ev) => {
      const p = (ev && ev.payload) || {};
      try {
        const snap = await api('get_state');
        if (snap && Array.isArray(snap.servers)) S.servers = snap.servers;
      } catch (_) {}
      if (p.id) selectedId = p.id;
      renderServers();
      updateHeroServer();
      if (p.label) toast(`Автоподбор: ${p.label} (${p.ping || '—'} мс)`);
    }).catch(() => {});
  }

  if (S.servers.length && S.servers.length <= 50){
    setTimeout(() => pingAll(true), 1400);
  }

  if (S.settings.autoConnect && S.settings.lastServer && S.servers.some(s => s.id === S.settings.lastServer)){
    setTimeout(() => {
      if (S.connection.state === 'off') doConnect(S.settings.lastServer);
    }, 900);
  }

  if (UPDATES_ENABLED && !DEMO){
    setTimeout(async () => {
      try {
        const version = await api('check_update');
        if (version){
          toast('Вышла новая сборка v' + version + ' — можно обновиться');
          openUpdater(version);
        }
      } catch (_) {}
    }, 2200);
  }
}

boot();
