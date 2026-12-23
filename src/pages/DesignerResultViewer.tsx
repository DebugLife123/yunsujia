import { designerRoomNames, birdName } from '../features/designerPlan/spaces';
import { ChevronLeft, ChevronRight, Image as ImageIcon } from 'lucide-react';
import RoomImageEditor from '../components/RoomImageEditor';
import { generateLocalEdit } from './designerLocalEdit';
import { useEffect, useState } from 'react';
import type { DesignerProject } from '../types/designerPlan';
import { readDesignerImage } from '../services/designerImages';
import { readImage } from '../services/inspirationPlan';

import { request, endpoint } from '../services/designerPlans';
import Asset from './DesignerAsset';

type Act = (action: string, body: object) => Promise<void>;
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
          {['decision', 'done', 'blocked'].includes(project.phase) && !project.retryPhase && (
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
          {current.subject !== '全屋鸟瞰' && (
            <details key={'review:' + current.image}>
              <summary>{current.adopted ? '修改说明' : '查看最终图复核依据'}</summary>
              <p>{current.note}</p>
            </details>
          )}
          {current.subject === '全屋鸟瞰' && project.approved && project.phase !== 'decision' && (
            <small>修改此图不会重新生成已完成的空间图。</small>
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
        </>
      )}
    </section>
  );
}

function ManualReview({ base, act, sending }: { base: string; act: Act; sending: boolean }) {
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
