import { Fragment, type ElementType, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import userAgreement from '../../docs/legal-drafts/用户服务协议-草案.md?raw';
import privacyPolicy from '../../docs/legal-drafts/隐私政策-草案.md?raw';
import refundPolicy from '../../docs/legal-drafts/退款与售后政策.md?raw';
import './LegalDocumentPage.css';

type DocumentKey = 'user-agreement' | 'privacy-policy' | 'refunds';
const documents: Record<DocumentKey, { title: string; body: string }> = {
  'user-agreement': { title: '用户服务协议', body: userAgreement },
  'privacy-policy': { title: '隐私政策', body: privacyPolicy },
  refunds: { title: '退款与售后政策', body: refundPolicy },
};

function inline(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s)]+)/g).filter(Boolean);
  return parts.map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.endsWith('`')) return <code key={key}>{part.slice(1, -1)}</code>;
    if (/^https?:\/\//.test(part)) return <a key={key} href={part} target="_blank" rel="noopener noreferrer">{part}</a>;
    return <Fragment key={key}>{part}</Fragment>;
  });
}

function renderMarkdown(markdown: string): ReactNode[] {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line) { index += 1; continue; }
    if (line === '---') { blocks.push(<hr key={`hr-${index}`} />); index += 1; continue; }
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = Math.min(heading[1].length + 1, 6);
      const Tag = `h${level}` as ElementType;
      blocks.push(<Tag key={`heading-${index}`}>{inline(heading[2], `heading-${index}`)}</Tag>);
      index += 1;
      continue;
    }
    if (line.startsWith('> ')) {
      const quote: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith('>')) quote.push(lines[index++].trim().replace(/^> ?/, ''));
      blocks.push(<blockquote key={`quote-${index}`}>{quote.map((item, itemIndex) => <p key={itemIndex}>{inline(item, `quote-${index}-${itemIndex}`)}</p>)}</blockquote>);
      continue;
    }
    const isOrdered = /^\d+\.\s+/.test(line);
    const isUnordered = /^-\s+/.test(line);
    if (isOrdered || isUnordered) {
      const items: string[] = [];
      while (index < lines.length) {
        const item = lines[index].trim();
        if (isOrdered && /^\d+\.\s+/.test(item)) items.push(item.replace(/^\d+\.\s+/, ''));
        else if (isUnordered && /^-\s+/.test(item)) items.push(item.replace(/^-\s+/, ''));
        else break;
        index += 1;
      }
      const List = isOrdered ? 'ol' : 'ul';
      blocks.push(<List key={`list-${index}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{inline(item, `list-${index}-${itemIndex}`)}</li>)}</List>);
      continue;
    }
    const paragraph: string[] = [line];
    index += 1;
    while (index < lines.length) {
      const next = lines[index].trim();
      if (!next || next === '---' || /^(#{1,6})\s+/.test(next) || next.startsWith('> ') || /^\d+\.\s+/.test(next) || /^-\s+/.test(next)) break;
      paragraph.push(next);
      index += 1;
    }
    blocks.push(<p key={`paragraph-${index}`}>{inline(paragraph.join(' '), `paragraph-${index}`)}</p>);
  }
  return blocks;
}

export default function LegalDocumentPage() {
  const { pathname } = useLocation();
  const key = pathname.split('/').filter(Boolean).at(-1) as DocumentKey;
  const document = documents[key];
  if (!document) return <section className="legal-document"><h1>页面不存在</h1><Link to="/">返回首页</Link></section>;
  return <article className="legal-document">
    <Link className="legal-back" to="/">← 返回首页</Link>
    <header><span>YUNSUJIA · LEGAL</span><h1>{document.title}</h1><p>湖南省易装盟匠信息科技有限公司</p></header>
    <div className="legal-document-body">{renderMarkdown(document.body.replace(/^# .+\r?\n/, ''))}</div>
  </article>;
}
