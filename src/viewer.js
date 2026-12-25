import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export class StageViewer {
  constructor(host, labels = {}) {
    this.host = host;
    this.labels = labels;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#1E2824');

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.5, 8000);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute('aria-label', '3D 模型交互预览画布');
    host.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.62;
    pmrem.dispose();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.autoRotateSpeed = 1.6;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', () => { this.needsRender = true; });

    this.addLights();
    this.addPlatform();

    this.modelGroup = new THREE.Group();
    this.scene.add(this.modelGroup);
    this.mesh = null;
    this.material = new THREE.MeshStandardMaterial({ color: '#D95332', roughness: 0.34, metalness: 0.05, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide });

    this.dimGroup = new THREE.Group();
    this.scene.add(this.dimGroup);
    this.labelAnchors = {};
    this.showDimensions = true;
    this.currentMetrics = null;
    this.needsRender = true;

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();

    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      const moved = this.controls.update();
      if (moved || this.needsRender || this.controls.autoRotate) {
        this.renderer.render(this.scene, this.camera);
        this.updateLabels();
        this.needsRender = false;
      }
    };
    loop();
  }

  addLights() {
    const hemi = new THREE.HemisphereLight('#f5f2ea', '#1b241f', 1.35);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight('#fff3e4', 3.2);
    key.position.set(130, 240, 150);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -160;
    key.shadow.camera.right = 160;
    key.shadow.camera.top = 160;
    key.shadow.camera.bottom = -160;
    key.shadow.camera.near = 10;
    key.shadow.camera.far = 650;
    key.shadow.bias = -0.0005;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight('#b9d8ff', 1.65);
    rim.position.set(-160, 120, -110);
    this.scene.add(rim);
  }

  addPlatform() {
    this.platformGroup = new THREE.Group();
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(256, 256),
      new THREE.MeshStandardMaterial({ color: '#24302B', roughness: 0.88, metalness: 0.05, transparent: true, opacity: 0.85 })
    );
    plate.rotation.x = -Math.PI / 2;
    plate.position.y = -0.45;
    plate.receiveShadow = true;
    this.platformGroup.add(plate);

    const grid = new THREE.GridHelper(256, 32, 0x6c8377, 0x3b4b43);
    grid.position.y = -0.32;
    grid.material.transparent = true;
    grid.material.opacity = 0.46;
    this.platformGroup.add(grid);

    const volumeBox = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(256, 180, 256)),
      new THREE.LineBasicMaterial({ color: 0x789487, transparent: true, opacity: 0.14 })
    );
    volumeBox.position.y = 90;
    this.platformGroup.add(volumeBox);

    // 中心原点十字标
    const axes = new THREE.Group();
    const matX = new THREE.LineBasicMaterial({ color: 0xff6b45, transparent: true, opacity: 0.65 });
    const matZ = new THREE.LineBasicMaterial({ color: 0x75b8ff, transparent: true, opacity: 0.6 });
    const lineX = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-10, 0.2, 0), new THREE.Vector3(10, 0.2, 0)]), matX);
    const lineZ = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.2, -10), new THREE.Vector3(0, 0.2, 10)]), matZ);
    axes.position.set(-120, 0, 120);
    axes.add(lineX, lineZ);
    this.platformGroup.add(axes);

    this.scene.add(this.platformGroup);

    this.shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.ShadowMaterial({ opacity: 0.22 }));
    this.shadowPlane.rotation.x = -Math.PI / 2;
    this.shadowPlane.position.y = -0.55;
    this.shadowPlane.receiveShadow = true;
    this.scene.add(this.shadowPlane);
  }

  resize() {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.needsRender = true;
  }

  setModel(geometry, color, metrics) {
    if (this.mesh) {
      this.modelGroup.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    this.material.color.set(color || '#D95332');
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.modelGroup.add(this.mesh);
    this.currentMetrics = metrics;
    this.buildDimensionLines(metrics);
    this.frameModel('iso');
    this.needsRender = true;
  }

  clearModel() {
    if (this.mesh) {
      this.modelGroup.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
    this.clearGroup(this.dimGroup);
    this.labelAnchors = {};
    Object.values(this.labels).forEach((el) => { if (el) el.style.display = 'none'; });
    this.needsRender = true;
  }

  setColor(color) {
    this.material.color.set(color);
    this.needsRender = true;
  }

  setWireframe(enabled) {
    this.material.wireframe = Boolean(enabled);
    this.material.needsUpdate = true;
    this.needsRender = true;
  }

  setAutoRotate(enabled) {
    this.controls.autoRotate = Boolean(enabled);
    this.needsRender = true;
  }

  setShowDimensions(show) {
    this.showDimensions = Boolean(show);
    this.dimGroup.visible = this.showDimensions;
    Object.values(this.labels).forEach((el) => {
      if (el) el.style.display = this.showDimensions && this.mesh ? 'block' : 'none';
    });
    this.needsRender = true;
  }

  setShowPlate(show) {
    this.platformGroup.visible = Boolean(show);
    this.shadowPlane.visible = Boolean(show);
    document.getElementById('plate-badge')?.classList.toggle('hidden-by-toggle', !show);
    if (!show) document.getElementById('plate-badge').style.display = 'none';
    else document.getElementById('plate-badge').style.display = '';
    this.needsRender = true;
  }

  clearGroup(group) {
    while (group.children.length) {
      const child = group.children.pop();
      child.geometry?.dispose();
      child.material?.dispose();
    }
  }

  buildDimensionLines(m) {
    this.clearGroup(this.dimGroup);
    if (!m) return;
    const pts = [];
    const pad = Math.max(10, Math.max(m.width, m.depth) * 0.13);
    const tick = Math.max(2, pad * 0.22);
    const y = 0.2;

    // 宽度（X）线
    const zFront = m.depth / 2 + pad;
    pts.push(new THREE.Vector3(-m.width / 2, y, zFront), new THREE.Vector3(m.width / 2, y, zFront));
    pts.push(new THREE.Vector3(-m.width / 2, y, zFront - tick), new THREE.Vector3(-m.width / 2, y, zFront + tick));
    pts.push(new THREE.Vector3(m.width / 2, y, zFront - tick), new THREE.Vector3(m.width / 2, y, zFront + tick));
    this.labelAnchors.w = new THREE.Vector3(0, y, zFront + tick * 0.5);

    // 深度（Z）线
    const xRight = m.width / 2 + pad;
    pts.push(new THREE.Vector3(xRight, y, -m.depth / 2), new THREE.Vector3(xRight, y, m.depth / 2));
    pts.push(new THREE.Vector3(xRight - tick, y, -m.depth / 2), new THREE.Vector3(xRight + tick, y, -m.depth / 2));
    pts.push(new THREE.Vector3(xRight - tick, y, m.depth / 2), new THREE.Vector3(xRight + tick, y, m.depth / 2));
    this.labelAnchors.d = new THREE.Vector3(xRight + tick * 0.6, y, 0);

    // 高度（Y）线
    const hx = xRight + pad * 0.35;
    const hz = -m.depth * 0.25;
    pts.push(new THREE.Vector3(hx, 0, hz), new THREE.Vector3(hx, m.height, hz));
    pts.push(new THREE.Vector3(hx - tick, 0, hz), new THREE.Vector3(hx + tick, 0, hz));
    pts.push(new THREE.Vector3(hx - tick, m.height, hz), new THREE.Vector3(hx + tick, m.height, hz));
    this.labelAnchors.h = new THREE.Vector3(hx + tick, m.height / 2, hz);

    const lines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0xff6b45, transparent: true, opacity: 0.85, depthTest: false })
    );
    lines.renderOrder = 20;
    this.dimGroup.add(lines);
    this.dimGroup.visible = this.showDimensions;
    this.setShowDimensions(this.showDimensions);
  }

  updateLabels() {
    if (!this.showDimensions || !this.mesh) {
      Object.values(this.labels).forEach((el) => { if (el) el.style.display = 'none'; });
      return;
    }
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const values = {
      w: `${this.currentMetrics.width.toFixed(1)} mm`,
      d: `${this.currentMetrics.depth.toFixed(1)} mm`,
      h: `${this.currentMetrics.height.toFixed(1)} mm`,
    };
    for (const [key, el] of Object.entries(this.labels)) {
      const anchor = this.labelAnchors[key];
      if (!el || !anchor) continue;
      const v = anchor.clone().project(this.camera);
      if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) {
        el.style.display = 'none';
      } else {
        el.style.display = 'block';
        el.textContent = values[key];
        el.style.left = `${(v.x * 0.5 + 0.5) * w}px`;
        el.style.top = `${(-v.y * 0.5 + 0.5) * h}px`;
      }
    }
  }

  frameModel(view = 'iso') {
    if (!this.mesh) return;
    const box = new THREE.Box3().setFromObject(this.mesh);
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const center = box.getCenter(new THREE.Vector3());
    const target = new THREE.Vector3(center.x, center.y * 0.92, center.z);
    const radius = Math.max(5, sphere.radius);
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const aspect = this.camera.aspect || 1;
    const effectiveFov = aspect < 1 ? 2 * Math.atan(Math.tan(fov / 2) * aspect) : fov;
    const distance = (radius / Math.sin(effectiveFov / 2)) * 1.15;

    const dirs = {
      iso: new THREE.Vector3(1.25, 0.88, 1.45),
      front: new THREE.Vector3(0, 0.04, 1),
      top: new THREE.Vector3(0.001, 1, 0.001),
      right: new THREE.Vector3(1, 0.04, 0),
    };
    const dir = (dirs[view] || dirs.iso).normalize();
    this.camera.up.set(0, view === 'top' ? -1 : 1, 0);
    if (view === 'top') this.camera.up.set(0, 0, -1);
    this.camera.position.copy(target).addScaledVector(dir, distance);
    this.camera.near = Math.max(0.1, radius / 200);
    this.camera.far = Math.max(2000, radius * 50);
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(target);
    this.controls.minDistance = radius * 0.35;
    this.controls.maxDistance = radius * 25;
    this.controls.update();
    this.needsRender = true;
  }

  captureDataURL() {
    if (!this.mesh) return '';
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }
}
