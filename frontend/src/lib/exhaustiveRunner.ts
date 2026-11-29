/**
 * Tries every remaining result for one or more conferences, spread over a
 * few Web Workers. Each conference's seasons are cut into equal parts (the
 * last few games fixed one way per part) and the workers take parts in turn.
 */

import { addCounts, type ExhaustivePlan, type ExhaustiveResult } from '../engine/exhaustive';
import type { ExhaustiveStartMessage, ExhaustiveWorkerMessage } from '../engine/exhaustive.worker';
import { exhaustiveScenarios, type ConferenceScenarios } from '../engine/scenarios';
import type { Team } from '../engine/types';

/** A part is about this many seasons (2^18), a second or so of work. */
const PART_GAMES = 18;
/** At most 2^6 parts per conference. */
const MAX_FIXED_GAMES = 6;

/** Seasons one worker gets through in a second, roughly, for time estimates. */
const SEASONS_PER_SECOND = 280_000;

/** Workers to use: one core is left for the page and the simulation. */
export const exhaustiveWorkers = (): number => {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  return Math.min(8, Math.max(1, cores - 1));
};

/** Rough seconds to try the given number of seasons on this machine. */
export const estimateSeconds = (seasons: number): number =>
  seasons / (SEASONS_PER_SECOND * exhaustiveWorkers());

export interface ExhaustiveHandlers {
  /** `done` is 0-1 for that conference. */
  onProgress: (conference: string, done: number) => void;
  onDone: (conference: string, scenarios: ConferenceScenarios) => void;
  onError: (message: string) => void;
}

interface Part {
  plan: ExhaustivePlan;
  fixed: { games: number; results: number };
}

interface Tally {
  parts: number;
  finished: number;
  /** Progress of the parts in flight, by task number. */
  running: Map<number, number>;
  counts: ExhaustiveResult | null;
}

/**
 * Start trying every result for each plan. Conferences finish one after the
 * other, in the order given.
 *
 * @returns A function that stops everything
 */
export function runExhaustive(plans: ExhaustivePlan[], teams: Team[], handlers: ExhaustiveHandlers): () => void {
  const parts: Part[] = [];
  const tallies = new Map<string, Tally>();
  for (const plan of plans) {
    const games = Math.max(0, Math.min(MAX_FIXED_GAMES, plan.open.length - PART_GAMES));
    for (let results = 0; results < 2 ** games; results++) parts.push({ plan, fixed: { games, results } });
    tallies.set(plan.conference, { parts: 2 ** games, finished: 0, running: new Map(), counts: null });
  }

  const workers: Worker[] = [];
  let stopped = false;
  const stop = () => {
    stopped = true;
    for (const w of workers) w.terminate();
    workers.length = 0;
  };
  const fail = (message: string) => {
    if (stopped) return;
    stop();
    handlers.onError(message);
  };

  let next = 0;
  const give = (worker: Worker) => {
    if (next >= parts.length) {
      worker.terminate();
      return;
    }
    const task = next++;
    const { plan, fixed } = parts[task];
    const start: ExhaustiveStartMessage = {
      type: 'start',
      task,
      decided: plan.decided,
      open: plan.open,
      teams,
      conference: plan.conference,
      weekGames: plan.weekGames,
      fixed,
    };
    worker.postMessage(start);
  };

  const receive = (worker: Worker, msg: ExhaustiveWorkerMessage) => {
    if (stopped) return;
    if (msg.type === 'error') return fail(msg.message);

    const { plan } = parts[msg.task];
    const tally = tallies.get(plan.conference)!;
    if (msg.type === 'progress') {
      tally.running.set(msg.task, msg.done);
    } else {
      tally.running.delete(msg.task);
      tally.finished++;
      tally.counts = tally.counts ? addCounts(tally.counts, msg.result) : msg.result;
      give(worker);
    }

    let inFlight = 0;
    for (const done of tally.running.values()) inFlight += done;
    handlers.onProgress(plan.conference, (tally.finished + inFlight) / tally.parts);

    if (tally.finished === tally.parts && tally.counts) {
      handlers.onDone(
        plan.conference,
        exhaustiveScenarios(plan.conference, plan.week, plan.open.slice(0, plan.weekGames), plan.open.length, tally.counts)
      );
    }
  };

  const count = Math.min(parts.length, exhaustiveWorkers());
  try {
    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL('../engine/exhaustive.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<ExhaustiveWorkerMessage>) => receive(worker, event.data);
      worker.onerror = (event) => fail(event.message || 'The check failed.');
      workers.push(worker);
    }
  } catch {
    fail("Couldn't start the check in this browser.");
    return stop;
  }
  for (const worker of [...workers]) give(worker);

  return stop;
}
