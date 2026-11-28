/// <reference lib="webworker" />
/**
 * Runs simulateSeason off the main thread so the UI stays responsive.
 *
 * In:  { type: 'start', games, teams, numSimulations, seed? }
 * Out: { type: 'progress', percent } | { type: 'done', result } | { type: 'error', message }
 *
 * To cancel, the page terminates the worker.
 */

import { simulateSeason } from './monteCarlo';
import type { Game, Team } from './types';

export interface StartMessage {
  type: 'start';
  games: Game[];
  teams: Team[];
  numSimulations: number;
  seed?: number;
}

self.onmessage = (event: MessageEvent<StartMessage>) => {
  const { games, teams, numSimulations, seed } = event.data;
  try {
    const result = simulateSeason(games, teams, {
      numSimulations,
      seed,
      onProgress: (percent) => self.postMessage({ type: 'progress', percent }),
    });
    self.postMessage({ type: 'done', result });
  } catch (err) {
    self.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
