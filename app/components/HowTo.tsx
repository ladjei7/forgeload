'use client';
import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { parseSteps, videoSearchUrl } from '../lib/howto';
import { cuesFor } from '../lib/exerciseCues';

export type HowToInfo = { instructions: string | null; muscle?: string | null; equipment?: string | null };

// One fetch per exercise per page load, shared by every HowTo on the screen.
const cache = new Map<string, Promise<HowToInfo | null>>();
function fetchInfo(id: string): Promise<HowToInfo | null> {
  let p = cache.get(id);
  if (!p) {
    p = Promise.resolve(supabase.from('exercises').select('instructions, muscle_group, equipment').eq('id', id).maybeSingle())
      .then(({ data, error }) => {
        if (error) throw error;
        return data ? { instructions: data.instructions, muscle: data.muscle_group, equipment: data.equipment } : null;
      });
    p.catch(() => cache.delete(id)); // allow a retry after a network failure
    cache.set(id, p);
  }
  return p;
}

/**
 * "How to do it" toggle for one exercise: written steps from the library plus a video search link.
 * Pass `info` when the screen already loaded it (the workout screen does, so it works offline);
 * otherwise it is fetched the first time someone opens it.
 */
export default function HowTo({ name, exerciseId, info, compact }: { name: string; exerciseId: string | null; info?: HowToInfo | null; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<HowToInfo | null | undefined>(info);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const data = info !== undefined ? info : loaded;

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && data === undefined && exerciseId) {
      setState('loading');
      try { setLoaded(await fetchInfo(exerciseId)); setState('idle'); } catch { setState('error'); }
    }
  }

  return (
    <div className="mt-1">
      <button type="button" onClick={toggle} aria-expanded={open}
        className={`inline-flex items-center gap-1 text-sm font-semibold text-fl-acc underline-offset-2 hover:underline ${compact ? 'h-8' : 'h-9'}`}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> How to do it
      </button>
      {open && <div className="mb-2 mt-1"><Guidance name={name} info={data} state={state} /></div>}
    </div>
  );
}

/**
 * The written guidance for one exercise, the same wherever it is shown (Train, Plan and Library, UX-05): what it works
 * and uses, then set up, each rep and what to watch for. Written library steps when there are any, otherwise
 * Forgeload's own cues, otherwise an honest note. The video link is labelled as the YouTube search it is.
 */
export function Guidance({ name, info, state = 'idle' }: { name: string; info: HowToInfo | null | undefined; state?: 'idle' | 'loading' | 'error' }) {
  const data = info;
  const steps = parseSteps(data?.instructions);
  const cues = cuesFor(name);
  return (
        <div className="rounded-xl bg-fl-s2 p-3 text-sm leading-relaxed">
          {(data?.muscle || data?.equipment) && (
            <div className="mb-2 text-xs text-fl-tx2">{[data?.muscle && `Works: ${data.muscle}`, data?.equipment && `Uses: ${data.equipment}`].filter(Boolean).join(' · ')}</div>
          )}
          {state === 'loading' && <p className="text-fl-tx2">Loading…</p>}
          {state === 'error' && !cues && <p className="text-fl-tx2">Couldn&apos;t load the steps. Check your connection and tap again, or use the video link.</p>}
          {steps.length > 0 && state === 'idle' && <ol className="list-decimal space-y-1 pl-5">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
          {/* Forgeload's own setup and form cues: shown whenever the library has no written steps (also offline or if they didn't load). */}
          {steps.length === 0 && state !== 'loading' && (cues ? (
            <div className="space-y-2">
              {([['Set up', cues.setup], ['Each rep', cues.steps], ['Watch for', cues.watch]] as const).map(([title, list]) => list.length > 0 && (
                <div key={title}>
                  <h4 className="font-semibold">{title}</h4>
                  {title === 'Watch for'
                    ? <ul className="list-disc space-y-1 pl-5">{list.map((s, i) => <li key={i}>{s}</li>)}</ul>
                    : <ol className="list-decimal space-y-1 pl-5">{list.map((s, i) => <li key={i}>{s}</li>)}</ol>}
                </div>
              ))}
            </div>
          ) : state === 'idle' && <p className="text-fl-tx2">No written steps for this exercise yet. Search for a video below, and start light.</p>)}
          <a href={videoSearchUrl(name)} target="_blank" rel="noopener noreferrer"
            className="mt-3 inline-flex min-h-10 items-center rounded-xl border border-fl-field px-3 py-1 font-semibold text-fl-acc">
            Search YouTube for videos <span aria-hidden="true" className="ml-1">↗</span><span className="sr-only"> (opens YouTube search results in a new tab; not checked by Forgeload)</span>
          </a>
          <p className="mt-2 text-xs text-fl-tx2">Start light while you learn the movement: the lightest setting is fine for your first sets. If something hurts (not just effort), stop and swap the exercise.</p>
        </div>
  );
}
