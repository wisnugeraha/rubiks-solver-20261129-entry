// Rubik's Cube solver — a two-phase (Kociemba-style) solver written from scratch
// for make.fun's rubiks-cube-solver-01-run-20261129 bounty.
//
// One program answers a set of 10 scrambled cubes in a single run: it reads
// /input/<id>/cube.txt (a 54-letter facelet string, Kociemba order U,R,F,D,L,B)
// and writes /output/<id>/solution.txt (a move string, half-turn metric).
//
// Method: classic two-phase search. Phase 1 drives the cube into the subgroup
// <U, D, R2, F2, L2, B2> (all edges and corners oriented, the four middle-slice
// edges inside the slice). Phase 2 solves inside that subgroup. Both phases are
// iterative-deepening A* over small exact pruning tables built at start-up, and
// the search keeps going for shorter solutions until a fixed node budget is
// spent, so the answer is deterministic: node counts, never the clock, decide
// when the search stops. The search is repeated with each of the three face
// axes as the U/D axis (whole-cube rotations) and the shortest solution wins.
//
// Node 22, standard library only, no dependencies. Run: node main.ts
// (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override /input and /output).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model

export const FACES = 'URFDLB';

// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR.
const URF = 0; const UFL = 1; const ULB = 2; const UBR = 3;
const DFR = 4; const DLF = 5; const DBL = 6; const DRB = 7;
const UR = 0; const UF = 1; const UL = 2; const UB = 3;
const DR = 4; const DF = 5; const DL = 6; const DB = 7;
const FR = 8; const FL = 9; const BL = 10; const BR = 11;

// Facelet index of (face, position 1..9), 0-based: face f occupies 9*f..9*f+8.
const F = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;

// The three facelets of each corner position, in the order the corner's
// colours are listed (CORNER_COLOR below); the first listed facelet of each
// corner is on U or D. The two facelets of each edge position.
const CORNER_FACELET: number[][] = [
  [F('U', 9), F('R', 1), F('F', 3)], [F('U', 7), F('F', 1), F('L', 3)],
  [F('U', 1), F('L', 1), F('B', 3)], [F('U', 3), F('B', 1), F('R', 3)],
  [F('D', 3), F('F', 9), F('R', 7)], [F('D', 1), F('L', 9), F('F', 7)],
  [F('D', 7), F('B', 9), F('L', 7)], [F('D', 9), F('R', 9), F('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [F('U', 6), F('R', 2)], [F('U', 8), F('F', 2)], [F('U', 4), F('L', 2)], [F('U', 2), F('B', 2)],
  [F('D', 6), F('R', 8)], [F('D', 2), F('F', 8)], [F('D', 4), F('L', 8)], [F('D', 8), F('B', 8)],
  [F('F', 6), F('R', 4)], [F('F', 4), F('L', 6)], [F('B', 6), F('L', 4)], [F('B', 4), F('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six quarter-turns as cubie permutations. A turn is read as: the cubie
// now at position `to` came from position `cp[to]` (and likewise `ep`), and
// its orientation changed by `co[to]` / `eo[to]`. These are the cube's
// geometry: turning U cycles the four U corners and U edges, turning R cycles
// the four R corners and R edges, and so on.
const BASIC: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

/** A cube in cubie form: corner permutation/orientation, edge permutation/orientation. */
export class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor(o?: { cp: number[]; co: number[]; ep: number[]; eo: number[] }) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cube { return new Cube(this); }

  /** Applies one quarter turn of the face `face` (0..5) to this cube. */
  turnFace(face: number): Cube {
    const m = BASIC[face];
    const cp = new Array<number>(8);
    const co = new Array<number>(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    const ep = new Array<number>(12);
    const eo = new Array<number>(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.cp = cp; this.co = co; this.ep = ep; this.eo = eo;
    return this;
  }

  /** Applies move `m` (face * 3 + power; power 0 quarter, 1 half, 2 counter-quarter). */
  turn(m: number): Cube {
    const times = (m % 3) + 1;
    for (let k = 0; k < times; k++) this.turnFace((m / 3) | 0);
    return this;
  }

  apply(moves: number[]): Cube {
    for (const m of moves) this.turn(m);
    return this;
  }

  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }

  /** The 54-letter facelet string of this cube. */
  toFacelets(): string {
    const out = new Array<string>(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++)
      for (let n = 0; n < 3; n++)
        out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++)
      for (let n = 0; n < 2; n++)
        out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }

  /** The cube a facelet string names, or null when it names no reachable cube. */
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex(
        (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
      );
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

/** The name of move number m: U, U2, U', R, ... */
export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

/** A move string (moves separated by white space) as move numbers, or null when a token is no move. */
export function parseMoves(text: string): number[] | null {
  const out: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// ---------------------------------------------------------------- coordinates

const FACT: number[] = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const CNK = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return Math.round(s);
};

/**
 * Colexicographic rank of a sorted k-subset of {0..n-1}: rank = sum C(p_i, i+1).
 * Bijective onto 0..C(n,k)-1.
 */
function combRank(positions: number[]): number {
  let r = 0;
  for (let i = 0; i < positions.length; i++) r += CNK(positions[i], i + 1);
  return r;
}

/** Inverse of combRank: the sorted k-subset of {0..n-1} with the given rank. */
function combUnrank(rank: number, k: number, n: number): number[] {
  const out = new Array<number>(k);
  let r = rank;
  for (let i = k - 1; i >= 0; i--) {
    let p = i;
    while (CNK(p + 1, i + 1) <= r) p++;
    out[i] = p;
    r -= CNK(p, i + 1);
  }
  return out;
}

/** Lehmer-code rank of an ordering of k distinct values (0..k!-1). */
function permRank(values: number[]): number {
  const k = values.length;
  let r = 0;
  for (let i = 0; i < k; i++) {
    let smaller = 0;
    for (let j = i + 1; j < k; j++) if (values[j] < values[i]) smaller++;
    r += smaller * FACT[k - 1 - i];
  }
  return r;
}

/** Inverse of permRank: the ordering of 0..k-1 with the given rank. */
function permUnrank(rank: number, k: number): number[] {
  const pool: number[] = [];
  for (let i = 0; i < k; i++) pool.push(i);
  const out = new Array<number>(k);
  let r = rank;
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const q = (r / f) | 0;
    r -= q * f;
    out[i] = pool.splice(q, 1)[0];
  }
  return out;
}

// Coordinate sizes.
const N_TWIST = 2187; // 3^7
const N_FLIP = 2048; // 2^11
const N_SLICE = 495; // C(12,4)
const N_FRTOBR = 11880; // C(12,4) * 4!
const N_URFTODLF = 20160; // C(8,6) * 6!
const N_URTODF = 20160; // C(8,6) * 6! (read on phase-2 states: the six edges sit in the eight U/D slots)
const N_URTOUL = 1320; // C(12,3) * 3!
const N_UBTODF = 1320; // C(12,3) * 3!
const N_SLICE24 = 24; // 4!

/** Corner twist: base-3 number of co[0..6] (co[7] is forced by the sum). */
function twistGet(c: Cube): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}
function twistSet(c: Cube, v: number): void {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const ori = v % 3;
    v = (v / 3) | 0;
    c.co[i] = ori;
    parity += ori;
  }
  c.co[7] = (3 - (parity % 3)) % 3;
}

/** Edge flip: base-2 number of eo[0..10] (eo[11] is forced by the parity). */
function flipGet(c: Cube): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}
function flipSet(c: Cube, v: number): void {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const ori = v % 2;
    v = (v / 2) | 0;
    c.eo[i] = ori;
    parity += ori;
  }
  c.eo[11] = (2 - (parity % 2)) % 2;
}

/**
 * Positions and order of a chosen set of cubies inside a permutation array.
 * `values` are the cubie numbers that belong to the coordinate; the rest are
 * filler. Returns [combination rank, permutation rank].
 */
function subsetCoord(perm: number[], values: number[]): [number, number] {
  const positions: number[] = [];
  const order: number[] = [];
  for (let i = 0; i < perm.length; i++) {
    const k = values.indexOf(perm[i]);
    if (k >= 0) {
      positions.push(i);
      order.push(k);
    }
  }
  return [combRank(positions), permRank(order)];
}

/** Writes a subset coordinate back: the chosen cubies go to the ranked slots. */
function subsetSet(perm: number[], values: number[], index: number, slots: number): void {
  const k = values.length;
  const b = index % FACT[k];
  const a = (index / FACT[k]) | 0;
  const positions = combUnrank(a, k, slots);
  const order = permUnrank(b, k);
  // Slots outside the coordinate stay -1: the coordinate says nothing about
  // them, and the merge table below relies on that to spot a clash.
  for (let i = 0; i < perm.length; i++) perm[i] = -1;
  for (let i = 0; i < k; i++) perm[positions[i]] = values[order[i]];
}

/**
 * FR, FL, BL, BR edges: where they sit and in what order (slice * 24 + perm).
 * The combination rank counts from the far end of the edge list, so the
 * solved cube — the four slice edges in the last four slots — has rank 0:
 * with positions p0 < p1 < p2 < p3, rank = C(11-p3,1) + C(11-p2,2) +
 * C(11-p1,3) + C(11-p0,4), the colexicographic rank of the mirrored set.
 */
function frToBrGet(c: Cube): number {
  const [a, b] = subsetCoordFromEnd(c.ep, [FR, FL, BL, BR]);
  return a * 24 + b;
}
function frToBrSet(c: Cube, v: number): void {
  subsetSetFromEnd(c.ep, [FR, FL, BL, BR], v, 12);
}

/**
 * Like subsetCoord, but the combination rank is taken from the far end, so a
 * set sitting in the last k slots ranks 0.
 */
function subsetCoordFromEnd(perm: number[], values: number[]): [number, number] {
  const positions: number[] = [];
  const order: number[] = [];
  for (let i = 0; i < perm.length; i++) {
    const k = values.indexOf(perm[i]);
    if (k >= 0) {
      positions.push(i);
      order.push(k);
    }
  }
  const n = perm.length;
  const mirrored = positions.map((p) => n - 1 - p).reverse();
  return [combRank(mirrored), permRank(order)];
}

/** Inverse of subsetCoordFromEnd. */
function subsetSetFromEnd(perm: number[], values: number[], index: number, slots: number): void {
  const k = values.length;
  const b = index % FACT[k];
  const a = (index / FACT[k]) | 0;
  const mirrored = combUnrank(a, k, slots);
  const positions = mirrored.map((q) => slots - 1 - q).reverse();
  const order = permUnrank(b, k);
  // Slots outside the coordinate stay -1 (see subsetSet).
  for (let i = 0; i < perm.length; i++) perm[i] = -1;
  for (let i = 0; i < k; i++) perm[positions[i]] = values[order[i]];
}

/** Corners URF..DLF: where they sit and in what order. */
function urfToDlfGet(c: Cube): number {
  const [a, b] = subsetCoord(c.cp, [URF, UFL, ULB, UBR, DFR, DLF]);
  return a * FACT[6] + b;
}
function urfToDlfSet(c: Cube, v: number): void {
  subsetSet(c.cp, [URF, UFL, ULB, UBR, DFR, DLF], v, 8);
}

/** Edges UR..DF: where they sit and in what order (phase-2 states only). */
function urToDfGet(c: Cube): number {
  const [a, b] = subsetCoord(c.ep, [UR, UF, UL, UB, DR, DF]);
  return a * FACT[6] + b;
}
function urToDfSet(c: Cube, v: number): void {
  subsetSet(c.ep, [UR, UF, UL, UB, DR, DF], v, 12);
}

/** Edges UR, UF, UL: where they sit and in what order. */
function urToUlGet(c: Cube): number {
  const [a, b] = subsetCoord(c.ep, [UR, UF, UL]);
  return a * FACT[3] + b;
}
function urToUlSet(c: Cube, v: number): void {
  subsetSet(c.ep, [UR, UF, UL], v, 12);
}

/** Edges UB, DR, DF: where they sit and in what order. */
function ubToDfGet(c: Cube): number {
  const [a, b] = subsetCoord(c.ep, [UB, DR, DF]);
  return a * FACT[3] + b;
}
function ubToDfSet(c: Cube, v: number): void {
  subsetSet(c.ep, [UB, DR, DF], v, 12);
}

/** Parity (0 even, 1 odd) of the corner permutation. */
function cornerParity(c: Cube): number {
  let s = 0;
  for (let i = 7; i >= 1; i--)
    for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

/**
 * Merges the URtoUL and UBtoDF coordinates of a phase-2 state into its
 * URtoDF coordinate. In phase 2 the six edges sit in the eight U/D slots, so
 * both inputs are below 336 and the merge table below covers them.
 */
function mergeUrToDf(urToUl: number, ubToDf: number): number {
  return MERGE[urToUl * 336 + ubToDf];
}
let MERGE: Int32Array = new Int32Array(0);

// ---------------------------------------------------------------- tables

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/**
 * The moves allowed after a move of face `last` (6 = none yet): never the
 * same face twice running, and opposite faces only in the order U before D,
 * R before L, F before B (the two orders reach the same cubes).
 */
const NEXT1: Int8Array[] = [];
const NEXT2: Int8Array[] = [];
for (let last = 0; last < 7; last++) {
  const n1: number[] = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) n1.push(face * 3 + p);
    }
  }
  NEXT1.push(Int8Array.from(n1));
  NEXT2.push(Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));
}

// Parity change of a move: a quarter turn of any face is a 4-cycle of the
// corners, an odd permutation, so it flips the corner parity; a half turn is
// two swaps, even, so it leaves the parity alone.
const PARITY_MOVE: number[][] = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

type Tables = {
  twist: Int32Array;
  flip: Int32Array;
  frToBr: Int32Array;
  urfToDlf: Int32Array;
  urToDf: Int32Array;
  urToUl: Int32Array;
  ubToDf: Int32Array;
  sliceMove: Int32Array; // new slice (0..494) of a slice coordinate after a move
  slice24Move: Int32Array; // new slice permutation (0..23) of a phase-2 state after a move
  sliceFlip: Uint8Array; // [flip * 495 + slice]
  sliceTwist: Uint8Array; // [twist * 495 + slice]
  sliceUrfToDlfParity: Uint8Array; // [(urf * 24 + slice24) * 2 + parity]
  sliceUrToDfParity: Uint8Array; // [(urd * 24 + slice24) * 2 + parity]
};
let T: Tables | null = null;

/**
 * A move table: table[i * 18 + m] is the coordinate after move m of the cube
 * whose coordinate is i. Built by setting a cube to i, turning it, reading
 * the coordinate back.
 */
function moveTable(
  get: (c: Cube) => number,
  set: (c: Cube, v: number) => void,
  size: number,
): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  for (let i = 0; i < size; i++) {
    set(cube, i);
    for (let face = 0; face < 6; face++) {
      for (let p = 0; p < 3; p++) {
        cube.turnFace(face);
        table[i * 18 + face * 3 + p] = get(cube);
      }
      cube.turnFace(face);
    }
  }
  return table;
}

/** Breadth-first distances from 0 over `moves`, via `next(i, m)`. */
function pruningTable(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i] + 1;
    for (const m of moves) {
      const j = next(i, m);
      if (table[j] === 255) {
        table[j] = d;
        queue[tail++] = j;
      }
    }
  }
  return table;
}

/** Builds every table once. */
export function initTables(): Tables {
  if (T !== null) return T;
  const twist = moveTable(twistGet, twistSet, N_TWIST);
  const flip = moveTable(flipGet, flipSet, N_FLIP);
  const frToBr = moveTable(frToBrGet, frToBrSet, N_FRTOBR);
  const urfToDlf = moveTable(urfToDlfGet, urfToDlfSet, N_URFTODLF);
  const urToDf = moveTable(urToDfGet, urToDfSet, N_URTODF);
  const urToUl = moveTable(urToUlGet, urToUlSet, N_URTOUL);
  const ubToDf = moveTable(ubToDfGet, ubToDfSet, N_UBTODF);

  // The merge table: URtoDF of a phase-2 state from its URtoUL and UBtoDF.
  MERGE = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      urToUlSet(a, x);
      ubToDfSet(b, y);
      let bad = false;
      for (let i = 0; i < 12; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      MERGE[x * 336 + y] = bad ? -1 : urToDfGet(b);
    }
  }

  // Slice-only transitions: the slice after a move depends only on the slice
  // before it, so a representative with permutation 0 stands for the whole class.
  const sliceMove = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++)
    for (let m = 0; m < 18; m++)
      sliceMove[s * 18 + m] = (frToBr[s * 24 * 18 + m] / 24) | 0;
  // In phase 2 the slice edges sit in the slice slots, so their combination
  // rank is 0 and FRtoBR is just the permutation (0..23).
  const slice24Move = new Int32Array(N_SLICE24 * 18);
  for (let s = 0; s < N_SLICE24; s++)
    for (let m = 0; m < 18; m++)
      slice24Move[s * 18 + m] = frToBr[s * 18 + m] % 24;

  const allMoves = Array.from({ length: 18 }, (_, m) => m);
  const sliceFlip = pruningTable(N_FLIP * N_SLICE, allMoves, (i, m) => {
    const slice = i % N_SLICE;
    const fl = (i / N_SLICE) | 0;
    return flip[fl * 18 + m] * N_SLICE + sliceMove[slice * 18 + m];
  });
  const sliceTwist = pruningTable(N_TWIST * N_SLICE, allMoves, (i, m) => {
    const slice = i % N_SLICE;
    const tw = (i / N_SLICE) | 0;
    return twist[tw * 18 + m] * N_SLICE + sliceMove[slice * 18 + m];
  });
  const sliceUrfToDlfParity = pruningTable(N_URFTODLF * N_SLICE24 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE24;
    const c = (i / 2 / N_SLICE24) | 0;
    return (urfToDlf[c * 18 + m] * N_SLICE24 + slice24Move[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  const sliceUrToDfParity = pruningTable(N_URTODF * N_SLICE24 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE24;
    const c = (i / 2 / N_SLICE24) | 0;
    return (urToDf[c * 18 + m] * N_SLICE24 + slice24Move[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });

  T = { twist, flip, frToBr, urfToDlf, urToDf, urToUl, ubToDf, sliceMove, slice24Move, sliceFlip, sliceTwist, sliceUrfToDlfParity, sliceUrToDfParity };
  return T;
}

// ---------------------------------------------------------------- the search

/** Nodes spent per cube on one axis before the search moves on. */
const NODES_PER_AXIS = 8000000;
/** Stop searching a cube once a solution this short is found. */
const GOOD_ENOUGH = 16;
/** Longest solution the search will accept (the baseline answers 21-22). */
const MAX_LEN = 22;

/**
 * Debug helper: checks every coordinate round-trips through set/get, and
 * that every move table agrees with turning a real cube. Returns failures.
 */
export function selfTest(tables: Tables): string[] {
  const failures: string[] = [];
  const coords: { name: string; get: (c: Cube) => number; set: (c: Cube, v: number) => void; size: number; table: Int32Array }[] = [
    { name: 'twist', get: twistGet, set: twistSet, size: N_TWIST, table: tables.twist },
    { name: 'flip', get: flipGet, set: flipSet, size: N_FLIP, table: tables.flip },
    { name: 'frToBr', get: frToBrGet, set: frToBrSet, size: N_FRTOBR, table: tables.frToBr },
    { name: 'urfToDlf', get: urfToDlfGet, set: urfToDlfSet, size: N_URFTODLF, table: tables.urfToDlf },
    { name: 'urToDf', get: urToDfGet, set: urToDfSet, size: N_URTODF, table: tables.urToDf },
    { name: 'urToUl', get: urToUlGet, set: urToUlSet, size: N_URTOUL, table: tables.urToUl },
    { name: 'ubToDf', get: ubToDfGet, set: ubToDfSet, size: N_UBTODF, table: tables.ubToDf },
  ];
  const c = new Cube();
  for (const coord of coords) {
    for (let i = 0; i < coord.size; i++) {
      coord.set(c, i);
      if (coord.get(c) !== i) {
        failures.push(`${coord.name}: set/get round-trip fails at ${i} (got ${coord.get(c)})`);
        break;
      }
    }
  }
  // Move tables vs the cubie model, on random cubes. (urToDf's table covers
  // phase-2 states only, so it is checked on G1 scrambles instead.)
  let seed = 987654321;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const G1MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
  for (let t = 0; t < 300 && failures.length === 0; t++) {
    const cube = new Cube();
    const n = (rnd() * 20) | 0;
    for (let i = 0; i < n; i++) cube.turn((((rnd() * 6) | 0) * 3 + ((rnd() * 3) | 0)));
    const m = ((rnd() * 6) | 0) * 3 + ((rnd() * 3) | 0);
    const moved = cube.clone().turn(m);
    for (const coord of coords) {
      if (coord.name === 'urToDf') continue;
      const want = coord.get(moved);
      const got = coord.table[coord.get(cube) * 18 + m];
      if (want !== got) {
        failures.push(`${coord.name}: move table disagrees at cube ${t} move ${m} (table ${got}, model ${want})`);
        break;
      }
    }
  }
  for (let t = 0; t < 300 && failures.length === 0; t++) {
    const cube = new Cube();
    const n = (rnd() * 20) | 0;
    for (let i = 0; i < n; i++) cube.turn(G1MOVES[(rnd() * G1MOVES.length) | 0]);
    const m = G1MOVES[(rnd() * G1MOVES.length) | 0];
    const moved = cube.clone().turn(m);
    const coord = coords[4]; // urToDf
    const want = coord.get(moved);
    const got = coord.table[coord.get(cube) * 18 + m];
    if (want !== got) failures.push(`urToDf: move table disagrees at G1 cube ${t} move ${m} (table ${got}, model ${want})`);
  }
  // Pruning tables: every entry must be filled (no 255 left).
  const prunes: { name: string; table: Uint8Array }[] = [
    { name: 'sliceFlip', table: tables.sliceFlip },
    { name: 'sliceTwist', table: tables.sliceTwist },
    { name: 'sliceUrfToDlfParity', table: tables.sliceUrfToDlfParity },
    { name: 'sliceUrToDfParity', table: tables.sliceUrToDfParity },
  ];
  for (const p of prunes) {
    let missing = 0;
    let max = 0;
    for (let i = 0; i < p.table.length; i++) {
      if (p.table[i] === 255) missing++;
      else if (p.table[i] > max) max = p.table[i];
    }
    if (missing > 0) failures.push(`${p.name}: ${missing} unfilled entries`);
    else console.log(`  ${p.name}: filled, max depth ${max}`);
  }
  return failures;
}

/** Debug helper: the initial coordinates of a cube and its phase distances. */
export function debugCoords(cube: Cube, tables: Tables): Record<string, number> {
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const frToBr0 = frToBrGet(cube);
  const slice0 = (frToBr0 / 24) | 0;
  const urfToDlf0 = urfToDlfGet(cube);
  const urToUl0 = urToUlGet(cube);
  const ubToDf0 = ubToDfGet(cube);
  const parity0 = cornerParity(cube);
  const urToDf0 = mergeUrToDf(urToUl0, ubToDf0);
  return {
    flip0, twist0, frToBr0, slice0, urfToDlf0, urToUl0, ubToDf0, parity0, urToDf0,
    dist1: Math.max(tables.sliceFlip[flip0 * N_SLICE + slice0], tables.sliceTwist[twist0 * N_SLICE + slice0]),
    sliceFlip00: tables.sliceFlip[0],
    sliceTwist00: tables.sliceTwist[0],
    sliceFlipSolved: tables.sliceFlip[flip0 * N_SLICE + slice0],
    sliceTwistSolved: tables.sliceTwist[twist0 * N_SLICE + slice0],
  };
}

/**
 * The shortest solution of `cube` the search finds within `nodeBudget`
 * nodes, or null when none fits MAX_LEN moves. Deterministic: the budget is
 * counted in search nodes, never in wall-clock time.
 */
export function solveAxis(cube: Cube, tables: Tables, nodeBudget: number): number[] | null {
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const frToBr0 = frToBrGet(cube);
  const slice0 = (frToBr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urfToDlf0 = urfToDlfGet(cube);
  const urToUl0 = urToUlGet(cube);
  const ubToDf0 = ubToDfGet(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = MAX_LEN + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip: number, twist: number, slice: number): number =>
    Math.max(tables.sliceFlip[flip * N_SLICE + slice], tables.sliceTwist[twist * N_SLICE + slice]);
  const dist2 = (urToDf: number, urfToDlf: number, slice24: number, parity: number): number =>
    Math.max(
      tables.sliceUrToDfParity[(urToDf * N_SLICE24 + slice24) * 2 + parity],
      tables.sliceUrfToDlfParity[(urfToDlf * N_SLICE24 + slice24) * 2 + parity],
    );

  function phase2(depth: number, togo: number, urToDf: number, urfToDlf: number, frToBr: number, parity: number, last: number): boolean {
    if (++spent > nodeBudget) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(urToDf, urfToDlf, frToBr % 24, parity) === 0;
    if (dist2(urToDf, urfToDlf, frToBr % 24, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          tables.urToDf[urToDf * 18 + m],
          tables.urfToDlf[urfToDlf * 18 + m],
          tables.frToBr[frToBr * 18 + m],
          PARITY_MOVE[parity][m],
          (m / 3) | 0,
        )
      ) {
        return true;
      }
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let urfToDlf = urfToDlf0;
    let frToBr = frToBr0;
    let parity = parity0;
    let urToUl = urToUl0;
    let ubToDf = ubToDf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urfToDlf = tables.urfToDlf[urfToDlf * 18 + m];
      frToBr = tables.frToBr[frToBr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urToUl = tables.urToUl[urToUl * 18 + m];
      ubToDf = tables.ubToDf[ubToDf * 18 + m];
    }
    const urToDf = mergeUrToDf(urToUl, ubToDf);
    if (urToDf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urToDf, urfToDlf, frToBr % 24, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urToDf, urfToDlf, frToBr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > nodeBudget) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1,
        togo - 1,
        tables.flip[flip * 18 + m],
        tables.twist[twist * 18 + m],
        tables.sliceMove[slice * 18 + m],
        (m / 3) | 0,
      );
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) {
    phase1(0, d1, flip0, twist0, slice0, 6);
  }
  return best;
}

// ---------------------------------------------------------------- whole-cube rotations

// 3D coordinates of each facelet (x right, y up, z out towards the viewer of
// the F face), derived from the net: U's bottom row borders F, D's top row
// borders F, and each side face's first column borders the face on its left
// as seen from outside. Verified against the corner/edge facelet tables.
const FACELET_XYZ: number[][] = (() => {
  const out: number[][] = [];
  for (let i = 0; i < 54; i++) {
    const face = (i / 9) | 0;
    const row = ((i % 9) / 3) | 0;
    const col = i % 3;
    if (face === 0) out.push([col - 1, 1, row - 1]); // U
    else if (face === 1) out.push([1, 1 - row, 1 - col]); // R
    else if (face === 2) out.push([col - 1, 1 - row, 1]); // F
    else if (face === 3) out.push([col - 1, -1, 1 - row]); // D
    else if (face === 4) out.push([-1, 1 - row, col - 1]); // L
    else out.push([1 - col, 1 - row, -1]); // B
  }
  return out;
})();
const FACE_NORMAL: number[][] = [
  [0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1],
];
const key3 = (v: number[]): string => v[0] + ',' + v[1] + ',' + v[2];
const FACELET_BY_XYZ_NORMAL: Map<string, number> = (() => {
  // A position alone does not name a facelet: a corner position holds three
  // (one per face), so the key is the position plus the face normal.
  const map = new Map<string, number>();
  for (let i = 0; i < 54; i++) map.set(key3(FACELET_XYZ[i]) + '|' + key3(FACE_NORMAL[(i / 9) | 0]), i);
  return map;
})();

/** A rotation as a 3x3 matrix (rows): new coordinates = M times old coordinates. */
type Matrix = number[][];

/**
 * For a rotation matrix, the facelet permutation (facelet i moves to position
 * perm[i]) and the face-letter map (a sticker of the old face now belongs to
 * the new face). A rotation preserves clockwise, so a move keeps its power.
 */
function rotationMaps(m: Matrix): { perm: number[]; letter: string[] } {
  const perm = new Array<number>(54);
  const letter: string[] = new Array<string>(6);
  for (let i = 0; i < 54; i++) {
    const p = FACELET_XYZ[i];
    const n = FACE_NORMAL[(i / 9) | 0];
    const q = [
      m[0][0] * p[0] + m[0][1] * p[1] + m[0][2] * p[2],
      m[1][0] * p[0] + m[1][1] * p[1] + m[1][2] * p[2],
      m[2][0] * p[0] + m[2][1] * p[1] + m[2][2] * p[2],
    ];
    const qn = [
      m[0][0] * n[0] + m[0][1] * n[1] + m[0][2] * n[2],
      m[1][0] * n[0] + m[1][1] * n[1] + m[1][2] * n[2],
      m[2][0] * n[0] + m[2][1] * n[1] + m[2][2] * n[2],
    ];
    perm[i] = FACELET_BY_XYZ_NORMAL.get(key3(q) + '|' + key3(qn)) as number;
  }
  for (let f = 0; f < 6; f++) {
    const n = FACE_NORMAL[f];
    const q = [
      m[0][0] * n[0] + m[0][1] * n[1] + m[0][2] * n[2],
      m[1][0] * n[0] + m[1][1] * n[1] + m[1][2] * n[2],
      m[2][0] * n[0] + m[2][1] * n[1] + m[2][2] * n[2],
    ];
    const nf = FACE_NORMAL.findIndex((v) => v[0] === q[0] && v[1] === q[1] && v[2] === q[2]);
    letter[f] = FACES[nf];
  }
  return { perm, letter };
}

/** The facelet string of the cube after the rotation. */
function rotateFacelets(s: string, maps: { perm: number[]; letter: string[] }): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 54; i++) out[maps.perm[i]] = maps.letter[FACES.indexOf(s[i])];
  return out.join('');
}

/** A move of the rotated cube, back in the original cube's faces (same power). */
function unrotateMove(m: number, maps: { perm: number[]; letter: string[] }): number {
  // The rotated move's face letter maps back through the inverse letter map.
  const faceLetter = FACES[(m / 3) | 0];
  const origFace = maps.letter.indexOf(faceLetter);
  return origFace * 3 + (m % 3);
}

// The three axes: keep U/D, or bring R/L, or F/B, up to U/D.
const AXES: Matrix[] = [
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
];

/**
 * Solves one cube: tries each axis in turn with a node budget, keeps the
 * shortest solution. Falls back to a long search on the U/D axis when nothing
 * was found at all.
 */
export function solveCube(cube: Cube, tables: Tables): number[] {
  const facelets = cube.toFacelets();
  let best: number[] | null = null;
  for (const axis of AXES) {
    const maps = rotationMaps(axis);
    const rotated = Cube.fromFacelets(rotateFacelets(facelets, maps));
    if (rotated === null) continue;
    const moves = solveAxis(rotated, tables, NODES_PER_AXIS);
    if (moves !== null) {
      const orig = moves.map((m) => unrotateMove(m, maps));
      if (best === null || orig.length < best.length) best = orig;
      if (best.length <= GOOD_ENOUGH) break;
    }
  }
  if (best === null) {
    const moves = solveAxis(cube, tables, NODES_PER_AXIS * 5);
    if (moves !== null) best = moves;
  }
  return best ?? [];
}

// ---------------------------------------------------------------- driver

function main(): void {
  const tables = initTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const moves = solveCube(cube, tables);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('main.ts')) {
  main();
}
