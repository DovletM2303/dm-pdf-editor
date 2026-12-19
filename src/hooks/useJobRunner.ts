import { useCallback, useEffect, useRef, useState } from 'react';
import { cancelJob, subscribeToJobEvents } from '../lib/engineClient';
import { JobSnapshot } from '../types';

export function useJobRunner() {
  const [job, setJob] = useState<JobSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const isRunning = job?.status === 'queued' || job?.status === 'running';

  const runJob = useCallback(
    async (starter: () => Promise<JobSnapshot>): Promise<JobSnapshot | null> => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setError(null);

      try {
        const initial = await starter();
        setJob(initial);
        let latest: JobSnapshot = initial;

        await subscribeToJobEvents(
          initial.job_id,
          (snapshot) => {
            latest = snapshot;
            setJob(snapshot);
            if (snapshot.status === 'failed' && snapshot.error) {
              setError(snapshot.error);
            }
          },
          controller.signal
        );
        return latest;
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') {
          return null;
        }
        const msg = err instanceof Error ? err.message : 'Job failed.';
        setError(msg);
        return null;
      }
    },
    []
  );

  const cancelActiveJob = useCallback(async (jobId: string) => {
    try {
      const updated = await cancelJob(jobId);
      setJob(updated);
    } catch (err) {
      console.error('Failed to cancel job:', err);
    }
  }, []);

  const resetJob = useCallback(() => {
    abortRef.current?.abort();
    setJob(null);
    setError(null);
  }, []);

  return {
    job,
    isRunning,
    error,
    setError,
    runJob,
    cancelActiveJob,
    resetJob,
  };
}
