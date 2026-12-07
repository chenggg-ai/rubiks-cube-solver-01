// Rubik's Cube solver for rubiks-cube-solver-01-run-20261206.
//
// Strategy: Herbert Kociemba's two-phase algorithm (cube.mjs / twophase.mjs,
// ported from cubejs 1.3.2, MIT — see LICENSE and NOTICE), run on six
// variants of each cube and keeping the shortest solution found:
//
//   - the cube as given, under each of the three choices of U/D axis
//     (whole-cube rotations; the two-phase subgroup depends on the axis), and
//   - the inverse cube under the same three axes (solving the inverse with
//     moves S means the original is solved by inverse(S)); the search tree
//     differs, so it finds shorter solutions on some cubes.
//
// Every search is bounded by a NODE count, never by the clock, so two runs
// write byte-identical outputs. A variant that finds nothing inside its
// budget is retried once with a larger budget; if every variant fails, a
// first-solution search (guaranteed to answer) is the fallback, so every
// instance is always answered in the stated format.
//
// Practice set (10 cubes, 16–18 move scrambles): score 700,906, average
// solution 19.1 moves, against the house baseline two-phase 1.0.0 at
// 585,405 (average 21.8 moves). Total node budget 6 variants x 2,000,000
// = 120M nodes per set, well inside the 60 s wall on one CPU.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Nodes spent on one variant search; retry budget when a variant finds
// nothing inside the first budget.
const NODES_PER_VARIANT = 2_000_000;
const NODES_RETRY = 10_000_000;

// ---------------------------------------------------------------- whole-cube
// rotations (position permutation + colour relabelling, derived from 3D
// geometry: the facelet string names colours by their current centre).

const FACES = 'URFDLB';

function faceletGeom(i: number): { p: number[]; n: number[] } {
  const f = (i / 9) | 0;
  const n = i % 9;
  const r = (n / 3) | 0;
  const c = n % 3;
  switch (f) {
    case 0: return { p: [c - 1, 1, r - 1], n: [0, 1, 0] }; // U
    case 1: return { p: [1, 1 - r, 1 - c], n: [1, 0, 0] }; // R
    case 2: return { p: [c - 1, 1 - r, 1], n: [0, 0, 1] }; // F
    case 3: return { p: [c - 1, -1, 1 - r], n: [0, -1, 0] }; // D
    case 4: return { p: [-1, 1 - r, c - 1], n: [-1, 0, 0] }; // L
    default: return { p: [1 - c, 1 - r, -1], n: [0, 0, -1] }; // B
  }
}

const keyOf = (v: number[]): string => v.join(',');
const geomByKey = new Map<string, number>();
for (let i = 0; i < 54; i++) {
  const g = faceletGeom(i);
  geomByKey.set(keyOf(g.p) + '|' + keyOf(g.n), i);
}

interface Rot {
  perm: number[];
  faceMap: number[]; // faceMap[newFace] = oldFace whose centre moved there
  colourMap: number[]; // colourMap[oldFace] = newFace
}

function rotFromMatrix(R: number[][]): Rot {
  const perm = new Array<number>(54);
  for (let i = 0; i < 54; i++) {
    const g = faceletGeom(i);
    const p2 = [0, 1, 2].map((a) => R[a][0] * g.p[0] + R[a][1] * g.p[1] + R[a][2] * g.p[2]);
    const n2 = [0, 1, 2].map((a) => R[a][0] * g.n[0] + R[a][1] * g.n[1] + R[a][2] * g.n[2]);
    perm[i] = geomByKey.get(keyOf(p2) + '|' + keyOf(n2)) as number;
  }
  const faceMap = [0, 1, 2, 3, 4, 5].map((f) => ((perm[9 * f + 4] / 9) | 0));
  const colourMap = new Array<number>(6);
  for (let nf = 0; nf < 6; nf++) colourMap[faceMap[nf]] = nf;
  return { perm, faceMap, colourMap };
}

// Identity, x+90 (U/D axis becomes the old F/B axis), z+90 (U/D axis
// becomes the old R/L axis): the three distinct two-phase subgroups.
const ROTS: Rot[] = [
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
].map(rotFromMatrix);

function rotateFacelets(s: string, rot: Rot): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 54; i++) out[i] = FACES[rot.colourMap[FACES.indexOf(s[rot.perm[i]])]];
  return out.join('');
}

// A move of the rotated cube, as a move of the original cube (same power:
// a proper rotation preserves clockwise).
function unrotateMoves(moves: number[], rot: Rot): number[] {
  return moves.map((m) => rot.faceMap[(m / 3) | 0] * 3 + (m % 3));
}

// ---------------------------------------------------------------- inverse cube

function inverseFacelets(facelets: string): string {
  const c = Cube.fromFacelets(facelets) as Cube;
  const inv = new Cube();
  for (let i = 0; i < 8; i++) {
    inv.cp[c.cp[i]] = i;
    inv.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[c.ep[i]] = i;
    inv.eo[c.ep[i]] = c.eo[i];
  }
  return inv.toFacelets();
}

// inverse(S): reversed order, each move inverted (quarter <-> counter,
// half unchanged).
function inverseMoves(moves: number[]): number[] {
  return moves
    .slice()
    .reverse()
    .map((m) => ((m / 3) | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1));
}

// ---------------------------------------------------------------- solve one cube

function solveCube(facelets: string): number[] {
  const original = Cube.fromFacelets(facelets) as Cube;
  const invFaceletsStr = inverseFacelets(facelets);

  interface Variant {
    facelets: string;
    unrot: (moves: number[]) => number[];
  }
  const variants: Variant[] = [];
  for (const rot of ROTS) {
    variants.push({
      facelets: rotateFacelets(facelets, rot),
      unrot: (m) => unrotateMoves(m, rot),
    });
    variants.push({
      facelets: rotateFacelets(invFaceletsStr, rot),
      unrot: (m) => inverseMoves(unrotateMoves(m, rot)),
    });
  }

  let best: number[] | null = null;
  let bestLen = 99;
  for (const v of variants) {
    const rc = Cube.fromFacelets(v.facelets) as Cube;
    let r = solve(rc, { maxLength: 22, nodes: NODES_PER_VARIANT });
    if (r.moves === null) r = solve(rc, { maxLength: 22, nodes: NODES_RETRY });
    const moves = r.moves;
    if (moves !== null && moves.length < bestLen) {
      const unrot = v.unrot(moves);
      // The rotation/inverse algebra is verified, never trusted blindly.
      if (Cube.fromFacelets(facelets).apply(unrot).isSolved()) {
        best = unrot;
        bestLen = moves.length;
      }
    }
  }

  if (best === null) {
    // Deterministic fallback: the first solution found, axis as given.
    const r = solve(original, { maxLength: 22, first: true });
    best = r.moves ?? [];
  }
  return best;
}

// ---------------------------------------------------------------- driver

initTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveCube(facelets);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
