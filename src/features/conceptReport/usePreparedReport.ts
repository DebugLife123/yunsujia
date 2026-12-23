import { useEffect, useState } from 'react';
import type { ConceptDocument, ReportInput } from './document';
import { prepareDocument } from './export';

/** Scope every result to its exact inputs so a prior project/version can never unlock a new report. */
export function usePreparedReport(input: ReportInput, scope: string, enabled: boolean, retry: number) {
  const [state, setState] = useState<{ input: ReportInput; scope: string; retry: number; doc?: ConceptDocument; error?: string }>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    prepareDocument(input).then(doc => {
      if (active) setState({ input, scope, retry, doc });
    }).catch(error => {
      if (active) setState({ input, scope, retry, error: error instanceof Error ? error.message : '汇报素材准备失败，请重试。' });
    });
    return () => { active = false; };
  }, [input, scope, enabled, retry]);
  return enabled && state?.input === input && state.scope === scope && state.retry === retry ? state : undefined;
}
