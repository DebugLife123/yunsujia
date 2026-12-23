import type { GenerationJob } from './aiClient';
import type { DesignVersion, GenerationTask, Project } from './dataContracts';
import { failPersistentGenerationTask, finishPersistentGenerationTask, generationAssetStore, getPersistentGenerationTask, hasPersistentWorkspaceSession, updatePersistentGenerationTask, workspaceDataAdapter } from './workspaceData';

import { reportMark } from './reportTiming';

export function reportArchive(project: Project, taskId: string, checkpoint?: Pick<GenerationJob, 'stage' | 'coverReady' | 'completedRoomNames' | 'completedRooms' | 'failedRooms'>) {
  const store = generationAssetStore(project.id);
  const keyOf = (job: NonNullable<typeof checkpoint>) => JSON.stringify([job.stage, !!job.coverReady, job.completedRoomNames || [], job.completedRooms, job.failedRooms || []]);
  let last = checkpoint ? keyOf(checkpoint) : '', stopped = false, pending: GenerationJob | undefined, writing = false;
  let finished = false;
  async function drain() {
    writing = true;
    try {
      while (pending && !stopped) {
        const job = pending; pending = undefined;
        const cover = job.cover && await store(job.cover, 'cover.jpg');
        const rooms = [];
        for (const r of job.rooms || []) {
          if (stopped) break;
          rooms.push({ ...r, imageUrl: await store(r.imageUrl, `room-${rooms.length + 1}.jpg`) });
        }
        if (!stopped) await updatePersistentGenerationTask(taskId, {
          stage: job.stage, progress: 25 + Math.floor(70 * job.completedRooms / Math.max(1, job.totalRooms)),
          message: job.message, totalRooms: job.totalRooms, completedRooms: job.completedRooms,
          partialResult: { analysis: job.analysis, cover, coverReview: job.coverReview, identifiedRooms: job.identifiedRooms, selectedRooms: job.selectedRooms, rooms, failedRooms: job.failedRooms },
        });
      }
    } catch (error) { last = ''; console.warn('进度暂未保存', error); }
    finally { writing = false; if (pending && !stopped) void drain(); }
  }
  return {
    progress(job: GenerationJob) {
      if (['completed', 'partial', 'failed'].includes(job.status)) { stopped = true; pending = undefined; return; }
      const key = keyOf(job);
      if (stopped || !hasPersistentWorkspaceSession() || last === key) return;
      last = key; pending = job; if (!writing) void drain();
    },
    async save(version: DesignVersion, task: GenerationTask) {
      stopped = true; pending = undefined;
      const cover = await store(version.coverImageUrl, 'cover.jpg');
      const images = [];
      for (const image of version.images) {
        const versions = [];
        for (const edit of image.versions || []) versions.push({ ...edit, imageUrl: await store(edit.imageUrl, `edit-${edit.id}.jpg`) });
        images.push({ ...image, versions, imageUrl: await store(image.imageUrl, `room-${images.length + 1}.jpg`) });
      }
      const durable = { ...version, coverImageUrl: cover, images };
      const result = { cover, coverReview: version.coverReview, identifiedRooms: version.identifiedRooms, selectedRooms: version.selectedRooms, rooms: images, analysis: version.analysis, warning: version.warning, versionId: version.id };
      if (!finished && hasPersistentWorkspaceSession()) {
        try {
          if (version.warning) await failPersistentGenerationTask(taskId, version.warning, result, durable);
          else await finishPersistentGenerationTask(taskId, result, durable);
        } catch (error) {
          const previous = await getPersistentGenerationTask(taskId);
          if ((previous.result as { versionId?: string } | null)?.versionId !== version.id || !['SUCCEEDED','FAILED'].includes(String(previous.status))) throw error;
        }
        finished = true;
      }
      await workspaceDataAdapter.saveProject!({ ...project, thumbnail: cover, updatedAt: version.createdAt,
        status: version.warning ? 'failed' : 'completed', versions: [...project.versions.filter(v => v.taskId !== taskId), durable],
        tasks: [...project.tasks.filter(t => t.id !== taskId), task] });
      reportMark(taskId, 'project-saved');
    },
  };
}
