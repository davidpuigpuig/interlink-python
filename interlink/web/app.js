// Page state and controls: connects the panels to the server (api.js) and the 3D view (scene.js).

import * as api from "./api.js";
import { OrbitScene } from "./scene.js";
import { Picker } from "./picker.js";
import { catalogNumber, matching, recordKey } from "./records.js";
import { readSimulation, simulationText } from "./simulation-file.js";
import { SatelliteSelect } from "./satellite-select.js";
import { EDGE, LABEL_WIDTH, drawClearance, drawRows, rowsHit } from "./charts.js";

const $ = (id) => document.getElementById(id);
const LIST_LIMIT = 200;
const MIN_REPLAY_SECONDS = 6;
const STALE_MS = 14 * 86400e3;
const LARGE_ROWS = 100;

let allPairsLimit, picker;
let listed = [];           // the working list of satellite records
let selected = new Set();  // those of the list that take part in the next run
let sim = null;            // latest simulation. A large one has no windows of its own
let sight = [];            // windows from satellite a to each satellite, by index
let rowSatellites = [];    // satellites with a timeline row
let pair = null;           // clearance and distance of the inspected pair
let a = 0, b = 1, pairRequest = 0;
let route = null;          // hops of the path found, and when its message is sent and delivered
let sentAt = 0, deliveredAt = 0;
let time = 0, playing = false, lastFrame = null, lastDetail = 0;
let recorder = null;

const scene = new OrbitScene($("stage"), $("labels"), (index, extend) => (extend ? choosePair(a, index) : choosePair(index, b)));

const fromSelect = new SatelliteSelect($("sat-a"), $("sat-a-list"), (index) => choosePair(index, b));
const toSelect = new SatelliteSelect($("sat-b"), $("sat-b-list"), (index) => choosePair(a, index));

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

// ---------- the working list

function showList() {
  const matches = matching(listed, $("search").value);
  const items = matches.slice(0, LIST_LIMIT).map((record) => {
    const item = document.createElement("li"), label = document.createElement("label");
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: selected.has(record) });
    box.addEventListener("change", () => { box.checked ? selected.add(record) : selected.delete(record); showCount(); });
    label.append(box, record.name);
    label.title = `Catalogue number ${catalogNumber(record)}`;
    const remove = Object.assign(element("button", "\u00d7", "remove"), { type: "button", title: "Remove from the list" });
    remove.setAttribute("aria-label", `Remove ${record.name}`);
    remove.addEventListener("click", () => removeFromList([record]));
    item.append(label, remove);
    return item;
  });
  if (!listed.length) items.push(element("p", "Your list is empty."));
  else if (!matches.length) items.push(element("p", "No satellite matches this search."));
  else if (matches.length > LIST_LIMIT) items.push(element("p", `Showing ${LIST_LIMIT} of ${matches.length.toLocaleString("en")}. Search to see the others.`));
  $("satellites").replaceChildren(...items);
  $("search").hidden = $("list-tools").hidden = !listed.length;
  showCount();
}

function showCount() {
  $("count").textContent = !listed.length ? "" : `${selected.size.toLocaleString("en")} of ${listed.length.toLocaleString("en")} selected`;
  $("large-note").hidden = selected.size <= allPairsLimit;
  $("remove-selected").disabled = !selected.size;
  $("save-simulation").disabled = !listed.length;
}

function removeFromList(records) {
  const gone = new Set(records);
  listed = listed.filter((record) => !gone.has(record));
  gone.forEach((record) => selected.delete(record));
  if (!listed.length) $("search").value = "";
  showList();
}

function setStart(date) { $("start").value = date.toISOString().slice(0, 16); }

/** Add chosen satellites, selected, and run at once when the selection allows it. */
function addToList(records) {
  const known = new Set(listed.map(recordKey)), added = records.filter((record) => !known.has(recordKey(record)));
  const oldElements = added.every((record) => record.line1 && Math.abs(Date.now() - Date.parse(record.epoch)) > STALE_MS);
  // A first list made only of old elements is simulated at their own date. Otherwise the start is left alone.
  if (!listed.length && oldElements) setStart(new Date(Math.max(...added.map((record) => Date.parse(record.epoch)))));
  listed = [...listed, ...added];
  added.forEach((record) => selected.add(record));
  $("search").value = "";
  showList();
  runIfPossible();
}

function runIfPossible() {
  if (selected.size < 2) notify("Select at least two satellites to run a simulation.");
  else attempt($("run"), run);
}

// ---------- files

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}

const SETTINGS = { hours: "hours", step_s: "step", margin_km: "margin", transfer_s: "transfer", range_km: "range" }; // name in the file -> input

function saveSimulation() {
  const settings = Object.fromEntries(Object.entries(SETTINGS).map(([key, id]) => [key, Number($(id).value)]));
  const start = $("start").value;
  const text = simulationText({ start: `${start}Z`, ...settings, satellites: listed, selected });
  download(new Blob([text], { type: "application/json" }), `simulation-${start.replace(":", "")}.json`);
}

/** Replace the list and the settings with those of a file, and run it. */
function openSimulation(text) {
  const setup = readSimulation(text);
  setStart(new Date(setup.start));
  for (const [key, id] of Object.entries(SETTINGS)) if (setup[key] !== undefined) $(id).value = setup[key];
  ({ satellites: listed, selected } = setup);
  $("search").value = "";
  showList();
  runIfPossible();
}

// ---------- running and inspecting

const isLarge = () => sim.windows === null;
const isOpen = (spans) => spans.some(([from, to]) => from <= time && time <= to);

async function run() {
  const satellites = listed.filter((record) => selected.has(record));
  let result, data, spans, second = 1;
  $("run").textContent = "Calculating";
  try {
    result = await api.runSimulation({
      satellites, start: `${$("start").value}+00:00`,
      hours: Number($("hours").value), step_s: Number($("step").value), margin_km: Number($("margin").value),
    }, (progress) => ($("run").textContent = `Calculating ${Math.round(100 * progress)}%`));
    spans = await loadSight(result, 0);
    if (result.windows === null) second = Math.max(1, spans.findIndex(([first]) => first?.[0] === 0)); // start with one in sight
    data = await api.loadPair(result.id, 0, second);
  } finally {
    $("run").textContent = "Run simulation";
  }
  const modeChanged = (sim !== null && isLarge()) !== (result.windows === null);
  sim = result;
  [a, b, pair, sight, time] = [0, second, data, spans, 0];
  if (modeChanged) showMode();
  scene.setSimulation(sim);
  for (const select of [fromSelect, toSelect]) select.setSatellites(sim.satellites);
  $("scrub").max = sim.duration;
  $("welcome").hidden = true;
  $("inspector").hidden = $("timeline").hidden = false;
  showPair();
  setPlaying(!matchMedia("(prefers-reduced-motion: reduce)").matches);
  if (sim.excluded.length) {
    const others = sim.excluded.length - 1;
    notify(`Left out because their position cannot be calculated: ${sim.excluded[0]}${others ? ` and ${others} more` : ""}.`);
  } else if (sim.stale.length) {
    const [name, days] = sim.stale[0], others = sim.stale.length - 1;
    notify(`Positions may be far off: the elements of ${name}${others ? ` and ${others} more` : ""} are ${Math.round(Math.abs(days))} days from the start time.`);
  }
}

/** Windows from satellite i to each satellite: already in a normal simulation, calculated on request in a large one. */
async function loadSight(simulation, i) {
  if (simulation.windows === null) return api.loadSight(simulation.id, i);
  const spans = simulation.satellites.map(() => []);
  for (const [from, to, windows] of simulation.windows) {
    if (from === i) spans[to] = windows;
    if (to === i) spans[from] = windows;
  }
  return spans;
}

/** A large simulation shows what one satellite sees, so the choices about all pairs go away. */
function showMode() {
  const large = isLarge();
  $("all-links").hidden = $("all-links").disabled = $("csv-all").hidden = large;
  $("range-row").hidden = !large;
  $("link-mode").value = large ? "from" : "all";
  $("csv").textContent = large ? "Windows of the first satellite" : "All windows";
}

async function choosePair(i, j) {
  if (i === j) j = i === a ? b : a;       // picking the other end swaps the pair
  if (i === j) return;
  const wanted = sim.id, request = ++pairRequest;
  await attempt(null, async () => {
    const [data, spans] = await Promise.all([api.loadPair(wanted, i, j), i === a ? sight : loadSight(sim, i)]);
    if (sim.id !== wanted || request !== pairRequest) return; // a newer choice replaced this one
    [a, b, pair, sight] = [i, j, data, spans];
    showPair();
  });
}

function showPair() {
  route = null;
  $("route").replaceChildren();
  $("route-span").hidden = true;
  fromSelect.value = a;
  toSelect.value = b;
  chooseRows();
  const spans = sight[b];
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

/** Every other satellite or, in a large simulation, the inspected one, those of the route and those longest in sight. */
function chooseRows() {
  rowSatellites = sim.satellites.map((_, i) => i).filter((i) => i !== a);
  $("rows-note").hidden = !isLarge();
  if (!isLarge()) return;
  const first = [...new Set([...(route ?? []).map((hop) => hop.receiver), b])];
  const seconds = sight.map((spans) => spans.reduce((sum, [from, to]) => sum + to - from, 0));
  const count = rowSatellites.length, longest = rowSatellites.filter((i) => !first.includes(i)).sort((i, j) => seconds[j] - seconds[i]);
  rowSatellites = [...first, ...longest.slice(0, LARGE_ROWS - first.length)];
  $("rows-note").textContent = `Rows: ${route ? "the path" : sim.satellites[b].name}, then the ${rowSatellites.length - first.length} satellites longest in sight of ${sim.satellites[a].name}, out of ${count.toLocaleString("en")}.`;
}

function directComparison(hops, ready) {
  if (hops.length === 1) return "The direct link is the fastest.";
  const transfer = Number($("transfer").value);
  const direct = sight[b].map(([from, to]) => [Math.max(from, ready) + transfer, to]).find(([end, to]) => end <= to);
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
  $("find-route").textContent = "Searching";
  let hops;
  try {
    hops = await api.findRoute(id, from, to, Number($("transfer").value), ready, Number($("range").value));
  } finally {
    $("find-route").textContent = "Find path";
  }
  if (sim.id !== id || a !== from || b !== to) return;
  route = hops;
  chooseRows();
  $("route-span").hidden = !hops;
  if (!hops) {
    $("route").replaceChildren(element("p", "No path delivers the message before the simulation ends."));
    return;
  }
  [sentAt, deliveredAt] = [ready, hops.at(-1).end_s];
  const total = deliveredAt - sentAt;
  $("route-span").style.setProperty("--from", sentAt / sim.duration);
  $("route-span").style.setProperty("--length", total / sim.duration);
  const summary = element("li", "");
  const text = document.createElement("p");
  text.append(element("strong", `Arrives in ${duration(total)}`), ` with ${hops.length} ${hops.length === 1 ? "hop" : "hops"}. ${isLarge() ? "" : directComparison(hops, ready)}`);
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

async function downloadSteps(pairWanted, filename) {
  download(await api.stepsBlob(sim.id, pairWanted), filename);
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
  if (mode === "from" && isLarge()) return inSight.filter((i) => i !== b).map((i) => ({ a, b: i, open: true }));
  if (mode === "from") {
    return sim.satellites.flatMap((_, i) => (i === a || i === b ? [] : [{ a, b: i, open: isOpen(sight[i]) }]));
  }
  if (mode === "all") return sim.windows.filter(([, , spans]) => isOpen(spans)).map(([i, j]) => ({ a: i, b: j, open: true }));
  return [];
}

let links = [], inSight = []; // inSight: satellites that a sees now
function showDetails() {
  inSight = sight.flatMap((spans, i) => (isOpen(spans) ? [i] : []));
  links = linksToDraw();
  const open = isOpen(sight[b]), at = Math.min(Math.round(time / sim.step_s), sim.steps - 1);
  $("status").textContent = open ? "In line of sight" : "Blocked by Earth";
  $("status").className = open ? "open" : "blocked";
  $("distance").textContent = km(pair.distance[at]);
  $("clearance").textContent = km(pair.clearance[at]);
  $("clock").textContent = `${clockAt(time).slice(0, 19).replace("T", " ")} UTC`;
  $("clock").dateTime = clockAt(time);
  const [seen, total] = isLarge() ? [inSight.length, sim.satellites.length - 1] : [sim.windows.filter(([, , spans]) => isOpen(spans)).length, sim.windows.length];
  $("open-links").textContent = `${seen.toLocaleString("en")} of ${total.toLocaleString("en")} in sight`;
  $("scrub").value = time;
  sight[b].forEach(([from, to], i) => $("windows").children[i].firstChild.classList.toggle("current", from <= time && time <= to));
  route?.forEach((hop, i) => $("route").children[i + 1].firstChild.classList.toggle("current", hop.start_s <= time && time < hop.end_s));
  drawClearance($("chart"), pair.clearance, time / sim.duration);
  const inRoute = new Set(routeActive() ? route.map((hop) => hop.receiver) : []); // the sender is the pair's first satellite, which has no row
  const rows = rowSatellites.map((i) => ({ name: sim.satellites[i].name, spans: sight[i], selected: i === b, inRoute: inRoute.has(i) }));
  drawRows($("gantt"), rows, sim.duration, time / sim.duration);
}

const routeActive = () => route !== null && sentAt <= time && time <= deliveredAt;

/** Where the message is now: on its way between two satellites, or held by one of them. */
function messageAt(hops) {
  const hop = hops.find((h) => time < h.end_s) ?? hops.at(-1);
  return { from: hop.sender, to: hop.receiver, progress: Math.min(Math.max((time - hop.start_s) / (hop.end_s - hop.start_s), 0), 1) };
}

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
  const active = routeActive();
  const bold = active
    ? route.map((hop) => ({ a: hop.sender, b: hop.receiver, color: hop.start_s <= time && time <= hop.end_s ? "route" : "routeIdle" }))
    : [{ a, b, color: isOpen(sight[b]) ? "open" : "blocked" }];
  scene.draw(time, { a, b, links, bold, lit: isLarge() ? inSight : [], message: active ? messageAt(route) : null });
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
for (const id of ["add", "welcome-add"]) $(id).addEventListener("click", () => picker.open(new Set(listed.map(recordKey))));
$("search").addEventListener("input", showList);
$("search").addEventListener("keydown", (event) => { if (event.key === "Enter") event.preventDefault(); });
$("select-all").addEventListener("click", () => { matching(listed, $("search").value).forEach((record) => selected.add(record)); showList(); });
$("select-none").addEventListener("click", () => { matching(listed, $("search").value).forEach((record) => selected.delete(record)); showList(); });
$("remove-selected").addEventListener("click", () => removeFromList([...selected]));
$("save-simulation").addEventListener("click", () => attempt(null, async () => saveSimulation()));
$("open-simulation").addEventListener("click", () => $("simulation-file").click());
$("simulation-file").addEventListener("change", () => attempt(null, async () => {
  const [file] = $("simulation-file").files;
  if (!file) return;
  const text = await file.text();
  $("simulation-file").value = "";
  openSimulation(text);
}));
$("now").addEventListener("click", () => setStart(new Date()));
$("setup").addEventListener("submit", (event) => { event.preventDefault(); attempt($("run"), run); });
$("swap").addEventListener("click", () => choosePair(b, a));
$("find-route").addEventListener("click", () => attempt($("find-route"), showRoute));
$("csv").addEventListener("click", () => attempt($("csv"), async () => download(await api.windowsBlob(sim.id, a), "interlink-windows.csv")));
$("csv-pair").addEventListener("click", () => attempt($("csv-pair"), () => downloadSteps([a, b], "interlink-pair-steps.csv")));
$("csv-all").addEventListener("click", () => attempt($("csv-all"), () => downloadSteps(null, "interlink-all-steps.csv")));
$("play").addEventListener("click", () => setPlaying(!playing));
$("scrub").addEventListener("input", (event) => seek(Number(event.target.value)));
$("link-mode").addEventListener("change", () => (lastDetail = 0));
$("record").addEventListener("click", () => attempt(null, async () => toggleRecording()));
$("chart").addEventListener("click", (event) => seek((event.offsetX / $("chart").clientWidth) * sim.duration));
$("gantt").addEventListener("click", (event) => {
  const { row, progress } = rowsHit($("gantt"), event);
  const other = rowSatellites[row];
  if (progress !== null) seek(progress * sim.duration);
  if (other !== undefined && other !== b) choosePair(a, other);
});
document.addEventListener("keydown", (event) => {
  if (!sim || event.target.closest("input, select, textarea, button, dialog")) return;
  if (event.key === " ") { event.preventDefault(); setPlaying(!playing); }
  if (event.key === "ArrowRight") seek(time + sim.step_s);
  if (event.key === "ArrowLeft") seek(time - sim.step_s);
});

attempt(null, async () => {
  requestAnimationFrame(frame);
  const sources = await api.loadSources();
  allPairsLimit = sources.all_pairs_limit;
  $("large-note").textContent = `Over ${allPairsLimit}, you see what one satellite sees: the first of the pair. With ${allPairsLimit} or fewer, all are compared with each other.`;
  picker = new Picker({ groups: sources.groups, loadGroup: api.loadGroup, parseTle: api.parseTle, onAdd: addToList });
  setStart(new Date());
  showList();
});
