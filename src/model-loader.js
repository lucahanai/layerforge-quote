import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { computeGeometryStats, analyzeMeshHealth, unitScale } from './pricing.js';

const MAX_FILE_BYTES = 120 * 1024 * 1024;

function toCleanNonIndexed(geometry, matrix) {
  let g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  if (matrix) g.applyMatrix4(matrix);
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position') g.deleteAttribute(key);
  }
  g.clearGroups();
  if (!g.attributes.position || g.attributes.position.count < 3) {
    g.dispose();
    throw new Error('模型中不包含有效三角面');
  }
  return g;
}

function mergeObjectGeometries(root) {
  root.updateMatrixWorld(true);
  const parts = [];
  root.traverse((child) => {
    if (child.isMesh && child.geometry?.attributes?.position) {
      parts.push(toCleanNonIndexed(child.geometry, child.matrixWorld));
    }
  });
  if (!parts.length) throw new Error('没有识别到可打印的网格模型');
  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!merged) throw new Error('模型网格合并失败，请尝试导出为二进制 STL');
  merged.computeBoundingBox();
  const box = merged.boundingBox;
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  merged.translate(-cx, -box.min.y, -cz);
  return merged;
}

export async function loadModelFile(file) {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (!['stl', 'obj', '3mf'].includes(ext)) {
    throw new Error(`${file.name}：暂只支持 STL、OBJ、3MF`);
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`${file.name} 超过 120 MB，请先在三维软件中简化后再上传`);
  }

  if (ext === 'stl') {
    const buffer = await file.arrayBuffer();
    const geo = new STLLoader().parse(buffer);
    return toCleanNonIndexed(geo, null);
  }

  if (ext === 'obj') {
    const text = await file.text();
    const group = new OBJLoader().parse(text);
    return mergeObjectGeometries(group);
  }

  const buffer = await file.arrayBuffer();
  const group = new ThreeMFLoader().parse(buffer);
  return mergeObjectGeometries(group);
}

export function orientGeometry(baseGeometry, item) {
  const g = baseGeometry.clone();
  const factor = unitScale(item.unit) * ((Number(item.scalePct) || 100) / 100);
  g.scale(factor, factor, factor);
  if (item.upAxis === 'z') g.rotateX(-Math.PI / 2);
  g.computeBoundingBox();
  const box = g.boundingBox;
  g.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export function buildItemGeometry(baseGeometry, item, existingHealth = null) {
  const geometry = orientGeometry(baseGeometry, item);
  const metrics = computeGeometryStats(geometry);
  const health = existingHealth || analyzeMeshHealth(geometry);
  return { geometry, metrics, health };
}

function ringShape(outer, inner) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  return shape;
}

function extrudeY(shape, height, bevel = 0.45) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    steps: 1,
    bevelEnabled: bevel > 0,
    bevelSegments: 2,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 28,
  });
  g.rotateX(-Math.PI / 2);
  g.computeBoundingBox();
  g.translate(0, -g.boundingBox.min.y, 0);
  return g;
}

export function createDemoGeometry() {
  const parts = [];
  // 轮毂（外径约 34 mm，中心孔 11.6 mm，高 24 mm）
  const hub = extrudeY(ringShape(17.2, 5.8), 23.2, 0.7);
  parts.push(toCleanNonIndexed(hub, null));
  hub.dispose();

  // 外圈导流环（外径 70 mm）
  const shroud = extrudeY(ringShape(35, 30.6), 4.2, 0.6);
  parts.push(toCleanNonIndexed(shroud, null));
  shroud.dispose();

  // 9 片后掠曲面叶片
  const samples = 18;
  const left = [];
  const right = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const r = 17.1 + t * 14.2;
    const sweep = 5.4 * t + 2.2 * Math.sin(t * Math.PI * 0.85);
    const halfWidth = 1.65 - t * 0.25;
    left.push(new THREE.Vector2(r, sweep + halfWidth));
    right.push(new THREE.Vector2(r, sweep - halfWidth));
  }
  const bladeShape = new THREE.Shape(left);
  right.reverse().forEach((p) => bladeShape.lineTo(p.x, p.y));
  bladeShape.closePath();

  for (let i = 0; i < 9; i++) {
    const blade = extrudeY(bladeShape, 14.2, 0.38);
    blade.translate(0, 4.1, 0);
    blade.rotateY((i * Math.PI * 2) / 9);
    parts.push(toCleanNonIndexed(blade, null));
    blade.dispose();
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  merged.computeBoundingBox();
  merged.translate(0, -merged.boundingBox.min.y, 0);
  merged.computeVertexNormals();
  // 存成 Z-up 原始坐标，与 STL 默认方向一致
  merged.rotateX(Math.PI / 2);
  return merged;
}

export function createAsciiCubeSTL(width = 50, depth = 30, height = 20) {
  const x = width, y = depth, z = height;
  const v = [
    [0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0],
    [0, 0, z], [x, 0, z], [x, y, z], [0, y, z],
  ];
  const faces = [
    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5],
    [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
  ];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  let out = 'solid test\n';
  for (const [i, j, k] of faces) {
    const n = cross(sub(v[j], v[i]), sub(v[k], v[i]));
    const len = Math.hypot(...n) || 1;
    out += ` facet normal ${n.map((c) => (c / len).toFixed(6)).join(' ')}\n  outer loop\n`;
    for (const idx of [i, j, k]) out += `   vertex ${v[idx].join(' ')}\n`;
    out += '  endloop\n endfacet\n';
  }
  return `${out}endsolid test\n`;
}
