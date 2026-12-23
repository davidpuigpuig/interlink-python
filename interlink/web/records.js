// Small helpers for satellite records: {name, omm} from CelesTrak or {name, line1, line2} from TLE text.

export const catalogNumber = (record) =>
  String(record.omm ? record.omm.NORAD_CAT_ID : record.line1.slice(2, 7).trim().replace(/^0+(?=\d)/, ""));

/** Two records with the same key are the same satellite. The name counts too, because invented sets often reuse a number. */
export const recordKey = (record) => `${catalogNumber(record)} ${record.name}`;

export function matching(records, query) {
  const text = query.trim().toLowerCase();
  return text ? records.filter((record) => record.name.toLowerCase().includes(text) || catalogNumber(record).includes(text)) : records;
}
