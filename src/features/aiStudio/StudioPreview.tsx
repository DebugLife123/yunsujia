import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useMatch } from 'react-router-dom';
import {
  ArrowRight,
  Compass,
  FolderOpen,
  SlidersHorizontal,
  Sparkles,
} from './StudioIcons';
import {
  base,
  extract,
  ideas,
  image,
  moods,
  newSession,
  previewStore,
  restore,
  spaces,
  styles,
  type Brief,
  type Message,
  type ReferenceImage,
  type Result,
  type Session,
} from './model';
import { Library, Results } from './Views';
import './studio.css';
import { StudioComposer, StudioLauncher } from './StudioLauncher';
import type { Generation } from './generation';
import { PopularScenes } from './PopularScenes';
import { deleteAiStudioSession, removeAiStudioDraft, aiStudioBusinessEnabled, aiStudioOwner, cacheAiStudioDraft, loadAiStudioSessions, mergeAiStudioDrafts, readAiStudioDrafts, syncAiStudioDraft } from '../../services/aiStudioData';
import { apiUrl } from '../../services/apiBase';
import { StudioImage } from './StudioImage';
import { sendAiStudioMessage } from '../../services/aiStudioChat';
import { isActiveJob, useGenerationJobs, type StudioJob } from './useGenerationJobs';
import { getAiStudioPublicModels } from '../../services/aiStudioGeneration';

type StartCreation = (text: string, options: Generation, referenceImage?: ReferenceImage) => void;

const timelineOrder = { result: 0, job: 1, message: 2 };

function GenerationJobStatus({ job, busy, retry, creditCost }: { job: StudioJob; busy: boolean; retry: () => void; creditCost: number | null }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (job.status !== 'running') return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [job.status]);
  const elapsed = Math.max(0, Math.floor((now - Date.parse(job.updatedAt)) / 1000));

  if (!isActiveJob(job)) {
    return <div className="ais-chat-error ais-generation-job-error" role="alert">
      <span>{job.error || '生成任务未完成。'}</span>
      <button type="button" onClick={retry} disabled={busy || creditCost === null}>{creditCost === null ? '正在读取积分设置…' : `重试生成${creditCost === 0 ? ' · 免费' : ` · ${creditCost / 100} 积分`}`}</button>
    </div>;
  }
  return <div className="ais-generation-pending" role="status" aria-live="polite">
    <span className="ais-chat-pending-dot" />
    <div>
      <strong>{job.status === 'running' ? '效果图生成中' : job.status === 'queued' ? '等待生成' : '正在提交生成任务'}</strong>
      {job.status !== 'submitting' && <small>可以离开此页面，回来后查看生成结果。</small>}
      {job.status === 'running' && <small aria-live="off">已等待 {elapsed} 秒</small>}
    </div>
  </div>;
}

function latestUserTurn(messages: Message[]) {
  const latest = messages.findLast((message) => message.who === 'user');
  return latest ? [{ role: 'user' as const, content: latest.text }] : [];
}

function placeExistingResults(session: Session): Session {
  const messages = [...session.messages];
  let lastPosition = 0;
  const results = session.results.map((stored, resultIndex) => {
    const imageUrl = stored.imageUrl?.startsWith('/api/v1/ai-studio/') ? apiUrl(stored.imageUrl) : stored.imageUrl;
    const referenceImage = stored.referenceImage?.url.startsWith('/api/v1/ai-studio/')
      ? { ...stored.referenceImage, url: apiUrl(stored.referenceImage.url) }
      : stored.referenceImage;
    const result = imageUrl !== stored.imageUrl || referenceImage !== stored.referenceImage
      ? { ...stored, imageUrl, referenceImage }
      : stored;
    if (result.messageIndex !== undefined) {
      lastPosition = result.messageIndex;
      return result;
    }
    const matchingMessage = messages.findIndex((message, index) =>
      index >= lastPosition && message.who === 'user' && message.text === result.brief.notes,
    );
    if (matchingMessage >= 0) {
      lastPosition = matchingMessage + 1;
      if (result.parent && !messages[matchingMessage].editResultId) {
        messages[matchingMessage] = { ...messages[matchingMessage], editResultId: result.parent };
      }
    } else if (session.results[resultIndex - 1]?.brief.notes !== result.brief.notes) {
      lastPosition = messages.length;
    }
    return { ...result, messageIndex: lastPosition };
  });
  return { ...session, messages, results };
}

export default function StudioPreview({ archive = false }: { archive?: boolean }) {
  const { pathname, search } = useLocation();
  const nav = useNavigate();
  const match = useMatch('/ai-studio/s/:sid/*');
  const resultMatch = useMatch('/ai-studio/s/:sid/results/:rid');
  const businessMode = aiStudioBusinessEnabled();
  const [sessions, replaceSessions] = useState<Session[]>(() => businessMode ? [] : restore().map(placeExistingResults));
  const [stored, setStored] = useState(!businessMode);
  const [ready, setReady] = useState(!businessMode);
  const saveQueue = useRef(Promise.resolve());
  const sessionsRef = useRef(sessions);
  const revision = useRef(0);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState('');
  const queueSaves = useCallback((items: Session[]) => {
    const owner = aiStudioOwner();
    if (!owner) return Promise.reject(new Error('请先登录个人账号。'));
    const current = ++revision.current;
    setSyncing(true);
    setStored(false);
    setSyncError('');
    saveQueue.current = saveQueue.current.catch(() => undefined).then(async () => {
      for (const item of items) await syncAiStudioDraft(item, owner);
    });
    void saveQueue.current.then(() => {
      if (revision.current === current) { setStored(true); setSyncing(false); }
    }).catch((error: unknown) => {
      if (revision.current === current) {
        setStored(false);
        setSyncing(false);
        setSyncError(error instanceof Error ? error.message : '创作记录同步失败。');
      }
    });
    return saveQueue.current;
  }, []);
  const [notice, setNotice] = useState('');
  const [generationCreditCost, setGenerationCreditCost] = useState<number | null>(null);
  useEffect(() => {
    if (!businessMode) return;
    let live = true;
    void getAiStudioPublicModels().then((data) => { if (live) setGenerationCreditCost(data.generationCreditCost); }).catch(() => undefined);
    return () => { live = false; };
  }, [businessMode]);
  const [initialReplyPending, setInitialReplyPending] = useState<Record<string, boolean>>({});
  const [initialReplyErrors, setInitialReplyErrors] = useState<Record<string, string>>({});
  const session = sessions.find((x) => x.id === match?.params.sid);
  const refreshGeneratedResults = useCallback((remote: Session) => {
    const latest = sessionsRef.current.find((item) => item.id === remote.id);
    if (!latest) return;
    const known = new Map(latest.results.map((item) => [item.id, item]));
    const nextResults = [...latest.results];
    for (const result of placeExistingResults(remote).results) {
      if (result.generationJobId && !known.has(result.id)) nextResults.push(result);
    }
    if (nextResults.length === latest.results.length) return;
    const next = sessionsRef.current.map((item) => item.id === remote.id
      ? { ...item, date: remote.date > item.date ? remote.date : item.date, results: nextResults }
      : item);
    sessionsRef.current = next;
    replaceSessions(next);
  }, []);
  const { jobs, generate, retry } = useGenerationJobs(businessMode ? session?.id : undefined,
    sessionsRef, saveQueue, refreshGeneratedResults);
  const result = session?.results.find((x) => x.id === resultMatch?.params.rid);
  const parent = session?.results.find((r) => r.id === new URLSearchParams(search).get('edit'));
  const home = pathname.replace(/\/$/, '') === base;
  const library = archive;
  const chat = !!session && pathname === `${base}/s/${session.id}`;
  const setSessions = (update: (prev: Session[]) => Session[]) => {
    const previous = sessionsRef.current;
    const next = update(previous);
    sessionsRef.current = next;
    replaceSessions(next);
    if (businessMode) {
      if (!ready) return;
      const changed = next.filter((item) => previous.find((old) => old.id === item.id) !== item);
      try {
        changed.forEach((item) => cacheAiStudioDraft(item));
      } catch {
        setSyncError('浏览器无法暂存草稿，请保持页面打开并重试同步。');
      }
      if (changed.length) void queueSaves(changed);
      return;
    }
    try {
      sessionStorage.setItem(previewStore, JSON.stringify(next));
      setStored(true);
    } catch { setStored(false); }
  };
  const reloadSessions = useCallback(async () => {
    const owner = aiStudioOwner();
    const drafts = readAiStudioDrafts(owner);
    setSyncing(true);
    try {
      const remote = await loadAiStudioSessions();
      if (aiStudioOwner() !== owner) return;
      const items = mergeAiStudioDrafts(remote, drafts).map(placeExistingResults);
      sessionsRef.current = items;
      replaceSessions(items);
      setReady(true);
      if (drafts.length) void queueSaves(drafts);
      else { setStored(true); setSyncing(false); setSyncError(''); }
    } catch (error: unknown) {
      if (aiStudioOwner() !== owner) return;
      const items = drafts.map(placeExistingResults);
      sessionsRef.current = items;
      replaceSessions(items);
      setStored(false);
      setReady(true);
      setSyncing(false);
      setSyncError(error instanceof Error ? error.message : '无法读取创作记录。');
    }
  }, [queueSaves]);
  const retryBusinessSave = () => {
    const drafts = readAiStudioDrafts();
    if (drafts.length) void queueSaves(drafts);
    else void reloadSessions();
  };
  useEffect(() => {
    if (!businessMode) return;
    void reloadSessions();
  }, [businessMode, reloadSessions]);
  useEffect(() => {
    const old = document.title;
    document.title = archive ? '我的项目 · 云速佳' : 'AI 对话创作台 · 云速佳';
    return () => {
      document.title = old;
    };
  }, [archive]);
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 2600);
    return () => clearTimeout(timer);
  }, [notice]);
  const patch = (s: Session) => setSessions((prev) => prev.map((x) => (x.id === s.id ? s : x)));
  const appendReply = (sessionId: string, reply: string) => setSessions((current) => current.map((item) => item.id === sessionId
    ? { ...item, messages: [...item.messages, { who: 'assistant', text: reply, source: 'model' }] }
    : item));
  const requestInitialReply = async (target: Session) => {
    if (!businessMode) {
      setInitialReplyErrors((current) => ({ ...current, [target.id]: '登录个人账号后才能请求对话模型。' }));
      return;
    }
    setInitialReplyPending((current) => ({ ...current, [target.id]: true }));
    setInitialReplyErrors((current) => { const next = { ...current }; delete next[target.id]; return next; });
    try {
      const response = await sendAiStudioMessage(latestUserTurn(target.messages), target.brief);
      appendReply(target.id, response.reply);
    } catch (reason) {
      setInitialReplyErrors((current) => ({ ...current, [target.id]: reason instanceof Error ? reason.message : '对话模型请求失败。' }));
    } finally {
      setInitialReplyPending((current) => { const next = { ...current }; delete next[target.id]; return next; });
    }
  };
  const clearInitialReplyError = (sessionId: string) => setInitialReplyErrors((current) => { const next = { ...current }; delete next[sessionId]; return next; });
  const removeSession = async (target: Session) => {
    await saveQueue.current;
    if (businessMode) {
      await deleteAiStudioSession(target.id);
      removeAiStudioDraft(target.id);
    }
    const remaining = sessionsRef.current.filter(item => item.id !== target.id);
    sessionsRef.current = remaining;
    replaceSessions(remaining);
    if (!businessMode) sessionStorage.setItem(previewStore, JSON.stringify(remaining));
  };
  const openSession = (s: Session) => nav(`${base}/s/${s.id}`);
  const show = (s: Session, r: Result) => nav(`${base}/s/${s.id}/results/${r.id}`);
  const start = (text: string, options: Generation, referenceImage: ReferenceImage | undefined, action: 'chat' | 'image') => {
    const s = newSession(text.trim(), options, referenceImage);
    const next = action === 'image' ? {
      ...s, referenceImage: undefined, brief: {
        ...s.brief, space: s.brief.space || '客厅', style: s.brief.style || (referenceImage ? '' : '现代简约'),
        mood: s.brief.mood || (referenceImage ? '' : '自然采光'),
      },
    } : { ...s, referenceImage: undefined };
    setSessions((p) => [next, ...p]);
    openSession(s);
    if (action === 'chat') void requestInitialReply(s);
    else void generate(next, referenceImage, undefined, referenceImage ? text.trim() : undefined);
  };
  if (businessMode && !ready) return <div className={archive ? "ais ais-project-archive" : "ais"}><main className="ais-content"><p role="status">正在读取你的创作记录…</p></main></div>;
  return (
    <div className={archive ? "ais ais-project-archive" : chat ? "ais ais-chat-page" : "ais"}>
      <a className="ais-skip" href="#studio-main">
        跳到主要内容
      </a>
      <div className="ais-main">
        <main id="studio-main" className={result && session ? 'ais-content ais-result-page' : 'ais-content'}>
          {home ? (
            <Home sendChat={(text, options, reference) => start(text, options, reference, 'chat')}
              generate={(text, options, reference) => start(text, options, reference, 'image')} />
          ) : library ? (
            <Library sessions={sessions} open={openSession} show={show} remove={removeSession} />
          ) : result && session ? (
            <Results
              key={result.id}
              s={session}
              r={result}
              patch={patch}
              show={(r) => show(session, r)}
              edit={() => {
                patch({ ...session, brief: { ...result.brief } });
                nav(`${base}/s/${session.id}?edit=${result.id}`);
              }}
              generationPending={jobs.some(isActiveJob)}
              regen={() => {
                const next = {
                  ...session, brief: result.brief, generation: result.generation ?? session.generation,
                  messages: [...session.messages, {
                    who: 'user' as const, text: `重新生成第 ${session.results.indexOf(result) + 1} 版的效果图`,
                    referenceImage: result.referenceImage, editResultId: result.parent,
                  }],
                };
                patch(next);
                void generate(next, result.referenceImage, result.parent, result.generationPrompt);
                openSession(next);
              }}
              toast={setNotice}
            />
          ) : chat && session ? (
            <Chat
              key={session.id + String(parent?.id || '')}
              s={session}
              parent={parent}
              patch={patch}
              appendReply={(reply) => appendReply(session.id, reply)}
              generate={generate}
              jobs={jobs}
              generationCreditCost={generationCreditCost}
              retryGeneration={(job) => retry(session.id, job, () => {
                const latest = sessionsRef.current.find((item) => item.id === session.id) ?? session;
                return queueSaves([latest]);
              })}
              show={(r) => show(session, r)}
              stored={stored}
              syncing={syncing}
              initialReplyPending={Boolean(initialReplyPending[session.id])}
              initialReplyError={initialReplyErrors[session.id] || ''}
              retryInitialReply={() => void requestInitialReply(session)}
              clearInitialReplyError={() => clearInitialReplyError(session.id)}
            />
          ) : (
            <section className="ais-empty">
              <FolderOpen />
              <h1>没有找到这次创作</h1>
              <p>预览记录仅保存在创建它的浏览器标签页中。</p>
              <Link to={base}>返回创作首页</Link>
            </section>
          )}
        </main>
        {!stored && !syncing && (
          <div role="alert" className="ais-toast">
            {businessMode ? <>创作尚未同步到账号。{syncError}  <button type="button" onClick={retryBusinessSave}>重试</button></> : '本地存储不可用，此次草稿未保存。'}
          </div>
        )}
        {notice && (
          <div role="status" className="ais-toast">
            {notice}
          </div>
        )}
      </div>
    </div>
  );
}
function Home({ sendChat, generate }: { sendChat: StartCreation; generate: StartCreation }) {
  const [text, setText] = useState('');
  const [referenceImage, setReferenceImage] = useState<ReferenceImage>();
  const input = useRef<HTMLTextAreaElement>(null);
  const fill = (str: string) => {
    setText(str);
    input.current?.focus();
  };
  return (
    <div className="ais-home ais-home-empty">
      <StudioLauncher text={text} setText={setText} input={input} sendChat={sendChat} generate={generate}
        referenceImage={referenceImage} setReferenceImage={setReferenceImage} />
      <PopularScenes fill={fill} />
      <section className="ais-project-bridge">
        <div><span className="ais-kicker"><span /> 已有灵感与项目</span><h2>从现有方案继续</h2></div>
        <div><Link className="ais-secondary" to="/inspiration"><Compass size={15} /> 浏览灵感中心</Link><Link className="ais-secondary" to="/ai-studio/library"><FolderOpen size={15} /> 创作记录</Link><Link className="ais-secondary" to="/projects"><FolderOpen size={15} /> 打开我的项目</Link></div>
      </section>
    </div>
  );
}
function Chat({
  s,
  parent: initialEditBase,
  patch,
  appendReply,
  generate,
  jobs,
  generationCreditCost,
  retryGeneration,
  show,
  stored,
  syncing,
  initialReplyPending,
  initialReplyError,
  retryInitialReply,
  clearInitialReplyError,
}: {
  s: Session;
  parent?: Result;
  patch: (s: Session) => void;
  appendReply: (reply: string) => void;
  generate: (s: Session, referenceImage?: ReferenceImage, parentId?: string, editPrompt?: string) => Promise<void>;
  jobs: StudioJob[];
  generationCreditCost: number | null;
  retryGeneration: (job: StudioJob) => Promise<void>;
  show: (r: Result) => void;
  stored: boolean;
  syncing: boolean;
  initialReplyPending: boolean;
  initialReplyError: string;
  retryInitialReply: () => void;
  clearInitialReplyError: () => void;
}) {
  const [panel, setPanel] = useState(false);
  const [text, setText] = useState('');
  const [referenceImage, setReferenceImage] = useState<ReferenceImage | undefined>(initialEditBase ? undefined : s.referenceImage);
  const [changedRequirements, setChangedRequirements] = useState<Partial<Brief>>({});
  // Undefined follows the latest result. Null clears the base for the next generation.
  const [selectedBaseId, setSelectedBaseId] = useState<string | null | undefined>(initialEditBase?.id);
  const [generationError, setGenerationError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const activeJob = jobs.find(isActiveJob);
  const lastJob = jobs.at(-1);
  const generating = Boolean(activeJob) || retrying;
  const selectedBase = selectedBaseId === undefined && !generating &&
      lastJob?.status !== 'failed' && lastJob?.status !== 'submission-failed'
    ? s.results.at(-1)
    : s.results.find((result) => result.id === selectedBaseId);
  const parent = referenceImage ? undefined : selectedBase;
  const [replying, setReplying] = useState(false);
  const [failedReply, setFailedReply] = useState<{ turn: Session; error: string } | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  const followingThread = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const submitting = replying || initialReplyPending;
  useEffect(() => {
    const conversation = thread.current;
    if (conversation) conversation.scrollTop = conversation.scrollHeight;
  }, [s.messages.length, s.results.length, parent?.id, generating, submitting]);
  useEffect(() => {
    const conversation = thread.current;
    if (!conversation) return;
    const observer = new ResizeObserver(() => {
      if (followingThread.current) conversation.scrollTop = conversation.scrollHeight;
    });
    observer.observe(conversation);
    return () => observer.disconnect();
  }, []);
  const set = (k: keyof Brief, v: string) => {
    setChangedRequirements((current) => ({ ...current, [k]: v }));
    patch({ ...s, brief: { ...s.brief, [k]: v } });
  };
  async function requestReply(next: Session) {
    if (replying || initialReplyPending) return;
    setReplying(true);
    setFailedReply(null);
    try {
      const response = await sendAiStudioMessage(latestUserTurn(next.messages), next.brief);
      appendReply(response.reply);
    } catch (reason) {
      setFailedReply({ turn: next, error: reason instanceof Error ? reason.message : '对话模型请求失败。' });
    } finally {
      setReplying(false);
    }
  }
  function submit(value: string, generation: Generation, referenceImage?: ReferenceImage) {
    if (replying || initialReplyPending) return;
    const v = value.trim();
    if (!v) return;
    const data = extract(v, Boolean(referenceImage));
    const brief = {
      space: data.space || s.brief.space,
      style: data.style || s.brief.style,
      mood: data.mood || b.mood,
      notes: v,
    };
    const next = {
      ...s,
      brief,
      generation,
      referenceImage: undefined,
      messages: [...s.messages, { who: 'user' as const, text: v, referenceImage }],
    };
    clearInitialReplyError();
    patch(next);
    setText('');
    setReferenceImage(undefined);
    setChangedRequirements({});
    void requestReply(next);
  }
  const b = referenceImage
    ? { space: '', style: '', mood: '', notes: '', ...changedRequirements }
    : s.brief;
  const active = !b.space ? 'space' : !b.style ? 'style' : !b.mood ? 'mood' : null;
  const showBriefSuggestions = s.results.length === 0 &&
    !jobs.length && !submitting && !initialReplyError && !failedReply;
  const availableRequirements: { key: keyof Brief; label: string; value: string }[] = [
    { key: 'space', label: '空间', value: b.space },
    { key: 'style', label: '风格', value: b.style },
    { key: 'mood', label: '氛围', value: b.mood },
    { key: 'notes', label: '本轮描述', value: b.notes },
  ];
  const requirements = availableRequirements.filter((item) => item.value.trim().length > 0);
  const versionNumbers = new Map(s.results.map((item, index) => [item.id, index + 1]));
  const selectEditBase = (result: Result) => {
    setSelectedBaseId(result.id);
    setReferenceImage(undefined);
    input.current?.focus({ preventScroll: true });
  };
  const timeline = [
    ...s.messages.map((item, index) => ({ kind: 'message' as const, item, index, position: index })),
    ...s.results.map((item, index) => ({
      kind: 'result' as const,
      item,
      index,
      position: item.messageIndex ?? s.messages.length,
    })),
    ...jobs.filter((job) => job.status !== 'succeeded').map((item, index) => ({
      kind: 'job' as const, item, index, position: Math.min(item.messageIndex, s.messages.length),
    })),
  ].sort((a, b) =>
    a.position - b.position ||
    timelineOrder[a.kind] - timelineOrder[b.kind] || a.index - b.index,
  );
  const removeRequirement = (key: keyof Brief) => set(key, '');
  const clearRequirements = () => {
    setChangedRequirements({});
    patch({ ...s, brief: { space: '', style: '', mood: '', notes: '' } });
  };
  const retryJob = async (job: StudioJob) => {
    if (generating) return;
    setRetrying(true);
    setGenerationError('');
    try {
      await retryGeneration(job);
    } catch (reason) {
      setGenerationError(reason instanceof Error ? reason.message : '无法提交重试。');
    } finally {
      setRetrying(false);
    }
  };
  const gen = (value: string, generation: Generation, referenceImage?: ReferenceImage) => {
    if (generating) return;
    clearInitialReplyError();
    setFailedReply(null);
    const v = value.trim();
    const changes = parent
      ? availableRequirements.filter(({ key }) => b[key] !== parent.brief[key])
      : referenceImage ? availableRequirements : [];
    if (parent && !v && !changes.some(({ value: nextValue }) => nextValue.trim())) {
      setGenerationError('先写下想修改的地方。');
      return;
    }
    const source = referenceImage ?? (parent ? { url: parent.imageUrl || image[parent.scene], label: '修改底图' } : undefined);
    const d = extract(v, Boolean(source));
    const brief = {
      ...b,
      space: d.space || b.space || '客厅',
      style: d.style || b.style || (source ? '' : '现代简约'),
      mood: d.mood || b.mood || (source ? '' : '自然采光'),
      notes: v || b.notes,
    };
    const editText = changes
      .filter(({ key, value: nextValue }) => nextValue.trim() && (key !== 'notes' || !v || Boolean(referenceImage)))
      .map(({ key, label, value: nextValue }) => key === 'notes' ? nextValue : `${label}改为${nextValue}`)
      .join('。');
    const message: Message | undefined = v || parent
      ? { who: 'user', text: v || editText || '生成修改版', referenceImage: source, editResultId: parent?.id }
      : undefined;
    const next: Session = {
      ...s,
      brief,
      generation,
      referenceImage: undefined,
      messages: message ? [...s.messages, message] : s.messages,
    };
    patch(next);
    setGenerationError('');
    setText('');
    setReferenceImage(undefined);
    setChangedRequirements({});
    setSelectedBaseId(undefined);
    const editPrompt = source ? [v, editText].filter(Boolean).join('。') : undefined;
    void generate(next, source, parent?.id, editPrompt || undefined);
  };
  return (
    <section className="ais-conversation" aria-label="创作对话工作区">
      <header className="ais-pagehead">
        <div>
          <h1>{s.title}</h1>
          <p role="status">{syncing ? '正在同步创作…' : stored ? '创作已保存' : '等待同步'}</p>
        </div>
        <button className="ais-secondary" aria-expanded={panel} aria-controls="ais-conversation-brief" onClick={() => setPanel(!panel)}>
          <SlidersHorizontal size={15} />
          设计要求
        </button>
      </header>
      <div className={'ais-chatgrid' + (panel ? '' : ' closed')}>
        <section className="ais-chatcard">
          <div
            className="ais-thread"
            ref={thread}
            role="log"
            aria-label="对话内容"
            aria-relevant="additions text"
            tabIndex={0}
            onScroll={(event) => {
              const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
              followingThread.current = scrollHeight - scrollTop - clientHeight < 40;
            }}
          >
            {timeline.map((entry) => entry.kind === 'message' ? (
              <div key={`message-${entry.index}`} className={`ais-msg ${entry.item.who}${entry.item.editResultId ? ' ais-edit-message' : ''}`}>
                <b>{entry.item.who === 'assistant' ? <><Sparkles size={15} />设计助手</> : '你'}</b>
                {entry.item.editResultId && versionNumbers.has(entry.item.editResultId) && (
                  <Link className="ais-edit-source" to={`${base}/s/${s.id}/results/${entry.item.editResultId}`}>
                    {entry.item.referenceImage && <StudioImage src={entry.item.referenceImage.url} alt={entry.item.referenceImage.label} />}
                    修改第 {versionNumbers.get(entry.item.editResultId)} 版 <ArrowRight size={14} />
                  </Link>
                )}
                <p>{entry.item.text}</p>
                {entry.item.referenceImage && (!entry.item.editResultId || !versionNumbers.has(entry.item.editResultId)) && (
                  <StudioImage className="ais-message-reference" src={entry.item.referenceImage.url} alt={entry.item.referenceImage.label} />
                )}
              </div>
            ) : entry.kind === 'result' ? (
              <article className="ais-msg assistant ais-generated-result" key={`result-${entry.item.id}`}>
                <b><Sparkles size={15} />设计助手</b>
                <button className="ais-generated-result-link" type="button" onClick={() => show(entry.item)} aria-label={`查看第 ${entry.index + 1} 版效果图详情`}>
                  <span className="ais-generated-result-image">
                    <StudioImage src={entry.item.imageUrl || image[entry.item.scene]} alt={`${s.title}第 ${entry.index + 1} 版效果图`} />
                  </span>
                  <span className="ais-generated-result-heading">
                    <span className="ais-result-label">
                      效果图 · 第 {entry.index + 1} 版
                      {entry.item.parent && versionNumbers.has(entry.item.parent) && (
                        <small>基于第 {versionNumbers.get(entry.item.parent)} 版修改</small>
                      )}
                    </span>
                    <span>查看详情 <ArrowRight size={15} /></span>
                  </span>
                </button>
                <button
                  className="ais-textbtn ais-continue-edit"
                  type="button"
                  aria-label={`继续修改第 ${entry.index + 1} 版`}
                  onClick={() => selectEditBase(entry.item)}
                >
                  <SlidersHorizontal size={15} />继续修改
                </button>
              </article>
            ) : (
              <GenerationJobStatus key={entry.item.id} job={entry.item} busy={generating} creditCost={generationCreditCost}
                retry={() => void retryJob(entry.item)} />
            ))}
            {submitting && (
              <div className="ais-chat-pending" role="status" aria-live="polite">
                <span className="ais-chat-pending-dot" />
                正在请求对话模型…
              </div>
            )}
            {initialReplyError && (
              <div className="ais-chat-error" role="alert">
                <span>{initialReplyError}</span>
                <button type="button" onClick={retryInitialReply} disabled={submitting}>重试对话</button>
              </div>
            )}
            {failedReply && (
              <div className="ais-chat-error" role="alert">
                <span>{failedReply.error}</span>
                <button type="button" onClick={() => void requestReply(failedReply.turn)} disabled={submitting}>重试对话</button>
              </div>
            )}
            {showBriefSuggestions && (active === 'style' || active === 'mood') && (
              <div className="ais-stylechoices">
                {[ideas[0], ideas[1], ideas[2]].map((v, i) => (
                  <button onClick={() => set(active, active === 'mood' ? moods[i] : v.style)} key={v.style}>
                    <img src={image[v.scene]} alt="" />
                    {active === 'mood' ? moods[i] : v.style}
                  </button>
                ))}
              </div>
            )}
            {showBriefSuggestions && active === 'space' && (
              <div className="ais-quick">
                {spaces.map((v) => (
                  <button key={v} onClick={() => set('space', v)}>
                    {v}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
        {panel && (
          <aside className="ais-panel" id="ais-conversation-brief" aria-label="设计要求">
            <h2>设计要求</h2>
            {(
              [
                ['space', '空间类型', spaces],
                ['style', '装修风格', styles],
                ['mood', '空间氛围', moods],
              ] as const
            ).map(([k, label, opts]) => (
              <label key={k}>
                {label}
                <select value={b[k]} disabled={submitting} onChange={(e) => set(k, e.target.value)}>
                  <option value="">未指定</option>
                  {b[k] && !(opts as readonly string[]).includes(b[k]) && <option>{b[k]}</option>}
                  {opts.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              关键要求
              <textarea value={b.notes} disabled={submitting} onChange={(e) => set('notes', e.target.value)} />
            </label>
          </aside>
        )}
      </div>
      <div className="ais-composer-dock">
        {generationError && <div className="ais-composer-error" role="alert">{generationError}</div>}
        <StudioComposer
          conversation text={text} setText={setText} input={input} sendChat={submit} generate={gen}
          generating={generating} submitting={submitting} initialGeneration={s.generation}
          referenceImage={referenceImage} setReferenceImage={setReferenceImage}
          editBase={parent ? {
            url: parent.imageUrl || image[parent.scene],
            label: `第 ${versionNumbers.get(parent.id)} 版效果图`,
            clear: () => setSelectedBaseId(null),
          } : undefined}
          requirements={requirements} removeRequirement={removeRequirement} clearRequirements={clearRequirements}
        />
        <p className="ais-composer-hint">Enter {parent ? '生成修改版' : '生成效果图'} · Shift + Enter 换行{generating ? ' · 正在生成，请稍候…' : submitting ? ' · 正在等待设计助手回复…' : ''}</p>
      </div>
    </section>
  );
}
