// Page state and controls: connects the panels to the server (api.js) and the 3D view (scene.js).

import * as api from "./api.js";
import { COLORS, OrbitScene } from "./scene.js";
import { Picker } from "./picker.js";
import { GroupList } from "./group-list.js";
import { catalogNumber, recordKey } from "./records.js";
import { GroundList } from "./ground-list.js";
import { withCities, withoutIdleCities } from "./ready-cities.js";
import { GrowingList } from "./growing-list.js";
import { OthersButton, endLabel } from "./ends-first.js";
import { ListWindow } from "./list-window.js";
import { isNarrow, openPanel, setUpPanel } from "./top-panel.js";
import { fitDeck, setUpDeck, showInDeck } from "./deck.js";
import { TimelineWindow } from "./timeline-window.js";
import { TimeRuler } from "./time-ruler.js";
import { MiniTime } from "./mini-time.js";
import { PairChart } from "./pair-chart.js";
import { Arrivals } from "./arrivals.js";
import { TimeView } from "./time-view.js";
import { setUpGuide } from "./guide.js";
import { setUpSwipeTabs } from "./swipe-tabs.js";
import { confirmRemoval } from "./confirm-removal.js";
import { readSimulation, simulationText } from "./simulation-file.js";
import { readShareText, satellitesOf, shareText } from "./share-link.js";
import { DateField } from "./date-field.js";
import { SatelliteSelect } from "./satellite-select.js";
import { EDGE, LABEL_WIDTH, ROW_HEIGHT, drawRows, rowsHit } from "./charts.js";

const $ = (id) => document.getElementById(id);
const REPLAY_SECONDS = 6;
const HOP_SECONDS = 1.5, WAIT_SECONDS = 2.5; // when the hops are too short next to the waits to be seen at one speed
const SLOW_MOTION = 0.005; // without a path. At this rate, one across an ocean would last a few seconds
const STARLINK_RANGE_KM = 5400; // the longest link reported
const ONEWEB_ELEVATION_DEG = 50; // its dishes only follow satellites high in the sky: at least 50 to 60 degrees (ECC Report 271)
const PING_S = 1; // slower paths show no ping
const LATE_S = 1; // a message that waits longer than this for a satellite has lost to any cable, so the race does not wait for it
const WAY_COLORS = { space: "route", ground: "cable", direct: "direct" }; // of the message that goes each way, by name in the 3D view
const SHORT_ROUTE_S = 10; // hops of a shorter one are timed from the moment it is sent
const LIGHT_KM_S = 299792.458;
const IS_STARLINK = /^STARLINK\b/i;
const HAS_LINKS = /^(STARLINK|IRIDIUM)\b/i; // these pass messages from one satellite to another
const IS_ONEWEB = /^ONEWEB\b/i;
const DAY_S = 86164, GEO_MARGIN_S = 2400; // a geostationary satellite goes around with the Earth
const EARTH_RADIUS_KM = 6371; // the mean one, for distances over the ground
const FOLLOW_SECONDS = 1; // zoomed in, the time bar follows the time. If it would cross it faster than this, it zooms out
const STALE_MS = 14 * 86400e3;
const DETAILS_MS = 80; // between two updates of the figures and the links
const PASSING_MS = 10_000;
const MANY_LEFT_OUT = 0.05; // of the satellites asked for. Fewer than this do not change the simulation enough to interrupt
const RULER_HEIGHT = 42; // as in style.css

let allPairsLimit, cable, picker, groupList;
let listed = [];           // the working list of satellite records
let selected = new Set();  // those of the list that are ticked: shown now if they were simulated, and part of the next run
let sim = null;            // latest simulation. A large one has no windows of its own
let simRecords = [];       // the record of each simulated satellite, by index. Pins come after them
let listedPins = withCities([]); // points on the ground: {name, lat, lon, dish, selected}
let pins = [];             // those that are ticked, the first ticked first. The rest are not in the simulation
const lostEnds = new Map(); // where each pin that was unticked goes back to: 0 for From, 1 for To
const arriving = new Set(); // pins just ticked, which take the place of a satellite in From or To
let unusable = [];         // records the latest simulation left out
let sight = [];            // windows from a to each satellite and pin, by index
let farSight = [];         // the same from b, when both ends are pins
let rowSatellites = [];    // satellites with a timeline row
let pair = null;           // quality and distance of the link between a and b. None between two pins
let a = 0, b = 1, pairRequest = 0, pinRequest = 0; // a and b are indices of satellites or pins
let networks = {};         // the stations on the ground of each network that has them here, by its id: "starlink" and "oneweb". The planned ones last
let network = "starlink";  // the one on the globe
let stations = [];         // its stations. In every index they come after the pins
let route = null;          // hops of the path on screen, and when its message is sent and delivered
let otherRoutes = [];      // hops of the others, when several ways are compared
let foundHops = [];        // hops of every way that was found, on screen or not
let messages = [];         // those on their way, the fastest first: {name, hops, color, arrivesAt}. Several when the ways race
let latecomers = [];       // the same for those that lose a race while they wait for a satellite, or never arrive. Only their time is shown, once the rest arrive
let sentAt = 0, deliveredAt = 0; // in a race, the last one is delivered
let pathMark = null;       // the same for the time bar
let rangeIsDefault = true; // the page filled in the laser range, not the user or a saved simulation
let elevationIsDefault = true; // the same for the minimum elevation
let pace = [];             // the speeds that suit the path, in order: [{to, rate}], each until the second `to`
let chosenSpeed = null;    // the option the user chose last, to go back to after the path
let slowed = null;         // while the path plays at its own pace: {pauses, limit}, whether to stop on arrival and the fastest it can go
let keepsSpeed = false;    // the user chose another speed on the path, so it does not slow down until the next time
let isHeld = false;        // the user holds the slider, so the time does not run
let time = 0, playing = false, lastFrame = null, lastDetail = 0, shownTime = null;
let searches = 0;          // searches of a path on their way. The time waits for them, because the message leaves when Find path is pressed
let recorder = null;
let groupNames = {};        // of CelesTrak, by id
const groupRecords = new Map(); // the records of each group downloaded, by id
let opening = null;         // while a shared path or the example loads, something that is different for each one
let progress = "";          // what to say over the globe while the first satellites load
let isTitled = true;        // the title is over the globe
const oldCopies = new Map(); // {savedAt, isShipped} of each group that comes from an old copy because CelesTrak fails
let warnings = [];          // what to know about this simulation: {reason, text, satellites, isUrgent}. The satellites are named in its tab
const closedReasons = new Set(); // of the urgent warnings the user closed. They stay in the tab while the reason lasts
let chosenEnds = new Set(); // records the user put in From or To, not the ones the page starts with
let pathToOpen = null;      // what the button over the globe tries again after a failure. Otherwise it opens the example
let noticeTimer = null;

const scene = createScene();

function createScene() {
  try {
    return new OrbitScene($("stage"), $("labels"), (index, extend) => (extend ? pickPair(a, index) : pickPair(index, b)));
  } catch (error) {
    $("welcome-buttons").hidden = true;
    notify("This page draws the globe with WebGL, and this browser cannot start it. Update the browser, or turn on hardware acceleration in its settings.", { isError: true });
    throw error;
  }
}

const isPin = (index) => index >= simRecords.length;

/** Whether a simulated satellite is ticked. Hidden ones leave the view, the timeline, the routes and the files. The pins in it are all ticked. */
function isShown(index) { return isPin(index) || selected.has(simRecords[index]); }
const hiddenSatellites = () => simRecords.flatMap((record, i) => (selected.has(record) ? [] : [i]));

const fromSelect = new SatelliteSelect($("sat-a"), $("sat-a-list"), isShown, (index) => pickPair(index, b));
const toSelect = new SatelliteSelect($("sat-b"), $("sat-b-list"), isShown, (index) => pickPair(a, index));

// ---------- messages and formatting

/** Show a message, or none. A passing one goes by itself after a while. The others stay until closed or replaced. */
function notify(message, { isError = false, passing = false, detail = "" } = {}) {
  clearTimeout(noticeTimer);
  $("notice-text").textContent = message;
  $("notice-text").title = detail;
  $("notice").classList.toggle("error", isError);
  $("notice").hidden = !message;
  if (message && passing) noticeTimer = setTimeout(closePassingNotice, PASSING_MS);
}

function closePassingNotice() {
  if ($("notice").matches(":hover, :focus-within")) noticeTimer = setTimeout(closePassingNotice, 1000); // still being read
  else notify("");
}

/** Run an async action from a button, showing its error to the user. */
async function attempt(button, action) {
  notify("");
  if (button) button.disabled = true;
  try { await action(); } catch (error) { notify(error.message, { isError: true }); } finally { if (button) button.disabled = false; }
}

let runs = 0;              // simulations on their way
let runText = "";          // how the latest of them is going

/** Run simulation cannot be pressed while satellites download or a simulation is on its way, and it says which. */
function showRun() {
  const isDownloading = Boolean(groupList?.isLoading || opening?.isDownloading);
  $("run").disabled = runs > 0 || isDownloading;
  $("run").textContent = runs > 0 ? runText : isDownloading ? "Downloading" : "Run simulation";
}

function tellRun(text) {
  runText = text;
  showRun();
}

/** Run an action with a simulation in it, as attempt does. */
async function attemptRun(action) {
  runs++;
  tellRun("Calculating");
  await attempt(null, action);
  runs--;
  showRun();
}

const element = (tag, text, className = "") => Object.assign(document.createElement(tag), { textContent: text, className });
const km = (value) => `${Math.round(value).toLocaleString("en")} km`;
const clockAt = (seconds) => new Date(sim.startMs + seconds * 1000).toISOString();
const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const dayTime = (seconds) => dayFormat.format(sim.startMs + seconds * 1000);
const clockText = () => `${clockAt(time).slice(0, speed() < 1 || view.span < 60 ? 23 : 19).replace("T", " ")} UTC`;
function duration(seconds) {
  if (seconds < 1) return `${(seconds * 1000).toFixed(seconds > 0 && seconds < 0.1 ? 1 : 0)} ms`;
  if (seconds < SHORT_ROUTE_S) return `${seconds.toFixed(1)} s`;
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

// ---------- the working list

/** The records or pins in From and To. */
const endItems = () => (sim ? [a, b].map((i) => (isPin(i) ? sim.satellites[i].pin : simRecords[i])) : []);

const others = new OthersButton({ isShown: (record) => selected.has(record), onShow: select });
const list = new GrowingList($("satellites"), (row) => others.element(row, listItem));

function listItem(record) {
  const item = document.createElement("li"), label = document.createElement("label");
  const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: selected.has(record) });
  box.addEventListener("change", () => {
    box.checked ? selected.add(record) : selected.delete(record);
    applySelection();
  });
  label.append(box, record.name, ...endLabel(record, endItems()));
  label.title = `Catalogue number ${catalogNumber(record)}`;
  const remove = Object.assign(element("button", "\u00d7", "remove"), { type: "button", title: "Remove from the list" });
  remove.setAttribute("aria-label", `Remove ${record.name}`);
  remove.addEventListener("click", () => removeFromList([record]));
  item.append(label, remove);
  return item;
}

const listWindow = new ListWindow({ getList: () => ({ listed, selected, ends: endItems() }), onSelect: select, onRemove: removeFromList });

const groundList = new GroundList({ getPins: () => listedPins, getEnds: endItems, onChange: changePins, onPlacing: (onPlace) => { scene.placePins(onPlace); showWelcome(); if (!onPlace) notify(""); $("city").placeholder = isNarrow() ? "Type a city" : "Type a city or click on the globe"; }, onCity: (city) => scene.turnTo(city) });

const view = new TimeView(() => (lastDetail = 0));
const ruling = { onSeek: seek, onHold: (value) => (isHeld = value), onPath: () => playPath({ pauses: !playing }), getTime: () => time };
const ruler = new TimeRuler($("ruler"), view, ruling);
const miniTime = new MiniTime($("mini-time"), ruling);
const pairChart = new PairChart($("pair-chart"), ruling);
const arrivals = new Arrivals($("arrivals"));
const timelineWindow = new TimelineWindow({
  isShown: (record) => selected.has(record), onSelect: select, onRemove: removeFromList, onPick: pickRow, view, ruling,
});

/** Redraw the list after its records or their ticks changed, and apply them to the simulation on screen. */
function showList(options) {
  list.show(others.rows(listed, endItems()), options);
  groupList.show(!listed.length);
  showRun();
  $("list-tools").hidden = $("expand-list").hidden = !listed.length;
  if (!listed.length) {
    showWarnings([]);
    setPlaying(false); // the Earth stops turning under the title
  }
  showWelcome();
  applySelection();
}

function select(records, isSelected) {
  for (const record of records) isSelected ? selected.add(record) : selected.delete(record);
  showList({ keepScroll: true });
}

async function removeFromList(records) {
  if (!await confirmRemoval(records.length)) return;
  const gone = new Set(records);
  listed = listed.filter((record) => !gone.has(record));
  gone.forEach((record) => selected.delete(record));
  showList({ keepScroll: true });
}

function showCount() {
  others.update();
  $("count").textContent = !listed.length ? "" : `${selected.size.toLocaleString("en")} of ${listed.length.toLocaleString("en")}`;
  $("bar-count").textContent = listed.length ? selected.size.toLocaleString("en") : "";
  $("remove-selected").disabled = !selected.size;
  $("keep-selected").disabled = !selected.size || selected.size === listed.length;
  $("save-simulation").disabled = !listed.length;
  const missing = sim ? selected.size - shownCount - unusable.filter((record) => selected.has(record)).length : 0;
  const note = missing > 0 ? `${missing.toLocaleString("en")} selected ${missing === 1 ? "satellite is" : "satellites are"} not in this simulation yet. Run it again to include ${missing === 1 ? "it" : "them"}.`
    : sim && isLarge() && selected.size > 2 && selected.size <= allPairsLimit ? `Run it again to see the links between all ${selected.size}.` : "";
  $("run-note").textContent = note;
  $("run-note").hidden = !note;
}

let shownCount = 0;      // simulated satellites that are ticked
let areEndsShown = false; // enough is ticked for a From and a To: two satellites, or one and a pin
let shownWindows = [];   // windows of the pairs where both are, in a normal simulation

/** Show the ticked satellites of the simulation and hide the rest. Moves the pair on when one of its two is hidden. */
function applySelection() {
  if (sim) {
    const shown = [...sim.satellites.keys()].filter(isShown);
    shownCount = shown.length - pins.length;
    areEndsShown = shown.length >= 2 && shownCount > 0;
    shownWindows = isLarge() ? [] : sim.windows.filter(([i, j]) => isShown(i) && isShown(j));
    scene.setShown(shown);
    showStations();
    showDishes();
    showDefaultRange();
    if (showDefaultElevation(isAll(IS_ONEWEB)) && pins.length) changePins(listedPins);
    showTheory();
    $("inspector").hidden = $("timeline").hidden = !areEndsShown;
    const routeBroken = foundHops.some((hop) => !isShown(hop.sender) || !isShown(hop.receiver));
    if (routeBroken) clearRoute();
    if (areEndsShown) {
      const first = isShown(a) ? a : shown.find((i) => i !== b);
      const second = isShown(b) && b !== first ? b : (isShown(a) && inSight.find((i) => i !== first && isShown(i))) || shown.find((i) => i !== first);
      if (first !== a || second !== b) choosePair(first, second);
      chooseRows();
      lastDetail = 0;
    }
    if (routeBroken && areEndsShown) notify("The path used a satellite that is now hidden. Find it again to go around it.", { passing: true });
  }
  showCount();
  if (timelineWindow.isOpen) timelineWindow.update(wholeTimeline());
}

const hasAny = (kind) => simRecords.some(({ name }) => kind.test(name));

/** Whether every satellite shown is of a kind, by its name. */
const isAll = (kind) => hasAny(kind) && simRecords.every((record) => kind.test(record.name) || !selected.has(record));

/** Its stations serve only Starlink, so a path by cable needs every satellite shown to be one. */
const canUseCable = () => isAll(IS_STARLINK);

/** Whether the way down to cable is that of the real OneWeb, whose satellites have no links between them: up to one, down to a station that the
 *  same one sees, and on by cable. Going through space is then only a theory. */
const isRelayed = () => isAll(IS_ONEWEB) && isPin(b);

/** Until someone changes it, the laser range is the one known for Starlink, and no limit for the rest. */
function showDefaultRange() { if (rangeIsDefault) $("range").value = isAll(IS_STARLINK) ? STARLINK_RANGE_KM : ""; }

/** The same for the minimum elevation, which is higher for OneWeb. Returns whether it is now another. */
function showDefaultElevation(isOneWeb) {
  const field = $("elevation"), usual = isOneWeb ? String(ONEWEB_ELEVATION_DEG) : field.defaultValue;
  if (!elevationIsDefault || field.value === usual) return false;
  field.value = usual;
  return true;
}

/** Say, very small, when the real satellites on screen do not pass messages on as the path supposes. */
function showTheory() {
  const periods = simRecords.flatMap((record, i) => (selected.has(record) && !HAS_LINKS.test(record.name) ? [sim.satellites[i].period_s] : []));
  const text = isRelayed() ? "OneWeb's satellites have no links between them, so going through space is only a theoretical exercise. Down to cable is how the real network works."
    : isAll(IS_ONEWEB) ? "OneWeb's satellites have no links between them: hops from one to another are only a theoretical exercise."
    : !periods.length ? ""
    : !periods.every((period) => Math.abs(period - DAY_S) < GEO_MARGIN_S) ? `Only a theoretical exercise: ${periods.length === shownCount ? "these satellites are" : "some of these satellites are"} not made to pass messages on like this.`
    : "Many satellites like these relay signals between two places, but hops from one to another are mostly theoretical.";
  $("theory").textContent = text;
  $("theory").hidden = !text;
}

/** The stations of the network on screen. With both, Starlink's, unless only OneWeb's satellites are shown. */
function showStations() {
  const wanted = isAll(IS_ONEWEB) ? "oneweb" : hasAny(IS_STARLINK) ? "starlink" : hasAny(IS_ONEWEB) ? "oneweb" : null;
  if (wanted && wanted !== network) {
    if (route) clearRoute(); // its stations are others
    useNetwork(wanted);
  }
  $("stations-field").hidden = !wanted;
  scene.showStations(Boolean(wanted) && $("stations").checked);
}

function useNetwork(id) {
  [network, stations] = [id, networks[id]];
  scene.setStations(stations);
  const name = { starlink: "Starlink", oneweb: "OneWeb" }[id], working = stations.filter(({ planned }) => !planned).length;
  $("stations-name").textContent = `${name} stations (unofficial list)`;
  $("stations-field").title = `${working} working and ${stations.length - working} ${id === "oneweb" ? "not in service yet" : "planned"}, which are hollow. From ${id === "oneweb" ? "a map of the University of Victoria" : "public filings and enthusiasts"}, not from ${name}.`;
}

/** Whether an end of the path is a pin without a dish, only linked by cable. */
const isOnlyInternet = (i) => canUseCable() && isPin(i) && !sim.satellites[i].pin.dish;

/** Under each end that is a pin: whether it has a dish. It only matters when a path can go by cable. */
function showDishes() {
  [a, b].forEach((i, n) => {
    const field = $(`dish-${"ab"[n]}`);
    field.hidden = !(canUseCable() && isPin(i));
    if (field.hidden) return;
    const { pin } = sim.satellites[i];
    for (const button of field.children) {
      const dish = button.value === "dish";
      button.setAttribute("aria-pressed", dish === pin.dish);
      button.onclick = () => { if (dish !== pin.dish) { pin.dish = dish; clearRoute(); showDishes(); } };
    }
  });
}

const startField = new DateField($("start"), $("calendar"));
const startMinute = () => startField.date.toISOString().slice(0, 16);

/** Add chosen satellites, selected, and run at once when the selection allows it. */
function addToList(records) {
  opening = null;
  const known = new Set(listed.map(recordKey)), added = records.filter((record) => !known.has(recordKey(record)));
  const oldElements = added.every((record) => record.line1 && Math.abs(Date.now() - Date.parse(record.epoch)) > STALE_MS);
  // A first list made only of old elements is simulated at their own date. Otherwise the start is left alone.
  if (!listed.length && oldElements) startField.date = new Date(Math.max(...added.map((record) => Date.parse(record.epoch))));
  listed = [...listed, ...added];
  added.forEach((record) => selected.add(record));
  progress = nextProgress();
  if (progress) openPanel(false);
  showList();
  runIfPossible();
}

/** What to say over the globe during the next run: nothing when it already has satellites, or if it cannot run. */
const nextProgress = () => (selected.size >= 2 && !areEndsShown ? CALCULATING : "");

function runIfPossible(options) {
  if (selected.size < 2) notify("Select at least two satellites to run a simulation.", { passing: true });
  else attemptRun(() => run(options));
}

// ---------- files

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}

const SETTINGS = { hours: "hours", step_s: "step", margin_km: "margin", range_km: "range", min_elevation_deg: "elevation" }; // name in the file -> input

/** The delay of each hop, in seconds. The field has milliseconds. */
const transferS = () => Number($("transfer").value) / 1000;

/** The number in a field, or null when it is empty. */
const numberIn = (id) => ($(id).value === "" ? null : Number($(id).value));

function saveSimulation() {
  const settings = { ...Object.fromEntries(Object.entries(SETTINGS).map(([key, id]) => [key, numberIn(id)])), transfer_s: transferS() };
  const start = startMinute();
  const text = simulationText({ start: `${start}Z`, ...settings, pins: withoutIdleCities(listedPins), satellites: listed, selected });
  download(new Blob([text], { type: "application/json" }), `simulation-${start.replace(":", "")}.json`);
}

/** Replace the list and the settings with those of a file, and run it. */
function openSimulation(text) {
  const setup = readSimulation(text, allPairsLimit);
  opening = null;
  startField.date = new Date(setup.start);
  setup.min_elevation_deg ??= Number($("elevation").defaultValue);
  for (const [key, id] of Object.entries(SETTINGS)) $(id).value = setup[key] ?? "";
  $("transfer").value = Number((setup.transfer_s * 1000).toPrecision(12));
  rangeIsDefault = elevationIsDefault = false;
  ({ satellites: listed, selected } = setup);
  progress = nextProgress();
  changePins(withCities(setup.pins));
  showList();
  runIfPossible({ chooseEnds: () => [-1, -1] });
}

// ---------- the example and shared links

const EXAMPLE = {
  parts: [{ group: "starlink", only: null, except: null }],
  pins: [{ name: "Barcelona", lat: 41.39, lon: 2.16, dish: true }, { name: "Tokyo", lat: 35.69, lon: 139.69, dish: true }],
  ends: [{ pin: 0 }, { pin: 1 }], settings: {},
};
const CALCULATING = "Calculating the orbits";
const LINK_SETTINGS = { hours: "hours", step: "step", margin: "margin", elevation: "elevation", delay: "transfer", range: "range" }; // name in the link -> input

async function loadGroup(id) {
  const { records, savedAt, isShipped } = await api.loadGroup(id);
  groupRecords.set(id, records);
  if (savedAt) oldCopies.set(id, { savedAt, isShipped }); else oldCopies.delete(id);
  return records;
}

/** Over the globe while it has no satellites: the title and how to start or, while the first ones load, how it is going.
 *  With pins on the ground the Earth is in the centre, without the title, so that they can be seen. */
function showWelcome(failure = "") {
  if (!progress) isTitled = !listed.length && !pins.length && !groundList.isPlacing;
  const isShown = !listed.length || progress !== "";
  $("welcome").classList.toggle("gone", !isShown);
  $("welcome").inert = !isShown;
  scene.goTo(!isShown ? "simulation" : isTitled ? "title" : "plain");
  document.body.classList.toggle("is-opening", progress !== "");
  if (!isShown) return; // it fades with what it says now
  $("welcome").classList.toggle("titled", isTitled);
  $("welcome-text").textContent = failure || progress;
  $("welcome-text").classList.toggle("failed", Boolean(failure));
  $("welcome-bar").hidden = !progress;
  $("welcome-buttons").hidden = progress !== "";
  $("welcome-example").textContent = failure ? "Try again" : "Try an example: Barcelona to Tokyo with Starlink";
}

function tellProgress(text) {
  progress = text;
  showWelcome();
}

const nextFrame = () => new Promise(requestAnimationFrame);

/** On a narrow screen, the GitHub link leaves its corner and the warnings come in there, if there are any: see #code in style.css. Resolves when they are in place. */
async function swapCorner() {
  document.body.classList.add("is-nearly-open");
  await Promise.allSettled([$("code"), $("open-warnings")].flatMap((each) => each.getAnimations()).map(({ finished }) => finished));
}

/** Bring in the first satellites, once everything about them is calculated and drawn, so that the movement starts smoothly. */
async function reveal() {
  if (!progress) return;
  for (let frames = 0; frames < 3; frames++) await nextFrame();
  await swapCorner();
  tellProgress("");
  document.body.classList.remove("is-nearly-open");
}

/** Load the satellites of a shared path or the example, simulate them from now with its settings, and find the path at the start. */
async function openPath(shared) {
  const own = opening = { isDownloading: true }, isCurrent = () => opening === own; // the user can start something else meanwhile
  notify("");
  openPanel(false);
  showRun();
  try {
    for (const { group } of shared.parts) {
      if (groupRecords.has(group)) continue;
      tellProgress(`Downloading ${groupNames[group]} from CelesTrak`);
      await loadGroup(group);
      if (!isCurrent()) return;
    }
  } catch (error) {
    if (!isCurrent()) return;
    opening = null;
    showRun();
    pathToOpen = shared;
    progress = "";
    showWelcome(error.message);
    return;
  }
  const { satellites, gone } = satellitesOf(shared.parts, groupRecords);
  pathToOpen = null;
  startField.date = new Date();
  for (const [name, id] of Object.entries(LINK_SETTINGS)) $(id).value = name in shared.settings ? shared.settings[name] ?? "" : $(id).defaultValue;
  rangeIsDefault = !("range" in shared.settings);
  elevationIsDefault = !("elevation" in shared.settings);
  tellProgress(CALCULATING);
  await changePins(withCities(shared.pins.map((pin) => ({ ...pin, selected: true }))));
  if (!isCurrent()) return;
  if (!sim) scene.setPins([]); // they come in with the satellites, already in their colours
  own.isDownloading = false;
  [listed, selected] = [satellites, new Set(satellites)];
  showList();
  await attemptRun(async () => {
    let areBothHere = true;
    try {
      if (satellites.length < 2) throw new Error("The satellites of this link are no longer in CelesTrak.");
      await run({
        chooseEnds: (records) => {
          const ends = shared.ends.map(({ pin, number }) => (number === undefined ? records.length + pin : records.findIndex((record) => catalogNumber(record) === number)));
          areBothHere = !ends.includes(-1);
          chosenEnds = new Set(ends.map((i) => records[i]));
          return ends;
        },
      });
      if (!isCurrent()) return;
      if (areBothHere) {
        tellProgress("Finding the path");
        swapCorner(); // meanwhile
        await nextFrame();
        await nextFrame();
        await findPaths();
      }
    } finally {
      if (!sim) scene.setPins(pins); // it failed
      if (isCurrent()) { opening = null; await reveal(); }
    }
    if (!areBothHere) {
      const leftOut = shared.ends.flatMap(({ number }) => sim.excluded.filter(({ index }) => catalogNumber(satellites[index]) === number));
      notify(`${leftOut.length ? leftOut.map((each) => `${satellites[each.index].name}, an end of this path, is left out: ${whyLeftOut(each.decayed, 1)}.`).join(" ")
        : "One end of this path is a satellite that is no longer in CelesTrak."} Choose another in From or To.`, { isError: true });
    }
    if (gone.length) {
      showWarnings([...warnings, {
        reason: "gone", text: `${countOf(gone.length)} of this link ${gone.length === 1 ? "is" : "are"} no longer in CelesTrak, so the path can be different`,
        satellites: gone.map((number) => ({ name: `Catalogue number ${number}` })), isUrgent: gone.length > MANY_LEFT_OUT * (satellites.length + gone.length),
      }]);
    }
  });
}

/** Open the path in the address, if it has one. */
async function openAddress() {
  const shared = readShareText(location.hash.slice(1), groupNames);
  if (shared) await openPath(shared);
}

async function copyLink() {
  if (selected.size < 2) throw new Error("A link needs at least two satellites. Show another one, and find the path again if it changes.");
  const settings = {};
  for (const [name, id] of Object.entries(LINK_SETTINGS)) {
    if (name === "range" ? !rangeIsDefault : name === "elevation" ? !elevationIsDefault : $(id).value !== $(id).defaultValue) settings[name] = numberIn(id);
  }
  const ends = [a, b].map((i) => (isPin(i) ? { pin: i - simRecords.length } : { number: catalogNumber(simRecords[i]) }));
  const url = new URL(location.href);
  url.hash = shareText({ satellites: listed.filter((record) => selected.has(record)), groups: groupRecords, pins, ends, settings });
  let copied = "Link copied.";
  try { await navigator.clipboard.writeText(url.href); } catch { // some browsers do not allow it
    history.replaceState(null, "", url);
    copied = "The browser did not let us copy it, so the link is now in the address bar.";
  }
  const isLocal = !url.host || ["localhost", "127.0.0.1"].includes(url.hostname);
  $("link-note").textContent = `${copied} It opens with the orbits and the time of that moment, so the path can be different.${isLocal ? " This page is only on your computer, so the link only works here." : ""}`;
  $("link-note").hidden = false;
  $("link-note").scrollIntoView({ block: "nearest" });
}

// ---------- running and inspecting

const isLarge = () => sim.windows === null;
const timeInSight = (spans) => spans.reduce((sum, [from, to]) => sum + to - from, 0);
const isOpen = (spans) => spans.some(([from, to]) => from <= time && time <= to);

/** The ends on screen, by their index among these records and the pins after them, or -1 for one that is not there. A first list has none. */
function currentEnds(records) {
  return [a, b].map((i) => {
    if (!sim || progress) return -1;
    if (!isPin(i)) return records.indexOf(simRecords[i]);
    const pin = pins.indexOf(sim.satellites[i].pin);
    return pin < 0 ? -1 : records.length + pin;
  });
}

/** Both ends of a new simulation, with another in the place of each -1. Pins come first, or one in sight of the other end. */
async function completeEnds(simulation, count, [first, second]) {
  if (first >= 0 && second >= 0) return [first, second];
  const usual = pins.length ? count : 0, areBothMissing = first < 0 && second < 0;
  if (areBothMissing && (pins.length > 1 || !pins.length && simulation.windows !== null)) return [usual, usual + 1];
  const known = areBothMissing ? usual : Math.max(first, second), spans = await loadSight(simulation, known);
  const other = Math.max(known === 0 ? 1 : 0, spans.findIndex(([window]) => window?.[0] === 0));
  return second >= 0 ? [other, known] : [known, other];
}

/** chooseEnds(records) gives the indices of both ends, or -1 for one to be filled in. Pins come after the records. */
async function run({ chooseEnds = currentEnds } = {}) {
  const satellites = listed.filter((record) => selected.has(record));
  let result, ends, lastEnds, first, second, shownPercent;
  const isFirst = progress !== "";
  try {
    result = await api.runSimulation({
      satellites, start: `${startMinute()}+00:00`,
      hours: Number($("hours").value), step_s: Number($("step").value), margin_km: Number($("margin").value),
    }, (done) => {
      const percent = Math.round(100 * done);
      if (percent === shownPercent) return; // it comes several times per frame
      shownPercent = percent;
      tellRun(`Calculating ${percent}%`);
      if (isFirst) tellProgress(`${CALCULATING}, ${percent}%`);
    });
    const count = result.satellites.length, excluded = new Set(result.excluded.map(({ index }) => index));
    lastEnds = { From: simRecords[a], To: simRecords[b] };
    const wanted = chooseEnds(satellites.filter((_, i) => !excluded.has(i)));
    showDefaultElevation(satellites.every(({ name }) => IS_ONEWEB.test(name)));
    result = await withPins(result, count);
    [first, second] = await completeEnds(result, count, wanted);
    ends = await loadEnds(result, first, second);
  } finally {
    if (isFirst && !ends) tellProgress(""); // it failed, and says why at the top
  }
  const leftOut = new Set(result.excluded.map(({ index }) => index));
  const modeChanged = (sim !== null && isLarge()) !== (result.windows === null);
  sim = result;
  simRecords = satellites.filter((_, i) => !leftOut.has(i));
  unusable = satellites.filter((_, i) => leftOut.has(i));
  const lostEnds = Object.entries(lastEnds).filter(([, record]) => chosenEnds.has(record) && unusable.includes(record));
  chosenEnds = new Set([first, second].map((i) => simRecords[i]).filter((record) => chosenEnds.has(record)));
  takeEnds(first, second, ends);
  time = 0;
  if (modeChanged) showMode();
  $("rows").scrollTop = 0;
  scene.setSimulation(sim);
  openPanel(false);
  if (pins.length) $("link-mode").value = "from";
  for (const select of [fromSelect, toSelect]) select.setSatellites(sim.satellites);
  view.reset(sim.duration);
  showPair();
  applySelection();
  setPlaying(!matchMedia("(prefers-reduced-motion: reduce)").matches);
  showWarnings([...copyWarnings(satellites), ...lostEndWarnings(lostEnds, satellites), ...leftOutWarnings(satellites), ...dateWarnings()]);
  if (!opening) await reveal(); // a path is looked for first
}

const countOf = (count) => `${count.toLocaleString("en")} ${count === 1 ? "satellite" : "satellites"}`;
const whyLeftOut = (isDecayed, count) => (isDecayed ? `${count === 1 ? "it" : "they"} would have come down by this date`
  : `${count === 1 ? "its position" : "their positions"} cannot be calculated`);

/** The satellites that have no real position in this simulation, by the reason. They are urgent if they are many. */
function leftOutWarnings(requested) {
  const isUrgent = sim.excluded.length > MANY_LEFT_OUT * requested.length;
  return [true, false].flatMap((isDecayed) => {
    const satellites = sim.excluded.filter(({ decayed }) => decayed === isDecayed).map(({ index }) => requested[index]);
    if (!satellites.length) return [];
    return { reason: isDecayed ? "decayed" : "no position", text: `${countOf(satellites.length)} left out: ${whyLeftOut(isDecayed, satellites.length)}`, satellites, isUrgent };
  });
}

/** The satellites the user had put in From or To and this simulation left out. lostEnds: [["From" or "To", record]]. */
function lostEndWarnings(lostEnds, requested) {
  return lostEnds.map(([end, record]) => {
    const { decayed } = sim.excluded.find(({ index }) => requested[index] === record);
    return { reason: `end ${catalogNumber(record)}`, text: `${record.name}, which was in ${end}, is left out: ${whyLeftOut(decayed, 1)}`, satellites: [], isUrgent: true };
  });
}

/** How far the start is from the orbit data, which gets worse by the day. It is urgent when it affects most satellites. */
function dateWarnings() {
  const days = sim.stale.map(([, age]) => Math.abs(age)).sort((one, other) => one - other);
  if (days.length > simRecords.length / 2) {
    return [{ reason: "date", text: `Approximate: orbit data is ${Math.round(days[days.length >> 1])} days from this date`, satellites: [], isUrgent: true }];
  }
  const satellites = sim.stale.filter(([, age]) => Math.abs(age) * 86400e3 > STALE_MS).map(([name]) => ({ name }));
  if (!satellites.length) return [];
  return [{ reason: "old data", text: `${countOf(satellites.length)} approximate: ${satellites.length === 1 ? "its" : "their"} orbit data is over ${STALE_MS / 86400e3} days from this date`, satellites, isUrgent: false }];
}

/** Which groups come from an old copy, the visitor's own or the one that comes with the page, and how old it is. */
function copyWarnings(satellites) {
  const used = new Set(satellites), old = [...oldCopies].filter(([id]) => groupRecords.get(id).some((record) => used.has(record)));
  if (!old.length) return [];
  const age = (savedAt) => { const hours = Math.max(1, Math.round((Date.now() - savedAt) / 3600e3)); return hours < 48 ? `${hours} ${hours === 1 ? "hour" : "hours"}` : `${Math.round(hours / 24)} days`; };
  const list = (wanted) => old.filter(([, { isShipped }]) => isShipped === wanted).map(([id, { savedAt }]) => `${groupNames[id]}, ${age(savedAt)} ago`).join("; ");
  const own = list(false), shipped = list(true);
  const text = `CelesTrak is not answering, so ${[own && `the orbits are the last ones saved here: ${own}`, shipped && `the page uses its own copy of the orbits: ${shipped}`].filter(Boolean).join(". Also, ")}`;
  return [{ reason: `copies of ${old.map(([id]) => id).sort()}`, text, satellites: [], isUrgent: true }];
}

/** Put the warnings about this simulation in their tab, with how many satellites they name. The urgent ones also show over the globe until closed. */
function showWarnings(found) {
  warnings = found;
  for (const reason of closedReasons) if (!warnings.some((each) => each.reason === reason)) closedReasons.delete(reason);
  const urgent = warnings.filter(({ reason, isUrgent }) => isUrgent && !closedReasons.has(reason));
  $("urgent-warnings-text").replaceChildren(...urgent.map(({ text }) => element("p", `${text}.`)));
  $("urgent-warnings").hidden = !urgent.length;
  const count = warnings.reduce((sum, { satellites }) => sum + satellites.length, 0);
  $("warning-count").textContent = count > 99 ? "99+" : count || ""; // the tab says how many
  $("open-warnings").setAttribute("aria-label", `Warnings about this simulation${count ? `: ${countOf(count)}` : ""}`);
  $("open-warnings").hidden = !warnings.length;
  $("warnings").replaceChildren(...warnings.map(({ text, satellites }) => {
    const section = document.createElement("section");
    section.append(element("p", `${text}${satellites.length ? ":" : "."}`));
    if (satellites.length) {
      const names = document.createElement("ul");
      new GrowingList(names, ({ name }) => element("li", name)).show(satellites);
      section.append(names);
    }
    return section;
  }));
  if (!warnings.length) $("warnings").hidePopover();
}

function closeUrgentWarnings() {
  for (const { reason, isUrgent } of warnings) if (isUrgent) closedReasons.add(reason);
  $("urgent-warnings").hidden = true;
}

/** Windows from i to each satellite and pin: already in a normal simulation, calculated on request in a large one. */
async function loadSight(simulation, i) {
  if (simulation.windows === null) return api.loadSight(simulation.id, i);
  const spans = simulation.satellites.map(() => []);
  for (const [from, to, windows] of simulation.windows) {
    if (from === i) spans[to] = windows;
    if (to === i) spans[from] = windows;
  }
  return spans;
}

/** What the panels show about two ends, by index. Two pins have no link, so each brings what it sees. */
async function loadEnds(simulation, i, j) {
  const bothPins = simulation.satellites[i].pin && simulation.satellites[j].pin;
  const [data, spans, farSpans] = await Promise.all([
    bothPins ? null : api.loadPair(simulation.id, i, j), i === a && simulation === sim ? sight : loadSight(simulation, i), bothPins ? loadSight(simulation, j) : [],
  ]);
  return { data, spans, farSpans };
}

function takeEnds(i, j, { data, spans, farSpans }) {
  pairRequest++; // an older request must not replace these
  [a, b, pair, sight, farSight] = [i, j, data, spans, farSpans];
}

/** The simulation with the current pins after its satellites. */
async function withPins(simulation, count) {
  const minElevation = pins.length ? numberIn("elevation") ?? NaN : 0, found = await api.setPins(simulation.id, pins, minElevation);
  const satellites = [...simulation.satellites.slice(0, count), ...pins.map((pin) => ({ name: pin.name, pin }))];
  return { ...simulation, ...found, minElevation, satellites };
}

/** Replace the pins, which needs no new run. One just added becomes an end of the path: the first, or the second if that is a pin.
 *  One that was an end when it was unticked is that end again once ticked, unless another pin took its place. Any other one just ticked
 *  only takes the place of a satellite, From before To. */
async function changePins(wanted, { added, ticked } = {}) {
  listedPins = wanted;
  const isWanted = (pin) => pin.selected && wanted.includes(pin);
  pins = [...new Set([...pins, ...wanted])].filter(isWanted);
  groundList.show();
  showWelcome();
  if (!sim) { scene.setPins(pins); return; }
  if (ticked) arriving.add(ticked);
  const request = ++pinRequest, { id } = sim;
  await attempt(null, async () => {
    const found = await withPins(sim, simRecords.length), indexOf = (pin) => found.satellites.findIndex((each) => each.pin === pin);
    const kept = [a, b].map((i) => (isPin(i) ? indexOf(sim.satellites[i].pin) : i)); // -1 when it was removed
    if (added) kept[isPin(a) ? 1 : 0] = indexOf(added);
    for (const [pin, end] of lostEnds) if (pins.includes(pin) && !isPin([a, b][end])) kept[end] = indexOf(pin);
    let isNew = Boolean(added);
    for (const pin of arriving) {
      const end = kept.findIndex((i) => !isPin(i)), index = indexOf(pin);
      if (end < 0 || index < 0 || kept.includes(index)) continue;
      kept[end] = index;
      isNew = true;
    }
    const others = [...found.satellites.keys()].filter((i) => i >= simRecords.length || isShown(i)).reverse(); // pins first
    const first = kept[0] >= 0 ? kept[0] : others.find((i) => i !== kept[1]) ?? 0;
    const second = kept[1] >= 0 && kept[1] !== first ? kept[1] : others.find((i) => i !== first) ?? 1;
    const ends = await loadEnds(found, first, second);
    if (sim.id !== id || request !== pinRequest) return;
    arriving.clear();
    pins.forEach((pin) => lostEnds.delete(pin));
    [a, b].forEach((i, end) => { if (isPin(i) && !sim.satellites[i].pin.selected) lostEnds.set(sim.satellites[i].pin, end); });
    sim = found;
    takeEnds(first, second, ends);
    scene.setSimulation(sim, { keepView: true });
    if (isNew) $("link-mode").value = "from"; // what the pins see, instead of every link
    for (const select of [fromSelect, toSelect]) select.setSatellites(sim.satellites);
    showPair();
    applySelection();
  });
}

/** A large simulation shows what one satellite sees, so the choices about all pairs go away. */
function showMode() {
  const large = isLarge();
  $("all-links").disabled = $("csv-all").disabled = large;
  $("all-links").textContent = `All in sight${large ? ` (up to ${allPairsLimit})` : ""}`;
  $("csv-all").textContent = `All pairs, every step${large ? ` (up to ${allPairsLimit} satellites)` : ""}`;
  $("link-mode").value = large ? "from" : "all";
}

/** The user chooses the pair, so it matters if a later simulation leaves out the satellite just put in it. */
function pickPair(i, j) {
  if (i !== a && !isPin(i)) chosenEnds.add(simRecords[i]);
  if (j !== b && !isPin(j)) chosenEnds.add(simRecords[j]);
  return choosePair(i, j);
}

/** Put a satellite of the large timeline in To. One that is not ticked gets its tick back, because only those shown can be there. */
function pickRow({ index, record }) {
  if (!selected.has(record)) select([record], true);
  if (index !== b) pickPair(a, index);
}

async function choosePair(i, j) {
  if (i === j) j = i === a ? b : a;       // picking the other end swaps the pair
  if (i === j) return;
  lostEnds.clear(); // the user chose others
  const wanted = sim.id, request = ++pairRequest;
  await attempt(null, async () => {
    const ends = await loadEnds(sim, i, j);
    if (sim.id !== wanted || request !== pairRequest) return; // a newer choice replaced this one
    if (isLarge() && i !== a) $("rows").scrollTop = 0; // the rows are in another order
    takeEnds(i, j, ends);
    showPair();
    if (!isShown(a) || !isShown(b)) applySelection(); // hidden while the data was on its way
  });
}

function clearRoute() {
  route = pathMark = null;
  otherRoutes = [];
  foundHops = [];
  messages = [];
  latecomers = [];
  arrivals.reset();
  withdrawSpeed();
  if (view.isOnPath) view.showAll();
  $("route").replaceChildren();
  $("route-choice").hidden = $("route-note").hidden = $("copy-link").hidden = $("link-note").hidden = true;
}

/** Show the two ends everywhere, also at the top of the lists. */
function showPair() {
  clearRoute();
  list.show(others.rows(listed, endItems()));
  groundList.showEnds();
  showDishes();
  showTheory();
  fromSelect.value = a;
  toSelect.value = b;
  chooseRows();
  const spans = sight[b], withPin = isPin(a) || isPin(b);
  const labels = pair ? ["Distance", withPin ? "Elevation" : "Clearance", "In sight"] : ["Over the ground", ...[a, b].map((i) => `${nameOf(i)} sees`)];
  ["distance", "quality", "share"].forEach((id, n) => ($(`${id}-label`).textContent = labels[n]));
  $("pair-links").textContent = pair ? "This pair" : "No links"; // two pins never see each other
  $("viewer-name").textContent = $("viewer").title = nameOf(a); // the rows and their count are what it sees
  $("from-links").textContent = pair ? `From ${nameOf(a)}` : "Satellites in sight";
  $("csv").textContent = isLarge() ? `Windows from ${nameOf(a)}` : "All windows";
  $("facts").classList.toggle("rows", !pair);
  $("pair-chart").hidden = $("csv-pair").hidden = !pair;
  if (pair) $("share").textContent = `${((100 * timeInSight(spans)) / sim.duration).toFixed(1)}%`;
  else $("distance").textContent = km(overGround(sim.satellites[a].pin, sim.satellites[b].pin));
  $("chart").setAttribute("aria-label", withPin ? "Elevation of the satellite over time" : "Clearance of the link above the Earth over time");
  $("windows").replaceChildren(...(spans.length ? spans.map(([from, to]) => {
    const item = document.createElement("li"), button = Object.assign(document.createElement("button"), { type: "button" });
    button.append(element("span", dayTime(from)), element("span", duration(to - from)));
    button.addEventListener("click", () => seek(from));
    item.append(button);
    return item;
  }) : [element("p", pair ? "These two never see each other in this period." : "Two pins on the ground are linked through satellites. Find path looks for the way.")]));
  if (timelineWindow.isOpen) timelineWindow.update(wholeTimeline());
  lastDetail = 0;
}

/** Every other shown satellite, and the pins it sees. In a large simulation or from a pin, where most rows are empty,
 *  the route and the inspected one come first, then those longest in sight. */
function chooseRows() {
  rowSatellites = [...sim.satellites.keys()].filter((i) => i !== a && isShown(i) && !(isPin(a) && isPin(i)));
  $("rows-space").style.height = `${rowSatellites.length * ROW_HEIGHT}px`;
  if (!isLarge() && !isPin(a)) return;
  const first = [...new Set([...(route ?? []).map((hop) => hop.receiver), b])].filter((i) => rowSatellites.includes(i));
  const seconds = sight.map(timeInSight);
  const longest = rowSatellites.filter((i) => !first.includes(i)).sort((i, j) => seconds[j] - seconds[i]);
  rowSatellites = [...first, ...longest];
}

/** The large timeline: every simulated satellite still in the list, also those not ticked, longest in sight first. */
function wholeTimeline() {
  const kept = new Set(listed);
  const rows = simRecords.flatMap((record, index) => (index === a || !kept.has(record) ? []
    : [{ index, record, name: sim.satellites[index].name, spans: sight[index], seconds: timeInSight(sight[index]) }]));
  return { first: sim.satellites[a].name, chosen: b, rows: rows.sort((x, y) => y.seconds - x.seconds), duration: sim.duration, startMs: sim.startMs };
}

/** Great-circle distance between two pins, km. */
function overGround(one, other) {
  const radians = (degrees) => (degrees * Math.PI) / 180, half = (from, to) => Math.sin(radians(to - from) / 2) ** 2;
  const h = half(one.lat, other.lat) + Math.cos(radians(one.lat)) * Math.cos(radians(other.lat)) * half(one.lon, other.lon);
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function directComparison(hops, ready) {
  if (!pair) return "";
  if (hops.length === 1) return "The direct link is the fastest.";
  const transfer = transferS();
  const light = (seconds) => pair.distance[Math.min(Math.round(seconds / sim.step_s), sim.steps - 1)] / LIGHT_KM_S;
  const direct = sight[b].map(([from, to]) => [Math.max(from, ready), to]).map(([start, to]) => [start + transfer + light(start), to]).find(([end, to]) => end <= to);
  const later = direct ? direct[0] - hops.at(-1).end_s : null;
  if (direct && later < 1) return `A direct link would arrive only ${duration(later)} later.`;
  return direct ? `Waiting for a direct link would take ${duration(direct[0] - ready)}.` : "There is no direct link in this period.";
}

const speed = () => Number($("speed").value);

/** Find a pace that lets the path be followed. One speed for all of it is enough unless the hops would go by unseen next to the
 *  waits, as when a message waits minutes for a link and crosses it in milliseconds. Then each wait and each run of hops has its own.
 *  In a race, hops are those of all messages, and a wait is when none moves. */
function paceOf(hops, ready) {
  const parts = [];
  let from = ready;
  for (const hop of hops.toSorted((one, other) => one.start_s - other.start_s)) {
    if (hop.start_s - from > 1e-4) parts.push({ from, to: hop.start_s, hops: 0 });
    from = Math.max(from, hop.end_s);
    if (parts.at(-1)?.hops) Object.assign(parts.at(-1), { to: from, hops: parts.at(-1).hops + 1 });
    else parts.push({ from: hop.start_s, to: from, hops: 1 });
  }
  const total = from - ready;
  const waits = parts.filter((part) => !part.hops).length, secondsAtOneSpeed = (part) => ((part.to - part.from) / total) * REPLAY_SECONDS;
  if (!waits || parts.every((part) => !part.hops || secondsAtOneSpeed(part) >= part.hops)) return [{ to: from, rate: oneSpeed(total / REPLAY_SECONDS) }];
  const waitSeconds = Math.max(1, Math.min(WAIT_SECONDS, REPLAY_SECONDS / waits));
  return parts.map((part) => ({ to: part.to, rate: (part.to - part.from) / (part.hops ? part.hops * HOP_SECONDS : waitSeconds) }));
}

/** The fastest speed of the list that is not above this one, if there is one. Real time would be too slow. */
function oneSpeed(rate) {
  const listed = [...$("speed").options].filter((option) => !option.id).map((option) => Number(option.value));
  return rate < listed[1] ? rate : listed.findLast((each) => each <= rate);
}

/** Show the speed of the path at this moment: slow motion, one of the list, or its own. */
function showPace() {
  const { rate } = pace.find(({ to }) => time < to) ?? pace.at(-1), own = Math.min(rate, slowed.limit);
  const listed = [...$("speed").options].find((option) => !option.id && Number(option.value) === own), option = own < 1 ? $("slow-motion") : listed ?? $("path-speed");
  option.value = own;
  option.selected = true;
}

/** Let the path run at its pace, through as many parts as fit. */
function followPace(elapsed) {
  while (elapsed > 0 && time < deliveredAt) {
    showPace();
    const { to } = pace.find((part) => time < part.to), needed = (to - time) / speed();
    time = needed <= elapsed ? to : time + elapsed * speed();
    elapsed -= needed;
  }
  if (time < deliveredAt) showPace();
}

function withdrawSpeed() {
  speedUp();
  $("slow-motion").value = SLOW_MOTION;
}

/** Give the path its own pace until the message arrives. */
function slowDown({ pauses, limit = Infinity }) {
  slowed = { pauses, limit };
  showPace();
}

function speedUp() {
  if (slowed) chosenSpeed.selected = true;
  slowed = null;
}

/** Play the path, or the race, from the start. */
function playPath({ pauses }) {
  $("link-mode").value = "pair";
  seek(sentAt);
  keepsSpeed = false;
  slowDown({ pauses });
  setPlaying(true);
  scene.followMessage(pathPlaces());
}

const nameOf = (i) => (i < sim.satellites.length ? sim.satellites[i] : stations[i - sim.satellites.length]).name;

/** Everything the paths go through, with their two ends first. */
const pathPlaces = () => [...new Set([route[0].sender, route.at(-1).receiver, ...[route, ...otherRoutes].flat().flatMap((hop) => [hop.sender, hop.receiver])])];

/** The path that never leaves the ground, or null if it ends after the simulation. */
function directRoute(ready) {
  const cableKm = overGround(sim.satellites[a].pin, sim.satellites[b].pin) * cable.detour, end = ready + cableKm / cable.km_s;
  return end > sim.duration ? null : [{ sender: a, receiver: b, start_s: ready, end_s: end, cable_km: cableKm, isDirect: true }];
}

/** Search the paths and show them: through space, between two pins also by cable all the way and, for Starlink and OneWeb to a pin,
 *  down to a cable, as soon as possible with Starlink and through a single satellite with OneWeb. Without a dish at the start the message is on the cable already, and has no reason to go up and straight down.
 *  Through space, an end without a dish goes by cable to or from a station, the one that makes the path fastest. With the rest
 *  of the constellations, every pin is supposed to have a dish. */
async function findPaths() {
  const [from, to, id, ready, range] = [a, b, sim.id, time, numberIn("range")];
  const cableFrom = isOnlyInternet(a), cableTo = isOnlyInternet(b) ? "any" : null, relayed = isRelayed();
  const ask = [id, from, to, transferS(), ready, range], hidden = hiddenSatellites();
  $("find-route").textContent = "Searching";
  let space, ground = null;
  const direct = isPin(a) && isPin(b) ? directRoute(ready) : null;
  searches++;
  try {
    space = await (cableFrom || cableTo ? api.findCableRoute(...ask, { cableFrom, cableTo }, hidden) : api.findRoute(...ask, hidden));
    if (relayed) ground = await api.findRelayRoute(id, from, to, transferS(), ready, hidden);
    else if (canUseCable() && isPin(b) && !cableFrom) ground = await api.findCableRoute(...ask, { cableFrom, cableTo: "first" }, hidden);
  } finally {
    searches--;
    $("find-route").textContent = "Find path";
  }
  if (sim.id !== id || a !== from || b !== to) return;
  if (isOnlyInternet(a) !== cableFrom || isOnlyInternet(b) !== Boolean(cableTo) || isRelayed() !== relayed) return; // changed during the search
  if ([space, ground].some((hops) => hops?.some((hop) => !isShown(hop.receiver)))) return; // hidden during the search
  clearRoute();
  if (!space && !ground && !direct) $("route").replaceChildren(element("p", whyNoPath(range)));
  else showWays({ space, ground, direct }, ready, range);
}

/** The end that no satellite ever rises high enough over, if there is one. */
const blindEnd = () => [[a, sight], [b, farSight]].find(([end, seen]) => isPin(end) && seen.length && !seen.some((spans, i) => !isPin(i) && isShown(i) && spans.length))?.[0];

/** Why no message arrives through space. */
function whyNoPath(range) {
  const blind = blindEnd();
  if (blind !== undefined) return `${nameOf(blind)} never sees any of these satellites high enough in the sky in this period, so no message can go through space. Try more hours, a lower Min elevation or another group.`;
  return `No path through space delivers the message before the simulation ends${range === null ? "" : `, with hops of ${km(range)} at most`}. A longer simulation may have one.`;
}

/** Why OneWeb takes no message down to a station now. waitS: until it does, or nothing if the simulation ends first. */
const whyNoService = (waitS) => `No service${waitS ? " now" : ""}: ${isPin(a) ? `no satellite sees both ${nameOf(a)} and a ground station` : `${nameOf(a)} sees no ground station`}${waitS ? `. The next chance comes in ${duration(waitS)}.` : " before the simulation ends."}`;

/** How long a message is held by a satellite or a pin until the next one comes into sight, in seconds. */
const waitOf = (hops, ready) => hops.reduce((sum, hop, i) => sum + hop.start_s - (hops[i - 1]?.end_s ?? ready), 0);

/** How long the message and its answer take, or nothing if it waits or is slow: then the way back would not last the same. */
function pingText(hops, ready) {
  const total = hops.at(-1).end_s - ready;
  return total < PING_S && waitOf(hops, ready) < 1e-4 ? `Ping about ${Math.round(2000 * total)} ms` : "";
}

/** A button with the time of each way that was found. Pressing one shows its path and plays only that one from the start, also when it is the
 *  current one. With several, first they race each other. One that waits for satellites and arrives after another that does not is not
 *  drawn, because they are not in place yet, and only its time is shown. */
function showWays(found, ready, range) {
  const ways = Object.keys(found).filter((way) => found[way]), arrival = (way) => found[way].at(-1).end_s;
  const waits = (way) => waitOf(found[way], ready) > LATE_S;
  const isLate = (way) => Boolean(found[way]) && waits(way) && ways.some((other) => !waits(other) && arrival(other) < arrival(way));
  const relayed = isRelayed(), missing = ["space", ...(relayed ? ["ground"] : [])].filter((way) => !found[way]);
  $("route-space").querySelector("span").textContent = relayed ? "Through space (theory)" : "Through space";
  const messagesOf = (some) => some.map((way) => ({ isService: relayed && way === "ground", name: relayed && way === "space" ? "Space (theory)" : $(`route-${way}`).querySelector("span").textContent, hops: found[way], color: WAY_COLORS[way], arrivesAt: found[way] ? arrival(way) : Infinity })).sort((one, next) => one.arrivesAt - next.arrivesAt);
  const choose = (way, { isRace = false } = {}) => {
    for (const each of ways) $(`route-${each}`).setAttribute("aria-pressed", each === way);
    messages = messagesOf(isRace ? ways.filter((each) => !isLate(each)) : [way]);
    latecomers = messagesOf(isRace ? [...ways.filter(isLate), ...missing] : []);
    showRoute(found[way], ways.filter((each) => each !== way && !isLate(each)).map((each) => found[each]), ready);
  };
  foundHops = ways.flatMap((way) => found[way]);
  for (const way of Object.keys(WAY_COLORS)) {
    const button = $(`route-${way}`);
    button.hidden = !ways.includes(way);
    if (button.hidden) continue;
    button.querySelector("strong").textContent = duration(arrival(way) - ready);
    const ping = button.querySelector("small");
    ping.textContent = pingText(found[way], ready);
    ping.hidden = !ping.textContent;
    button.onclick = () => choose(way);
  }
  const [fastest, second] = ways.toSorted((one, next) => arrival(one) - arrival(next)), areMany = ways.length > 2;
  $("route-choice").classList.toggle("many", areMany);
  $("route-choice").append(...(areMany ? ways.toSorted((one, next) => arrival(one) - arrival(next)) : ways).map((way) => $(`route-${way}`))); // a list of many goes by time
  $("route-choice").hidden = false;
  const gap = second ? arrival(second) - arrival(fastest) : 0, isBlind = missing.includes("space") && blindEnd() === a; // then nothing goes up
  const troubles = [
    missing.includes("space") ? whyNoPath(range) : isLate("space") ? `${fastest === "direct" ? "The cable wins. " : ""}Through space, the message waits ${duration(waitOf(found.space, ready))} for satellites to come into sight.` : "",
    !relayed || isBlind ? "" : !found.ground ? whyNoService() : isLate("ground") ? whyNoService(waitOf(found.ground, ready)) : "",
  ].filter(Boolean);
  $("route-note").textContent = troubles.join(" ") || `${gap === 0 ? "Both arrive at the same time" : `${{ space: "Going through space", ground: "Going down", direct: "The cable" }[fastest]} is ${duration(gap)} faster`}.`;
  $("route-note").hidden = !troubles.length && ways.length !== 2; // the list of three says it all
  choose(fastest, { isRace: true });
}

/** Show the hops of a path and play the messages on their way. */
function showRoute(hops, others, ready) {
  route = hops;
  otherRoutes = others;
  withdrawSpeed();
  chooseRows();
  if (isLarge()) $("rows").scrollTop = 0;
  [sentAt, deliveredAt] = [ready, messages.at(-1).arrivesAt];
  const arrivesAt = hops.at(-1).end_s;
  pathMark = { sentAt, deliveredAt, hops: [...hops, ...messages.filter((message) => message.arrivesAt < deliveredAt).map((message) => ({ start_s: message.arrivesAt }))] }; // in a race, also a line where each one arrives
  const total = arrivesAt - sentAt, cables = hops.filter((hop) => hop.cable_km), cableKm = cables.reduce((sum, hop) => sum + hop.cable_km, 0), links = hops.length - cables.length;
  pace = paceOf(messages.flatMap((message) => message.hops), ready);
  const summary = element("li", "");
  const text = document.createElement("p");
  text.append(element("strong", `Arrives in ${duration(total)}`), `${links ? ` with ${links} ${links === 1 ? "hop" : "hops"}${cableKm ? " and" : ""}` : " with"}${cableKm ? ` about ${km(cableKm)} of cable` : ""}. ${numberIn("range") === null && !cableKm ? directComparison(hops, ready) : ""}`);
  summary.append(text);
  $("copy-link").hidden = false;
  playPath({ pauses: true });
  view.showPath(sentAt, deliveredAt);
  $("route").replaceChildren(summary, ...hops.map((hop) => {
    const item = document.createElement("li"), button = Object.assign(document.createElement("button"), { type: "button" });
    button.append(element("span", `${nameOf(hop.sender)} to ${nameOf(hop.receiver)}${hop.cable_km ? ", by cable" : ""}`), element("span", total < SHORT_ROUTE_S ? `+${duration(hop.start_s - ready)}` : clockAt(hop.start_s).slice(11, 19)));
    button.addEventListener("click", () => seek(hop.start_s));
    item.append(button);
    return item;
  }));
}

async function downloadSteps(pairWanted, filename) {
  download(await api.stepsBlob(sim.id, pairWanted, hiddenSatellites()), filename);
}

// ---------- layout

function fitScene() {
  const covered = (id, size) => ($(id).hidden ? 0 : $(id)[size]);
  if (isNarrow()) {
    const { right, bottom } = fitDeck();
    scene.setInsets({ left: 0, right, bottom, fits: true });
  } else scene.setInsets({ left: covered("setup", "offsetWidth"), right: covered("inspector", "offsetWidth"), bottom: covered("timeline", "offsetHeight"), fits: false });
}

/** Keep the globe below the buttons of the title when there is little room. While something loads it stays where it was, since the
 *  buttons are back after a failure. */
function clearTitle({ isSmooth }) {
  if (!isTitled || progress) return;
  const buttons = $("welcome-buttons");
  scene.setTitleBottom($("welcome").offsetTop + buttons.offsetTop + buttons.offsetHeight, { isSmooth });
}

// ---------- time

function seek(seconds) {
  arrivals.reset();
  time = Math.min(Math.max(seconds, 0), sim.duration);
  view.reveal(time);
  lastDetail = 0;
}

const isOnPath = () => route !== null && sentAt <= time && time < deliveredAt;

/** Let the time run. It slows down on the path, also when a single frame would jump over it. Past the path, the time bar goes back to all of the simulation. */
function advance(elapsed) {
  if (view.isOnPath && time >= deliveredAt) { view.showAll(); return; }
  const before = time, next = time + elapsed * speed();
  if (route && !slowed && !keepsSpeed && time < deliveredAt && next >= sentAt && pace.some(({ rate }) => rate < speed())) {
    time = Math.max(time, sentAt);
    slowDown({ pauses: false, limit: speed() });
    scene.followMessage(pathPlaces());
  } else if (slowed) {
    followPace(elapsed);
    if (time >= deliveredAt) {
      if (slowed.pauses) setPlaying(false);
      speedUp();
    }
  } else {
    time = Math.min(next, sim.duration);
  }
  if (view.has(before) && !view.has(time)) { // keep the time in view
    if (view.span / speed() > FOLLOW_SECONDS) view.moveTo(time);
    else { time = before; if (slowed) view.showPath(sentAt, deliveredAt); else view.showAll(); }
  }
  if (time >= sim.duration) setPlaying(false);
}

/** Show the time of each message that arrived while the time ran from `before` and, in a race, who wins. The latecomers' go with the last one. */
function landMessages(before) {
  if (!messages.some(({ arrivesAt }) => before < arrivesAt && arrivesAt <= time)) return;
  const all = [...messages, ...latecomers], [first, second] = all, areMany = all.length > 2;
  const never = (message) => message.arrivesAt === Infinity, gapOf = (message) => duration(message.arrivesAt - first.arrivesAt), tiesFirst = (message) => !Number.parseFloat(gapOf(message)), isTie = Boolean(second) && tiesFirst(second);
  if (!arrivals.areShown) arrivals.side = scene.freeSide(route.at(-1).receiver, route[0].sender);
  for (const message of all.filter((each) => (each.arrivesAt <= time || time >= deliveredAt) && !arrivals.has(each))) {
    const isFirst = message === first, isLate = latecomers.includes(message);
    if (!isFirst && tiesFirst(message)) { arrivals.landQuietly(message); continue; }
    const result = areMany && !isFirst ? "" : isFirst ? " wins" : " loses"; // with many, the difference alone says it, in one line
    arrivals.land(message, {
      title: isFirst && isTie ? "Tie" : second ? `${message.name}${result}` : "", time: areMany && !isFirst ? "" : never(message) ? (message.isService ? "No service" : "No path") : duration(message.arrivesAt - sentAt), gap: isFirst || isLate && !areMany ? "" : never(message) ? (message.isService ? "no service" : "no path") : `+${gapOf(message)}`,
      color: isFirst && isTie ? "" : COLORS[message.color], isLate,
    });
  }
  if (time >= deliveredAt) arrivals.finish();
}

function setPlaying(value) {
  playing = value;
  if (playing && time >= sim.duration) seek(0);
  for (const button of [$("play"), $("mini-play")]) {
    button.classList.toggle("playing", playing);
    button.title = button.ariaLabel = playing ? "Pause" : "Play";
  }
}

function togglePlaying() {
  setPlaying(!playing);
  if (playing) view.reveal(time);
}

function linksToDraw() {
  const mode = $("link-mode").value;
  if (mode === "from" && (isLarge() || isPin(a))) {
    return [...inSight.filter((i) => i !== b).map((i) => ({ a, b: i, open: true })), ...farInSight.map((i) => ({ a: b, b: i, open: true }))];
  }
  if (mode === "from") {
    return sim.satellites.flatMap((_, i) => (i === a || i === b || !isShown(i) ? [] : [{ a, b: i, open: isOpen(sight[i]) }]));
  }
  if (mode === "all") return shownWindows.filter(([, , spans]) => isOpen(spans)).map(([i, j]) => ({ a: i, b: j, open: true }));
  return [];
}

/** Say how the link between a and b is at a step, or what each of two pins sees. */
function showStatus(at) {
  const open = isOpen(sight[b]);
  $("status").className = !pair ? "" : open ? "open" : "blocked";
  if (!pair) {
    $("status").textContent = "Ground to ground";
    [$("quality").textContent, $("share").textContent] = [inSight, farInSight].map(({ length }) => `${length.toLocaleString("en")} satellite${length === 1 ? "" : "s"}`);
    return;
  }
  $("distance").textContent = km(pair.distance[at]);
  if (isPin(a) || isPin(b)) {
    const elevation = pair.quality[at] + sim.minElevation;
    $("status").textContent = open ? "In view" : elevation > 0 ? "Too low in the sky" : "Below the horizon";
    $("quality").textContent = `${elevation.toFixed(1)}°`;
  } else {
    $("status").textContent = open ? "In line of sight" : "Blocked by Earth";
    $("quality").textContent = km(pair.quality[at]);
  }
}

let links = [], inSight = [], farInSight = []; // what a sees now and, if both ends are pins, what b sees
function showDetails() {
  [inSight, farInSight] = [sight, farSight].map((each) => each.flatMap((spans, i) => (isOpen(spans) && isShown(i) ? [i] : [])));
  links = linksToDraw();
  showStatus(Math.min(Math.round(time / sim.step_s), sim.steps - 1));
  $("clock").textContent = clockText();
  $("clock").dateTime = clockAt(time);
  const seen = inSight.filter((i) => !isPin(i)).length, total = shownCount - (isPin(a) ? 0 : 1);
  $("open-links").textContent = `${seen.toLocaleString("en")} of ${total.toLocaleString("en")}`;
  sight[b].forEach(([from, to], i) => $("windows").children[i].firstChild.classList.toggle("current", from <= time && time <= to));
  route?.forEach((hop, i) => $("route").children[i + 1].firstChild.classList.toggle("current", hop.start_s <= time && time < hop.end_s));
}

/** Move the line of the time over the charts. This runs in every frame, unlike the details, so it only does what is needed. */
function showTime() {
  const inRoute = routeRows();
  const count = rowSatellites.length, height = Math.min(count * ROW_HEIGHT, $("rows").clientHeight - RULER_HEIGHT);
  const rowAt = (n) => {
    const i = rowSatellites[n];
    return { name: sim.satellites[i].name, spans: sight[i], selected: i === b, inRoute: inRoute.has(i) };
  };
  drawRows($("gantt"), { count, rowAt, height, scroll: $("rows").scrollTop }, view, time); // first, because it reads sizes: after a change to the page the browser would work out its styles for that
  ruler.draw(time, sim.startMs, pathMark);
  miniTime.draw(time, sim.duration);
  if (pair) pairChart.draw(pair.quality, time, sim.duration, isPin(a) || isPin(b) ? { unit: "°", offset: sim.minElevation } : { unit: " km" });
}

const routeActive = () => route !== null && sentAt <= time && time <= deliveredAt;

/** Satellites that pass the message on. The sender is the pair's first satellite, which has no row. */
const routeRows = () => new Set(routeActive() ? route.map((hop) => hop.receiver) : []);

/** Where a message is now: on its way between two satellites, or held by one of them. */
function placeOf(message) {
  const { hops, color } = message;
  const hop = hops.find((h) => time < h.end_s) ?? hops.at(-1);
  return { from: hop.sender, to: hop.receiver, cable: Boolean(hop.cable_km), color, landing: arrivals.landing(message), progress: Math.min(Math.max((time - hop.start_s) / (hop.end_s - hop.start_s), 0), 1) };
}

const litHop = (hop) => (hop.isDirect ? boldHop(hop, "direct", "directIdle") : hop.cable_km ? boldHop(hop, "cable", "cableIdle") : boldHop(hop, "route", "routeIdle"));

const boldHop = (hop, during, otherwise) => ({
  a: hop.sender, b: hop.receiver, cable: Boolean(hop.cable_km), color: hop.start_s <= time && time <= hop.end_s ? during : otherwise,
});

function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = lastFrame === null ? 0 : Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  if (!sim) { scene.draw(now, 0, { links: [], bold: [] }); return; }
  view.move(now);
  if (!isOnPath()) { keepsSpeed = false; speedUp(); }
  const isWaiting = progress !== "" || searches > 0 || (scene.isFarOff && route !== null) || view.isZoomingOut; // the message leaves when the view is nearly there, and the time bar zooms out with the time still
  if (playing && !isHeld && !isWaiting) {
    const before = time;
    advance(elapsed);
    landMessages(before);
  }
  const isDue = (now - lastDetail > DETAILS_MS && !scene.isFarOff) || lastDetail === 0; // nothing slows the glide down
  if (isDue || time !== shownTime) {
    if (areEndsShown) showTime();
    if (timelineWindow.isOpen) timelineWindow.draw(time, clockText(), pathMark, b, routeRows());
    shownTime = time;
  }
  if (isDue && areEndsShown) showDetails();
  if (isDue) lastDetail = now;
  if (!areEndsShown) { scene.draw(now, time, { a: null, b: null, links: [], bold: [] }); return; }
  const active = routeActive(), isRace = messages.length > 1;
  const bold = active
    ? [...otherRoutes.flat().map((hop) => (isRace ? litHop(hop) : boldHop(hop, "unused", "unused"))), ...route.map(litHop)]
    : pair && isShown(a) && isShown(b) ? [{ a, b, color: isOpen(sight[b]) ? "open" : "blocked" }] : []; // a replacement is on its way
  scene.draw(now, time, { a: isShown(a) ? a : null, b: isShown(b) ? b : null, links, bold, lit: isLarge() || isPin(a) ? [...inSight, ...farInSight] : [], messages: active ? messages.map(placeOf) : [], named: active && !arrivals.areShown ? [...route, ...(isRace ? otherRoutes.flat().filter((hop) => hop.cable_km) : [])].flatMap((hop) => [hop.sender, hop.receiver]) : [], unnamed: arrivals.areShown ? [route[0].sender, route.at(-1).receiver] : [] }); // the names would cross the times that float up
  if (messages.length) arrivals.moveTo(scene.onScreen(route.at(-1).receiver));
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

setUpGuide();
setUpPanel();
setUpDeck(fitScene);
setUpSwipeTabs($("list-tabs"), $("list-pages"), { isOn: () => true });
$("urgent-warnings-close").addEventListener("click", closeUrgentWarnings);
$("warnings").addEventListener("beforetoggle", ({ newState }) => {
  if (newState !== "open") return;
  const tab = $("open-warnings").getBoundingClientRect(), count = $("warning-count").getBoundingClientRect(), { top, bottom } = tab;
  const isLow = top > innerHeight / 2; // on a phone it opens upwards, and to the left of its tab
  const besideCount = count.width ? { left: Math.min(tab.left, count.left), right: Math.max(tab.right, count.right) } : tab;
  Object.assign($("warnings").style, {
    left: isNarrow() ? "auto" : `${besideCount.right + 8}px`, right: isNarrow() ? `${document.documentElement.clientWidth - besideCount.left + 8}px` : "auto",
    top: isLow ? "auto" : `${top}px`, bottom: isLow ? `${innerHeight - bottom}px` : "auto",
    maxHeight: `${(isLow ? bottom : innerHeight - top) - 16}px`,
  });
});
$("notice-close").addEventListener("click", () => notify(""));
[chosenSpeed] = $("speed").selectedOptions;
$("slow-motion").value = SLOW_MOTION;
$("rows").style.setProperty("--names", `${LABEL_WIDTH}px`);
$("rows").style.setProperty("--edge", `${EDGE}px`);
new ResizeObserver(fitScene).observe($("timeline"));
const titleObserver = new ResizeObserver(() => clearTitle({ isSmooth: true }));
for (const id of ["welcome-title", "welcome-text", "welcome-buttons"]) titleObserver.observe($(id));
addEventListener("resize", () => { fitScene(); clearTitle({ isSmooth: false }); });
fitScene(); // before the first frame
clearTitle({ isSmooth: false });
const openPicker = () => picker.open(new Set(listed.map(recordKey)));
$("add").addEventListener("click", openPicker);
$("welcome-add").addEventListener("click", () => (isNarrow() ? openPanel(true) : openPicker()));
$("place-on-globe").addEventListener("click", () => { openPanel(false); notify("Tap the globe to put a pin there.", { passing: true }); });
$("expand-list").addEventListener("click", () => listWindow.open());
$("expand-rows").addEventListener("click", () => { timelineWindow.open(wholeTimeline()); lastDetail = 0; });
$("rows").addEventListener("scroll", () => (lastDetail = 0));
$("select-all").addEventListener("click", () => select(listed, true));
$("select-none").addEventListener("click", () => select(listed, false));
$("keep-selected").addEventListener("click", () => removeFromList(listed.filter((record) => !selected.has(record))));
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
$("elevation").addEventListener("change", () => { elevationIsDefault = false; changePins(listedPins); });
$("now").addEventListener("click", () => (startField.date = new Date()));
$("setup").addEventListener("submit", (event) => { event.preventDefault(); attemptRun(() => run()); });
$("swap").addEventListener("click", () => choosePair(b, a));
$("find-route").addEventListener("click", () => attempt($("find-route"), async () => { await findPaths(); showInDeck($("find-route")); }));
$("copy-link").addEventListener("click", () => attempt($("copy-link"), copyLink));
$("welcome-example").addEventListener("click", () => openPath(pathToOpen ?? EXAMPLE));
addEventListener("hashchange", () => { if (new URLSearchParams(location.hash.slice(1)).has("v")) location.reload(); }); // a link opened over this page
$("stations").addEventListener("change", showStations);
$("range").addEventListener("input", () => (rangeIsDefault = false));
$("speed").addEventListener("change", () => {
  [chosenSpeed] = $("speed").selectedOptions;
  slowed = null;
  keepsSpeed = isOnPath();
});
$("csv").addEventListener("click", () => attempt($("csv"), async () => download(await api.windowsBlob(sim.id, a, hiddenSatellites()), "interlink-windows.csv")));
$("csv-pair").addEventListener("click", () => attempt($("csv-pair"), () => downloadSteps([a, b], "interlink-pair-steps.csv")));
$("csv-all").addEventListener("click", () => attempt($("csv-all"), () => downloadSteps(null, "interlink-all-steps.csv")));
for (const id of ["play", "mini-play"]) $(id).addEventListener("click", togglePlaying);
$("link-mode").addEventListener("change", () => (lastDetail = 0));
$("record").addEventListener("click", () => attempt(null, async () => toggleRecording()));
$("gantt").addEventListener("click", (event) => {
  const { row, progress } = rowsHit($("gantt"), event, { scroll: $("rows").scrollTop });
  const other = rowSatellites[row];
  if (progress !== null) seek(view.from + progress * view.span);
  if (other !== undefined && other !== b) pickPair(a, other);
});
document.addEventListener("keydown", (event) => {
  if (!sim || event.target.closest("input, select, textarea, button, dialog")) return;
  if (event.key === " ") { event.preventDefault(); togglePlaying(); }
  const step = Math.min(sim.step_s, view.span / 50);
  if (event.key === "ArrowRight") seek(time + step);
  if (event.key === "ArrowLeft") seek(time - step);
});

attempt(null, async () => {
  requestAnimationFrame(frame);
  const sources = await api.loadSources();
  allPairsLimit = sources.all_pairs_limit;
  cable = sources.cable;
  networks = Object.fromEntries(Object.entries(sources.stations).map(([id, all]) => [id, [false, true].flatMap((planned) => all.filter((station) => station.planned === planned))]));
  useNetwork(network);
  groupNames = sources.groups;
  picker = new Picker({ groups: sources.groups, loadGroup, parseTle: api.parseTle, onAdd: addToList });
  groupList = new GroupList({ groups: sources.groups, loadGroup, onLoad: addToList, onChange: showRun });
  startField.date = new Date();
  groundList.show();
  showList();
  await openAddress();
});
