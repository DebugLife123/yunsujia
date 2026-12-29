import { useEffect, useRef, useState, type RefObject, type FormEvent, type ChangeEvent } from 'react';
import { ArrowUp, ChevronDown, Plus, Sparkles } from './StudioIcons';
import { uploadAiStudioReference } from '../../services/aiStudioImages';
import type { Brief, ReferenceImage } from './model';
import { defaults, type Generation } from './generation';
import { GenerationTool, TemplateTool } from './LauncherPanels';
import { StudioImage } from './StudioImage';
import './launcher.css';
import { getAiStudioPublicModels } from '../../services/aiStudioGeneration';

type Props = {
  text: string;
  setText: (text: string) => void;
  input: RefObject<HTMLTextAreaElement | null>;
  sendChat: (text: string, options: Generation, referenceImage?: ReferenceImage) => void;
  generate: (text: string, options: Generation, referenceImage?: ReferenceImage) => void;
  conversation?: boolean;
  initialGeneration?: Generation;
  referenceImage?: ReferenceImage;
  setReferenceImage: (image?: ReferenceImage) => void;
  editBase?: ReferenceImage & { clear: () => void };
  generating?: boolean;
  submitting?: boolean;
  requirements?: { key: keyof Brief; label: string; value: string }[];
  removeRequirement?: (key: keyof Brief) => void;
  clearRequirements?: () => void;
};

// The home launcher and conversation composer share controls and reference previews.
export function StudioLauncher(props: Props) {
  return (
    <section className="ais-launch" aria-labelledby="ais-launch-title">
      <div className="ais-launch-plane" aria-hidden="true" />
      <div className="ais-launch-inner">
        <header className="ais-launch-heading">
          <p>云速佳 CREATIVE WORKSPACE</p>
          <h1 id="ais-launch-title">AI 创作<span>工作台</span></h1>
        </header>
        <StudioComposer {...props} />
      </div>
    </section>
  );
}

export function StudioComposer({ text, setText, input, sendChat, generate, conversation = false, initialGeneration, referenceImage, setReferenceImage, editBase, generating = false, submitting = false, requirements = [], removeRequirement, clearRequirements }: Props) {
  const [invalid, setInvalid] = useState(false);
  const [generation, setGeneration] = useState(initialGeneration ?? defaults);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [creditCost, setCreditCost] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const appliedTemplate = useRef<{ prompt: string; image?: ReferenceImage } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  useEffect(() => {
    let active = true;
    void getAiStudioPublicModels().then((result) => {
      if (!active) return;
      setAvailableModels(result.models);
      setCreditCost(result.generationCreditCost);
      setGeneration((current) => ({ ...current, model: current.model && result.models.includes(current.model) ? current.model : result.defaultModel }));
    }).catch(() => { if (active) setAvailableModels([]); });
    return () => { active = false; };
  }, []);
  const validateText = () => {
    if (!text.trim()) {
      setInvalid(true);
      input.current?.focus();
      return false;
    }
    return true;
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (generating || uploading || (!conversation && !referenceImage && !validateText())) return;
    setInvalid(false);
    generate(text.trim() || (referenceImage ? '请参考这张图片生成效果图' : ''), generation, referenceImage);
  };
  async function uploadReference(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploading(true); setUploadError('');
    try {
      setReferenceImage(await uploadAiStudioReference(file));
      input.current?.focus();
    } catch (reason) {
      setUploadError(reason instanceof Error ? reason.message : '参考图片上传失败。');
    } finally { setUploading(false); }
  }
  return (
    <form className={`ais-launch-form${conversation ? ' is-conversation' : ''}`} onSubmit={submit}>
      {editBase && (
        <div className="ais-reference-chip ais-edit-base">
          <StudioImage src={editBase.url} alt="" />
          <span><small>修改底图</small><strong title={editBase.label}>{editBase.label}</strong></span>
          <button type="button" aria-label="移除修改底图" onClick={editBase.clear}>×</button>
        </div>
      )}
      <textarea
        ref={input}
        aria-label={conversation ? "补充描述" : "描述你的空间想法"}
        maxLength={800}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(false);
        }}
        aria-invalid={invalid && !text.trim()}
        placeholder={editBase ? '描述这张图要怎么改…' : conversation ? '继续描述你的想法，或选择提示词模板…' : '输入文字，或选用灵感示例，开始你的创作旅程…'}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            if (!uploading && !submitting && validateText()) sendChat(text, generation, referenceImage);
          }
        }}
      />
      {referenceImage && <div className="ais-reference-chip">
        <img src={referenceImage.url} alt="" />
        <span><small>参考图</small><strong title={referenceImage.label}>{referenceImage.label}</strong></span>
        <button type="button" aria-label="移除参考图" onClick={() => setReferenceImage(undefined)}>×</button>
      </div>}
      {conversation && <section className="ais-generation-brief" aria-label="本次生图要求">
        <header><strong>本次生图要求</strong>{requirements.length > 0 && <button type="button" onClick={clearRequirements}>清空要求</button>}</header>
        {requirements.length ? <div className="ais-generation-brief-list">{requirements.map((requirement) => <button type="button" className="ais-generation-brief-chip" key={requirement.key} title={`移除${requirement.label}要求：${requirement.value}`} aria-label={`移除${requirement.label}要求：${requirement.value}`} onClick={() => removeRequirement?.(requirement.key)}><small>{requirement.label}</small><span>{requirement.value}</span><i aria-hidden="true">×</i></button>)}</div> : <p>暂无要求。发送描述，或在“设计要求”中选择空间、风格和氛围。</p>}
      </section>}
      {invalid && !text.trim() && (
        <p role="alert" className="ais-launch-error">
          请输入描述，或上传一张参考图片。
        </p>
      )}
      {uploadError && <p role="alert" className="ais-launch-error">{uploadError}</p>}
      <div className="ais-launch-tools">
        <div className="ais-launch-controls">
          <input ref={fileInput} className="ais-reference-file" type="file" accept="image/jpeg,image/png,image/webp" aria-label="上传参考图片" onChange={(event) => void uploadReference(event)} />
          <button type="button" className="ais-launch-example" title="上传参考图片" aria-label={uploading ? '正在上传参考图片' : '上传参考图片'} disabled={uploading} onClick={() => fileInput.current?.click()}><Plus size={21} /></button>
          <label className="ais-launch-choice" title="选择可用的生图模型">
            <span>{generation.model || (availableModels.length ? '选择模型' : '暂无可用模型')}</span> <ChevronDown size={14} />
            <select aria-label="模型名称" value={generation.model || ''} onChange={(event) => setGeneration((current) => ({ ...current, model: event.target.value }))}>
              <option value="" disabled>选择模型</option>
              {availableModels.map((model) => <option value={model} key={model}>{model}</option>)}
            </select>
          </label>
          <GenerationTool value={generation} change={setGeneration} />
          <TemplateTool apply={(template) => {
            const previous = appliedTemplate.current;
            const draft = previous && text.endsWith(previous.prompt)
              ? text.slice(0, -previous.prompt.length).trimEnd()
              : text.trim();
            const nextImage = !editBase && !uploading && (!referenceImage || referenceImage === previous?.image)
              ? template.preview ? { url: template.preview, label: template.name } : undefined
              : referenceImage;
            const nextText = [draft, template.prompt].filter(Boolean).join('\n\n');
            setText(nextText.length > 800
              ? [draft.slice(0, Math.max(0, 798 - template.prompt.length)).trimEnd(), template.prompt].filter(Boolean).join('\n\n').slice(0, 800)
              : nextText);
            if (nextImage !== referenceImage) setReferenceImage(nextImage);
            appliedTemplate.current = { prompt: template.prompt, image: nextImage === referenceImage ? previous?.image : nextImage };
            setInvalid(false);
            input.current?.focus();
          }} />
        </div>
        <div className="ais-launch-end">
          <span>{text.length} / 800</span>
          <button type="button" className="ais-launch-send" aria-label="发送对话" title="发送对话" disabled={submitting} onClick={() => {
            if (validateText()) sendChat(text, generation, referenceImage);
          }}>
            <ArrowUp size={18} />
          </button>
          <button type="submit" className="ais-launch-generate" disabled={generating || uploading || creditCost === null}>
            <Sparkles size={17} />{generating ? '正在生成效果图…' : creditCost === null ? '正在读取积分设置…' : `${editBase ? '生成修改版' : '生成效果图'}${creditCost === 0 ? ' · 免费' : ` · ${creditCost / 100} 积分`}`}
          </button>
        </div>
      </div>
    </form>
  );
}
