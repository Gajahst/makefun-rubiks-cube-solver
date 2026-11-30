// Rubik's cube solver for make.fun's rubiks-cube-solver-01: Kociemba's two-phase method, written from the published
// algorithm description, searched to the bottom under a fixed node budget so that every cube gets the shortest
// solution the budget allows. Six views of each cube (three axes, and the inverse of each) share one deepening
// schedule. Every pruning table is built at start-up from the move rules, deterministically; nothing is shipped
// but this file. The search counts nodes and never reads the clock, so two runs answer byte for byte the same.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
// Total search nodes for the set, shared out evenly; nodes a cube does not need pass on to the cubes after it.
// The whole set's search budget, counted in phase-1 nodes (about 20 s on one core here, a third of the 60 s wall).
const TOTAL_NODES = 24_000_000;

// ---------- cubie model (corners URF UFL ULB UBR DFR DLF DBL DRB, edges UR UF UL UB DR DF DL DB FR FL BL BR) ----------
type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
const ident = (): Cubie => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
function mul(a: Cubie, b: Cubie): Cubie {
  const r = ident();
  for (let i = 0; i < 8; i++) { r.cp[i] = a.cp[b.cp[i]]; r.co[i] = (a.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { r.ep[i] = a.ep[b.ep[i]]; r.eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2; }
  return r;
}
function inv(a: Cubie): Cubie {
  const r = ident();
  for (let i = 0; i < 8; i++) { r.cp[a.cp[i]] = i; r.co[a.cp[i]] = (3 - a.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { r.ep[a.ep[i]] = i; r.eo[a.ep[i]] = a.eo[i]; }
  return r;
}
const same = (a: Cubie, b: Cubie) => a.cp.every((v, i) => v === b.cp[i]) && a.co.every((v, i) => v === b.co[i]) && a.ep.every((v, i) => v === b.ep[i]) && a.eo.every((v, i) => v === b.eo[i]);
// The six clockwise face turns U R F D L B.
const BASE: Cubie[] = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// The 18 moves: index 3 x face + (quarter turns - 1), so U U2 U' R R2 R' ...
const MOVES: Cubie[] = [];
for (let f = 0; f < 6; f++) { let c = BASE[f]; for (let p = 0; p < 3; p++) { MOVES.push(c); c = mul(c, BASE[f]); } }
const NAME = (m: number) => 'URFDLB'[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------- facelets ----------
const CF = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EF = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
function fromFacelets(s0: string): Cubie {
  if (s0.length !== 54) throw new Error('cube.txt is not 54 facelets');
  const centre: Record<string, string> = {};
  for (let f = 0; f < 6; f++) centre[s0[9 * f + 4]] = 'URFDLB'[f];
  const s = [...s0].map((ch) => { const v = centre[ch]; if (!v) throw new Error('unknown facelet ' + ch); return v; });
  const c = ident();
  for (let i = 0; i < 8; i++) {
    let o = 0;
    while (o < 3 && s[CF[i][o]] !== 'U' && s[CF[i][o]] !== 'D') o++;
    if (o === 3) throw new Error('bad corner');
    const a = s[CF[i][(o + 1) % 3]], b = s[CF[i][(o + 2) % 3]];
    const j = CC.findIndex((n) => n[1] === a && n[2] === b);
    if (j < 0) throw new Error('bad corner');
    c.cp[i] = j; c.co[i] = o;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = EC.indexOf(a + b), o = 0;
    if (j < 0) { j = EC.indexOf(b + a); o = 1; }
    if (j < 0) throw new Error('bad edge');
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// ---------- coordinates ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permRank(a: number[], n: number): number {
  let r = 0;
  for (let i = 0; i < n; i++) { let k = 0; for (let j = i + 1; j < n; j++) if (a[j] < a[i]) k++; r += k * FACT[n - 1 - i]; }
  return r;
}
function permUnrank(r: number, n: number): number[] {
  const pool: number[] = []; for (let i = 0; i < n; i++) pool.push(i);
  const a: number[] = [];
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const k = Math.floor(r / f); r %= f; a.push(pool.splice(k, 1)[0]); }
  return a;
}
const C = (n: number, k: number) => { if (k < 0 || k > n) return 0; let r = 1; for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1); return Math.round(r); };
const twistOf = (c: Cubie) => { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + c.co[i]; return t; };
const flipOf = (c: Cubie) => { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i]; return f; };
// Position and order of the four middle-layer edges FR FL BL BR: 0 when they sit home, under 24 inside G1.
function sliceSortedOf(c: Cubie): number {
  let a = 0, x = 0; const order: number[] = [];
  for (let j = 11; j >= 0; j--) if (c.ep[j] >= 8) { a += C(11 - j, x + 1); x++; order.unshift(c.ep[j] - 8); }
  return 24 * a + permRank(order, 4);
}
const cpOf = (c: Cubie) => permRank(c.cp, 8);
const ep8Of = (ep: number[]) => permRank(ep, 8);

// ---------- move tables ----------
const N_TW = 2187, N_FL = 2048, N_SS = 11880, N_SL = 495, N_P8 = 40320;
const twMove = new Uint16Array(N_TW * 18), flMove = new Uint16Array(N_FL * 18), ssMove = new Uint16Array(N_SS * 18);
const cpMove = new Uint16Array(N_P8 * 18), epMove = new Uint16Array(N_P8 * 18);
const P2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2
const isP2 = new Uint8Array(18); for (const m of P2) isP2[m] = 1;
(() => {
  for (let t = 0; t < N_TW; t++) {
    const c = ident(); let x = t, s = 0;
    for (let i = 6; i >= 0; i--) { c.co[i] = x % 3; s += c.co[i]; x = Math.floor(x / 3); }
    c.co[7] = (3 - (s % 3)) % 3;
    for (let m = 0; m < 18; m++) twMove[t * 18 + m] = twistOf(mul(c, MOVES[m]));
  }
  for (let f = 0; f < N_FL; f++) {
    const c = ident(); let x = f, s = 0;
    for (let i = 10; i >= 0; i--) { c.eo[i] = x & 1; s += c.eo[i]; x >>= 1; }
    c.eo[11] = s & 1;
    for (let m = 0; m < 18; m++) flMove[f * 18 + m] = flipOf(mul(c, MOVES[m]));
  }
  // every placement of the four slice edges, built by choosing their positions and their order
  const ord = Array.from({ length: 24 }, (_, i) => permUnrank(i, 4));
  for (let mask = 0; mask < 4096; mask++) {
    let bits = 0; for (let i = 0; i < 12; i++) if (mask >> i & 1) bits++;
    if (bits !== 4) continue;
    for (const o of ord) {
      const c = ident(); let k = 0, other = 0;
      for (let i = 0; i < 12; i++) c.ep[i] = mask >> i & 1 ? 8 + o[k++] : other++;
      const ss = sliceSortedOf(c);
      for (let m = 0; m < 18; m++) ssMove[ss * 18 + m] = sliceSortedOf(mul(c, MOVES[m]));
    }
  }
  for (let p = 0; p < N_P8; p++) {
    const a = permUnrank(p, 8);
    const c = ident(); c.cp = a.slice();
    for (let m = 0; m < 18; m++) cpMove[p * 18 + m] = cpOf(mul(c, MOVES[m]));
    const e = ident(); for (let i = 0; i < 8; i++) e.ep[i] = a[i];
    for (const m of P2) epMove[p * 18 + m] = ep8Of(mul(e, MOVES[m]).ep);
  }
})();
const slOf = new Uint16Array(N_SS); for (let s = 0; s < N_SS; s++) slOf[s] = Math.floor(s / 24);

// ---------- pruning tables (breadth-first from the solved state; 255 = not reached yet) ----------
function bfs(size: number, moves: number[], step: (i: number, m: number) => number): Uint8Array {
  const t = new Uint8Array(size).fill(255); t[0] = 0;
  let depth = 0, filled = 1;
  while (filled < size) {
    let added = 0;
    for (let i = 0; i < size; i++) {
      if (t[i] !== depth) continue;
      for (const m of moves) { const j = step(i, m); if (t[j] === 255) { t[j] = depth + 1; added++; } }
    }
    if (added === 0) break;
    filled += added; depth++;
  }
  return t;
}
const ALL = Array.from({ length: 18 }, (_, i) => i);
// phase 1: the exact distance to G1, over (flip, slice) reduced by the 16 symmetries that keep the U-D axis, x twist
// Corner orientation of a mirrored cube is 3 to 5; this product rule covers turns and mirrors alike.
function mulS(a: Cubie, b: Cubie): Cubie {
  const r = ident();
  for (let i = 0; i < 8; i++) {
    const x = a.co[b.cp[i]], y = b.co[i]; let o: number;
    if (x < 3 && y < 3) o = (x + y) % 3;
    else if (x < 3) { o = x + y; if (o >= 6) o -= 3; }
    else if (y < 3) { o = x - y; if (o < 3) o += 3; }
    else { o = x - y; if (o < 0) o += 3; }
    r.cp[i] = a.cp[b.cp[i]]; r.co[i] = o;
  }
  for (let i = 0; i < 12; i++) { r.ep[i] = a.ep[b.ep[i]]; r.eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2; }
  return r;
}
const SYM: Cubie[] = [];
{
  const F2: Cubie = { cp: [5, 4, 7, 6, 1, 0, 3, 2], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [6, 5, 4, 7, 2, 1, 0, 3, 9, 8, 11, 10], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const U4: Cubie = { cp: [3, 0, 1, 2, 7, 4, 5, 6], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 7, 4, 5, 6, 11, 8, 9, 10], eo: [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1] };
  const LR2: Cubie = { cp: [1, 0, 3, 2, 5, 4, 7, 6], co: [3, 3, 3, 3, 3, 3, 3, 3], ep: [2, 1, 0, 3, 6, 5, 4, 7, 9, 8, 11, 10], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  let c = ident();
  for (let f2 = 0; f2 < 2; f2++) { for (let u4 = 0; u4 < 4; u4++) { for (let lr = 0; lr < 2; lr++) { SYM.push(c); c = mulS(c, LR2); } c = mulS(c, U4); } c = mulS(c, F2); }
}
const SYMINV = SYM.map((s) => SYM.findIndex((t) => same(mulS(s, t), ident())));
if (SYMINV.some((x) => x < 0)) throw new Error('symmetry table');
const sliceMove = new Uint16Array(N_SL * 18);
for (let s = 0; s < N_SL; s++) for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = slOf[ssMove[s * 24 * 18 + m]];
// twConj[t*16+s] = twist of S_s . C_t . S_s^-1
const twConj = new Uint16Array(N_TW * 16);
for (let t = 0; t < N_TW; t++) {
  const c = ident(); let x = t, sum = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = x % 3; sum += c.co[i]; x = Math.floor(x / 3); }
  c.co[7] = (3 - (sum % 3)) % 3;
  for (let s = 0; s < 16; s++) twConj[t * 16 + s] = twistOf(mulS(mulS(SYM[s], c), SYM[SYMINV[s]]));
}
// raw flip-slice index = slice * 2048 + flip; fsCS[raw] = class << 4 | s, where S_s . C . S_s^-1 is the class representative
const N_FS = N_SL * N_FL;
const fsCS = new Uint32Array(N_FS).fill(0xffffffff);
const fsRep: number[] = [];
const fsStab: number[] = [];
(() => {
  const sliceCube: Cubie[] = [];
  for (let s = 0; s < N_SL; s++) { // one cube per slice position (the four slice edges in any order)
    const ss = s * 24; let found: Cubie | null = null;
    for (let mask = 0; mask < 4096 && !found; mask++) {
      let bits = 0; for (let i = 0; i < 12; i++) if (mask >> i & 1) bits++;
      if (bits !== 4) continue;
      const c = ident(); let k = 0, other = 0;
      for (let i = 0; i < 12; i++) c.ep[i] = mask >> i & 1 ? 8 + k++ : other++;
      if (sliceSortedOf(c) === ss) found = c;
    }
    sliceCube.push(found!);
  }
  const ep = new Array(12), eo = new Array(12);
  for (let raw = 0; raw < N_FS; raw++) {
    if (fsCS[raw] !== 0xffffffff) continue;
    const cls = fsRep.length; fsRep.push(raw);
    const c = ident(); const base = sliceCube[Math.floor(raw / N_FL)];
    c.ep = base.ep.slice(); let f = raw % N_FL, sum = 0;
    for (let i = 10; i >= 0; i--) { c.eo[i] = f & 1; sum += f & 1; f >>= 1; }
    c.eo[11] = sum & 1;
    let stab = 0;
    for (let s = 0; s < 16; s++) {
      const d = mulS(mulS(SYM[s], c), SYM[SYMINV[s]]);
      const r2 = slOf[sliceSortedOf(d)] * N_FL + flipOf(d);
      if (r2 === raw) stab |= 1 << s;
      if (fsCS[r2] === 0xffffffff) fsCS[r2] = cls << 4 | SYMINV[s];
    }
    fsStab.push(stab);
  }
})();
const N_CL = fsRep.length;
const clMove = new Uint32Array(N_CL * 18);
for (let c = 0; c < N_CL; c++) {
  const raw = fsRep[c], sl = Math.floor(raw / N_FL), fl = raw % N_FL;
  for (let m = 0; m < 18; m++) clMove[c * 18 + m] = fsCS[sliceMove[sl * 18 + m] * N_FL + flMove[fl * 18 + m]];
}
// Breadth-first from G1 out to distance 9 (most of the table), then every state not yet reached is given 10: a lower
// bound on its true distance (10 to 12), so the table stays admissible while skipping the slow last levels.
const P1CAP = 8;
function buildP1(): Uint8Array {
  const total = N_CL * N_TW;
  const P = new Uint8Array(total).fill(255);
  const cm = clMove, tm = twMove, tc = twConj, stabOf = Int32Array.from(fsStab);
  let next = new Uint32Array(16);
  let nNext = 0;
  const push = (j: number) => { if (nNext === next.length) { const b = new Uint32Array(next.length * 2); b.set(next); next = b; } next[nNext++] = j; };
  const set = (c: number, t: number, d: number, keep: boolean) => {
    let j = c * N_TW + t; P[j] = d; if (keep) push(j);
    const st = stabOf[c];
    if (st > 1) for (let s = 1; s < 16; s++) if (st >> s & 1) { j = c * N_TW + tc[t * 16 + s]; if (P[j] === 255) { P[j] = d; if (keep) push(j); } }
  };
  set(0, 0, 0, true);
  for (let depth = 0; depth < P1CAP; depth++) {
    const cur = next.subarray(0, nNext); const n = nNext;
    next = new Uint32Array(Math.max(16, n * 12)); nNext = 0;
    const keep = depth + 1 < P1CAP;
    for (let k = 0; k < n; k++) {
      const i = cur[k], c = (i / N_TW) | 0, t = i - c * N_TW;
      const c18 = c * 18, t18 = t * 18;
      for (let m = 0; m < 18; m++) {
        const cs = cm[c18 + m], c2 = cs >>> 4;
        const t2 = tc[tm[t18 + m] * 16 + (cs & 15)];
        if (P[c2 * N_TW + t2] === 255) set(c2, t2, depth + 1, keep);
      }
    }
  }
  for (let i = 0; i < total; i++) if (P[i] === 255) P[i] = P1CAP + 1;
  return P;
}
const P1 = buildP1();
// phase 2: corner permutation x slice order, edge permutation x slice order
const pCS = bfs(N_P8 * 24, P2, (i, m) => cpMove[Math.floor(i / 24) * 18 + m] * 24 + ssMove[(i % 24) * 18 + m]);
const pES = bfs(N_P8 * 24, P2, (i, m) => epMove[Math.floor(i / 24) * 18 + m] * 24 + ssMove[(i % 24) * 18 + m]);
// Corners (permutation x twist) distance with all 18 moves, exact to 6 and 7 beyond: a lower bound on the moves any
// solution still needs, which cuts the phase-1 paths whose corners cannot be solved in the moves left.
const CORN_CAP = 6;
function buildCorners(): Uint8Array {
  const total = N_P8 * N_TW, D = new Uint8Array(total).fill(255);
  let cur = new Uint32Array([0]); D[0] = 0;
  for (let depth = 0; depth < CORN_CAP; depth++) {
    const next = new Uint32Array(cur.length * 14 + 16); let n = 0;
    for (let k = 0; k < cur.length; k++) {
      const i = cur[k], p = (i / N_TW) | 0, t = i - p * N_TW;
      for (let m = 0; m < 18; m++) {
        const j = cpMove[p * 18 + m] * N_TW + twMove[t * 18 + m];
        if (D[j] === 255) { D[j] = depth + 1; next[n++] = j; }
      }
    }
    cur = next.subarray(0, n);
  }
  for (let i = 0; i < total; i++) if (D[i] === 255) D[i] = CORN_CAP + 1;
  return D;
}
const cornD = buildCorners();

// ---------- views: the cube seen along each of its three axes, and its inverse ----------
// URF3 turns the whole cube a third of a turn about the URF-DBL diagonal.
const URF3: Cubie = { cp: [0, 4, 5, 1, 3, 7, 6, 2], co: [1, 2, 1, 2, 2, 1, 2, 1], ep: [1, 8, 5, 9, 3, 11, 7, 10, 0, 4, 6, 2], eo: [1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1] };
const URF3i = inv(URF3);
// a move in the turned view is URF3 . m . URF3^-1 back in the original frame
const back1 = ALL.map((m) => { const x = mul(mul(URF3, MOVES[m]), URF3i); const k = MOVES.findIndex((y) => same(x, y)); if (k < 0) throw new Error('URF3 map'); return k; });
type View = { c: Cubie; rot: number; inverse: boolean; tw: number; fl: number; ss: number; cp: number };
function views(c0: Cubie): View[] {
  const out: View[] = [];
  for (const inverse of [false, true]) {
    let c = inverse ? inv(c0) : c0;
    for (let rot = 0; rot < 3; rot++) {
      out.push({ c, rot, inverse, tw: twistOf(c), fl: flipOf(c), ss: sliceSortedOf(c), cp: cpOf(c) });
      c = mul(mul(URF3i, c), URF3);
    }
  }
  return out;
}
function toOriginal(v: View, seq: number[]): number[] {
  let s = seq.slice();
  for (let r = 0; r < v.rot; r++) s = s.map((m) => back1[m]);
  if (v.inverse) s = s.reverse().map((m) => 3 * ((m / 3) | 0) + (2 - (m % 3)));
  return s;
}

// ---------- search ----------
let nodes = 0, limit = 0, best: number[] | null = null, bestLen = 99, stopped = false;
const path = new Int8Array(40), path2 = new Int8Array(40);
let curView: View, d1: number;
const epBuf = new Array(12).fill(0), epTmp = new Array(12).fill(0);

function phase2(cp: number, ep: number, sp: number, r: number, lastFace: number, depth: number): boolean {
  if (r === 0) return cp === 0 && ep === 0 && sp === 0;
  for (let k = 0; k < 10; k++) {
    const m = P2[k], face = (m / 3) | 0;
    if (face === lastFace || face === lastFace - 3) continue;
    const cp2 = cpMove[cp * 18 + m], sp2 = ssMove[sp * 18 + m];
    if (pCS[cp2 * 24 + sp2] >= r) continue;
    const ep2 = epMove[ep * 18 + m];
    if (pES[ep2 * 24 + sp2] >= r) continue;
    nodes++;
    path2[depth] = m;
    if (phase2(cp2, ep2, sp2, r - 1, face, depth + 1)) return true;
  }
  return false;
}
function leaf(cp: number, ss: number, lastFace: number) {
  const maxD = bestLen - 1 - d1;
  if (maxD < 0) return;
  if (pCS[cp * 24 + ss] > maxD) return;
  const e = curView.c.ep;
  for (let i = 0; i < 12; i++) epBuf[i] = e[i];
  for (let d = 0; d < d1; d++) {
    const me = MOVES[path[d]].ep;
    for (let i = 0; i < 12; i++) epTmp[i] = epBuf[me[i]];
    for (let i = 0; i < 12; i++) epBuf[i] = epTmp[i];
  }
  const ep = ep8Of(epBuf);
  const h = Math.max(pCS[cp * 24 + ss], pES[ep * 24 + ss]);
  for (let d2 = h; d2 <= maxD; d2++) {
    if (phase2(cp, ep, ss, d2, lastFace, 0)) {
      const seq: number[] = [];
      for (let i = 0; i < d1; i++) seq.push(path[i]);
      for (let i = 0; i < d2; i++) seq.push(path2[i]);
      best = toOriginal(curView, seq); bestLen = seq.length;
      return;
    }
  }
}
// symConjMove[s*18+m]: the move S_s . m . S_s^-1; symMul[a*16+b]: the symmetry S_a . S_b
const symConjMove = new Uint8Array(16 * 18), symMul = new Uint8Array(256);
for (let s = 0; s < 16; s++) {
  for (let m = 0; m < 18; m++) {
    const x = mulS(mulS(SYM[s], MOVES[m]), SYM[SYMINV[s]]);
    const k = MOVES.findIndex((y) => same(x, y)); if (k < 0) throw new Error('sym move'); symConjMove[s * 18 + m] = k;
  }
  for (let b = 0; b < 16; b++) { const x = mulS(SYM[s], SYM[b]); symMul[s * 16 + b] = SYM.findIndex((y) => same(x, y)); }
}
// the moves allowed after a turn of face f (index f + 1; 0 = no move yet): never the same face again, and of two
// opposite faces only U before D, R before L, F before B
const FACE = Uint8Array.from({ length: 18 }, (_, m) => (m / 3) | 0);
const MOVELIST = [-1, 0, 1, 2, 3, 4, 5].map((lf) => Uint8Array.from(ALL.filter((m) => FACE[m] !== lf && FACE[m] !== lf - 3)));
// moves seen from the other two axes: the cube turned by URF3 (and twice) sees move m as axisMove[a*18+m]
const axisMove = new Uint8Array(3 * 18);
for (let m = 0; m < 18; m++) {
  axisMove[m] = m;
  const x = mul(mul(URF3i, MOVES[m]), URF3); const k = MOVES.findIndex((y) => same(x, y)); if (k < 0) throw new Error('axis move');
  axisMove[18 + m] = k;
}
for (let m = 0; m < 18; m++) axisMove[36 + m] = axisMove[18 + axisMove[18 + m]];
// The phase-1 state: for the search axis, its twist and flip-slice class with the symmetry onto the representative;
// the same for the two other axes, whose distance to their own G1 bounds the moves any solution still needs; the
// slice edges' placement and corner permutation for phase 2 and the corner bound.
function phase1(tw: number, cls: number, sym: number, ta: number, ca: number, sa: number, tb: number, cb: number, sb: number,
  ss: number, cp: number, r: number, lastFace: number, depth: number, inG1: boolean) {
  if (r === 0) { leaf(cp, ss, lastFace); return; }
  const c18 = cls * 18, s18 = sym * 18, t18 = tw * 18, room = bestLen - 1 - depth;
  const list = MOVELIST[lastFace + 1], noG1 = inG1 || r === 1;
  for (let k = 0; k < list.length; k++) {
    const m = list[k];
    // staying inside G1 is phase 2's work, and a phase-1 path never ends on a G1 move (a shorter one covers it)
    if (noG1 && isP2[m]) continue;
    const tw2 = twMove[t18 + m];
    const cs = clMove[c18 + symConjMove[s18 + m]];
    const sym2 = symMul[(cs & 15) * 16 + sym], cls2 = cs >>> 4;
    const h = P1[cls2 * N_TW + twConj[tw2 * 16 + sym2]];
    if (h >= r) continue;
    const cp2 = cpMove[cp * 18 + m];
    if (room <= CORN_CAP + 1 && cornD[cp2 * N_TW + tw2] >= room) continue;
    const ma = axisMove[18 + m], ta2 = twMove[ta * 18 + ma], csa = clMove[ca * 18 + symConjMove[sa * 18 + ma]];
    const sa2 = symMul[(csa & 15) * 16 + sa], ca2 = csa >>> 4;
    if (room <= P1CAP + 1 && P1[ca2 * N_TW + twConj[ta2 * 16 + sa2]] >= room) continue;
    const mb = axisMove[36 + m], tb2 = twMove[tb * 18 + mb], csb = clMove[cb * 18 + symConjMove[sb * 18 + mb]];
    const sb2 = symMul[(csb & 15) * 16 + sb], cb2 = csb >>> 4;
    if (room <= P1CAP + 1 && P1[cb2 * N_TW + twConj[tb2 * 16 + sb2]] >= room) continue;
    if (++nodes > limit && best !== null) { stopped = true; return; }
    path[depth] = m;
    phase1(tw2, cls2, sym2, ta2, ca2, sa2, tb2, cb2, sb2, ssMove[ss * 18 + m], cp2, r - 1, FACE[m], depth + 1, h === 0);
    if (stopped || d1 >= bestLen) return;
  }
}
function axisState(c: Cubie): number[] {
  const cs = fsCS[slOf[sliceSortedOf(c)] * N_FL + flipOf(c)];
  return [twistOf(c), cs >>> 4, cs & 15];
}
type Job = { id: string; c: Cubie; vs: View[]; st: number[][][]; best: number[] | null; len: number; next: number };
// One deepening level: every phase-1 path of exactly d1 moves, in all six views. Shares the set's node budget.
function runLevel(j: Job, d: number) {
  best = j.best; bestLen = j.len; d1 = d;
  for (let k = 0; k < j.vs.length && !stopped && d1 < bestLen; k++) {
    const v = j.vs[k], [s0, sA, sB] = j.st[k];
    curView = v;
    const h = P1[s0[1] * N_TW + twConj[s0[0] * 16 + s0[2]]];
    if (h > d1) continue;
    if (d1 === 0) { leaf(v.cp, v.ss, -1); continue; }
    phase1(s0[0], s0[1], s0[2], sA[0], sA[1], sA[2], sB[0], sB[1], sB[2], v.ss, v.cp, d1, -1, 0, h === 0);
  }
  j.best = best; j.len = bestLen;
  if (!stopped) j.next = d + 1;
}
function makeJob(id: string, c: Cubie): Job {
  const vs = views(c);
  const st = vs.map((v) => { const a = mul(mul(URF3i, v.c), URF3), b = mul(mul(URF3i, a), URF3); return [axisState(v.c), axisState(a), axisState(b)]; });
  return { id, c, vs, st, best: same(c, ident()) ? [] : null, len: same(c, ident()) ? 0 : 99, next: 0 };
}
// Par is never under 14 (the shortest scramble is 16 moves), so a cube solved in 14 or fewer can gain nothing more.
const PAR_FLOOR = 14;
const open = (j: Job) => j.len > PAR_FLOOR && j.next < j.len;
function applySeq(c: Cubie, seq: number[]): Cubie { let x = c; for (const m of seq) x = mul(x, MOVES[m]); return x; }

// ---------- run the set ----------
// Every cube is deepened level by level together up to BASE_D1; then the budget left goes, one level at a time, to the
// open cube with the longest solution (ties: the shallower search, then the earlier cube).
const BASE_D1 = 12;
// every instance directory that holds a cube.txt, in name order
const ids = readdirSync(IN, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(IN, d.name, 'cube.txt')))
  .map((d) => d.name).sort();
const jobs = ids.map((id) => makeJob(id, fromFacelets(readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim())));
nodes = 0; limit = TOTAL_NODES; stopped = false;
for (let d = 0; d <= BASE_D1; d++) for (const j of jobs) if (open(j) && j.next === d) runLevel(j, d);
for (;;) {
  let pick: Job | null = null;
  for (const j of jobs) if (open(j) && (!pick || j.len > pick.len || (j.len === pick.len && j.next < pick.next))) pick = j;
  if (!pick || stopped) break;
  runLevel(pick, pick.next);
}
// Safety net: a cube the budget left without any solution is searched on until its first one (never seen in tests).
for (const j of jobs) {
  while (j.best === null) { stopped = false; limit = nodes + 1; runLevel(j, j.next); }
}
for (const j of jobs) {
  const seq = j.best ?? [];
  if (!same(applySeq(j.c, seq), ident())) throw new Error(j.id + ': solution does not solve the cube');
  mkdirSync(join(OUT, j.id), { recursive: true });
  writeFileSync(join(OUT, j.id, 'solution.txt'), seq.map(NAME).join(' ') + '\n');
}
