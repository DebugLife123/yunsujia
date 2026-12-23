import PlanComparison from '../components/PlanComparison';
import { birdName } from '../features/designerPlan/spaces';
import DesignerUploadDesk, { type DeskProps } from './DesignerUploadDesk';
import DesignerReport from './DesignerReport';
import Asset from './DesignerAsset';
import ResultViewer from './DesignerResultViewer';
import { request } from '../services/designerPlans';
import { useEffect, useRef, useState } from 'react';
import type { DesignerProject } from '../types/designerPlan';

export default function DesignerRun({
  id,
  reset,
  desk,
}: {
  id: string | null;
  reset: () => void;
  desk: DeskProps;
}) {
  const [p, set] = useState<DesignerProject | null>(null),
    [answers, answer] = useState<Record<string, string>>({}),
    [roomNames, setRoomNames] = useState<Record<string, string>>({}),
    [error, setError] = useState(''),
    [syncError, setSyncError] = useState(''),
    [sending, send] = useState(false),
    [tick, refresh] = useState(0),
    [reportProgressTarget, setReportProgressTarget] = useState<HTMLDivElement | null>(null);
  const [selected, select] = useState('');
  const [mode, setMode] = useState<'effect' | 'source' | 'compare'>('effect');
  const gate = useRef(false),
    touchX = useRef<number | null>(null);
  const [step, move] = useState(0),
    [back, backward] = useState(false);
  function toStep(index: number) {
    backward(index < step);
    move(index);
  }

  useEffect(() => {
    if (!id) return;
    const lifecycle = new AbortController();
    let timer: ReturnType<typeof setTimeout>, pending = false, stopped = false, failures = 0;
    async function poll() {
      if (pending || stopped || lifecycle.signal.aborted) return;
      clearTimeout(timer);
      pending = true;
      try {
        const signal = AbortSignal.any([lifecycle.signal, AbortSignal.timeout(15000)]);
        const v: DesignerProject = await request('/' + id, undefined, signal);
        if (lifecycle.signal.aborted) return;
        failures = 0;
        setSyncError('');
        set(v);
        if (v.phase === 'confirm') answer(old => ({ ...v.answers, ...old }));
        stopped = !['reading', 'bird', 'rooms'].includes(v.phase);
        if (!stopped) timer = setTimeout(poll, 1500);
      } catch (cause) {
        if (lifecycle.signal.aborted) return;
        const e = cause as Error & { status?: number };
        stopped = !!e.status && e.status < 500 && ![408, 429].includes(e.status);
        setSyncError(stopped ? e.message : '状态同步暂时中断，连接恢复后会自动刷新。');
        if (!stopped) timer = setTimeout(poll, Math.min(30000, 1500 * 2 ** Math.min(failures++, 5)));
      } finally {
        pending = false;
      }
    }
    const wake = () => { if (!document.hidden) void poll(); };
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    void poll();
    return () => {
      lifecycle.abort(); clearTimeout(timer);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [id, tick]);
  async function act(action: string, body: object) {
    if (gate.current || !p) return;
    gate.current = true;
    send(true);
    setError('');
    try {
      await request(`/${id}/${action}`, { revision: p.revision, ...body });
      refresh((x) => x + 1);
    } catch (e) {
      setError((e as Error).message);
      // A lost POST response can still mean that the server accepted the action. Only re-read.
      refresh(x => x + 1);
    } finally {
      gate.current = false;
      send(false);
    }
  }
  const qs = p?.sheet?.questions || [],
    rooms = p?.sheet?.rooms || [],
    q = qs[step];
  const valid = (v?: string) => !!v?.trim() && !/^(暂不确定|不知道|不清楚|待确认)$/.test(v.trim());
  const confirming = p?.phase === 'confirm',
    reading = p?.phase === 'reading';
  const activeStage =
    !p?.sheet || reading || p.retryPhase === 'reading'
      ? 0
      : p.phase === 'done' || (p.approved && p.phase === 'blocked' && !p.retryPhase)
        ? 3
        : p.approved
          ? 2
          : 1;
  const scanning = !!reading || desk.busy;
  if (!id) return <DesignerUploadDesk {...desk} scanning={scanning} />;
  const sidebar = (
    <>
      <div className="paneltitle">
        <h2>{confirming ? '核对布局疑点' : '状态预览'}</h2>
        <span className="pill">{confirming && q ? `${step + 1} / ${qs.length}` : '当前项目'}</span>
      </div>
      <p className="reportl">当前风格 · {p?.style || '读取中'}</p>
      {confirming ? (
        <>
          {p.confirmedNotes?.map((note) => (
            <p key={note}>{note}</p>
          ))}
          {q ? (
            <div
              key={q.id}
              className={'dp-slide ' + (back ? 'back' : '')}
              onTouchStart={(e) => {
                touchX.current = e.touches[0].clientX;
              }}
              onTouchEnd={(e) => {
                if (touchX.current === null) return;
                const dx = e.changedTouches[0].clientX - touchX.current;
                touchX.current = null;
                if (dx > 65 && step > 0) toStep(step - 1);
                if (dx < -65 && valid(answers[q.id]) && step + 1 < qs.length) toStep(step + 1);
              }}
            >
              <fieldset>
                <legend>
                  {q.id} · {q.label}
                </legend>
                <p>{q.fact}</p>
                {q.choices.map((c) => (
                  <button
                    type="button"
                    className="dp-choice"
                    aria-pressed={answers[q.id] === c}
                    key={c}
                    onClick={() => answer({ ...answers, [q.id]: c })}
                  >
                    {c}
                  </button>
                ))}
                <input
                  aria-label={q.label}
                  maxLength={240}
                  value={answers[q.id] || ''}
                  placeholder="选择上方选项，或填写实际做法"
                  onChange={(e) => answer({ ...answers, [q.id]: e.target.value })}
                />
              </fieldset>
            </div>
          ) : (
            <p>没有识别出关键疑点，请确认空间清单。</p>
          )}
        </>
      ) : (
        <>
          <p role="status">{p?.message || '正在读取项目…'}</p>
          {p && (
            <ol className="timeline">
              {['识读原图', '生成并确认鸟瞰', '逐房出图', '整理全屋汇报'].map((label, i) => (
                <li
                  key={label}
                  className={
                    'step ' + (i === activeStage ? 'current' : i < activeStage ? 'done' : '')
                  }
                >
                  <i className="node" />
                  {label}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      {rooms.length > 0 && (
        <details className="dp-rooms">
          <summary>识别空间及依据（{rooms.length}）</summary>
          {rooms.map((r) => (
            <p key={r.id}>
              {confirming ? (
                <input
                  aria-label={'修订空间 ' + r.id}
                  maxLength={80}
                  value={roomNames[r.id] ?? r.label}
                  onChange={(e) => setRoomNames({ ...roomNames, [r.id]: e.target.value })}
                />
              ) : (
                <b>{r.label}</b>
              )}{' '}
              {r.fact}
            </p>
          ))}
        </details>
      )}
      {confirming && (
        <div className="dp-nav">
          {step > 0 && (
            <button className="btn" onClick={() => toStep(step - 1)}>
              上一题
            </button>
          )}
          {step < qs.length - 1 ? (
            <button
              className="btn primary"
              disabled={!valid(answers[q.id])}
              onClick={() => toStep(step + 1)}
            >
              下一题
            </button>
          ) : (
            <button
              className="btn primary"
              disabled={sending || qs.some((item) => !valid(answers[item.id]))}
              onClick={() => void act('confirm', { answers, roomNames })}
            >
              确认布局并生成鸟瞰
            </button>
          )}
        </div>
      )}
      {p?.phase === 'blocked' && p.retryPhase && (
        <button className="btn primary" disabled={sending} onClick={() => void act('retry', {})}>
          重试当前步骤
        </button>
      )}
      {rooms
        .filter((r) => p?.roomIssues?.[r.id])
        .map((r) => (
          <p key={r.id}>
            {r.label}：{p?.roomIssues?.[r.id]}
          </p>
        ))}
      {(syncError || error) && (
        <p role="alert">
          {syncError || error}{' '}
          <button
            className="btn"
            onClick={() => {
              setError('');
              refresh((x) => x + 1);
            }}
          >
            刷新状态
          </button>
        </p>
      )}
    </>
  );
  const original = (
    <div className="dp-source-wrap">
      {desk.preview ? (
        <img src={desk.preview} alt="当前版本平面方案图" />
      ) : (
        <Asset path={`/${id}/image/source`} alt="当前版本平面方案图" />
      )}
      {confirming && q && (
        <span className="dp-pin" style={{ left: `${q.x * 100}%`, top: `${q.y * 100}%` }}>
          {q.id}
        </span>
      )}
    </div>
  );
  const current = p?.candidates.find(c => c.subject === selected) ?? p?.candidates.at(-1);
  const bird = p?.candidates.find(c => c.subject === birdName);
  const board = !current || mode === 'source' ? original : mode === 'compare' && bird ? (
    <Asset key={'compare:' + bird.image} path={`/${id}/image/${bird.image}`} alt="全屋鸟瞰彩平">
      {render => desk.preview ? <PlanComparison original={desk.preview} render={render} title="鸟瞰彩平" /> : (
        <Asset path={`/${id}/image/source`} alt="原始图纸">{src => <PlanComparison original={src} render={render} title="鸟瞰彩平" />}</Asset>
      )}
    </Asset>
  ) : <div className="dp-frame"><Asset key={current.image} path={`/${id}/image/${current.image}`} alt={current.subject} download={current.subject} /></div>;
  return (
    <DesignerUploadDesk
      {...desk}
      busy={sending || (!syncError && !error && (!p || ['reading', 'bird', 'rooms'].includes(p.phase)))}
      heading={p?.phase === 'done' ? '已完成出图' : '方案工作台'}
      onReset={reset}
      onReportProgressTarget={setReportProgressTarget}
      scanning={scanning}
      board={board}
      boardTools={current && <div className="dp-board-modes" role="group" aria-label="图板视图">
        <button aria-pressed={mode === 'source'} onClick={() => setMode('source')}>原始图纸</button>
        <button aria-pressed={mode === 'effect'} onClick={() => setMode('effect')}>{current.subject}</button>
        {bird && <button aria-pressed={mode === 'compare'} onClick={() => setMode('compare')}>原图 / 鸟瞰对比</button>}
      </div>}
      sidebar={sidebar}
      results={
        p && (
          <ResultViewer
            project={p}
            selected={selected}
            select={subject => { select(subject); setMode('effect'); }}
            sending={sending}
            act={act}
            reload={() => refresh((x) => x + 1)}
          />
        )
      }
      report={
        !!p?.approved &&
        (p.phase === 'done' || (p.phase === 'blocked' && !p.retryPhase)) &&
        p.candidates.length > 0 && (
          <DesignerReport
            key={p.id + ':' + p.candidates.map((c) => c.image).join(':')}
            project={p}
            progressTarget={reportProgressTarget}
          />
        )
      }
    />
  );
}
