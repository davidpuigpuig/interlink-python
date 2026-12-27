// A simulation as a file: the satellites with their orbital data, the pins and the settings. Not the results, which are calculated again.

const FORMAT = "satellite2satellite simulation", VERSION = 3;

/** setup: {start, hours, step_s, margin_km, transfer_s, range_km, min_elevation_deg, pins, satellites, selected}, where selected is a Set of satellite records
 *  range_km is null without a limit. */
export const simulationText = ({ satellites, selected, ...settings }) =>
  JSON.stringify({ format: FORMAT, version: VERSION, ...settings, satellites: satellites.map((record) => ({ selected: selected.has(record), ...record })) }, null, 1);

const isRecord = (r) => typeof r?.name === "string"
  && (r.omm ? r.omm.NORAD_CAT_ID !== undefined : typeof r.line1 === "string" && typeof r.line2 === "string");

const isPin = (p) => typeof p?.name === "string" && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && [p.dish, p.selected].every((choice) => ["boolean", "undefined"].includes(typeof choice));

/** Read a file back into the same setup. The engine checks the orbital data itself when the simulation runs.
 *  Version 1 always held a range, but it only applied above allPairsLimit satellites. Before version 3 there were no pins,
 *  so min_elevation_deg is null. A pin without `dish` or `selected` is older than that choice, when they all had a dish and were shown. */
export function readSimulation(text, allPairsLimit) {
  let file;
  try { file = JSON.parse(text); } catch { throw new Error("This file is not a saved simulation."); }
  if (file?.format !== FORMAT) throw new Error("This file is not a saved simulation.");
  if (![1, 2, VERSION].includes(file.version)) throw new Error(`This file was saved with format version ${file.version}, and this page reads up to version ${VERSION}.`);
  const { start, hours, step_s, margin_km, transfer_s, range_km = null, min_elevation_deg = null, pins = [] } = file;
  const valid = hours > 0 && step_s > 0 && margin_km >= 0 && transfer_s > 0 && (range_km === null || range_km > 0) && !Number.isNaN(Date.parse(start))
    && (file.version < VERSION || (min_elevation_deg >= 0 && min_elevation_deg < 90 && Array.isArray(file.pins) && pins.every(isPin)))
    && Array.isArray(file.satellites) && file.satellites.every(isRecord);
  if (!valid) throw new Error("The saved simulation is damaged: a setting, a pin or a satellite is missing or not valid.");
  const satellites = [], selected = new Set();
  for (const { selected: isSelected, ...record } of file.satellites) {
    satellites.push(record);
    if (isSelected) selected.add(record);
  }
  const applies = file.version > 1 || selected.size > allPairsLimit;
  return { start, hours, step_s, margin_km, transfer_s, range_km: applies ? range_km : null, min_elevation_deg, pins: pins.map((pin) => ({ dish: true, selected: true, ...pin })), satellites, selected };
}
