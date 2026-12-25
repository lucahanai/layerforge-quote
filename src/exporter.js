import { jsPDF } from 'jspdf';
import { formatDims, formatDuration, formatMoney } from './pricing.js';

export function makeQuoteMeta(shop) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const dateKey = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const suffix = String(Math.floor(1000 + Math.random() * 9000));
  const valid = new Date(now.getTime() + shop.validDays * 86400000);
  return {
    quoteNo: `Q-${dateKey}-${suffix}`,
    dateText: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    validUntil: `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())}`,
  };
}

function roundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function fillRound(ctx, x, y, w, h, r, color) {
  roundedRect(ctx, x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
}

function strokeRound(ctx, x, y, w, h, r, color, width = 1) {
  roundedRect(ctx, x, y, w, h, r);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function truncate(text, maxChars) {
  const chars = Array.from(String(text || ''));
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join('')}…` : chars.join('');
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    if (!src) { resolve(null); return; }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export async function drawQuotePoster({ quote, items, shop, imageDataUrl, order, meta = makeQuoteMeta(shop) }) {
  const rowH = 90;
  const maxRows = Math.min(items.length, 12);
  const listBottom = 950 + maxRows * rowH;
  const height = Math.max(1540, listBottom + 540);
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const fontSans = '"Avenir Next", "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';
  const fontMono = '"SFMono-Regular", "JetBrains Mono", Menlo, monospace';

  ctx.fillStyle = '#F4F2EC';
  ctx.fillRect(0, 0, 1080, height);

  // Header
  ctx.fillStyle = '#1D2622';
  ctx.fillRect(0, 0, 1080, 230);
  ctx.fillStyle = '#FF6B45';
  ctx.beginPath();
  ctx.moveTo(66, 74); ctx.lineTo(98, 60); ctx.lineTo(130, 74); ctx.lineTo(98, 88); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#F4F2EC';
  ctx.beginPath();
  ctx.moveTo(66, 88); ctx.lineTo(98, 102); ctx.lineTo(130, 88); ctx.lineTo(130, 96); ctx.lineTo(98, 110); ctx.lineTo(66, 96); ctx.closePath(); ctx.fill();
  ctx.font = `700 36px ${fontSans}`;
  ctx.fillText(truncate(shop.shopName, 18), 150, 92);
  ctx.font = `600 16px ${fontMono}`;
  ctx.fillStyle = 'rgba(244,242,236,.6)';
  ctx.fillText('LAYERFORGE · 3D PRINT QUOTATION', 150, 122);

  ctx.textAlign = 'right';
  ctx.font = `600 19px ${fontMono}`;
  ctx.fillStyle = '#FF6B45';
  ctx.fillText(meta.quoteNo, 1014, 82);
  ctx.font = `400 16px ${fontSans}`;
  ctx.fillStyle = 'rgba(244,242,236,.72)';
  ctx.fillText(`报价日期 ${meta.dateText}  ·  有效至 ${meta.validUntil}`, 1014, 116);
  ctx.textAlign = 'left';

  // Model preview
  const img = await loadImage(imageDataUrl);
  fillRound(ctx, 64, 270, 952, 390, 22, '#1E2824');
  if (img) {
    ctx.save();
    roundedRect(ctx, 64, 270, 952, 390, 22);
    ctx.clip();
    const scale = Math.min(952 / img.width, 390 / img.height);
    const dw = img.width * scale, dh = img.height * scale;
    ctx.drawImage(img, 64 + (952 - dw) / 2, 270 + (390 - dh) / 2, dw, dh);
    ctx.restore();
  }
  fillRound(ctx, 86, 610, 228, 32, 8, 'rgba(20,28,24,.78)');
  ctx.font = `500 14px ${fontMono}`;
  ctx.fillStyle = '#F4F2EC';
  ctx.fillText('3D VIEW · 实时模型预览', 100, 631);

  // Hero price
  fillRound(ctx, 64, 692, 952, 166, 20, '#FFFFFF');
  strokeRound(ctx, 64, 692, 952, 166, 20, 'rgba(27,36,32,.1)');
  ctx.fillStyle = '#1D2622';
  ctx.fillRect(64, 692, 8, 166);
  ctx.font = `600 20px ${fontSans}`;
  ctx.fillStyle = '#69716C';
  ctx.fillText('预估总价（含配送）', 100, 736);
  ctx.font = `700 66px ${fontMono}`;
  ctx.fillStyle = '#1D2622';
  ctx.fillText(`¥ ${quote.total.toFixed(2)}`, 100, 818);

  const statX = 610;
  const stats = [
    ['耗材估算', `${quote.totalWeightG.toFixed(1)} g`],
    ['机时合计', formatDuration(quote.totalHours)],
    ['打印数量', `${quote.totalQuantity} 件`],
  ];
  stats.forEach(([label, value], i) => {
    ctx.font = `500 15px ${fontSans}`;
    ctx.fillStyle = '#767E79';
    ctx.fillText(label, statX + i * 136, 740);
    ctx.font = `700 19px ${fontMono}`;
    ctx.fillStyle = '#1D2622';
    ctx.fillText(truncate(value, 9), statX + i * 136, 776);
  });

  // Items list
  ctx.font = `700 23px ${fontSans}`;
  ctx.fillStyle = '#1D2622';
  ctx.fillText(`模型与工艺明细（${items.length} 个模型）`, 64, 922);

  quote.lines.slice(0, maxRows).forEach(({ item, est }, idx) => {
    const y = 950 + idx * rowH;
    fillRound(ctx, 64, y, 952, rowH - 10, 14, '#FFFFFF');
    fillRound(ctx, 82, y + 20, 40, 40, 10, idx % 2 ? '#EAE8E1' : '#1D2622');
    ctx.font = `700 16px ${fontMono}`;
    ctx.fillStyle = idx % 2 ? '#1D2622' : '#FFFFFF';
    ctx.fillText(String(idx + 1).padStart(2, '0'), 90, y + 46);

    ctx.font = `700 20px ${fontSans}`;
    ctx.fillStyle = '#1D2622';
    ctx.fillText(truncate(item.name, 27), 140, y + 33);

    const params = est.material.kind === 'resin'
      ? `${est.material.name} · ${item.colorName} · 层高 ${item.layerHeight}mm · ${item.supports ? '含支撑' : '无支撑'}`
      : `${est.material.name} · ${item.colorName} · ${item.layerHeight}mm / 填充${item.infill}% / ${item.walls}层壁`;
    ctx.font = `400 15px ${fontSans}`;
    ctx.fillStyle = '#68716B';
    ctx.fillText(truncate(params, 50), 140, y + 62);

    ctx.textAlign = 'right';
    ctx.font = `700 21px ${fontMono}`;
    ctx.fillStyle = '#1D2622';
    ctx.fillText(formatMoney(est.lineTotal), 990, y + 34);
    ctx.font = `400 13px ${fontMono}`;
    ctx.fillStyle = '#737B76';
    const d = item.metrics;
    const sizeText = d ? `${d.width.toFixed(0)}×${d.depth.toFixed(0)}×${d.height.toFixed(0)}` : '';
    ctx.fillText(`${sizeText} · ×${item.quantity}件`, 990, y + 62);
    ctx.textAlign = 'left';
  });

  if (items.length > maxRows) {
    ctx.font = `500 16px ${fontSans}`;
    ctx.fillStyle = '#68716B';
    ctx.fillText(`另有 ${items.length - maxRows} 个模型未展开显示，完整清单见询价文字。`, 72, listBottom + 8);
  }

  // Breakdown & notes
  const panelY = listBottom + 26;
  fillRound(ctx, 64, panelY, 952, 304, 18, '#FFFFFF');
  strokeRound(ctx, 64, panelY, 952, 304, 18, 'rgba(27,36,32,.1)');
  ctx.font = `700 20px ${fontSans}`;
  ctx.fillStyle = '#1D2622';
  ctx.fillText('费用构成', 96, panelY + 42);

  const rows = [
    ['打印费用（已含批量折扣）', formatMoney(quote.printCost)],
    ['起步调机费', formatMoney(quote.baseFee)],
  ];
  if (quote.rushFee > 0) rows.push(['加急服务费', formatMoney(quote.rushFee)]);
  if (quote.minimumTopUp > 0) rows.push(['最低起订补差', formatMoney(quote.minimumTopUp)]);
  rows.push([`配送（${quote.shippingLabel}）`, quote.shippingFree ? '满额免运费' : quote.shippingFee === 0 ? '免运费 / 自取' : formatMoney(quote.shippingFee)]);

  rows.forEach(([label, value], i) => {
    const y = panelY + 82 + i * 34;
    ctx.font = `400 16px ${fontSans}`;
    ctx.fillStyle = '#59635D';
    ctx.fillText(label, 96, y);
    ctx.textAlign = 'right';
    ctx.font = `600 16px ${fontMono}`;
    ctx.fillStyle = '#1D2622';
    ctx.fillText(value, 992, y);
    ctx.textAlign = 'left';
  });

  const first = items[0];
  if (first) {
    ctx.font = `600 16px ${fontSans}`;
    ctx.fillStyle = '#1D2622';
    ctx.fillText('首个模型参考尺寸', 96, panelY + 248);
    ctx.font = `400 14px ${fontMono}`;
    ctx.fillStyle = '#68716B';
    ctx.fillText(truncate(first.metrics ? formatDims(first.metrics) : '', 44), 96, panelY + 276);
  }

  ctx.font = `400 15px ${fontSans}`;
  ctx.fillStyle = '#68716B';
  ctx.fillText(`店铺联系：${shop.contact || '请回复本报价的分享人'}`, 64, height - 106);
  ctx.fillText('说明：以上为几何估算报价，误差约 ±15%，非正式发票或合同。模型文件仅在客户设备本地解析。', 64, height - 76);
  ctx.fillStyle = '#FF6B45';
  ctx.fillRect(64, height - 48, 952, 4);

  return canvas;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function canvasToBlob(canvas, type = 'image/png', quality = 0.94) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('图片生成失败'))), type, quality);
  });
}

export async function exportQuotePNG(args) {
  const meta = args.meta || makeQuoteMeta(args.shop);
  const canvas = await drawQuotePoster({ ...args, meta });
  const blob = await canvasToBlob(canvas);
  downloadBlob(blob, `${meta.quoteNo}-报价单.png`);
  return { canvas, meta, blob };
}

export async function exportQuotePDF(args) {
  const meta = args.meta || makeQuoteMeta(args.shop);
  const canvas = await drawQuotePoster({ ...args, meta });
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const margin = 5;
  const maxW = 210 - margin * 2;
  const maxH = 297 - margin * 2;
  const ratio = canvas.height / canvas.width;
  let w = maxW, h = w * ratio;
  if (h > maxH) { h = maxH; w = h / ratio; }
  const x = (210 - w) / 2;
  const y = (297 - h) / 2;
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', x, y, w, h, undefined, 'FAST');
  pdf.save(`${meta.quoteNo}-报价单.pdf`);
  return meta;
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fallback below */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

export function buildInquiryText({ quote, items, shop, order, meta, customer = {} }) {
  const lines = [];
  lines.push(`【3D 打印询价单】${meta.quoteNo}`);
  lines.push(`报价店铺：${shop.shopName}`);
  lines.push(`报价日期：${meta.dateText}（有效至 ${meta.validUntil}）`);
  lines.push('');
  lines.push(`■ 模型清单（${items.length} 个模型 / 共 ${quote.totalQuantity} 件）`);
  quote.lines.forEach(({ item, est }, idx) => {
    lines.push(`${idx + 1}. ${item.name}`);
    lines.push(`   尺寸：${formatDims(item.metrics)}`);
    const process = est.material.kind === 'resin'
      ? `层高 ${item.layerHeight}mm（树脂实心成型）`
      : `层高 ${item.layerHeight}mm / 填充 ${item.infill}% / 外壁 ${item.walls} 层`;
    lines.push(`   工艺：${est.material.fullName} · ${item.colorName} · ${process} · ${item.supports ? '需要支撑' : '不加支撑'}`);
    lines.push(`   数量：${item.quantity} 件 ｜ 估算 ${est.weightG.toFixed(1)}g/件 · 机时 ${formatDuration(est.hours)}/件 ｜ 小计 ${formatMoney(est.lineTotal)}`);
  });
  lines.push('');
  lines.push('■ 费用明细');
  lines.push(`打印费用：${formatMoney(quote.printCost)}（已含批量折扣）`);
  lines.push(`起步调机费：${formatMoney(quote.baseFee)}`);
  if (quote.rushFee > 0) lines.push(`加急服务费：${formatMoney(quote.rushFee)}`);
  if (quote.minimumTopUp > 0) lines.push(`最低起订补差：${formatMoney(quote.minimumTopUp)}`);
  lines.push(`配送：${quote.shippingLabel}（${quote.shippingFree ? '满额免运费' : quote.shippingFee ? formatMoney(quote.shippingFee) : '免运费'}）`);
  lines.push(`预估总价：${formatMoney(quote.total)}`);
  lines.push(`预估总耗材 ${quote.totalWeightG.toFixed(1)}g ｜ 预计机时 ${formatDuration(quote.totalHours)}`);
  lines.push('');
  lines.push(`■ 客户与交付信息`);
  lines.push(`称呼：${customer.name || '未填写'}`);
  lines.push(`联系方式：${customer.contact || '未填写'}`);
  lines.push(`地址 / 取件说明：${customer.address || (order.shipping === 'pickup' ? '到店自取，时间待确认' : '待补充')}`);
  if (customer.note) lines.push(`备注要求：${customer.note}`);
  lines.push('');
  lines.push('注：模型在本地浏览器解析，价格为几何估算（误差约 ±15%），最终价格以商家真实切片确认为准。');
  return lines.join('\n');
}
