import { MATERIAL_MAP, DEFAULT_SHOP, normalizeShop, computeQuote } from '../src/pricing.js';

const STATUS_VALUES = new Set(['new', 'contacted', 'confirmed', 'done', 'closed']);
const DEFAULT_ALLOWED_ORIGINS = [
  'https://lucahanai.github.io',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'http://localhost:4174',
  'http://127.0.0.1:4174',
];

function allowedOrigins(env) {
  if (env.ALLOWED_ORIGINS) return env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  return DEFAULT_ALLOWED_ORIGINS;
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = allowedOrigins(env);
  const chosen = allowed.includes(origin) ? origin : allowed[0];
  return {
    'Access-Control-Allow-Origin': chosen,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function json(request, env, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders(request, env),
    },
  });
}

function originForbidden(request, env) {
  const origin = request.headers.get('Origin');
  if (origin && !allowedOrigins(env).includes(origin)) return true;
  return false;
}

async function readJson(request, maxBytes = 262144) {
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > maxBytes) throw Object.assign(new Error('请求内容过大'), { status: 413 });
  const text = await request.text();
  if (text.length > maxBytes) throw Object.assign(new Error('请求内容过大'), { status: 413 });
  try {
    return JSON.parse(text || '{}');
  } catch {
    throw Object.assign(new Error('JSON 格式无效'), { status: 400 });
  }
}

const clamp = (n, min, max, fallback) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
};
const cleanStr = (s, max) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomBase64Url(byteLength = 24) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makeInquiryNo() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const date = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}`;
  return `L-${date}-${randomBase64Url(4).slice(0, 5).toUpperCase()}`;
}

async function verifyAdmin(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token || !env.ADMIN_TOKEN || token.length > 200) return false;
  const [a, b] = await Promise.all([sha256Hex(token), sha256Hex(env.ADMIN_TOKEN)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function getShop(db) {
  const row = await db.prepare('SELECT data FROM shop_config WHERE id = 1').first();
  if (row?.data) {
    try { return normalizeShop(JSON.parse(row.data)); } catch { /* fallback */ }
  }
  const defaults = normalizeShop(DEFAULT_SHOP);
  await db.prepare('INSERT OR IGNORE INTO shop_config (id, data, updated_at) VALUES (1, ?, ?)')
    .bind(JSON.stringify(defaults), new Date().toISOString()).run();
  return defaults;
}

function sanitizeItem(raw, index) {
  const materialId = MATERIAL_MAP[raw?.materialId] ? raw.materialId : 'pla';
  const material = MATERIAL_MAP[materialId];
  const layerHeight = material.kind === 'resin'
    ? clamp(raw?.layerHeight, 0.015, 0.3, 0.05)
    : clamp(raw?.layerHeight, 0.06, 1.0, 0.2);
  const rm = raw?.metrics || {};
  const width = clamp(rm.width, 0.1, 10000, 50);
  const depth = clamp(rm.depth, 0.1, 10000, 50);
  const height = clamp(rm.height, 0.1, 10000, 50);
  const bboxVolume = width * depth * height;
  const volumeMm3 = clamp(rm.volumeMm3, 1, Math.max(1, bboxVolume), bboxVolume * 0.3);
  const maxSurface = Math.max(10, 2 * (width * depth + width * height + depth * height) * 20);
  const surfaceAreaMm2 = clamp(rm.surfaceAreaMm2, 1, maxSurface, 6 * Math.cbrt(volumeMm3) ** 2);
  const hex = /^#[0-9a-fA-F]{6}$/.test(raw?.colorHex || '') ? raw.colorHex : '#D95332';

  return {
    id: cleanStr(raw?.id, 40) || `item-${index + 1}`,
    name: cleanStr(raw?.name, 90) || `模型 ${index + 1}`,
    materialId,
    colorHex: hex,
    colorName: cleanStr(raw?.colorName, 24) || '默认色',
    layerHeight,
    infill: Math.round(clamp(raw?.infill, 5, 100, 20)),
    walls: Math.round(clamp(raw?.walls, 2, 6, 3)),
    quantity: Math.round(clamp(raw?.quantity, 1, 9999, 1)),
    supports: Boolean(raw?.supports),
    metrics: {
      width, depth, height, volumeMm3, surfaceAreaMm2,
      volumeCm3: volumeMm3 / 1000,
      surfaceAreaCm2: surfaceAreaMm2 / 100,
    },
  };
}

function summarizeQuote(quote) {
  return {
    lines: quote.lines.map(({ item, est }) => ({
      item: {
        name: item.name, materialId: item.materialId, colorName: item.colorName,
        colorHex: item.colorHex, layerHeight: item.layerHeight, infill: item.infill,
        walls: item.walls, quantity: item.quantity, supports: item.supports, metrics: item.metrics,
      },
      est: {
        weightG: est.weightG, hours: est.hours, materialName: est.material.name,
        lineTotal: est.lineTotal, discountedUnit: est.discountedUnit, layers: est.layers,
      },
    })),
    printCost: quote.printCost,
    lineSavings: quote.lineSavings,
    totalWeightG: quote.totalWeightG,
    totalHours: quote.totalHours,
    totalQuantity: quote.totalQuantity,
    baseFee: quote.baseFee,
    rushFee: quote.rushFee,
    minimumTopUp: quote.minimumTopUp,
    productionTotal: quote.productionTotal,
    shippingFee: quote.shippingFee,
    shippingLabel: quote.shippingLabel,
    shippingFree: quote.shippingFree,
    total: quote.total,
    unitAverage: quote.unitAverage,
  };
}

function rowToListItem(row) {
  let itemCount = 0;
  try { itemCount = JSON.parse(row.payload_json).items?.length || 0; } catch { /* ignore */ }
  return {
    inquiryNo: row.inquiry_no,
    customerName: row.customer_name,
    customerContact: row.customer_contact,
    shipping: row.shipping,
    rush: Boolean(row.rush),
    status: row.status,
    totalEstimate: row.total_estimate,
    quotedPrice: row.quoted_price,
    itemCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToDetail(row) {
  let payload = { items: [], order: {} };
  let breakdown = null;
  try { payload = JSON.parse(row.payload_json); } catch { /* ignore */ }
  try { breakdown = JSON.parse(row.breakdown_json); } catch { /* ignore */ }
  return {
    inquiryNo: row.inquiry_no,
    customer: {
      name: row.customer_name, contact: row.customer_contact,
      address: row.customer_address, note: row.customer_note,
    },
    order: payload.order || { shipping: row.shipping, rush: Boolean(row.rush) },
    items: payload.items || [],
    quote: breakdown,
    status: row.status,
    quotedPrice: row.quoted_price,
    merchantNote: row.merchant_note,
    internalNote: row.internal_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function handlePublicSubmit(request, env) {
  const body = await readJson(request);
  const customerRaw = body.customer || {};
  const contact = cleanStr(customerRaw.contact, 60);
  if (contact.length < 2) return json(request, env, { ok: false, error: '请填写有效的联系方式（微信或手机号）' }, 400);
  const clientRequestId = cleanStr(body.clientRequestId, 80);
  if (clientRequestId.length < 8) return json(request, env, { ok: false, error: '缺少请求标识，请刷新页面重试' }, 400);

  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) {
    return json(request, env, { ok: false, error: '请提交 1–20 个模型参数' }, 400);
  }

  const existing = await env.DB.prepare('SELECT inquiry_no, total_estimate, status FROM inquiries WHERE client_request_id = ?').bind(clientRequestId).first();
  if (existing) {
    return json(request, env, {
      ok: true, duplicate: true, inquiryNo: existing.inquiry_no, status: existing.status,
      total: existing.total_estimate, lookupToken: null,
      message: '该询价单此前已提交成功',
    });
  }

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipHash = await sha256Hex(`${env.IP_HASH_SALT || 'layerforge-rate'}:${ip}`);
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const recent = await env.DB.prepare('SELECT COUNT(*) AS count FROM inquiries WHERE ip_hash = ? AND created_at > ?').bind(ipHash, tenMinutesAgo).first();
  if ((recent?.count || 0) >= 20) {
    return json(request, env, { ok: false, error: '提交太频繁，请 10 分钟后再试，或直接导出 PDF 联系商家' }, 429);
  }

  const shop = await getShop(env.DB);
  const items = body.items.map(sanitizeItem);
  const order = {
    shipping: ['pickup', 'standard', 'sf'].includes(body.order?.shipping) ? body.order.shipping : 'pickup',
    rush: Boolean(body.order?.rush),
  };
  const quote = computeQuote(items, order, shop);
  const summary = summarizeQuote(quote);

  const customer = {
    name: cleanStr(customerRaw.name, 30),
    contact,
    address: cleanStr(customerRaw.address, 120),
    note: cleanStr(customerRaw.note, 500),
  };
  const now = new Date().toISOString();
  const inquiryNo = makeInquiryNo();
  const lookupToken = randomBase64Url(24);
  const lookupHash = await sha256Hex(lookupToken);

  await env.DB.prepare(`INSERT INTO inquiries (
    inquiry_no, client_request_id, lookup_hash, ip_hash,
    customer_name, customer_contact, customer_address, customer_note,
    shipping, rush, status, total_estimate, payload_json, breakdown_json, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?)`)
    .bind(
      inquiryNo, clientRequestId, lookupHash, ipHash,
      customer.name, customer.contact, customer.address, customer.note,
      order.shipping, order.rush ? 1 : 0, quote.total,
      JSON.stringify({ items, order }), JSON.stringify(summary), now, now,
    ).run();

  return json(request, env, {
    ok: true,
    inquiryNo,
    lookupToken,
    status: 'new',
    quote: summary,
    shopContact: shop.contact,
    createdAt: now,
    message: '询价单已提交给商家',
  });
}

async function handleStatusQuery(request, env) {
  const body = await readJson(request, 4096);
  const no = cleanStr(body.inquiryNo, 30).toUpperCase();
  const token = cleanStr(body.token, 120);
  if (!no || !token) return json(request, env, { ok: false, error: '请提供询价单号和查询码' }, 400);
  const row = await env.DB.prepare('SELECT * FROM inquiries WHERE inquiry_no = ?').bind(no).first();
  if (!row || row.lookup_hash !== (await sha256Hex(token))) {
    return json(request, env, { ok: false, error: '询价单号或查询码不正确' }, 404);
  }
  const detail = rowToDetail(row);
  return json(request, env, {
    ok: true,
    inquiry: {
      inquiryNo: detail.inquiryNo,
      status: detail.status,
      totalEstimate: detail.quote?.total ?? 0,
      quotedPrice: detail.quotedPrice,
      merchantNote: detail.merchantNote,
      createdAt: detail.createdAt,
      updatedAt: detail.updatedAt,
      items: detail.items.map((it) => ({
        name: it.name, quantity: it.quantity, materialId: it.materialId,
        colorName: it.colorName, layerHeight: it.layerHeight, metrics: it.metrics,
      })),
    },
  });
}

async function handleAdminList(request, env, url) {
  const status = url.searchParams.get('status') || '';
  const q = cleanStr(url.searchParams.get('q') || '', 60);
  const limit = Math.round(clamp(url.searchParams.get('limit'), 1, 100, 50));
  const offset = Math.round(clamp(url.searchParams.get('offset'), 0, 100000, 0));
  const like = `%${q}%`;
  const where = `(? = '' OR status = ?) AND (? = '' OR customer_name LIKE ? OR customer_contact LIKE ? OR inquiry_no LIKE ?)`;
  const countRow = await env.DB.prepare(`SELECT COUNT(*) AS count FROM inquiries WHERE ${where}`)
    .bind(status, status, q, like, like, like).first();
  const rows = await env.DB.prepare(`SELECT * FROM inquiries WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .bind(status, status, q, like, like, like, limit, offset).all();
  const grouped = await env.DB.prepare('SELECT status, COUNT(*) AS count FROM inquiries GROUP BY status').all();
  const counts = { all: 0, new: 0, contacted: 0, confirmed: 0, done: 0, closed: 0 };
  for (const g of grouped.results || []) { counts[g.status] = g.count; counts.all += g.count; }
  return json(request, env, {
    ok: true,
    total: countRow?.count || 0,
    counts,
    inquiries: (rows.results || []).map(rowToListItem),
  });
}

async function handleAdminDetail(request, env, no) {
  const row = await env.DB.prepare('SELECT * FROM inquiries WHERE inquiry_no = ?').bind(no).first();
  if (!row) return json(request, env, { ok: false, error: '询价单不存在' }, 404);
  return json(request, env, { ok: true, inquiry: rowToDetail(row) });
}

async function handleAdminPatch(request, env, no) {
  const row = await env.DB.prepare('SELECT * FROM inquiries WHERE inquiry_no = ?').bind(no).first();
  if (!row) return json(request, env, { ok: false, error: '询价单不存在' }, 404);
  const body = await readJson(request, 16384);
  const status = body.status === undefined ? row.status : cleanStr(body.status, 20);
  if (!STATUS_VALUES.has(status)) return json(request, env, { ok: false, error: '无效的订单状态' }, 400);
  let quotedPrice = row.quoted_price;
  if (body.quotedPrice !== undefined) {
    if (body.quotedPrice === null || body.quotedPrice === '') quotedPrice = null;
    else {
      quotedPrice = clamp(body.quotedPrice, 0, 10000000, NaN);
      if (!Number.isFinite(quotedPrice)) return json(request, env, { ok: false, error: '确认价格格式不正确' }, 400);
    }
  }
  const merchantNote = body.merchantNote === undefined ? row.merchant_note : cleanStr(body.merchantNote, 1000);
  const internalNote = body.internalNote === undefined ? row.internal_note : cleanStr(body.internalNote, 1000);
  const now = new Date().toISOString();
  await env.DB.prepare('UPDATE inquiries SET status = ?, quoted_price = ?, merchant_note = ?, internal_note = ?, updated_at = ? WHERE inquiry_no = ?')
    .bind(status, quotedPrice, merchantNote, internalNote, now, no).run();
  return handleAdminDetail(request, env, no);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    if (originForbidden(request, env)) {
      return json(request, env, { ok: false, error: '不允许的来源域名' }, 403);
    }

    try {
      if (request.method === 'GET' && (path === '/api/health' || path === '/')) {
        await env.DB.prepare('SELECT 1 AS ok').first();
        return json(request, env, { ok: true, service: 'layerforge-api' });
      }
      if (request.method === 'GET' && path === '/api/shop') {
        return json(request, env, { ok: true, shop: await getShop(env.DB) });
      }
      if (request.method === 'POST' && path === '/api/inquiries') {
        return await handlePublicSubmit(request, env);
      }
      if (request.method === 'POST' && path === '/api/inquiries/status') {
        return await handleStatusQuery(request, env);
      }

      if (path.startsWith('/api/admin/')) {
        if (!(await verifyAdmin(request, env))) {
          return json(request, env, { ok: false, error: '商家登录凭证无效，请重新登录' }, 401);
        }
        if (request.method === 'GET' && path === '/api/admin/inquiries') {
          return await handleAdminList(request, env, url);
        }
        if (request.method === 'PUT' && path === '/api/admin/shop') {
          const body = await readJson(request, 32768);
          const shop = normalizeShop(body.shop || body);
          await env.DB.prepare('INSERT INTO shop_config (id, data, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
            .bind(JSON.stringify(shop), new Date().toISOString()).run();
          return json(request, env, { ok: true, shop });
        }

        const match = path.match(/^\/api\/admin\/inquiries\/([^/]+)$/);
        if (match) {
          const no = decodeURIComponent(match[1]).toUpperCase();
          if (request.method === 'GET') return await handleAdminDetail(request, env, no);
          if (request.method === 'PATCH') return await handleAdminPatch(request, env, no);
          if (request.method === 'DELETE') {
            await env.DB.prepare('DELETE FROM inquiries WHERE inquiry_no = ?').bind(no).run();
            return json(request, env, { ok: true });
          }
        }
      }

      return json(request, env, { ok: false, error: '接口不存在' }, 404);
    } catch (err) {
      const status = Number(err?.status) || 500;
      return json(request, env, { ok: false, error: status >= 500 ? '服务器暂时繁忙，请稍后重试' : err.message }, status);
    }
  },
};
