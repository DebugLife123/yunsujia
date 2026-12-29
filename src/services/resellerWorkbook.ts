import writeExcelFile, { type Row } from 'write-excel-file/browser';
import { apiRequest, currentAccessToken } from './authSession';
import { resellerLevelLabels, withdrawalStatus, type Withdrawal, billProgress, incomeSources, remainingWithdrawal,
  saasSettlementStatus, type IncomeSource, type RevenueEntry, type SaasSettlementStatus } from './saasRevenue';
import { goals, type Agent } from './resellerPerformance';

type Transfer = { resellerId: string; name: string; code: string; request: Withdrawal };
const time = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' });
const money = (cents: number) => ({ value: cents / 100, format: '#,##0.00' });
function table(sheet: string, headers: string[], widths: number[], rows: Row[]) {
  return {
    sheet, columns: widths.map((width) => ({ width })), stickyRowsCount: 1,
    autoFilter: rows.length ? { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: headers.length } } : undefined,
    data: [headers.map((value) => ({ value, fontWeight: 'bold' as const, textColor: '#FFFFFF', backgroundColor: '#23569B' })), ...rows],
  };
}

export async function downloadReport(month: string, agents: Agent[], admin: boolean, region: string, filtered: boolean, signal: AbortSignal) {
  const token = currentAccessToken();
  const selected = new Set(agents.map((a) => a.resellerId));
  const sheets = [table('月度业绩', ['月份','代理名称','代理编码','当月级别','新增注册','认证通过','付费企业','关联充值（元）','分成收益（元）','统计地区'],
    [14,26,24,27,15,15,15,20,20,24], agents.map((a) => [
      month,a.name,a.code,a.level === 'UNASSIGNED' ? '当月无辖区' : resellerLevelLabels[a.level],
      a.registrations,a.certified,a.payingCompanies,money(a.rechargeCents),money(a.earningsCents),region || '全部地区',
    ]))];
  // Whole-agent targets and monthly bills cannot be apportioned by order region.
  if (!region) {
    sheets.push(table('目标完成率', ['月份','代理名称','代理编码','考核项目','实际（家）','目标（家）','完成率','尚差（家）'],
      [14,26,24,18,16,16,16,16], agents.flatMap((a) => goals.map(([key,label]) => {
        const target = a.target?.[key];
        return [month,a.name,a.code,label,a[key],target || null,
          target ? { value: a[key] / target, format: '0.0%' } : null, target ? Math.max(0,target - a[key]) : null];
      }))));
    const base = admin ? '/api/v1/admin/resellers' : '/api/v1/reseller';
    const history = await apiRequest<Transfer[]>(base + '/monthly-withdrawals?month=' + month, { signal, cache: 'no-store' });
    const transfers = history.filter((row) => (!filtered && admin) || selected.has(row.resellerId));
    sheets.push(table('提现记录', ['账单月份','代理名称','代理编码','申请时间（北京时间）','申请金额（元）','已汇款（元）','当前状态','退回原因','申请编号'],
      [16,26,24,28,20,20,26,42,42], transfers.map(({ name, code, request: w }) =>
        [w.month,name,code,time.format(new Date(w.requestedAt)),money(w.amountCents),money(w.paidCents),
          withdrawalStatus[w.status],w.rejectionReason || '',w.id])));
  }
  sheets.push(table('统计说明', ['项目','说明'], [22,105], [
    ['统计月份', month + ' · 北京时间自然月，企业按推广来源统计，付费企业当月去重。'],
    ['关联充值','同一笔算力充值可关联省、市两位代理，不能跨代理相加。'],
    ['分成收益','按实收月统计本人订阅和算力分成，退款和提现不冲减此项。'],
    ...(region ? [['地区筛选',region + ' · 仅含地区业绩。切换至全部地区可导出完整目标和提现记录。']] :
      [['目标完成率','实际家数除以当月目标。未设置的项目留空，超额完成按实际比例显示。'],
       ['提现记录','按结算账单所属月份列示，含已退回记录。实际汇款请以已汇款列为准。']]),
  ]));
  await saveWorkbook(sheets, (admin ? '总部代理' : '我的') + (region ? '地区业绩-' : '经营月报-') + month + '.xlsx', token, signal);
}

async function saveWorkbook(sheets: ReturnType<typeof table>[], filename: string, token: ReturnType<typeof currentAccessToken>, signal: AbortSignal) {
  const blob = await writeExcelFile(sheets).toBlob();
  if (signal.aborted || token !== currentAccessToken()) return;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

type Statement = {
  name: string; code: string; generatedAt: string; startsOn: string; endsOn: string;
  entries: RevenueEntry[]; withdrawals: Withdrawal[];
  bill: null | {
    revision: number; status: SaasSettlementStatus; accruedCents: number; payableCents: number; paidCents: number;
    disputes: { decision: string | null }[];
    transfers: { receiptId: string; amountCents: number; paidOn: string; available: boolean }[];
  };
};

export async function downloadStatement(month: string, settlement: boolean, source: IncomeSource, signal: AbortSignal) {
  if (signal.aborted) return;
  const token = currentAccessToken();
  const query = new URLSearchParams({ month, source, type: settlement ? 'SETTLEMENT' : 'ENTRIES' });
  const data = await apiRequest<Statement>('/api/v1/reseller/revenue/statement?' + query, { signal, cache: 'no-store' });
  if (signal.aborted || token !== currentAccessToken()) return;
  const { entries, bill, withdrawals } = data;
  const title = settlement ? '月结对账单' : '收益明细';
  const summary: Row[] = [
    ['代理', data.name], ['代理编码', data.code], ['统计范围', data.startsOn + ' 至 ' + data.endsOn + '（北京时间）'],
    ['生成时间', time.format(new Date(data.generatedAt))], ['收入来源', incomeSources[source]],
    ['记录数', entries.length], ['明细分益合计（元）', money(entries.reduce((sum, e) => sum + e.shareCents, 0))],
    ['分益说明', '退款由总部处理。进度按整张账单展示，汇款不逐笔分摊到订单。'],
  ];
  if (bill) summary.push(
    ['账单版本', bill.revision], ['账单进度', bill.disputes.some(d => !d.decision) ? '异议处理中' : saasSettlementStatus[bill.status]],
    ['出账时本期分益（元）', money(bill.accruedCents)], ['应付（元）', money(bill.payableCents)],
    ['已汇（元）', money(bill.paidCents)], ['待汇（元）', money(bill.payableCents - bill.paidCents)],
    ['对账说明', '应付可含往期结转。出账后补分可导致明细合计与出账时分益不同。电子回单请在结算汇总下载。'],
  );
  const sheets = [
    table(title, ['项目','内容'], [28,88], summary),
    table('分益明细', ['日期','来源','订单号','业务','地区','方案','实收变动（元）','省代比例','市代比例','我的分益（元）','所属账期','账期进度'],
      [16,18,54,14,24,12,20,14,14,19,16,24], entries.map(e => [
        e.entryOn, incomeSources[e.source], e.orderNo, e.kind === 'REFUND' ? '退款' : '实收', [e.province,e.city].filter(Boolean).join(' '),
        'V' + e.policyVersion, money(e.amountCents), e.provinceRate + '%', e.cityRate + '%', money(e.shareCents),
        e.kind === 'REFUND' ? '' : e.settlementMonth, billProgress(e),
      ])),
  ];
  if (bill) sheets.push(
    table('提现记录', ['申请时间（北京时间）','申请（元）','已汇（元）','待汇（元）','进度','退回原因','申请编号'], [28,18,18,18,28,42,42],
      withdrawals.map(w => [time.format(new Date(w.requestedAt)), money(w.amountCents), money(w.paidCents),
        money(remainingWithdrawal(w)), withdrawalStatus[w.status], w.rejectionReason || '', w.id])),
    table('汇款记录', ['汇款日','金额（元）','电子回单','回单标识'], [16,18,24,42],
      bill.transfers.map(t => [t.paidOn, money(t.amountCents), t.available ? '可下载' : '待总部上传', t.receiptId])),
  );
  await saveWorkbook(sheets, title + '-' + month + (source === 'ALL' ? '' : '-' + incomeSources[source]) + '.xlsx', token, signal);
}
