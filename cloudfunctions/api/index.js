// 云函数 api —— 华农书循环专用 HTTP 中转通道。
// 小程序端不能直连 WorkBuddy 托管后端（网关拦微信 UA，403），
// 由本函数在腾讯服务器上用普通 UA 转发请求，后端与 H5 共用同一套数据。
//
// 安全闸（只服务自己的小程序，防止被当公开代理）：
// 1) 校验调用方 APPID；2) method+path 白名单；3) 上传 base64 ≤ 2MB；4) 按 OPENID 限流。
//
// 入参两种形态：
// 1) { m, p, b, t }  → 普通转发：method / path(可含query) / JSON body / token
// 2) { up: { name, b64, t } } → 文件中转：base64 还原成 multipart 转给 /api/upload
//
// 返回统一为 { status, body }；body 尽量为 JSON 对象，非 JSON 时是原始字符串。
// 只用 Node 内置模块 + wx-server-sdk，部署即生效。

const cloud = require('wx-server-sdk');
const https = require('https');
const { URL } = require('url');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const API_BASE = 'https://hzau-bookcycle.app.workbuddy.host';
const UPSTREAM_TIMEOUT_MS = 25000;

// ── 安全闸配置 ────────────────────────────────────────────────
const ALLOWED_APPID = 'wxe28eaafbbc6fa691';
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2MB
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX = 60; // 60 次/分钟/OPENID

// 与 utils/demoService.js 的 CLOUD_TO_API 一一对应；路径用 :id 占位。
const ALLOW_PATHS = [
  ['POST', '/api/auth/login'],
  ['POST', '/api/auth/resend-verification'],
  ['GET',  '/api/auth/me'],
  ['PUT',  '/api/users/me'],
  ['GET',  '/api/banners'],
  ['GET',  '/api/categories'],
  ['GET',  '/api/books/homepage'],
  ['GET',  '/api/books/lookup'],
  ['GET',  '/api/books/mine'],
  ['GET',  '/api/books'],
  ['POST', '/api/books'],
  ['GET',  '/api/books/:id'],
  ['POST', '/api/books/:id/remove'],
  ['POST', '/api/cart'],
  ['GET',  '/api/cart'],
  ['POST', '/api/cart/delete'],
  ['POST', '/api/orders'],
  ['GET',  '/api/orders/mine'],
  ['GET',  '/api/orders/counts'],
  ['POST', '/api/orders/:id/complete'],
  ['POST', '/api/orders/:id/trading'],
  ['GET',  '/api/requests'],
  ['POST', '/api/requests'],
  ['GET',  '/api/requests/:id'],
  ['DELETE', '/api/requests/:id'],
  ['POST', '/api/verification'],
  ['GET',  '/api/verification/mine'],
  ['POST', '/api/upload']
];

function pathAllowed(method, pathname) {
  const m = String(method || '').toUpperCase();
  const p = String(pathname || '');
  for (const [allowM, pattern] of ALLOW_PATHS) {
    if (allowM !== m) continue;
    const re = new RegExp('^' + pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:id/g, '[^/]+') + '$');
    if (re.test(p)) return true;
  }
  return false;
}

// OPENID 级滑动窗口限流（云函数实例内存；实例重建会重置，属轻量防护）
const rateBuckets = new Map();
function rateLimited(openid) {
  const now = Date.now();
  const arr = (rateBuckets.get(openid) || []).filter(t => now - t < RATE_WINDOW_MS);
  if (arr.length >= RATE_MAX) {
    rateBuckets.set(openid, arr);
    return true;
  }
  arr.push(now);
  rateBuckets.set(openid, arr);
  // 清理过期桶，避免内存无限增长
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) if (!v.length || now - v[v.length - 1] > RATE_WINDOW_MS) rateBuckets.delete(k);
  }
  return false;
}

function deny(status, message) {
  return { status, body: { success: false, message } };
}

function httpRequest(method, fullPath, headers, bodyBuf) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(API_BASE + fullPath);
    } catch (e) {
      return reject(new Error('URL 不合法: ' + fullPath));
    }
    const req = https.request(
      {
        hostname: u.hostname,
        port: 443,
        path: u.pathname + u.search,
        method,
        headers
      },
      res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let parsed = raw;
          try { parsed = JSON.parse(raw); } catch (e) { /* 保留原始字符串 */ }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(UPSTREAM_TIMEOUT_MS, () => req.destroy(new Error('上游请求超时')));
    if (bodyBuf && bodyBuf.length) req.write(bodyBuf);
    req.end();
  });
}

exports.main = async event => {
  try {
    const ctx = cloud.getWXContext();
    // 闸 1：只服务自己的小程序
    if (ctx.APPID && ctx.APPID !== ALLOWED_APPID) return deny(403, '未授权的小程序');
    // 闸 4：按 OPENID 限流（拿不到 OPENID 时用 APPID 兜底，避免无限匿名调用）
    const caller = ctx.OPENID || ctx.APPID || 'anonymous';
    if (rateLimited(caller)) return deny(429, '请求过于频繁，请稍后再试');

    // ── 文件中转：base64 → multipart → POST /api/upload ──
    if (event && event.up) {
      const { name, b64, t } = event.up;
      if (!b64) return deny(400, '缺少文件内容');
      const buf = Buffer.from(b64, 'base64');
      if (Buffer.byteLength(b64, 'base64') > MAX_UPLOAD_BYTES) return deny(413, '文件不能超过 2MB');
      const boundary = '----bookcycle' + Date.now();
      const safeName = String(name || 'file.jpg').replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
      const ext = (safeName.match(/\.(\w+)$/) || [])[1] || 'jpg';
      const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
      const mime = MIME[ext.toLowerCase()] || 'image/jpeg';
      const pre = Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="${safeName}"\r\n` +
        `Content-Type: ${mime}\r\n\r\n`
      );
      const post = Buffer.from(`\r\n--${boundary}--\r\n`);
      const body = Buffer.concat([pre, buf, post]);
      // 闸 2：上传固定走白名单路径
      const fullPath = '/api/upload' + (t ? `?token=${encodeURIComponent(t)}` : '');
      return await httpRequest('POST', fullPath, {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': body.length
      }, body);
    }

    // ── 普通 JSON 转发 ──
    const { m, p, b, t } = event || {};
    if (!m || !p) return deny(400, '中转参数缺失');
    let u;
    try {
      u = new URL(API_BASE + String(p));
    } catch (e) {
      return deny(400, '路径不合法');
    }
    // 闸 2：method + path 白名单
    if (!pathAllowed(m, u.pathname)) return deny(404, '不允许的请求路径');
    const fullPath = p + (t ? (p.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(t) : '');
    const data = b === undefined || b === null ? null : JSON.stringify(b);
    const headers = { 'Content-Type': 'application/json' };
    if (data) headers['Content-Length'] = Buffer.byteLength(data);
    return await httpRequest(String(m).toUpperCase(), fullPath, headers, data ? Buffer.from(data) : null);
  } catch (e) {
    console.error('[api] 中转异常：', e);
    return { status: 0, body: { success: false, message: '中转异常：' + ((e && e.message) || '未知错误') } };
  }
};
