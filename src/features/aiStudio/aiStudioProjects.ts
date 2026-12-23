import type { Project, DesignStyle } from '../../services/dataContracts';
import { workspaceDataAdapter } from '../../services/workspaceData';
import type { Result, Session } from './model';

import { studioSourceId as sourceId } from './studioSourceId';

export async function saveStudioResultToProject(session: Session, result: Result, target: string, name: string): Promise<Project> {
  const projectId = target === 'new' ? await sourceId(`studio-project:${session.id}:${result.id}`) : target;
  const projects = await workspaceDataAdapter.loadProjects();
  const selected = projects.find((item) => item.id === projectId);
  if (target !== 'new' && !selected) throw new Error('目标项目已不存在，请重新选择。');
  const versionId = await sourceId(`studio-version:${projectId}:${result.id}`);
  if (selected?.versions.some((item) => item.id === versionId || (item.studioSource?.sessionId === session.id && item.studioSource.resultId === result.id))) return selected;
  const now = new Date().toISOString();
  const styles: Record<string, DesignStyle> = { '现代简约': 'modern', '自然原木': 'minimal', '北欧简约': 'minimal', '奶油暖调': 'cream', '东方雅致': 'chinese' };
  const style = styles[result.brief.style] || 'modern';
  const imageUrl = result.imageUrl || `/ai-studio/examples/${result.scene}.webp`;
  const prompt = [result.brief.space, result.brief.style, result.brief.mood, result.brief.notes].filter(Boolean).join(' · ');
  const version = { id: versionId, mode: 'photo' as const, style, prompt, createdAt: now,
    analysis: result.imageUrl ? '来自 AI 对话创作台的模型生成结果。' : '来自 AI 对话创作台的本地示例结果。', coverImageUrl: imageUrl,
    images: [{ id: versionId, title: 'AI 创作效果图', imageUrl, description: result.brief.notes || undefined }],
    studioSource: { sessionId: session.id, resultId: result.id },
  };
  const task = { id: versionId, mode: 'photo' as const, style, prompt, status: 'completed' as const, startedAt: now, completedAt: now };
  const next: Project = selected ? { ...selected, updatedAt: now, status: 'completed', thumbnail: imageUrl,
    versions: [...selected.versions, version], tasks: [...selected.tasks, task],
  } : { id: projectId, name: name.trim().slice(0, 160) || 'AI 空间方案', spaceType: result.brief.space || '空间',
    style, createdAt: now, updatedAt: now, status: 'completed', thumbnail: imageUrl,
    photoUrls: [], versions: [version], tasks: [task], materialIds: [],
  };
  if (workspaceDataAdapter.saveProject) await workspaceDataAdapter.saveProject(next);
  else if (!await workspaceDataAdapter.saveProjects([next, ...projects.filter((item) => item.id !== projectId)])) throw new Error('项目未能保存，请稍后重试。');
  return next;
}
