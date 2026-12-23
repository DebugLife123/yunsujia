export type PreparationStep = { id: string; label: string; status: 'waiting' | 'running' | 'done' | 'error' | 'skipped' };
export type ReportPreparation = { status: 'idle' | 'preparing' | 'ready' | 'error'; steps: PreparationStep[]; error?: string };

/** Progress follows completed assets, not elapsed time. Errors always outrank downstream waiting. */
export function reportPreparation(input: {
  enabled: boolean; canStart: boolean; archiveError?: string;
  annotation: boolean; annotationError?: string;
  needsPublic: boolean; publicAnalysis: boolean; publicError?: string;
  document: boolean; documentError?: string;
}): ReportPreparation {
  const error = input.archiveError || input.annotationError || input.publicError || input.documentError;
  const analysesReady = input.annotation && (!input.needsPublic || input.publicAnalysis);
  const steps: PreparationStep[] = [
    { id: 'plan', label: '平面分区与动线解析', status: input.annotation ? 'done' : input.annotationError ? 'error' : input.canStart ? 'running' : 'waiting' },
    { id: 'public', label: '公共空间分析', status: !input.needsPublic ? 'skipped' : input.publicAnalysis ? 'done' : input.publicError ? 'error' : input.canStart && input.annotation ? 'running' : 'waiting' },
    { id: 'document', label: '汇报素材与页面准备', status: input.document ? 'done' : input.documentError ? 'error' : input.canStart && analysesReady ? 'running' : 'waiting' },
  ];
  return { status: !input.enabled ? 'idle' : error ? 'error' : input.document && analysesReady ? 'ready' : 'preparing', steps, error };
}
