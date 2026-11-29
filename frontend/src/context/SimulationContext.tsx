import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { getAllTeams, getCurrentGames } from '../lib/api';
import type { SimulationResult } from '../engine/monteCarlo';
import type { StartMessage } from '../engine/simulation.worker';

export type SimulationJobStatus = 'running' | 'completed' | 'cancelled' | 'error';

/** The run in progress (or the last one), as the Simulation page shows it. */
export interface SimulationJob {
  status: SimulationJobStatus;
  progress: number;
  message: string;
  num_simulations: number;
}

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

  const stopWorker = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
  };

  useEffect(() => stopWorker, []);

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

    const start: StartMessage = {
      type: 'start',
      games: getCurrentGames(),
      teams: getAllTeams(),
      numSimulations,
    };
    worker.postMessage(start);
  }, []);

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
        clearResult,
      }}
    >
      {children}
    </SimulationContext.Provider>
  );
};
