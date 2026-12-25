import './style.css';
import { icon, hydrateIcons } from './icons.js';
import { StageViewer } from './viewer.js';
import { loadModelFile, buildItemGeometry, createDemoGeometry } from './model-loader.js';
import {
  MATERIALS, MATERIAL_MAP, COLORS, DEFAULT_SHOP,
  normalizeShop, decodeShopConfig,
  qualityOptions, defaultLayerHeight, estimateItem, computeQuote,
  formatDuration, formatMoney, formatDims,
} from './pricing.js';
import {
  makeQuoteMeta, exportQuotePNG, exportQuotePDF, buildInquiryText, copyText,
} from './exporter.js';
import { apiFetch, fetchCloudShop, inquiryStatusUrl } from './api.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (value) => String(value ?? '').replace(/[&<>'"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[ch]));
const STORAGE_KEY = 'layerforge-shop-config-v1';
const MAX_ITEMS = 20;

let shop = loadInitialShop();
let order = { shipping: 'pickup', rush: false };
let items = [];
let activeId = null;
let quoteMeta = makeQuoteMeta(shop);
let lastInquiryText = '';
let currentClientRequestId = null;
let currentSubmission = null;
let currentStatusShareUrl = '';
let cloudShopLoaded = false;
let lastFocusedElement = null;
const baseGeometryMap = new Map();

function loadInitialShop() {
  const fromUrl = new URLSearchParams(window.location.search).get('shop');
  if (fromUrl) {
    const decoded = decodeShopConfig(fromUrl);
    if (decoded) return decoded;
  }
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return normalizeShop(JSON.parse(saved));
  } catch { /* ignore storage errors */ }
  return normalizeShop(DEFAULT_SHOP);
}

function saveShopLocal() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(shop)); } catch { /* private mode */ }
}

function uid() {
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function toast(message, type = 'success', duration = 3200) {
  const root = $('#toast-root');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${icon(type === 'error' ? 'alert' : 'check', 17)}<span>${esc(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 180ms ease';
    setTimeout(() => el.remove(), 200);
  }, duration);
}

const viewer = new StageViewer($('#canvas-host'), {
  w: $('#label-w'),
  d: $('#label-d'),
  h: $('#label-h'),
});

function activeItem() {
  return items.find((it) => it.id === activeId) || null;
}

function makeDefaultSettingsFrom(template = null) {
  const matId = template?.materialId || 'pla';
  return {
    unit: template?.unit || 'mm',
    upAxis: 'z',
    scalePct: 100,
    materialId: matId,
    colorHex: template?.colorHex || COLORS[0].hex,
    colorName: template?.colorName || COLORS[0].name,
    layerHeight: template ? template.layerHeight : defaultLayerHeight(matId),
    infill: template?.infill ?? 20,
    walls: template?.walls ?? 3,
    quantity: 1,
    supports: false,
  };
}

function showItemInViewer(item) {
  if (!item) {
    viewer.clearModel();
    $('#stage-dims').textContent = '等待上传模型';
    $('#stage-volume').textContent = '—';
    $('#stage-triangles').textContent = '—';
    $('#stage-file-tag').textContent = '暂无模型';
    return;
  }
  const base = baseGeometryMap.get(item.id);
  const built = buildItemGeometry(base, item, item.health);
  item.metrics = built.metrics;
  item.health = built.health;
  viewer.setModel(built.geometry, item.colorHex, built.metrics);
  $('#stage-file-tag').textContent = item.isDemo ? '示例模型' : item.name;
  $('#stage-file-tag').title = item.name;
  updateStageMetrics();
}

function updateStageMetrics() {
  const item = activeItem();
  if (!item?.metrics) return;
  const m = item.metrics;
  $('#stage-dims').textContent = `${m.width.toFixed(1)} × ${m.depth.toFixed(1)} × ${m.height.toFixed(1)} mm`;
  $('#stage-volume').textContent = `${m.volumeCm3.toFixed(2)} cm³`;
  $('#stage-triangles').textContent = m.triangles >= 10000 ? `${(m.triangles / 1000).toFixed(1)}k` : String(m.triangles);
  $('#scale-summary').textContent = `${item.scalePct}% · ${item.upAxis.toUpperCase()} 轴向上`;
}

function uniqueFileName(name) {
  if (!items.some((it) => it.name === name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let n = 2;
  while (items.some((it) => it.name === `${stem} (${n})${ext}`)) n++;
  return `${stem} (${n})${ext}`;
}

function addDemoItem(resetAll = false) {
  if (resetAll) clearAllItems(false);
  const base = createDemoGeometry();
  const item = {
    id: uid(),
    name: '示例 · 涡轮叶轮.stl',
    isDemo: true,
    fileSize: 0,
    ...makeDefaultSettingsFrom(null),
  };
  const built = buildItemGeometry(base, item, null);
  baseGeometryMap.set(item.id, base);
  item.metrics = built.metrics;
  item.health = built.health;
  items.push(item);
  activeId = item.id;
  viewer.setModel(built.geometry, item.colorHex, item.metrics);
  renderAll();
}

async function handleFiles(fileList) {
  const incoming = Array.from(fileList || []);
  if (!incoming.length) return;
  if (items.length >= MAX_ITEMS) {
    toast(`最多同时放入 ${MAX_ITEMS} 个模型，请先清理清单`, 'error');
    return;
  }
  const acceptedCount = Math.min(incoming.length, MAX_ITEMS - items.length);
  if (incoming.length > acceptedCount) toast(`一次最多加入 ${acceptedCount} 个文件`, 'error');

  const loader = $('#viewer-loader');
  loader.hidden = false;
  const template = activeItem();
  const createdIds = [];
  const errors = [];
  let replacedDemo = false;

  try {
    for (let i = 0; i < acceptedCount; i++) {
      const file = incoming[i];
      $('#loader-file-name').textContent = `（${i + 1}/${acceptedCount}）${file.name}`;
      try {
        const base = await loadModelFile(file);
        const settings = makeDefaultSettingsFrom(template);
        const item = {
          id: uid(),
          name: uniqueFileName(file.name),
          isDemo: false,
          fileSize: file.size,
          ...settings,
        };
        const built = buildItemGeometry(base, item, null);
        baseGeometryMap.set(item.id, base);
        item.metrics = built.metrics;
        item.health = built.health;

        if (!replacedDemo && items.length === 1 && items[0].isDemo) {
          baseGeometryMap.get(items[0].id)?.dispose?.();
          items = [];
          activeId = null;
          replacedDemo = true;
        }
        items.push(item);
        createdIds.push(item.id);
      } catch (err) {
        console.error('Model parse error:', file.name, err);
        errors.push(`${file.name}：${err?.message || '解析失败'}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  } finally {
    loader.hidden = true;
    $('#file-input').value = '';
  }

  if (createdIds.length) {
    activeId = createdIds[0];
    showItemInViewer(activeItem());
    renderAll();
    toast(`已载入 ${createdIds.length} 个模型，已按当前工艺计算报价`);
  }
  if (errors.length) {
    toast(errors[0] + (errors.length > 1 ? `（另有 ${errors.length - 1} 个失败）` : ''), 'error', 5200);
  }
}

function clearAllItems(shouldRender = true) {
  for (const base of baseGeometryMap.values()) base.dispose?.();
  baseGeometryMap.clear();
  items = [];
  activeId = null;
  if (shouldRender) {
    showItemInViewer(null);
    renderAll();
  }
}

function removeItem(id) {
  const idx = items.findIndex((it) => it.id === id);
  if (idx < 0) return;
  baseGeometryMap.get(id)?.dispose?.();
  baseGeometryMap.delete(id);
  items.splice(idx, 1);
  if (!items.length) {
    activeId = null;
    showItemInViewer(null);
  } else if (id === activeId) {
    activeId = items[Math.min(idx, items.length - 1)].id;
    showItemInViewer(activeItem());
  }
  renderAll();
}

function selectItem(id) {
  if (id === activeId) return;
  if (!items.some((it) => it.id === id)) return;
  activeId = id;
  showItemInViewer(activeItem());
  renderAll();
}

function renderQueue() {
  $('#queue-count').textContent = String(items.length);
  const list = $('#queue-list');
  if (!items.length) {
    list.innerHTML = `<div class="queue-empty">
      <p style="margin:0 0 12px">清单还是空的，上传你的 STL / OBJ / 3MF 模型即可算价。</p>
      <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap">
        <button type="button" class="btn btn-dark btn-compact" data-empty-upload>上传模型</button>
        <button type="button" class="btn btn-outline btn-compact" data-load-demo>加载示例模型</button>
      </div>
    </div>`;
    return;
  }

  list.innerHTML = items.map((item) => {
    const est = estimateItem(item, shop);
    const m = item.metrics;
    const dimText = m ? `${m.width.toFixed(0)}×${m.depth.toFixed(0)}×${m.height.toFixed(0)}` : '—';
    return `<div class="queue-item ${item.id === activeId ? 'active' : ''}" data-item-id="${item.id}" role="button" tabindex="0" aria-label="选择模型 ${esc(item.name)}">
      <div class="queue-thumb" style="--item-color:${esc(item.colorHex)}"></div>
      <div class="queue-info">
        <span class="queue-name" title="${esc(item.name)}">${esc(item.name)}</span>
        <div class="queue-meta"><span>${dimText} mm</span><span>× ${item.quantity} 件</span>${item.isDemo ? '<span>演示</span>' : ''}</div>
      </div>
      <div class="queue-tags">
        <span class="material-mini-pill"><i class="color-dot" style="background:${esc(item.colorHex)}"></i>${esc(est.material.name)}</span>
        <span>层高 ${item.layerHeight}mm</span>
      </div>
      <div class="queue-price"><strong>${formatMoney(est.lineTotal)}</strong><small>含折扣未含运费</small></div>
      <button type="button" class="remove-item" data-remove-id="${item.id}" aria-label="删除 ${esc(item.name)}" title="移除此模型">${icon('x', 16)}</button>
    </div>`;
  }).join('');
}

function renderMaterials() {
  const item = activeItem();
  const grid = $('#material-grid');
  grid.innerHTML = MATERIALS.map((mat) => {
    const active = item?.materialId === mat.id;
    const rate = shop.materials[mat.id].pricePerKg;
    return `<button type="button" class="material-tile ${active ? 'active' : ''}" data-material-id="${mat.id}" title="${esc(mat.desc)}">
      <strong>${esc(mat.name)}</strong><small>¥${rate}/kg</small>
    </button>`;
  }).join('');
  if (item) {
    const rates = shop.materials[item.materialId];
    $('#material-price-hint').textContent = `¥${rates.pricePerKg}/kg · 机时 ¥${rates.machineRate}/h`;
  } else {
    $('#material-price-hint').textContent = '';
  }
}

function renderColors() {
  const item = activeItem();
  $('#color-swatches').innerHTML = COLORS.map((color) => `<button type="button" class="color-swatch ${item?.colorHex === color.hex ? 'active' : ''}" data-color-hex="${color.hex}" style="--swatch:${color.hex};--check-color:${color.checkColor || '#fff'}" title="${esc(color.name)}" aria-label="颜色：${esc(color.name)}"></button>`).join('');
  $('#color-name').textContent = item?.colorName || '';
}

function renderQuality() {
  const item = activeItem();
  const opts = qualityOptions(item?.materialId || 'pla');
  $('#quality-options').innerHTML = opts.map((opt) => `<button type="button" data-layer-height="${opt.value}" class="${item && Math.abs(item.layerHeight - opt.value) < 0.001 ? 'active' : ''}">
    <strong>${opt.label}</strong><small>${opt.hint}</small>
  </button>`).join('');
}

function updateConfigUI() {
  const item = activeItem();
  $('#config-form').classList.toggle('is-disabled', !item);
  $('#active-item-label').textContent = item ? item.name : '请先选择模型';
  $('#active-item-label').title = item?.name || '';
  renderMaterials();
  renderColors();
  renderQuality();

  if (!item) return;
  const isResin = MATERIAL_MAP[item.materialId]?.kind === 'resin';
  $('#infill-block').hidden = isResin;
  $('#wall-block').hidden = isResin;
  $('#resin-note').hidden = !isResin;
  $('#infill-range').value = item.infill;
  $('#infill-value').textContent = `${item.infill}%`;
  $$('[data-infill]').forEach((b) => b.classList.toggle('active', Number(b.dataset.infill) === item.infill));
  $$('[data-walls]').forEach((b) => b.classList.toggle('active', Number(b.dataset.walls) === item.walls));
  $('#support-toggle').checked = item.supports;

  if (document.activeElement !== $('#qty-input')) $('#qty-input').value = item.quantity;
  $$('[data-qty]').forEach((b) => b.classList.toggle('active', Number(b.dataset.qty) === item.quantity));
  $('#qty-discount-hint').textContent = item.quantity >= 50
    ? `已享 ${(shop.discount50 * 10).toFixed(2).replace(/\.00$/, '')} 折批量价`
    : item.quantity >= 20
      ? '已享 20 件以上阶梯折扣'
      : item.quantity >= 10
        ? `已享 ${(shop.discount10 * 10).toFixed(2).replace(/\.00$/, '')} 折批量价`
        : '满 10 件自动享批量折扣';

  $('#unit-select').value = item.unit;
  $('#axis-select').value = item.upAxis;
  if (document.activeElement !== $('#scale-input')) $('#scale-input').value = item.scalePct;

  const health = item.health;
  const healthEl = $('#mesh-health');
  const overBed = item.metrics.width > 256 || item.metrics.depth > 256;
  let html = '';
  if (!health?.checked) html += '<span>大网格模型：已跳过开放边扫描</span>';
  else if (health.boundaryEdges > 0) html += `<span class="warn">注意：检测到约 ${health.boundaryEdges} 条开放边，模型可能有开口或非流形面，估算仅供参考。</span>`;
  else html += '<span class="ok">✓ 网格边界闭合检查通过</span>';
  if (overBed) html += '<span class="warn">模型尺寸超过 256 mm 参考平台，请确认打印机成型幅面。</span>';
  healthEl.innerHTML = html;
  updateStageMetrics();
}

function renderQuote() {
  const quote = computeQuote(items, order, shop);
  $('#quote-total').textContent = quote.total.toFixed(2);
  $('#mobile-total').textContent = quote.total.toFixed(2);
  $('#quote-unit-note').textContent = items.length ? `单件均摊 ¥${quote.unitAverage.toFixed(2)}（未含运费）` : '上传模型后自动算价';
  $('#total-weight').textContent = quote.totalWeightG >= 1000 ? `${(quote.totalWeightG / 1000).toFixed(2)} kg` : `${quote.totalWeightG.toFixed(1)} g`;
  $('#total-hours').textContent = items.length ? formatDuration(quote.totalHours) : '0 分钟';
  $('#total-quantity').textContent = `${quote.totalQuantity} 件`;

  const rows = [
    ['打印费用（已含批量折扣）', formatMoney(quote.printCost)],
    ['起步调机费', formatMoney(quote.baseFee)],
  ];
  if (quote.lineSavings > 0.05) rows.push({ label: `其中批量优惠已省 ¥${quote.lineSavings.toFixed(2)}`, value: '已扣减', discount: true });
  if (quote.rushFee > 0) rows.push(['加急插队服务费', formatMoney(quote.rushFee)]);
  if (quote.minimumTopUp > 0) rows.push(['最低起订补差', formatMoney(quote.minimumTopUp)]);
  rows.push([`配送费（${quote.shippingLabel}）`, quote.shippingFree ? '满额免运费' : quote.shippingFee ? formatMoney(quote.shippingFee) : '免费']);

  $('#breakdown-list').innerHTML = rows.map((r) => {
    const [label, value] = Array.isArray(r) ? r : [r.label, r.value];
    return `<div class="breakdown-row ${!Array.isArray(r) && r.discount ? 'discount' : ''}"><span>${esc(label)}</span><span>${esc(value)}</span></div>`;
  }).join('') + `<div class="breakdown-divider"></div>
    <div class="breakdown-row"><strong>预估合计</strong><span>${formatMoney(quote.total)}</span></div>`;

  $$('[data-shipping]').forEach((b) => b.classList.toggle('active', b.dataset.shipping === order.shipping));
  const shippingHint = order.shipping === 'pickup'
    ? '到店自取免运费'
    : shop.freeShippingThreshold > 0
      ? `满 ¥${shop.freeShippingThreshold} 包邮`
      : `运费 ¥${order.shipping === 'sf' ? shop.shippingSf : shop.shippingStandard}`;
  $('#shipping-hint').textContent = shippingHint;
  $('#rush-rate-label').textContent = `生产费用加收 ${shop.rushRate}%，优先排单`;
  $('#rush-toggle').checked = order.rush;

  const hasItems = items.length > 0;
  $('#open-inquiry').disabled = !hasItems;
  $('#mobile-inquiry').disabled = !hasItems;
  $('#brand-shop-name').textContent = shop.shopName;
  document.title = `${shop.shopName} · 在线 3D 打印报价`;
  return quote;
}

function renderAll() {
  renderQueue();
  updateConfigUI();
  renderQuote();
}

function updateGeometryAndRefresh() {
  const item = activeItem();
  if (!item) return;
  showItemInViewer(item);
  renderQueue();
  updateConfigUI();
  renderQuote();
}

function getExportArgs() {
  return {
    quote: computeQuote(items, order, shop),
    items,
    shop,
    order,
    imageDataUrl: viewer.captureDataURL(),
    meta: quoteMeta,
  };
}

async function withButtonBusy(button, fn) {
  if (!items.length) { toast('请先上传至少一个模型', 'error'); return; }
  const wasDisabled = button.disabled;
  button.disabled = true;
  try {
    await fn();
  } catch (err) {
    if (err?.name !== 'AbortError') {
      console.error(err);
      toast(`操作未完成：${err?.message || '未知错误'}`, 'error', 4500);
    }
  } finally {
    button.disabled = wasDisabled;
  }
}

function handleExportPNG() {
  withButtonBusy($('#export-png'), async () => {
    await exportQuotePNG(getExportArgs());
    toast('高清报价图已保存');
  });
}

function handleExportPDF() {
  withButtonBusy($('#export-pdf'), async () => {
    await exportQuotePDF(getExportArgs());
    toast('PDF 报价单已导出');
  });
}

async function handleShareText() {
  if (!items.length) { toast('请先上传至少一个模型', 'error'); return; }
  const text = buildInquiryText({ quote: computeQuote(items, order, shop), items, shop, order, meta: quoteMeta });
  if (navigator.share) {
    try {
      await navigator.share({ title: `${shop.shopName} · 3D打印报价`, text });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  const ok = await copyText(text);
  toast(ok ? '已复制报价文字，可直接粘贴到微信或聊天框' : '复制失败，请改用导出 PDF 或报价图', ok ? 'success' : 'error');
}

function cleanToolUrl() {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  return url.toString();
}

// ---------- Modal helpers ----------
function openModal(id) {
  lastFocusedElement = document.activeElement;
  $(`#${id}`).hidden = false;
  document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => $(`#${id} input, #${id} button`)?.focus());
}

function closeModal(id) {
  $(`#${id}`).hidden = true;
  if (!$$('.modal-backdrop').some((m) => !m.hidden)) document.body.style.overflow = '';
  lastFocusedElement?.focus?.();
}

// ---------- Public read-only pricing overview ----------
function renderPublicRatesModal() {
  $('#public-rate-rows').innerHTML = MATERIALS.map((m) => {
    const r = shop.materials[m.id];
    return `<tr><td><strong>${esc(m.fullName)}</strong></td><td style="font-family:var(--font-mono)">¥${r.pricePerKg}/kg</td><td style="font-family:var(--font-mono)">¥${r.machineRate}/h</td><td style="color:var(--muted)">${esc(m.desc)}</td></tr>`;
  }).join('');
  $('#public-shop-contact').textContent = shop.contact ? `商家联系：${shop.contact}` : '商家联系方式可在提交询价或收到回复后确认。';
  const rules = [
    ['起步调机费', formatMoney(shop.baseFee)],
    ['最低起订额', formatMoney(shop.minOrder)],
    ['普通 / 顺丰运费', `¥${shop.shippingStandard} / ¥${shop.shippingSf}`],
    ['满额包邮', shop.freeShippingThreshold > 0 ? `满 ¥${shop.freeShippingThreshold} 免普通/顺丰运费` : '暂不设满额包邮'],
    ['批量折扣', `10 件 ${(shop.discount10 * 10).toFixed(2)} 折 · 50 件 ${(shop.discount50 * 10).toFixed(2)} 折`],
    ['加急费率', `生产费用加收 ${shop.rushRate}%`],
  ];
  $('#public-rule-summary').innerHTML = rules.map(([k, v]) => `<div class="rate-rule-card"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join('');
}

async function syncCloudShop() {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const remote = await fetchCloudShop();
      shop = normalizeShop(remote);
      saveShopLocal();
      quoteMeta = makeQuoteMeta(shop);
      cloudShopLoaded = true;
      renderAll();
      return;
    } catch (err) {
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1200));
      else console.warn('Cloud shop config unavailable:', err?.message);
    }
  }
  cloudShopLoaded = false;
}

function makeClientRequestId() {
  return window.crypto?.randomUUID ? window.crypto.randomUUID() : `req-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

// ---------- Inquiry & tracking ----------
function openInquiryModal() {
  if (!items.length) { toast('请先上传至少一个模型', 'error'); return; }
  const quote = computeQuote(items, order, shop);
  currentClientRequestId = makeClientRequestId();
  currentSubmission = null;
  $('#inquiry-quote-mini').innerHTML = `<div><strong>${items.length} 个模型 · 共 ${quote.totalQuantity} 件</strong><span>云端统一价预估 ¥${quote.total.toFixed(2)} · 提交后生成正式询价单号</span></div><strong>¥${quote.total.toFixed(2)}</strong>`;
  $('#inquiry-form').hidden = false;
  $('#inquiry-result').hidden = true;
  openModal('inquiry-modal');
}

function buildServerReceiptText(data, customer, statusLink) {
  const q = data.quote;
  const lines = [
    `【3D 打印询价回执】${data.inquiryNo}`,
    `接收商家：${shop.shopName}`,
    `当前状态：新询价 · 待商家确认`,
    '',
    `■ 模型明细（共 ${q.totalQuantity} 件）`,
  ];
  (q.lines || []).forEach(({ item, est }, idx) => {
    const m = item.metrics || {};
    const dims = `${Number(m.width || 0).toFixed(1)} × ${Number(m.depth || 0).toFixed(1)} × ${Number(m.height || 0).toFixed(1)} mm`;
    const kindResin = MATERIAL_MAP[item.materialId]?.kind === 'resin';
    const process = kindResin ? `层高 ${item.layerHeight}mm` : `层高 ${item.layerHeight}mm / 填充 ${item.infill}% / ${item.walls} 层壁`;
    lines.push(`${idx + 1}. ${item.name}`);
    lines.push(`   ${dims} ｜ ${est.materialName || item.materialId} · ${item.colorName} · ${process}`);
    lines.push(`   数量 ${item.quantity} 件 ｜ 小计 ${formatMoney(est.lineTotal)}`);
  });
  lines.push('');
  lines.push('■ 商家云端计算金额');
  lines.push(`打印费用：${formatMoney(q.printCost)}`);
  lines.push(`起步调机费：${formatMoney(q.baseFee)}`);
  if (q.rushFee > 0) lines.push(`加急费：${formatMoney(q.rushFee)}`);
  if (q.minimumTopUp > 0) lines.push(`最低起订补差：${formatMoney(q.minimumTopUp)}`);
  lines.push(`配送（${q.shippingLabel}）：${q.shippingFree || q.shippingFee === 0 ? '免运费' : formatMoney(q.shippingFee)}`);
  lines.push(`预估合计：${formatMoney(q.total)}`);
  lines.push('');
  lines.push(`称呼：${customer.name || '未填写'} ｜ 联系方式：${customer.contact}`);
  if (customer.address) lines.push(`地址 / 取件：${customer.address}`);
  if (customer.note) lines.push(`备注：${customer.note}`);
  if (statusLink) lines.push('', `进度查询链接（含私人查询码，请勿公开转发）：${statusLink}`);
  lines.push('', '模型文件未上传至服务器，如需打印请另行将 3D 文件发给商家。');
  return lines.join('\n');
}

const STATUS_LABELS = { new: '新询价 · 待商家确认', contacted: '商家已联系', confirmed: '报价已确认', done: '已完成', closed: '已关闭' };

function renderStatusResult(inquiry) {
  const hasQuoted = inquiry.quotedPrice !== null && inquiry.quotedPrice !== undefined;
  const mainPrice = hasQuoted ? inquiry.quotedPrice : inquiry.totalEstimate;
  const dt = (v) => { try { return new Date(v).toLocaleString('zh-CN', { hour12: false }); } catch { return v; } };
  const itemsHtml = (inquiry.items || []).map((it) => `<div class="status-item-row">
    <div><strong>${esc(it.name)}</strong><br><span>${esc(MATERIAL_MAP[it.materialId]?.name || it.materialId)} · ${esc(it.colorName || '')} · ${it.quantity} 件</span></div>
    <span>${it.metrics ? esc(`${Number(it.metrics.width).toFixed(0)}×${Number(it.metrics.depth).toFixed(0)}×${Number(it.metrics.height).toFixed(0)}mm`) : ''}</span>
  </div>`).join('');
  $('#status-query-result').innerHTML = `<div class="status-card">
    <div class="status-card-head"><div><small>询价单号</small><strong>${esc(inquiry.inquiryNo)}</strong></div><span class="status-pill status-${esc(inquiry.status)}">${esc(STATUS_LABELS[inquiry.status] || inquiry.status)}</span></div>
    <div class="status-card-body">
      <div class="status-price-line"><span>${hasQuoted ? '商家确认报价' : '当前预估报价'}</span><strong>${formatMoney(mainPrice)}</strong></div>
      ${hasQuoted ? `<div style="font-size:11.5px;color:var(--muted);margin-top:-10px">最初预估 ¥${Number(inquiry.totalEstimate).toFixed(2)}</div>` : ''}
      <div class="status-items-list">${itemsHtml}</div>
      ${inquiry.merchantNote ? `<div class="merchant-note-card"><strong>商家说明：</strong>\n${esc(inquiry.merchantNote)}</div>` : ''}
      <div class="status-times"><span>提交时间：${esc(dt(inquiry.createdAt))}</span><span>最近更新：${esc(dt(inquiry.updatedAt))}</span></div>
      ${currentStatusShareUrl ? `<div class="result-status-actions"><button type="button" class="btn btn-dark" data-status-action="copy">复制查询链接</button><button type="button" class="btn btn-outline" data-status-action="share">分享查询链接</button></div>` : ''}
    </div>
  </div>`;
  $('#status-query-result').hidden = false;
}

async function queryInquiryStatus(no, token) {
  no = String(no || '').trim().toUpperCase();
  token = String(token || '').trim();
  if (!no || !token) { toast('请填写询价单号和查询码', 'error'); return; }
  $('#status-no-input').value = no;
  $('#status-token-input').value = token;
  currentStatusShareUrl = inquiryStatusUrl(no, token);
  const btn = $('#status-query-btn');
  btn.disabled = true;
  const oldText = btn.textContent;
  btn.textContent = '正在查询…';
  try {
    const data = await apiFetch('/api/inquiries/status', { method: 'POST', body: { inquiryNo: no, token } });
    renderStatusResult(data.inquiry);
  } catch (err) {
    $('#status-query-result').innerHTML = `<div class="submit-result-banner warning">${esc(err.message || '查询失败')}</div>`;
    $('#status-query-result').hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

function openStatusModal(no = '', token = '', autoQuery = false) {
  if (!no || !token) {
    try {
      const last = JSON.parse(localStorage.getItem('lf-last-inquiry') || 'null');
      if (last?.no && last?.token && !token) { no = last.no; token = last.token; }
    } catch { /* ignore */ }
  }
  $('#status-no-input').value = no || '';
  $('#status-token-input').value = token || '';
  if (!no || !token) $('#status-query-result').hidden = true;
  openModal('status-modal');
  if (autoQuery && no && token) queryInquiryStatus(no, token);
}

// ---------- Event wiring ----------
hydrateIcons();

$('#stage-upload').addEventListener('click', () => $('#file-input').click());
$('#queue-upload').addEventListener('click', () => $('#file-input').click());
$('#drop-strip').addEventListener('click', () => $('#file-input').click());
$('#drop-strip').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file-input').click(); }
});
$('#file-input').addEventListener('change', (e) => handleFiles(e.target.files));
$('#clear-items').addEventListener('click', () => {
  if (!items.length) { toast('模型清单已经是空的'); return; }
  clearAllItems();
  toast('已清空模型清单');
});

$('#queue-list').addEventListener('click', (e) => {
  const removeBtn = e.target.closest('[data-remove-id]');
  if (removeBtn) { removeItem(removeBtn.dataset.removeId); return; }
  if (e.target.closest('[data-empty-upload]')) { $('#file-input').click(); return; }
  if (e.target.closest('[data-load-demo]')) { addDemoItem(true); return; }
  const row = e.target.closest('[data-item-id]');
  if (row) selectItem(row.dataset.itemId);
});
$('#queue-list').addEventListener('keydown', (e) => {
  const row = e.target.closest('[data-item-id]');
  if (row && e.target === row && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    selectItem(row.dataset.itemId);
  }
});

// View presets & toolbar
$$('[data-view]').forEach((btn) => btn.addEventListener('click', () => {
  viewer.frameModel(btn.dataset.view);
  $$('[data-view]').forEach((b) => b.classList.toggle('active', b === btn));
}));
const toolState = { spin: false, wire: false, dims: true, plate: true };
$$('[data-tool]').forEach((btn) => btn.addEventListener('click', () => {
  const tool = btn.dataset.tool;
  if (tool === 'reset') {
    viewer.frameModel('iso');
    $$('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === 'iso'));
    return;
  }
  toolState[tool] = !toolState[tool];
  btn.classList.toggle('active', toolState[tool]);
  if (tool === 'spin') viewer.setAutoRotate(toolState.spin);
  if (tool === 'wire') viewer.setWireframe(toolState.wire);
  if (tool === 'dims') viewer.setShowDimensions(toolState.dims);
  if (tool === 'plate') viewer.setShowPlate(toolState.plate);
}));

// Config controls
$('#material-grid').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-material-id]');
  const item = activeItem();
  if (!btn || !item) return;
  const prevKind = MATERIAL_MAP[item.materialId].kind;
  item.materialId = btn.dataset.materialId;
  const nextKind = MATERIAL_MAP[item.materialId].kind;
  if (prevKind !== nextKind) {
    item.layerHeight = defaultLayerHeight(item.materialId);
    if (nextKind === 'resin' && item.infill !== 100) item.infill = 20;
  }
  updateConfigUI();
  renderQueue();
  renderQuote();
});

$('#color-swatches').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-color-hex]');
  const item = activeItem();
  if (!btn || !item) return;
  const color = COLORS.find((c) => c.hex === btn.dataset.colorHex);
  item.colorHex = color.hex;
  item.colorName = color.name;
  viewer.setColor(item.colorHex);
  updateConfigUI();
  renderQueue();
});

$('#quality-options').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-layer-height]');
  const item = activeItem();
  if (!btn || !item) return;
  item.layerHeight = Number(btn.dataset.layerHeight);
  updateConfigUI();
  renderQueue();
  renderQuote();
});

$('#infill-range').addEventListener('input', (e) => {
  const item = activeItem();
  if (!item) return;
  item.infill = Number(e.target.value);
  $('#infill-value').textContent = `${item.infill}%`;
  $$('[data-infill]').forEach((b) => b.classList.toggle('active', Number(b.dataset.infill) === item.infill));
  renderQueue();
  renderQuote();
});
$$('[data-infill]').forEach((b) => b.addEventListener('click', () => {
  const item = activeItem();
  if (!item) return;
  item.infill = Number(b.dataset.infill);
  updateConfigUI();
  renderQueue();
  renderQuote();
}));

$$('[data-walls]').forEach((b) => b.addEventListener('click', () => {
  const item = activeItem();
  if (!item) return;
  item.walls = Number(b.dataset.walls);
  updateConfigUI();
  renderQuote();
}));

$('#support-toggle').addEventListener('change', (e) => {
  const item = activeItem();
  if (!item) return;
  item.supports = e.target.checked;
  updateConfigUI();
  renderQueue();
  renderQuote();
});

function setQuantity(q) {
  const item = activeItem();
  if (!item) return;
  item.quantity = Math.min(9999, Math.max(1, Math.round(Number(q) || 1)));
  updateConfigUI();
  renderQueue();
  renderQuote();
}
$('#qty-minus').addEventListener('click', () => setQuantity((activeItem()?.quantity || 1) - 1));
$('#qty-plus').addEventListener('click', () => setQuantity((activeItem()?.quantity || 1) + 1));
$('#qty-input').addEventListener('change', (e) => setQuantity(e.target.value));
$$('[data-qty]').forEach((b) => b.addEventListener('click', () => setQuantity(Number(b.dataset.qty))));

$('#unit-select').addEventListener('change', (e) => {
  const item = activeItem();
  if (!item) return;
  item.unit = e.target.value;
  updateGeometryAndRefresh();
});
$('#axis-select').addEventListener('change', (e) => {
  const item = activeItem();
  if (!item) return;
  item.upAxis = e.target.value;
  updateGeometryAndRefresh();
});
let scaleTimer = null;
$('#scale-input').addEventListener('input', (e) => {
  clearTimeout(scaleTimer);
  scaleTimer = setTimeout(() => {
    const item = activeItem();
    if (!item) return;
    item.scalePct = Math.min(1000, Math.max(5, Number(e.target.value) || 100));
    updateGeometryAndRefresh();
  }, 260);
});
$('#reset-scale').addEventListener('click', () => {
  const item = activeItem();
  if (!item) return;
  item.scalePct = 100;
  $('#scale-input').value = 100;
  updateGeometryAndRefresh();
});

$$('[data-shipping]').forEach((b) => b.addEventListener('click', () => {
  order.shipping = b.dataset.shipping;
  renderQuote();
}));
$('#rush-toggle').addEventListener('change', (e) => { order.rush = e.target.checked; renderQuote(); });

// Export & inquiry buttons
$('#export-png').addEventListener('click', handleExportPNG);
$('#export-pdf').addEventListener('click', handleExportPDF);
$('#share-quote').addEventListener('click', handleShareText);
$('#open-inquiry').addEventListener('click', openInquiryModal);
$('#mobile-inquiry').addEventListener('click', openInquiryModal);
$('#mobile-scroll-quote').addEventListener('click', () => $('#quote-card').scrollIntoView({ behavior: 'smooth', block: 'center' }));

// Public pricing overview & tracking
$('#open-settings').addEventListener('click', () => { renderPublicRatesModal(); openModal('settings-modal'); });
$('#track-inquiry').addEventListener('click', () => openStatusModal());

// Share modal
$('#open-share').addEventListener('click', () => {
  $('#clean-share-url').textContent = cleanToolUrl();
  openModal('share-modal');
});
$('#copy-tool-link').addEventListener('click', async () => {
  const ok = await copyText(cleanToolUrl());
  toast(ok ? '报价工具链接已复制' : '复制失败，请长按上方链接手动复制', ok ? 'success' : 'error');
});
$('#share-current-from-modal').addEventListener('click', () => {
  closeModal('share-modal');
  handleExportPNG();
});

// Inquiry form & result
$('#inquiry-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  if (!form.reportValidity()) return;
  const customer = {
    name: $('#inq-name').value.trim(),
    contact: $('#inq-contact').value.trim(),
    address: $('#inq-address').value.trim(),
    note: $('#inq-note').value.trim(),
  };
  if (customer.contact.length < 2) { toast('请填写有效的联系方式', 'error'); return; }
  if (!currentClientRequestId) currentClientRequestId = makeClientRequestId();

  const btn = $('#submit-inquiry-btn');
  btn.disabled = true;
  btn.textContent = '正在提交到商家后台…';
  const itemPayload = items.map((it) => ({
    id: it.id, name: it.name, materialId: it.materialId, colorHex: it.colorHex,
    colorName: it.colorName, layerHeight: it.layerHeight, infill: it.infill,
    walls: it.walls, quantity: it.quantity, supports: it.supports, metrics: it.metrics,
  }));
  const statusBanner = $('#submit-result-banner');
  const statusActions = $('#result-status-actions');

  try {
    const data = await apiFetch('/api/inquiries', {
      method: 'POST',
      body: { clientRequestId: currentClientRequestId, customer, items: itemPayload, order },
      timeoutMs: 20000,
    });
    currentSubmission = data;
    const link = data.lookupToken ? inquiryStatusUrl(data.inquiryNo, data.lookupToken) : '';
    if (link) {
      try { localStorage.setItem('lf-last-inquiry', JSON.stringify({ no: data.inquiryNo, token: data.lookupToken })); } catch { /* ignore */ }
      $('#open-status-link').href = link;
      statusActions.hidden = false;
    } else {
      statusActions.hidden = true;
    }
    lastInquiryText = buildServerReceiptText(data, customer, link);
    statusBanner.className = 'submit-result-banner success';
    statusBanner.textContent = data.duplicate
      ? `该询价此前已提交成功，单号 ${data.inquiryNo}（请勿重复提交）`
      : `已提交到商家后台 · 单号 ${data.inquiryNo} · 云端预估 ${formatMoney(data.quote.total)}。请保存下方进度查询链接。`;
    $('#merchant-contact-box').textContent = data.shopContact
      ? `商家联系方式：${data.shopContact}。商家处理后会在后台更新确认价格和进度说明。`
      : '商家已收到询价参数，处理后会更新状态与确认价格。保存进度查询链接可随时查看。';
  } catch (err) {
    lastInquiryText = buildInquiryText({
      quote: computeQuote(items, order, shop), items, shop, order, meta: quoteMeta, customer,
    });
    statusActions.hidden = true;
    statusBanner.className = 'submit-result-banner warning';
    statusBanner.textContent = `云端提交未成功（${err.message || '网络异常'}）。已为你生成本地询价单，可点击「复制询价信息」或导出 PDF 发给商家。`;
    $('#merchant-contact-box').textContent = shop.contact ? `商家联系方式：${shop.contact}` : '你也可以点击「返回修改」后重试云端提交。';
  }

  $('#ticket-preview').innerHTML = '<pre></pre>';
  $('#ticket-preview pre').textContent = lastInquiryText;
  $('#inquiry-form').hidden = true;
  $('#inquiry-result').hidden = false;
  btn.disabled = false;
  btn.textContent = '提交询价给商家';
});

$('#copy-status-link').addEventListener('click', async () => {
  const link = $('#open-status-link').getAttribute('href') || '';
  const ok = link && await copyText(link);
  toast(ok ? '进度查询链接已复制，建议发到自己微信收藏' : '复制失败，请点击「查看处理进度」后复制地址栏链接', ok ? 'success' : 'error');
});

$('#status-lookup-form').addEventListener('submit', (e) => {
  e.preventDefault();
  queryInquiryStatus($('#status-no-input').value, $('#status-token-input').value);
});
$('#status-query-result').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-status-action]');
  if (!btn || !currentStatusShareUrl) return;
  if (btn.dataset.statusAction === 'copy') {
    const ok = await copyText(currentStatusShareUrl);
    toast(ok ? '进度查询链接已复制' : '复制失败');
  } else if (navigator.share) {
    try { await navigator.share({ title: '我的 3D 打印询价进度', text: '点击查看我的询价处理进度：', url: currentStatusShareUrl }); } catch { /* cancelled */ }
  } else {
    const ok = await copyText(currentStatusShareUrl);
    toast(ok ? '当前浏览器不支持直接分享，已复制链接' : '复制失败');
  }
});

$('#back-inquiry-form').addEventListener('click', () => {
  $('#inquiry-result').hidden = true;
  $('#inquiry-form').hidden = false;
});
$('#copy-inquiry-text').addEventListener('click', async () => {
  const ok = await copyText(lastInquiryText);
  toast(ok ? '询价信息已复制，直接粘贴给商家即可' : '复制失败，请长按文字手动复制', ok ? 'success' : 'error');
});
$('#native-share-inquiry').addEventListener('click', async () => {
  if (navigator.share) {
    try { await navigator.share({ title: `${shop.shopName} · 3D打印询价单`, text: lastInquiryText }); return; }
    catch (err) { if (err?.name === 'AbortError') return; }
  }
  const ok = await copyText(lastInquiryText);
  toast(ok ? '已为你复制询价信息' : '分享失败，请使用复制按钮');
});
$('#result-download-pdf').addEventListener('click', () => {
  withButtonBusy($('#result-download-pdf'), () => exportQuotePDF(getExportArgs()));
});

// Modal close delegation
$$('[data-close]').forEach((btn) => btn.addEventListener('click', () => closeModal(btn.dataset.close)));
$$('.modal-backdrop').forEach((backdrop) => backdrop.addEventListener('click', (e) => {
  if (e.target === backdrop) closeModal(backdrop.id);
}));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const open = $$('.modal-backdrop').filter((m) => !m.hidden);
  if (open.length) closeModal(open[open.length - 1].id);
});

// Drag & drop files
let dragDepth = 0;
const hasFileDrag = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
document.addEventListener('dragenter', (e) => {
  if (!hasFileDrag(e)) return;
  e.preventDefault();
  dragDepth++;
  $('#drop-overlay').hidden = false;
  $('#drop-strip').classList.add('dragging');
});
document.addEventListener('dragover', (e) => {
  if (!hasFileDrag(e)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});
document.addEventListener('dragleave', (e) => {
  if (!hasFileDrag(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    $('#drop-overlay').hidden = true;
    $('#drop-strip').classList.remove('dragging');
  }
});
document.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('#drop-overlay').hidden = true;
  $('#drop-strip').classList.remove('dragging');
  if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
});

// Init
addDemoItem(true);
syncCloudShop();
{
  const params = new URLSearchParams(window.location.search);
  const inquiryNo = params.get('inquiry');
  const lookupToken = params.get('token');
  if (inquiryNo && lookupToken) openStatusModal(inquiryNo, lookupToken, true);
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

// 暴露只读测试辅助钩子，便于自动化检查核心状态
window.__PRINT_QUOTE__ = {
  getState: () => ({ cloudShopLoaded, currentSubmission, items: items.map((it) => ({ ...it, metrics: { ...it.metrics } })), order: { ...order }, shop: JSON.parse(JSON.stringify(shop)), quote: computeQuote(items, order, shop) }),
};
