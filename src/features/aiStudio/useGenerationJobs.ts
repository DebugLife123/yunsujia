import { useCallback, useEffect, useRef, useState } from 'react';
import { aiStudioOwner, loadAiStudioSession } from '../../services/aiStudioData';
import {
  enqueueAiStudioGeneration,
  listAiStudioGenerationJobs,
  retryAiStudioGeneration,
  type AiStudioGenerationJob,
  type AiStudioGenerationSubmission,
} from '../../services/aiStudioGeneration';
import { fixture, uid, type ReferenceImage, type Session } from './model';
import { defaults } from './generation';

export type StudioJob = Omit<AiStudioGenerationJob, 'status'> & {
  status: AiStudioGenerationJob['status'] | 'submitting' | 'submission-failed';
};

export function isActiveJob(job: StudioJob) {
  return job.status === 'queued' || job.status === 'running' || job.status === 'submitting';
}

export function useGenerationJobs(
  sessionId: string | undefined,
  sessions: { current: Session[] },
  saveQueue: { current: Promise<void> },
  refreshSession: (remote: Session) => void,
) {
  const [jobsBySession, setJobsBySession] = useState<Record<string, StudioJob[]>>({});
  const submissions = useRef(new Map<string, AiStudioGenerationSubmission>());
  const busySessions = useRef(new Set<string>());

  const updateJobs = useCallback((id: string, updates: StudioJob[]) => {
    setJobsBySession((all) => {
      const existing = all[id] ?? [];
      const merged = new Map(existing.map((job) => [job.id, job]));
      for (const job of updates) {
        const previous = merged.get(job.id);
        if (!previous || job.version > previous.version || (job.version === 0 && previous.version === 0)) {
          merged.set(job.id, job);
        }
      }
      if (merged.size === existing.length && existing.every((job) => merged.get(job.id) === job)) return all;
      return { ...all, [id]: [...merged.values()] };
    });
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    const id = sessionId;
    const owner = aiStudioOwner();
    const abort = new AbortController();
    let timer: number;
    const current = () => !abort.signal.aborted && aiStudioOwner() === owner;
    async function poll() {
      try {
        await saveQueue.current;
        if (!current()) return;
        const jobs = await listAiStudioGenerationJobs(id, abort.signal);
        if (!current()) return;
        for (const job of jobs) submissions.current.delete(job.id);
        const results = sessions.current.find((item) => item.id === id)?.results ?? [];
        if (jobs.some((job) => job.status === 'succeeded' && !results.some((result) => result.generationJobId === job.id))) {
          const remote = await loadAiStudioSession(id, abort.signal);
          if (!current()) return;
          refreshSession(remote);
        }
        updateJobs(id, jobs);
      } catch {
        // A network interruption must not change a stored job's state.
      } finally {
        if (current()) timer = window.setTimeout(() => void poll(), 2500);
      }
    }
    void poll();
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [sessionId, sessions, saveQueue, updateJobs, refreshSession]);

  async function submit(id: string, submission: AiStudioGenerationSubmission, save: Promise<void>) {
    if (busySessions.current.has(id)) return;
    const owner = aiStudioOwner();
    const pending: StudioJob = {
      id: submission.id, messageIndex: submission.messageIndex, version: 0,
      updatedAt: new Date().toISOString(), status: 'submitting', error: null,
    };
    busySessions.current.add(id);
    submissions.current.set(submission.id, submission);
    updateJobs(id, [pending]);
    try {
      await save;
      if (aiStudioOwner() !== owner) throw new Error('登录账号已切换，请重新打开创作记录。');
      updateJobs(id, [await enqueueAiStudioGeneration(id, submission)]);
      submissions.current.delete(submission.id);
    } catch (error) {
      updateJobs(id, [{ ...pending, status: 'submission-failed', error: error instanceof Error ? error.message : '提交生成任务失败。' }]);
    } finally {
      busySessions.current.delete(id);
    }
  }

  function generate(session: Session, referenceImage?: ReferenceImage, parentId?: string, editPrompt?: string) {
    const generation = session.generation ?? defaults;
    return submit(session.id, {
      id: uid(),
      brief: session.brief,
      editPrompt,
      generation,
      scenes: Array.from({ length: generation.count }, (_, index) => fixture(session, session.brief, index)),
      referenceImage,
      parentId,
      messageIndex: session.messages.length,
    }, saveQueue.current);
  }

  async function retry(id: string, job: StudioJob, saveTurn: () => Promise<void>) {
    if (job.status === 'submission-failed') {
      const original = submissions.current.get(job.id);
      if (original && !busySessions.current.has(id)) await submit(id, original, saveTurn());
      return;
    }
    if (job.status !== 'failed' || busySessions.current.has(id)) return;
    busySessions.current.add(id);
    try {
      updateJobs(id, [await retryAiStudioGeneration(id, { ...job, status: 'failed' })]);
    } finally {
      busySessions.current.delete(id);
    }
  }

  return { generate, retry, jobs: (sessionId && jobsBySession[sessionId]) || [] };
}
