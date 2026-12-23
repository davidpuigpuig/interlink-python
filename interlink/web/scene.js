// The 3D view. It draws a simulation at a given time and knows nothing about the server or the panels.
// Distances are in Earth radii. The frame is inertial: orbits stay put and the Earth turns.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { DAY_MAP, NIGHT_MAP } from "./assets.js";

const KM = 1 / 6378;
const TRAIL_POINTS = 48;
const LARGE_TRAILS = 32; // satellites with a trail when there are too many for all
const TRAIL_FRACTION = 0.3; // of one orbit
export const COLORS = { open: "#3ddc97", blocked: "#ff6262", route: "#ffc53d", routeIdle: "#8a7436", a: "#7cc7ff", b: "#f59bff", other: "#dfe7ff" };
const rgb = Object.fromEntries(Object.entries(COLORS).map(([key, hex]) => [key, new THREE.Color(hex)]));

const toScene = ([x, y, z]) => new THREE.Vector3(x, z, -y);

const EARTH_VERTEX = `
varying vec2 vUv; varying vec3 vNormalW; varying vec3 vView;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vUv = uv; vNormalW = normalize(mat3(modelMatrix) * normal); vView = normalize(cameraPosition - world.xyz);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;
const EARTH_FRAGMENT = `
uniform sampler2D day; uniform sampler2D night; uniform vec3 sun;
varying vec2 vUv; varying vec3 vNormalW; varying vec3 vView;
void main() {
  float light = dot(vNormalW, sun);
  vec3 surface = texture2D(day, vUv).rgb;
  float ocean = smoothstep(0.0, 0.12, surface.b - surface.r);
  float glint = pow(max(dot(reflect(-sun, vNormalW), vView), 0.0), 24.0) * ocean * 0.35;
  vec3 lit = surface * (0.06 + 1.5 * max(light, 0.0)) + vec3(1.0, 0.86, 0.66) * glint;
  vec3 dark = surface * vec3(0.035, 0.05, 0.09) + texture2D(night, vUv).rgb * vec3(1.5, 1.15, 0.75);
  vec3 color = mix(dark, lit, smoothstep(-0.12, 0.12, light));
  float rim = pow(1.0 - max(dot(vNormalW, vView), 0.0), 3.0);
  color += vec3(0.18, 0.42, 1.0) * rim * (0.12 + 0.75 * smoothstep(-0.2, 0.5, light));
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;
const AIR_FRAGMENT = `
uniform vec3 sun; varying vec2 vUv; varying vec3 vNormalW; varying vec3 vView;
void main() {
  float edge = max(-dot(vNormalW, vView), 0.0);
  float glow = pow(edge * 2.1, 3.0) * (0.12 + 0.88 * smoothstep(-0.35, 0.5, dot(vNormalW, sun)));
  gl_FragColor = vec4(vec3(0.25, 0.52, 1.0) * glow, glow);
}`;
const POINT_VERTEX = `
attribute float size; attribute vec3 tint; varying vec3 vTint; uniform float ratio;
void main() { vTint = tint; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * ratio; }`;
const POINT_FRAGMENT = `
varying vec3 vTint;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float core = 1.0 - smoothstep(0.34, 0.44, d);
  float halo = pow(max(1.0 - d, 0.0), 2.0) * 0.55;
  gl_FragColor = vec4(mix(vTint, vec3(1.0), core * 0.45), max(core, halo));
  if (gl_FragColor.a < 0.01) discard;
  #include <colorspace_fragment>
}`;

function dynamicGeometry(vertices, colorName, colorSize) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute(colorName, new THREE.BufferAttribute(new Float32Array(vertices * colorSize), colorSize).setUsage(THREE.DynamicDrawUsage));
  return geometry;
}

export class OrbitScene {
  /** onPick(index, extend) runs when the user clicks a satellite; extend is true with Shift. */
  constructor(container, labels, onPick) {
    this.container = container;
    this.labels = labels;
    this.onPick = onPick;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.canvas = this.renderer.domElement;
    container.prepend(this.canvas);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#060b1c");
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 400);
    this.camera.position.set(2.6, 1.7, 3.2);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.3;
    this.controls.maxDistance = 60;
    this.#addSky();
    this.#addEarth();
    this.#addMessage();
    this.#listenForPicks();
    this.insets = { left: 0, right: 0, bottom: 0 };
    new ResizeObserver(() => this.#resize()).observe(container);
    this.#resize();
  }

  /** Pixels covered by panels on each side, so the globe is centred in what is left. */
  setInsets(insets) {
    this.insets = insets;
    this.#resize();
  }

  #addSky() {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const stars = dynamicGeometry(2600, "color", 3);
    for (let i = 0; i < 2600; i++) {
      const y = random() * 2 - 1, angle = random() * 2 * Math.PI, flat = Math.sqrt(1 - y * y), light = 0.15 + 0.7 * random() ** 4;
      stars.attributes.position.setXYZ(i, 180 * flat * Math.cos(angle), 180 * y, 180 * flat * Math.sin(angle));
      stars.attributes.color.setXYZ(i, light * 0.9, light * 0.95, light);
    }
    this.scene.add(new THREE.Points(stars, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true })));
  }

  #addEarth() {
    const load = (url) => {
      const texture = new THREE.TextureLoader().load(url);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      return texture;
    };
    this.sun = { value: new THREE.Vector3(1, 0, 0) };
    const sphere = new THREE.SphereGeometry(1, 128, 64);
    this.earth = new THREE.Mesh(sphere, new THREE.ShaderMaterial({
      vertexShader: EARTH_VERTEX, fragmentShader: EARTH_FRAGMENT,
      uniforms: { day: { value: load(DAY_MAP) }, night: { value: load(NIGHT_MAP) }, sun: this.sun },
    }));
    const air = new THREE.Mesh(sphere, new THREE.ShaderMaterial({
      vertexShader: EARTH_VERTEX, fragmentShader: AIR_FRAGMENT, uniforms: { sun: this.sun },
      side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    air.scale.setScalar(1.09);
    this.scene.add(this.earth, air);
  }

  #addMessage() {
    const geometry = dynamicGeometry(1, "tint", 3);
    geometry.attributes.tint.setXYZ(0, ...rgb.route.toArray());
    geometry.setAttribute("size", new THREE.BufferAttribute(new Float32Array([52]), 1));
    this.message = new THREE.Points(geometry, new THREE.ShaderMaterial({
      vertexShader: POINT_VERTEX, fragmentShader: POINT_FRAGMENT, transparent: true, depthWrite: false,
      uniforms: { ratio: { value: this.renderer.getPixelRatio() } },
    }));
    this.message.frustumCulled = false;
    this.message.renderOrder = 4;
    this.message.visible = false;
    this.scene.add(this.message);
  }

  #resize() {
    const { clientWidth: width, clientHeight: height } = this.container;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height;
    const { left, right, bottom } = this.insets;
    this.camera.setViewOffset(width, height, (right - left) / 2, bottom / 2, width, height); // also updates the projection
  }

  #listenForPicks() {
    let down = null;
    this.canvas.addEventListener("pointerdown", (event) => {
      down = [event.clientX, event.clientY];
      this.following = false;
    });
    this.canvas.addEventListener("pointerup", (event) => {
      if (!down || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 4) return;
      const index = this.#satelliteAt(event);
      if (index !== null) this.onPick(index, event.shiftKey);
    });
    this.canvas.addEventListener("pointermove", (event) => {
      this.hovered = event.buttons ? null : this.#satelliteAt(event);
      this.canvas.style.cursor = this.hovered === null ? "grab" : "pointer";
    });
    this.canvas.addEventListener("pointerleave", () => (this.hovered = null));
  }

  #satelliteAt(event) {
    if (!this.simulation) return null;
    const box = this.canvas.getBoundingClientRect();
    let best = null, bestDistance = 16;
    for (const i of this.shown) {
      const point = this.#screenPosition(i);
      const distance = Math.hypot(point.x - event.clientX + box.left, point.y - event.clientY + box.top);
      if (point.visible && distance < bestDistance) [best, bestDistance] = [i, distance];
    }
    return best;
  }

  #position(index, time, out) {
    const { positions, steps, step_s: step } = this.simulation;
    const at = Math.min(Math.max(time / step, 0), steps - 1);
    const k = Math.min(Math.floor(at), steps - 2), f = at - k, o = (index * steps + k) * 3;
    const mix = (axis) => (positions[o + axis] * (1 - f) + positions[o + axis + 3] * f) * KM;
    return out.set(mix(0), mix(2), -mix(1));
  }

  #screenPosition(index) {
    const world = this.current[index], eye = this.camera.position;
    const ray = world.clone().sub(eye), length = ray.length();
    ray.divideScalar(length);
    const along = -eye.dot(ray), off2 = eye.lengthSq() - along * along;
    const hidden = along > 0 && off2 < 1 && along - Math.sqrt(1 - off2) < length;
    const p = world.clone().project(this.camera);
    return { x: (p.x + 1) / 2 * this.canvas.clientWidth, y: (1 - p.y) / 2 * this.canvas.clientHeight, visible: !hidden && p.z < 1 };
  }

  setSimulation(simulation) {
    for (const old of this.objects ?? []) { this.scene.remove(old); old.geometry.dispose(); old.material.dispose(); }
    this.simulation = simulation;
    const count = simulation.satellites.length;
    this.large = simulation.windows === null;
    this.shown = [...simulation.satellites.keys()];
    this.current = Array.from({ length: count }, () => new THREE.Vector3());
    this.hovered = null;

    const points = dynamicGeometry(count, "tint", 3);
    points.setAttribute("size", new THREE.BufferAttribute(new Float32Array(count), 1));
    this.points = new THREE.Points(points, new THREE.ShaderMaterial({
      vertexShader: POINT_VERTEX, fragmentShader: POINT_FRAGMENT, transparent: true, depthWrite: false,
      uniforms: { ratio: { value: this.renderer.getPixelRatio() } },
    }));
    this.trails = new THREE.LineSegments(dynamicGeometry((this.large ? LARGE_TRAILS : count) * TRAIL_POINTS * 2, "color", 4),
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
    this.thinLinks = new THREE.LineSegments(dynamicGeometry(this.large ? 2 * count : count * (count - 1), "color", 3),
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.4, depthWrite: false }));
    this.boldLinks = this.#boldLines();
    this.objects = [this.trails, this.thinLinks, this.boldLinks, this.points];
    for (const object of this.objects) { object.frustumCulled = false; this.scene.add(object); }
    this.points.renderOrder = 3;

    let farthest = 0;
    for (let i = 0; i < count; i++) farthest = Math.max(farthest, this.#position(i, 0, this.current[i]).length());
    // Start over the lit side, a little off the Sun so the day and night edge shows.
    // A large simulation starts over its first satellite, to show what it sees.
    const toward = this.large ? this.current[0] : toScene(simulation.earth.sun_start), angle = Math.atan2(toward.z, toward.x) + (this.large ? 0.3 : 0.7);
    this.camera.position.set(Math.cos(angle), 0.45, Math.sin(angle)).setLength(Math.max(4.6, farthest * 3));
  }

  /** Draw only these satellites, by index. */
  setShown(indices) {
    this.shown = indices;
    this.hovered = null;
  }

  #boldLines() {
    const lines = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({ linewidth: 3, vertexColors: true, transparent: true }));
    lines.renderOrder = 2;
    return lines;
  }

  /** Keep the message on the near side of the Earth until the user drags the view. */
  followMessage() { this.following = true; }

  #turnToMessage() {
    const target = this.message.position.clone().normalize();
    target.y = Math.min(Math.max(target.y, -0.75), 0.75); // stay off the poles, where the view would spin
    const { position } = this.camera, distance = position.length();
    position.normalize().lerp(target.normalize(), 0.05).setLength(distance);
  }

  /** links: [{a, b, open}], bold: [{a, b, color}], message: {from, to, progress} or nothing.
   *  lit: satellites to mark as in sight. All are satellite indices; a or b is null when hidden. */
  draw(time, { a, b, links, bold, lit = [], message }) {
    this.controls.update();
    if (this.simulation) {
      const { earth, duration } = this.simulation;
      this.earth.rotation.y = earth.sidereal_angle + earth.rotation_rad_per_s * time;
      this.sun.value.copy(toScene(earth.sun_start)).lerp(toScene(earth.sun_end), time / duration).normalize();
      for (const i of this.shown) this.#position(i, time, this.current[i]);
      this.#drawPoints(a, b, lit);
      this.#drawTrails(time, a, b, bold);
      this.#drawLinks(links, bold);
      this.message.visible = Boolean(message);
      if (message) {
        this.message.position.lerpVectors(this.current[message.from], this.current[message.to], message.progress);
        if (this.following) this.#turnToMessage();
      }
    }
    this.renderer.render(this.scene, this.camera);
    if (this.simulation) this.#drawLabels(a, b, message ? bold : []);
  }

  #colorOf(i, a, b) { return i === a ? rgb.a : i === b ? rgb.b : rgb.other; }

  #drawPoints(a, b, lit) {
    const { position, tint, size } = this.points.geometry.attributes;
    const zoom = Math.min(1, Math.max(0.35, 5 / this.camera.position.length())); // from afar, thousands of points would merge
    const marked = new Set(lit);
    this.shown.forEach((i, n) => {
      const p = this.current[i];
      position.setXYZ(n, p.x, p.y, p.z);
      const isLit = marked.has(i) && i !== b, color = isLit ? rgb.open : this.#colorOf(i, a, b);
      tint.setXYZ(n, color.r, color.g, color.b);
      size.setX(n, i === a || i === b ? 30 : i === this.hovered ? 26 : isLit ? 11 * zoom : this.large ? 7 * zoom : 17);
    });
    this.points.geometry.setDrawRange(0, this.shown.length);
    position.needsUpdate = tint.needsUpdate = size.needsUpdate = true;
  }

  #drawTrails(time, a, b, bold) {
    const { position, color } = this.trails.geometry.attributes;
    const from = new THREE.Vector3(), to = new THREE.Vector3();
    let v = 0;
    const { satellites } = this.simulation;
    const trailed = this.large ? [...new Set([a, b, ...bold.flatMap((link) => [link.a, link.b])])].filter((i) => i !== null).slice(0, LARGE_TRAILS) : this.shown;
    for (const i of trailed) {
      const period = satellites[i].period_s;
      const tint = this.#colorOf(i, a, b), strength = i === a || i === b ? 0.95 : 0.3;
      to.copy(this.current[i]);
      for (let k = 1; k <= TRAIL_POINTS; k++) {
        from.copy(to);
        this.#position(i, time - (k / TRAIL_POINTS) * TRAIL_FRACTION * period, to);
        for (const [point, age] of [[from, k - 1], [to, k]]) {
          position.setXYZ(v, point.x, point.y, point.z);
          color.setXYZW(v++, tint.r, tint.g, tint.b, strength * (1 - age / TRAIL_POINTS));
        }
      }
    }
    this.trails.geometry.setDrawRange(0, v);
    position.needsUpdate = color.needsUpdate = true;
  }

  #drawLinks(links, bold) {
    const { position, color } = this.thinLinks.geometry.attributes;
    links.forEach(({ a, b, open }, n) => {
      const tint = open ? rgb.open : rgb.blocked;
      [a, b].forEach((i, end) => {
        position.setXYZ(n * 2 + end, this.current[i].x, this.current[i].y, this.current[i].z);
        color.setXYZ(n * 2 + end, tint.r, tint.g, tint.b);
      });
    });
    this.thinLinks.geometry.setDrawRange(0, links.length * 2);
    this.thinLinks.material.opacity = links.length > 300 ? Math.min(0.2, 300 / links.length) : 0.45;
    position.needsUpdate = color.needsUpdate = true;

    this.boldLinks.visible = bold.length > 0;
    if (!bold.length) return;
    if (bold.length !== this.boldCount) {
      this.boldLinks.geometry.dispose();
      this.boldLinks.geometry = new LineSegmentsGeometry();
      this.boldCount = bold.length;
    }
    this.boldLinks.geometry.setPositions(bold.flatMap(({ a, b }) => [...this.current[a].toArray(), ...this.current[b].toArray()]));
    this.boldLinks.geometry.setColors(bold.flatMap(({ color: name }) => [...rgb[name].toArray(), ...rgb[name].toArray()]));
  }

  #drawLabels(a, b, path) {
    const showAll = this.shown.length <= 12, onPath = new Set(path.flatMap((hop) => [hop.a, hop.b]));
    const wanted = showAll ? this.shown : [...new Set([a, b, ...onPath, this.hovered])].filter((i) => i !== null);
    while (this.labels.children.length < wanted.length) this.labels.append(document.createElement("span"));
    [...this.labels.children].forEach((label, n) => {
      const i = wanted[n], point = i === undefined ? null : this.#screenPosition(i);
      label.hidden = !point?.visible;
      if (label.hidden) return;
      label.textContent = this.simulation.satellites[i].name;
      label.style.transform = `translate(${point.x + 11}px, ${point.y - 8}px)`;
      label.style.color = i === a ? COLORS.a : i === b ? COLORS.b : "";
    });
  }
}
