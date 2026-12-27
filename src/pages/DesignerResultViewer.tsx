import { designerRoomNames, birdName } from '../features/designerPlan/spaces';
import { ChevronLeft, ChevronRight, Image as ImageIcon } from 'lucide-react';
import RoomImageEditor from '../components/RoomImageEditor';
import { generateLocalEdit } from './designerLocalEdit';
import { useEffect, useState } from 'react';
import type { CandidateReview, DesignerProject } from '../types/designerPlan';
import { readDesignerImage } from '../services/designerImages';
import { readImage } from '../services/inspirationPlan';

import { request, endpoint } from '../services/designerPlans';
import Asset from './DesignerAsset';

type Act = (action: string, body: object) => Promise<void>;

function reviewLabel(review: CandidateReview, attempt?: number) {
  const percent = Math.round((typeof review.confidence === 'number' && Number.isFinite(review.confidence) ? review.confidence : 0) * 100);
  const issues = review.issues.map((issue) => issue.evidence || issue.location).filter(Boolean).join('；');
  const viewText = review.view && !['eye_level', 'unknown'].includes(review.view) ? `视角：${review.view}。` : '';
  const checks = review.checks?.map((check) => `${check.status} · ${check.key}${check.location ? `（${check.location}）` : ''}：${check.observed}`).join('；') || '';
  const frameText = review.frame ? `机位：${review.frame.kind}（${review.frame.observed}）。` : '';
  const apertureText = review.apertures?.filter((item) => item.expected !== item.actual || item.leafGeometry === 'deformed' || item.handing === 'reversed')
    .map((item) => `${item.location}：应为 ${item.expected}，实见 ${item.actual}，门扇 ${item.leafGeometry}，开向 ${item.handing}；${item.observed}`).join('；') || '';
  const evidence = [checks, frameText, apertureText, issues].filter(Boolean).join('；');
  const structured = Boolean(review.checks || review.frame || review.apertures);
  if (review.skipped) return { tone: 'unknown', title: '自动复核未完成', detail: '已保留当前生成图，建议对照原图人工核对。' };
  if (review.repaired) {
    if (structured) {
      const title = review.status === 'pass' ? '返修后复核通过' : review.status === 'fail' ? '返修后复核仍有疑点' : '返修后复核未确认';
      return { tone: review.status === 'pass' ? 'repaired' : 'issue', title, detail: `${attempt ? `第 ${attempt} 版；` : ''}${evidence || '已完成复核。'}` };
    }
    if (review.recomposed) return {
      tone: 'repaired',
      title: '已自动复核并重新构图返修一次',
      detail: `初版复核发现视角或构图问题（置信度 ${percent}%），已重新构图返修一次；返修结果未再次复核。${viewText}${issues}`,
    };
    return {
      tone: 'repaired',
      title: '已自动复核并返修一次',
      detail: `初版复核发现严重结构问题（置信度 ${percent}%），已返修一次；返修结果未再次复核。${issues}`,
    };
  }
  if (review.status === 'pass') return { tone: 'pass', title: '自动复核通过', detail: structured ? evidence : `置信度 ${percent}%。` };
  if (review.status === 'fail') return {
    tone: 'issue',
    title: '自动复核有疑点',
    detail: structured ? (evidence || '建议人工核对。') : `置信度 ${percent}%，未达到自动返修条件，建议人工核对。${viewText}${issues}`,
  };
  return { tone: 'unknown', title: '自动复核未确认', detail: structured ? evidence : `置信度 ${percent}%，建议对照原图人工核对。${viewText}${issues}` };
}

export default function ResultViewer({
  project,
  selected, select,
  sending,
  act,
  reload,
}: {
  project: DesignerProject;
  selected: string;
  select: (subject: string) => void;
  sending: boolean;
  act: Act;
  reload: () => void;
}) {
  const [editing, setEditing] = useState(false);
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
            const review = reviewLabel(current.review, current.attempt);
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
          {project.phase === 'decision' && shown === latest && (
            <>
              <div className="dp-actions">
                <button
                  className="dp-primary"
                  disabled={sending}
                  onClick={() => void act('approve', { image: current.image })}
                >
                  使用这版鸟瞰，进入逐房出图
                </button>
                <button
                  disabled={sending}
                  aria-expanded={editing}
                  onClick={() => setEditing(!editing)}
                >
                  {editing ? '收起人工修改' : '人工修改'}
                </button>
              </div>
              {editing && <ManualReview base={current.image} sending={sending} act={act} />}
            </>
          )}
          {project.phase === 'decision' && shown !== latest && (
            <button onClick={() => change(latest)}>返回待确认的鸟瞰版本</button>
          )}
          {current.subject === birdName && project.approved && (
            <small>修改此图不会重新生成已完成的空间图。</small>
          )}
        </>
      )}
    </section>
  );
}

function ManualReview({ base, act, sending }: { base: string; sending: boolean; act: Act }) {
  const [file, setFile] = useState<File | null>(null),
    [note, setNote] = useState(''),
    [error, setError] = useState(''),
    [reading, setReading] = useState(false);
  async function submit() {
    if (!file || reading || sending) return;
    setError('');
    setReading(true);
    try {
      const { data } = await readImage(file);
      await act('manual', { image: base, replacement: data, note: note.trim() });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(false);
    }
  }
  return (
    <section className="dp-manual">
      <h3>人工核图与修改</h3>
      <p>下载当前鸟瞰，对照原图修改后上传。确认后，各空间将以修改稿为参考出图。</p>
      <label>
        上传修改稿（PNG / JPG）
        <input
          type="file"
          accept="image/png,image/jpeg"
          onChange={(e) => {
            setFile(e.target.files?.[0] || null);
            setError('');
          }}
        />
      </label>
      <label>
        修改说明（选填）
        <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      <button
        className="dp-primary"
        disabled={!file || reading || sending}
        onClick={() => void submit()}
      >
        确认修改稿并生成各空间
      </button>
    </section>
  );
}
