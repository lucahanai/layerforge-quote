import './style.css';
import './admin.css';
import { icon, hydrateIcons } from './icons.js';
import { apiFetch } from './api.js';
import { MATERIALS, MATERIAL_MAP, normalizeShop, formatMoney, formatDims } from './pricing.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (v) => String(v ?? '').replace(/[&<>'"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[ch]));
const STATUS_LABELS = { all: '全部', new: '新询价', contacted: '已联系', confirmed: '报价已确认', done: '已完成', closed: '已关闭' };
const SHIPPING_LABELS = { pickup: '到店自取', standard: '普通快递', sf: '顺丰快递' };

let token = sessionStorage.getItem('lf-admin-token') || '';
let inquiries = [];
let selectedNo = null;
let currentDetail = null;
let statusFilter = 'all';
let searchQuery = '';
let totalFiltered = 0;
let counts = { all: 0, new: 0, contacted: 0, confirmed: 0, done: 0, closed: 0 };
let detailRequestSeq = 0;

function toast(message, type = 'success') {
  const root = $('#toast-root');
  Array.from(root.children).forEach((child) => { if (child.textContent.trim() === message) child.remove(); });
  while (root.children.length >= 3) root.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${icon(type === 'error' ? 'alert' : 'check', 17)}<span>${esc(message)}</span>`;
  root.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 200); }, 3300);
}

async function adminApi(path, options = {}) {
  try {
    return await apiFetch(path, { ...options, token });
  } catch (err) {
    if (err.status === 401 && token) {
      logout(false);
      $('#login-error').textContent = '登录凭证无效或已失效，请重新输入管理密码。';
      $('#login-error').hidden = false;
    }
    throw err;
  }
}

const dt = (iso) => {
  try { return new Date(iso).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }); }
  catch { return String(iso || ''); }
};

function showLogin() {
  $('#login-view').hidden = false;
  $('#dashboard-view').hidden = true;
  $('#admin-open-settings').hidden = true;
  $('#admin-logout').hidden = true;
  $('#admin-token-input').value = token || '';
}

function showDashboard() {
  $('#login-view').hidden = true;
  $('#dashboard-view').hidden = false;
  $('#admin-open-settings').hidden = false;
  $('#admin-logout').hidden = false;
}

function logout(showMessage = true) {
  token = '';
  sessionStorage.removeItem('lf-admin-token');
  inquiries = [];
  currentDetail = null;
  selectedNo = null;
  showLogin();
  if (showMessage) toast('已退出商家后台');
}

async function loadInquiries({ append = false, keepDetail = false } = {}) {
  const offset = append ? inquiries.length : 0;
  const params = new URLSearchParams({ limit: '50', offset: String(offset) });
  if (statusFilter !== 'all') params.set('status', statusFilter);
  if (searchQuery) params.set('q', searchQuery);
  const data = await adminApi(`/api/admin/inquiries?${params}`);
  inquiries = append ? [...inquiries, ...data.inquiries] : data.inquiries;
  totalFiltered = data.total;
  counts = data.counts || counts;

  $('#kpi-new').textContent = counts.new || 0;
  $('#kpi-contacted').textContent = counts.contacted || 0;
  $('#kpi-confirmed').textContent = counts.confirmed || 0;
  $('#kpi-total').textContent = counts.all || 0;
  $('#inbox-total-label').textContent = `${totalFiltered} 条`;
  $$('[data-count]').forEach((el) => { el.textContent = counts[el.dataset.count] ?? 0; });
  $('#load-more-inquiries').hidden = inquiries.length >= totalFiltered;

  renderInboxList();
  if (!keepDetail) {
    const next = inquiries.find((x) => x.inquiryNo === selectedNo) || inquiries[0];
    if (next) selectInquiry(next.inquiryNo, false);
    else {
      selectedNo = null;
      currentDetail = null;
      $('#detail-empty').hidden = false;
      $('#detail-content').hidden = true;
      $('#detail-content').innerHTML = '';
    }
  }
}

function renderInboxList() {
  const root = $('#admin-inquiry-list');
  if (!inquiries.length) {
    root.innerHTML = `<div class="inbox-empty">${searchQuery || statusFilter !== 'all' ? '没有符合筛选条件的询价单。' : '还没有客户提交询价。<br>把报价工具链接发给客户即可开始使用。'}</div>`;
    return;
  }
  root.innerHTML = inquiries.map((it) => {
    const price = it.quotedPrice !== null && it.quotedPrice !== undefined ? it.quotedPrice : it.totalEstimate;
    return `<button type="button" class="inbox-item ${it.inquiryNo === selectedNo ? 'active' : ''}" data-inquiry-no="${esc(it.inquiryNo)}">
      <div class="inbox-item-top"><span class="inbox-no">${esc(it.inquiryNo)}</span><span class="status-pill status-${esc(it.status)}">${esc(STATUS_LABELS[it.status] || it.status)}</span></div>
      <div class="inbox-person"><strong>${esc(it.customerName || '未留称呼')}</strong><span>${esc(it.customerContact)}</span></div>
      <div class="inbox-bottom"><span>${it.itemCount} 个模型 · ${esc(dt(it.createdAt))}</span><span class="inbox-price">${formatMoney(price)}</span></div>
    </button>`;
  }).join('');
}

function buildDetailText(d) {
  const q = d.quote || {};
  const lines = [
    `询价单号：${d.inquiryNo}`,
    `状态：${STATUS_LABELS[d.status] || d.status}`,
    `客户：${d.customer.name || '未填写'}（${d.customer.contact}）`,
    `配送：${SHIPPING_LABELS[d.shipping] || d.order?.shipping || ''}${d.order?.rush ? ' · 加急' : ''}`,
    `地址/取件：${d.customer.address || '未填写'}`,
    `备注：${d.customer.note || '无'}`,
    '',
  ];
  d.items.forEach((it, idx) => {
    const est = q.lines?.[idx]?.est;
    lines.push(`${idx + 1}. ${it.name} · ${formatDims(it.metrics)} · ${it.quantity} 件`);
    lines.push(`   ${MATERIAL_MAP[it.materialId]?.name || it.materialId} / ${it.colorName} / 层高 ${it.layerHeight}${MATERIAL_MAP[it.materialId]?.kind === 'resin' ? '' : ` / 填充 ${it.infill}% / ${it.walls}层壁`} / ${it.supports ? '支撑' : '无支撑'}${est ? ` / 小计 ¥${Number(est.lineTotal).toFixed(2)}` : ''}`);
  });
  lines.push('', `预估总价：¥${Number(q.total || 0).toFixed(2)}`, `确认报价：${d.quotedPrice !== null && d.quotedPrice !== undefined ? `¥${Number(d.quotedPrice).toFixed(2)}` : '未填写'}`);
  lines.push('注：模型文件未上传服务器，需另外向客户索取 3D 模型文件。');
  return lines.join('\n');
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* ignore */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* ignore */ }
  ta.remove();
  return ok;
}

async function selectInquiry(no, scrollOnMobile = false) {
  const requestSeq = ++detailRequestSeq;
  selectedNo = no;
  $$('.inbox-item').forEach((el) => el.classList.toggle('active', el.dataset.inquiryNo === no));
  $('#detail-empty').hidden = true;
  $('#detail-content').hidden = false;
  $('#detail-content').innerHTML = '<div class="detail-empty"><div class="spinner" style="border-color:#ddd;border-top-color:#1d2622"></div><span>正在读取详情…</span></div>';
  try {
    const data = await adminApi(`/api/admin/inquiries/${encodeURIComponent(no)}`);
    if (selectedNo !== no || requestSeq !== detailRequestSeq) return; // 忽略已过期详情响应
    currentDetail = data.inquiry;
    renderDetail(currentDetail);
    if (scrollOnMobile && window.innerWidth <= 800) $('#admin-detail-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    if (err.status !== 401) {
      $('#detail-content').innerHTML = `<div class="detail-empty"><strong>读取失败</strong><span>${esc(err.message)}</span></div>`;
    }
  }
}

function renderDetail(d) {
  const q = d.quote || { lines: [], total: 0 };
  const shipping = SHIPPING_LABELS[d.order?.shipping || d.shipping] || '到店自取';
  const rowsHtml = d.items.map((it, idx) => {
    const mat = MATERIAL_MAP[it.materialId];
    const est = q.lines?.[idx]?.est;
    const params = mat?.kind === 'resin' ? `层高 ${it.layerHeight}mm · 实心` : `层高 ${it.layerHeight}mm · 填充 ${it.infill}% · ${it.walls} 层壁`;
    return `<tr>
      <td data-label="模型与尺寸"><strong>${esc(it.name)}</strong><small>${esc(formatDims(it.metrics))}</small></td>
      <td data-label="材料颜色">${esc(mat?.name || it.materialId)}<small>${esc(it.colorName || '')}</small></td>
      <td data-label="工艺参数">${esc(params)}<small>${it.supports ? '含支撑' : '无支撑'}</small></td>
      <td data-label="数量" style="font-family:var(--font-mono)">× ${it.quantity}</td>
      <td data-label="小计" style="font-family:var(--font-mono)">${est ? formatMoney(est.lineTotal) : '—'}</td>
    </tr>`;
  }).join('');

  $('#detail-content').innerHTML = `
    <div class="detail-head">
      <div><span class="modal-eyebrow">INQUIRY DETAIL</span><h2>${esc(d.inquiryNo)}</h2><p>提交：${esc(new Date(d.createdAt).toLocaleString('zh-CN', { hour12: false }))} · 更新：${esc(dt(d.updatedAt))}</p></div>
      <div class="detail-actions-top">
        <button type="button" class="btn btn-outline btn-compact" id="copy-detail-summary">复制参数摘要</button>
        <span class="status-pill status-${esc(d.status)}">${esc(STATUS_LABELS[d.status] || d.status)}</span>
      </div>
    </div>
    <div class="detail-body">
      <div>
        <div class="detail-section">
          <h3>客户与交付信息 <button type="button" class="btn btn-text btn-compact" id="copy-customer-contact">复制联系方式</button></h3>
          <div class="customer-info-box">
            <div class="customer-info-row"><span>客户称呼</span><strong>${esc(d.customer.name || '未填写')}</strong></div>
            <div class="customer-info-row"><span>联系方式</span><strong>${esc(d.customer.contact)}</strong></div>
            <div class="customer-info-row"><span>配送方式</span><strong>${esc(shipping)}${d.order?.rush ? ' · 加急打印' : ''}</strong></div>
            <div class="customer-info-row"><span>地址 / 取件说明</span><strong>${esc(d.customer.address || '未填写')}</strong></div>
            ${d.customer.note ? `<div class="customer-note-box"><b>客户备注：</b>${esc(d.customer.note)}</div>` : ''}
          </div>
        </div>
        <div class="detail-section">
          <h3>模型与工艺参数（${d.items.length} 项）</h3>
          <div class="model-notice">模型文件本身不上传服务器。确认生产前请根据客户联系方式向其索取 STL / 3MF 原文件。</div>
          <div class="detail-items-table-wrap"><table class="detail-items-table">
            <thead><tr><th>模型 / 尺寸</th><th>材料颜色</th><th>工艺参数</th><th>数量</th><th>小计</th></tr></thead>
            <tbody>${rowsHtml}</tbody>
          </table></div>
        </div>
        <div class="detail-price-mini">
          <div><span>最初预估总价（云端计算）</span><strong style="font-family:var(--font-mono)">${formatMoney(q.total || 0)}</strong></div>
          <div><span>耗材 / 机时估算</span><span>${Number(q.totalWeightG || 0).toFixed(1)} g · ${Number(q.totalHours || 0).toFixed(1)} h</span></div>
        </div>
      </div>

      <div class="merchant-edit-card">
        <h3>商家处理与报价</h3>
        <form class="merchant-edit-form" id="detail-edit-form">
          <label>处理状态
            <select id="detail-status">${Object.entries(STATUS_LABELS).filter(([k]) => k !== 'all').map(([k, label]) => `<option value="${k}" ${d.status === k ? 'selected' : ''}>${label}</option>`).join('')}</select>
          </label>
          <label>最终确认报价（¥）
            <input type="number" id="detail-quoted-price" min="0" max="10000000" step="0.01" value="${d.quotedPrice !== null && d.quotedPrice !== undefined ? d.quotedPrice : ''}" placeholder="例如：${Number(q.total || 0).toFixed(2)}" />
            <small>填写后，客户查询进度时会看到“商家确认报价”</small>
          </label>
          <label>给客户的进度说明
            <textarea id="detail-merchant-note" rows="3" maxlength="1000" placeholder="例如：已核对模型尺寸，预计周五可发货。客户查询进度时可见。">${esc(d.merchantNote || '')}</textarea>
          </label>
          <label>内部备注（客户不可见）
            <textarea id="detail-internal-note" rows="3" maxlength="1000" placeholder="例如：机台排期、切片注意事项等">${esc(d.internalNote || '')}</textarea>
          </label>
          <button type="submit" class="btn btn-dark btn-lg full-width" id="save-detail-btn">保存处理结果</button>
          <button type="button" class="btn btn-danger full-width" id="delete-inquiry-btn">删除此测试/无效询价</button>
        </form>
      </div>
    </div>`;

  $('#copy-customer-contact').addEventListener('click', async () => {
    const ok = await copyText(d.customer.contact);
    toast(ok ? '客户联系方式已复制' : '复制失败');
  });
  $('#copy-detail-summary').addEventListener('click', async () => {
    const ok = await copyText(buildDetailText(d));
    toast(ok ? '参数摘要已复制' : '复制失败');
  });
  $('#detail-edit-form').addEventListener('submit', saveCurrentDetail);
  $('#delete-inquiry-btn').addEventListener('click', deleteCurrentDetail);
}

async function saveCurrentDetail(e) {
  e.preventDefault();
  if (!currentDetail) return;
  detailRequestSeq++; // 保存期间返回的旧详情请求不再覆盖表单
  const btn = $('#save-detail-btn');
  btn.disabled = true;
  btn.textContent = '正在保存…';
  const priceVal = $('#detail-quoted-price').value.trim();
  try {
    const data = await adminApi(`/api/admin/inquiries/${encodeURIComponent(currentDetail.inquiryNo)}`, {
      method: 'PATCH',
      body: {
        status: $('#detail-status').value,
        quotedPrice: priceVal === '' ? null : Number(priceVal),
        merchantNote: $('#detail-merchant-note').value,
        internalNote: $('#detail-internal-note').value,
      },
    });
    currentDetail = data.inquiry;
    renderDetail(currentDetail);
    await loadInquiries({ keepDetail: true });
    toast('处理状态和报价已保存，客户刷新进度即可看到');
  } catch (err) {
    toast(err.message || '保存失败', 'error');
  } finally {
    const currentBtn = $('#save-detail-btn');
    if (currentBtn) { currentBtn.disabled = false; currentBtn.textContent = '保存处理结果'; }
  }
}

async function deleteCurrentDetail() {
  if (!currentDetail) return;
  detailRequestSeq++;
  if (!window.confirm(`确定删除询价单 ${currentDetail.inquiryNo} 吗？此操作不可恢复。`)) return;
  try {
    await adminApi(`/api/admin/inquiries/${encodeURIComponent(currentDetail.inquiryNo)}`, { method: 'DELETE' });
    selectedNo = null;
    currentDetail = null;
    $('#detail-content').hidden = true;
    $('#detail-content').innerHTML = '';
    $('#detail-empty').hidden = false;
    await loadInquiries();
    toast('询价单已删除');
  } catch (err) {
    toast(err.message || '删除失败', 'error');
  }
}

async function exportCsv() {
  const btn = $('#export-csv');
  btn.disabled = true;
  try {
    let all = [];
    let offset = 0;
    while (all.length < 1000) {
      const params = new URLSearchParams({ limit: '100', offset: String(offset) });
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (searchQuery) params.set('q', searchQuery);
      const data = await adminApi(`/api/admin/inquiries?${params}`);
      all = all.concat(data.inquiries);
      offset += data.inquiries.length;
      if (offset >= data.total || data.inquiries.length === 0) break;
    }
    const cell = (v) => {
      let s = String(v ?? '');
      if (/^[=+\-@]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const header = ['询价单号', '提交时间', '状态', '客户称呼', '联系方式', '数量项数', '预估总价', '确认报价', '配送', '加急'];
    const rows = all.map((it) => [it.inquiryNo, it.createdAt, STATUS_LABELS[it.status] || it.status, it.customerName, it.customerContact, it.itemCount, it.totalEstimate.toFixed(2), it.quotedPrice === null ? '' : Number(it.quotedPrice).toFixed(2), SHIPPING_LABELS[it.shipping] || it.shipping, it.rush ? '是' : '否']);
    const csv = '\ufeff' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `询价记录-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    toast(`已导出 ${all.length} 条询价记录`);
  } catch (err) {
    toast(err.message || '导出失败', 'error');
  } finally {
    btn.disabled = false;
  }
}

// ---------- 云端价格设置 ----------
function openModal(id) { $(`#${id}`).hidden = false; document.body.style.overflow = 'hidden'; }
function closeModal(id) { $(`#${id}`).hidden = true; document.body.style.overflow = ''; }

async function openShopSettings() {
  try {
    const data = await apiFetch('/api/shop');
    const s = normalizeShop(data.shop);
    $('#as-name').value = s.shopName;
    $('#as-contact').value = s.contact;
    $('#as-valid-days').value = s.validDays;
    $('#as-base-fee').value = s.baseFee;
    $('#as-min-order').value = s.minOrder;
    $('#as-ship-standard').value = s.shippingStandard;
    $('#as-ship-sf').value = s.shippingSf;
    $('#as-free-shipping').value = s.freeShippingThreshold;
    $('#as-rush-rate').value = s.rushRate;
    $('#as-discount-10').value = s.discount10;
    $('#as-discount-50').value = s.discount50;
    $('#as-material-rows').innerHTML = MATERIALS.map((m) => `<tr>
      <td><strong>${esc(m.fullName)}</strong></td>
      <td><input type="number" min="0" max="100000" step="1" data-as-price="${m.id}" value="${s.materials[m.id].pricePerKg}" required /></td>
      <td><input type="number" min="0" max="10000" step="0.5" data-as-rate="${m.id}" value="${s.materials[m.id].machineRate}" required /></td>
      <td style="font-family:var(--font-mono);color:var(--muted)">${m.density} g/cm³</td>
    </tr>`).join('');
    openModal('admin-settings-modal');
  } catch (err) {
    toast(err.message || '读取价格配置失败', 'error');
  }
}

$('#admin-shop-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!e.currentTarget.reportValidity()) return;
  const materials = {};
  for (const m of MATERIALS) {
    materials[m.id] = { pricePerKg: Number($(`[data-as-price="${m.id}"]`).value), machineRate: Number($(`[data-as-rate="${m.id}"]`).value) };
  }
  const next = normalizeShop({
    shopName: $('#as-name').value, contact: $('#as-contact').value, validDays: Number($('#as-valid-days').value),
    baseFee: Number($('#as-base-fee').value), minOrder: Number($('#as-min-order').value),
    shippingStandard: Number($('#as-ship-standard').value), shippingSf: Number($('#as-ship-sf').value),
    freeShippingThreshold: Number($('#as-free-shipping').value), rushRate: Number($('#as-rush-rate').value),
    discount10: Number($('#as-discount-10').value), discount50: Number($('#as-discount-50').value), materials,
  });
  const btn = $('#save-admin-shop');
  btn.disabled = true;
  try {
    await adminApi('/api/admin/shop', { method: 'PUT', body: { shop: next } });
    closeModal('admin-settings-modal');
    toast('云端报价标准已更新，客户打开或刷新页面自动生效');
  } catch (err) {
    toast(err.message || '保存失败', 'error');
  } finally {
    btn.disabled = false;
  }
});

$('#copy-public-shop-link').addEventListener('click', async () => {
  const url = new URL('./index.html', window.location.href);
  const ok = await copyText(url.toString());
  toast(ok ? '客户报价主页链接已复制' : '复制失败');
});

// ---------- 登录与筛选事件 ----------
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  token = $('#admin-token-input').value.trim();
  if (!token) return;
  const btn = $('#login-submit');
  btn.disabled = true; btn.textContent = '正在验证…';
  try {
    await adminApi('/api/admin/inquiries?limit=1');
    sessionStorage.setItem('lf-admin-token', token);
    $('#login-error').hidden = true;
    showDashboard();
    await loadInquiries();
  } catch (err) {
    token = '';
    sessionStorage.removeItem('lf-admin-token');
    $('#login-error').textContent = err.status === 401 ? '管理密码不正确，请检查后重试。' : (err.message || '网络连接失败');
    $('#login-error').hidden = false;
  } finally {
    btn.disabled = false; btn.textContent = '进入后台';
  }
});

$('#admin-logout').addEventListener('click', () => logout(true));
$('#admin-open-settings').addEventListener('click', openShopSettings);
$$('[data-admin-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.adminClose)));
$$('#admin-settings-modal.modal-backdrop').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) closeModal(m.id); }));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#admin-settings-modal').hidden) closeModal('admin-settings-modal');
});

$('#admin-status-tabs').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-status]');
  if (!btn) return;
  statusFilter = btn.dataset.status;
  $$('#admin-status-tabs button').forEach((b) => b.classList.toggle('active', b === btn));
  try { await loadInquiries(); } catch (err) { if (err.status !== 401) toast(err.message, 'error'); }
});

let searchTimer = null;
$('#admin-search-input').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    searchQuery = e.target.value.trim();
    try { await loadInquiries(); } catch (err) { if (err.status !== 401) toast(err.message, 'error'); }
  }, 300);
});

$('#admin-inquiry-list').addEventListener('click', (e) => {
  const item = e.target.closest('[data-inquiry-no]');
  if (item) selectInquiry(item.dataset.inquiryNo, true);
});
$('#refresh-list').addEventListener('click', async () => {
  try { await loadInquiries({ keepDetail: Boolean(selectedNo) }); if (selectedNo) selectInquiry(selectedNo); toast('列表已刷新'); }
  catch (err) { if (err.status !== 401) toast(err.message, 'error'); }
});
$('#load-more-inquiries').addEventListener('click', async () => {
  try { await loadInquiries({ append: true, keepDetail: true }); } catch (err) { toast(err.message, 'error'); }
});
$('#export-csv').addEventListener('click', exportCsv);

hydrateIcons();

// 已有会话 token 时自动验证
(async () => {
  if (!token) { showLogin(); return; }
  try {
    await adminApi('/api/admin/inquiries?limit=1');
    showDashboard();
    await loadInquiries();
  } catch {
    token = '';
    sessionStorage.removeItem('lf-admin-token');
    showLogin();
  }
})();

window.__ADMIN_APP__ = {
  getState: () => ({ authenticated: Boolean(token && !$('#dashboard-view').hidden), selectedNo, totalFiltered, counts: { ...counts } }),
};
