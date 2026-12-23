// The two canvas charts: link clearance over time, and the window rows of one satellite.

import { COLORS } from "./scene.js";

const MUTED = "#a6b3dc", RULE = "#2b3b6b", TEXT = "#edf1ff";
export const ROW_HEIGHT = 16;
export const LABEL_WIDTH = 140;
export const EDGE = 8; // space after the bars, half the slider handle, so the handle can sit on both ends

function prepare(canvas, height) {
  const width = canvas.clientWidth, ratio = devicePixelRatio;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = canvas.getContext("2d");
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  context.font = "11px Archivo, sans-serif";
  context.textBaseline = "middle";
  return { context, width };
}

export function drawClearance(canvas, clearance, progress) {
  const height = 110, { context, width } = prepare(canvas, height);
  let low = 0, high = 0;
  for (const value of clearance) { low = Math.min(low, value); high = Math.max(high, value); }
  const pad = 14, span = high - low || 1;
  const x = (k) => (k / (clearance.length - 1)) * width;
  const y = (value) => pad + ((high - value) / span) * (height - 2 * pad);
  const zero = y(0);
  const shape = new Path2D();
  shape.moveTo(0, zero);
  clearance.forEach((value, k) => shape.lineTo(x(k), y(value)));
  shape.lineTo(width, zero);
  for (const [color, top, size] of [[COLORS.open, 0, zero], [COLORS.blocked, zero, height - zero]]) {
    context.save();
    context.beginPath();
    context.rect(0, top, width, size);
    context.clip();
    context.globalAlpha = 0.3; context.fillStyle = color; context.fill(shape);
    context.globalAlpha = 1; context.strokeStyle = color; context.lineWidth = 1.5; context.stroke(shape);
    context.restore();
  }
  context.fillStyle = MUTED;
  context.fillRect(0, zero - 0.5, width, 1);
  context.fillText(`${Math.round(high).toLocaleString("en")} km`, 5, 6);
  if (low < 0) context.fillText(`${Math.round(low).toLocaleString("en")} km`, 5, height - 6);
  context.fillStyle = TEXT;
  context.fillRect(progress * width - 1, 0, 2, height);
}

/** Draws the rows in view: height pixels, starting scroll pixels below the first. rowAt(i) returns {name, spans, selected, inRoute}. */
export function drawRows(canvas, { count, rowAt, height, scroll }, duration, progress) {
  canvas.style.height = `${height}px`;
  canvas.style.height = `${height}px`;
  const { context, width } = prepare(canvas, height), plot = width - LABEL_WIDTH - EDGE;
  for (let i = Math.floor(scroll / ROW_HEIGHT); i < count && i * ROW_HEIGHT < scroll + height; i++) {
    const { name, spans, selected, inRoute } = rowAt(i), top = i * ROW_HEIGHT - scroll;
    context.fillStyle = inRoute ? COLORS.route : selected ? TEXT : MUTED;
    context.fillText(name, 0, top + ROW_HEIGHT / 2, LABEL_WIDTH - 8);
    context.fillStyle = RULE;
    context.fillRect(LABEL_WIDTH, top + 4, plot, ROW_HEIGHT - 8);
    if (inRoute) {
      context.globalAlpha = 0.2; context.fillStyle = COLORS.route; context.fillRect(0, top, width, ROW_HEIGHT);
      context.globalAlpha = 1;
    }
    context.fillStyle = COLORS.open;
    context.globalAlpha = selected ? 1 : 0.6;
    for (const [from, to] of spans) {
      context.fillRect(LABEL_WIDTH + (from / duration) * plot, top + (selected ? 2 : 4), Math.max(1, ((to - from) / duration) * plot), ROW_HEIGHT - (selected ? 4 : 8));
    }
    context.globalAlpha = 1;
  }
  context.fillStyle = TEXT;
  context.fillRect(LABEL_WIDTH + progress * plot - 1, 0, 2, height);
}

/** Where a click on the rows canvas landed: row index and progress from 0 to 1, or null progress on a name. */
export function rowsHit(canvas, event, scroll) {
  const box = canvas.getBoundingClientRect(), x = event.clientX - box.left - LABEL_WIDTH;
  return { row: Math.floor((event.clientY - box.top + scroll) / ROW_HEIGHT), progress: x < 0 ? null : Math.min(1, x / (box.width - LABEL_WIDTH - EDGE)) };
}
