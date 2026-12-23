import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAppStore } from '../../stores/appStore';
import type { Project } from '../../services/dataContracts';
import { listBudgets, type SavedBudget } from '../../services/budgetApi';
import ProjectBudgetHistory from './ProjectBudgetHistory';
import ProjectInquiry from './ProjectInquiry';

export default function ProjectBusinessPanel({ project, versionId }: { project: Project; versionId?: string }) {
  const user = useAppStore(state => state.authSession?.user);
  const [budgets, setBudgets] = useState<SavedBudget[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void listBudgets(project.id, { throwOnError: true }).then(rows => { if (current) { setBudgets(rows); setState('ready'); } }).catch(() => { if (current) setState('error'); });
    return () => { current = false; };
  }, [project.id, attempt]);
  if (!user) return null;
  const budgetUrl = `/budget/details?projectId=${encodeURIComponent(project.id)}`;
  return <ProjectInquiry project={project} versionId={versionId} budgets={budgets} budgetState={state} budgetUrl={budgetUrl} editUrl={`/workspace?projectId=${project.id}`} user={user}>
    <section className="detail-section"><div className="detail-section-heading"><h3>预算历史</h3><Link to={budgetUrl}>创建详细预算 →</Link></div>
      {state === 'loading' ? <p>正在读取预算…</p> : state === 'error' ? <p role="alert">预算读取失败。<button type="button" onClick={()=>{setState('loading');setAttempt(n=>n+1);}}>重试</button></p> : <ProjectBudgetHistory budgets={budgets} />}
    </section>
  </ProjectInquiry>;
}
