// A path as a link: which satellites, the pins, both ends and the settings that are not the usual ones. It goes after the # of the
// address, which browsers do not send to the server. It has no orbits and no date, so it opens with those of the moment.
// A link can come from anyone, so readShareText checks all of it and lets nothing else through.

import { catalogNumber, recordKey } from "./records.js";

const VERSION = "1";
const LONGEST = 2000; // characters. Some apps cut longer links
const LONGEST_READ = 10_000;
const MOST_PINS = 20;
const NO_LIMIT = "none";
const DAMAGED = "This link is damaged or incomplete, so it cannot be opened. Ask for it again, or start from here.";
const SETTINGS = { // what each one can be
  hours: (value) => value > 0,
  step: (value) => value > 0,
  margin: (value) => value >= 0,
  elevation: (value) => value >= 0 && value < 90,
  delay: (value) => value > 0,
  range: (value) => value > 0,
};

/** satellites: the records in use. groups: Map from group id to its records, for those downloaded. pins: [{name, lat, lon, dish}].
 *  ends: both ends of the path, each {pin}, a position in pins, or {number}, from the catalogue.
 *  settings: only those that are not the usual ones, by the names above, where a range of null means no limit. Throws if it does not fit in a link. */
export function shareText({ satellites, groups, pins, ends, settings }) {
  const link = new URLSearchParams({ v: VERSION });
  for (const part of partsOf(satellites, groups)) link.append("sats", part);
  for (const { lat, lon, dish, name } of pins) link.append("pin", [lat, lon, dish ? "dish" : "internet", cleanName(name)].join(","));
  ["from", "to"].forEach((key, n) => link.set(key, ends[n].pin === undefined ? ends[n].number : `pin${ends[n].pin}`));
  for (const [name, value] of Object.entries(settings)) link.set(name, value ?? NO_LIMIT);
  const text = link.toString().replaceAll("%2C", ",").replaceAll("%3A", ":");
  if (text.length > LONGEST) throw new Error("This choice of satellites is too long for a link. Use whole groups, or send a file with Save to a file.");
  return text;
}

/** The satellites as whole groups ("geo"), all but some ("geo-123.456") or only some ("geo:123.456"), whichever is shorter. */
function partsOf(satellites, groups) {
  const missing = new Map(satellites.map((record) => [recordKey(record), record])), used = new Set(missing.keys()), parts = [];
  const shared = [...groups].map(([id, records]) => ({ id, records, inUse: records.filter((record) => used.has(recordKey(record))) }));
  for (const { id, records, inUse } of shared.sort((one, other) => other.inUse.length - one.inUse.length)) {
    const only = inUse.filter((record) => missing.has(recordKey(record))), except = records.filter((record) => !used.has(recordKey(record)));
    if (!only.length) continue;
    parts.push(!except.length ? id : except.length < only.length ? `${id}-${numbers(except)}` : `${id}:${numbers(only)}`);
    only.forEach((record) => missing.delete(recordKey(record)));
  }
  if (missing.size) {
    const [first] = missing.values(), others = missing.size - 1;
    throw new Error(`A link can only carry satellites from the CelesTrak groups, and ${first.name}${others ? ` and ${others.toLocaleString("en")} more are` : " is"} not from one. Send a file instead, with Save to a file.`);
  }
  return parts;
}

const numbers = (records) => records.map(catalogNumber).join(".");

/** Only letters, numbers and common signs, so that a name means nothing to a page or a spreadsheet. */
const cleanName = (name) => name.replace(/[^\p{L}\p{M}\p{N} .,'’()/-]/gu, "").replace(/^[^\p{L}\p{N}]+/u, "").slice(0, 40).trim() || "Pin";

/** The same data back from the text after the #, or null if it is not one of these links. groups: {id: name}, those that exist.
 *  Satellites come as parts: [{group, only, except}], where only and except are Sets of catalogue numbers, or null. */
export function readShareText(text, groups) {
  const link = new URLSearchParams(text);
  if (!link.has("v")) return null;
  if (text.length > LONGEST_READ || link.get("v") !== VERSION) throw new Error(DAMAGED);
  const parts = link.getAll("sats").map((part) => {
    const [, group, sign, list] = /^(.+?)(?:([:-])(\d{1,9}(?:\.\d{1,9})*))?$/.exec(part) ?? [];
    if (!Object.hasOwn(groups, group ?? "")) throw new Error(DAMAGED);
    const chosen = sign ? new Set(list.split(".")) : null;
    return { group, only: sign === ":" ? chosen : null, except: sign === "-" ? chosen : null };
  });
  const pins = link.getAll("pin").map((part) => {
    const [lat, lon, link, ...name] = part.split(",");
    const pin = { name: cleanName(name.join(",")), lat: numberFrom(lat), lon: numberFrom(lon), dish: link === "dish" };
    if (!(Math.abs(pin.lat) <= 90 && Math.abs(pin.lon) <= 180 && ["dish", "internet"].includes(link))) throw new Error(DAMAGED);
    return pin;
  });
  const ends = ["from", "to"].map((key) => {
    const [, pin, number] = /^(?:pin(\d{1,2})|(\d{1,9}))$/.exec(link.get(key) ?? "") ?? [];
    if (pin === undefined && number === undefined || pin >= pins.length) throw new Error(DAMAGED);
    return pin === undefined ? { number } : { pin: Number(pin) };
  });
  const settings = {};
  for (const [name, isValid] of Object.entries(SETTINGS)) {
    if (!link.has(name)) continue;
    settings[name] = name === "range" && link.get(name) === NO_LIMIT ? null : numberFrom(link.get(name));
    if (settings[name] !== null && !isValid(settings[name])) throw new Error(DAMAGED);
  }
  if (!parts.length || pins.length > MOST_PINS || link.get("from") === link.get("to")) throw new Error(DAMAGED);
  return { parts, pins, ends, settings };
}

const numberFrom = (text) => (/^-?\d+(\.\d+)?$/.test(text ?? "") ? Number(text) : NaN);

/** The records those parts stand for, without repeats, and the catalogue numbers of the chosen ones that are gone. loaded: Map from group id to its records. */
export function satellitesOf(parts, loaded) {
  const found = new Map();
  const gone = [];
  for (const { group, only, except } of parts) {
    const records = loaded.get(group).filter((record) => (only ? only.has(catalogNumber(record)) : !except?.has(catalogNumber(record))));
    if (only) { const kept = new Set(records.map(catalogNumber)); gone.push(...[...only].filter((number) => !kept.has(number))); }
    for (const record of records) found.set(recordKey(record), record);
  }
  return { satellites: [...found.values()], gone };
}
