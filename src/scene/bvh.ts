import type { Primitive } from './types';

/**
 * A bounding volume hierarchy: a tree of boxes that lets a ray skip most of the scene.
 *
 * The two children of a node sit next to each other. For an inner node `count` is 0 and `first` is
 * its left child. For a leaf `first` and `count` are a range in `order`.
 */
export interface Bvh {
  /** Six numbers per node: min x, y, z then max x, y, z. */
  boxes: Float32Array;
  first: Uint32Array;
  count: Uint32Array;
  nodeCount: number;
  /** Primitive indices in leaf order. */
  order: Uint32Array;
  depth: number;
}

/** Size of the traversal stack in the shader. The builder never makes a deeper tree. */
export const MAX_DEPTH = 32;
const BINS = 12;
const MAX_LEAF = 4;

export function primitiveBounds(p: Primitive, out: Float32Array, at: number): void {
  for (let k = 0; k < 3; k++) {
    if (p.type === 'sphere') {
      out[at + k] = p.center[k] - p.radius;
      out[at + 3 + k] = p.center[k] + p.radius;
    } else {
      const [a, b, c] = p.positions;
      out[at + k] = Math.min(a[k], b[k], c[k]);
      out[at + 3 + k] = Math.max(a[k], b[k], c[k]);
    }
  }
}

const emptyBox = () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];

function grow(box: number[], from: ArrayLike<number>, at: number): void {
  for (let k = 0; k < 3; k++) {
    box[k] = Math.min(box[k], from[at + k]);
    box[k + 3] = Math.max(box[k + 3], from[at + 3 + k]);
  }
}

function area(b: number[]): number {
  const x = b[3] - b[0];
  const y = b[4] - b[1];
  const z = b[5] - b[2];
  return x < 0 ? 0 : x * y + y * z + z * x;
}

/** Builds the tree top-down, choosing each split with the binned surface area heuristic. */
export function buildBvh(primitives: readonly Primitive[]): Bvh {
  const n = primitives.length;
  if (n === 0) throw new Error('A scene needs at least one object.');
  const prims = new Float32Array(n * 6);
  primitives.forEach((p, i) => primitiveBounds(p, prims, i * 6));
  const centers = new Float32Array(n * 3);
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 3; k++) centers[i * 3 + k] = (prims[i * 6 + k] + prims[i * 6 + 3 + k]) / 2;

  const order = Uint32Array.from({ length: n }, (_, i) => i);
  const boxes = new Float32Array(Math.max(1, 2 * n) * 6);
  const first = new Uint32Array(Math.max(1, 2 * n));
  const count = new Uint32Array(Math.max(1, 2 * n));
  let nodeCount = 1;
  let depth = 0;

  const split = (node: number, start: number, end: number, level: number): void => {
    depth = Math.max(depth, level);
    const box = emptyBox();
    const centerBox = emptyBox();
    for (let i = start; i < end; i++) {
      grow(box, prims, order[i] * 6);
      for (let k = 0; k < 3; k++) {
        const c = centers[order[i] * 3 + k];
        centerBox[k] = Math.min(centerBox[k], c);
        centerBox[k + 3] = Math.max(centerBox[k + 3], c);
      }
    }
    boxes.set(box, node * 6);
    const size = end - start;
    first[node] = start;
    count[node] = size;
    if (size === 1) return;

    // Halving the list always fits in the levels that are left, so fall back to it near the limit.
    const mustHalve = level + Math.ceil(Math.log2(size)) >= MAX_DEPTH - 2;
    let middle = -1;
    if (!mustHalve) {
      const best = bestSplit(start, end, centerBox, area(box));
      if (best) {
        middle = start;
        for (let i = start; i < end; i++) {
          if (binOf(order[i], best.axis, centerBox) <= best.bin) {
            [order[i], order[middle]] = [order[middle], order[i]];
            middle++;
          }
        }
      } else if (size <= MAX_LEAF) return;
    }
    if (middle <= start || middle >= end) {
      const extent = [0, 1, 2].map((k) => centerBox[k + 3] - centerBox[k]);
      const axis = extent.indexOf(Math.max(...extent));
      order.subarray(start, end).sort((a, b) => centers[a * 3 + axis] - centers[b * 3 + axis]);
      middle = (start + end) >> 1;
    }

    const left = nodeCount;
    nodeCount += 2;
    first[node] = left;
    count[node] = 0;
    split(left, start, middle, level + 1);
    split(left + 1, middle, end, level + 1);
  };

  const binOf = (prim: number, axis: number, range: number[]): number => {
    const width = range[axis + 3] - range[axis];
    return Math.min(
      BINS - 1,
      Math.floor(((centers[prim * 3 + axis] - range[axis]) / width) * BINS),
    );
  };

  /** The cheapest split, or null when keeping the objects together costs less. */
  const bestSplit = (start: number, end: number, range: number[], parentArea: number) => {
    let best: { axis: number; bin: number } | null = null;
    let bestCost = end - start <= MAX_LEAF ? (end - start - 1) * parentArea : Infinity;
    for (let axis = 0; axis < 3; axis++) {
      if (!(range[axis + 3] - range[axis] > 1e-9)) continue;
      const bins = Array.from({ length: BINS }, () => ({ box: emptyBox(), count: 0 }));
      for (let i = start; i < end; i++) {
        const bin = bins[binOf(order[i], axis, range)];
        grow(bin.box, prims, order[i] * 6);
        bin.count++;
      }
      const rightCost = new Array<number>(BINS).fill(0);
      let box = emptyBox();
      let total = 0;
      for (let b = BINS - 1; b > 0; b--) {
        grow(box, bins[b].box, 0);
        total += bins[b].count;
        rightCost[b - 1] = total ? total * area(box) : Infinity;
      }
      box = emptyBox();
      total = 0;
      for (let b = 0; b < BINS - 1; b++) {
        grow(box, bins[b].box, 0);
        total += bins[b].count;
        const cost = total ? total * area(box) + rightCost[b] : Infinity;
        if (cost < bestCost) {
          bestCost = cost;
          best = { axis, bin: b };
        }
      }
    }
    return best;
  };

  split(0, 0, n, 0);
  return { boxes, first, count, nodeCount, order, depth };
}
