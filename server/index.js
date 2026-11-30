/**
 * 你的故事人格原型 · 访问口令后端（阿里云函数计算 FC 3.0 / Node.js 内置运行时）
 *
 * 路由：
 *   GET  /api/check?code=XXXX      公开只读：校验口令是否存在且未封禁
 *   POST /api/admin/issue          管理员：生成并写入一个新口令（可带 note 备注）
 *   POST /api/admin/ban             管理员：封禁某个口令
 *   GET  /api/admin/list           管理员：列出全部口令与状态
 *
 * 码表存放在 OSS 的一个 JSON 文件（codes.json），结构：
 *   { "codes": { "XXXXXXXXX": { "status":"active"|"banned", "createdAt":1796..., "note":"", "bannedAt":... } } }
 *
 * 鉴权：管理端点请求头需带 X-Admin-Token，与环境变量 ADMIN_TOKEN 一致。
 * OSS 访问通过函数绑定的 RAM 角色临时凭证（context.credentials），不在代码里写 AccessKey。
 *
 * 环境变量（在 FC 控制台配置）：
 *   OSS_REGION   OSS 地域，如 oss-cn-hangzhou
 *   OSS_BUCKET   OSS bucket 名
 *   OSS_KEY      码表对象键，默认 codes.json
 *   ADMIN_TOKEN  管理员令牌（自行设置足够复杂的字符串，切勿泄露给买家）
 */

const OSS = require('ali-oss');
const crypto = require('crypto');

const OSS_KEY = process.env.OSS_KEY || 'codes.json';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
// 前端公开桶（静态网站托管配置目标桶），与码表私有桶分开
const FRONT_BUCKET = process.env.FRONT_BUCKET || 'story-archetype-web';

// 去掉易混淆字符 0 / O / 1 / I
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeClient(context, bucket) {
  const cred = (context && context.credentials) || {};
  const region = process.env.OSS_REGION
    || (context && context.region ? 'oss-' + context.region : '')
    || 'oss-cn-hangzhou';
  return new OSS({
    region,
    bucket: bucket || process.env.OSS_BUCKET || '',
    accessKeyId: cred.accessKeyId,
    accessKeySecret: cred.accessKeySecret,
    stsToken: cred.securityToken,
    secure: true,
    timeout: 10000
  });
}

async function loadCodes(client) {
  const r = await client.get(OSS_KEY);
  const data = JSON.parse(r.content.toString('utf8'));
  return (data && data.codes) || {};
}

async function saveCodes(client, codes) {
  const buf = Buffer.from(JSON.stringify({ codes }, null, 2), 'utf8');
  await client.put(OSS_KEY, buf, { mime: 'application/json; charset=utf-8' });
}

function json(status, obj, headers) {
  return {
    statusCode: status,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Token',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
    }, headers || {}),
    body: JSON.stringify(obj)
  };
}

function genCode() {
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function getMethod(event) {
  return event.httpMethod
    || (event.requestContext && event.requestContext.http && event.requestContext.http.method)
    || (event.requestContext && event.requestContext.httpMethod)
    || 'GET';
}
function getPath(event) {
  return event.rawPath
    || event.path
    || (event.requestContext && event.requestContext.http && event.requestContext.http.path)
    || (event.requestContext && event.requestContext.path)
    || '/';
}
function getQuery(event) {
  return event.queryParameters || event.queryStringParameters || {};
}
function readBody(event) {
  let b = event.body;
  if (!b) return {};
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (event.isBase64Encoded && typeof b === 'string') {
    try { b = Buffer.from(b, 'base64').toString('utf8'); } catch (e) {}
  }
  if (typeof b === 'object') return b;
  try { return JSON.parse(b); } catch (e) { return {}; }
}

function parseEvent(event) {
  if (!event) return {};
  if (Buffer.isBuffer(event)) {
    try { return JSON.parse(event.toString('utf8')); } catch (e) { return {}; }
  }
  if (typeof event === 'string') {
    try { return JSON.parse(event); } catch (e) { return {}; }
  }
  if (typeof event === 'object') return event;
  return {};
}

exports.handler = async (event, context) => {
  try {
  event = parseEvent(event);
  const method = getMethod(event);
  if (method === 'OPTIONS') return json(204, {});

  const path = (getPath(event).replace(/\/+$/, '') || '/');

  // ---------- 公开校验（只读，不写 OSS，避免写次数与并发问题） ----------
  if (method === 'GET' && path === '/api/check') {
    const code = (getQuery(event).code || '').trim().toUpperCase();
    if (!code) return json(400, { ok: false, reason: 'missing' });
    try {
      const client = makeClient(context);
      const codes = await loadCodes(client);
      const entry = codes[code];
      if (!entry) return json(404, { ok: false, reason: 'invalid' });
      if (entry.status === 'banned') return json(403, { ok: false, reason: 'banned' });
      return json(200, { ok: true, code, status: 'active' });
    } catch (e) {
      return json(500, { ok: false, reason: 'server_error' });
    }
  }

  // ---------- 其余路径先判是否管理路由 ----------
  const adminRoutes = ['/api/admin/issue', '/api/admin/ban', '/api/admin/list', '/api/admin/setup-website'];
  if (!adminRoutes.includes(path)) {
    return json(404, { ok: false, reason: 'not_found' });
  }

  // ---------- 管理端点，需管理员令牌 ----------
  const headers = event.headers || {};
  const token = headers['x-admin-token'] || headers['X-Admin-Token'] || '';
  if (!ADMIN_TOKEN || token !== ADMIN_TOKEN) {
    return json(401, { ok: false, reason: 'unauthorized' });
  }

  if (method === 'POST' && path === '/api/admin/issue') {
    const body = readBody(event);
    const client = makeClient(context);
    const codes = await loadCodes(client);
    let code = genCode();
    while (codes[code]) code = genCode();
    codes[code] = {
      status: 'active',
      createdAt: Date.now(),
      note: String(body.note || '').slice(0, 50)
    };
    await saveCodes(client, codes);
    return json(200, { ok: true, code });
  }

  if (method === 'POST' && path === '/api/admin/ban') {
    const body = readBody(event);
    const code = (body.code || '').trim().toUpperCase();
    if (!code) return json(400, { ok: false, reason: 'missing' });
    const client = makeClient(context);
    const codes = await loadCodes(client);
    if (!codes[code]) return json(404, { ok: false, reason: 'invalid' });
    codes[code].status = 'banned';
    codes[code].bannedAt = Date.now();
    await saveCodes(client, codes);
    return json(200, { ok: true, code, status: 'banned' });
  }

  if (method === 'GET' && path === '/api/admin/list') {
    const client = makeClient(context);
    const codes = await loadCodes(client);
    const list = Object.entries(codes).map(([code, e]) => ({
      code,
      status: e.status,
      note: e.note || '',
      createdAt: e.createdAt || null
    }));
    return json(200, { ok: true, list });
  }

  // 开通/更新前端桶的静态网站托管：默认首页 index.html，未知路径兜底回 index.html（SPA 入口）
  if (method === 'POST' && path === '/api/admin/setup-website') {
    const client = makeClient(context, FRONT_BUCKET);
    await client.putBucketWebsite(FRONT_BUCKET, { index: 'index.html', error: 'index.html' });
    return json(200, { ok: true, bucket: FRONT_BUCKET, index: 'index.html', error: 'index.html' });
  }

  return json(404, { ok: false, reason: 'not_found' });
  } catch (e) {
    return json(500, {
      ok: false,
      reason: 'exception',
      message: String((e && (e.message || e.code)) || e),
      detail: String((e && e.stack) || '').slice(0, 300)
    });
  }
};
