// Original two-phase (Kociemba-style) Rubik's Cube solver.
// All move tables and pruning tables are generated at runtime from
// elementary 3D geometry: facelet permutations are derived from
// rotations of sticker positions/normals, cubie moves are derived
// from those permutations, and coordinate tables are derived from
// the cubie moves. No precomputed tables are embedded.
//
// Search is deterministic: budgets are counted in search nodes,
// never in wall-clock time, and no randomness is used.

const FACE_LETTERS = ['U', 'R', 'F', 'D', 'L', 'B'];
// Face indices: U=0 R=1 F=2 D=3 L=4 B=5. Facelet index = face*9 + row*3 + col.

// ---------------------------------------------------------------------------
// Geometry: position and normal of every facelet.
// Axes: +x = R, +y = U, +z = F. Rows/cols follow the viewing rules of the
// task spec (U on top for side faces, F at the bottom of the U image,
// F at the top of the D image).
// ---------------------------------------------------------------------------

function faceletGeometry(idx) {
  const face = Math.floor(idx / 9);
  const rem = idx % 9;
  const r = Math.floor(rem / 3);
  const c = rem % 3;
  switch (face) {
    case 0: return { pos: [c - 1, 1, r - 1], nrm: [0, 1, 0] };   // U
    case 1: return { pos: [1, 1 - r, 1 - c], nrm: [1, 0, 0] };   // R
    case 2: return { pos: [c - 1, 1 - r, 1], nrm: [0, 0, 1] };   // F
    case 3: return { pos: [c - 1, -1, 1 - r], nrm: [0, -1, 0] }; // D
    case 4: return { pos: [-1, 1 - r, c - 1], nrm: [-1, 0, 0] }; // L
    default: return { pos: [1 - c, 1 - r, -1], nrm: [0, 0, -1] }; // B
  }
}

// Quarter-turn rotations, clockwise seen from outside the turned face.
// Each entry rotates a vector (position or normal) of the moving layer.
const QUARTER_ROT = [
  (v) => [-v[2], v[1], v[0]],  // U: -90 deg about +y
  (v) => [v[0], v[2], -v[1]],  // R: -90 deg about +x
  (v) => [v[1], -v[0], v[2]],  // F: -90 deg about +z
  (v) => [v[2], v[1], -v[0]],  // D: +90 deg about +y
  (v) => [v[0], -v[2], v[1]],  // L: +90 deg about +x
  (v) => [-v[1], v[0], v[2]],  // B: +90 deg about +z
];
const IN_LAYER = [
  (p) => p[1] === 1,  // U
  (p) => p[0] === 1,  // R
  (p) => p[2] === 1,  // F
  (p) => p[1] === -1, // D
  (p) => p[0] === -1, // L
  (p) => p[2] === -1, // B
];

function buildFaceletMoves() {
  const geo = [];
  const lookup = new Map();
  for (let i = 0; i < 54; i++) {
    const g = faceletGeometry(i);
    geo.push(g);
    lookup.set(g.pos.join(',') + '|' + g.nrm.join(','), i);
  }
  // faceletMove[face][src] = dest index the sticker moves to.
  const faceletMove = [];
  for (let f = 0; f < 6; f++) {
    const perm = new Uint8Array(54);
    for (let i = 0; i < 54; i++) {
      if (IN_LAYER[f](geo[i].pos)) {
        const np = QUARTER_ROT[f](geo[i].pos);
        const nn = QUARTER_ROT[f](geo[i].nrm);
        perm[i] = lookup.get(np.join(',') + '|' + nn.join(','));
      } else {
        perm[i] = i;
      }
    }
    faceletMove.push(perm);
  }
  return { geo, lookup, faceletMove };
}

function applyFaceletMove(facelets, perm) {
  const out = new Uint8Array(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = facelets[i];
  return out;
}

// Cubie positions in the order required by the checker.
const CORNER_POS = [
  [1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],     // URF UFL ULB UBR
  [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1], // DFR DLF DBL DRB
];
const EDGE_POS = [
  [1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1],       // UR UF UL UB
  [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1],   // DR DF DL DB
  [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1],     // FR FL BL BR
];

function faceOfNormal(n) {
  if (n[1] === 1) return 0;  // U
  if (n[0] === 1) return 1;  // R
  if (n[2] === 1) return 2;  // F
  if (n[1] === -1) return 3; // D
  if (n[0] === -1) return 4; // L
  return 5;                  // B
}

// Order the three normals of a corner counter-clockwise as seen from
// outside the corner, starting with the U/D normal. The orientation
// convention only needs one consistent cyclic direction for all corners.
function orderedCornerNormals(p) {
  const normals = [
    [p[0], 0, 0],
    [0, p[1], 0],
    [0, 0, p[2]],
  ];
  const len = Math.sqrt(3);
  const ph = [p[0] / len, p[1] / len, p[2] / len];
  // Right-handed basis (u, v, ph): u x v = ph, so growing angle is
  // counter-clockwise seen from outside (from the tip of ph).
  const a = [0, 1, 0];
  let u = [
    ph[1] * a[2] - ph[2] * a[1],
    ph[2] * a[0] - ph[0] * a[2],
    ph[0] * a[1] - ph[1] * a[0],
  ];
  const ul = Math.hypot(u[0], u[1], u[2]);
  u = [u[0] / ul, u[1] / ul, u[2] / ul];
  const v = [
    ph[1] * u[2] - ph[2] * u[1],
    ph[2] * u[0] - ph[0] * u[2],
    ph[0] * u[1] - ph[1] * u[0],
  ];
  const withAngle = normals.map((n) => ({
    n,
    ang: Math.atan2(
      n[0] * v[0] + n[1] * v[1] + n[2] * v[2],
      n[0] * u[0] + n[1] * u[1] + n[2] * u[2],
    ),
  }));
  withAngle.sort((x, y) => x.ang - y.ang);
  const ordered = withAngle.map((w) => w.n);
  // Rotate so the U/D normal (y-axis) comes first, keeping cyclic order.
  const yi = ordered.findIndex((n) => n[1] !== 0);
  return [ordered[yi], ordered[(yi + 1) % 3], ordered[(yi + 2) % 3]];
}

function orderedEdgeNormals(p) {
  const normals = [];
  if (p[0] !== 0) normals.push([p[0], 0, 0]);
  if (p[1] !== 0) normals.push([0, p[1], 0]);
  if (p[2] !== 0) normals.push([0, 0, p[2]]);
  // Primary normal: U/D for UD-layer edges, F/B for slice edges.
  const primary = p[1] !== 0 ? [0, p[1], 0] : [0, 0, p[2]];
  const other = normals.find((n) => n !== primary &&
    !(n[0] === primary[0] && n[1] === primary[1] && n[2] === primary[2]));
  return [primary, other];
}

// ---------------------------------------------------------------------------
// Cubie <-> facelet conversion. A cubie state is
//   cp[8]  corner permutation (cubie id at each position)
//   co[8]  corner orientation (slot of the U/D sticker, 0..2)
//   ep[12] edge permutation
//   eo[12] edge orientation (0 = primary sticker on primary face)
// ---------------------------------------------------------------------------

let cornerFacelet = null; // [8][3] facelet indices, primary slot first
let edgeFacelet = null;   // [12][2]
let cornerHome = null;    // [8][3] colors of cubie in home slot order
let edgeHome = null;      // [12][2]
let cornerByKey = null;   // sorted color key -> cubie id
let edgeByKey = null;

function buildCubieMaps(lookup) {
  cornerFacelet = [];
  cornerHome = [];
  cornerByKey = new Map();
  for (let i = 0; i < 8; i++) {
    const p = CORNER_POS[i];
    const ns = orderedCornerNormals(p);
    const idxs = ns.map((n) => lookup.get(p.join(',') + '|' + n.join(',')));
    const cols = ns.map(faceOfNormal);
    cornerFacelet.push(idxs);
    cornerHome.push(cols);
    cornerByKey.set(cols.slice().sort((x, y) => x - y).join(','), i);
  }
  edgeFacelet = [];
  edgeHome = [];
  edgeByKey = new Map();
  for (let i = 0; i < 12; i++) {
    const p = EDGE_POS[i];
    const ns = orderedEdgeNormals(p);
    const idxs = ns.map((n) => lookup.get(p.join(',') + '|' + n.join(',')));
    const cols = ns.map(faceOfNormal);
    edgeFacelet.push(idxs);
    edgeHome.push(cols);
    edgeByKey.set(cols.slice().sort((x, y) => x - y).join(','), i);
  }
}

function faceletToCubie(facelets) {
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) {
    const cols = cornerFacelet[i].map((f) => facelets[f]);
    const id = cornerByKey.get(cols.slice().sort((x, y) => x - y).join(','));
    if (id === undefined) throw new Error('invalid corner at position ' + i);
    cp[i] = id;
    co[i] = cols.indexOf(cornerHome[id][0]); // slot holding the U/D color
  }
  for (let i = 0; i < 12; i++) {
    const cols = edgeFacelet[i].map((f) => facelets[f]);
    const id = edgeByKey.get(cols.slice().sort((x, y) => x - y).join(','));
    if (id === undefined) throw new Error('invalid edge at position ' + i);
    ep[i] = id;
    eo[i] = cols[0] === edgeHome[id][0] ? 0 : 1;
  }
  return { cp, co, ep, eo };
}

function cubieToFacelet(cubie) {
  const out = new Uint8Array(54);
  for (let f = 0; f < 6; f++) out[f * 9 + 4] = f;
  for (let i = 0; i < 8; i++) {
    const id = cubie.cp[i];
    const o = cubie.co[i];
    for (let k = 0; k < 3; k++) {
      out[cornerFacelet[i][(k + o) % 3]] = cornerHome[id][k];
    }
  }
  for (let i = 0; i < 12; i++) {
    const id = cubie.ep[i];
    const o = cubie.eo[i];
    out[edgeFacelet[i][o]] = edgeHome[id][0];
    out[edgeFacelet[i][1 - o]] = edgeHome[id][1];
  }
  return out;
}

function solvedCubie() {
  return {
    cp: Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Uint8Array(8),
    ep: Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Uint8Array(12),
  };
}

function isSolvedCubie(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Cubie moves. A move is stored as (src, delta) with
//   newCp[q] = oldCp[src[q]],  newCo[q] = (oldCo[src[q]] + delta[q]) mod 3
//   newEp[q] = oldEp[src[q]],  newEo[q] = oldEo[src[q]] xor delta[q]
// The six quarter turns are read off by applying the facelet permutations
// to the solved cube; the 18 moves (face x power) follow by composition.
// Move index = face*3 + power, power 0/1/2 = 1/2/3 quarter turns.
// ---------------------------------------------------------------------------

let moveSrcC = null;   // [18][8]
let moveDeltaC = null; // [18][8]
let moveSrcE = null;   // [18][12]
let moveDeltaE = null; // [18][12]

function composeMoves(first, second) {
  // Apply `first`, then `second`. Each is {srcC, dC, srcE, dE}.
  const srcC = new Uint8Array(8);
  const dC = new Uint8Array(8);
  const srcE = new Uint8Array(12);
  const dE = new Uint8Array(12);
  for (let q = 0; q < 8; q++) {
    srcC[q] = first.srcC[second.srcC[q]];
    dC[q] = (first.dC[second.srcC[q]] + second.dC[q]) % 3;
  }
  for (let q = 0; q < 12; q++) {
    srcE[q] = first.srcE[second.srcE[q]];
    dE[q] = first.dE[second.srcE[q]] ^ second.dE[q];
  }
  return { srcC, dC, srcE, dE };
}

function buildCubieMoves(faceletMove) {
  const solvedFacelets = new Uint8Array(54);
  for (let i = 0; i < 54; i++) solvedFacelets[i] = Math.floor(i / 9);
  const quarter = [];
  for (let f = 0; f < 6; f++) {
    const moved = applyFaceletMove(solvedFacelets, faceletMove[f]);
    const c = faceletToCubie(moved);
    // Solved + move: cubie at q is src[q], its orientation is delta[q].
    quarter.push({ srcC: c.cp, dC: c.co, srcE: c.ep, dE: c.eo });
  }
  moveSrcC = [];
  moveDeltaC = [];
  moveSrcE = [];
  moveDeltaE = [];
  for (let f = 0; f < 6; f++) {
    let cur = quarter[f];
    for (let power = 0; power < 3; power++) {
      if (power > 0) cur = composeMoves(cur, quarter[f]);
      moveSrcC.push(cur.srcC);
      moveDeltaC.push(cur.dC);
      moveSrcE.push(cur.srcE);
      moveDeltaE.push(cur.dE);
    }
  }
}

function applyCubieMove(cubie, moveIdx) {
  const srcC = moveSrcC[moveIdx];
  const dC = moveDeltaC[moveIdx];
  const srcE = moveSrcE[moveIdx];
  const dE = moveDeltaE[moveIdx];
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let q = 0; q < 8; q++) {
    cp[q] = cubie.cp[srcC[q]];
    co[q] = (cubie.co[srcC[q]] + dC[q]) % 3;
  }
  for (let q = 0; q < 12; q++) {
    ep[q] = cubie.ep[srcE[q]];
    eo[q] = cubie.eo[srcE[q]] ^ dE[q];
  }
  return { cp, co, ep, eo };
}

function inverseCubie(c) {
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) {
    cp[c.cp[i]] = i;
    co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[c.ep[i]] = i;
    eo[c.ep[i]] = c.eo[i];
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------------------
// Coordinates.
//   twist: base-3 of co[0..6]                (2187)
//   flip:  base-2 of eo[0..10]               (2048)
//   slice: combination rank of slice-edge positions, 0 = solved (495)
//   cornerPerm / edgePerm / slicePerm: Lehmer codes (40320 / 40320 / 24)
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push(new Array(13).fill(0));
  BINOM[n][0] = 1;
  for (let k = 1; k <= n; k++) {
    BINOM[n][k] = (BINOM[n - 1] ? BINOM[n - 1][k - 1] : 0) +
      (BINOM[n - 1] && BINOM[n - 1][k] ? BINOM[n - 1][k] : 0);
  }
}
function binom(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  return BINOM[n][k];
}

function twistEncode(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function twistDecode(t, co) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    sum += co[i];
    t = Math.floor(t / 3);
  }
  co[7] = (3 - (sum % 3)) % 3;
}

function flipEncode(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function flipDecode(f, eo) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f % 2;
    sum += eo[i];
    f = Math.floor(f / 2);
  }
  eo[11] = sum % 2;
}

function sliceEncode(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  const rank = binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4);
  return 494 - rank;
}
function sliceDecode(coord, ep) {
  let rank = 494 - coord;
  const pos = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (binom(p + 1, k) <= rank) p++;
    pos[k - 1] = p;
    rank -= binom(p, k);
  }
  const inSlice = new Set(pos);
  let s = 8;
  let u = 0;
  for (let i = 0; i < 12; i++) ep[i] = inSlice.has(i) ? s++ : u++;
}

function permEncode(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    idx += cnt * FACT[n - 1 - i];
  }
  return idx;
}
function permDecode(idx, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = Math.floor(idx / f);
    idx %= f;
    out[i] = avail.splice(k, 1)[0];
  }
}

// Phase-2 moves as indices into the 18 moves: U U2 U' D D2 D' R2 L2 F2 B2.
const PHASE2_MOVE18 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const PHASE2_FACE = PHASE2_MOVE18.map((m) => Math.floor(m / 3));

// Coordinate move tables.
let twistMove = null;      // Uint16Array(2187*18)
let flipMove = null;       // Uint16Array(2048*18)
let sliceMove = null;      // Uint16Array(495*18)
let cornerPermMove = null; // Uint16Array(40320*10)
let edgePermMove = null;   // Uint16Array(40320*10)
let slicePermMove = null;  // Uint8Array(24*10)

function buildCoordMoves() {
  twistMove = new Uint16Array(2187 * 18);
  const co = new Uint8Array(8);
  const nco = new Uint8Array(8);
  for (let t = 0; t < 2187; t++) {
    twistDecode(t, co);
    for (let m = 0; m < 18; m++) {
      const src = moveSrcC[m];
      const d = moveDeltaC[m];
      for (let q = 0; q < 8; q++) nco[q] = (co[src[q]] + d[q]) % 3;
      twistMove[t * 18 + m] = twistEncode(nco);
    }
  }
  flipMove = new Uint16Array(2048 * 18);
  const eo = new Uint8Array(12);
  const neo = new Uint8Array(12);
  for (let f = 0; f < 2048; f++) {
    flipDecode(f, eo);
    for (let m = 0; m < 18; m++) {
      const src = moveSrcE[m];
      const d = moveDeltaE[m];
      for (let q = 0; q < 12; q++) neo[q] = eo[src[q]] ^ d[q];
      flipMove[f * 18 + m] = flipEncode(neo);
    }
  }
  sliceMove = new Uint16Array(495 * 18);
  const ep = new Uint8Array(12);
  const nep = new Uint8Array(12);
  for (let s = 0; s < 495; s++) {
    sliceDecode(s, ep);
    for (let m = 0; m < 18; m++) {
      const src = moveSrcE[m];
      for (let q = 0; q < 12; q++) nep[q] = ep[src[q]];
      sliceMove[s * 18 + m] = sliceEncode(nep);
    }
  }
  cornerPermMove = new Uint16Array(40320 * 10);
  const cp = new Uint8Array(8);
  const ncp = new Uint8Array(8);
  for (let p = 0; p < 40320; p++) {
    permDecode(p, 8, cp);
    for (let i = 0; i < 10; i++) {
      const src = moveSrcC[PHASE2_MOVE18[i]];
      for (let q = 0; q < 8; q++) ncp[q] = cp[src[q]];
      cornerPermMove[p * 10 + i] = permEncode(ncp, 8);
    }
  }
  edgePermMove = new Uint16Array(40320 * 10);
  const eperm = new Uint8Array(8);
  const neperm = new Uint8Array(8);
  const epFull = new Uint8Array(12);
  const nepFull = new Uint8Array(12);
  for (let p = 0; p < 40320; p++) {
    permDecode(p, 8, eperm);
    for (let q = 0; q < 8; q++) epFull[q] = eperm[q];
    for (let q = 8; q < 12; q++) epFull[q] = q;
    for (let i = 0; i < 10; i++) {
      const src = moveSrcE[PHASE2_MOVE18[i]];
      for (let q = 0; q < 12; q++) nepFull[q] = epFull[src[q]];
      for (let q = 0; q < 8; q++) neperm[q] = nepFull[q];
      edgePermMove[p * 10 + i] = permEncode(neperm, 8);
    }
  }
  slicePermMove = new Uint8Array(24 * 10);
  const sperm = new Uint8Array(4);
  const nsperm = new Uint8Array(4);
  for (let p = 0; p < 24; p++) {
    permDecode(p, 4, sperm);
    for (let q = 0; q < 8; q++) epFull[q] = q;
    for (let q = 0; q < 4; q++) epFull[8 + q] = 8 + sperm[q];
    for (let i = 0; i < 10; i++) {
      const src = moveSrcE[PHASE2_MOVE18[i]];
      for (let q = 0; q < 12; q++) nepFull[q] = epFull[src[q]];
      for (let q = 0; q < 4; q++) nsperm[q] = nepFull[8 + q] - 8;
      slicePermMove[p * 10 + i] = permEncode(nsperm, 4);
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables via BFS over product coordinates.
//   phase 1: twist x slice, flip x slice   (heuristic = max of the two)
//   phase 2: cornerPerm x slicePerm, edgePerm x slicePerm
// ---------------------------------------------------------------------------

let twistSlicePrune = null;
let flipSlicePrune = null;
let cornerSlicePrune = null;
let edgeSlicePrune = null;

function buildPruning() {
  {
    const size = 2187 * 495;
    twistSlicePrune = new Uint8Array(size).fill(255);
    twistSlicePrune[0] = 0;
    const queue = new Int32Array(size);
    let head = 0;
    let tail = 0;
    queue[tail++] = 0;
    while (head < tail) {
      const idx = queue[head++];
      const d = twistSlicePrune[idx] + 1;
      const twist = Math.floor(idx / 495);
      const slice = idx % 495;
      const tb = twist * 18;
      const sb = slice * 18;
      for (let m = 0; m < 18; m++) {
        const nidx = twistMove[tb + m] * 495 + sliceMove[sb + m];
        if (twistSlicePrune[nidx] === 255) {
          twistSlicePrune[nidx] = d;
          queue[tail++] = nidx;
        }
      }
    }
  }
  {
    const size = 2048 * 495;
    flipSlicePrune = new Uint8Array(size).fill(255);
    flipSlicePrune[0] = 0;
    const queue = new Int32Array(size);
    let head = 0;
    let tail = 0;
    queue[tail++] = 0;
    while (head < tail) {
      const idx = queue[head++];
      const d = flipSlicePrune[idx] + 1;
      const flip = Math.floor(idx / 495);
      const slice = idx % 495;
      const fb = flip * 18;
      const sb = slice * 18;
      for (let m = 0; m < 18; m++) {
        const nidx = flipMove[fb + m] * 495 + sliceMove[sb + m];
        if (flipSlicePrune[nidx] === 255) {
          flipSlicePrune[nidx] = d;
          queue[tail++] = nidx;
        }
      }
    }
  }
  {
    const size = 40320 * 24;
    cornerSlicePrune = new Uint8Array(size).fill(255);
    cornerSlicePrune[0] = 0;
    const queue = new Int32Array(size);
    let head = 0;
    let tail = 0;
    queue[tail++] = 0;
    while (head < tail) {
      const idx = queue[head++];
      const d = cornerSlicePrune[idx] + 1;
      const cp = Math.floor(idx / 24);
      const sp = idx % 24;
      const cb = cp * 10;
      const sb = sp * 10;
      for (let i = 0; i < 10; i++) {
        const nidx = cornerPermMove[cb + i] * 24 + slicePermMove[sb + i];
        if (cornerSlicePrune[nidx] === 255) {
          cornerSlicePrune[nidx] = d;
          queue[tail++] = nidx;
        }
      }
    }
  }
  {
    const size = 40320 * 24;
    edgeSlicePrune = new Uint8Array(size).fill(255);
    edgeSlicePrune[0] = 0;
    const queue = new Int32Array(size);
    let head = 0;
    let tail = 0;
    queue[tail++] = 0;
    while (head < tail) {
      const idx = queue[head++];
      const d = edgeSlicePrune[idx] + 1;
      const ep = Math.floor(idx / 24);
      const sp = idx % 24;
      const eb = ep * 10;
      const sb = sp * 10;
      for (let i = 0; i < 10; i++) {
        const nidx = edgePermMove[eb + i] * 24 + slicePermMove[sb + i];
        if (edgeSlicePrune[nidx] === 255) {
          edgeSlicePrune[nidx] = d;
          queue[tail++] = nidx;
        }
      }
    }
  }
}

function h1(twist, flip, slice) {
  const a = twistSlicePrune[twist * 495 + slice];
  const b = flipSlicePrune[flip * 495 + slice];
  return a > b ? a : b;
}
function h2(cp, ep, sp) {
  const a = cornerSlicePrune[cp * 24 + sp];
  const b = edgeSlicePrune[ep * 24 + sp];
  return a > b ? a : b;
}

// ---------------------------------------------------------------------------
// Search: IDA* phase 1 enumerating G1 entries by increasing depth; each
// entry is finished with an optimal IDA* phase 2. The shortest total
// (after merging same-face neighbours) wins. Node budget is shared.
// ---------------------------------------------------------------------------

let searchNodes = 0;
let searchBudget = 0;
let budgetHit = false;
let bestMoves = null;
let bestLen = Infinity;

const path1 = new Array(13).fill(0);
const cpStack = [];
const epStack = [];
for (let d = 0; d < 14; d++) {
  cpStack.push(new Uint8Array(8));
  epStack.push(new Uint8Array(12));
}
const path2 = new Array(20).fill(0);
let foundDepth2 = 0;

function simplifyMoves(moves) {
  const out = [];
  for (const m of moves) {
    if (out.length > 0 && Math.floor(out[out.length - 1] / 3) === Math.floor(m / 3)) {
      const prev = out.pop();
      const turns = ((prev % 3) + 1 + (m % 3) + 1) % 4;
      if (turns !== 0) out.push(Math.floor(m / 3) * 3 + (turns - 1));
    } else {
      out.push(m);
    }
  }
  return out;
}

function phase2DFS(cp, ep, sp, depth, maxDepth, prevFace, prevAxis) {
  searchNodes++;
  if (searchNodes > searchBudget) {
    budgetHit = true;
    return false;
  }
  const h = h2(cp, ep, sp);
  if (h === 0) {
    foundDepth2 = depth;
    return true;
  }
  if (depth + h > maxDepth || depth === maxDepth) return false;
  const cb = cp * 10;
  const eb = ep * 10;
  const sb = sp * 10;
  for (let i = 0; i < 10; i++) {
    const face = PHASE2_FACE[i];
    const axis = face % 3;
    if (face === prevFace) continue;
    if (axis === prevAxis && face < prevFace) continue;
    path2[depth] = i;
    if (phase2DFS(cornerPermMove[cb + i], edgePermMove[eb + i],
      slicePermMove[sb + i], depth + 1, maxDepth, face, axis)) {
      return true;
    }
    if (budgetHit) return false;
  }
  return false;
}

function solvePhase2(cp, ep, sp, maxDepth) {
  const h = h2(cp, ep, sp);
  for (let d = h; d <= maxDepth; d++) {
    if (phase2DFS(cp, ep, sp, 0, d, -1, -1)) {
      return path2.slice(0, foundDepth2);
    }
    if (budgetHit) return null;
  }
  return null;
}

function phase1DFS(twist, flip, slice, depth, maxDepth1, prevFace, prevAxis) {
  searchNodes++;
  if (searchNodes > searchBudget) {
    budgetHit = true;
    return;
  }
  if (depth + h1(twist, flip, slice) > maxDepth1) return;
  if (depth === maxDepth1) {
    if (twist === 0 && flip === 0 && slice === 0) {
      const cpCoord = permEncode(cpStack[depth], 8);
      const epCoord = permEncode(epStack[depth].subarray(0, 8), 8);
      const spVals = [
        epStack[depth][8] - 8, epStack[depth][9] - 8,
        epStack[depth][10] - 8, epStack[depth][11] - 8,
      ];
      const spCoord = permEncode(spVals, 4);
      const maxP2 = bestLen === Infinity ? 18 : bestLen - depth - 1;
      if (maxP2 >= 0 && h2(cpCoord, epCoord, spCoord) <= maxP2) {
        const sol2 = solvePhase2(cpCoord, epCoord, spCoord, maxP2);
        if (sol2 !== null) {
          const combined = path1.slice(0, depth)
            .concat(sol2.map((i) => PHASE2_MOVE18[i]));
          const simplified = simplifyMoves(combined);
          if (simplified.length < bestLen) {
            bestLen = simplified.length;
            bestMoves = simplified;
          }
        }
      }
    }
    return;
  }
  const tb = twist * 18;
  const fb = flip * 18;
  const sb = slice * 18;
  const cpCur = cpStack[depth];
  const epCur = epStack[depth];
  const cpNext = cpStack[depth + 1];
  const epNext = epStack[depth + 1];
  for (let m = 0; m < 18; m++) {
    const face = Math.floor(m / 3);
    const axis = face % 3;
    if (face === prevFace) continue;
    if (axis === prevAxis && face < prevFace) continue;
    const nt = twistMove[tb + m];
    const nf = flipMove[fb + m];
    const ns = sliceMove[sb + m];
    if (depth + 1 + h1(nt, nf, ns) > maxDepth1) continue;
    const srcC = moveSrcC[m];
    const srcE = moveSrcE[m];
    for (let q = 0; q < 8; q++) cpNext[q] = cpCur[srcC[q]];
    for (let q = 0; q < 12; q++) epNext[q] = epCur[srcE[q]];
    path1[depth] = m;
    phase1DFS(nt, nf, ns, depth + 1, maxDepth1, face, axis);
    if (budgetHit) return;
    if (bestLen <= maxDepth1) return; // cannot improve within this depth
  }
}

function solveCubie(cubie, budget) {
  searchNodes = 0;
  searchBudget = budget;
  budgetHit = false;
  bestMoves = null;
  bestLen = Infinity;
  const twist0 = twistEncode(cubie.co);
  const flip0 = flipEncode(cubie.eo);
  const slice0 = sliceEncode(cubie.ep);
  cpStack[0].set(cubie.cp);
  epStack[0].set(cubie.ep);
  const lb = h1(twist0, flip0, slice0);
  for (let d1 = lb; d1 <= 12 && d1 < bestLen && !budgetHit; d1++) {
    phase1DFS(twist0, flip0, slice0, 0, d1, -1, -1);
  }
  return bestMoves;
}

function verifySolution(cubie, moves) {
  let cur = {
    cp: Uint8Array.from(cubie.cp),
    co: Uint8Array.from(cubie.co),
    ep: Uint8Array.from(cubie.ep),
    eo: Uint8Array.from(cubie.eo),
  };
  for (const m of moves) cur = applyCubieMove(cur, m);
  return isSolvedCubie(cur);
}

function invertMoves(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    out.push(Math.floor(m / 3) * 3 + (2 - (m % 3)));
  }
  return out;
}

function moveToString(m) {
  const power = m % 3;
  return FACE_LETTERS[Math.floor(m / 3)] + (power === 1 ? '2' : power === 2 ? "'" : '');
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

let initialized = false;
function init() {
  if (initialized) return;
  const { lookup, faceletMove } = buildFaceletMoves();
  buildCubieMaps(lookup);
  buildCubieMoves(faceletMove);
  buildCoordMoves();
  buildPruning();
  initialized = true;
}

const NODE_BUDGET = 2000000;
const FALLBACK_BUDGET = 6000000;

export function solveCube(input) {
  init();
  const cleaned = String(input).replace(/\s+/g, '');
  if (cleaned.length !== 54) {
    throw new Error('cube.txt must contain 54 facelets, got ' + cleaned.length);
  }
  const facelets = new Uint8Array(54);
  for (let i = 0; i < 54; i++) {
    const idx = FACE_LETTERS.indexOf(cleaned[i]);
    if (idx < 0) throw new Error('invalid facelet character: ' + cleaned[i]);
    facelets[i] = idx;
  }
  const cubie = faceletToCubie(facelets);
  if (isSolvedCubie(cubie)) return [];

  let best = solveCubie(cubie, NODE_BUDGET);
  const invBestRaw = solveCubie(inverseCubie(cubie), NODE_BUDGET);
  if (invBestRaw !== null) {
    const invBest = simplifyMoves(invertMoves(invBestRaw));
    if (best === null || invBest.length < best.length) best = invBest;
  }
  if (best === null || !verifySolution(cubie, best)) {
    // Deterministic fallback ladder: retry with a much larger node budget.
    best = solveCubie(cubie, FALLBACK_BUDGET);
    if (best === null || !verifySolution(cubie, best)) {
      throw new Error('solver failed to find a verified solution');
    }
  }
  return best.map(moveToString);
}

// Exported for local self-tests (not used by main.ts).
export const _internals = {
  init,
  faceletToCubie,
  cubieToFacelet,
  applyCubieMove,
  solvedCubie,
  isSolvedCubie,
  inverseCubie,
  solveCubie,
  verifySolution,
  moveToString,
  FACE_LETTERS,
};
