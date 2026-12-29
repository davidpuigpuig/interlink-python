// Calls to the Python server. Nothing else in the page knows about the network.

async function request(path, options) {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

async function file(path, kind, body) {
  const response = await fetch(path, body && jsonPost(body));
  if (!response.ok) throw new Error((await response.json()).error);
  return response[kind]();
}

const jsonPost = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const post = (path, body) => request(path, jsonPost(body));

function floats(base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new Float32Array(bytes.buffer);
}

export const loadSources = () => request("api/sources");
export async function loadGroup(group) {
  const { satellites, saved_at } = await request(`api/groups/${group}`);
  return { records: satellites, savedAt: saved_at === null ? null : saved_at * 1000, isShipped: false };
}
export const parseTle = async (text) => (await post("api/tle", { text })).satellites;

let base = null; // the latest simulation without pins: {positions, windows}

/** Above all_pairs_limit satellites the result has windows: null, and loadSight gives those of one satellite. */
export async function runSimulation(setup) {
  const result = await post("api/simulations", setup);
  const positions = result.positions_km === null ? new Float32Array(await file(`api/simulations/${result.id}/positions`, "arrayBuffer")) : floats(result.positions_km);
  base = { positions, windows: result.windows };
  return { ...result, startMs: Date.parse(result.start), duration: (result.steps - 1) * result.step_s, positions };
}

/** Put these pins, [{name, lat, lon}], on the ground instead of the current ones. In every index they come after the satellites.
 *  Resolves to the positions and windows of the simulation with them. */
export async function setPins(id, pins, minElevation) {
  const { positions, windows } = base;
  const ground = await post(`api/simulations/${id}/pins`, { pins, min_elevation_deg: minElevation }), places = floats(ground.positions_km);
  const all = new Float32Array(positions.length + places.length);
  all.set(positions);
  all.set(places, positions.length);
  return { positions: all, windows: windows && [...windows, ...ground.windows] };
}

/** Windows from a to each satellite and pin, by index, in a large simulation. */
export const loadSight = async (id, a) => (await request(`api/simulations/${id}/sight?a=${a}`)).windows;

/** Each step of a link: its distance, and its quality, which is positive when it is open. The quality is the clearance in km
 *  or, with a pin, the degrees above the minimum elevation. */
export async function loadPair(id, a, b) {
  const pair = await request(`api/simulations/${id}/pair?a=${a}&b=${b}`);
  return { quality: floats(pair.quality), distance: floats(pair.distance_km) };
}

// `hidden` holds the indices of satellites that take no part in a route or a file of every pair.

/** rangeKm is the maximum laser range, or null for no limit, which a large simulation cannot search. */
export const findRoute = async (id, a, b, transfer, ready, rangeKm, hidden) =>
  (await post(`api/simulations/${id}/route`, { a, b, transfer_s: transfer, ready_s: ready, range_km: rangeKm, hidden })).hops;

/** A path that starts or ends by cable, through a ground station. Only for Starlink. ways: {cableFrom, cableTo}. cableFrom tells whether
 *  a, a pin, starts by cable. cableTo tells how the message comes down to end by cable at b, a pin: at the "first" station in sight, at "any",
 *  the one that makes the path fastest, or null to go straight to b. The working stations come after the pins in the hops,
 *  and the hops by cable have `cable_km`. */
export const findCableRoute = async (id, a, b, transfer, ready, rangeKm, { cableFrom, cableTo }, hidden) =>
  (await post(`api/simulations/${id}/cable-route`, { a, b, transfer_s: transfer, ready_s: ready, range_km: rangeKm, cable_from: cableFrom, cable_to: cableTo, hidden })).hops;

/** A path for satellites without links between them, only OneWeb's: up from a, a pin, or straight from a satellite, down to a station that the
 *  same satellite sees, and on by cable to b, a pin. The working stations come after the pins in the hops, and the last hop has `cable_km`. */
export const findRelayRoute = async (id, a, b, transfer, ready, hidden) =>
  (await post(`api/simulations/${id}/relay-route`, { a, b, transfer_s: transfer, ready_s: ready, hidden })).hops;

/** Windows of every pair or, in a large simulation, from satellite a to the others. */
export const windowsBlob = (id, a, hidden) => file(`api/simulations/${id}/windows.csv`, "blob", { a, hidden });

/** Every time step of one pair, or of all pairs when none is given. */
export const stepsBlob = (id, pair, hidden) => file(`api/simulations/${id}/steps.csv`, "blob", pair ? { a: pair[0], b: pair[1] } : { hidden });
