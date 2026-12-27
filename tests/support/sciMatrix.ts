// The audited program matrix (tests/fixtures/sci-audited-matrix.json.gz) and how its answers map to the builder.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { buildStarterPlan, type StarterPlan } from '../../app/lib/starterPlan.ts';
import { detectAreas, type Focus } from '../../app/lib/personalize.ts';
import type { Experience, Goal, Minutes } from '../../app/lib/recommend.ts';
import type { Comfort } from '../../app/lib/comfort.ts';

/** [visits, experience, goal, minutes, comfort, focus areas, injury note, alternative plan or null] */
export type Answers = [number, Experience, Goal, Minutes, Comfort, Focus[], string, string | null];
export type Cycle = [workout: string, exercises: [string, number, number, number][]][];
export const audited = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../fixtures/sci-audited-matrix.json.gz', import.meta.url))).toString()) as
  { rows: [Answers, string, number][]; cycles: Cycle[]; profiles: [string, Answers, Cycle][] };

export const buildFrom = (a: Answers): StarterPlan =>
  buildStarterPlan({ days: a[0], experience: a[1], goal: a[2], minutes: a[3], comfort: a[4], focus: a[5], areas: detectAreas(a[6]), templateId: a[7] });
