import { reportQuality } from '../features/designQuality/structureReview.ts';
import type { Project } from '../services/dataContracts';

export type ProjectStatus = Project['status'];

/**
 * A project's state is derived, never authored:
 * a live task wins, then the latest version must satisfy its quality gate, then failed/draft.
 *
 * The stored `status` column used to be written by the client at each step, so an
 * interrupted run left projects stuck in "generating" forever.
 */
export function deriveProjectStatus(
  project: Pick<Project, 'tasks' | 'versions'>,
  activeTaskId?: string | null,
): ProjectStatus {
  const tasks = project.tasks || [];
  const live = (activeTaskId ? tasks.find((task) => task.id === activeTaskId) : undefined)
    ?? tasks.find((task) => task.status === 'generating');
  if (live) return 'generating';
  const version = project.versions?.at(-1);
  if (version) {
    if (version.mode !== 'floorplan') return 'completed';
    const quality = reportQuality([{ name: '全屋总览', imageUrl: version.coverImageUrl, review: version.coverReview },
      ...version.images.map(image => ({ name: image.title, imageUrl: image.imageUrl, review: image.review }))], version.selectedRooms || []);
    return quality.complete ? 'completed' : 'failed';
  }
  const last = tasks[tasks.length - 1];
  if (last?.status === 'failed') return 'failed';
  return 'draft';
}
