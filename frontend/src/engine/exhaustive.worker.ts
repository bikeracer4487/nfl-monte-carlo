/// <reference lib="webworker" />
/**
 * Runs one part of enumerateConference off the main thread.
 *
 * In:  { type: 'start', task, ... }
 * Out: { type: 'progress', task, done } | { type: 'done', task, result } | { type: 'error', task, message }
 *
 * A worker takes one task after another. To cancel, the page terminates it.
 */

import { enumerateConference, type ExhaustiveOptions, type ExhaustiveResult, type OpenGame } from './exhaustive';
import type { DecidedGame, Team } from './types';

export interface ExhaustiveStartMessage {
  type: 'start';
  /** Echoed back so the page can tell tasks apart. */
  task: number;
  decided: DecidedGame[];
  open: OpenGame[];
  teams: Team[];
  conference: string;
  weekGames: number;
  fixed?: ExhaustiveOptions['fixed'];
}

export type ExhaustiveWorkerMessage =
  | { type: 'progress'; task: number; done: number }
  | { type: 'done'; task: number; result: ExhaustiveResult }
  | { type: 'error'; task: number; message: string };

self.onmessage = (event: MessageEvent<ExhaustiveStartMessage>) => {
  const { task, decided, open, teams, conference, weekGames, fixed } = event.data;
  const post = (message: ExhaustiveWorkerMessage) => self.postMessage(message);
  try {
    const result = enumerateConference(decided, open, teams, conference, {
      weekGames,
      fixed,
      onProgress: (done) => post({ type: 'progress', task, done }),
    });
    post({ type: 'done', task, result });
  } catch (err) {
    post({ type: 'error', task, message: err instanceof Error ? err.message : String(err) });
  }
};
