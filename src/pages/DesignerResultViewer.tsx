import { designerRoomNames, birdName } from '../features/designerPlan/spaces';
import { ChevronLeft, ChevronRight, Image as ImageIcon } from 'lucide-react';
import RoomImageEditor from '../components/RoomImageEditor';
import { generateLocalEdit } from './designerLocalEdit';
import { useEffect, useState } from 'react';
import type { CandidateReview, DesignerProject } from '../types/designerPlan';
import { readDesignerImage } from '../services/designerImages';

import { request, endpoint } from '../services/designerPlans';
import Asset from './DesignerAsset';

function reviewLabel(review: CandidateReview) {
  const percent = Math.round((Number.isFinite(review.confidence) ? review.confidence : 0) * 100);
  const issues = review.issues.map((issue) => issue.evidence || issue.location).filter(Boolean).join('；');
  const viewText = review.view && !['eye_level', 'unknown'].includes(review.view) ? `视角：${review.view}。` : '';
  const orientationText = review.orientation === 'mirrored' ? '左右关系：检测到镜像或左右对调（与户型相反）。' : '';
  if (review.skipped) return { tone: 'unknown', title: '自动复核未完成', detail: '已保留初版图，建议对照原图人工核对。' };
  if (review.repaired) {
    if (review.recomposed) return {
      tone: 'repaired',
      title: '已自动复核并重新构图返修一次',
      detail: `初版复核发现视角或左右镜像问题（置信度 ${percent}%），已重新构图返修一次；返修结果未再次复核。${viewText}${orientationText}${issues}`,
    };
    return {
      tone: 'repaired',
      title: '已自动复核并返修一次',
      detail: `初版复核发现严重结构问题（置信度 ${percent}%），已返修一次；返修结果未再次复核。${orientationText}${issues}`,
    };
  }
  if (review.status === 'pass') return { tone: 'pass', title: '自动复核通过', detail: `置信度 ${percent}%。${orientationText}` };
  if (review.status === 'fail') return {
    tone: 'issue',
    title: '自动复核有疑点',
    detail: `置信度 ${percent}%，未达到自动返修条件，建议人工核对。${viewText}${orientationText}${issues}`,
  };
  return { tone: 'unknown', title: '自动复核未确认', detail: `置信度 ${percent}%，建议对照原图人工核对。${viewText}${orientationText}${issues}` };
}

export default function ResultViewer({
  project,
  selected, select,
  sending,
  reload,
}: {
  project: DesignerProject;
  selected: string;
  select: (subject: string) => void;
  sending: boolean;
  reload: () => void;
}) {
  const [editor, setEditor] = useState<{ base: string; url: string; subject: string } | null>(null);
  const [editError, setEditError] = useState(''),
    [loadingEdit, setLoadingEdit] = useState(false);
  useEffect(
    () => () => {
      if (editor) URL.revokeObjectURL(editor.url);
    },
    [editor],
  );
  const versions = project.candidates;
  const latest = versions.length - 1;
  if (latest < 0 && project.phase !== 'bird') return null;
  const index = versions.findIndex((v) => v.subject === selected);
  const shown = index < 0 ? latest : index,
    current = versions[shown];
  async function openEditor() {
    setEditError('');
    setLoadingEdit(true);
    try {
      const blob = await readDesignerImage(`${endpoint}/${project.id}/image/${current.image}`);
      setEditor({
        base: current.image,
        subject: current.subject,
        url: URL.createObjectURL(blob),
      });
    } catch (e) {
      setEditError((e as Error).message);
    } finally {
      setLoadingEdit(false);
    }
  }
  const currentRoom = project.sheet?.rooms.find((r) => r.label === current?.subject);
  const shot = currentRoom && project.shots?.[currentRoom.id];
  const change = (i: number) => select(versions[i].subject);
  const names = [
    ...new Set([
      birdName,
      ...designerRoomNames(project.sheet?.rooms || []),
      ...versions.map((v) => v.subject),
    ]),
  ];
  return (
    <section className="card strip dp-viewer" aria-label="方案预览">
      <div className="striphead">
        <h2>方案预览</h2>
        <small>
          {versions.filter((v) => v.subject !== birdName).length} / {names.length - 1} 个空间已出图
        </small>
      </div>
      <div className="thumbs">
        {names.map((name) => {
          const v = versions.find((item) => item.subject === name);
          const state = v
            ? '已出图'
            : project.sheet?.rooms.some((r) => r.label === name && project.roomIssues?.[r.id])
              ? '待补生成'
              : ['done', 'blocked'].includes(project.phase) && !project.retryPhase
                ? '未生成'
                : '待返回';
          return (
            <button
              className="thumb"
              key={name}
              disabled={!v}
              aria-label={`${name} · ${state}`}
              aria-pressed={current?.subject === name}
              onClick={() => select(name)}
            >
              <div>
                {v ? (
                  <Asset key={v.image} path={`/${project.id}/image/${v.image}`} alt="" />
                ) : (
                  <ImageIcon />
                )}
              </div>
              <span>
                {name}
                {!v && ' · ' + state}
              </span>
            </button>
          );
        })}
      </div>
      {current && (
        <>
          <div className="dp-view-controls">
            <button disabled={shown === 0} onClick={() => change(shown - 1)}>
              <ChevronLeft size={17} /> 上一张
            </button>
            <span>
              {current.subject} · {shown + 1} / {versions.length}
            </span>
            <button disabled={shown === latest} onClick={() => change(shown + 1)}>
              下一张 <ChevronRight size={17} />
            </button>
          </div>
          {current.review && (() => {
            const review = reviewLabel(current.review);
            return <p className={`dp-review-status ${review.tone}`} role="status"><strong>{review.title}</strong><span>{review.detail}</span></p>;
          })()}
          {shot && (
            <details key={'shot:' + current.image}>
              <summary>查看本图机位与取景依据</summary>
              <p>
                站位：{shot.station}
                <br />
                朝向：{shot.toward}
                <br />
                画面范围：{shot.visible}
                {shot.passages?.map((p, i) => (
                  <span key={i}>
                    <br />
                    跨区视线：{p.sightline}
                  </span>
                ))}
              </p>
            </details>
          )}
          {(project.phase === 'done' || project.phase === 'blocked') && !project.retryPhase && (
            <div className="dp-actions">
              <button disabled={sending || loadingEdit} onClick={() => void openEditor()}>
                {loadingEdit ? '读取图片…' : '局部修改'}
              </button>
              <small>生成修改预览 0.5 积分，采用后替换。</small>
            </div>
          )}
          {editError && <p role="alert">{editError}</p>}
          {editor && (
            <RoomImageEditor
              fineSelection
              key={'editor:' + editor.base}
              roomName={editor.subject}
              imageUrl={editor.url}
              currentVersionId={editor.base}
              versions={[]}
              onRestore={async () => {}}
              onClose={() => setEditor(null)}
              onGenerate={(mask, instruction, lassoOnly) =>
                generateLocalEdit(editor.url, mask, instruction, editor.subject, project.style, lassoOnly)
              }
              onAdopt={async (v) => {
                await request(`/${project.id}/adopt-edit`, {
                  revision: project.revision,
                  image: editor.base,
                  replacement: v.imageUrl,
                  instruction: v.instruction,
                });
                select(editor.subject);
                setEditor(null);
                reload();
              }}
            />
          )}
          {current.adopted && (
            <details key={'edit:' + current.image}>
              <summary>修改说明</summary>
              <p>{current.note}</p>
            </details>
          )}
          {current.subject === birdName && project.approved && (
            <small>修改此图不会重新生成已完成的空间图。</small>
          )}
        </>
      )}
    </section>
  );
}
