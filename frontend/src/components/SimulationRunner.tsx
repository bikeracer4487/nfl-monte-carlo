import { useQuery } from '@tanstack/react-query';
import { Loader2, Play } from 'lucide-react';
import { useSimulation } from '../context/SimulationContext';
import { getScheduleStatus } from '../lib/api';
import { Banner, PrimaryButton } from './ui';

/** Notes above a page of simulation results: what-if scores in play, results gone stale. */
export const SimulationBanners = () => {
  const { result, simulatedAt } = useSimulation();
  const { data: scheduleStatus } = useQuery({
    queryKey: ['scheduleStatus'],
    queryFn: getScheduleStatus,
  });

  const isOutOfDate =
    !!result &&
    !!simulatedAt &&
    !!scheduleStatus?.last_updated &&
    new Date(scheduleStatus.last_updated) > simulatedAt;

  return (
    <>
      {scheduleStatus?.has_overrides && <Banner tone="info">Custom schedule overrides active</Banner>}
      {isOutOfDate && (
        <Banner tone="warn">Results out of date due to schedule changes. Run a new simulation.</Banner>
      )}
    </>
  );
};

/**
 * The run controls and the progress of the current run. One run feeds every
 * page that shows simulation results, so each of those pages shows this.
 */
export const SimulationRunner = () => {
  const { jobData, jobError, numSimulations, setNumSimulations, startSimulation, cancelSimulation } =
    useSimulation();

  const isJobActive = jobData?.status === 'running';
  const progressValue = jobData ? jobData.progress ?? 0 : 0;

  return (
    <>
      <div className="mb-8 bg-panel p-5">
        <div className="flex flex-wrap items-end gap-5">
          <div className="min-w-[13rem] max-w-xs flex-1">
            <label htmlFor="num-simulations" className="mb-2 block text-xs font-medium text-mut">
              Number of simulations
            </label>
            <select
              id="num-simulations"
              value={numSimulations}
              onChange={(e) => setNumSimulations(Number(e.target.value))}
              className="w-full border border-white/25 bg-navy-deep px-3 py-2 text-white focus:border-white"
            >
              <option value={1000}>1,000 (Fast)</option>
              <option value={10000}>10,000 (Standard)</option>
              <option value={100000}>100,000 (High Precision)</option>
              <option value={1000000}>1,000,000 (Maximum)</option>
            </select>
          </div>

          <div className="flex items-center gap-4 pl-1">
            <PrimaryButton
              onClick={() => startSimulation(numSimulations)}
              disabled={isJobActive}
              className="min-w-[200px]"
            >
              {isJobActive ? (
                <>
                  <Loader2 className="animate-spin" size={20} />
                  Simulating...
                </>
              ) : (
                <>
                  <Play size={20} />
                  Run simulation
                </>
              )}
            </PrimaryButton>
            {isJobActive && (
              <button
                type="button"
                onClick={() => cancelSimulation()}
                className="border border-white/25 px-4 py-2 font-medium text-white transition-colors hover:border-neg hover:text-neg disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      </div>

      {jobError && (
        <div className="mb-6 border-l-4 border-neg bg-panel px-4 py-3 text-sm font-medium text-neg">
          {jobError}
        </div>
      )}

      {jobData && jobData.status !== 'completed' && (
        <div className="mb-8 space-y-3 bg-panel p-5">
          <div className="flex items-center gap-3">
            {isJobActive ? <Loader2 className="animate-spin text-white" size={24} /> : null}
            <div>
              <h3 className="display text-xl">
                {jobData.status === 'cancelled'
                  ? 'Simulation cancelled'
                  : jobData.status === 'error'
                  ? 'Simulation failed'
                  : 'Simulation in progress'}
              </h3>
              <p className="mt-1 text-sm text-mut">
                {jobData.message ||
                  `Status: ${jobData.status.charAt(0).toUpperCase()}${jobData.status.slice(1)}`}
              </p>
              {isJobActive && (
                <p className="mt-1 text-xs text-mut">
                  Running {jobData.num_simulations.toLocaleString()} simulations.{' '}
                  {jobData.num_simulations >= 1000000
                    ? 'This may take several minutes.'
                    : jobData.num_simulations >= 100000
                    ? 'This may take up to a minute.'
                    : 'This may take a few seconds.'}
                </p>
              )}
            </div>
          </div>

          {isJobActive && (
            <div>
              <div className="mb-2 flex items-center justify-between text-xs text-mut">
                <span>Progress</span>
                <span className="tabular-nums">{progressValue}%</span>
              </div>
              <div className="slant mx-1 h-2.5 overflow-hidden bg-white/15">
                <div
                  className="h-full bg-brand transition-all duration-300"
                  style={{ width: `${progressValue}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
};
