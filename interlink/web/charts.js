// The two canvas charts: quality of a link over time, and the window rows of one satellite.

import { COLORS } from "./scene.js";

const MUTED = "#8fabad", RULE = "#2a4a52", TEXT = "#eaf4f1"; // as in style.css
export const ROW_HEIGHT = 16;
export const LABEL_WIDTH = 140;
export const EDGE = 8; // space after the bars, half the slider handle, so the handle can sit on both ends
const TICK_SECONDS = [
  0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30,
  ...[1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 7200, 14400].map((minutes) => minutes * 60),
];
const TICK_SPACE = 64; // pixels

function prepare(canvas, height) {
  const width = canvas.clientWidth, ratio = devicePixelRatio;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = canvas.getContext("2d");
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  context.font = '11px "Red Hat Text", sans-serif';
  context.textBaseline = "middle";
  return { context, width };
}

const hatchings = new Map();

/** Fine slanted lines, as in the drawings of the guide. */
function hatching(context, color) {
  const ratio = devicePixelRatio, key = `${color} ${ratio}`;
  if (!hatchings.has(key)) {
    const size = Math.round(4 * ratio), tile = Object.assign(document.createElement("canvas"), { width: size, height: size }), lines = tile.getContext("2d");
    Object.assign(lines, { strokeStyle: color, lineWidth: Math.max(1, 0.8 * ratio) });
    for (const shift of [-size, 0, size]) { lines.beginPath(); lines.moveTo(shift, size); lines.lineTo(shift + size, 0); lines.stroke(); }
    const pattern = context.createPattern(tile, "repeat");
    pattern.setTransform(new DOMMatrix().scale(4 / size));
    hatchings.set(key, pattern);
  }
  return hatchings.get(key);
}

/** Draws values over time, green above zero and red below. Its labels add `offset` to the values. Returns how far down the zero is. */
export function drawQuality(canvas, values, progress, { unit, offset = 0 }) {
  const height = 110, { context, width } = prepare(canvas, height);
  let low = 0, high = 0;
  for (const value of values) { low = Math.min(low, value); high = Math.max(high, value); }
  const pad = 14, span = high - low || 1;
  const x = (k) => (k / (values.length - 1)) * width;
  const y = (value) => pad + ((high - value) / span) * (height - 2 * pad);
  const zero = y(0), label = (value) => `${Math.round(value + offset).toLocaleString("en")}${unit}`;
  const shape = new Path2D();
  shape.moveTo(0, zero);
  values.forEach((value, k) => shape.lineTo(x(k), y(value)));
  shape.lineTo(width, zero);
  for (const [color, top, size] of [[COLORS.open, 0, zero], [COLORS.blocked, zero, height - zero]]) {
    context.save();
    context.beginPath();
    context.rect(0, top, width, size);
    context.clip();
    context.globalAlpha = 0.75; context.fillStyle = hatching(context, color); context.fill(shape);
    context.globalAlpha = 1; context.strokeStyle = color; context.lineWidth = 1.5; context.stroke(shape);
    context.restore();
  }
  context.fillStyle = MUTED;
  context.fillRect(0, zero - 0.5, width, 1);
  context.fillText(label(high), EDGE + 4, 6); // clear of the handle at the start
  if (low < 0) context.fillText(label(low), EDGE + 4, height - 6);
  context.fillStyle = TEXT;
  context.fillRect(progress * width - 1, 0, 2, height);
  return { zero };
}

/** Draws the rows in view: height pixels, starting scroll pixels below the first. rowAt(i) returns {name, spans, selected, inRoute, faded}.
 *  Without a labelWidth, the names are left to the page. view holds the times at both ends, {from, to}. */
export function drawRows(canvas, { count, rowAt, height, scroll, rowHeight = ROW_HEIGHT, labelWidth = LABEL_WIDTH }, view, time) {
  canvas.style.height = `${height}px`;
  const { context, width } = prepare(canvas, height), plot = width - labelWidth - EDGE;
  const x = (at) => labelWidth + ((Math.min(Math.max(at, view.from), view.to) - view.from) / (view.to - view.from)) * plot;
  for (let i = Math.floor(scroll / rowHeight); i < count && i * rowHeight < scroll + height; i++) {
    const { name, spans, selected, inRoute, faded } = rowAt(i), top = i * rowHeight - scroll, gap = rowHeight / (selected ? 8 : 4);
    if (inRoute) { context.globalAlpha = 0.11; context.fillStyle = COLORS.route; context.fillRect(0, top, width, rowHeight); context.globalAlpha = 1; }
    if (labelWidth) {
      context.fillStyle = inRoute ? COLORS.route : selected ? TEXT : MUTED;
      context.fillText(name, 0, top + rowHeight / 2, labelWidth - 8);
    }
    context.globalAlpha = faded ? 0.4 : 1;
    context.fillStyle = RULE;
    context.fillRect(labelWidth, top + rowHeight / 2 - 0.5, plot, 1);
    context.globalAlpha = faded ? 0.2 : 1;
    context.strokeStyle = COLORS.open; context.lineWidth = 1;
    for (const [from, to] of spans) {
      if (to < view.from || from > view.to) continue;
      const left = x(from), length = Math.max(1, x(to) - left), thick = rowHeight - 2 * gap, isSolid = selected || length <= 3; // no room for lines in the shortest
      context.fillStyle = isSolid ? COLORS.open : hatching(context, COLORS.open);
      context.fillRect(left, top + gap, length, thick);
      if (!isSolid) context.strokeRect(left + 0.5, top + gap + 0.5, length - 1, thick - 1);
    }
    context.globalAlpha = 1;
  }
  if (time < view.from || time > view.to) return;
  context.fillStyle = TEXT;
  context.fillRect(x(time) - 1, 0, 2, height);
}

/** Draws UTC times over a plot as wide as the bars of drawRows, at round intervals, with the marks of a ruler below. Midnight shows the day,
 *  and times between two seconds only their milliseconds. */
export function drawTicks(canvas, startMs, view) {
  const { context, width } = prepare(canvas, canvas.clientHeight), plot = width - EDGE, span = view.to - view.from, start = startMs / 1000;
  const step = TICK_SECONDS.find((seconds) => (seconds / span) * plot >= TICK_SPACE) ?? span;
  context.fillStyle = MUTED;
  const last = Math.floor((start + view.to) / step + 1e-3); // the dates are so long that the last decimals are lost
  for (let n = Math.ceil((start + view.from) / step - 1e-3); n <= last; n++) {
    const text = tickText(new Date(Math.round(n * step * 1000)), step), x = ((n * step - start - view.from) / span) * plot, half = context.measureText(text).width / 2;
    if (x >= half && x + half <= width) context.fillText(text, x - half, canvas.clientHeight / 2 - 2.5);
  }
  const part = step / 5;
  for (let n = Math.ceil((start + view.from) / part - 1e-3); n <= (start + view.to) / part + 1e-3; n++) {
    const height = n % 5 ? 2 : 5;
    context.fillRect(((n * part - start - view.from) / span) * plot - 0.5, canvas.clientHeight - height, 1, height);
  }
}

function tickText(date, step) {
  if (date.getUTCMilliseconds()) return `${date.getUTCMilliseconds()} ms`;
  const [, day, month, , clock] = date.toUTCString().split(" ");
  return clock === "00:00:00" ? `${Number(day)} ${month}` : step < 60 ? clock : clock.slice(0, 5);
}

/** Where a click on the rows canvas landed: row index and progress from 0 to 1, or null progress on a name. */
export function rowsHit(canvas, event, { scroll, rowHeight = ROW_HEIGHT, labelWidth = LABEL_WIDTH }) {
  const box = canvas.getBoundingClientRect(), x = event.clientX - box.left - labelWidth;
  return { row: Math.floor((event.clientY - box.top + scroll) / rowHeight), progress: x < 0 ? null : Math.min(1, x / (box.width - labelWidth - EDGE)) };
}
