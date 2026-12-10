// Exercise occurrences (FL-01).
//
// Four different things, never to be confused:
//   1. Exercise identity   – what the lift is: its library id, or (custom/old rows) its normalized name.
//   2. Plan occurrence     – one block in a plan day (a plan_exercises row). The same lift can appear
//                            in a day more than once, each block with its own prescription.
//   3. Logged occurrence   – one block as performed in one workout: an exercise_logs row. It snapshots the
//                            name, optional library id, prescription and (since migration 023) the plan
//                            block it came from and its order in the workout.
//   4. Set                 – one exercise_sets row inside a logged occurrence, numbered from 1 per occurrence.
//
// The log id for a block is DERIVED from (workout, plan block, exercise identity), so every device and every
// reload computes the same id for the same block: saves are idempotent (upsert by id) and a reload can find
// each block's own log without ever matching on display names. A today-only swap changes the identity, so the
// replacement gets its own log and the original's sets stay with the original.
//
// Logs written before this existed have random ids. They are matched to a block only when that is
// unambiguous; otherwise they are shown separately as "saved earlier, block unknown", never guessed.
//
// Pure functions: unit tested without a browser or database.

export type Identity = string; // `${library id}` or `name:${normalized name}`

// Same normalization as per-exercise settings (engine/fromDb exerciseKey), so the two can never disagree.
export const normalizeName = (name: string) => name.trim().toLowerCase();

/** What the lift is. Same rule as per-exercise settings (exerciseKey), so ids survive renames. */
export const identityOf = (ex: { exercise_id?: string | null; exercise_name: string }): Identity =>
  ex.exercise_id ? ex.exercise_id : `name:${normalizeName(ex.exercise_name)}`;

// ---------- deterministic UUID (RFC 4122 version 5 style: SHA-1 of a namespace + name) ----------

function sha1(bytes: Uint8Array): Uint8Array {
  const ml = bytes.length * 8;
  const withPad = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  withPad.set(bytes); withPad[bytes.length] = 0x80;
  const dv = new DataView(withPad.buffer);
  dv.setUint32(withPad.length - 4, ml >>> 0); dv.setUint32(withPad.length - 8, Math.floor(ml / 2 ** 32));
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let off = 0; off < withPad.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) { const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]; w[i] = (x << 1) | (x >>> 31); }
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? (b & c) | (~b & d) : i < 40 ? b ^ c ^ d : i < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
      const k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const t = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20); const ov = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((h, i) => ov.setUint32(i * 4, h));
  return out;
}
export const sha1Hex = (s: string) => [...sha1(new TextEncoder().encode(s))].map(b => b.toString(16).padStart(2, '0')).join('');

/** Forgeload's namespace for occurrence ids (a fixed random UUID). */
export const OCCURRENCE_NS = '5d0f2f7e-6c1a-4f53-9a43-2f1b7c8e9d10';

export function uuidV5(name: string, namespace = OCCURRENCE_NS): string {
  const ns = namespace.replace(/-/g, '').match(/../g)!.map(h => parseInt(h, 16));
  const nb = new TextEncoder().encode(name);
  const buf = new Uint8Array(ns.length + nb.length); buf.set(ns); buf.set(nb, ns.length);
  const h = sha1(buf).slice(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  const x = [...h].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** The log id for this block in this workout, performed as this exercise. Same inputs, same id, on any device. */
export const occurrenceLogId = (sessionId: string, planExerciseId: string, identity: Identity) =>
  uuidV5(`exercise-log|${sessionId}|${planExerciseId}|${identity}`);

// ---------- matching saved logs to today's blocks ----------

export type Occ = { id: string; exercise_name: string; exercise_id: string | null };
export type SavedLog = { id: string; exercise_name: string; exercise_id: string | null; plan_exercise_id?: string | null; setCount: number };
export type Unassigned = { logId: string; reason: 'ambiguous' | 'earlier' | 'not_in_workout' };

/**
 * Which saved log belongs to which block of today's workout.
 *  1. The derived id for (workout, block, identity).            – logs written by this version
 *  2. plan_exercise_id + identity (migration 023 column).        – same block, derived inputs changed
 *  3. A legacy log (random id, no plan_exercise_id) whose identity matches exactly ONE block and is the
 *     only legacy log with that identity.                         – workouts started before this version
 * Everything else that has sets is returned as unassigned, with why. Nothing is dropped, nothing guessed.
 */
export function assignLogs(sessionId: string, occs: Occ[], logs: SavedLog[]): { byOcc: Record<string, string>; unassigned: Unassigned[] } {
  const byOcc: Record<string, string> = {};
  const used = new Set<string>();
  const ids = new Map(occs.map(o => [occurrenceLogId(sessionId, o.id, identityOf(o)), o.id]));
  for (const l of logs) { const occ = ids.get(l.id); if (occ && !byOcc[occ]) { byOcc[occ] = l.id; used.add(l.id); } }
  for (const l of logs) {
    if (used.has(l.id) || !l.plan_exercise_id) continue;
    const o = occs.find(x => x.id === l.plan_exercise_id && identityOf(x) === identityOf(l));
    if (o && !byOcc[o.id]) { byOcc[o.id] = l.id; used.add(l.id); }
  }
  const unassigned: Unassigned[] = [];
  // Written by this version for one of today's blocks, but that block is now a different exercise (swapped):
  // not legacy, and not to be adopted by another block of the same lift.
  const derivedForSomeBlock = (l: SavedLog) => occs.some(o => occurrenceLogId(sessionId, o.id, identityOf(l)) === l.id);
  const legacy = logs.filter(l => !used.has(l.id) && !l.plan_exercise_id && !ids.has(l.id) && !derivedForSomeBlock(l));
  for (const l of legacy) {
    const ident = identityOf(l);
    const blocks = occs.filter(o => identityOf(o) === ident);
    const sameLegacy = legacy.filter(x => identityOf(x) === ident);
    if (blocks.length === 1 && sameLegacy.length === 1 && !byOcc[blocks[0].id]) { byOcc[blocks[0].id] = l.id; used.add(l.id); continue; }
    if (l.setCount > 0) unassigned.push({ logId: l.id, reason: blocks.length > 1 || sameLegacy.length > 1 ? 'ambiguous' : blocks.length ? 'earlier' : 'not_in_workout' });
  }
  for (const l of logs) if (!used.has(l.id) && !legacy.includes(l) && l.setCount > 0) unassigned.push({ logId: l.id, reason: 'not_in_workout' });
  return { byOcc, unassigned };
}

/**
 * Rows for one block from its saved sets. A set goes to the row its set_number names; a set whose row is
 * taken (duplicate numbers in old data) or missing gets a row after the others. Never overwrites or hides one.
 */
export function placeSets<S extends { id: string; set_number: number }>(sets: S[], planned: number): (S | null)[] {
  const sorted = [...sets].sort((a, b) => a.set_number - b.set_number || a.id.localeCompare(b.id));
  const rows: (S | null)[] = Array.from({ length: Math.max(planned, 0) }, () => null);
  const extra: S[] = [];
  for (const s of sorted) {
    const i = s.set_number - 1;
    if (i >= 0 && Number.isInteger(i)) {
      while (rows.length <= i) rows.push(null);
      if (rows[i] === null) { rows[i] = s; continue; }
    }
    extra.push(s);
  }
  return [...rows, ...extra];
}

// ---------- history: which past logs feed which block ----------

/**
 * Today's blocks that share an identity with `occ` (the same lift elsewhere in this workout).
 * A past log that belongs to one of THOSE blocks is that block's history, not this one's.
 */
export function siblingsOf(occ: Occ, occs: Occ[]): Occ[] {
  const ident = identityOf(occ);
  return occs.filter(o => o.id !== occ.id && identityOf(o) === ident);
}

/** Which plan block a past log came from: the 023 column, or the derived id for one of the candidate blocks. */
export function blockOfLog(log: { id?: string | null; workout_session_id?: string | null; plan_exercise_id?: string | null; exercise_name: string; exercise_id: string | null }, candidates: Occ[]): string | null {
  if (log.plan_exercise_id) return log.plan_exercise_id;
  if (!log.id || !log.workout_session_id) return null;
  const ident = identityOf(log);
  for (const c of candidates) if (occurrenceLogId(log.workout_session_id, c.id, ident) === log.id) return c.id;
  return null;
}

/**
 * Past logs for one block: every log of the same lift (as before), minus logs that belong to ANOTHER block of
 * the same lift in this day. Blocks of different lifts are unaffected; the same lift on other days still pools.
 * Old logs that can't be attributed keep their previous behaviour.
 */
export function historyForBlock<L extends { id?: string | null; workout_session_id?: string | null; plan_exercise_id?: string | null; exercise_name: string; exercise_id: string | null }>(
  occ: Occ, occs: Occ[], logs: L[]): L[] {
  const sibs = siblingsOf(occ, occs);
  if (!sibs.length) return logs;
  const sibIds = new Set(sibs.map(s => s.id));
  return logs.filter(l => { const b = blockOfLog(l, [occ, ...sibs]); return !b || !sibIds.has(b); });
}

// ---------- prescription text ----------

export const prescriptionText = (sets: number | null | undefined, min: number | null | undefined, max: number | null | undefined, unit = 'reps') =>
  !sets && !min ? '' : `${sets ?? '?'} ${sets === 1 ? 'set' : 'sets'}${min ? ` · ${min}${max && max !== min ? `-${max}` : ''} ${unit}` : ''}`;
