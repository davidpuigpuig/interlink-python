// The 3D view. It draws a simulation at a given time and knows nothing about the server or the panels.
// Distances are in Earth radii. The frame is inertial: orbits stay put and the Earth turns.

import * as THREE from "three";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { DAY_MAP, NIGHT_MAP } from "./assets.js";
import { GlobeControls } from "./globe-controls.js";

const KM = 1 / 6378;
const TRAIL_POINTS = 48;
const PIN_HEIGHT = 1.002; // just off the ground, so that the globe does not hide it
const LARGE_TRAILS = 32; // satellites with a trail when there are too many for all
const TRAIL_FRACTION = 0.3; // of one orbit
export const COLORS = { open: "#3ddc97", blocked: "#ff6262", route: "#ffc53d", routeIdle: "#8a7436", a: "#7cc7ff", b: "#f59bff", other: "#dfe7ff",
  cable: "#ff8a4c", cableIdle: "#8a5236", direct: "#eef2ff", directIdle: "#808aa8", unused: "#4a5a92" };
const rgb = Object.fromEntries(Object.entries(COLORS).map(([key, hex]) => [key, new THREE.Color(hex)]));

/** A place on the globe, in the frame that turns with it. */
function onGlobe({ lat, lon }) {
  const north = THREE.MathUtils.degToRad(lat), east = THREE.MathUtils.degToRad(lon);
  return toScene([Math.cos(north) * Math.cos(east), Math.cos(north) * Math.sin(east), Math.sin(north)]).multiplyScalar(PIN_HEIGHT);
}

/** A direction on the way between two others. */
const turnTowards = (from, to, part) => from.clone().applyQuaternion(new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(from, to), part));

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
varying vec3 vTint; uniform float reveal;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float core = 1.0 - smoothstep(0.34, 0.44, d);
  float halo = pow(max(1.0 - d, 0.0), 2.0) * 0.55;
  gl_FragColor = vec4(mix(vTint, vec3(1.0), core * 0.45), max(core, halo) * reveal);
  if (gl_FragColor.a < 0.01) discard;
  #include <colorspace_fragment>
}`;

function dynamicGeometry(vertices, colorName, colorSize) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute(colorName, new THREE.BufferAttribute(new Float32Array(vertices * colorSize), colorSize).setUsage(THREE.DynamicDrawUsage));
  return geometry;
}

// A map pin with its tip in the middle of the square: half a circle whose sides curve down to the tip, all in one line.
const PIN_SIZE = 64; // of the square. All in pixels
const PIN = { radius: 7.9, centre: -15.2, tip: -0.7, roundness: 0.7 }; // up is negative, as in a canvas
function pinTexture(ratio) {
  const canvas = document.createElement("canvas"), context = canvas.getContext("2d"), { radius, centre, tip, roundness } = PIN;
  canvas.width = canvas.height = PIN_SIZE * ratio;
  context.setTransform(ratio, 0, 0, ratio, canvas.width / 2, canvas.height / 2);
  const shape = new Path2D();
  shape.arc(0, centre, radius, Math.PI, 0);
  shape.bezierCurveTo(radius, centre * 0.58, radius * 0.34, tip + centre * 0.3, 0, tip);
  shape.bezierCurveTo(-radius * 0.34, tip + centre * 0.3, -radius, centre * 0.58, -radius, centre);
  Object.assign(context, { fillStyle: "#fff", strokeStyle: "#fff", lineJoin: "round", lineWidth: 2 * roundness, shadowColor: "#000a", shadowBlur: 5 * ratio, shadowOffsetY: ratio });
  for (const shadow of ["#000a", "transparent"]) {
    context.shadowColor = shadow;
    context.fill(shape);
    context.stroke(shape);
  }
  return new THREE.CanvasTexture(canvas);
}
const PIN_FRAGMENT = `
varying vec3 vTint; uniform sampler2D shape; uniform float reveal;
void main() {
  vec4 pin = texture2D(shape, vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y));
  gl_FragColor = vec4(pin.rgb * vTint, pin.a * reveal);
  if (gl_FragColor.a < 0.01) discard;
  #include <colorspace_fragment>
}`;
// A ground station: a small diamond, hollow while it is only planned. It lies on the ground, so it gets narrower towards the edge of the
// globe, and from above it always has the same size on the screen. Here it is a square with a corner to the north.
const STATION_SIZE = 13; // from corner to corner, in pixels
const STATION_VERTEX = `
attribute vec3 place; attribute float planned; varying vec2 vPoint; varying float vPlanned; uniform float viewHeight;
void main() {
  vPoint = position.xy; vPlanned = planned;
  vec3 up = normalize(place), east = normalize(cross(vec3(0.0, 1.0, 0.0), up)), north = cross(up, east);
  float pixel = 2.0 * (projectionMatrix * modelViewMatrix * vec4(place, 1.0)).w / (projectionMatrix[1][1] * viewHeight);
  vec3 offset = (east * (vPoint.x + vPoint.y) + north * (vPoint.y - vPoint.x)) * pixel * ${(STATION_SIZE / 4).toFixed(2)};
  gl_Position = projectionMatrix * modelViewMatrix * vec4(place + offset, 1.0);
}`;
const STATION_FRAGMENT = `
varying vec2 vPoint; varying float vPlanned; uniform vec3 color; uniform float reveal;
const float CORNER = 0.4, LINE = 0.42;
void main() {
  vec2 q = abs(vPoint) - 1.0 + CORNER;
  float edge = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - CORNER, soft = fwidth(edge) * 0.7;
  float ink = 1.0 - smoothstep(-soft, soft, edge);
  if (vPlanned > 0.5) ink *= smoothstep(-soft, soft, edge + LINE);
  gl_FragColor = vec4(color, ink * reveal);
  if (gl_FragColor.a < 0.01) discard;
  #include <colorspace_fragment>
}`;
// A message: a glowing ball in the air and, near the ground, its light on the ground, which takes the shape of the globe. The globe never cuts
// it. Past the horizon it fades. It always has the same size on the screen.
const MESSAGE_SIZE = 52; // with its glow, in pixels
const MESSAGE_GAP = 15; // pixels between two messages that go together, so that both are seen
const HORIZON_FADE = 0.02; // radians to each side of the horizon
const TEXT_BESIDE = { from: 18, to: 190, above: 110, fits: 110, fitsSoon: 80 }; // the times beside a destination, as in style.css, and the least room for them, now or while the view brings the destination to the centre. In pixels
const LANDED_SIZE = 1.9; // how large it gets while it fades at its destination
const MESSAGE_VERTEX = `
varying vec2 vPoint; uniform vec3 place; uniform float size; uniform vec2 shift; uniform float viewHeight;
void main() {
  vPoint = position.xy;
  vec4 centre = viewMatrix * vec4(place, 1.0);
  float height = length(place), radius = size * -centre.z / (projectionMatrix[1][1] * viewHeight);
  vec2 offset = vPoint * radius;
  vec3 up = place / height, right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  right = normalize(right - up * dot(right, up));
  vec3 lying = normalize(place + right * offset.x + cross(up, right) * offset.y) * height;
  float inAir = smoothstep(0.0, 2.0 * radius, height - ${PIN_HEIGHT.toFixed(4)});
  gl_Position = projectionMatrix * mix(viewMatrix * vec4(lying, 1.0), centre + vec4(offset, 0.0, 0.0), inAir);
  gl_Position.xy += shift * gl_Position.w;
}`;
const MESSAGE_FRAGMENT = `
varying vec2 vPoint; uniform vec3 color; uniform float strength; uniform float reveal;
void main() {
  float d = length(vPoint);
  float core = 1.0 - smoothstep(0.34, 0.42, d);
  float halo = pow(max(1.0 - d, 0.0), 2.0) * 0.7;
  gl_FragColor = vec4(mix(color, vec3(1.0), 0.75 * (1.0 - smoothstep(0.0, 0.3, d))), max(core, halo) * strength * reveal);
  if (gl_FragColor.a < 0.01) discard;
  #include <colorspace_fragment>
}`;
// Under the title: how much larger, and its centre as a share of the height. It keeps a gap below the buttons, also a share of the
// height. Without room for that it gets smaller, and from the smallest size on it goes lower. style.css (--globe-top) repeats where
// its top edge is, to place the buttons before this file loads.
const LOW_ZOOM = 1.55, SMALLEST_LOW_ZOOM = 1.24, LOW_CENTRE = 0.96, TITLE_GAP = 0.08, SMALLEST_TITLE_GAP_PX = 40;
const TITLE_EASE_MS = 150;
const FILL = 1.3; // with fits, the height of the view at a zoom of 1 over the free space: the satellites nearly touch its sides
const STAGES = { // low: the Earth is a horizon under the title. open: the panels are there, and what is simulated is drawn
  title: { low: 1, open: 0 }, plain: { low: 0, open: 0 }, simulation: { low: 0, open: 1 },
};
const GLIDE_MS = 2400; // as --glide in style.css
const NEARLY = 0.9; // of the way
const STILL_S = 0.05; // in this time a satellite moves about 400 m, which cannot be seen. Slow motion takes many frames for it
const LONGEST_FRAME_MS = 50; // a frame that takes longer delays a movement instead of making it jump
const PATH_FILL = 0.22; // how much of the room for the globe a short path takes, from its middle to its farthest place
const FOLLOW_PER_S = 3.1, FOLLOW_EASE_MS = 1500; // how fast the view turns to the message, and how long it takes to get to that speed
const CABLE_POINTS = 48;
// The camera starts over the longitude of Catalonia and well south of it, so that Catalonia (41.8 N, 1.5 E) is in the middle of the part of
// the Earth that shows under the title.
const HOME = onGlobe({ lat: 12, lon: 1.5 }).setLength(4.46);
const FIRST_SUN = onGlobe({ lat: 20, lon: 45 }).normalize(); // until there is a simulation: Catalonia by day, and the night to the west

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
    this.scene.background = new THREE.Color("#03090c");
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 400);
    this.camera.position.copy(HOME);
    this.controls = new GlobeControls(this.camera, this.canvas);
    this.controls.minDistance = 1.3;
    this.controls.maxDistance = 60;
    this.viewHeight = { value: 1 }; // in pixels
    this.reveal = { value: 0 }; // how much is seen of what is simulated
    this.pinReveal = { value: 1 }; // the same for the pins, which can be there before the rest
    this.arePinsComing = false; // with the first simulation, when they were not there before
    this.#addSky();
    this.#addEarth();
    this.messages = [this.#addMessage(), this.#addMessage(), this.#addMessage()];
    this.messagesCentre = new THREE.Vector3();
    this.pinShape = pinTexture(this.renderer.getPixelRatio());
    this.setPins([]);
    this.stations = [];
    this.#listenForPicks();
    this.insets = { left: 0, right: 0, bottom: 0, fits: false };
    this.titleBottom = this.titleBottomNow = 0; // in pixels, with the buttons
    this.stage = STAGES.title;
    this.now = { ...this.stage }; // between two stages during a glide
    this.glide = null;
    new ResizeObserver(() => this.#resize()).observe(container);
    this.#resize();
  }

  /** Pixels covered by panels on each side, so the globe is centred in what is left. With fits, for tall and narrow views, its size
   *  also depends on what is left, and not only on the height. */
  setInsets(insets) {
    const isClosing = !this.stage.open && !insets.right && !insets.bottom; // the view leaves those panels little by little
    this.insets = isClosing ? { ...insets, right: this.insets.right, bottom: this.insets.bottom } : insets;
    this.#place();
  }

  /** Where the title and its buttons end, in pixels from the top. The Earth stays below. With isSmooth it moves there little by little. */
  setTitleBottom(bottom, { isSmooth }) {
    this.titleBottom = bottom;
    if (isSmooth && !matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    this.titleBottomNow = bottom;
    this.#place();
  }

  #followTitle(elapsed) {
    const left = this.titleBottom - this.titleBottomNow;
    this.titleBottomNow = Math.abs(left) < 0.5 ? this.titleBottom : this.titleBottomNow + left * (1 - Math.exp(-elapsed / TITLE_EASE_MS));
    this.#place();
  }

  /** Go to "title", "plain" or "simulation". The view glides there, unless the user prefers less motion. */
  goTo(name) {
    const stage = STAGES[name];
    if (this.stage === stage) return;
    this.stage = stage;
    const to = stage.open ? this.arrival : stage.low ? HOME.clone().applyAxisAngle(this.earth.up, this.earth.rotation.y) : null;
    this.arrival = null;
    if (to && this.following && this.messagesCentre.lengthSq()) to.copy(this.#towardsMessages().setLength(to.length())); // and on with them, without turning back
    this.glide = { elapsed: 0, before: { ...this.now }, from: this.camera.position.clone(), to, sun: this.sunBefore, isInstant: matchMedia("(prefers-reduced-motion: reduce)").matches };
    this.sunBefore = null;
  }

  /** Whether the view still has a good part of its glide ahead. */
  get isFarOff() { return this.glide !== null && !(this.glide.eased > NEARLY); }

  #moveGlide(elapsed) {
    const { before, from, to, isInstant } = this.glide, { stage } = this;
    const progress = isInstant ? 1 : Math.min(this.glide.elapsed / GLIDE_MS, 1), eased = THREE.MathUtils.smootherstep(progress, 0, 1); // it neither starts, turns to slowing down nor stops with a jolt
    this.glide.elapsed += elapsed;
    this.glide.eased = eased;
    for (const key of ["low", "open"]) this.now[key] = before[key] + (stage[key] - before[key]) * eased;
    this.#place();
    if (to) { // around the Earth, not through it
      const length = from.length() * (to.length() / from.length()) ** eased;
      this.camera.position.copy(turnTowards(from.clone().normalize(), to.clone().normalize(), eased)).setLength(length);
    }
    this.glide.isOver = progress === 1;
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
    this.sky = new THREE.Points(stars, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true }));
    this.scene.add(this.sky);
  }

  #addEarth() {
    const manager = new THREE.LoadingManager(() => (this.isEarthLoaded = true)); // also after a failure, so that the rest is seen
    const load = (url) => {
      const texture = new THREE.TextureLoader(manager).load(url);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      return texture;
    };
    this.sun = { value: FIRST_SUN.clone() };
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
    const message = new THREE.Mesh(new THREE.PlaneGeometry(2, 2, 16, 16), new THREE.ShaderMaterial({
      vertexShader: MESSAGE_VERTEX, fragmentShader: MESSAGE_FRAGMENT, transparent: true, depthWrite: false, depthTest: false, // #drawMessages leaves out the far side
      uniforms: { place: { value: new THREE.Vector3() }, size: { value: MESSAGE_SIZE }, shift: { value: new THREE.Vector2() }, color: { value: rgb.route },
        strength: { value: 1 }, viewHeight: this.viewHeight, reveal: this.reveal },
    }));
    message.frustumCulled = false;
    message.renderOrder = 4;
    message.visible = false;
    this.scene.add(message);
    return message;
  }

  /** Show these pins, [{name, lat, lon}], on the globe. With a simulation, setSimulation does it. */
  setPins(pins) {
    if (this.pinPoints) { this.scene.remove(this.pinPoints); this.pinPoints.geometry.dispose(); this.pinPoints.material.dispose(); }
    this.pins = pins.map((pin) => {
      const onEarth = onGlobe(pin);
      return { pin, onEarth, world: onEarth.clone() };
    });
    const geometry = dynamicGeometry(pins.length, "tint", 3);
    geometry.setAttribute("size", new THREE.BufferAttribute(new Float32Array(pins.length).fill(PIN_SIZE), 1));
    this.pinPoints = new THREE.Points(geometry, new THREE.ShaderMaterial({
      vertexShader: POINT_VERTEX, fragmentShader: PIN_FRAGMENT, transparent: true, depthWrite: false, depthTest: false, // the far side is left out by hand
      uniforms: { ratio: { value: this.renderer.getPixelRatio() }, shape: { value: this.pinShape }, reveal: this.pinReveal },
    }));
    this.pinPoints.frustumCulled = false;
    this.pinPoints.renderOrder = 5;
    this.scene.add(this.pinPoints);
  }

  /** Ground stations, [{name, lat, lon, planned}], instead of the current ones. In every index they come after the pins. */
  setStations(stations) {
    if (this.stationMarks) { this.earth.remove(this.stationMarks); this.stationMarks.geometry.dispose(); this.stationMarks.material.dispose(); }
    this.stations = stations.map((station) => ({ station, onEarth: onGlobe(station), world: new THREE.Vector3() }));
    const geometry = new THREE.InstancedBufferGeometry(), perStation = (values, size) => new THREE.InstancedBufferAttribute(new Float32Array(values), size);
    geometry.setAttribute("position", new THREE.PlaneGeometry(2.4, 2.4).attributes.position).setIndex([0, 2, 1, 2, 3, 1]); // with room for a soft edge
    geometry.setAttribute("place", perStation(this.stations.flatMap(({ onEarth }) => onEarth.toArray()), 3));
    geometry.setAttribute("planned", perStation(stations.map(({ planned }) => Number(planned)), 1));
    this.stationMarks = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      vertexShader: STATION_VERTEX, fragmentShader: STATION_FRAGMENT, transparent: true, depthWrite: false,
      uniforms: { color: { value: rgb.cable }, viewHeight: this.viewHeight, reveal: this.reveal },
    }));
    this.stationMarks.frustumCulled = false;
    this.stationMarks.visible = false;
    this.earth.add(this.stationMarks);
    if (!this.simulation) return;
    this.current.splice(this.#firstStation, Infinity, ...this.stations.map(({ world }) => world));
    this.hovered = null;
  }

  showStations(areShown) { this.stationMarks.visible = areShown; }

  /** Turn the view to a place on the ground, little by little unless the user prefers less motion. A glide on its way goes there. */
  turnTo(place) {
    this.earth.updateMatrixWorld();
    const from = this.camera.position.clone(), to = onGlobe(place).applyAxisAngle(this.earth.up, this.earth.rotation.y).setLength(from.length());
    this.glide = { elapsed: 0, before: { ...this.now }, from, to, sun: null, isInstant: matchMedia("(prefers-reduced-motion: reduce)").matches };
  }

  /** While set, a click on the globe runs onPlace({lat, lon}) instead of choosing a satellite. */
  placePins(onPlace) {
    this.onPlace = onPlace;
    this.hovered = null;
    this.canvas.style.cursor = onPlace ? "crosshair" : "grab";
  }

  /** The point of the globe under the pointer, or null. */
  #groundAt(event) {
    const box = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), this.camera);
    const hit = ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1), new THREE.Vector3());
    if (!hit) return null;
    const { x, y, z } = this.earth.worldToLocal(hit);
    return { lat: THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(y, -1, 1))), lon: THREE.MathUtils.radToDeg(Math.atan2(-z, x)) };
  }

  #resize() {
    const { clientWidth: width, clientHeight: height } = this.container;
    this.size = { width, height }; // reading it from the page in every frame would make the browser work out its styles again
    this.renderer.setSize(width, height);
    this.viewHeight.value = height;
    this.camera.aspect = width / height;
    this.#place();
  }

  /** Put the centre of the Earth where the panels leave room, or low under the title. */
  #place() {
    const { width, height } = this.size, { left, right, bottom, fits } = this.insets, { low, open } = this.now;
    const zoom = fits ? FILL * Math.min(width - right * open, height - bottom * open) / height : 1;
    const radius = (zoom * height) / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / Math.sqrt(HOME.lengthSq() - 1); // of the Earth, in pixels, seen from HOME
    const top = this.titleBottomNow + Math.max(TITLE_GAP * height, SMALLEST_TITLE_GAP_PX);
    const lowZoom = THREE.MathUtils.clamp((LOW_CENTRE * height - top) / radius, SMALLEST_LOW_ZOOM, LOW_ZOOM);
    const lowCentre = Math.max(LOW_CENTRE * height, top + lowZoom * radius);
    this.camera.zoom = lowZoom ** low * zoom;
    this.camera.setViewOffset(width, height, (right * open - left) / 2, (bottom * open) / 2 - (lowCentre - height / 2) * low, width, height); // also updates the projection
    this.reveal.value = open;
  }

  #listenForPicks() {
    let down = null;
    this.canvas.addEventListener("pointerdown", (event) => {
      if (this.glide) this.glide.to = null; // the user turns the Earth now
      down = [event.clientX, event.clientY];
      this.following = false;
    });
    this.canvas.addEventListener("wheel", () => (this.framed = null), { passive: true });
    this.canvas.addEventListener("pointerup", (event) => {
      if (!down || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > (event.pointerType === "touch" ? 10 : 4)) return; // a finger always moves a little
      if (this.onPlace) {
        const place = this.#groundAt(event);
        if (place) this.onPlace(place);
        return;
      }
      const index = this.#pointAt(event);
      if (index !== null && index < this.#firstStation) this.onPick(index, event.shiftKey);
    });
    this.canvas.addEventListener("pointermove", (event) => {
      if (this.onPlace) return;
      this.hovered = event.buttons || this.controls.isTurning ? null : this.#pointAt(event); // while it turns, names would flash by
      this.canvas.style.cursor = this.hovered === null ? "grab" : "pointer";
    });
    this.canvas.addEventListener("pointerleave", () => (this.hovered = null));
  }

  get #firstStation() { return this.satelliteCount + this.pins.length; }

  /** The satellite, pin or station under the pointer, or null. */
  #pointAt(event) {
    if (!this.simulation) return null;
    const box = this.canvas.getBoundingClientRect();
    let best = null, bestDistance = 16;
    const stations = this.stationMarks.visible ? this.stations.keys().map((n) => this.#firstStation + n) : [];
    for (const i of [...this.shown, ...stations]) {
      const point = this.#screenPosition(this.current[i]);
      const distance = Math.hypot(point.x - event.clientX + box.left, point.y - event.clientY + box.top);
      if (point.visible && distance < bestDistance) [best, bestDistance] = [i, distance];
    }
    return best;
  }

  #position(index, time, out) {
    const { positions, steps, step_s: step } = this.simulation;
    const at = Math.min(Math.max(time / step, 0), steps - 1);
    const k = Math.min(Math.floor(at), steps - 2), f = at - k, o = (index * steps + k) * 3;
    const before = (1 - f) * KM, after = f * KM; // written out, because it runs for thousands of satellites in every frame
    return out.set(positions[o] * before + positions[o + 3] * after, positions[o + 2] * before + positions[o + 5] * after, -(positions[o + 1] * before + positions[o + 4] * after));
  }

  #screenPosition(world) {
    const eye = this.camera.position;
    const ray = world.clone().sub(eye), length = ray.length();
    ray.divideScalar(length);
    const along = -eye.dot(ray), off2 = eye.lengthSq() - along * along;
    const hidden = along > 0 && off2 < 1 && along - Math.sqrt(1 - off2) < length;
    const p = world.clone().project(this.camera);
    return { x: (p.x + 1) / 2 * this.size.width, y: (1 - p.y) / 2 * this.size.height, visible: !hidden && p.z < 1 };
  }

  /** Pins come after the satellites in simulation.satellites, and have a `pin`. keepView leaves the camera where it is. */
  setSimulation(simulation, { keepView = false } = {}) {
    for (const old of this.objects ?? []) { this.scene.remove(old); old.geometry.dispose(); old.material.dispose(); }
    this.simulation = simulation;
    const count = simulation.satellites.length;
    this.large = simulation.windows === null;
    this.shown = [...simulation.satellites.keys()];
    if (!keepView) this.arePinsComing = !this.stage.open && !this.pins.length;
    this.setPins(simulation.satellites.flatMap(({ pin }) => (pin ? [pin] : [])));
    this.satelliteCount = count - this.pins.length;
    this.current = [...Array.from({ length: this.satelliteCount }, () => new THREE.Vector3()), ...this.pins.map(({ world }) => world), ...this.stations.map(({ world }) => world)];
    this.hovered = null;

    const points = dynamicGeometry(count, "tint", 3);
    points.setAttribute("size", new THREE.BufferAttribute(new Float32Array(count), 1));
    this.points = new THREE.Points(points, new THREE.ShaderMaterial({
      vertexShader: POINT_VERTEX, fragmentShader: POINT_FRAGMENT, transparent: true, depthWrite: false,
      uniforms: { ratio: { value: this.renderer.getPixelRatio() }, reveal: this.reveal },
    }));
    this.trails = new THREE.LineSegments(dynamicGeometry((this.large ? LARGE_TRAILS : count) * TRAIL_POINTS * 2, "color", 4),
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
    this.thinLinks = new THREE.LineSegments(dynamicGeometry(this.large ? 2 * count : count * (count - 1), "color", 3),
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.4, depthWrite: false }));
    this.boldLinks = this.#boldLines();
    this.objects = [this.trails, this.thinLinks, this.boldLinks, this.points];
    for (const object of this.objects) { object.frustumCulled = false; this.scene.add(object); }
    this.points.renderOrder = 3;

    if (keepView) return;
    let farthest = 0;
    for (let i = 0; i < this.satelliteCount; i++) farthest = Math.max(farthest, this.#position(i, 0, this.current[i]).length());
    // Start over the lit side, a little off the Sun so the day and night edge shows.
    // With pins it starts over the first one, and a large simulation over its first satellite, to show what they see.
    const isOpening = !this.stage.open, turnedBefore = this.earth.rotation.y;
    this.#turnEarth(0);
    if (isOpening) { // turn the view with the Earth, so that nothing seems to move until the glide
      const turned = this.earth.rotation.y - turnedBefore, up = this.earth.up;
      this.camera.position.applyAxisAngle(up, turned);
      this.sky.rotation.y += turned;
      this.sunBefore = this.sun.value.clone().applyAxisAngle(up, turned);
    }
    const before = this.camera.position.clone();
    const start = this.pins[0]?.world ?? (this.large ? this.current[0] : null), toward = start ?? toScene(simulation.earth.sun_start);
    const angle = Math.atan2(toward.z, toward.x) + (start ? 0.3 : 0.7);
    this.camera.position.set(Math.cos(angle), 0.45, Math.sin(angle)).setLength(Math.max(4.6, farthest * 3));
    if (!isOpening) return;
    this.arrival = this.camera.position.clone(); // the view gets there with the glide to the centre
    this.camera.position.copy(before);
  }

  /** Draw only these satellites and pins, by index. */
  setShown(indices) {
    this.shown = indices;
    this.hovered = null;
  }

  #boldLines() {
    const lines = new LineSegments2(new LineSegmentsGeometry(), new LineMaterial({ linewidth: 3, vertexColors: true, transparent: true }));
    lines.renderOrder = 2;
    return lines;
  }

  /** Keep the messages on the near side of the Earth until the user drags the view. path: the satellites, pins and stations they go through,
   *  its two ends first. The view comes closer if they are all close together, and goes back out for a long path, until the user zooms. */
  followMessage(path) {
    this.following = true;
    this.framed = path;
    this.followedMs = 0;
  }

  #towardsMessages() {
    const target = this.messagesCentre.clone().normalize();
    target.y = Math.min(Math.max(target.y, -0.75), 0.75); // stay off the poles, where the view would spin
    return target.normalize();
  }

  /** How far from the centre of the Earth the view has to be for the path, from how far it is now. */
  #framedDistance(now) {
    if (!this.framed) return now;
    const places = this.framed.map((i) => this.current[i]), middle = places[0].clone().add(places[1]).divideScalar(2);
    const extent = Math.max(...places.map((place) => place.distanceTo(middle)));
    const { width, height } = this.size, { left, right, bottom } = this.insets, room = Math.min(width - left - right, height - bottom);
    const fits = 1 + ((this.camera.zoom * height) / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * extent) / (PATH_FILL * room);
    return Math.max(Math.min(fits, Math.max(now, HOME.length())), this.controls.minDistance);
  }

  /** During a glide it turns the place where the view arrives, so that the glide goes on into the turn without a stop. */
  #turnToMessages(elapsed) {
    const position = this.glide ? this.glide.to : this.camera.position;
    if (!position) return;
    this.followedMs += elapsed;
    const share = 1 - Math.exp((-FOLLOW_PER_S * Math.min(this.followedMs / FOLLOW_EASE_MS, 1) * elapsed) / 1000), distance = position.length() * (this.#framedDistance(position.length()) / position.length()) ** share;
    position.normalize().lerp(this.#towardsMessages(), share).setLength(distance);
  }

  #turnEarth(time) {
    const { earth } = this.simulation;
    this.earth.rotation.y = earth.sidereal_angle + earth.rotation_rad_per_s * time;
    for (const { onEarth, world } of [...this.pins, ...this.stations]) world.copy(onEarth).applyAxisAngle(this.earth.up, this.earth.rotation.y);
  }

  /** now: when the frame started, as requestAnimationFrame gives it. time: of the simulation, in seconds.
   *  links: [{a, b, open}], bold: [{a, b, color, cable}], messages: up to three, [{from, to, progress, cable, color, landing}].
   *  A cable follows the ground. landing goes from 0 to 1 while a message fades into its destination. named: the satellites and stations of the path, which get a label. unnamed: those that have none for now.
   *  lit: satellites to mark as in sight. All are indices of satellites or pins; a or b is null when hidden. */
  draw(now, time, { a, b, links, bold, lit = [], messages = [], named = [], unnamed = [] }) {
    const elapsed = Math.min(now - (this.drawnAt ?? now), LONGEST_FRAME_MS);
    this.drawnAt = now;
    this.controls.advance(elapsed);
    if (this.titleBottomNow !== this.titleBottom) this.#followTitle(elapsed);
    if (this.glide) this.#moveGlide(elapsed);
    this.pinReveal.value = this.arePinsComing ? this.reveal.value : 1;
    if (this.simulation) {
      const { earth, duration } = this.simulation;
      this.#turnEarth(time);
      this.sun.value.copy(toScene(earth.sun_start)).lerp(toScene(earth.sun_end), time / duration).normalize();
      const sunBefore = this.sunBefore ?? this.glide?.sun;
      if (sunBefore) this.sun.value.copy(turnTowards(sunBefore, this.sun.value, this.sunBefore ? 0 : this.glide.eased));
      const isStill = Math.abs(time - this.drawnTime) < STILL_S && this.shown === this.drawnShown; // no need to place thousands of satellites again
      if (!isStill) {
        this.shownSatellites = this.shown.filter((i) => i < this.satelliteCount);
        for (const i of this.shownSatellites) this.#position(i, time, this.current[i]);
        [this.drawnTime, this.drawnShown] = [time, this.shown];
      }
      this.#drawPoints(a, b, lit, isStill);
      this.#drawTrails(time, a, b, bold);
      if (!isStill || links !== this.drawnLinks) this.#drawThinLinks(links);
      this.#drawBoldLinks(bold);
      this.#moveMessages(messages);
      if (messages.length && this.following && this.stage.open) this.#turnToMessages(elapsed); // not before the opening, which would then start in two steps
    }
    if (this.glide?.isOver) { // only now, or the turn to the messages would count twice in this frame
      this.glide = null;
      if (this.stage.open) this.arePinsComing = false;
    }
    this.camera.lookAt(this.controls.target);
    this.camera.updateMatrixWorld();
    this.#drawMessages(messages);
    this.#drawPins(a, b);
    this.renderer.render(this.scene, this.camera);
    if (this.isEarthLoaded) this.canvas.classList.add("ready"); // it fades in with the Earth already drawn
    this.#drawLabels(a, b, named, unnamed);
  }

  #moveMessages(messages) {
    this.messagesCentre.setScalar(0);
    this.messages.forEach((mesh, n) => {
      mesh.visible = n < messages.length;
      if (!mesh.visible) return;
      const { from, to, progress, cable } = messages[n], place = mesh.material.uniforms.place.value;
      if (cable) place.copy(this.#alongCable(from, to, progress));
      else place.lerpVectors(this.current[from], this.current[to], progress);
      this.messagesCentre.add(place);
    });
  }

  #drawMessages(messages) {
    messages.forEach(({ color, landing }, n) => {
      const { uniforms } = this.messages[n].material, eased = 1 - (1 - landing) ** 2;
      uniforms.color.value = rgb[color];
      uniforms.size.value = MESSAGE_SIZE * (1 + (LANDED_SIZE - 1) * eased);
      uniforms.strength.value = (1 - eased) * THREE.MathUtils.smoothstep(this.#overHorizon(uniforms.place.value), -HORIZON_FADE, HORIZON_FADE);
      uniforms.shift.value.setScalar(0);
    });
    messages.forEach((message, n) => {
      for (let other = n + 1; other < messages.length; other++) if (!message.landing && !messages[other].landing) this.#partMessages(message, this.messages[n], this.messages[other]);
    });
  }

  /** Move two messages that are in the same place a little to each side of their way, only on the screen. */
  #partMessages({ from, to }, ...meshes) {
    const { width, height } = this.size, [one, other] = meshes.map(({ material }) => material.uniforms);
    const [here, there, start, end] = [one.place.value, other.place.value, this.current[from], this.current[to]].map((world) => this.#screenPosition(world));
    const apart = MESSAGE_GAP - Math.hypot(here.x - there.x, here.y - there.y), length = Math.hypot(end.x - start.x, end.y - start.y);
    if (apart <= 0 || length < 1) return;
    const shift = new THREE.Vector2(-(end.y - start.y) / length / width, -(end.x - start.x) / length / height).multiplyScalar(apart);
    one.shift.value.add(shift);
    other.shift.value.sub(shift);
  }

  /** How far a place is from going behind the Earth, in radians. Negative when it is behind. */
  #overHorizon(world) {
    const eye = this.camera.position;
    return Math.acos(1 / eye.length()) + Math.acos(Math.min(1 / world.length(), 1)) - eye.angleTo(world);
  }

  /** Where a satellite, pin or station is on the screen, {x, y, visible}. */
  onScreen(index) { return this.#screenPosition(this.current[index]); }

  /** The side of a place, "left" or "right", where a text beside it covers the least of the bold lines and fits on the screen. When another place,
   *  the other end of the path, is so close that the text could cover it, the side is the opposite one. */
  freeSide(index, other) {
    const { x, y } = this.onScreen(index), { left, right } = this.insets, covered = { left: 0, right: 0 }, room = this.following ? TEXT_BESIDE.fitsSoon : TEXT_BESIDE.fits;
    if (x - left < room) covered.left = Infinity;
    if (this.size.width - right - x < room) covered.right = Infinity;
    const end = this.onScreen(other);
    if (end.visible && Math.abs(end.x - x) < TEXT_BESIDE.to && Math.abs(end.y - y) < TEXT_BESIDE.above) covered[end.x < x ? "left" : "right"] += TEXT_BESIDE.to;
    for (const [from, to] of this.boldSegments) {
      const [start, end] = [from, to].map((world) => this.#screenPosition(world));
      const steps = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / 4); // a point every 4 pixels
      for (let n = 0; n <= steps; n++) {
        const across = start.x + ((end.x - start.x) * n) / steps - x, down = start.y + ((end.y - start.y) * n) / steps - y;
        if (Math.abs(across) > TEXT_BESIDE.from && Math.abs(across) < TEXT_BESIDE.to && down > -TEXT_BESIDE.above && down < 0) covered[across < 0 ? "left" : "right"]++;
      }
    }
    return covered.left < covered.right ? "left" : "right";
  }

  #colorOf(i, a, b) { return i === a ? rgb.a : i === b ? rgb.b : rgb.other; }

  #drawPins(a, b) {
    const { position, tint } = this.pinPoints.geometry.attributes, first = this.simulation ? this.satelliteCount : 0;
    let n = 0;
    this.pins.forEach(({ world }, i) => {
      if (!this.#screenPosition(world).visible) return;
      const color = this.#colorOf(first + i, a, b);
      position.setXYZ(n, world.x, world.y, world.z);
      tint.setXYZ(n++, color.r, color.g, color.b);
    });
    this.pinPoints.geometry.setDrawRange(0, n);
    position.needsUpdate = tint.needsUpdate = true;
  }

  #drawPoints(a, b, lit, isStill) {
    const { position, tint, size } = this.points.geometry.attributes;
    const zoom = Math.min(1, Math.max(0.35, 5 / this.camera.position.length())); // from afar, thousands of points would merge
    if (!isStill) {
      this.shownSatellites.forEach((i, n) => { const { x, y, z } = this.current[i]; position.setXYZ(n, x, y, z); });
      this.points.geometry.setDrawRange(0, this.shownSatellites.length);
      position.needsUpdate = true;
    }
    const look = [this.shown, a, b, this.hovered, zoom, ...lit];
    if (look.length === this.drawnLook?.length && look.every((each, n) => each === this.drawnLook[n])) return;
    this.drawnLook = look;
    const marked = new Set(lit);
    this.shownSatellites.forEach((i, n) => {
      const isLit = marked.has(i) && i !== b, color = isLit ? rgb.open : this.#colorOf(i, a, b);
      tint.setXYZ(n, color.r, color.g, color.b);
      size.setX(n, i === a || i === b ? 30 : i === this.hovered ? 26 : this.large ? (isLit ? 11 : 7) * zoom : 17);
    });
    tint.needsUpdate = size.needsUpdate = true;
  }

  #drawTrails(time, a, b, bold) {
    const { position, color } = this.trails.geometry.attributes;
    const from = new THREE.Vector3(), to = new THREE.Vector3();
    let v = 0;
    const { satellites } = this.simulation;
    const trailed = this.large ? [...new Set([a, b, ...bold.flatMap((link) => [link.a, link.b])])].filter((i) => i !== null && i < this.satelliteCount).slice(0, LARGE_TRAILS) : this.shownSatellites;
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

  /** A point of the shortest way over the ground between two places. */
  #alongCable(a, b, part) {
    const from = this.current[a], to = this.current[b], angle = from.angleTo(to);
    if (angle < 1e-6) return from.clone();
    return from.clone().multiplyScalar(Math.sin((1 - part) * angle)).addScaledVector(to, Math.sin(part * angle)).setLength(PIN_HEIGHT + 0.001);
  }

  #drawThinLinks(links) {
    this.drawnLinks = links;
    const { position, color } = this.thinLinks.geometry.attributes;
    links.forEach(({ a, b, open }, n) => {
      const tint = open ? rgb.open : rgb.blocked;
      [a, b].forEach((i, end) => {
        position.setXYZ(n * 2 + end, this.current[i].x, this.current[i].y, this.current[i].z);
        color.setXYZ(n * 2 + end, tint.r, tint.g, tint.b);
      });
    });
    this.thinLinks.geometry.setDrawRange(0, links.length * 2);
    position.needsUpdate = color.needsUpdate = links.length > 0;
  }

  #drawBoldLinks(bold) {
    const thin = this.drawnLinks.length;
    this.thinLinks.material.opacity = (thin > 300 ? Math.min(0.2, 300 / thin) : 0.45) * this.reveal.value;
    this.trails.material.opacity = this.boldLinks.material.opacity = this.reveal.value;
    this.boldLinks.visible = bold.length > 0;
    if (!bold.length) return;
    const segments = bold.flatMap(({ a, b, color, cable }) => {
      if (!cable) return [[this.current[a], this.current[b], color]];
      const points = Array.from({ length: CABLE_POINTS + 1 }, (_, n) => this.#alongCable(a, b, n / CABLE_POINTS));
      return points.slice(1).map((point, n) => [points[n], point, color]);
    });
    this.boldSegments = segments;
    if (segments.length !== this.boldCount) {
      this.boldLinks.geometry.dispose();
      this.boldLinks.geometry = new LineSegmentsGeometry();
      this.boldCount = segments.length;
    }
    this.boldLinks.geometry.setPositions(segments.flatMap(([from, to]) => [...from.toArray(), ...to.toArray()]));
    this.boldLinks.geometry.setColors(segments.flatMap(([, , name]) => [...rgb[name].toArray(), ...rgb[name].toArray()]));
  }

  #drawLabels(a, b, named, unnamed) {
    let labelled = this.pins.map(({ pin, world }, n) => ({ name: pin.name, world, i: this.simulation ? this.satelliteCount + n : null }));
    if (this.simulation) {
      const chosen = this.shownSatellites.length <= 12 ? this.shownSatellites : [...new Set([a, b, ...named, this.hovered])].filter((i) => i !== null && i < this.satelliteCount);
      labelled.push(...chosen.map((i) => ({ name: this.simulation.satellites[i].name, world: this.current[i], i })));
      for (const i of new Set([...named, this.hovered])) {
        const each = i === null ? undefined : this.stations[i - this.#firstStation];
        if (each) labelled.push({ name: `${each.station.name}${each.station.planned ? " (not in service)" : ""}`, world: each.world, i, onLeft: true }); // a pin is often close, with its name on the right
      }
    }
    labelled = labelled.filter(({ i }) => !unnamed.includes(i));
    while (this.labels.children.length < labelled.length) this.labels.append(document.createElement("span"));
    [...this.labels.children].forEach((label, n) => {
      const { name, world, i, onLeft } = labelled[n] ?? {}, point = world && this.#screenPosition(world);
      label.hidden = !point?.visible;
      if (label.hidden) return;
      if (label.textContent !== name) label.textContent = name;
      label.style.transform = `translate(${onLeft ? `calc(${point.x - 11}px - 100%)` : `${point.x + 11}px`}, ${point.y - 8}px)`;
      label.style.opacity = i === null || i >= this.satelliteCount && i < this.#firstStation ? this.pinReveal.value : this.reveal.value;
      label.style.color = i === null ? "" : i === a ? COLORS.a : i === b ? COLORS.b : "";
    });
  }
}
