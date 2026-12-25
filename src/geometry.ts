/** Matrices and boxes. A matrix is `[a, b, c, d, e, f]`: x' = a·x + c·y + e, y' = b·x + d·y + f. */

import type { Position, Rect } from "./types.js";

export type Matrix = readonly [number, number, number, number, number, number];

export const move = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const zoom = (s: number): Matrix => [s, 0, 0, s, 0, 0];

/** Turns counter-clockwise. */
export function turn(degrees: number): Matrix {
  const quarter = ((degrees % 360) + 360) % 360;
  // Right angles must stay exact, or lines that were straight end up slightly askew.
  const [c, s] = quarter === 0 ? [1, 0] : quarter === 90 ? [0, 1] : quarter === 180 ? [-1, 0] : quarter === 270 ? [0, -1]
    : [Math.cos((quarter * Math.PI) / 180), Math.sin((quarter * Math.PI) / 180)];
  return [c, s, -s || 0, c, 0, 0];
}

/** Applies the matrices one after the other, the first one first. */
export function chain(...list: readonly Matrix[]): Matrix {
  return list.reduce((m, n) => [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
  ]);
}

export function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2];
  return [
    m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

export const apply = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** The upright box around `r` after the matrix. */
export function boundsOf(r: Rect, m: Matrix): Rect {
  const corners = [apply(m, r.x0, r.y0), apply(m, r.x1, r.y0), apply(m, r.x0, r.y1), apply(m, r.x1, r.y1)];
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** From page space to the page as it is displayed: upright, with its lower left corner at the origin. */
export function toDisplay(box: Rect, rotation: number): Matrix {
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const home = move(-box.x0, -box.y0);
  switch (rotation) {
    case 90:
      return chain(home, [0, -1, 1, 0, 0, w]);
    case 180:
      return chain(home, [-1, 0, 0, -1, w, h]);
    case 270:
      return chain(home, [0, 1, -1, 0, h, 0]);
    default:
      return home;
  }
}

/** Moves the box `it` to a place on a page of the given size, `margin` away from the edges. */
export function placeAt(it: Rect, size: { width: number; height: number }, position: Position, margin: number): Matrix {
  if (typeof position === "object") return move(position.x - it.x0, position.y - it.y0);
  const words = position.split("-");
  const x = words.includes("left") ? margin - it.x0
    : words.includes("right") ? size.width - margin - it.x1
      : (size.width - it.x0 - it.x1) / 2;
  const y = words.includes("bottom") ? margin - it.y0
    : words.includes("top") ? size.height - margin - it.y1
      : (size.height - it.y0 - it.y1) / 2;
  return move(x, y);
}
