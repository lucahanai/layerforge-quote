export const MATERIALS = [
  { id: 'pla', name: 'PLA', fullName: 'PLA 环保塑料', kind: 'fdm', pricePerKg: 65, machineRate: 10, density: 1.24, flowRate: 11.5, desc: '易成型 · 日常原型' },
  { id: 'petg', name: 'PETG', fullName: 'PETG 耐候塑料', kind: 'fdm', pricePerKg: 75, machineRate: 12, density: 1.27, flowRate: 9.0, desc: '韧性好 · 耐温略高' },
  { id: 'abs', name: 'ABS', fullName: 'ABS 工程塑料', kind: 'fdm', pricePerKg: 80, machineRate: 13, density: 1.04, flowRate: 10.0, desc: '抗冲击 · 可后处理' },
  { id: 'tpu', name: 'TPU', fullName: 'TPU 柔性材料', kind: 'fdm', pricePerKg: 95, machineRate: 15, density: 1.21, flowRate: 5.2, desc: '高弹性 · 软胶减震' },
  { id: 'resin', name: '光敏树脂', fullName: '高精度光敏树脂', kind: 'resin', pricePerKg: 155, machineRate: 24, density: 1.10, flowRate: 0, desc: '高精度 · 细节光滑' },
];

export const MATERIAL_MAP = Object.fromEntries(MATERIALS.map((m) => [m.id, m]));

export const COLORS = [
  { name: '熔岩橙', hex: '#D95332' },
  { name: '象牙白', hex: '#EAE7DE', checkColor: '#1b2420' },
  { name: '曜石黑', hex: '#262B28' },
  { name: '冰川蓝', hex: '#4E82B8' },
  { name: '鼠尾草绿', hex: '#7E9B85' },
  { name: '钛银灰', hex: '#8C9494' },
  { name: '柠檬黄', hex: '#E7C548', checkColor: '#1b2420' },
  { name: '雾紫灰', hex: '#9B8CB4' },
  { name: '半透自然', hex: '#BFCBC5' },
];

export const DEFAULT_SHOP = Object.freeze({
  shopName: '层造制造',
  contact: '',
  validDays: 7,
  baseFee: 8,
  minOrder: 19.9,
  shippingStandard: 10,
  shippingSf: 22,
  freeShippingThreshold: 199,
  rushRate: 30,
  discount10: 0.95,
  discount50: 0.88,
  materials: Object.fromEntries(MATERIALS.map((m) => [m.id, { pricePerKg: m.pricePerKg, machineRate: m.machineRate }])),
});

const clamp = (n, min, max, fallback) => {
  const value = Number(n);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
};

export function normalizeShop(input = {}) {
  const base = JSON.parse(JSON.stringify(DEFAULT_SHOP));
  if (!input || typeof input !== 'object') return base;
  if (typeof input.shopName === 'string' && input.shopName.trim()) base.shopName = input.shopName.trim().slice(0, 24);
  if (typeof input.contact === 'string') base.contact = input.contact.trim().slice(0, 60);
  base.validDays = Math.round(clamp(input.validDays, 1, 90, base.validDays));
  base.baseFee = clamp(input.baseFee, 0, 10000, base.baseFee);
  base.minOrder = clamp(input.minOrder, 0, 10000, base.minOrder);
  base.shippingStandard = clamp(input.shippingStandard, 0, 1000, base.shippingStandard);
  base.shippingSf = clamp(input.shippingSf, 0, 1000, base.shippingSf);
  base.freeShippingThreshold = clamp(input.freeShippingThreshold, 0, 100000, base.freeShippingThreshold);
  base.rushRate = clamp(input.rushRate, 0, 300, base.rushRate);
  base.discount10 = clamp(input.discount10, 0.3, 1, base.discount10);
  base.discount50 = clamp(input.discount50, 0.3, 1, base.discount50);
  for (const m of MATERIALS) {
    const override = input.materials?.[m.id];
    if (!override) continue;
    base.materials[m.id] = {
      pricePerKg: clamp(override.pricePerKg, 0, 100000, m.pricePerKg),
      machineRate: clamp(override.machineRate, 0, 10000, m.machineRate),
    };
  }
  return base;
}

export function encodeShopConfig(shop) {
  const bytes = new TextEncoder().encode(JSON.stringify(normalizeShop(shop)));
  let binary = '';
  bytes.forEach((b) => { binary += String.fromCharCode(b); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeShopConfig(encoded) {
  try {
    const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return normalizeShop(parsed);
  } catch {
    return null;
  }
}

export function getMaterialRates(materialId, shop) {
  const mat = MATERIAL_MAP[materialId] || MATERIAL_MAP.pla;
  return { material: mat, ...shop.materials[mat.id] };
}

export function defaultLayerHeight(materialId) {
  return materialId === 'resin' ? 0.05 : 0.2;
}

export function qualityOptions(materialId) {
  if (materialId === 'resin') {
    return [
      { label: '高精', value: 0.03, hint: '0.03 mm' },
      { label: '标准', value: 0.05, hint: '0.05 mm' },
      { label: '快速', value: 0.1, hint: '0.10 mm' },
    ];
  }
  return [
    { label: '精细', value: 0.12, hint: '0.12 mm' },
    { label: '均衡', value: 0.2, hint: '0.20 mm' },
    { label: '快速', value: 0.28, hint: '0.28 mm' },
  ];
}

export function unitScale(unit) {
  return { mm: 1, cm: 10, m: 1000, inch: 25.4 }[unit] || 1;
}

export function computeGeometryStats(geometry) {
  const pos = geometry.attributes.position;
  const array = pos.array;
  const count = pos.count;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let areaMm2 = 0;
  let signedVolume = 0;

  for (let i = 0; i < count; i += 1) {
    const x = array[i * 3], y = array[i * 3 + 1], z = array[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  const stride = count > 900000 ? 3 : 1; // 超大模型抽样体积/面积，避免界面卡死
  const sampledTriangles = Math.ceil(count / 3 / stride);
  for (let t = 0; t < Math.floor(count / 3); t += stride) {
    const i0 = t * 9, i1 = i0 + 3, i2 = i0 + 6;
    const ax = array[i0], ay = array[i0 + 1], az = array[i0 + 2];
    const bx = array[i1], by = array[i1 + 1], bz = array[i1 + 2];
    const cx = array[i2], cy = array[i2 + 1], cz = array[i2 + 2];
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const crossX = aby * acz - abz * acy;
    const crossY = abz * acx - abx * acz;
    const crossZ = abx * acy - aby * acx;
    areaMm2 += 0.5 * Math.sqrt(crossX * crossX + crossY * crossY + crossZ * crossZ);
    signedVolume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }

  const sampleScale = Math.floor(count / 3) / Math.max(1, sampledTriangles);
  const width = Math.max(0.01, maxX - minX);
  const depth = Math.max(0.01, maxZ - minZ);
  const height = Math.max(0.01, maxY - minY);
  return {
    width, depth, height,
    volumeMm3: Math.max(0.01, Math.abs(signedVolume) * sampleScale),
    volumeCm3: Math.max(0, Math.abs(signedVolume) * sampleScale / 1000),
    surfaceAreaMm2: Math.max(0, areaMm2 * sampleScale),
    surfaceAreaCm2: Math.max(0, areaMm2 * sampleScale / 100),
    triangles: Math.floor(count / 3),
  };
}

export function analyzeMeshHealth(geometry) {
  const count = geometry.attributes.position.count;
  if (count / 3 > 200000) return { checked: false, boundaryEdges: null };
  const arr = geometry.attributes.position.array;
  const vertexKeys = new Array(count);
  const coordKey = (n) => Math.round(n * 100);
  for (let i = 0; i < count; i++) {
    vertexKeys[i] = `${coordKey(arr[i * 3])},${coordKey(arr[i * 3 + 1])},${coordKey(arr[i * 3 + 2])}`;
  }
  const edges = new Map();
  for (let i = 0; i < count; i += 3) {
    const v0 = vertexKeys[i], v1 = vertexKeys[i + 1], v2 = vertexKeys[i + 2];
    const pairs = [[v0, v1], [v1, v2], [v2, v0]];
    for (const [a, b] of pairs) {
      if (a === b) continue;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      edges.set(key, (edges.get(key) || 0) + 1);
    }
  }
  let boundaryEdges = 0;
  for (const n of edges.values()) if (n % 2 === 1) boundaryEdges++;
  return { checked: true, boundaryEdges };
}

export function quantityDiscount(quantity, shop) {
  const qty = Math.max(1, Number(quantity) || 1);
  if (qty >= 50) return shop.discount50;
  if (qty >= 20) return (shop.discount10 + shop.discount50) / 2;
  if (qty >= 10) return shop.discount10;
  return 1;
}

export function estimateItem(item, shop) {
  const { material, pricePerKg, machineRate } = getMaterialRates(item.materialId, shop);
  const stats = item.metrics || { width: 50, depth: 50, height: 50, volumeMm3: 125000, surfaceAreaMm2: 15000 };
  const lh = Math.max(0.02, Number(item.layerHeight) || 0.2);
  const layers = Math.max(1, Math.ceil(stats.height / lh));
  const solidMm3 = Math.max(0, stats.volumeMm3);

  let effectiveExtrusionMm3 = solidMm3;
  let hours = 0;
  if (material.kind === 'resin') {
    effectiveExtrusionMm3 = solidMm3 * (item.supports ? 1.2 : 1);
    hours = (layers * 7.2) / 3600 + 0.12; // 曝光 + 离型升降约 7.2 秒/层
  } else {
    const wallThicknessMm = Math.max(0.42, (Number(item.walls) || 3) * 0.42 * 2);
    const shellMm3 = Math.min(solidMm3 * 0.9, stats.surfaceAreaMm2 * wallThicknessMm * 0.72);
    const coreMm3 = Math.max(0, solidMm3 - shellMm3) * ((Number(item.infill) || 20) / 100) * 0.88;
    effectiveExtrusionMm3 = (shellMm3 + coreMm3) * 1.06 * (item.supports ? 1.12 : 1);
    const layerFactor = Math.pow(0.2 / lh, 0.32);
    hours = effectiveExtrusionMm3 / (material.flowRate * 3600 * 0.72) * layerFactor + (layers * 0.9) / 3600 + 0.1;
  }

  const weightG = (effectiveExtrusionMm3 / 1000) * material.density * (material.kind === 'resin' ? 1 : 1.04);
  const materialCost = (weightG / 1000) * pricePerKg;
  const machineCost = hours * machineRate;
  const discountRate = quantityDiscount(item.quantity, shop);
  const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
  const discountedUnit = (materialCost + machineCost) * discountRate;
  const undiscountedLine = (materialCost + machineCost) * qty;

  return {
    material,
    pricePerKg,
    machineRate,
    layers,
    weightG,
    hours,
    materialCost,
    machineCost,
    discountRate,
    discountedUnit,
    lineTotal: discountedUnit * qty,
    lineSavings: Math.max(0, undiscountedLine - discountedUnit * qty),
    totalWeightG: weightG * qty,
    totalHours: hours * qty,
  };
}

export function computeQuote(items, order, shop) {
  const lines = items.map((item) => ({ item, est: estimateItem(item, shop) }));
  const printCost = lines.reduce((s, l) => s + l.est.lineTotal, 0);
  const lineSavings = lines.reduce((s, l) => s + l.est.lineSavings, 0);
  const totalWeightG = lines.reduce((s, l) => s + l.est.totalWeightG, 0);
  const totalHours = lines.reduce((s, l) => s + l.est.totalHours, 0);
  const totalQuantity = lines.reduce((s, l) => s + l.item.quantity, 0);
  const baseFee = items.length ? shop.baseFee : 0;
  const subtotalAfterDiscount = printCost + baseFee;
  const rushFee = order.rush && items.length ? subtotalAfterDiscount * (shop.rushRate / 100) : 0;
  const beforeMinimum = subtotalAfterDiscount + rushFee;
  const minimumTopUp = items.length ? Math.max(0, shop.minOrder - beforeMinimum) : 0;
  const productionTotal = beforeMinimum + minimumTopUp;

  let shippingFee = 0;
  let shippingLabel = '到店自取';
  if (order.shipping === 'standard') { shippingFee = shop.shippingStandard; shippingLabel = '普通快递'; }
  if (order.shipping === 'sf') { shippingFee = shop.shippingSf; shippingLabel = '顺丰快递'; }
  let shippingFree = false;
  if (shippingFee > 0 && shop.freeShippingThreshold > 0 && productionTotal >= shop.freeShippingThreshold) {
    shippingFee = 0;
    shippingFree = true;
  }

  const total = items.length ? productionTotal + shippingFee : 0;
  return {
    lines,
    printCost,
    lineSavings,
    totalWeightG,
    totalHours,
    totalQuantity,
    baseFee,
    rushFee,
    minimumTopUp,
    productionTotal,
    shippingFee,
    shippingLabel,
    shippingFree,
    total,
    unitAverage: totalQuantity ? (productionTotal / totalQuantity) : 0,
  };
}

export function formatDuration(hours) {
  if (!Number.isFinite(hours) || hours <= 0) return '0 分钟';
  const totalMinutes = Math.max(1, Math.round(hours * 60));
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const rem = h % 24;
    return `${d}天${rem ? `${rem}小时` : ''}`;
  }
  return h ? `${h}小时${m ? `${m}分` : ''}` : `${m}分钟`;
}

export const formatMoney = (n) => `¥${(Number(n) || 0).toFixed(2)}`;
export const formatDims = (m) => `${m.width.toFixed(1)} × ${m.depth.toFixed(1)} × ${m.height.toFixed(1)} mm`;
