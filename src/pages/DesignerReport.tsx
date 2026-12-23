import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import localforage from 'localforage';
import type { DesignerProject } from '../types/designerPlan';
import type { ReportInput } from '../features/conceptReport/document';
import { birdName, designerRoomNames } from '../features/designerPlan/spaces';
import { styleOptions } from '../features/styleLibrary/workspaceStyles';
import { roomKind } from '../features/conceptReport/scope';
import { prepareAutomaticPlanAnnotation } from '../features/conceptReport/automaticPlanAnnotation';
import { prepareAutomaticPublicAnalysis } from '../features/conceptReport/automaticPublicAnalysis';
import { reportPreparation } from '../features/conceptReport/preparation';
import { usePreparedReport } from '../features/conceptReport/usePreparedReport';
import ConceptReport from '../features/conceptReport/ConceptReport';
import ReportPreparationCard from '../features/conceptReport/ReportPreparationCard';
import { readAuthSession } from '../services/authSession';

const analyses = localforage.createInstance({ name: 'designer-report-analysis' });
function reportSource(project: DesignerProject): ReportInput {
  const image = (id: string) => `/api/designer-plans/${project.id}/image/${encodeURIComponent(id)}`;
  const sheet = project.sheet?.rooms || [];
  return {
    projectName: `${project.style} · 全屋设计方案`,
    floorPlan: image('source'),
    style: styleOptions.find((s) => s.name === project.style) || {
      name: project.style,
      palette: [],
      materials: [],
    },
    rooms: sheet.map((r) => {
      const b = project.shots?.[r.id]?.cadBox;
      return {
        id: r.id,
        name: r.label,
        description: r.fact,
        status: 'confirmed',
        bounds: b ? { x: b[0], y: b[1], width: b[2] - b[0], height: b[3] - b[1] } : undefined,
      };
    }),
    selectedRooms: designerRoomNames(sheet),
    results: project.candidates.map((c) => ({
      name: c.subject === birdName ? '全屋总览' : c.subject,
      imageUrl: image(c.image),
    })),
  };
}
// Only generated analyses are cached. The report itself always uses the current final image IDs.
export default function DesignerReport({
  project,
  progressTarget,
}: {
  project: DesignerProject;
  progressTarget: HTMLDivElement | null;
}) {
  const input = useMemo(() => reportSource(project), [project]);
  const scope = `v1:${readAuthSession()?.user.id}:${project.id}`;
  const publicRoom = input.results.find((r) => roomKind(r.name) === 'public');
  const [plan, setPlan] = useState(''),
    [analysis, setAnalysis] = useState('');
  const [failure, fail] = useState<{ step: 'plan' | 'public'; message: string }>(),
    [retry, again] = useState(0);
  const [open, show] = useState(false);
  const anchor = useRef<HTMLDivElement>(null),
    entry = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let live = true;
    async function prepare() {
      let step: 'plan' | 'public' = 'plan';
      try {
        const key = scope + ':plan:' + JSON.stringify(input.rooms);
        const annotation =
          (await analyses.getItem<string>(key)) ||
          (live &&
            (await prepareAutomaticPlanAnnotation(key, input.floorPlan, input.rooms, (v) =>
              analyses.setItem(key, v),
            )));
        if (!live || !annotation) return;
        setPlan(annotation);
        if (publicRoom) {
          step = 'public';
          const k = scope + ':public:' + publicRoom.imageUrl;
          const img =
            (await analyses.getItem<string>(k)) ||
            (live &&
              (await prepareAutomaticPublicAnalysis(
                k,
                publicRoom.imageUrl,
                publicRoom.name,
                project.style,
                (v) => analyses.setItem(k, v),
              )));
          if (live && img) setAnalysis(img);
        }
      } catch (e) {
        if (live) fail({ step, message: e instanceof Error ? e.message : '素材准备失败' });
      }
    }
    void prepare();
    return () => {
      live = false;
    };
  }, [input, publicRoom, scope, project.style, retry]);
  const report = useMemo(
    () => ({ ...input, planAnnotationUrl: plan, publicAnalysisUrl: analysis }),
    [input, plan, analysis],
  );
  const prepared = usePreparedReport(report, scope, !!plan && (!publicRoom || !!analysis), retry);
  const progress = reportPreparation({
    enabled: true,
    canStart: true,
    annotation: !!plan,
    needsPublic: !!publicRoom,
    publicAnalysis: !!analysis,
    document: !!prepared?.doc,
    documentError: prepared?.error,
    annotationError: failure?.step === 'plan' ? failure.message : undefined,
    publicError: failure?.step === 'public' ? failure.message : undefined,
  });
  useEffect(() => {
    if (open) anchor.current?.scrollIntoView({ block: 'start' });
  }, [open]);
  return (
    <>
      {progressTarget &&
        createPortal(
          <ReportPreparationCard progress={progress} complete={project.phase === 'done'} />,
          progressTarget,
        )}
      {(progress.status === 'error' || prepared?.doc) && (
        <section className="dp-report-area" aria-label="全屋汇报">
          {progress.status === 'error' && (
            <button
              className="btn"
              onClick={() => {
                fail(undefined);
                again((n) => n + 1);
              }}
            >
              重试整理汇报
            </button>
          )}
          {prepared?.doc && (
            <button className="btn primary" ref={entry} onClick={() => show(true)}>
              查看汇报方案
            </button>
          )}
          {open && prepared?.doc && (
            <div ref={anchor}>
              <ConceptReport
                {...report}
                preparedDocument={prepared.doc}
                onBack={() => {
                  show(false);
                  entry.current?.focus();
                  entry.current?.scrollIntoView({ block: 'center' });
                }}
              />
            </div>
          )}
        </section>
      )}
    </>
  );
}
