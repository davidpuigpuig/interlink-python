// Calls to the Python server. Nothing else in the page knows about the network.

async function request(path, options) {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

const post = (path, body) =>
  request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function floats(base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new Float32Array(bytes.buffer);
}

export const loadSources = () => request("api/sources");
export const loadGroup = async (group) => (await request(`api/groups/${group}`)).satellites;
export const parseTle = async (text) => (await post("api/tle", { text })).satellites;

export async function runSimulation(setup) {
  const result = await post("api/simulations", setup);
  return { ...result, startMs: Date.parse(result.start), duration: (result.steps - 1) * result.step_s, positions: floats(result.positions_km) };
}

export async function loadPair(id, a, b) {
  const pair = await request(`api/simulations/${id}/pair?a=${a}&b=${b}`);
  return { clearance: floats(pair.clearance_km), distance: floats(pair.distance_km) };
}

export const findRoute = async (id, a, b, transfer, ready) =>
  (await request(`api/simulations/${id}/route?${new URLSearchParams({ a, b, transfer_s: transfer, ready_s: ready })}`)).hops;

/** Every time step of one pair, or of all pairs when none is given. */
export async function stepsBlob(id, pair) {
  const response = await fetch(`api/simulations/${id}/steps.csv${pair ? `?a=${pair[0]}&b=${pair[1]}` : ""}`);
  if (!response.ok) throw new Error((await response.json()).error);
  return response.blob();
}

export const csvUrl = (id) => `api/simulations/${id}/windows.csv`;
