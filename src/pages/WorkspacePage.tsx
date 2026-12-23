import { useProjectAssetReader, readProjectVersion } from '../services/projectAssetReader';
import PlanComparison from '../components/PlanComparison';
import { reportPreparation } from '../features/conceptReport/preparation';
import { usePreparedReport } from '../features/conceptReport/usePreparedReport';
import { prepareAutomaticPublicAnalysis } from '../features/conceptReport/automaticPublicAnalysis';
import { prepareAutomaticPlanAnnotation } from '../features/conceptReport/automaticPlanAnnotation';
import { reportAvailability } from '../features/conceptReport/availability';
import { scopeDraftKey, loadScopeDraft, saveScopeDraft, clearScopeDraft } from '../features/conceptReport/scopeDraft';
import ConceptReport from '../features/conceptReport/ConceptReport';
import { defaultRenderRooms, validProjectName, roomKind } from '../features/conceptReport/scope';
import { reportQuality, type StructureReview } from '../features/designQuality/structureReview';
import { styleOptions } from '../features/styleLibrary/workspaceStyles';
import { readImage, takeInspirationPlan, type PlanImageMeta } from '../services/inspirationPlan';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAppStore, type DesignStyle } from '../stores/appStore';
import { analyzeFloorPlan, editRoomImage, generateDesign, resumeGenerationJob, retryGenerationRooms, toSupportedImageDataUrl, type GenerationJob, type IdentifiedRoom, type PlanSource } from '../services/aiClient';
import { clearRunningSnapshot, deleteDesignHistory, listDesignHistory, loadRunningSnapshot, saveDesignHistory, saveRunningSnapshot, type DesignHistoryRecord } from '../services/designHistory';
import { loadBudgetSnapshot } from '../services/budgetSnapshot';
import RoomImageEditor, { type RoomImageVersion } from '../components/RoomImageEditor';
import { canonicalAssetUrl, createPersistentGenerationTask, failPersistentGenerationTask, generationAssetStore, readGenerationImage, getPersistentGenerationTask, hasPersistentWorkspaceSession, persistWorkspaceProject, startPersistentGenerationTask, updatePersistentGenerationTask } from '../services/workspaceData';
import { reportArchive } from '../services/reportArchive';
import { reportMark } from '../services/reportTiming';
import { clearActiveGeneration, isActiveGenerationFresh, patchActiveGeneration, readActiveGeneration, writeActiveGeneration } from '../services/generationTracker';
import type { Project, DesignVersion, GenerationTask } from '../services/dataContracts';
import { createId } from '../utils/id';
import './WorkspacePage.css';
import ResidentialBoard from './ResidentialBoard';

type Stage = 1 | 2 | 3 | 4;
type UploadedFile = { name: string; size: string; preview: string };
type WorkKind = 'submitting' | 'recognizing' | 'generating' | null;
type GenerationInput = { analysis: string; rooms: IdentifiedRoom[]; selectedRooms: string[] };
type GenerationContext = { floorPlan: string; source: PlanSource; style: DesignStyle; imageMeta?: PlanImageMeta; styleReferenceImage?: string };
type GeneratePlanRunner = (input: GenerationInput, taskId: string, baseProject: Project, context?: GenerationContext) => Promise<void>;
type ReportResult = { name: string; imageUrl: string; review?: StructureReview; versions?: RoomImageVersion[]; currentVersionId?: string };
function formatSize(bytes: number) { return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`; }
function newId() { return createId(); }
function makeRoomReferenceCrop(source: string, bounds: NonNullable<IdentifiedRoom['bounds']>) {
  return new Promise<string>((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(new Error('户型图局部裁切失败。'));
    image.onload = () => {
      const rawLeft = Math.max(0, Math.floor(bounds.x * image.naturalWidth));
      const rawTop = Math.max(0, Math.floor(bounds.y * image.naturalHeight));
      const rawWidth = Math.max(1, Math.floor(bounds.width * image.naturalWidth));
      const rawHeight = Math.max(1, Math.floor(bounds.height * image.naturalHeight));
      // 保留少量相邻墙体和开口，帮助模型判断边界，但不把整张户型图再次拼进来。
      const paddingX = Math.max(12, Math.floor(rawWidth * 0.12));
      const paddingY = Math.max(12, Math.floor(rawHeight * 0.12));
      const left = Math.max(0, rawLeft - paddingX);
      const top = Math.max(0, rawTop - paddingY);
      const right = Math.min(image.naturalWidth, rawLeft + rawWidth + paddingX);
      const bottom = Math.min(image.naturalHeight, rawTop + rawHeight + paddingY);
      const cropWidth = Math.max(1, right - left);
      const cropHeight = Math.max(1, bottom - top);
      const maxDimension = 1600;
      const scale = Math.min(1, maxDimension / Math.max(cropWidth, cropHeight));
      const canvas = document.createElement('canvas');
      const width = Math.max(1, Math.round(cropWidth * scale));
      const height = Math.max(1, Math.round(cropHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) return reject(new Error('无法创建空间参考图。'));
      canvas.width = width;
      canvas.height = height;
      context.drawImage(image, left, top, cropWidth, cropHeight, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.88));
    }; image.src = source;
  });
}


export default function WorkspacePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { selectedStyle, setSelectedStyle, loadProjects } = useAppStore();
  const routeSourceType: PlanSource = searchParams.get('source') === 'cad' ? 'cad' : 'floorplan';
  const [sourceOverride, setSourceOverride] = useState<{ route: PlanSource; value: PlanSource } | null>(null);
  const sourceType = sourceOverride?.route === routeSourceType ? sourceOverride.value : routeSourceType;
  const [stage, setStage] = useState<Stage>(1);
  const [uploadSetupRequested, setUploadSetupRequested] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [preparedAnalysis, setPreparedAnalysis] = useState<GenerationInput | null>(null);
  const [nameSaving, setNameSaving] = useState(false);
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [imageData, setImageData] = useState('');
  const [imageMeta, setImageMeta] = useState<PlanImageMeta | null>(null);
  const [rooms, setRooms] = useState<IdentifiedRoom[]>([]);
  const [selectedRooms, setSelectedRooms] = useState<string[]>([]);
  const [results, setResults] = useState<ReportResult[]>([]);
  const [history, setHistory] = useState<DesignHistoryRecord[]>([]);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const [publicAnalysis, setPublicAnalysis] = useState<{ key: string; url?: string; error?: string }>({ key: '' });
  const [analysisRetry, setAnalysisRetry] = useState(0);
  const [annotationRetry, setAnnotationRetry] = useState(0);
  const [documentRetry, setDocumentRetry] = useState(0);
  const [planAnnotation, setPlanAnnotation] = useState<{ key: string; url?: string; error?: string }>({ key: '' });
  const [editingRoom, setEditingRoom] = useState<{ index: number; instruction?: string } | null>(null);
  const [qualitySaving, setQualitySaving] = useState(false);
  const [historyMessage, setHistoryMessage] = useState('');
  const [workKind, setWorkKind] = useState<WorkKind>(null);
  const [matchedReference, setMatchedReference] = useState<string | undefined>();
  const [matched, setMatched] = useState(false);
  const openedVersion = useRef<string | null>(null);
  const [generationProgress, setGenerationProgress] = useState<GenerationJob | null>(null);
  const [generationJobId, setGenerationJobId] = useState<string | null>(null);
  const [taskRecoveryError, setTaskRecoveryError] = useState('');
  /** A resume that still needs a fresh recognition pass before it can continue. */
  const [pendingResume, setPendingResume] = useState<{ project: Project; task: GenerationTask; floorPlan: string; source: PlanSource } | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const recoveryTaskRef = useRef<string | null>(null);
  /** Task started by this tab; keeps the mount-recovery effect from hijacking a live run. */
  const activeTaskRef = useRef<string | null>(null);
  /** Tasks already handed to the recovery flow in this mount, so it retries once at most. */
  const recoveredTaskRef = useRef<Set<string>>(new Set());
  /**
   * Recovery can run for minutes, so its lifetime follows the mounted component instead of
   * the recovering effect. Under StrictMode the effect is torn down and re-run on mount,
   * which used to abort the first recovery and let a dedupe guard swallow the retry.
   */
  const mountedRef = useRef(false);
  const [reconnect, setReconnect] = useState<(() => void) | null>(null);
  const waitForReconnect = useCallback(() => new Promise<void>(resolve => {
    const retry = () => {
      window.clearTimeout(timer);
      if (mountedRef.current) setReconnect(null);
      resolve();
    };
    const timer = window.setTimeout(retry, 15_000);
    if (mountedRef.current) setReconnect(() => retry);
  }), []);
  const [archiveState, setArchiveState] = useState<{ id: string; status: 'saving' | 'saved' | 'error' } | null>(null);
  const retryArchive = useRef<(() => void) | null>(null);
  const visibleArchive = useRef('');
  const saveReport = useCallback((id: string, save: () => Promise<void>) => {
    visibleArchive.current = id;
    let busy = false;
    const run = async () => {
      if (busy) return;
      busy = true;
      setArchiveState({ id, status: 'saving' });
      try {
        await save();
        clearActiveGeneration(id);
        void clearRunningSnapshot(id).catch(() => undefined);
        if (mountedRef.current && visibleArchive.current === id) setArchiveState({ id, status: 'saved' });
        void loadProjects().catch(console.warn);
      } catch (error) {
        console.warn('方案归档失败', error);
        if (mountedRef.current && visibleArchive.current === id) setArchiveState({ id, status: 'error' });
      } finally { busy = false; }
    };
    retryArchive.current = run;
    void run();
  }, [loadProjects]);
  useEffect(() => {
    if (stage !== 3 || workKind || !visibleArchive.current) return;
    const id = visibleArchive.current, mark = `report:${id}:preview-interactive`;
    if (!performance.getEntriesByName(mark).length) reportMark(id, 'preview-interactive');
  }, [stage, workKind]);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  /** Throttles progress writes to the tracker. */
  const progressTrackerRef = useRef(0);
  const generatePlanRef = useRef<GeneratePlanRunner | null>(null);
  const readProjectAsset = useProjectAssetReader();
  const savedProjects = useAppStore((state) => state.projects);
  const isWorking = workKind !== null;
  const [message, setMessage] = useState('');
  const requestedStyle = searchParams.get('style');
  const routeStyle = styleOptions.some((style) => style.key === requestedStyle) ? requestedStyle as DesignStyle : null;
  const [styleOverride, setStyleOverride] = useState<{ route: string | null; value: DesignStyle } | null>(null);
  const workflowStyle = styleOverride?.route === requestedStyle ? styleOverride.value : routeStyle ?? selectedStyle;
  const activeStyle = useMemo(() => styleOptions.find((style) => style.key === workflowStyle) ?? styleOptions[0], [workflowStyle]);
  const routeMatchesStyle = routeStyle === activeStyle.key;
  const preferences = [['色调', searchParams.get('tone')], ['光线', searchParams.get('light')], ['材质', searchParams.get('material')]].filter((entry): entry is [string, string] => routeMatchesStyle && Boolean(entry[1]));
  const authUserId = useAppStore((state) => state.authSession?.user.id || 'anonymous');
  const budgetSnapshot = useMemo(() => loadBudgetSnapshot(authUserId), [authUserId]);
  const hasRouteTemplate = searchParams.has('template') || searchParams.has('style');

  const [draftKey] = useState(() => scopeDraftKey(authUserId, `${routeSourceType}:${requestedStyle || ''}`));
  const [restoreDraft] = useState(() => !searchParams.has('projectId') && !searchParams.has('taskId') && !searchParams.has('upload') && !readActiveGeneration());
  const [draftLoaded, setDraftLoaded] = useState(!restoreDraft);
  useEffect(() => {
    let cancelled = false;
    if (!restoreDraft) return;
    loadScopeDraft(draftKey).then(draft => {
      if (cancelled || !draft) return;
      setProjectName(draft.projectName); setImageData(draft.floorPlan); setImageMeta(draft.imageMeta); setFile(draft.file);
      setPreparedAnalysis(draft.analysis); setRooms(draft.analysis?.rooms || []); setSelectedRooms(draft.selectedRooms);
      setStyleOverride({ route: requestedStyle, value: draft.style }); setSelectedStyle(draft.style);
      setSourceOverride({ route: routeSourceType, value: draft.source }); setMatched(draft.matched); setMatchedReference(draft.reference);
    }).catch(() => { if (!cancelled) setMessage('未能读取本地草稿，请重新上传图纸。'); })
      .finally(() => { if (!cancelled) setDraftLoaded(true); });
    return () => { cancelled = true; };
  }, [draftKey, restoreDraft, requestedStyle, routeSourceType, setSelectedStyle]);
  useEffect(() => {
    if (!draftLoaded || stage !== 1 || !imageData) return;
    void saveScopeDraft(draftKey, { projectName, floorPlan: imageData, imageMeta, file, analysis: preparedAnalysis,
      selectedRooms, style: workflowStyle, source: sourceType, matched, reference: matchedReference })
      .catch(() => setMessage('当前选择尚未保存到本地，请勿刷新；仍可继续生成。'));
  }, [draftLoaded, draftKey, stage, imageData, imageMeta, file, projectName, preparedAnalysis, selectedRooms, workflowStyle, sourceType, matched, matchedReference]);




  useEffect(() => {
    void listDesignHistory().then(records => setHistory(current => [...current, ...records.filter(record => !current.some(item => item.id === record.id))])).catch((error: unknown) => {
      setHistoryMessage(error instanceof Error ? error.message : '读取本地方案记录失败。');
    });
  }, []);

  useEffect(() => {
    const requestedProject = searchParams.get('projectId');
    const requestedVersion = searchParams.get('versionId');
    const requestedTask = searchParams.get('taskId');
    if (!requestedProject || !savedProjects.length) return;
    const project = savedProjects.find((item) => item.id === requestedProject);
    if (requestedTask && visibleArchive.current === requestedTask) return;
    const savedVersion = requestedTask ? project?.versions.find(v => v.taskId === requestedTask) : project?.versions.find((item) => item.id === requestedVersion) || project?.versions.at(-1);
    if (!project || !savedVersion || openedVersion.current === `${project.id}:${savedVersion.id}`) return;
    let active = true;
    const open = async () => {
      // One missing historical edit must not prevent opening the rest of the report.
      const readAvailable = (url: string) => readProjectAsset(url).catch(() => url);
      const [version, floorPlan] = await Promise.all([readProjectVersion(savedVersion, readAvailable), readAvailable(project.floorPlanUrl || '')]);
      if (!active) return;
      openedVersion.current = `${project.id}:${version.id}`;
      const record: DesignHistoryRecord = {
        id: version.id, name: project.name, createdAt: version.createdAt,
        style: version.style, source: version.source || 'floorplan', floorPlan, analysis: version.floorPlanAnalysis || version.analysis, planAnnotationUrl: version.planAnnotationUrl, publicAnalysis: version.publicAnalysis,
        rooms: version.identifiedRooms || [], selectedRooms: version.selectedRooms || [], warning: version.warning,
        generationJobId: version.taskId,
        results: [{ name: '全屋总览', imageUrl: version.coverImageUrl, review: version.coverReview }, ...version.images.map((image) => ({ name: image.title, imageUrl: image.imageUrl, review: image.review, versions: image.versions, currentVersionId: image.currentVersionId }))],
      };
      setProjectId(project.id);
      setProjectName(project.name);
      setFile(null);
      setImageData(record.floorPlan);
      setRooms(record.rooms);
      setSelectedRooms(record.selectedRooms);
      setResults(record.results);
      setGenerationJobId(version.taskId || null);
      setGenerationProgress(null);
      setTaskRecoveryError('');
      setSourceOverride({ route: routeSourceType, value: record.source });
      setStyleOverride({ route: requestedStyle, value: version.style });
      setSelectedStyle(version.style);
      setActiveHistoryId(record.id);
      setHistory((current) => [record, ...current.filter((item) => item.id !== record.id)]);
      setStage(3);
      setMessage('');
    };
    void open().catch(() => { if (active) setMessage('方案图片暂时无法读取，请刷新重试。'); });
    return () => { active = false; };
  }, [readProjectAsset, searchParams, savedProjects, requestedStyle, routeSourceType, setSelectedStyle]);

  const recoverPersistentTask = useCallback(async (project: Project, task: GenerationTask, isActive: () => boolean) => {
    if (recoveryTaskRef.current === task.id) return;
    recoveryTaskRef.current = task.id;
    setProjectId(project.id);
    setProjectName(project.name);

    setStyleOverride({ route: requestedStyle, value: task.style });
    setSelectedStyle(task.style);
    setSourceOverride({ route: routeSourceType, value: project.spaceType.startsWith('CAD') ? 'cad' : 'floorplan' });
    setStage(2);
    setTaskRecoveryError('');
    setWorkKind(task.status === 'generating' ? task.prompt.toLowerCase().includes('floor plan recognition') ? 'recognizing' : 'generating' : null);
    setMessage('');
    try {
      const floorPlanUrl = await readProjectAsset(project.floorPlanUrl || '');
      if (!isActive()) return;
      project = { ...project, floorPlanUrl };
      setImageData(floorPlanUrl);
      let remote: Record<string, unknown> = {};
      if (hasPersistentWorkspaceSession()) {
        try {
          remote = await getPersistentGenerationTask(task.id);
        } catch (error) {
          // 项目任务接口短暂不可用时，仍然可以用本地阶段和 AI 网关任务继续恢复。
          console.warn('Could not load persistent task state; falling back to the local task snapshot.', error);
        }
      }
      const partial = remote.result && typeof remote.result === 'object' ? remote.result as Record<string, unknown> : {};
      const partialRooms = await Promise.all((Array.isArray(partial.rooms) ? partial.rooms as (NonNullable<GenerationJob['rooms']>[number] & { title?: string })[] : []).filter(r => r.imageUrl).map(async r => ({ ...r, name: r.name || r.title || '', imageUrl: await readGenerationImage(r.imageUrl) })));
      const partialCover = typeof partial.cover === 'string' ? await readGenerationImage(partial.cover) : '';
      const remoteStatus = String(remote.status || '').toUpperCase();
      const remoteStage = String(remote.stage || '').toLowerCase();
      const archived = !!partialCover && typeof partial.versionId === 'string' && ['SUCCEEDED', 'FAILED'].includes(remoteStatus);
      if (!archived && ((task.status === 'failed' && remoteStatus !== 'SUCCEEDED') || remoteStatus === 'FAILED')) {
        const partialResults: ReportResult[] = [
          ...(partialCover ? [{ name: '全屋总览', imageUrl: partialCover, review: partial.coverReview as StructureReview | undefined }] : []),
          ...partialRooms.map((room) => ({ name: room.name, imageUrl: room.imageUrl, review: room.review })),
        ];
        const errorMessage = String(task.error || remote.error || '任务已失败，可重新上传后发起新任务。');
        setGenerationJobId(task.id);
        setGenerationProgress({
          id: task.id, requestId: task.id, status: 'failed', stage: String(remote.stage || 'failed'),
          message: String(remote.progressMessage || errorMessage),
          completedRooms: Number(remote.completedRooms || partialRooms.length),
          totalRooms: Number(remote.totalRooms || partialRooms.length),
          coverReady: Boolean(partial.cover), rooms: partialRooms, cover: partialCover || undefined, coverReview: partial.coverReview as StructureReview | undefined,
          failedRooms: Array.isArray(partial.failedRooms) ? partial.failedRooms as string[] : undefined,
          error: errorMessage,
        });
        setResults(partialResults);
        setTaskRecoveryError(errorMessage);
        setMessage('');
        clearActiveGeneration(task.id);
        void clearRunningSnapshot(task.id).catch(() => undefined);
        return;
      }
      const taskSource = project.spaceType.startsWith('CAD') ? 'cad' : 'floorplan';
      const persistedStage = remoteStage || task.stage;
      const shouldResumeRecognition = task.status === 'generating'
        && (persistedStage === 'queued' || persistedStage === 'recognizing' || persistedStage === 'plan-analysis');
      if (shouldResumeRecognition) {
        const snapshot = await loadRunningSnapshot(task.id).catch(() => null);
        const floorPlan = snapshot?.floorPlan || await toSupportedImageDataUrl(project.floorPlanUrl || '');
        setImageData(floorPlan);
        // Prefer the analysis already stored on the task, then the local snapshot. Without
        // either, stop and ask: re-running recognition costs a credit, so a reload must not
        // pay for it silently.
        const remoteRooms = Array.isArray(partial.rooms) && partial.rooms.length ? partial.rooms as IdentifiedRoom[] : null;
        const remoteAnalysis = typeof partial.analysis === 'string' ? partial.analysis : '';
        const cached: GenerationInput | null = remoteAnalysis && remoteRooms?.length
          ? { analysis: remoteAnalysis, rooms: remoteRooms, selectedRooms: snapshot?.stage === 'awaiting-scope' && partial.scopeConfirmed !== true ? snapshot.selectedRooms : Array.isArray(partial.selectedRooms) ? partial.selectedRooms as string[] : snapshot?.selectedRooms || defaultRenderRooms(remoteRooms) }
          : snapshot?.analysis && snapshot.rooms?.length
            ? { analysis: snapshot.analysis, rooms: snapshot.rooms, selectedRooms: snapshot.selectedRooms || defaultRenderRooms(snapshot.rooms) }
            : null;
        if (!cached) {
          if (!isActive()) return;
          setStage(2);
          setWorkKind(null);
          setPendingResume({ project, task, floorPlan, source: taskSource });
          setTaskRecoveryError('上次识别还没有完成。继续会重新识别户型空间，并消耗 1 积分。');
          return;
        }
        cached.selectedRooms = defaultRenderRooms(cached.rooms);
        await updatePersistentGenerationTask(task.id, { stage: 'generating', progress: 20, message: '户型空间识别完成，正在准备全屋效果图', completedRooms: 0, totalRooms: cached.selectedRooms.length, partialResult: { analysis: cached.analysis, rooms: cached.rooms, selectedRooms: cached.selectedRooms } });
        setRooms(cached.rooms);
        setSelectedRooms(cached.selectedRooms);
        const runGeneration = generatePlanRef.current;
        if (!runGeneration) throw new Error('生成工作流尚未准备好，请稍后重试。');
        await runGeneration(cached, task.id, project, { floorPlan, source: taskSource, style: task.style });
        return;
      }
      const previous = {
        type: 'floorplan' as const,
        cover: partialCover, coverReview: partial.coverReview as StructureReview | undefined,
        identifiedRooms: Array.isArray(partial.identifiedRooms) ? partial.identifiedRooms as IdentifiedRoom[] : undefined,
        selectedRooms: Array.isArray(partial.selectedRooms) ? partial.selectedRooms as string[] : undefined,
        analysis: typeof partial.analysis === 'string' ? partial.analysis : '',
        rooms: partialRooms,
      };
      const archive = reportArchive(project, task.id, { stage: remoteStage, coverReady: !!partialCover, completedRoomNames: partialRooms.map(r => r.name), completedRooms: partialRooms.length, failedRooms: Array.isArray(partial.failedRooms) ? partial.failedRooms : [] });
      const reportProgress = (job: GenerationJob) => {
        if (!isActive()) return;
        setWorkKind('generating');
        setGenerationProgress(job);
        const now = Date.now();
        if (now - progressTrackerRef.current > 3000) {
          progressTrackerRef.current = now;
          patchActiveGeneration({
            stage: job.stage, message: job.message,
            completedRooms: job.completedRooms, totalRooms: job.totalRooms,
          });
        }
        archive.progress(job);
      };
      let result: Awaited<ReturnType<typeof resumeGenerationJob>>;
      try {
        result = archived ? { ...previous, jobId: task.id, warning: typeof partial.warning === 'string' ? partial.warning : undefined } : await resumeGenerationJob(task.id, previous, reportProgress, waitForReconnect);
      } catch (error) {
        const remoteStatus = String(remote.status || '').toUpperCase();
        if (remoteStatus !== 'SUCCEEDED' || !previous.cover) throw error;
        result = { type: 'floorplan' as const, cover: previous.cover, coverReview: previous.coverReview, identifiedRooms: previous.identifiedRooms, selectedRooms: previous.selectedRooms, analysis: previous.analysis, rooms: previous.rooms || [], jobId: task.id };
      }
      if (!isActive()) return;
      const generatedResults: ReportResult[] = [{ name: '全屋总览', imageUrl: result.cover, review: result.coverReview }, ...result.rooms.map((room) => ({
        name: room.name, imageUrl: room.imageUrl, review: room.review,
        versions: [{ id: newId(), parentVersionId: null, imageUrl: room.imageUrl, instruction: '', createdAt: new Date().toISOString(), model: 'original-generation', review: room.review }],
      }))];
      const storedVersion = project.versions.find((item) => item.taskId === task.id);
      if (storedVersion) {
        const existingVersion = await readProjectVersion(storedVersion, url => readProjectAsset(url).catch(() => url));
        if (!isActive()) return;
        setGenerationJobId(task.id);
        setRooms(existingVersion.identifiedRooms || []);
        setSelectedRooms(existingVersion.selectedRooms || []);
        setResults([{ name: '全屋总览', imageUrl: existingVersion.coverImageUrl, review: existingVersion.coverReview }, ...existingVersion.images.map((image) => ({ name: image.title, imageUrl: image.imageUrl, review: image.review, versions: image.versions, currentVersionId: image.currentVersionId }))]);
        setActiveHistoryId(existingVersion.id);
        setHistory(current => [{ id: existingVersion.id, name: project.name, createdAt: existingVersion.createdAt,
          style: existingVersion.style, source: existingVersion.source || 'floorplan', floorPlan: project.floorPlanUrl || '', analysis: existingVersion.analysis,
          rooms: existingVersion.identifiedRooms || [], selectedRooms: existingVersion.selectedRooms || [], warning: existingVersion.warning, generationJobId: task.id,
          results: [{ name: '全屋总览', imageUrl: existingVersion.coverImageUrl, review: existingVersion.coverReview }, ...existingVersion.images.map(image => ({ name: image.title, imageUrl: image.imageUrl, review: image.review, versions: image.versions, currentVersionId: image.currentVersionId }))],
        }, ...current.filter(record => record.id !== existingVersion.id)]);
        setStage(3);
        setWorkKind(null);
        setMessage('');
        clearActiveGeneration(task.id);
        void clearRunningSnapshot(task.id).catch(() => undefined);
        return;
      }
      const completedAt = new Date().toISOString();
      const versionId = typeof partial.versionId === 'string' ? partial.versionId : task.id;
      const source = project.spaceType.startsWith('CAD') ? 'cad' : 'floorplan';
      const identifiedRooms: IdentifiedRoom[] = result.identifiedRooms || result.rooms.map((room) => ({ name: room.name, description: room.description, status: 'identified' }));
      const recoveredSelection = result.selectedRooms || identifiedRooms.map(room => room.name);
      const warning = result.warning;
      const version: DesignVersion = {
        id: versionId, mode: 'floorplan', style: task.style, prompt: task.prompt, createdAt: completedAt,
        analysis: result.analysis, coverImageUrl: result.cover, coverReview: result.coverReview,
        images: result.rooms.map((room) => ({ id: newId(), title: room.name, imageUrl: room.imageUrl, description: room.description, review: room.review })),
        taskId: task.id, source, floorPlanAnalysis: result.analysis, identifiedRooms, selectedRooms: recoveredSelection, warning,
      };
      const nextTask: GenerationTask = { ...task, status: warning ? 'failed' : 'completed', stage: warning ? 'failed' : 'completed', completedAt, error: warning, result: { versionId, roomCount: result.rooms.length, coverReady: true } };
      if (!isActive()) return;
      setGenerationJobId(result.jobId || task.id);
      setRooms(identifiedRooms);
      setSelectedRooms(recoveredSelection);
      setResults(generatedResults);
      setStage(3);
      setMessage('');
      setWorkKind(null);
      saveReport(task.id, () => archive.save(version, nextTask));
      const record: DesignHistoryRecord = {
        id: version.id, name: project.name,
        createdAt: completedAt, style: task.style, source, floorPlan: project.floorPlanUrl || '', analysis: result.analysis,
        rooms: identifiedRooms, selectedRooms: recoveredSelection, warning, generationJobId: result.jobId || task.id, results: generatedResults,
      };
      setActiveHistoryId(record.id);
      await saveDesignHistory(record).then(() => setHistory((current) => [record, ...current.filter((item) => item.id !== record.id)])).catch(() => undefined);
    } catch (error) {
      // A failed recovery must release the stored pointer, otherwise every later visit to
      // the workspace resurrects the same dead task.
      clearActiveGeneration(task.id);
      if (isActive()) {
        const recoveryMessage = error instanceof Error ? `任务进度恢复失败：${error.message}` : '任务进度暂时无法恢复，请稍后重试。';
        setTaskRecoveryError(recoveryMessage);
        setMessage(recoveryMessage);
        setWorkKind(null);
      }
    } finally {
      if (recoveryTaskRef.current === task.id) recoveryTaskRef.current = null;
    }
  }, [readProjectAsset, saveReport, requestedStyle, routeSourceType, setSelectedStyle, waitForReconnect]);

  /**
   * Continues a task whose recognition never finished. Kept behind an explicit click so a
   * reload cannot silently spend another recognition call.
   */
  const resumeWithRecognition = useCallback(async () => {
    const pending = pendingResume;
    if (!pending) return;
    setPendingResume(null);
    setTaskRecoveryError('');
    setMessage('');
    activeTaskRef.current = pending.task.id;
    recoveryTaskRef.current = pending.task.id;
    setWorkKind('recognizing');
    try {
      const analysis = await analyzeFloorPlan(pending.floorPlan, pending.source);
      const selected = defaultRenderRooms(analysis.rooms);
      const input = { ...analysis, selectedRooms: selected };
      await updatePersistentGenerationTask(pending.task.id, { stage: 'generating', progress: 20,
        message: '已自动确定公共空间和卧室，正在生成', completedRooms: 0, totalRooms: selected.length,
        partialResult: { ...input, scopeConfirmed: true } });
      setRooms(analysis.rooms); setSelectedRooms(selected);
      const runGeneration = generatePlanRef.current;
      if (!runGeneration) throw new Error('生成工作流尚未准备好，请稍后重试。');
      await runGeneration(input, pending.task.id, pending.project, { floorPlan: pending.floorPlan, source: pending.source, style: pending.task.style });
    } catch (error) {
      clearActiveGeneration(pending.task.id);
      setWorkKind(null);
      setTaskRecoveryError(error instanceof Error ? `继续生成失败：${error.message}` : '继续生成失败，请稍后重试。');
      setPendingResume(pending);
    } finally {
      if (recoveryTaskRef.current === pending.task.id) recoveryTaskRef.current = null;
      if (activeTaskRef.current === pending.task.id) activeTaskRef.current = null;
    }
  }, [pendingResume]);

  useEffect(() => {
    const requestedProject = searchParams.get('projectId');
    const requestedTask = searchParams.get('taskId');
    if (!requestedProject || !requestedTask || !savedProjects.length) return;
    if (activeTaskRef.current || recoveryTaskRef.current || visibleArchive.current === requestedTask) return;
    if (recoveredTaskRef.current.has(requestedTask)) return;
    const project = savedProjects.find((item) => item.id === requestedProject);
    const task = project?.tasks.find((item) => item.id === requestedTask);
    if (!project || !task || task.status === 'completed' || project.versions.some(v => v.taskId === requestedTask)) return;
    recoveredTaskRef.current.add(requestedTask);
    void recoverPersistentTask(project, task, () => mountedRef.current);
  }, [recoverPersistentTask, searchParams, savedProjects]);

  // Reload recovery: the URL usually carries the ids, but when it does not (history
  // rewrite blocked, link opened in a new tab) fall back to the stored pointer.
  useEffect(() => {
    if (searchParams.get('taskId')) return;
    if (!savedProjects.length) return;
    const pointer = readActiveGeneration();
    if (!pointer) return;
    if (activeTaskRef.current || recoveryTaskRef.current) return;
    if (recoveredTaskRef.current.has(pointer.taskId)) return;
    if (!isActiveGenerationFresh(pointer)) { clearActiveGeneration(pointer.taskId); return; }
    const project = savedProjects.find((item) => item.id === pointer.projectId);
    const task = project?.tasks.find((item) => item.id === pointer.taskId);
    if (!project || !task || task.status !== 'generating') { clearActiveGeneration(pointer.taskId); return; }
    recoveredTaskRef.current.add(pointer.taskId);
    void recoverPersistentTask(project, task, () => mountedRef.current);
  }, [recoverPersistentTask, searchParams, savedProjects]);

  const selectFile = async (nextFile?: File) => {
    if (!nextFile || !draftLoaded) return false;
    try { const { data, meta } = await readImage(nextFile); if (stage === 3) reset(); setMatched(false); setMatchedReference(undefined); setFile({ name: nextFile.name, size: formatSize(nextFile.size), preview: data }); setImageData(data); setImageMeta(meta); setPreparedAnalysis(null); setRooms([]); setSelectedRooms([]); setResults([]); setStage(1); setTaskRecoveryError(''); setMessage(''); setUploadSetupRequested(true); return true; }
    catch (error) { setMessage(error instanceof Error ? error.message : '图片读取失败。'); return false; }
  };
  const prepareGeneration = async () => {
    if (!draftLoaded || isWorking) return;
    try { validProjectName(projectName); } catch (error) { setMessage((error as Error).message); return; }
    if (!imageData) { setMessage('请先上传户型图片。'); return; }
    await runRecognition(imageData, imageMeta, matchedReference);
  };

  const renameProject = async () => {
    if (nameSaving || qualitySaving || (archiveState?.id === generationJobId && archiveState?.status !== 'saved')) return;
    setMessage(''); setNameSaving(true);
    try {
      const name = validProjectName(projectName);
      const current = savedProjects.find(p => p.id === projectId);
      if (current) { await persistWorkspaceProject({ ...current, name, updatedAt: new Date().toISOString() }); await loadProjects(); }
      const versionIds = new Set([activeHistoryId, ...(current?.versions.map(v => v.id) || [])]);
      const records = history.filter(r => versionIds.has(r.id));
      await Promise.all(records.map(record => saveDesignHistory({ ...record, name })));
      setHistory(h => h.map(r => versionIds.has(r.id) ? { ...r, name } : r));
      setProjectName(name);
    } catch (error) { setMessage(error instanceof Error ? error.message : '名称保存失败'); }
    finally { setNameSaving(false); }
  };
  const runRecognition = async (planImage = imageData, meta = imageMeta, styleReferenceImage?: string) => {
    if (!planImage) { setMessage('请先上传户型图片。'); return; }
    try { validProjectName(projectName); } catch (error) { setMessage((error as Error).message); return; }
    setStage(2); setWorkKind('submitting'); setGenerationProgress(null); setGenerationJobId(null); setTaskRecoveryError(''); setMessage('');
    const now = new Date().toISOString();
    const persistentProjectId = newId();
    let taskId = newId();
    let task: GenerationTask = { id: taskId, mode: 'floorplan', style: workflowStyle, prompt: `${sourceType} floor plan recognition and whole-home generation`, status: 'generating', stage: 'recognizing', startedAt: now };
    const project: Project = { id: persistentProjectId, name: validProjectName(projectName), spaceType: sourceType === 'cad' ? 'CAD 全屋设计' : '户型图全屋设计', style: workflowStyle, createdAt: now, updatedAt: now, status: 'generating', floorPlanUrl: planImage, photoUrls: [], versions: [], tasks: [], materialIds: [] };
    let persistedProject: Project;
    try {
      persistedProject = await persistWorkspaceProject(project);
      const remoteTask = await createPersistentGenerationTask(persistentProjectId, { mode: 'floorplan', source: sourceType, style: workflowStyle, prompt: task.prompt, stage: 'queued' });
      if (remoteTask?.id && typeof remoteTask.id === 'string') taskId = remoteTask.id;
      task = { ...task, id: taskId };
      if (remoteTask) await startPersistentGenerationTask(taskId);
      persistedProject = { ...persistedProject, tasks: [...persistedProject.tasks.filter(t => t.id !== taskId), task] };
      await persistWorkspaceProject(persistedProject);
      setProjectId(persistentProjectId);
      void clearScopeDraft(draftKey).catch(() => undefined);
      activeTaskRef.current = taskId;
      writeActiveGeneration({
        taskId, projectId: persistentProjectId,
        mode: hasPersistentWorkspaceSession() ? 'api' : 'local',
        style: workflowStyle, source: sourceType, startedAt: now, stage: 'recognizing', progress: 5,
      });
      // Keep the task id in the URL so a reload can find the run even before the
      // backend pointer is read back.
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        next.set('projectId', persistentProjectId);
        next.set('taskId', taskId);
        return next;
      }, { replace: true });
      await loadProjects();
    } catch (error) {
      setStage(1); setWorkKind(null);
      setMessage(error instanceof Error ? `项目初始化失败：${error.message}` : '项目初始化失败，请稍后重试。');
      return;
    }
    try {
      setWorkKind('recognizing');
      const result = preparedAnalysis || await analyzeFloorPlan(planImage, sourceType, meta || undefined);
      const selected = defaultRenderRooms(result.rooms);
      await updatePersistentGenerationTask(taskId, { stage: 'generating', progress: 20, message: '户型空间识别完成，正在准备全屋效果图', completedRooms: 0, totalRooms: selected.length, partialResult: { analysis: result.analysis, rooms: result.rooms, selectedRooms: selected, scopeConfirmed: true } });
      setRooms(result.rooms);
      setSelectedRooms(selected);
      patchActiveGeneration({ stage: 'generating', progress: 20 });
      if (!hasPersistentWorkspaceSession()) {
        void saveRunningSnapshot({
          id: taskId, taskId, projectId: persistentProjectId, style: workflowStyle, source: sourceType,
          floorPlan: planImage, analysis: result.analysis, rooms: result.rooms, selectedRooms: selected,
          stage: 'generating', progress: 20, completedRooms: 0, totalRooms: selected.length,
          updatedAt: new Date().toISOString(),
        }).catch(() => undefined);
      }
      setStage(2);
      task = { ...task, stage: 'generating' };
      persistedProject = { ...persistedProject, updatedAt: new Date().toISOString(), tasks: [...persistedProject.tasks.filter(t => t.id !== taskId), task] };
      await persistWorkspaceProject(persistedProject).catch((error: unknown) => {
        console.warn('Could not persist the generation-stage checkpoint; continuing the active workflow.', error);
      });
      await generatePlan({ analysis: result.analysis, rooms: result.rooms, selectedRooms: selected }, taskId, persistedProject, { floorPlan: planImage, source: sourceType, style: workflowStyle, imageMeta: meta || undefined, styleReferenceImage });
    }
    catch (error) {
      console.error('Floor-plan recognition failed:', error);
      setStage(1);
      setMessage(error instanceof Error ? `户型识别失败：${error.message}` : '户型识别失败，请检查图片后重试。');
      const failedTask = { ...task, status: 'failed' as const, stage: 'failed' as const, completedAt: new Date().toISOString(), error: error instanceof Error ? error.message : '户型识别失败' };
      await failPersistentGenerationTask(taskId, failedTask.error || '户型识别失败').catch(() => undefined);
      await persistWorkspaceProject({ ...persistedProject, updatedAt: failedTask.completedAt, status: 'failed', tasks: [failedTask] }).then(loadProjects).catch(() => undefined);
    }
    finally { setWorkKind(null); if (activeTaskRef.current === taskId) activeTaskRef.current = null; }
  };
  const generatePlan = async (input: GenerationInput, taskId: string, baseProject: Project, context?: GenerationContext) => {
    const planImage = context?.floorPlan || imageData;
    const planSource = context?.source || sourceType;
    const planStyle = context?.style || workflowStyle;
    const planTemplate = styleOptions.find(style => style.id === searchParams.get('template') && style.key === planStyle) ?? styleOptions.find((style) => style.key === planStyle);
    if (!planImage) { setMessage('请先上传户型图片。'); setStage(1); return; }
    activeTaskRef.current = taskId;
    setWorkKind('generating'); setGenerationProgress(null); setMessage(''); setResults([]); setStage(2);
    const sourcePrompt = planSource === 'cad' ? '输入来源为 CAD 导出的住宅平面图，严格参考图中墙体、门窗和尺寸标注。' : '输入来源为住宅户型图，严格参考图中可见的房间边界与空间连接。';
    const prompt = [sourcePrompt, planTemplate?.prompt, planStyle === routeStyle && searchParams.get('brief')?.slice(0, 420), ...(planStyle === routeStyle ? preferences : []).map(([label, value]) => `${label}:${value}`), `户型识别结果：${input.analysis}`, `识别空间：${input.rooms.map((room) => `${room.name}${room.suggestedName ? `（候选：${room.suggestedName}）` : ''}（${room.description}；${room.evidence?.map((item) => item.detail).join('、') || '无额外可见证据'}）`).join('；')}`].filter(Boolean).join('。');
    let latestProgress: GenerationJob | undefined;
    try {
      const roomReferenceImages = await Promise.all(input.rooms.filter((room) => input.selectedRooms.includes(room.name) && room.bounds).map(async (room) => ({ name: room.name, image: await makeRoomReferenceCrop(planImage, room.bounds!) })));
      const archive = reportArchive(baseProject, taskId);
      const reportProgress = (job: GenerationJob) => {
        latestProgress = job;
        setGenerationProgress(job);
        const progress = 25 + Math.floor(70 * Math.min(1, job.completedRooms / Math.max(job.totalRooms, 1)));
        const now = Date.now();
        if (now - progressTrackerRef.current > 3000) {
          progressTrackerRef.current = now;
          patchActiveGeneration({
            stage: job.stage, progress, message: job.message,
            completedRooms: job.completedRooms, totalRooms: job.totalRooms,
          });
          if (!hasPersistentWorkspaceSession()) {
            void saveRunningSnapshot({
              id: taskId, taskId, projectId: baseProject.id, style: planStyle, source: planSource,
              floorPlan: planImage, analysis: input.analysis, rooms: input.rooms, selectedRooms: input.selectedRooms,
              stage: job.stage || 'generating', progress, message: job.message,
              completedRooms: job.completedRooms, totalRooms: job.totalRooms, updatedAt: new Date().toISOString(),
            }).catch(() => undefined);
          }
        }
        archive.progress(job);
      };
      await updatePersistentGenerationTask(taskId, { stage: 'generating', progress: 25, message: '正在生成全屋总览和分空间效果图', completedRooms: 0, totalRooms: input.selectedRooms.length });
      let result: Awaited<ReturnType<typeof generateDesign>>;
      try {
        result = await generateDesign({ mode: 'floorplan', style: planStyle, styleReferenceImage: context?.styleReferenceImage, templateId: planTemplate?.id, referenceAssetId: planTemplate?.referenceAssetId, prompt, floorPlan: planImage, imageMeta: context?.imageMeta || imageMeta || undefined, source: planSource, analysis: input.analysis, rooms: input.rooms, selectedRooms: input.selectedRooms, roomReferenceImages, taskId }, reportProgress, waitForReconnect);
      } catch (error) {
        // The gateway keeps one job per task id. When this task already has a job (a second
        // resume submitting it again), attach to that job instead of failing the run.
        if (!(error instanceof Error) || !/已处理|already|duplicate|conflict/i.test(error.message)) throw error;
        result = await resumeGenerationJob(taskId, { type: 'floorplan', cover: '', analysis: input.analysis, rooms: [] }, reportProgress, waitForReconnect);
      }
      if (result.type !== 'floorplan') throw new Error('返回结果类型不正确。');
      setGenerationJobId(result.jobId || taskId);
      const generatedResults: ReportResult[] = [{ name: '全屋总览', imageUrl: result.cover, review: result.coverReview }, ...result.rooms.map((room) => {
        const originalVersion: RoomImageVersion = { id: newId(), parentVersionId: null, imageUrl: room.imageUrl, instruction: '', createdAt: new Date().toISOString(), model: 'original-generation', review: room.review };
        return { name: room.name, imageUrl: room.imageUrl, review: room.review, versions: [originalVersion], currentVersionId: originalVersion.id };
      })];
      setResults(generatedResults);
      setMessage('');
      setStage(3);
      setWorkKind(null);
      const completedAt = new Date().toISOString();
      const versionId = taskId;
      const task: GenerationTask = { ...baseProject.tasks[0], status: result.warning ? 'failed' : 'completed', stage: result.warning ? 'failed' : 'completed', completedAt, error: result.warning, result: { versionId, roomCount: generatedResults.length - 1, coverReady: true } };
      const version: DesignVersion = { id: versionId, mode: 'floorplan', style: planStyle, prompt, createdAt: completedAt, analysis: result.analysis, coverImageUrl: result.cover, coverReview: result.coverReview, images: generatedResults.slice(1).map((item) => ({ id: newId(), title: item.name, imageUrl: item.imageUrl, description: input.rooms.find((room) => room.name === item.name)?.description, review: item.review, versions: item.versions, currentVersionId: item.currentVersionId })), taskId, source: planSource, floorPlanAnalysis: input.analysis, identifiedRooms: input.rooms, selectedRooms: input.selectedRooms, warning: result.warning };
      saveReport(taskId, () => archive.save(version, task));
      const record: DesignHistoryRecord = {
        id: version.id, name: baseProject.name, createdAt: completedAt,
        style: planStyle, source: planSource, floorPlan: planImage, analysis: result.analysis, rooms: input.rooms, selectedRooms: input.selectedRooms, warning: result.warning, generationJobId: result.jobId, results: generatedResults,
      };
      setActiveHistoryId(record.id);
      try {
        await saveDesignHistory(record);
        setHistory((current) => [record, ...current]);
        setHistoryMessage('');
      } catch (error) {
        setHistoryMessage(error instanceof Error ? `本次方案已生成，但本地记录保存失败：${error.message}` : '本次方案已生成，但本地记录保存失败。');
      }
    } catch (error) {
      console.error('Whole-home generation failed:', error);
      const issue = error instanceof Error ? '方案生成失败：' + error.message : '方案生成失败，请稍后重试。';
      if (latestProgress?.cover || latestProgress?.rooms?.length) { setStage(2); setTaskRecoveryError(issue); }
      else { setStage(1); setMessage(issue); }
      clearActiveGeneration(taskId);
      void clearRunningSnapshot(taskId).catch(() => undefined);
      const completedAt = new Date().toISOString();
      const task: GenerationTask = { ...baseProject.tasks[0], status: 'failed', stage: 'failed', completedAt, error: error instanceof Error ? error.message : '方案生成失败' };
      await failPersistentGenerationTask(task.id, task.error || '方案生成失败', latestProgress ? { cover: latestProgress.cover, coverReview: latestProgress.coverReview, identifiedRooms: input.rooms, selectedRooms: input.selectedRooms, rooms: latestProgress.rooms, failedRooms: latestProgress.failedRooms } : undefined).catch(() => undefined);
      await persistWorkspaceProject({ ...baseProject, updatedAt: completedAt, status: 'failed', tasks: [task] }).then(loadProjects).catch(() => undefined);
    }
    finally { setWorkKind(null); }
  };
  useEffect(() => { generatePlanRef.current = generatePlan; });
  const uploadToken = searchParams.get('upload');
  const startPreparedPlan = useEffectEvent((token: string | null) => {
    const prepared = takeInspirationPlan(token);
    if (!prepared) return;
    setMatched(true);
    setMatchedReference(prepared.styleReferenceImage);
    setFile({ name: prepared.name, size: formatSize(prepared.bytes), preview: prepared.data });
    setImageData(prepared.data);
    setImageMeta(prepared.meta);
    setPreparedAnalysis(null); setRooms([]); setSelectedRooms([]); setStage(1);
    setMessage('图纸与参考风格已带入，请填写项目名称后生成方案。');
  });
  useEffect(() => { startPreparedPlan(uploadToken); }, [uploadToken]);

  const retryFailedRooms = async () => {
    if (isWorking || !generationJobId || !results[0]) return;
    setStage(3);
    const record = history.find((item) => item.id === activeHistoryId);
    const previous = { type: 'floorplan' as const, cover: results[0].imageUrl, coverReview: results[0].review, identifiedRooms: rooms, selectedRooms, analysis: record?.analysis || generationProgress?.analysis || '', rooms: results.slice(1).map(({ name, imageUrl, review }) => ({ name, imageUrl, description: rooms.find((room) => room.name === name)?.description || '', review })) };
    setWorkKind('generating'); setMessage('');
    try {
      const updated = await retryGenerationRooms(generationJobId, previous, setGenerationProgress, waitForReconnect);
      const existing = new Set(results.slice(1).map((item) => item.name));
      const additions: ReportResult[] = updated.rooms.filter((room) => !existing.has(room.name)).map((room) => {
        const version: RoomImageVersion = { id: createId(), parentVersionId: null, imageUrl: room.imageUrl, instruction: '', createdAt: new Date().toISOString(), model: 'original-generation', review: room.review };
        return { name: room.name, imageUrl: room.imageUrl, review: room.review, versions: [version], currentVersionId: version.id };
      });
      const nextResults = [{ ...results[0], review: updated.coverReview || results[0].review }, ...results.slice(1), ...additions];
      setResults(nextResults);
      setStage(3);
      setMessage('');
      if (record) {
        const nextRecord = { ...record, results: nextResults, warning: updated.warning };
        try {
          await saveDesignHistory(nextRecord);
          setHistory((current) => current.map((item) => item.id === record.id ? nextRecord : item));
          const project = savedProjects.find((item) => item.id === projectId);
          const version = project?.versions.find((item) => item.id === record.id);
          const task = project?.tasks.find((item) => item.id === generationJobId);
          if (project && version && task) {
            const completedAt = new Date().toISOString();
            const nextVersion: DesignVersion = {
              ...version,
              warning: updated.warning,
              images: nextResults.slice(1).map((item) => ({ id: newId(), title: item.name, imageUrl: item.imageUrl, description: rooms.find((room) => room.name === item.name)?.description, review: item.review, versions: item.versions, currentVersionId: item.currentVersionId })),
            };
            const nextTask: GenerationTask = { ...task, status: updated.warning ? 'failed' : 'completed', stage: updated.warning ? 'failed' : 'completed', completedAt, error: updated.warning };
            await persistWorkspaceProject({ ...project, updatedAt: completedAt, status: updated.warning ? 'failed' : 'completed', versions: project.versions.map((item) => item.id === version.id ? nextVersion : item), tasks: project.tasks.map((item) => item.id === task.id ? nextTask : item) });
            await loadProjects();
          }
        }
        catch (error) { setHistoryMessage(error instanceof Error ? `重试结果已显示，但记录保存失败：${error.message}` : '重试结果保存失败。'); }
      }
    } catch (error) { setMessage(error instanceof Error ? `空间重试失败：${error.message}` : '空间重试失败。'); }
    finally { setWorkKind(null); }
  };
  const openHistoryRecord = (record: DesignHistoryRecord) => {
    setGenerationProgress(null);
    setMatched(false); setMatchedReference(undefined);
    setFile(null); setPreparedAnalysis(null); setProjectName(savedProjects.find(p => p.versions.some(v => v.id === record.id))?.name || record.name); setProjectId(savedProjects.find(p => p.versions.some(v => v.id === record.id))?.id || null);
    setActiveHistoryId(record.id);
    setStyleOverride({ route: requestedStyle, value: record.style });
    setSelectedStyle(record.style);
    setSourceOverride({ route: routeSourceType, value: record.source });
    setImageData(record.floorPlan);
    setImageMeta(null);
    setRooms(record.rooms);
    setSelectedRooms(record.selectedRooms);
    setResults(record.results);
    setGenerationJobId(record.generationJobId || null);
    setStage(3);
    setMessage('');
  };
  const roomVersions = (item: ReportResult, index: number): RoomImageVersion[] => item.versions?.length ? item.versions : [{ id: `${activeHistoryId || 'legacy'}-${index}-original`, parentVersionId: null, imageUrl: item.imageUrl, instruction: '', createdAt: history.find((record) => record.id === activeHistoryId)?.createdAt || '1970-01-01T00:00:00.000Z', model: 'original-generation', review: item.review }];
  const saveUpdatedRecord = async (record: DesignHistoryRecord) => {
    const quality = reportQuality(record.results, record.selectedRooms);
    const warning = quality.complete ? undefined : '部分图片待确认、需修改或尚未生成，正式汇报仅包含已验收图片。';
    const nextRecord = { ...record, warning };
    const project = savedProjects.find(p => p.id === projectId);
    const version = project?.versions.find(v => v.id === record.id);
    if (hasPersistentWorkspaceSession() && (!project || !version)) throw new Error('方案正在归档，请保存完成后再确认或编辑。');
    if (project && version) {
      const images = record.results.slice(1).map((item, index) => ({ id: version.images.find(i => i.title === item.name)?.id || newId(), title: item.name, imageUrl: item.imageUrl,
        description: record.rooms.find(r => r.name === item.name)?.description, review: item.review, versions: item.versions || roomVersions(item, index), currentVersionId: item.currentVersionId }));
      const nextVersion = { ...version, coverReview: record.results[0]?.review, images, warning };
      await persistWorkspaceProject({ ...project, updatedAt: new Date().toISOString(), status: quality.complete ? 'completed' : 'failed',
        versions: project.versions.map(v => v.id === version.id ? nextVersion : v),
        tasks: project.tasks.map(t => t.id === version.taskId ? { ...t, status: quality.complete ? 'completed' : 'failed', stage: quality.complete ? 'completed' : 'failed', error: warning } : t) });
      await loadProjects();
    }
    await saveDesignHistory(nextRecord);
    setResults(nextRecord.results);
    setStage(3);
    setHistory(current => current.map(item => item.id === record.id ? nextRecord : item));
    setMessage('');
  };
  const saveRoomVersion = async (version: RoomImageVersion, index: number, restore = false) => {
    if (!activeHistoryId) throw new Error('当前方案记录尚未就绪，请重新打开方案后再编辑。');
    const record = history.find((item) => item.id === activeHistoryId);
    if (!record) throw new Error('未找到当前方案记录，未修改原图。');
    const updatedResults = [...results];
    const item = updatedResults[index + 1];
    if (!item) throw new Error('空间图已变化，请关闭编辑器后重试。');
    const versions = roomVersions(item, index);
    updatedResults[index + 1] = {
      ...item,
      imageUrl: version.imageUrl,
      review: version.review,
      versions: restore ? versions : [...versions, version],
      currentVersionId: version.id,
    };
    const updatedRecord = { ...record, results: updatedResults };
    setQualitySaving(true);
    try { await saveUpdatedRecord(updatedRecord); } finally { setQualitySaving(false); }
  };
  const removeHistoryRecord = async (id: string) => {
    try {
      await deleteDesignHistory(id);
      setHistory((current) => current.filter((record) => record.id !== id));
    } catch (error) {
      setHistoryMessage(error instanceof Error ? error.message : '删除方案记录失败。');
    }
  };
  const reset = () => {
    void clearScopeDraft(draftKey).catch(() => undefined);
    openedVersion.current = null;
    visibleArchive.current = ''; retryArchive.current = null; setArchiveState(null);
    setMatched(false); setMatchedReference(undefined); setProjectId(null);
    clearActiveGeneration();
    setPendingResume(null);
    // Drop the ids too: otherwise a later reload re-enters the old task from the URL.
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('projectId');
      next.delete('taskId');
      next.delete('versionId');
      next.delete('upload');
      return next;
    }, { replace: true });
    setProjectName(''); setPreparedAnalysis(null); setFile(null); setImageData(''); setImageMeta(null); setRooms([]); setSelectedRooms([]); setResults([]); setGenerationProgress(null); setGenerationJobId(null); setTaskRecoveryError(''); setActiveHistoryId(null); setEditingRoom(null); setStage(1); setMessage('');
  };

  const archiveStatus = archiveState?.status;
  const archivingThis = archiveState !== null && archiveState.id === generationJobId;
  const archiveNotice = archivingThis ? <div className="desk-save" role="status">
    {archiveStatus === 'saving' ? '正在保存到我的项目…' : archiveStatus === 'saved' ? '已保存到我的项目' : <>方案保存暂未完成。<button className="desk-link" onClick={() => retryArchive.current?.()}>重试保存</button></>}
  </div> : null;
  const project = savedProjects.find(item => item.id === projectId);
  const retryAvailable = Boolean(generationJobId && (generationProgress?.failedRooms?.length || selectedRooms.some(name => !results.slice(1).some(r => r.name === name)))
    && (!archivingThis || (archiveStatus === 'saved' && project?.versions.some(v => v.id === activeHistoryId))));
  const quality = reportAvailability(results, selectedRooms);
  const annotationKey = `${authUserId}:${projectId || 'local'}:${activeHistoryId || ''}`;
  const annotationVersion = savedProjects.find(p => p.id === projectId)?.versions.find(v => v.id === activeHistoryId);
  const annotationRecord = history.find(r => r.id === activeHistoryId);
  const savedAnnotation = annotationVersion?.planAnnotationUrl || annotationRecord?.planAnnotationUrl;
  const annotationUrl = savedAnnotation || (planAnnotation.key === annotationKey ? planAnnotation.url : undefined);
  const annotationError = planAnnotation.key === annotationKey ? planAnnotation.error : undefined;
  const canPrepareAnnotation = stage >= 3 && !!activeHistoryId && quality.canReport && !isWorking && (!archivingThis || archiveStatus === 'saved')
    && (!!annotationVersion || (!hasPersistentWorkspaceSession() && !!annotationRecord));
  const annotationPending = stage >= 3 && quality.canReport && !annotationUrl && !annotationError;
  const saveAnnotation = useEffectEvent(async (image: string, owner: string, targetProjectId: string | null, versionId: string) => {
    if (authUserId !== owner) throw new Error('账号已切换，本次平面解析结果不会写入其他账号。');
    const durable = targetProjectId ? await generationAssetStore(targetProjectId)(image, 'plan-analysis.png') : image;
    const latest = useAppStore.getState().projects.find(p => p.id === targetProjectId);
    if (latest) {
      if (!latest.versions.some(v => v.id === versionId)) throw new Error('方案版本已变更，平面解析未写入。');
      await persistWorkspaceProject({ ...latest, updatedAt: new Date().toISOString(), versions: latest.versions.map(v => v.id === versionId ? { ...v, planAnnotationUrl: durable } : v) });
    } else if (hasPersistentWorkspaceSession()) throw new Error('项目暂不可用，平面解析未保存。');
    if (latest) await loadProjects();
    const record = history.find(r => r.id === versionId);
    if (record) {
      try { await saveDesignHistory({ ...record, planAnnotationUrl: durable }); }
      catch (error) { if (!latest) throw error; setHistoryMessage('平面解析已保存到项目，本地缓存暂未更新。'); }
      setHistory(items => items.map(r => r.id === versionId ? { ...r, planAnnotationUrl: durable } : r));
    }
    return durable;
  });
  useEffect(() => {
    if (!canPrepareAnnotation || savedAnnotation || !activeHistoryId || !imageData) return;
    let active = true;
    const owner = authUserId, targetProjectId = projectId, versionId = activeHistoryId;
    setPlanAnnotation({ key: annotationKey });
    prepareAutomaticPlanAnnotation(annotationKey, imageData, rooms, image => saveAnnotation(image, owner, targetProjectId, versionId))
      .then(url => { if (active) setPlanAnnotation({ key: annotationKey, url }); })
      .catch(error => { if (active) setPlanAnnotation({ key: annotationKey, error: error instanceof Error ? error.message : '平面解析暂未完成。' }); });
    return () => { active = false; };
  }, [canPrepareAnnotation, savedAnnotation, annotationKey, activeHistoryId, imageData, rooms, authUserId, projectId, annotationRetry]);
  const publicRoom = quality.rooms.find(r => roomKind(r.name) === 'public');
  const publicSource = publicRoom ? canonicalAssetUrl(publicRoom.imageUrl) : '';
  const analysisKey = `${annotationKey}:${publicSource}`;
  const savedPublicAnalysis = annotationVersion?.publicAnalysis || annotationRecord?.publicAnalysis;
  const savedAnalysisUrl = savedPublicAnalysis?.sourceImage === publicSource ? savedPublicAnalysis.imageUrl : undefined;
  const publicAnalysisUrl = savedAnalysisUrl || (publicAnalysis.key === analysisKey ? publicAnalysis.url : undefined);
  const publicAnalysisError = publicAnalysis.key === analysisKey ? publicAnalysis.error : undefined;
  const publicAnalysisPending = stage >= 3 && !!publicRoom && !publicAnalysisUrl && !publicAnalysisError;
  const savePublicAnalysis = useEffectEvent(async (image: string, owner: string, targetProjectId: string | null, versionId: string, sourceImage: string, roomName: string) => {
    if (authUserId !== owner) throw new Error('账号已切换，公共区分析未写入。');
    const durable = targetProjectId ? await generationAssetStore(targetProjectId)(image, 'public-space-analysis.png') : image;
    const latest = useAppStore.getState().projects.find(p => p.id === targetProjectId);
    const asset = { imageUrl: durable, sourceImage, roomName };
    if (latest) {
      const version = latest.versions.find(v => v.id === versionId);
      if (!version || !version.images.some(r => r.title === roomName && canonicalAssetUrl(r.imageUrl) === sourceImage)) throw new Error('公共区效果图已变更，请重试分析。');
      await persistWorkspaceProject({ ...latest, updatedAt: new Date().toISOString(), versions: latest.versions.map(v => v.id === versionId ? { ...v, publicAnalysis: asset } : v) });
    } else if (hasPersistentWorkspaceSession()) throw new Error('项目暂不可用，公共区分析未保存。');
    if (latest) await loadProjects();
    const record = history.find(r => r.id === versionId);
    if (record) {
      try { await saveDesignHistory({ ...record, publicAnalysis: asset }); }
      catch (error) { if (!latest) throw error; setHistoryMessage('公共区分析已保存到项目，本地缓存暂未更新。'); }
      setHistory(items => items.map(r => r.id === versionId ? { ...r, publicAnalysis: asset } : r));
    }
    return durable;
  });
  useEffect(() => {
    if (!canPrepareAnnotation || !annotationUrl || !publicRoom || !activeHistoryId || savedAnalysisUrl) return;
    let active = true;
    const owner = authUserId, targetProjectId = projectId, versionId = activeHistoryId;
    setPublicAnalysis({ key: analysisKey });
    prepareAutomaticPublicAnalysis(analysisKey, publicSource, publicRoom.name, activeStyle.name, image => savePublicAnalysis(image, owner, targetProjectId, versionId, publicSource, publicRoom.name))
      .then(url => { if (active) setPublicAnalysis({ key: analysisKey, url }); })
      .catch(error => { if (active) setPublicAnalysis({ key: analysisKey, error: error instanceof Error ? error.message : '公共区爆炸分析暂未完成。' }); });
    return () => { active = false; };
  }, [canPrepareAnnotation, annotationUrl, publicSource, publicRoom?.name, activeStyle.name, activeHistoryId, savedAnalysisUrl, analysisKey, authUserId, projectId, analysisRetry]);
  const reportProjectName = project?.name || projectName || history.find(r => r.id === activeHistoryId)?.name || '未命名项目';
  const reportInput = useMemo(() => ({
    projectName: reportProjectName, floorPlan: imageData,
    planAnnotationUrl: annotationUrl, publicAnalysisUrl, rooms, selectedRooms, results, style: activeStyle,
  }), [reportProjectName, imageData, annotationUrl, publicAnalysisUrl, rooms, selectedRooms, results, activeStyle]);
  const preparedReport = usePreparedReport(reportInput, annotationKey,
    canPrepareAnnotation && !!annotationUrl && (!publicRoom || !!publicAnalysisUrl) && !qualitySaving && !nameSaving, documentRetry);
  const preparation = reportPreparation({
    enabled: stage >= 3 && !isWorking && quality.canReport, canStart: canPrepareAnnotation,
    archiveError: archivingThis && archiveStatus === 'error' ? '项目保存暂未完成，请重试保存后继续整理汇报。' : undefined,
    annotation: !!annotationUrl, annotationError, needsPublic: !!publicRoom,
    publicAnalysis: !!publicAnalysisUrl, publicError: publicAnalysisError,
    document: !!preparedReport?.doc, documentError: preparedReport?.error,
  });
  const retryReport = () => {
    if (archivingThis && archiveStatus === 'error') { retryArchive.current?.(); return; }
    if (annotationError) { setPlanAnnotation({ key: annotationKey }); setAnnotationRetry(n => n + 1); }
    if (publicAnalysisError) { setPublicAnalysis({ key: analysisKey }); setAnalysisRetry(n => n + 1); }
    if (preparedReport?.error) setDocumentRetry(n => n + 1);
  };
  const reportReady = () => { if (preparation.status !== 'ready' || qualitySaving || nameSaving) return; setStage(4); window.scrollTo(0, 0); };
  return <div className="workspace-page"><div className="workspace-main">
    {!draftLoaded && stage === 1 && <p role="status">正在恢复本地草稿…</p>}
    {stage < 4 && (stage !== 1 || draftLoaded) && <ResidentialBoard key={stage === 1 ? 'upload' : projectId || 'current'}
      uploadSetupRequested={uploadSetupRequested} onUploadSetupHandled={() => setUploadSetupRequested(false)}
      canImport={draftLoaded && !isWorking && !qualitySaving && !annotationPending && !publicAnalysisPending && (stage === 1 || (stage === 3 && (!archivingThis || archiveStatus === 'saved')))}
      stage={stage as 1|2|3} busy={isWorking || !draftLoaded} submitting={workKind === 'submitting'} reconnect={reconnect} recoverable={Boolean(project?.tasks.some(t => t.status === 'generating') && hasPersistentWorkspaceSession())} recognizing={workKind === 'recognizing'}
      projectName={projectName}
      onProjectName={setProjectName} onSaveProjectName={stage === 3 ? renameProject : undefined} nameSaving={nameSaving || qualitySaving || annotationPending || publicAnalysisPending || (archivingThis && archiveStatus !== 'saved')}
      identifiedRooms={rooms}
      floorPlan={imageData} fileLabel={file && `${file.name} · ${file.size}` || undefined}
      style={activeStyle} options={styleOptions} matched={matched} reference={matchedReference}
      reportPreparation={preparation} onRetryReport={retryReport}
      results={results} progress={generationProgress} rooms={selectedRooms} issue={taskRecoveryError || message} recovery={Boolean(taskRecoveryError)}
      onFile={selectFile} onStyle={key => { setStyleOverride({ route: requestedStyle, value: key }); setSelectedStyle(key); setMatchedReference(undefined); setMatched(false); }}
      onGenerate={() => void prepareGeneration()} onReport={reportReady} onReset={reset}
      onEdit={stage === 3 && !isWorking && !qualitySaving && !nameSaving && !annotationPending && !publicAnalysisPending && (!archivingThis || archiveStatus === 'saved') && history.some(r => r.id === activeHistoryId) ? (index, instruction) => setEditingRoom({ index, instruction }) : undefined}
      qualityBusy={qualitySaving || nameSaving}
      compare={cover => <PlanComparison original={imageData} render={cover} title="全屋"/>}
      resume={pendingResume && !isWorking ? resumeWithRecognition : undefined}
      retryRooms={stage === 3 && retryAvailable && !annotationPending && !publicAnalysisPending ? retryFailedRooms : undefined}
      archive={archiveNotice || (stage === 3 && project?.versions.some(v=>v.id === activeHistoryId) ? <div className="desk-save">已保存到我的项目</div> : null)}
      extras={<>{stage === 1 && !hasRouteTemplate && budgetSnapshot && <details><summary>已带入预算参考 · {budgetSnapshot.area}㎡</summary><p>{budgetSnapshot.finishLabel}档 · ¥{budgetSnapshot.lowWan.toFixed(1)}–{budgetSnapshot.highWan.toFixed(1)} 万　<Link to="/budget">重新试算</Link></p></details>}
        {historyMessage && <p role="status">{historyMessage}</p>}
        {stage === 1 && history.length > 0 && <details><summary>最近生成 · {history.length} 份本地方案</summary><div className="design-history-list">{history.map(record => <article key={record.id} className="design-history-item"><button className="history-open" onClick={()=>openHistoryRecord(record)}><img src={record.results[0]?.imageUrl} alt=""/><span>{record.name}</span></button><button className="history-delete" aria-label={`删除${record.name}`} onClick={()=>void removeHistoryRecord(record.id)}>×</button></article>)}</div></details>}</>}
    />}
    {stage === 4 && archiveNotice}
    {stage === 4 && quality.canReport && <ConceptReport {...reportInput}
      preparedDocument={preparedReport?.doc} onBack={() => setStage(3)} />}
    {editingRoom && results[editingRoom.index + 1] && (() => {
      const { index, instruction: initialInstruction } = editingRoom;
      const item = results[index + 1];
      const versions = roomVersions(item, index);
      const currentVersionId = item.currentVersionId || versions[versions.length - 1].id;
      return <RoomImageEditor key={`${activeHistoryId}-${index}`} roomName={item.name} imageUrl={item.imageUrl}
        versions={versions} currentVersionId={currentVersionId} initialInstruction={initialInstruction} editMode={initialInstruction !== undefined ? 'advice' : 'local'}
        onClose={() => setEditingRoom(null)} onGenerate={async (mask, instruction) => {
          const room = rooms.find(r => r.name === item.name);
          const roomCrop = room?.bounds ? await makeRoomReferenceCrop(imageData, room.bounds) : undefined;
          return editRoomImage({ image: item.imageUrl, mask, editMode: initialInstruction !== undefined ? 'advice' : 'local', instruction, roomName: item.name, style: activeStyle.name,
            floorPlan: imageData, overview: results[0]?.imageUrl, room, roomCrop });
        }} onAdopt={version => saveRoomVersion(version, index)} onRestore={version => saveRoomVersion(version, index, true)} />;
    })()}
  </div></div>;
}
