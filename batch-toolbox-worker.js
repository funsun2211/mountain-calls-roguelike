/**
 * 批量文件处理工具箱 - 激活码校验 Worker（Cloudflare Workers + KV）
 *
 * 设计要点：
 * - 激活码明文不落库：KV 的 key 是 sha256(规范化激活码)，value 不含明文码。
 * - 设备只存 sha256(deviceId)，不存原始设备标识、不存 IP、不存买家个人信息。
 * - 有效期从首次激活起算（预生成的码躺在爱发电自动回复池里不烧天数）。
 * - 重复校验同一设备只读 KV 不写，省免费写额度；新设备/首次激活才写。
 * - 管理接口用 Bearer ADMIN_SECRET 保护；发码返回明文仅此一次。
 * - 管理员状态（吊销、设备重置代数）单独存 `adm:<hash>`，verify 路径永不写它：
 *   KV 最终一致 + 边缘缓存下，verify 用旧缓存整条回写也不会把吊销/重置覆盖掉。
 * - 自助设备管理（/v1/devices、/v1/devices/unbind）：凭激活码本身鉴权。
 *   解绑只写 adm 覆盖层（unbindLog 限频 + removedDevices 解绑标记），不改码记录，
 *   同样防 verify 旧缓存回写把已解绑设备“复活”；每码 15 天只能自助解绑 1 次。
 *
 * KV 键：
 * - code:<sha256(码体)>  码记录（发码写；首次激活/新设备/每周 lastSeen 由 verify 写）
 * - adm:<sha256(码体)>   覆盖层 { revoked, resetGen, unbindLog?, removedDevices? }
 *   （管理接口与自助解绑写；verify 永不写；不存在=默认值）
 *
 * 环境绑定（见 wrangler.toml / README）：
 * - env.CODES          KV namespace 绑定
 * - env.ADMIN_SECRET   secret：管理接口口令（≥32 字符长随机串，不要进代码仓库；过短则管理接口拒绝服务）
 * - env.TOKEN_SECRET   secret：校验回执令牌的 HMAC 密钥（≥32 字符，且不得与 ADMIN_SECRET 相同；否则不签发令牌）
 * - env.ALLOWED_ORIGINS var：逗号分隔的允许跨域来源，如 https://toolbox.example.com
 * - env.VERIFY_RATE_LIMITER / env.ADMIN_RATE_LIMITER（可选）：Workers Rate Limiting 绑定，未绑定则不限速
 *
 * 注意：纯前端工具的解锁逻辑在用户浏览器里，懂技术的人改本地 JS 即可绕过；
 * deviceId 也是客户端自报的，复制 localStorage 里的 tbx-device-id 即可冒充同一设备。
 * 本服务防的是“一个码随手分享”和过期/吊销控制，不构成强 DRM，不要对外夸大。
 */

const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32，去掉 I L O U
const CODE_BODY_LEN = 16; // 16 * 5bit = 80bit 熵，暴力猜测不可行
const CODE_PREFIX = 'TBX';
const MAX_CODE_INPUT_LEN = 64;
const MAX_BODY_BYTES = 4096;
const MAX_ISSUE_PER_CALL = 200; // KV 免费写 1000/天；每码 1 读 1 写，单次 ≤400 次 KV 操作（上限 1000/次调用）
const LAST_SEEN_WRITE_INTERVAL_MS = 7 * 24 * 3600 * 1000;
const TOKEN_TTL_MS = 30 * 24 * 3600 * 1000;
const MIN_SECRET_LEN = 32;
const DEVICE_ID_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const PLAN_RE = /^[A-Za-z0-9_-]{1,40}$/;
const UNBIND_LIMIT = 1; // 自助解绑限频：每码 15 天只能解绑 1 次，防轮流共用
const UNBIND_WINDOW_MS = 15 * 24 * 3600 * 1000;
const DEVICE_ID_PREFIX_LEN = 8; // 对外只暴露设备哈希前 8 位作标识
const DEVICE_HASH_PREFIX_RE = /^[0-9a-f]{8}$/;

/* ---------- 基础工具 ---------- */

export function normalizeCode(raw) {
  if (raw == null || (typeof raw !== 'string' && typeof raw !== 'number')) return '';
  let s = String(raw);
  if (s.length > MAX_CODE_INPUT_LEN) return '';
  s = s.toUpperCase().replace(/[^0-9A-Z]/g, '');
  // 只在“不是恰好 16 位码体”时剥 TBX 前缀：码体本身可能以 TBX 开头（约 1/32768），
  // 用户不带前缀手输时不能被误剥。
  if (s.startsWith(CODE_PREFIX) && s.length !== CODE_BODY_LEN) s = s.slice(CODE_PREFIX.length);
  // 容错：手抄时 O/0、I/L/1 混淆
  s = s.replace(/O/g, '0').replace(/[IL]/g, '1');
  return s;
}

export function isValidCodeFormat(raw) {
  const s = normalizeCode(raw);
  if (s.length !== CODE_BODY_LEN) return false;
  return [...s].every((ch) => CODE_ALPHABET.includes(ch));
}

export function formatCode(body) {
  const groups = body.match(/.{4}/g) || [body];
  return CODE_PREFIX + '-' + groups.join('-');
}

export function generateCodeBody(randomBytes) {
  // 256 是 32 的整数倍，b & 31 无取模偏差
  const bytes = randomBytes || crypto.getRandomValues(new Uint8Array(CODE_BODY_LEN));
  return [...bytes].map((b) => CODE_ALPHABET[b & 31]).join('');
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function b64urlEncode(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecodeToBytes(s) {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('bad_b64');
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** 严格整数解析：只接受 number 或纯数字字符串；布尔/对象/空串一律 NaN */
function toInt(v) {
  if (typeof v === 'number') return Math.floor(v);
  if (typeof v === 'string' && /^\s*\d+\s*$/.test(v)) return Math.floor(Number(v));
  return NaN;
}

export function secretUsable(secret) {
  return typeof secret === 'string' && secret.length >= MIN_SECRET_LEN;
}

export async function signToken(payload, secret) {
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(body));
  return body + '.' + b64urlEncode(new Uint8Array(sig));
}

export async function verifyToken(token, secret, nowMs) {
  if (!token || typeof token !== 'string' || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [body, sig] = parts;
  try {
    const ok = await crypto.subtle.verify(
      'HMAC', await hmacKey(secret), b64urlDecodeToBytes(sig), new TextEncoder().encode(body));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecodeToBytes(body)));
    if (!isPlainObject(payload)) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= (nowMs || Date.now())) return null;
    return payload;
  } catch { return null; }
}

async function timingSafeEqualStr(a, b) {
  const [ha, hb] = await Promise.all([sha256Hex(a || ''), sha256Hex(b || '')]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diff === 0;
}

/* ---------- 存储层（KV；测试用内存 Map 冒充同一接口） ---------- */

const codeKey = (h) => 'code:' + h;
const admKey = (h) => 'adm:' + h;
const DEFAULT_ADM = Object.freeze({ revoked: false, resetGen: 0, unbindLog: [], removedDevices: {} });

async function loadState(env, h) {
  const [rawRec, rawAdm] = await Promise.all([env.CODES.get(codeKey(h)), env.CODES.get(admKey(h))]);
  const record = rawRec ? JSON.parse(rawRec) : null;
  const adm = { ...DEFAULT_ADM, ...(rawAdm ? JSON.parse(rawAdm) : {}) };
  // 深拷贝数组/对象：DEFAULT_ADM 是共享常量，浅拷贝会让解绑标记串到其它码
  adm.unbindLog = Array.isArray(adm.unbindLog)
    ? adm.unbindLog.filter((t) => Number.isFinite(t)) : [];
  adm.removedDevices = isPlainObject(adm.removedDevices) ? { ...adm.removedDevices } : {};
  if (record && !Array.isArray(record.devices)) record.devices = [];
  return { record, adm };
}

/** 写 adm 覆盖层：空字段不落库，保持旧数据格式兼容 */
async function saveAdm(env, h, adm) {
  const out = { revoked: !!adm.revoked, resetGen: adm.resetGen || 0 };
  if (adm.unbindLog && adm.unbindLog.length) out.unbindLog = adm.unbindLog;
  if (adm.removedDevices && Object.keys(adm.removedDevices).length) {
    out.removedDevices = adm.removedDevices;
  }
  await env.CODES.put(admKey(h), JSON.stringify(out));
}

/**
 * 当前有效设备：当前重置代数，且未被自助解绑。
 * 解绑标记 removedDevices[hash]=解绑时刻；设备解绑后重新激活会以更晚的
 * firstSeen 重新入列（同哈希新条目），旧条目仍被标记挡住，不会重复计数。
 */
function activeDevices(record, adm) {
  return record.devices.filter((d) => {
    if ((d.g || 0) !== adm.resetGen) return false;
    const removedAt = adm.removedDevices[d.h];
    return !(Number.isFinite(removedAt) && (d.firstSeen || 0) <= removedAt);
  });
}

/** 15 天窗口内的自助解绑记录与剩余次数 */
function unbindQuota(adm, now) {
  const recent = adm.unbindLog.filter((t) => now - t < UNBIND_WINDOW_MS);
  return {
    recent,
    remaining: Math.max(0, UNBIND_LIMIT - recent.length),
    nextAvailableAt: recent.length >= UNBIND_LIMIT
      ? Math.min(...recent) + UNBIND_WINDOW_MS : null,
  };
}

/* ---------- 核心逻辑（与 HTTP 解耦，便于 Node 测试） ---------- */

export async function issueCodes(env, opts, nowMs) {
  const now = nowMs || Date.now();
  if (!isPlainObject(opts)) return { ok: false, error: 'bad_request', message: '请求体须为 JSON 对象' };
  const count = toInt(opts.count);
  if (!Number.isFinite(count) || count < 1 || count > MAX_ISSUE_PER_CALL) {
    return { ok: false, error: 'bad_request', message: `count 须为 1-${MAX_ISSUE_PER_CALL}` };
  }
  const durationDays = opts.durationDays == null ? null : toInt(opts.durationDays);
  if (durationDays !== null && (!Number.isFinite(durationDays) || durationDays < 1 || durationDays > 3650)) {
    return { ok: false, error: 'bad_request', message: 'durationDays 须为 1-3650 或 null（永久）' };
  }
  const maxDevices = opts.maxDevices == null ? 2 : toInt(opts.maxDevices);
  if (!Number.isFinite(maxDevices) || maxDevices < 1 || maxDevices > 10) {
    return { ok: false, error: 'bad_request', message: 'maxDevices 须为 1-10' };
  }
  const plan = opts.plan == null ? 'pro' : String(opts.plan);
  if (!PLAN_RE.test(plan)) {
    return { ok: false, error: 'bad_request', message: 'plan 只允许字母数字_-，1-40 位' };
  }
  // 批次标记：去控制字符，限长；勿放买家个人信息
  const batch = String(opts.batch ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 60);

  const codes = [];
  try {
    for (let i = 0; i < count; i++) {
      let body = generateCodeBody();
      let h = await sha256Hex(body);
      // 80bit 下碰撞概率可忽略；保留一次读做防御（读额度充足）
      while (await env.CODES.get(codeKey(h))) { body = generateCodeBody(); h = await sha256Hex(body); }
      await env.CODES.put(codeKey(h), JSON.stringify({
        plan, batch, durationDays, maxDevices,
        createdAt: now, activatedAt: null, expiresAt: null, devices: [],
      }));
      codes.push(formatCode(body));
    }
  } catch (e) {
    // 中途失败（多为 KV 写额度耗尽）：已写入的码同样有效，必须把明文还给管理员，否则永远丢失
    logError('issue_partial_failure', e);
    return {
      ok: false, error: 'partial_failure',
      message: `仅成功发出 ${codes.length}/${count} 个码（KV 写入失败，可能是当日免费写额度耗尽）。已发出的码有效，请保存。`,
      codes, plan, durationDays, maxDevices,
    };
  }
  return { ok: true, codes, plan, durationDays, maxDevices };
}

export async function verifyCode(env, codeRaw, deviceId, nowMs) {
  const now = nowMs || Date.now();
  if (!isValidCodeFormat(codeRaw)) return { ok: false, error: 'invalid_code' };
  if (typeof deviceId !== 'string' || !DEVICE_ID_RE.test(deviceId)) {
    return { ok: false, error: 'bad_request', message: 'deviceId 缺失或异常' };
  }
  const h = await sha256Hex(normalizeCode(codeRaw));
  const { record, adm } = await loadState(env, h);
  if (!record) return { ok: false, error: 'invalid_code' };
  if (adm.revoked || record.revoked) return { ok: false, error: 'revoked' };

  let dirty = false;
  // 落盘时顺带清掉旧重置代数的设备
  const devices = activeDevices(record, adm);
  if (devices.length !== record.devices.length) record.devices = devices;

  if (!record.activatedAt) {
    record.activatedAt = now;
    record.expiresAt = record.durationDays == null
      ? null : now + record.durationDays * 24 * 3600 * 1000;
    dirty = true;
  }
  if (record.expiresAt !== null && record.expiresAt <= now) {
    if (dirty) await env.CODES.put(codeKey(h), JSON.stringify(record));
    return { ok: false, error: 'expired', expiresAt: record.expiresAt };
  }

  const deviceHash = await sha256Hex(deviceId);
  const existing = devices.find((d) => d.h === deviceHash);
  if (!existing) {
    if (devices.length >= record.maxDevices) {
      if (dirty) await env.CODES.put(codeKey(h), JSON.stringify(record));
      return {
        ok: false, error: 'device_limit',
        devicesUsed: devices.length, maxDevices: record.maxDevices,
      };
    }
    devices.push({ h: deviceHash, g: adm.resetGen, firstSeen: now, lastSeen: now });
    record.devices = devices;
    dirty = true;
  } else if (now - existing.lastSeen > LAST_SEEN_WRITE_INTERVAL_MS) {
    existing.lastSeen = now; // 每周至多写一次，省 KV 写额度
    dirty = true;
  }
  if (dirty) await env.CODES.put(codeKey(h), JSON.stringify(record));

  let token = null;
  if (secretUsable(env.TOKEN_SECRET) && env.TOKEN_SECRET !== env.ADMIN_SECRET) {
    const tokenExp = Math.min(
      record.expiresAt === null ? Infinity : record.expiresAt, now + TOKEN_TTL_MS);
    // sub 绑定到码（哈希前缀，非明文），便于将来服务端按令牌查吊销状态
    token = await signToken({
      v: 1, sub: h.slice(0, 16), plan: record.plan, dev: deviceHash.slice(0, 16),
      iat: now, exp: tokenExp,
    }, env.TOKEN_SECRET);
  }

  return {
    ok: true, plan: record.plan, expiresAt: record.expiresAt,
    devicesUsed: devices.length, maxDevices: record.maxDevices, token,
  };
}

/** 设备列表对外视图：只暴露哈希前 8 位，不含原始 deviceId/IP/地点 */
async function devicesView(record, adm, deviceId, now) {
  const currentHash = deviceId ? await sha256Hex(deviceId) : null;
  const quota = unbindQuota(adm, now);
  const devices = activeDevices(record, adm)
    .slice()
    .sort((a, b) => (a.firstSeen || 0) - (b.firstSeen || 0))
    .map((d) => ({
      id: String(d.h).slice(0, DEVICE_ID_PREFIX_LEN),
      firstSeen: d.firstSeen || null,
      lastSeen: d.lastSeen || null,
      isCurrent: currentHash !== null && d.h === currentHash,
    }));
  return {
    plan: record.plan,
    expiresAt: record.expiresAt,
    maxDevices: record.maxDevices,
    devicesUsed: devices.length,
    devices,
    unbindRemaining: quota.remaining,
    unbindLimit: UNBIND_LIMIT,
    unbindWindowDays: UNBIND_WINDOW_MS / (24 * 3600 * 1000),
    nextUnbindAt: quota.nextAvailableAt,
  };
}

/** 自助查设备：凭激活码本身鉴权；deviceId 可选，传入则标记哪台是本机 */
export async function listDevices(env, codeRaw, deviceId, nowMs) {
  const now = nowMs || Date.now();
  if (!isValidCodeFormat(codeRaw)) return { ok: false, error: 'invalid_code' };
  if (deviceId != null && deviceId !== '' &&
      (typeof deviceId !== 'string' || !DEVICE_ID_RE.test(deviceId))) {
    return { ok: false, error: 'bad_request', message: 'deviceId 异常' };
  }
  const h = await sha256Hex(normalizeCode(codeRaw));
  const { record, adm } = await loadState(env, h);
  if (!record) return { ok: false, error: 'invalid_code' };
  if (adm.revoked || record.revoked) return { ok: false, error: 'revoked' };
  return { ok: true, ...(await devicesView(record, adm, deviceId || null, now)) };
}

/**
 * 自助解绑一台设备：只写 adm 覆盖层（解绑标记 + 限频日志），不改码记录。
 * 15 天内只能解绑 1 次；超限返回 unbind_limit。解绑后该设备下次 verify
 * 需重新占用名额（名额满则 device_limit）。
 */
export async function unbindDevice(env, codeRaw, deviceIdHashPrefix, nowMs) {
  const now = nowMs || Date.now();
  if (!isValidCodeFormat(codeRaw)) return { ok: false, error: 'invalid_code' };
  const prefix = String(deviceIdHashPrefix || '').trim().toLowerCase();
  if (!DEVICE_HASH_PREFIX_RE.test(prefix)) {
    return { ok: false, error: 'bad_request', message: 'deviceIdHashPrefix 须为 8 位十六进制' };
  }
  const h = await sha256Hex(normalizeCode(codeRaw));
  const { record, adm } = await loadState(env, h);
  if (!record) return { ok: false, error: 'invalid_code' };
  if (adm.revoked || record.revoked) return { ok: false, error: 'revoked' };

  const matches = activeDevices(record, adm)
    .filter((d) => String(d.h).startsWith(prefix));
  if (!matches.length) return { ok: false, error: 'device_not_found' };
  if (matches.length > 1) return { ok: false, error: 'bad_request', message: '设备标识不唯一' };

  const quota = unbindQuota(adm, now);
  if (quota.remaining <= 0) {
    return {
      ok: false, error: 'unbind_limit',
      message: '15天内只能自助换绑一次，请确认后再解绑',
      unbindRemaining: 0, nextUnbindAt: quota.nextAvailableAt,
    };
  }

  adm.removedDevices[matches[0].h] = now;
  adm.unbindLog = [...quota.recent, now]; // 顺带清掉窗口外旧记录
  await saveAdm(env, h, adm);
  return { ok: true, ...(await devicesView(record, adm, null, now)) };
}

export async function adminAction(env, action, codeRaw) {
  if (!['revoke', 'unrevoke', 'reset-devices', 'inspect'].includes(action)) {
    return { ok: false, error: 'bad_request' };
  }
  if (!isValidCodeFormat(codeRaw)) return { ok: false, error: 'invalid_code' };
  const h = await sha256Hex(normalizeCode(codeRaw));
  const { record, adm } = await loadState(env, h);
  if (!record) return { ok: false, error: 'invalid_code' };
  // 只写管理员覆盖层，不碰码记录：避免与 verify 的写互相覆盖；
  // saveAdm 会保留自助解绑的 unbindLog/removedDevices，不被管理操作抹掉
  if (action !== 'inspect') {
    if (action === 'revoke') adm.revoked = true;
    else if (action === 'unrevoke') adm.revoked = false;
    else if (action === 'reset-devices') adm.resetGen = (adm.resetGen || 0) + 1;
    await saveAdm(env, h, adm);
  }
  return {
    ok: true,
    status: {
      plan: record.plan, batch: record.batch, revoked: !!(adm.revoked || record.revoked),
      createdAt: record.createdAt, activatedAt: record.activatedAt,
      expiresAt: record.expiresAt, durationDays: record.durationDays,
      devicesUsed: activeDevices(record, adm).length, maxDevices: record.maxDevices,
    },
  };
}

/* ---------- HTTP 层 ---------- */

function logError(tag, e) {
  // 只记错误类型与消息，不记请求体（含激活码）/密钥
  try { console.error(`[license-worker] ${tag}: ${(e && e.message) || e}`); } catch { /* noop */ }
}

function normOrigin(s) {
  return String(s || '').trim().toLowerCase().replace(/\/+$/, '');
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || '')
    .split(',').map(normOrigin).filter((s) => s && s !== '*' && s !== 'null');
}

function corsHeaders(request, env, allowCors) {
  const headers = { 'Vary': 'Origin' };
  if (!allowCors) return headers; // 管理接口不对任何浏览器来源开放跨域
  const origin = normOrigin(request.headers.get('Origin'));
  const allowed = allowedOrigins(env);
  if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = request.headers.get('Origin');
    headers['Access-Control-Allow-Methods'] = 'POST, GET, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

function jsonResponse(request, env, status, obj, extra) {
  const isAdminPath = new URL(request.url).pathname.startsWith('/admin');
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders(request, env, !isAdminPath),
      ...(extra || {}),
    },
  });
}

class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

/** 带上限的流式读取：先看 Content-Length，再边读边计字节，超限立即中止 */
async function readJsonBody(request) {
  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw new HttpError(413, 'body_too_large');
  let bytes = new Uint8Array(0);
  if (request.body) {
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        try { await reader.cancel(); } catch { /* noop */ }
        throw new HttpError(413, 'body_too_large');
      }
      chunks.push(value);
    }
    bytes = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { bytes.set(c, off); off += c.byteLength; }
  }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new HttpError(400, 'bad_request'); }
  if (!text.trim()) return {};
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new HttpError(400, 'bad_request'); }
  if (!isPlainObject(parsed)) throw new HttpError(400, 'bad_request');
  return parsed;
}

async function isAdmin(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  return timingSafeEqualStr(token, env.ADMIN_SECRET);
}

/** 可选限速：绑定了 Workers Rate Limiting 才生效；出错放行（可用性优先）。IP 只作临时计数键，不落库。 */
async function rateLimited(limiter, key) {
  if (!limiter || typeof limiter.limit !== 'function') return false;
  try {
    const { success } = await limiter.limit({ key });
    return success === false;
  } catch (e) { logError('rate_limiter_error', e); return false; }
}

/**
 * @param nowMs 可选，仅供本地 harness/测试注入时钟；线上 fetch 入口只传 (request, env)，此参数恒为 undefined。
 */
export async function handleRequest(request, env, nowMs) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const clientKey = request.headers.get('CF-Connecting-IP') || 'unknown';

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: { 'Cache-Control': 'no-store', ...corsHeaders(request, env, !path.startsWith('/admin')) },
    });
  }
  if (path === '/health' && request.method === 'GET') {
    return jsonResponse(request, env, 200, { ok: true });
  }
  if (request.method !== 'POST') {
    return jsonResponse(request, env, 405, { ok: false, error: 'method_not_allowed' }, { Allow: 'POST, OPTIONS' });
  }

  const isPublicV1 = ['/v1/verify', '/v1/devices', '/v1/devices/unbind'].includes(path);
  let body;
  try {
    // 公开接口强制 application/json：浏览器跨域发此类请求必须先过 CORS 预检，
    // 非白名单网站无法用 text/plain “简单请求”绕过预检触发激活/绑设备/解绑副作用。
    if (isPublicV1 &&
        !/^application\/json\s*(;|$)/i.test(request.headers.get('Content-Type') || '')) {
      return jsonResponse(request, env, 415, { ok: false, error: 'bad_request', message: 'Content-Type 须为 application/json' });
    }
    // 服务端来源校验：CORS 只挡浏览器读响应，挡不住请求本身的副作用
    // （激活/绑设备/解绑）。浏览器跨域 POST 必带 Origin，非白名单来源直接拒绝；
    // 无 Origin 的非浏览器请求（curl/服务端）不受此限，仍靠激活码本身鉴权。
    if (isPublicV1) {
      const origin = normOrigin(request.headers.get('Origin'));
      if (origin && !allowedOrigins(env).includes(origin)) {
        return jsonResponse(request, env, 403, { ok: false, error: 'origin_not_allowed' });
      }
    }
    body = await readJsonBody(request);
  }
  catch (e) {
    const status = e instanceof HttpError ? e.status : 400;
    return jsonResponse(request, env, status, { ok: false, error: status === 413 ? 'body_too_large' : 'bad_request' });
  }

  try {
    if (path === '/v1/verify') {
      if (await rateLimited(env.VERIFY_RATE_LIMITER, 'verify:' + clientKey)) {
        // 注意：现有前端只把 503 当“暂时不可用”（走离线宽限），其它非 2xx 会清除本地激活。
        // 为兼容现有前端，限速返回 503 + reason，而非 429。前端改为识别 429 后可切换。
        return jsonResponse(request, env, 503,
          { ok: false, error: 'service_unavailable', reason: 'rate_limited' }, { 'Retry-After': '60' });
      }
      const r = await verifyCode(env, body.code, body.deviceId, nowMs);
      const status = r.ok ? 200 : (r.error === 'bad_request' ? 400 : 403);
      return jsonResponse(request, env, status, r);
    }
    if (path === '/v1/devices' || path === '/v1/devices/unbind') {
      if (await rateLimited(env.VERIFY_RATE_LIMITER, 'devices:' + clientKey)) {
        return jsonResponse(request, env, 503,
          { ok: false, error: 'service_unavailable', reason: 'rate_limited' }, { 'Retry-After': '60' });
      }
      const r = path === '/v1/devices'
        ? await listDevices(env, body.code, body.deviceId, nowMs)
        : await unbindDevice(env, body.code, body.deviceIdHashPrefix, nowMs);
      const status = r.ok ? 200
        : r.error === 'bad_request' ? 400
        : r.error === 'device_not_found' ? 404 : 403;
      return jsonResponse(request, env, status, r);
    }
    if (path.startsWith('/admin/')) {
      if (await rateLimited(env.ADMIN_RATE_LIMITER, 'admin:' + clientKey)) {
        return jsonResponse(request, env, 429, { ok: false, error: 'rate_limited' }, { 'Retry-After': '60' });
      }
      if (!secretUsable(env.ADMIN_SECRET)) {
        // 失败即关闭：未配置或口令过短时管理接口整体停用，防在线爆破弱口令
        logError('admin_disabled', new Error(`ADMIN_SECRET 未设置或短于 ${MIN_SECRET_LEN} 字符`));
        return jsonResponse(request, env, 503, { ok: false, error: 'admin_disabled' });
      }
      if (!(await isAdmin(request, env))) {
        return jsonResponse(request, env, 401, { ok: false, error: 'unauthorized' });
      }
      if (path === '/admin/codes') {
        const r = await issueCodes(env, body, nowMs);
        const status = r.ok ? 200 : (r.error === 'partial_failure' ? 503 : 400);
        return jsonResponse(request, env, status, r);
      }
      const action = path.slice('/admin/'.length);
      if (['revoke', 'unrevoke', 'reset-devices', 'inspect'].includes(action)) {
        const r = await adminAction(env, action, body.code);
        return jsonResponse(request, env, r.ok ? 200 : 404, r);
      }
    }
    return jsonResponse(request, env, 404, { ok: false, error: 'not_found' });
  } catch (e) {
    // KV 免费额度耗尽等基础设施错误：明确报 503，前端可走离线宽限
    logError('internal_error', e);
    return jsonResponse(request, env, 503, { ok: false, error: 'service_unavailable' });
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env); // 刻意不透传第三个参数（ctx），时钟只用真实时间
  },
};
