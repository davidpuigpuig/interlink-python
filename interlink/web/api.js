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
export const loadGroup = async (group) => (await request(`api/groups/${group}`)).satellites;
export const parseTle = async (text) => (await post("api/tle", { text })).satellites;

/** Above all_pairs_limit satellites the result has windows: null, and loadSight gives those of one satellite. */
export async function runSimulation(setup) {
  const result = await post("api/simulations", setup);
  const positions = result.positions_km === null ? new Float32Array(await file(`api/simulations/${result.id}/positions`, "arrayBuffer")) : floats(result.positions_km);
  return { ...result, startMs: Date.parse(result.start), duration: (result.steps - 1) * result.step_s, positions };
}

/** Windows from satellite a to each satellite, by index, in a large simulation. */
export const loadSight = async (id, a) => (await request(`api/simulations/${id}/sight?a=${a}`)).windows;

export async function loadPair(id, a, b) {
  const pair = await request(`api/simulations/${id}/pair?a=${a}&b=${b}`);
  return { clearance: floats(pair.clearance_km), distance: floats(pair.distance_km) };
}

// `hidden` holds the indices of satellites that take no part in a route or a file of every pair.

/** rangeKm is the maximum laser range, or null for no limit, which a large simulation cannot search. */
export const findRoute = async (id, a, b, transfer, ready, rangeKm, hidden) =>
  (await post(`api/simulations/${id}/route`, { a, b, transfer_s: transfer, ready_s: ready, range_km: rangeKm, hidden })).hops;

/** Windows of every pair or, in a large simulation, from satellite a to the others. */
export const windowsBlob = (id, a, hidden) => file(`api/simulations/${id}/windows.csv`, "blob", { a, hidden });

/** Every time step of one pair, or of all pairs when none is given. */
export const stepsBlob = (id, pair, hidden) => file(`api/simulations/${id}/steps.csv`, "blob", pair ? { a: pair[0], b: pair[1] } : { hidden });
