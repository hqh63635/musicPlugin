// 安妮 QQ 音源（海棠网关）
//
// 移植自「安妮独家音源 v7.01 洛雪兼容版」，只取 QQ 这一路：
// 搜索仍由站点自带的 QQ 插件完成，这里只负责「songmid -> 真实播放地址」。
//
// 取链是两步：
//   1) POST /v1/gateway/ticket     领取临时票据（带 HMAC 签名）
//   2) POST /v1/music/resolve-url  用 Bearer 票据换播放地址
// 两步都经站内 /haitang-gw 反代，签名按上游真实路径计算（见 signatureBase）。
const GW = {
  appId: 'qingmusic-android',
  appVersion: '1.4.0',
  key: 'qm-gw-7c1f4e9a2b8d5360e1a7c4f9b2d8036c',
  origin: 'https://musicserver.haitangw.cc',
  basePath: '/v1',
  proxy: '/haitang-gw',
  ticketPath: '/gateway/ticket',
  resolvePath: '/music/resolve-url',
};

// 项目音质档位 → 洛雪音质
const QUALITY_TO_LX = {
  low: '128k',
  standard: '320k',
  high: '320k',
  exhigh: 'flac',
  super: 'flac',
};

// 洛雪音质 → 网关 level
const LEVEL = {
  '128k': 'standard',
  '320k': 'exhigh',
  flac: 'lossless',
  'flac24bit': 'lossless',
};

const DEVICE_KEY = 'anney-device-id';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---------------- 纯 JS SHA-256 / HMAC-SHA256 ----------------
// 不用 crypto.subtle：它只在 https 或 localhost 下可用，
// 局域网用 http 打开页面时会直接不可用。这里照搬原脚本已验证的实现。

const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;

const utf8Bytes = str => {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const d = str.charCodeAt(++i);
      if (d >= 0xdc00 && d <= 0xdfff) {
        const cp = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      } else {
        bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
        i--;
      }
    } else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return bytes;
};

// 返回 64 位小写 hex
const sha256Bytes = inputBytes => {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const bytes = inputBytes.slice();
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  bytes.push(0, 0, 0, 0, (bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Array(64);

  for (let off = 0; off < bytes.length; off += 64) {
    for (let t = 0; t < 16; t++) {
      const i = off + t * 4;
      w[t] = ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map(x => x.toString(16).padStart(8, '0')).join('');
};

const sha256Hex = str => sha256Bytes(utf8Bytes(str));

const hmacHex = (key, data) => {
  let keyBytes = utf8Bytes(key);
  if (keyBytes.length > 64) {
    const kh = sha256Bytes(keyBytes);
    keyBytes = [];
    for (let i = 0; i < kh.length; i += 2) keyBytes.push(parseInt(kh.substr(i, 2), 16));
  }
  const k = new Array(64).fill(0);
  for (let i = 0; i < keyBytes.length; i++) k[i] = keyBytes[i];
  const inner = [];
  const outer = [];
  for (let i = 0; i < 64; i++) {
    inner.push(k[i] ^ 0x36);
    outer.push(k[i] ^ 0x5c);
  }
  const innerHex = sha256Bytes(inner.concat(utf8Bytes(data)));
  const innerBytes = [];
  for (let i = 0; i < innerHex.length; i += 2) innerBytes.push(parseInt(innerHex.substr(i, 2), 16));
  return sha256Bytes(outer.concat(innerBytes));
};

// ---------------- 签名 / 请求 ----------------

function randomHex(len) {
  const size = Math.ceil(len / 2);
  const bytes = new Uint8Array(size);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < size; i++) bytes[i] = Math.floor(Math.random() * 256);
  let out = '';
  for (let i = 0; i < size; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out.slice(0, len);
}

// 签名只覆盖路径，不含 query；反代后路径会变，所以必须拿上游真实地址来算
const urlPath = u => {
  let n = String(u);
  const i = n.indexOf('://');
  if (i !== -1) n = n.slice(i + 3);
  const s = n.indexOf('/');
  if (s === -1) return '/';
  let p = n.slice(s);
  const h = p.indexOf('#');
  if (h !== -1) p = p.slice(0, h);
  const q = p.indexOf('?');
  if (q !== -1) p = p.slice(0, q);
  return p || '/';
};

const signatureBase = path => GW.origin + GW.basePath + path;

function getDeviceId() {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved) return saved;
    const id = 'qingmusic-android-' + randomHex(32);
    localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return 'qingmusic-android-' + randomHex(32);
  }
}

function signHeaders(method, upstreamUrl, body) {
  const ts = String(Date.now());
  const nonce = randomHex(32);
  const canonical = [
    GW.appId,
    ts,
    nonce,
    String(method || 'GET').toUpperCase(),
    urlPath(upstreamUrl),
    sha256Hex(body == null ? '' : body),
  ].join('\n');
  return {
    'X-Request-Id': 'qm-' + Date.now().toString(36) + '-' + randomHex(10),
    'X-Qing-App-Id': GW.appId,
    'X-Qing-App-Version': GW.appVersion,
    'X-Qing-Device-Id': getDeviceId(),
    'X-Qing-Ts': ts,
    'X-Qing-Nonce': nonce,
    'X-Qing-Sign': hmacHex(GW.key, canonical),
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

async function gateway(path, payload, ticket) {
  const body = JSON.stringify(payload);
  const headers = signHeaders('POST', signatureBase(path), body);
  if (ticket) headers.Authorization = 'Bearer ' + ticket;
  const response = await fetch(GW.proxy + path, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`海棠网关 HTTP ${response.status}`);
  const text = (await response.text()).trim();
  if (!text) throw new Error('海棠网关返回空响应');
  if (!text.startsWith('{') && !text.startsWith('[')) {
    throw new Error('未返回 JSON，请检查站点的 /haitang-gw 代理配置');
  }
  return JSON.parse(text);
}

let ticketCache = { ticket: '', expiresAt: 0 };

async function getTicket(force = false) {
  const now = Date.now();
  if (!force && ticketCache.ticket && now < ticketCache.expiresAt) return ticketCache.ticket;
  const deviceId = getDeviceId();
  const data = await gateway(GW.ticketPath, { deviceId, appVersion: GW.appVersion, platform: 'android' });
  if (!data || !data.ticket) {
    throw new Error('领取海棠票据失败：' + ((data && (data.message || data.code)) || 'empty'));
  }
  const ttl = Number(data.expiresAt);
  ticketCache = {
    ticket: data.ticket,
    // 票据本身比标注时间更早失效的话会被 401 打回来，这里留半小时余量
    expiresAt: Number.isFinite(ttl) && ttl > 0 ? Math.max(ttl - 1800000, now + 1800000) : now + 3600000,
  };
  return ticketCache.ticket;
}

const usable = r => !!(r && r.code === 0 && r.data && r.data.url && !r.data.need_decrypt);
const isTicketError = r => /ticket/i.test(String((r && (r.reason || r.message)) || ''));
const failMessage = r =>
  String((r && (r.message || r.reason || (r.code !== undefined && 'code ' + r.code))) || '播放地址解析失败');

async function resolveOnce(rid, levelName) {
  return gateway(GW.resolvePath, { source: 'tx', rid: String(rid), level: levelName }, await getTicket());
}

// 单档取链；票据失效时换票据重试一次，need_decrypt 时降 lossless
async function resolveOne(rid, levelName) {
  let result = await resolveOnce(rid, levelName);
  if (result && result.code !== 0 && isTicketError(result)) {
    await getTicket(true);
    result = await resolveOnce(rid, levelName);
  }
  if (usable(result)) return result.data.url;

  if (result && result.data && result.data.need_decrypt) {
    await sleep(500);
    const retry = await resolveOnce(rid, 'lossless');
    if (usable(retry)) return retry.data.url;
  }
  throw new Error(failMessage(result));
}

export async function getMediaSource(musicItem, quality = 'standard') {
  const songmid = String(musicItem?.songmid || musicItem?.songMid || '').trim();
  // songmid 是 14 位 base62；数字 id 不是 mid，拿去请求必失败
  if (!/^[0-9A-Za-z]{11,20}$/.test(songmid)) throw new Error('安妮 QQ 缺少有效的 songmid');

  const lx = QUALITY_TO_LX[String(quality).toLowerCase()] || '320k';
  // 无损拿不到时退一档 320k，再不行就是真没版权，别继续空转
  const ladder = lx === 'flac' ? ['lossless', 'exhigh'] : [LEVEL[lx] || 'exhigh'];

  let lastError = null;
  for (const levelName of ladder) {
    try {
      const url = await resolveOne(songmid, levelName);
      if (/^https?:\/\//i.test(url)) return { url, headers: {} };
      lastError = new Error('安妮 QQ 未返回有效地址');
    } catch (error) {
      lastError = error;
      console.warn(`安妮 QQ ${levelName} 取链失败:`, error?.message);
    }
  }
  throw lastError || new Error('安妮 QQ 获取播放地址失败');
}

export default { getMediaSource };