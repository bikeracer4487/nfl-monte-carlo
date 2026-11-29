import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { getAllTeams, getCurrentGames } from '../lib/api';
import { runExhaustive } from '../lib/exhaustiveRunner';
import { planExhaustive, type ExhaustivePlan } from '../engine/exhaustive';
import type { SimulationResult } from '../engine/monteCarlo';
import type { ConferenceScenarios } from '../engine/scenarios';
import type { StartMessage } from '../engine/simulation.worker';
import { CONFERENCES, toDecided, type Game } from '../engine/types';

export type SimulationJobStatus = 'running' | 'completed' | 'cancelled' | 'error';

/** The run in progress (or the last one), as the Simulation page shows it. */
export interface SimulationJob {
  status: SimulationJobStatus;
  progress: number;
  message: string;
  num_simulations: number;
}

/**
 * Trying every remaining result for one conference, which is exact where the
 * simulation is an estimate. It starts with a simulation run once few enough
 * games are left, can be asked for a little earlier, and is out of reach
 * before that.
 */
export interface ExactCheck {
  conference: string;
  /** Games to try both ways, and the seasons that makes. */
  games: number;
  seasons: number;
  /** too-many: out of reach. ready: can be started with startExactCheck. */
  state: 'too-many' | 'ready' | 'running' | 'done';
  /** 0-1 while running. */
  progress: number;
  scenarios?: ConferenceScenarios;
}

/** With this many games or fewer the check starts with every simulation run (seconds of work). */
const EXACT_AUTO_GAMES = 22;
/** Up to this many it runs when asked (minutes of work). */
export const EXACT_MAX_GAMES = 28;

/** Changes whenever a result, real or what-if, changes. */
const resultsKey = (games: Game[]): string =>
  games
    .map((g) => {
      const d = toDecided(g);
      return d ? `${g.id}:${d.homeScore}-${d.awayScore}` : '';
    })
    .join('|');

type WorkerMessage =
  | { type: 'progress'; percent: number }
  | { type: 'done'; result: SimulationResult }
  | { type: 'error'; message: string };

interface SimulationContextType {
  result: SimulationResult | null;
  jobData: SimulationJob | null;
  jobError: string | null;
  simulatedAt: Date | null;
  /** Seasons the next run will simulate. Shared by every page with a run button. */
  numSimulations: number;
  setNumSimulations: (next: number) => void;
  startSimulation: (numSimulations: number) => Promise<void>;
  cancelSimulation: () => Promise<void>;
  /** One entry per conference with games left, for the results the last run used. */
  exactChecks: ExactCheck[];
  exactError: string | null;
  /** Start every check that is ready. */
  startExactCheck: () => void;
  cancelExactCheck: () => void;
  clearResult: () => void;
}

const SimulationContext = createContext<SimulationContextType | undefined>(undefined);

// eslint-disable-next-line react-refresh/only-export-components
export const useSimulation = () => {
  const context = useContext(SimulationContext);
  if (!context) {
    throw new Error('useSimulation must be used within a SimulationProvider');
  }
  return context;
};

/** Runs simulations in a Web Worker in the browser. Cancelling terminates the worker. */
export const SimulationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [jobData, setJobData] = useState<SimulationJob | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const [simulatedAt, setSimulatedAt] = useState<Date | null>(null);
  const [numSimulations, setNumSimulations] = useState(10000);
  const workerRef = useRef<Worker | null>(null);

  const [exactChecks, setExactChecks] = useState<ExactCheck[]>([]);
  const [exactError, setExactError] = useState<string | null>(null);
  // The results the checks are for, their plans, the conferences already
  // checked, and the way to stop the workers.
  const exactRef = useRef<{
    key: string;
    plans: ExhaustivePlan[];
    finished: Set<string>;
    stop: (() => void) | null;
  }>({ key: '', plans: [], finished: new Set(), stop: null });

  const stopWorker = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
  };
  const stopExact = () => {
    exactRef.current.stop?.();
    exactRef.current.stop = null;
  };

  useEffect(
    () => () => {
      stopWorker();
      stopExact();
    },
    []
  );

  const patchCheck = (conference: string, patch: Partial<ExactCheck>) =>
    setExactChecks((checks) => checks.map((c) => (c.conference === conference ? { ...c, ...patch } : c)));

  /** Run the checks for the given conferences, after any already running. */
  const runChecks = useCallback((conferences: string[]) => {
    const { finished } = exactRef.current;
    const plans = exactRef.current.plans.filter(
      (p) => conferences.includes(p.conference) && !finished.has(p.conference)
    );
    if (!plans.length || exactRef.current.stop) return;
    setExactError(null);
    for (const p of plans) patchCheck(p.conference, { state: 'running', progress: 0 });
    let left = plans.length;
    exactRef.current.stop = runExhaustive(plans, getAllTeams(), {
      onProgress: (conference, progress) => patchCheck(conference, { progress }),
      onDone: (conference, scenarios) => {
        finished.add(conference);
        patchCheck(conference, { state: 'done', progress: 1, scenarios });
        if (--left === 0) stopExact();
      },
      onError: (message) => {
        exactRef.current.stop = null;
        setExactError(message);
        setExactChecks((checks) => checks.map((c) => (c.state === 'running' ? { ...c, state: 'ready', progress: 0 } : c)));
      },
    });
  }, []);

  /** Line the checks up with the current results, starting the quick ones. */
  const prepareChecks = useCallback(
    (games: Game[]) => {
      const key = resultsKey(games);
      if (key === exactRef.current.key) return;
      stopExact();
      const plans = CONFERENCES.map((conference) => planExhaustive(games, getAllTeams(), conference)).filter(
        (p): p is ExhaustivePlan => p !== null
      );
      exactRef.current = { key, plans, finished: new Set(), stop: null };
      setExactError(null);
      setExactChecks(
        plans.map((p) => ({
          conference: p.conference,
          games: p.open.length,
          seasons: 2 ** p.open.length,
          state: p.open.length <= EXACT_MAX_GAMES ? 'ready' : 'too-many',
          progress: 0,
        }))
      );
      runChecks(plans.filter((p) => p.open.length <= EXACT_AUTO_GAMES).map((p) => p.conference));
    },
    [runChecks]
  );

  const startExactCheck = useCallback(() => {
    runChecks(
      exactRef.current.plans.filter((p) => p.open.length <= EXACT_MAX_GAMES).map((p) => p.conference)
    );
  }, [runChecks]);

  const cancelExactCheck = useCallback(() => {
    if (!exactRef.current.stop) return;
    stopExact();
    setExactChecks((checks) => checks.map((c) => (c.state === 'running' ? { ...c, state: 'ready', progress: 0 } : c)));
  }, []);

  const clearResult = useCallback(() => {
    setResult(null);
    setSimulatedAt(null);
  }, []);

  const startSimulation = useCallback(async (numSimulations: number) => {
    if (workerRef.current) return;
    setJobError(null);
    setResult(null);
    setSimulatedAt(null);
    setJobData({ status: 'running', progress: 0, message: 'Simulating seasons...', num_simulations: numSimulations });

    let worker: Worker;
    try {
      worker = new Worker(new URL('../engine/simulation.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      setJobData(null);
      setJobError("Couldn't start the simulation in this browser.");
      return;
    }
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const msg = event.data;
      if (msg.type === 'progress') {
        setJobData((job) => (job ? { ...job, progress: msg.percent } : job));
      } else if (msg.type === 'done') {
        stopWorker();
        setResult(msg.result);
        setSimulatedAt(new Date());
        setJobData((job) => (job ? { ...job, status: 'completed', progress: 100, message: 'Done' } : job));
      } else {
        stopWorker();
        setJobError(msg.message || 'Simulation failed.');
        setJobData((job) => (job ? { ...job, status: 'error', message: msg.message } : job));
      }
    };
    worker.onerror = (event) => {
      stopWorker();
      setJobError(event.message || 'Simulation failed.');
      setJobData((job) => (job ? { ...job, status: 'error', message: 'Simulation failed.' } : job));
    };

    const games = getCurrentGames();
    const start: StartMessage = {
      type: 'start',
      games,
      teams: getAllTeams(),
      numSimulations,
    };
    worker.postMessage(start);
    prepareChecks(games);
  }, [prepareChecks]);

  const cancelSimulation = useCallback(async () => {
    if (!workerRef.current) return;
    stopWorker();
    setJobData((job) => (job ? { ...job, status: 'cancelled', message: 'Simulation cancelled' } : job));
  }, []);

  return (
    <SimulationContext.Provider
      value={{
        result,
        jobData,
        jobError,
        simulatedAt,
        numSimulations,
        setNumSimulations,
        startSimulation,
        cancelSimulation,
        exactChecks,
        exactError,
        startExactCheck,
        cancelExactCheck,
        clearResult,
      }}
    >
      {children}
    </SimulationContext.Provider>
  );
};
