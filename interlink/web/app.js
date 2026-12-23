// Page state and controls: connects the panels to the server (api.js) and the 3D view (scene.js).

import * as api from "./api.js";
import { OrbitScene } from "./scene.js";
import { EDGE, LABEL_WIDTH, drawClearance, drawRows, rowsHit } from "./charts.js";

const $ = (id) => document.getElementById(id);
const LIST_LIMIT = 200;
const LIVE_PRESELECT = 60;
const MIN_REPLAY_SECONDS = 6;

let sources;
let listed = [];           // satellite records offered in the list
let selected = new Set();  // records chosen for the next run
let sim = null;            // latest simulation, with windows keyed by satellite pair
let pair = null;           // clearance and distance of the inspected pair
let a = 0, b = 1;
let route = null;
let time = 0, playing = false, lastFrame = null, lastDetail = 0;
let recorder = null;

const scene = new OrbitScene($("stage"), $("labels"), (index, extend) => (extend ? choosePair(a, index) : choosePair(index, b)));

// ---------- messages and formatting

function notify(message, isError = false) {
  $("notice").textContent = message;
  $("notice").classList.toggle("error", isError);
  $("notice").hidden = !message;
}

/** Run an async action from a button, showing its error to the user. */
async function attempt(button, action) {
  notify("");
  if (button) button.disabled = true;
  try { await action(); } catch (error) { notify(error.message, true); } finally { if (button) button.disabled = false; }
}

const element = (tag, text, className = "") => Object.assign(document.createElement(tag), { textContent: text, className });
const km = (value) => `${Math.round(value).toLocaleString("en")} km`;
const clockAt = (seconds) => new Date(sim.startMs + seconds * 1000).toISOString();
const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const dayTime = (seconds) => dayFormat.format(sim.startMs + seconds * 1000);
function duration(seconds) {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

// ---------- choosing satellites

function showList() {
  const query = $("search").value.trim().toLowerCase();
  const matches = listed.filter((record) => !query || record.name.toLowerCase().includes(query) || catalogNumber(record).includes(query));
  const items = matches.slice(0, LIST_LIMIT).map((record) => {
    const item = document.createElement("li"), label = document.createElement("label");
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: selected.has(record) });
    box.addEventListener("change", () => { box.checked ? selected.add(record) : selected.delete(record); showCount(); });
    label.append(box, record.name, element("span", catalogNumber(record)));
    item.append(label);
    return item;
  });
  if (!listed.length) items.push(element("p", "Choose a source above to list satellites."));
  else if (!matches.length) items.push(element("p", "No satellite matches this search."));
  else if (matches.length > LIST_LIMIT) items.push(element("p", `Showing ${LIST_LIMIT} of ${matches.length.toLocaleString("en")}. Search to narrow the list.`));
  $("satellites").replaceChildren(...items);
  $("satellites").shown = matches.slice(0, LIST_LIMIT);
  showCount();
}

const catalogNumber = (record) => String(record.omm ? record.omm.NORAD_CAT_ID : Number(record.line1.slice(2, 7)));
const showCount = () => ($("count").textContent = `${selected.size} of ${listed.length.toLocaleString("en")}, limit ${sources.max_satellites}`);

function setStart(date) { $("start").value = date.toISOString().slice(0, 16); }

function listSatellites(records, preselected = records) {
  const keep = $("keep").checked;
  listed = keep ? [...listed, ...records] : records;
  selected = new Set(keep ? [...selected, ...preselected] : preselected);
  $("search").value = "";
  showList();
}

async function chooseSource() {
  const [kind, id] = $("source").value.split(":");
  $("paste").hidden = kind !== "paste";
  if (kind === "preset") {
    const preset = sources.presets.find((p) => p.id === id);
    listSatellites(preset.satellites);
    $("start").value = preset.start;
    $("hours").value = preset.hours;
    $("step").value = preset.step_s;
  } else if (kind === "group") {
    const records = await api.loadGroup(id);
    const every = Math.max(1, Math.ceil(records.length / LIVE_PRESELECT));
    listSatellites(records, records.filter((_, i) => i % every === 0));
    setStart(id.startsWith("saved/") ? new Date(sources.saved.date) : new Date());
    $("hours").value = 6;
    $("step").value = 30;
  }
}

async function addTle(text) {
  const keep = $("keep").checked;
  const records = await api.parseTle(text);
  listSatellites(records);
  if (!keep) setStart(new Date(Math.max(...records.map((r) => Date.parse(r.epoch)))));
}

// ---------- running and inspecting

const pairKey = (i, j) => (i < j ? i * sim.satellites.length + j : j * sim.satellites.length + i);
const windowsBetween = (i, j) => sim.windowsByPair.get(pairKey(i, j));
const isOpen = (spans) => spans.some(([from, to]) => from <= time && time <= to);

async function run() {
  const satellites = listed.filter((record) => selected.has(record));
  const result = await api.runSimulation({
    satellites, start: `${$("start").value}+00:00`,
    hours: Number($("hours").value), step_s: Number($("step").value), margin_km: Number($("margin").value),
  });
  const pairData = await api.loadPair(result.id, 0, 1);
  sim = result;
  sim.windowsByPair = new Map(sim.windows.map(([i, j, spans]) => [pairKey(i, j), spans]));
  [a, b, pair, time] = [0, 1, pairData, 0];
  scene.setSimulation(sim);
  for (const select of [$("sat-a"), $("sat-b")]) {
    select.replaceChildren(...sim.satellites.map((s, i) => new Option(s.name, i)));
  }
  $("scrub").max = sim.duration;
  $("csv").href = api.csvUrl(sim.id);
  $("inspector").hidden = $("timeline").hidden = false;
  showPair();
  setPlaying(!matchMedia("(prefers-reduced-motion: reduce)").matches);
  if (sim.stale.length) {
    const [name, days] = sim.stale[0], others = sim.stale.length - 1;
    notify(`Positions may be far off: the elements of ${name}${others ? ` and ${others} more` : ""} are ${Math.round(Math.abs(days))} days from the start time.`);
  }
}

async function choosePair(i, j) {
  if (i === j) j = i === a ? b : a;       // picking the other end swaps the pair
  if (i === j) return;
  const wanted = sim.id;
  [a, b] = [i, j];
  await attempt(null, async () => {
    const data = await api.loadPair(wanted, i, j);
    if (sim.id !== wanted || a !== i || b !== j) return; // a newer choice replaced this one
    pair = data;
    showPair();
  });
}

function showPair() {
  route = null;
  $("route").replaceChildren();
  $("sat-a").value = a;
  $("sat-b").value = b;
  const spans = windowsBetween(a, b);
  const total = spans.reduce((sum, [from, to]) => sum + to - from, 0);
  $("share").textContent = `${((100 * total) / sim.duration).toFixed(1)}%`;
  $("windows").replaceChildren(...(spans.length ? spans.map(([from, to]) => {
    const item = document.createElement("li"), button = Object.assign(document.createElement("button"), { type: "button" });
    button.append(element("span", dayTime(from)), element("span", duration(to - from)));
    button.addEventListener("click", () => seek(from));
    item.append(button);
    return item;
  }) : [element("p", "These two never see each other in this period.")]));
  lastDetail = 0;
}

function directComparison(hops, ready) {
  if (hops.length === 1) return "The direct link is the fastest.";
  const transfer = Number($("transfer").value);
  const direct = windowsBetween(a, b).map(([from, to]) => [Math.max(from, ready) + transfer, to]).find(([end, to]) => end <= to);
  return direct ? `Waiting for a direct link would take ${duration(direct[0] - ready)}.` : "There is no direct link in this period.";
}

/** Replay the message from the start, at the fastest speed that still lasts a few seconds. */
function playMessage(start, total) {
  const speeds = [...$("speed").options].map((option) => Number(option.value));
  $("speed").value = speeds.findLast((speed) => total / speed >= MIN_REPLAY_SECONDS) ?? speeds[0];
  $("link-mode").value = "pair";
  seek(start);
  setPlaying(true);
  scene.followMessage();
}

async function showRoute() {
  const [from, to, id, ready] = [a, b, sim.id, time];
  const hops = await api.findRoute(id, from, to, Number($("transfer").value), ready);
  if (sim.id !== id || a !== from || b !== to) return;
  route = hops;
  if (!hops) {
    $("route").replaceChildren(element("p", "No path delivers the message before the simulation ends."));
    return;
  }
  const total = hops.at(-1).end_s - ready;
  const summary = element("li", "");
  const text = document.createElement("p");
  text.append(element("strong", `Arrives in ${duration(total)}`), ` with ${hops.length} ${hops.length === 1 ? "hop" : "hops"}. ${directComparison(hops, ready)}`);
  summary.append(text);
  playMessage(ready, total);
  $("route").replaceChildren(summary, ...hops.map((hop) => {
    const item = document.createElement("li"), button = Object.assign(document.createElement("button"), { type: "button" });
    button.append(element("span", `${sim.satellites[hop.sender].name} to ${sim.satellites[hop.receiver].name}`), element("span", clockAt(hop.start_s).slice(11, 19)));
    button.addEventListener("click", () => seek(hop.start_s));
    item.append(button);
    return item;
  }));
}

// ---------- layout

function fitScene() {
  const wide = matchMedia("(min-width: 1001px)").matches, covered = (id, size) => (wide && !$(id).hidden ? $(id)[size] : 0);
  scene.setInsets({ left: covered("setup", "offsetWidth"), right: covered("inspector", "offsetWidth"), bottom: covered("timeline", "offsetHeight") });
}

// ---------- time

function seek(seconds) { time = Math.min(Math.max(seconds, 0), sim.duration); lastDetail = 0; }

function setPlaying(value) {
  playing = value;
  if (playing && time >= sim.duration) seek(0);
  $("play").textContent = playing ? "Pause" : "Play";
}

function linksToDraw() {
  const mode = $("link-mode").value;
  if (mode === "from") {
    return sim.satellites.flatMap((_, i) => (i === a || i === b ? [] : [{ a, b: i, open: isOpen(windowsBetween(a, i)) }]));
  }
  if (mode === "all") return sim.windows.filter(([, , spans]) => isOpen(spans)).map(([i, j]) => ({ a: i, b: j, open: true }));
  return [];
}

let links = [];
function showDetails() {
  links = linksToDraw();
  const open = isOpen(windowsBetween(a, b)), at = Math.min(Math.round(time / sim.step_s), sim.steps - 1);
  $("status").textContent = open ? "In line of sight" : "Blocked by Earth";
  $("status").className = open ? "open" : "blocked";
  $("distance").textContent = km(pair.distance[at]);
  $("clearance").textContent = km(pair.clearance[at]);
  $("clock").textContent = `${clockAt(time).slice(0, 19).replace("T", " ")} UTC`;
  $("clock").dateTime = clockAt(time);
  $("open-links").textContent = `${sim.windows.filter(([, , spans]) => isOpen(spans)).length.toLocaleString("en")} of ${sim.windows.length.toLocaleString("en")} in sight`;
  $("scrub").value = time;
  windowsBetween(a, b).forEach(([from, to], i) => $("windows").children[i].firstChild.classList.toggle("current", from <= time && time <= to));
  route?.forEach((hop, i) => $("route").children[i + 1].firstChild.classList.toggle("current", hop.start_s <= time && time < hop.end_s));
  drawClearance($("chart"), pair.clearance, time / sim.duration);
  drawRows($("gantt"), others().map((i) => ({ name: sim.satellites[i].name, spans: windowsBetween(a, i), selected: i === b })), sim.duration, time / sim.duration);
}

/** Where the message is now: on its way between two satellites, or held by one of them. */
function messageAt(hops) {
  const hop = hops.find((h) => time < h.end_s) ?? hops.at(-1);
  return { from: hop.sender, to: hop.receiver, progress: Math.min(Math.max((time - hop.start_s) / (hop.end_s - hop.start_s), 0), 1) };
}

const others = () => sim.satellites.map((_, i) => i).filter((i) => i !== a);

function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = lastFrame === null ? 0 : Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  if (!sim) { scene.draw(0, { links: [], bold: [] }); return; }
  if (playing) {
    time = Math.min(time + elapsed * Number($("speed").value), sim.duration);
    if (time >= sim.duration) setPlaying(false);
  }
  if (now - lastDetail > 80 || lastDetail === 0) { showDetails(); lastDetail = now; }
  const bold = route
    ? route.map((hop) => ({ a: hop.sender, b: hop.receiver, color: hop.start_s <= time && time <= hop.end_s ? "route" : "routeIdle" }))
    : [{ a, b, color: isOpen(windowsBetween(a, b)) ? "open" : "blocked" }];
  scene.draw(time, { a, b, links, bold, message: route && messageAt(route) });
}

// ---------- video

function toggleRecording() {
  if (recorder) { recorder.stop(); return; }
  const chunks = [];
  recorder = new MediaRecorder(scene.canvas.captureStream(30), { videoBitsPerSecond: 12e6 });
  recorder.addEventListener("dataavailable", (event) => chunks.push(event.data));
  recorder.addEventListener("stop", () => {
    const url = URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType }));
    const extension = recorder.mimeType.includes("mp4") ? "mp4" : "webm";
    Object.assign(document.createElement("a"), { href: url, download: `interlink.${extension}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    recorder = null;
    $("record").textContent = "Record video";
    $("record").classList.remove("on");
  });
  recorder.start();
  $("record").textContent = "Stop and save video";
  $("record").classList.add("on");
}

// ---------- wiring

$("rows").style.setProperty("--names", `${LABEL_WIDTH}px`);
$("rows").style.setProperty("--edge", `${EDGE}px`);
new ResizeObserver(fitScene).observe($("timeline"));
addEventListener("resize", fitScene);
$("source").addEventListener("change", () => attempt($("run"), chooseSource));
$("add-tle").addEventListener("click", () => attempt($("add-tle"), () => addTle($("tle").value)));
$("open-file").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", () => attempt($("open-file"), async () => {
  const file = $("file").files[0];
  if (!file) return;
  $("tle").value = await file.text();
  $("file").value = "";
  await addTle($("tle").value);
}));
$("search").addEventListener("input", showList);
$("search").addEventListener("keydown", (event) => { if (event.key === "Enter") event.preventDefault(); });
$("select-shown").addEventListener("click", () => { $("satellites").shown.forEach((r) => selected.add(r)); showList(); });
$("select-none").addEventListener("click", () => { selected.clear(); showList(); });
$("now").addEventListener("click", () => setStart(new Date()));
$("setup").addEventListener("submit", (event) => { event.preventDefault(); attempt($("run"), run); });
$("sat-a").addEventListener("change", (event) => choosePair(Number(event.target.value), b));
$("sat-b").addEventListener("change", (event) => choosePair(a, Number(event.target.value)));
$("swap").addEventListener("click", () => choosePair(b, a));
$("find-route").addEventListener("click", () => attempt($("find-route"), showRoute));
$("play").addEventListener("click", () => setPlaying(!playing));
$("scrub").addEventListener("input", (event) => seek(Number(event.target.value)));
$("link-mode").addEventListener("change", () => (lastDetail = 0));
$("record").addEventListener("click", () => attempt(null, async () => toggleRecording()));
$("chart").addEventListener("click", (event) => seek((event.offsetX / $("chart").clientWidth) * sim.duration));
$("gantt").addEventListener("click", (event) => {
  const { row, progress } = rowsHit($("gantt"), event);
  const other = others()[row];
  if (progress !== null) seek(progress * sim.duration);
  if (other !== undefined && other !== b) choosePair(a, other);
});
document.addEventListener("keydown", (event) => {
  if (!sim || event.target.closest("input, select, textarea, button")) return;
  if (event.key === " ") { event.preventDefault(); setPlaying(!playing); }
  if (event.key === "ArrowRight") seek(time + sim.step_s);
  if (event.key === "ArrowLeft") seek(time - sim.step_s);
});

attempt($("run"), async () => {
  sources = await api.loadSources();
  const group = (label, options) => {
    const node = Object.assign(document.createElement("optgroup"), { label });
    node.append(...options);
    return node;
  };
  $("source").append(
    group("From the thesis", sources.presets.map((p) => new Option(p.name, `preset:${p.id}`))),
    group("Live from CelesTrak", Object.entries(sources.groups).map(([id, name]) => new Option(name, `group:${id}`))),
    ...(sources.saved ? [group(`Saved on ${sources.saved.date.slice(0, 10)}`, Object.entries(sources.saved.groups).map(([id, name]) => new Option(name, `group:saved/${id}`)))] : []),
    group("Your own", [new Option("Paste or open TLE", "paste:")]),
  );
  await chooseSource();
  await run();
  requestAnimationFrame(frame);
});
