import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bell,
  Bot,
  CheckCircle2,
  CreditCard,
  Database,
  FileSpreadsheet,
  FileText,
  History,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  PLAN_MONTHLY_PRICES,
  SubscriptionPlan,
  SuperAiActionLog,
  SuperAiChartSeries,
  SuperAiMessage,
  SuperAiPendingAction,
  SuperAiSession,
  SuperAiStructuredPayload,
  UserAccount,
} from '../types';
import { useTranslation } from '../i18n/LanguageContext';
import {
  appendSuperAiMessage,
  createSuperAiSession,
  deleteSuperAiSession,
  executeConfirmedSuperAiAction,
  fetchSuperAiOverview,
  PlatformSnapshotDto,
  recordSuperAiBillingUpdate,
  sendSuperAiChat,
  subscribeSuperAiActionLogs,
  subscribeSuperAiMessages,
  subscribeSuperAiSessions,
  updateSuperAiMessageActionStatus,
} from '../services/superAiClient';
import { exportSuperAiReportToExcel } from '../utils/excelExport';
import { exportSuperAiReportToPdf } from '../utils/pdfExport';
import { formatLocalDateTime } from '../utils/date';

type AiSubTab = 'chat' | 'finance' | 'security';
type CenterFilter = 'all' | 'issues' | 'trial' | 'expiring' | 'inactive30d';

interface SuperAdminAiViewProps {
  currentUser: UserAccount;
}

function InlineAiChart({ chart }: { chart: SuperAiChartSeries }) {
  const items = (chart.items || []).slice(0, 12);
  if (items.length === 0) return null;

  const hasSecondary = items.some(
    (it) => typeof it.secondaryValue === 'number' && Number.isFinite(it.secondaryValue)
  );

  const maxVal = Math.max(
    1,
    ...items.map((it) =>
      Math.max(
        Number(it.value) || 0,
        typeof it.secondaryValue === 'number' ? it.secondaryValue : 0
      )
    )
  );

  const width = 580;
  const height = 210;
  const padLeft = 42;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold text-slate-900 dark:text-white">
          {chart.title}
          {chart.unit ? (
            <span className="ml-1.5 text-[11px] font-normal text-slate-500">({chart.unit})</span>
          ) : null}
        </div>
        <div className="flex items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#0943FF]" />
            <span>{chart.primaryLabel || 'Value'}</span>
          </span>
          {hasSecondary && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
              <span>{chart.secondaryLabel || 'Secondary'}</span>
            </span>
          )}
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[360px] h-auto">
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const y = padTop + plotH * (1 - frac);
            const val = Math.round(maxVal * frac);
            return (
              <g key={frac}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="currentColor"
                  className="text-slate-200 dark:text-slate-800"
                  strokeDasharray="3 3"
                />
                <text
                  x={padLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-slate-400 text-[9px] font-mono-tabular"
                >
                  {val}
                </text>
              </g>
            );
          })}

          {chart.type === 'line' ? (
            <>
              <polyline
                fill="none"
                stroke="#0943FF"
                strokeWidth="2.5"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={items
                  .map((it, idx) => {
                    const x =
                      padLeft +
                      (items.length === 1 ? plotW / 2 : (idx / (items.length - 1)) * plotW);
                    const y = padTop + plotH * (1 - (Number(it.value) || 0) / maxVal);
                    return `${x},${y}`;
                  })
                  .join(' ')}
              />
              {hasSecondary && (
                <polyline
                  fill="none"
                  stroke="#F59E0B"
                  strokeWidth="2"
                  strokeDasharray="4 3"
                  points={items
                    .map((it, idx) => {
                      const x =
                        padLeft +
                        (items.length === 1 ? plotW / 2 : (idx / (items.length - 1)) * plotW);
                      const y = padTop + plotH * (1 - (Number(it.secondaryValue) || 0) / maxVal);
                      return `${x},${y}`;
                    })
                    .join(' ')}
                />
              )}
              {items.map((it, idx) => {
                const x =
                  padLeft +
                  (items.length === 1 ? plotW / 2 : (idx / (items.length - 1)) * plotW);
                const y = padTop + plotH * (1 - (Number(it.value) || 0) / maxVal);
                return (
                  <g key={`${it.label}_${idx}`}>
                    <circle cx={x} cy={y} r="3.5" fill="#0943FF" />
                    <text
                      x={x}
                      y={height - 14}
                      textAnchor="middle"
                      className="fill-slate-500 dark:fill-slate-400 text-[9px]"
                    >
                      {it.label.slice(0, 10)}
                    </text>
                  </g>
                );
              })}
            </>
          ) : (
            items.map((it, idx) => {
              const slotW = plotW / items.length;
              const barW = hasSecondary
                ? Math.max(8, Math.min(20, slotW * 0.34))
                : Math.max(12, Math.min(34, slotW * 0.56));
              const centerX = padLeft + slotW * idx + slotW / 2;
              const h1 = ((Number(it.value) || 0) / maxVal) * plotH;
              const y1 = padTop + plotH - h1;
              const h2 = ((Number(it.secondaryValue) || 0) / maxVal) * plotH;
              const y2 = padTop + plotH - h2;

              return (
                <g key={`${it.label}_${idx}`}>
                  <rect
                    x={hasSecondary ? centerX - barW - 1 : centerX - barW / 2}
                    y={y1}
                    width={barW}
                    height={Math.max(2, h1)}
                    rx="3"
                    fill="#0943FF"
                  />
                  {hasSecondary && (
                    <rect
                      x={centerX + 1}
                      y={y2}
                      width={barW}
                      height={Math.max(2, h2)}
                      rx="3"
                      fill="#F59E0B"
                    />
                  )}
                  <text
                    x={centerX}
                    y={height - 14}
                    textAnchor="middle"
                    className="fill-slate-500 dark:fill-slate-400 text-[9px]"
                  >
                    {it.label.slice(0, 11)}
                  </text>
                </g>
              );
            })
          )}
        </svg>
      </div>
    </div>
  );
}

export function SuperAdminAiView({ currentUser }: SuperAdminAiViewProps) {
  const { t, lang } = useTranslation();
  const [subTab, setSubTab] = useState<AiSubTab>('chat');

  const [snapshot, setSnapshot] = useState<PlatformSnapshotDto | null>(null);
  const [loadingSnapshot, setLoadingSnapshot] = useState(true);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  // Persistent Chat History
  const [sessions, setSessions] = useState<SuperAiSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SuperAiMessage[]>([]);
  const [actionLogs, setActionLogs] = useState<SuperAiActionLog[]>([]);

  const [promptInput, setPromptInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [busyMessageId, setBusyMessageId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Finance / Subscriptions Filter + Modal
  const [centerSearch, setCenterSearch] = useState('');
  const [centerFilter, setCenterFilter] = useState<CenterFilter>('all');
  const [billingModalOpen, setBillingModalOpen] = useState(false);
  const [billCenterId, setBillCenterId] = useState('');
  const [billPlan, setBillPlan] = useState<SubscriptionPlan>('pro');
  const [billStatus, setBillStatus] = useState<'paid' | 'pending' | 'overdue'>('paid');
  const [billKind, setBillKind] = useState<'payment' | 'invoice' | 'renewal' | 'upgrade'>('payment');
  const [billAmount, setBillAmount] = useState(String(PLAN_MONTHLY_PRICES.pro));
  const [billMonths, setBillMonths] = useState('1');
  const [billNote, setBillNote] = useState('');
  const [savingBilling, setSavingBilling] = useState(false);

  // Direct Confirmed Center Operations Modal (Notification / Block-Unblock from Finance Table)
  const [pendingModalAction, setPendingModalAction] = useState<SuperAiPendingAction | null>(null);
  const [noticeDraftTitle, setNoticeDraftTitle] = useState('');
  const [noticeDraftMessage, setNoticeDraftMessage] = useState('');
  const [noticeDraftSeverity, setNoticeDraftSeverity] = useState<'info' | 'warning' | 'critical'>('info');
  const [noticeModalCenter, setNoticeModalCenter] = useState<{ id: string; name: string } | null>(null);
  const [executingModalAction, setExecutingModalAction] = useState(false);

  const loadSnapshot = async () => {
    setLoadingSnapshot(true);
    setSnapshotError(null);
    try {
      const data = await fetchSuperAiOverview();
      setSnapshot(data);
      if (!billCenterId && data.centers.length > 0) {
        setBillCenterId(data.centers[0].id);
      }
    } catch (err) {
      setSnapshotError(err instanceof Error ? err.message : t.errors.unexpected);
    } finally {
      setLoadingSnapshot(false);
    }
  };

  useEffect(() => {
    void loadSnapshot();
    const unsubSessions = subscribeSuperAiSessions(currentUser.uid, (list) => {
      setSessions(list);
      setActiveSessionId((prev) => {
        if (prev && list.some((s) => s.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    });
    const unsubLogs = subscribeSuperAiActionLogs((list) => {
      setActionLogs(list);
    });
    return () => {
      unsubSessions();
      unsubLogs();
    };
  }, [currentUser.uid]);

  useEffect(() => {
    if (!activeSessionId) {
      setMessages([]);
      return;
    }
    const unsub = subscribeSuperAiMessages(activeSessionId, currentUser.uid, (list) => {
      setMessages(list);
    });
    return () => unsub();
  }, [activeSessionId, currentUser.uid]);

  const handleCreateNewSession = async () => {
    setChatError(null);
    try {
      const id = await createSuperAiSession({
        ownerUid: currentUser.uid,
        title: t.superAi.newChatBtn,
        language: lang,
      });
      setActiveSessionId(id);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : t.errors.noPermission);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    setChatError(null);
    try {
      await deleteSuperAiSession(sessionId, currentUser.uid);
      if (activeSessionId === sessionId) {
        const remaining = sessions.filter((s) => s.id !== sessionId);
        setActiveSessionId(remaining[0]?.id ?? null);
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : t.errors.noPermission);
    }
  };

  const handleSendPrompt = async (overridePrompt?: string) => {
    const text = (overridePrompt ?? promptInput).trim();
    if (!text || sending) return;

    setChatError(null);
    setFeedback(null);
    if (!overridePrompt) {
      setPromptInput('');
    }
    setSending(true);

    try {
      let targetSessionId = activeSessionId;
      let currentCount = messages.length;
      let nextTitle: string | undefined;

      if (!targetSessionId) {
        targetSessionId = await createSuperAiSession({
          ownerUid: currentUser.uid,
          title: text.slice(0, 72),
          language: lang,
        });
        setActiveSessionId(targetSessionId);
        currentCount = 0;
      } else if (currentCount === 0) {
        nextTitle = text.slice(0, 72);
      }

      const historySnapshot = messages.slice(-10).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      await appendSuperAiMessage({
        sessionId: targetSessionId,
        ownerUid: currentUser.uid,
        role: 'user',
        content: text,
        nextTitle,
        nextCount: currentCount + 1,
      });

      const apiRes = await sendSuperAiChat({
        message: text,
        language: lang,
        history: historySnapshot,
      });

      const payload: SuperAiStructuredPayload = {
        ...(apiRes.response.exportTitle ? { exportTitle: apiRes.response.exportTitle } : {}),
        ...(apiRes.response.cards ? { cards: apiRes.response.cards } : {}),
        ...(apiRes.response.chart ? { chart: apiRes.response.chart } : {}),
        ...(apiRes.response.table ? { table: apiRes.response.table } : {}),
        ...(apiRes.response.alerts ? { alerts: apiRes.response.alerts } : {}),
        ...(apiRes.response.pendingAction ? { pendingAction: apiRes.response.pendingAction } : {}),
      };

      await appendSuperAiMessage({
        sessionId: targetSessionId,
        ownerUid: currentUser.uid,
        role: 'assistant',
        content: apiRes.response.reply,
        payload: Object.keys(payload).length > 0 ? payload : null,
        actionStatus: apiRes.response.pendingAction ? 'pending' : 'none',
        nextCount: currentCount + 2,
      });

      void loadSnapshot();
    } catch (err) {
      setChatError(err instanceof Error ? err.message : t.errors.unexpected);
    } finally {
      setSending(false);
    }
  };

  const handleConfirmChatAction = async (msg: SuperAiMessage) => {
    const pending = msg.payload?.pendingAction;
    if (!pending || !activeSessionId) return;

    setBusyMessageId(msg.id);
    setChatError(null);
    setFeedback(null);
    try {
      const result = await executeConfirmedSuperAiAction({
        sessionId: activeSessionId,
        actionType: pending.actionType,
        centerId: pending.centerId,
        params: pending.params || {},
      });
      await updateSuperAiMessageActionStatus({
        sessionId: activeSessionId,
        messageId: msg.id,
        actionStatus: 'confirmed',
      });
      setFeedback({ type: 'success', text: `${t.superAi.actionConfirmedMsg} (${result.summary})` });
      await loadSnapshot();
    } catch (err) {
      setChatError(err instanceof Error ? err.message : t.errors.unexpected);
    } finally {
      setBusyMessageId(null);
    }
  };

  const handleCancelChatAction = async (msg: SuperAiMessage) => {
    if (!activeSessionId) return;
    setBusyMessageId(msg.id);
    try {
      await updateSuperAiMessageActionStatus({
        sessionId: activeSessionId,
        messageId: msg.id,
        actionStatus: 'cancelled',
      });
      setFeedback({ type: 'success', text: t.superAi.actionCancelledMsg });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : t.errors.unexpected);
    } finally {
      setBusyMessageId(null);
    }
  };

  const handleRecordBillingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!billCenterId) return;
    setSavingBilling(true);
    setFeedback(null);
    try {
      await recordSuperAiBillingUpdate({
        centerId: billCenterId,
        plan: billPlan,
        amount: Math.max(0, Number(billAmount) || 0),
        status: billStatus,
        kind: billKind,
        extendMonths: Math.max(1, Number(billMonths) || 1),
        note: billNote.trim(),
      });
      setBillingModalOpen(false);
      setBillNote('');
      setFeedback({ type: 'success', text: t.superAi.actionConfirmedMsg });
      await loadSnapshot();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : t.errors.unexpected });
    } finally {
      setSavingBilling(false);
    }
  };

  const handleConfirmDirectAction = async () => {
    if (!pendingModalAction) return;
    setExecutingModalAction(true);
    setFeedback(null);
    try {
      const res = await executeConfirmedSuperAiAction({
        actionType: pendingModalAction.actionType,
        centerId: pendingModalAction.centerId,
        params: pendingModalAction.params,
      });
      setPendingModalAction(null);
      setFeedback({ type: 'success', text: `${t.superAi.actionConfirmedMsg} (${res.summary})` });
      await loadSnapshot();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : t.errors.unexpected });
    } finally {
      setExecutingModalAction(false);
    }
  };

  const filteredCenters = useMemo(() => {
    if (!snapshot) return [];
    const q = centerSearch.trim().toLowerCase();
    return snapshot.centers.filter((c) => {
      const matchesQ =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.adminEmail.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q);
      if (!matchesQ) return false;
      if (centerFilter === 'issues') return c.issues.length > 0;
      if (centerFilter === 'trial') return c.plan === 'trial' || c.subscriptionStatus === 'trial';
      if (centerFilter === 'expiring') return c.isExpiringSoon || c.subscriptionStatus === 'expired';
      if (centerFilter === 'inactive30d') return c.isInactive30Days;
      return true;
    });
  }, [snapshot, centerSearch, centerFilter]);

  const handleExportCentersOverview = async (format: 'pdf' | 'xlsx') => {
    if (!snapshot) return;
    const columns = [
      t.superAi.centerCol,
      t.superAi.adminCol,
      t.superAi.usersCol,
      t.superAi.planCol,
      t.superAi.subStatusCol,
      t.superAi.expiresCol,
      t.superAi.lastActivityCol,
      t.superAi.issuesCol,
    ];
    const rows = filteredCenters.map((c) => [
      c.name,
      c.adminEmail || '—',
      `${c.studentsCount} / ${c.teachersCount}`,
      c.plan.toUpperCase(),
      c.subscriptionStatus,
      c.subscriptionExpiresAt || '—',
      c.lastActivityAt || '—',
      c.issues.length > 0 ? c.issues.join(', ') : '—',
    ]);
    const summaryCards = [
      { label: t.superAdmin.tabCenters, value: String(snapshot.kpis.activeCenters) },
      {
        label: t.superAi.realizedRevenueTitle,
        value: `${snapshot.financials.realizedTotal} ${snapshot.financials.currency}`,
      },
      {
        label: t.superAi.expectedUnpaidTitle,
        value: `${snapshot.financials.expectedUnpaidTotal} ${snapshot.financials.currency}`,
      },
    ];
    if (format === 'pdf') {
      await exportSuperAiReportToPdf({
        title: t.superAi.centersBillingTitle,
        summaryCards,
        columns,
        rows,
      });
    } else {
      await exportSuperAiReportToExcel({
        title: t.superAi.centersBillingTitle,
        summaryCards,
        columns,
        rows,
      });
    }
  };

  return (
    <div className="space-y-5">
      {/* Executive Header & Health Telemetry */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0943FF] text-white text-xs font-bold tracking-wide">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t.superAi.tabTitle}</span>
            </span>
            {snapshot && (
              <>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium ${
                    snapshot.health.dbConnected
                      ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                      : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                  }`}
                >
                  <Database className="w-3 h-3" />
                  <span>
                    {snapshot.health.dbConnected ? t.superAi.dbStatusOk : t.superAi.dbStatusWarn} ·{' '}
                    <span className="font-mono-tabular">{snapshot.health.dbLatencyMs}ms</span>
                  </span>
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium ${
                    snapshot.health.geminiConfigured
                      ? 'border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/30 text-[#0132AB] dark:text-[#60A5FA]'
                      : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  <Bot className="w-3 h-3" />
                  <span>
                    {snapshot.health.geminiConfigured ? t.superAi.geminiReady : t.superAi.geminiMissing}
                  </span>
                </span>
              </>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            {t.superAi.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
            <button
              type="button"
              onClick={() => setSubTab('chat')}
              className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'chat'
                  ? 'bg-white dark:bg-[#0F172A] text-[#0943FF] dark:text-[#60A5FA] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>{t.superAi.subTabChat}</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('finance')}
              className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'finance'
                  ? 'bg-white dark:bg-[#0F172A] text-[#0943FF] dark:text-[#60A5FA] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>{t.superAi.subTabFinance}</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('security')}
              className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'security'
                  ? 'bg-white dark:bg-[#0F172A] text-[#0943FF] dark:text-[#60A5FA] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>{t.superAi.subTabSecurity}</span>
            </button>
          </div>

          <button
            type="button"
            disabled={loadingSnapshot}
            onClick={() => void loadSnapshot()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingSnapshot ? 'animate-spin' : ''}`} />
            <span>{t.superAi.refreshMetricsBtn}</span>
          </button>
        </div>
      </div>

      {snapshotError && (
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <span>{snapshotError}</span>
        </div>
      )}

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-xs flex items-start justify-between gap-3 ${
            feedback.type === 'success'
              ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
              : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Live Compact KPI Bar */}
      {snapshot && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A]">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {t.superAdmin.tabCenters}
            </div>
            <div className="mt-1 text-xl font-bold font-mono-tabular text-slate-900 dark:text-white">
              {snapshot.kpis.activeCenters}{' '}
              <span className="text-xs font-normal text-slate-400">
                / {snapshot.kpis.totalCenters}
              </span>
            </div>
          </div>
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A]">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {t.admin.tabStudents}
            </div>
            <div className="mt-1 text-xl font-bold font-mono-tabular text-slate-900 dark:text-white">
              {snapshot.kpis.totalStudents}
            </div>
          </div>
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A]">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {t.admin.tabTeachers}
            </div>
            <div className="mt-1 text-xl font-bold font-mono-tabular text-slate-900 dark:text-white">
              {snapshot.kpis.totalTeachers}
            </div>
          </div>
          <div className="p-4 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-white dark:bg-[#0F172A]">
            <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
              {t.superAi.realizedRevenueTitle}
            </div>
            <div className="mt-1 text-xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-300">
              {snapshot.financials.realizedTotal} {snapshot.financials.currency}
            </div>
          </div>
          <div className="p-4 rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-white dark:bg-[#0F172A]">
            <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
              {t.superAi.expectedUnpaidTitle}
            </div>
            <div className="mt-1 text-xl font-bold font-mono-tabular text-amber-700 dark:text-amber-300">
              {snapshot.financials.expectedUnpaidTotal} {snapshot.financials.currency}
            </div>
          </div>
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A]">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {t.superAi.filterExpiring}
            </div>
            <div className="mt-1 text-xl font-bold font-mono-tabular text-slate-900 dark:text-white">
              {snapshot.subscriptions.expiringWithin7Days + snapshot.subscriptions.expiredCount}
            </div>
          </div>
        </div>
      )}

      {/* SUB-VIEW 1: AI CHAT */}
      {subTab === 'chat' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Dialog History Sidebar */}
          <aside className="lg:col-span-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 flex flex-col gap-3 max-h-[680px]">
            <button
              type="button"
              onClick={handleCreateNewSession}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-xs font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{t.superAi.newChatBtn}</span>
            </button>

            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 pt-1">
              {t.superAi.historyTitle}
            </div>

            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {sessions.length === 0 ? (
                <div className="text-xs text-slate-400 py-4 text-center">{t.superAi.noHistory}</div>
              ) : (
                sessions.map((sess) => {
                  const active = sess.id === activeSessionId;
                  return (
                    <div
                      key={sess.id}
                      className={`group flex items-start justify-between gap-2 p-2.5 rounded-xl border text-left transition-colors ${
                        active
                          ? 'border-[#0943FF]/40 bg-[#EEF4FF]/70 dark:bg-[#0943FF]/15'
                          : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveSessionId(sess.id)}
                        className="flex-1 min-w-0 text-left space-y-0.5"
                      >
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {sess.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {sess.lastMessagePreview || `${sess.messageCount} msg`}
                        </div>
                      </button>
                      <button
                        type="button"
                        title={t.superAi.deleteSession}
                        onClick={() => void handleDeleteSession(sess.id)}
                        className="p-1 rounded-md text-slate-400 hover:text-red-600 opacity-70 hover:opacity-100 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* Main AI Chat Stream */}
          <div className="lg:col-span-9 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] flex flex-col min-h-[540px] max-h-[760px]">
            {/* Quick Commands */}
            <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {t.superAi.quickCommandsTitle}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {t.superAi.quickCommands.map((qc, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={sending}
                    onClick={() => void handleSendPrompt(qc.prompt)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:border-[#0943FF] hover:text-[#0943FF] dark:hover:text-[#60A5FA] text-[11px] font-medium text-slate-700 dark:text-slate-300 transition-colors disabled:opacity-50"
                  >
                    {qc.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Messages Area */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {messages.length === 0 ? (
                <div className="py-10 max-w-xl mx-auto text-center space-y-3">
                  <div className="w-12 h-12 rounded-xl bg-[#EEF4FF] dark:bg-slate-800 text-[#0943FF] dark:text-[#60A5FA] flex items-center justify-center mx-auto">
                    <Bot className="w-6 h-6" />
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {t.superAi.welcomeTitle}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                    {t.superAi.welcomeDesc}
                  </p>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const payload = msg.payload;
                  const pending = payload?.pendingAction;
                  const reportTitle = payload?.exportTitle || payload?.table?.title || 'HAMKOR_SUPER_AI';

                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[94%] sm:max-w-[88%] rounded-2xl p-4 space-y-3 ${
                          isUser
                            ? 'bg-[#0943FF] text-white'
                            : 'border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        <div className="text-xs sm:text-sm whitespace-pre-wrap leading-relaxed">
                          {msg.content}
                        </div>

                        {/* Inline Cards */}
                        {!isUser && payload?.cards && payload.cards.length > 0 && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            {payload.cards.map((card, i) => {
                              const toneBorder =
                                card.tone === 'positive'
                                  ? 'border-emerald-200 dark:border-emerald-900'
                                  : card.tone === 'warning'
                                    ? 'border-amber-200 dark:border-amber-900'
                                    : card.tone === 'danger'
                                      ? 'border-red-200 dark:border-red-900'
                                      : 'border-slate-200 dark:border-slate-700';
                              return (
                                <div
                                  key={i}
                                  className={`p-3 rounded-xl border bg-white dark:bg-[#0F172A] ${toneBorder}`}
                                >
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {card.label}
                                  </div>
                                  <div className="text-base font-bold font-mono-tabular text-slate-900 dark:text-white mt-0.5">
                                    {card.value}
                                  </div>
                                  {card.hint && (
                                    <div className="text-[10px] text-slate-400 mt-0.5">{card.hint}</div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Inline Chart */}
                        {!isUser && payload?.chart && <InlineAiChart chart={payload.chart} />}

                        {/* Inline Table + PDF/Excel Export */}
                        {!isUser && payload?.table && payload.table.columns.length > 0 && (
                          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] overflow-hidden">
                            <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 dark:text-white">
                                {payload.table.title}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void exportSuperAiReportToPdf({
                                      title: reportTitle,
                                      summaryCards: payload.cards,
                                      columns: payload.table!.columns,
                                      rows: payload.table!.rows,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  <FileText className="w-3 h-3 text-red-600" />
                                  <span>{t.superAi.exportPdfBtn}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void exportSuperAiReportToExcel({
                                      title: reportTitle,
                                      summaryCards: payload.cards,
                                      columns: payload.table!.columns,
                                      rows: payload.table!.rows,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                                >
                                  <FileSpreadsheet className="w-3 h-3 text-emerald-600" />
                                  <span>{t.superAi.exportExcelBtn}</span>
                                </button>
                              </div>
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-xs">
                                <thead>
                                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-slate-500">
                                    {payload.table.columns.map((col, idx) => (
                                      <th key={idx} className="py-2 px-3 font-semibold whitespace-nowrap">
                                        {col}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                  {payload.table.rows.map((row, rIdx) => (
                                    <tr key={rIdx}>
                                      {payload.table!.columns.map((_, cIdx) => (
                                        <td key={cIdx} className="py-2 px-3 text-slate-700 dark:text-slate-300">
                                          {row[cIdx] ?? '—'}
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}

                        {/* Inline Alerts */}
                        {!isUser && payload?.alerts && payload.alerts.length > 0 && (
                          <div className="space-y-2">
                            {payload.alerts.map((al, i) => (
                              <div
                                key={i}
                                className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                                  al.severity === 'critical'
                                    ? 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-900 dark:text-red-200'
                                    : al.severity === 'warning'
                                      ? 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                                      : 'border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200'
                                }`}
                              >
                                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                                <div>
                                  <div className="font-bold">{al.title}</div>
                                  <div className="opacity-90 mt-0.5">{al.description}</div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Pending Confirmation Card */}
                        {!isUser && pending && (
                          <div className="rounded-xl border-2 border-[#0943FF]/40 bg-white dark:bg-[#0F172A] p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#EEF4FF] dark:bg-slate-800 text-[#0132AB] dark:text-[#60A5FA] text-[11px] font-bold">
                                <ShieldCheck className="w-3.5 h-3.5" />
                                <span>{t.superAi.confirmActionBadge}</span>
                              </span>
                              {msg.actionStatus === 'confirmed' && (
                                <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold">
                                  {t.superAi.actionConfirmedMsg}
                                </span>
                              )}
                              {msg.actionStatus === 'cancelled' && (
                                <span className="px-2 py-0.5 rounded-md bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-bold">
                                  {t.superAi.actionCancelledMsg}
                                </span>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                              <div>
                                <span className="text-slate-400">{t.superAi.affectedCenter}: </span>
                                <span className="font-bold text-slate-900 dark:text-white">
                                  {pending.centerName}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-400">{t.superAi.actionTypeLabel}: </span>
                                <span className="font-mono-tabular font-semibold text-[#0943FF] dark:text-[#60A5FA]">
                                  {pending.actionTitle || pending.actionType}
                                </span>
                              </div>
                            </div>

                            {pending.changes && pending.changes.length > 0 && (
                              <div className="space-y-1 text-xs bg-slate-50 dark:bg-slate-900/60 p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                                <div className="font-semibold text-slate-700 dark:text-slate-300">
                                  {t.superAi.changesLabel}:
                                </div>
                                {pending.changes.map((ch, idx) => (
                                  <div key={idx} className="flex flex-wrap items-center gap-1.5 font-mono-tabular">
                                    <span className="text-slate-500">{ch.field}:</span>
                                    <span className="line-through text-slate-400">{ch.from}</span>
                                    <ArrowRight className="w-3 h-3 text-[#0943FF]" />
                                    <span className="font-bold text-slate-900 dark:text-white">{ch.to}</span>
                                  </div>
                                ))}
                              </div>
                            )}

                            <div className="text-xs text-slate-600 dark:text-slate-400">
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {t.superAi.expectedOutcomeLabel}:{' '}
                              </span>
                              {pending.expectedOutcome}
                            </div>

                            {(!msg.actionStatus || msg.actionStatus === 'pending') && (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={busyMessageId === msg.id}
                                  onClick={() => void handleConfirmChatAction(msg)}
                                  className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-xs font-semibold disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>
                                    {busyMessageId === msg.id
                                      ? t.superAi.executingAction
                                      : t.superAi.confirmExecuteBtn}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyMessageId === msg.id}
                                  onClick={() => void handleCancelChatAction(msg)}
                                  className="min-h-[38px] px-4 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300"
                                >
                                  {t.superAi.cancelActionBtn}
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {sending && (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 p-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-[#0943FF]" />
                  <span>{t.superAi.thinking}</span>
                </div>
              )}
            </div>

            {chatError && (
              <div className="mx-4 mb-2 p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{chatError}</span>
              </div>
            )}

            {/* Chat Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendPrompt();
              }}
              className="p-3.5 border-t border-slate-200 dark:border-slate-800 flex items-end gap-2.5"
            >
              <textarea
                rows={2}
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendPrompt();
                  }
                }}
                placeholder={t.superAi.inputPlaceholder}
                className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 resize-none focus:outline-none focus:border-[#0943FF]"
              />
              <button
                type="submit"
                disabled={sending || !promptInput.trim()}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-xs font-semibold disabled:opacity-50 shrink-0"
              >
                <Send className="w-4 h-4" />
                <span>{t.superAi.sendBtn}</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* SUB-VIEW 2: SUBSCRIPTIONS & FINANCE */}
      {subTab === 'finance' && snapshot && (
        <div className="space-y-5">
          {/* Financial Separation Cards + Plan Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="p-5 rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-[#0F172A] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                  {t.superAi.realizedRevenueTitle}
                </span>
                {snapshot.financials.monthOverMonthDeltaPct !== null && (
                  <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[11px] font-mono-tabular font-bold">
                    {snapshot.financials.monthOverMonthDeltaPct >= 0 ? '+' : ''}
                    {snapshot.financials.monthOverMonthDeltaPct}% MoM
                  </span>
                )}
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                {snapshot.financials.realizedTotal} {snapshot.financials.currency}
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div>
                  <div className="text-[10px] text-slate-400">{t.superAi.realizedToday}</div>
                  <div className="font-mono-tabular font-semibold">{snapshot.financials.realizedToday}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">{t.superAi.realized7Days}</div>
                  <div className="font-mono-tabular font-semibold">{snapshot.financials.realizedLast7Days}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">{t.superAi.realizedThisMonth}</div>
                  <div className="font-mono-tabular font-semibold">{snapshot.financials.realizedThisMonth}</div>
                </div>
              </div>
            </div>

            <div className="p-5 rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-white dark:bg-[#0F172A] space-y-3">
              <div className="text-xs font-bold text-amber-700 dark:text-amber-400">
                {t.superAi.expectedUnpaidTitle}
              </div>
              <div className="text-2xl font-bold font-mono-tabular text-amber-700 dark:text-amber-300">
                {snapshot.financials.expectedUnpaidTotal} {snapshot.financials.currency}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {t.superAi.expectedUnpaidHint} ·{' '}
                <span className="font-mono-tabular font-semibold">
                  {snapshot.financials.unpaidInvoicesCount}
                </span>
              </p>
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-3 text-xs">
                <span>
                  Trial: <strong className="font-mono-tabular">{snapshot.subscriptions.trialCount}</strong>
                </span>
                <span>
                  Expired: <strong className="font-mono-tabular">{snapshot.subscriptions.expiredCount}</strong>
                </span>
                <span>
                  Blocked: <strong className="font-mono-tabular">{snapshot.subscriptions.cancelledOrBlockedCount}</strong>
                </span>
              </div>
            </div>

            <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-3">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                {t.superAi.planBreakdownTitle}
              </div>
              <div className="space-y-2">
                {(['trial', 'basic', 'pro', 'enterprise'] as SubscriptionPlan[]).map((p) => {
                  const count = snapshot.subscriptions.byPlan[p] || 0;
                  const pct =
                    snapshot.kpis.activeCenters > 0
                      ? Math.round((count / Math.max(1, snapshot.kpis.activeCenters)) * 100)
                      : 0;
                  return (
                    <div key={p} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold uppercase text-slate-700 dark:text-slate-300">
                          {p}
                        </span>
                        <span className="font-mono-tabular text-slate-500">
                          {count} ({pct}%) · {snapshot.financials.revenueByPlan[p]} TJS
                        </span>
                      </div>
                      <div className="h-1.5 rounded-sm bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-[#0943FF]"
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 6-month Paid vs Unpaid Chart */}
          <InlineAiChart
            chart={{
              title: t.superAi.monthlyFinanceChartTitle,
              type: 'bar',
              unit: snapshot.financials.currency,
              primaryLabel: t.superAi.paidLegend,
              secondaryLabel: t.superAi.unpaidLegend,
              items: snapshot.financials.monthlyTrend.map((m) => ({
                label: m.month,
                value: m.paidRevenue,
                secondaryValue: m.expectedUnpaid,
              })),
            }}
          />

          {/* Centers Billing & Subscriptions Control Table */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                {t.superAi.centersBillingTitle}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleExportCentersOverview('pdf')}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <FileText className="w-3.5 h-3.5 text-red-600" />
                  <span>{t.superAi.exportPdfBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportCentersOverview('xlsx')}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{t.superAi.exportExcelBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBillingModalOpen(true)}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t.superAi.recordBillingBtn}</span>
                </button>
              </div>
            </div>

            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={centerSearch}
                  onChange={(e) => setCenterSearch(e.target.value)}
                  placeholder={t.superAi.searchCentersPlaceholder}
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', t.superAi.filterAllStatus],
                    ['issues', t.superAi.filterWithIssues],
                    ['trial', t.superAi.filterTrial],
                    ['expiring', t.superAi.filterExpiring],
                    ['inactive30d', t.superAi.filterInactive30d],
                  ] as Array<[CenterFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setCenterFilter(key)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                      centerFilter === key
                        ? 'border-[#0943FF] bg-[#0943FF] text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                    <th className="py-3 px-4 font-semibold">{t.superAi.centerCol}</th>
                    <th className="py-3 px-4 font-semibold">{t.superAi.adminCol}</th>
                    <th className="py-3 px-4 font-semibold">{t.superAi.usersCol}</th>
                    <th className="py-3 px-4 font-semibold">{t.superAi.planCol}</th>
                    <th className="py-3 px-4 font-semibold">{t.superAi.subStatusCol}</th>
                    <th className="py-3 px-4 font-semibold">{t.superAi.expiresCol}</th>
                    <th className="py-3 px-4 font-semibold">{t.superAi.lastActivityCol}</th>
                    <th className="py-3 px-4 font-semibold text-right">{t.common.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredCenters.map((c) => (
                    <tr key={c.id}>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900 dark:text-white">{c.name}</div>
                        <div className="text-[11px] text-slate-400 font-mono-tabular">{c.id}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                        {c.adminEmail || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular">
                        {c.studentsCount} / {c.teachersCount}
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-mono-tabular font-bold uppercase text-[11px]">
                          {c.plan}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                            c.subscriptionStatus === 'active'
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : c.subscriptionStatus === 'trial'
                                ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                                : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                          }`}
                        >
                          {c.subscriptionStatus}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-slate-500">
                        {c.subscriptionExpiresAt || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-slate-500">
                        {c.lastActivityAt || '—'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setNoticeModalCenter({ id: c.id, name: c.name });
                              setNoticeDraftTitle('');
                              setNoticeDraftMessage('');
                              setNoticeDraftSeverity('info');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium"
                          >
                            <Bell className="w-3 h-3 text-[#0943FF]" />
                            <span>{t.superAi.sendNoticeBtn}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingModalAction({
                                actionType: c.isActive ? 'block_center' : 'unblock_center',
                                centerId: c.id,
                                centerName: c.name,
                                actionTitle: c.isActive
                                  ? t.superAdmin.deactivateCenter
                                  : t.superAdmin.activateCenter,
                                changes: [
                                  {
                                    field: 'isActive',
                                    from: String(c.isActive),
                                    to: String(!c.isActive),
                                  },
                                  {
                                    field: 'subscriptionStatus',
                                    from: c.subscriptionStatus,
                                    to: c.isActive ? 'blocked' : 'active',
                                  },
                                ],
                                expectedOutcome: c.isActive
                                  ? 'Center members cannot sign in until unblocked.'
                                  : 'Center access restored immediately.',
                                params: {
                                  newIsActive: !c.isActive,
                                  subscriptionStatus: c.isActive ? 'blocked' : 'active',
                                },
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium"
                          >
                            {c.isActive ? (
                              <Lock className="w-3 h-3 text-amber-600" />
                            ) : (
                              <Unlock className="w-3 h-3 text-emerald-600" />
                            )}
                            <span>{t.superAi.toggleBlockBtn}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Recent Payments Ledger */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white">
              {t.superAi.recentPaymentsTitle}
            </div>
            {snapshot.payments.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {t.superAi.noPaymentsYet}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                      <th className="py-2.5 px-4 font-semibold">{t.superAi.centerCol}</th>
                      <th className="py-2.5 px-4 font-semibold">{t.superAi.planCol}</th>
                      <th className="py-2.5 px-4 font-semibold">{t.superAi.paymentKindLabel}</th>
                      <th className="py-2.5 px-4 font-semibold">{t.superAi.amountLabel}</th>
                      <th className="py-2.5 px-4 font-semibold">{t.superAi.paymentStatusLabel}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t.admin.auditWhen}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {snapshot.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">
                          {p.centerName}
                        </td>
                        <td className="py-2.5 px-4 uppercase font-mono-tabular">{p.plan}</td>
                        <td className="py-2.5 px-4">{p.kind}</td>
                        <td className="py-2.5 px-4 font-mono-tabular font-bold">
                          {p.amount} {p.currency}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                              p.status === 'paid'
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {p.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular text-slate-500">
                          {p.date || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-VIEW 3: SECURITY & AI ACTION LOG */}
      {subTab === 'security' && (
        <div className="space-y-5">
          {/* Security Alerts */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <ShieldAlert className="w-4 h-4 text-[#0943FF]" />
              <span>{t.superAi.securityAlertsTitle}</span>
            </div>
            {!snapshot || snapshot.securityAlerts.length === 0 ? (
              <div className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 rounded-xl p-3">
                {t.superAi.noSecurityAlerts}
              </div>
            ) : (
              <div className="space-y-2">
                {snapshot.securityAlerts.map((al, i) => (
                  <div
                    key={i}
                    className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                      al.severity === 'critical'
                        ? 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-900 dark:text-red-200'
                        : al.severity === 'warning'
                          ? 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                          : 'border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold">{al.title}</div>
                      <div className="opacity-90 mt-0.5">{al.description}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Dedicated Confirmed AI Operations History */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <History className="w-4 h-4 text-[#0943FF]" />
              <span>{t.superAi.aiActionLogsTitle}</span>
            </div>
            {actionLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {t.superAi.noAiActionLogs}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500">
                      <th className="py-2.5 px-4 font-semibold">{t.admin.auditActor}</th>
                      <th className="py-2.5 px-4 font-semibold">{t.superAi.centerCol}</th>
                      <th className="py-2.5 px-4 font-semibold">{t.superAi.actionTypeLabel}</th>
                      <th className="py-2.5 px-4 font-semibold">{t.superAi.changesLabel}</th>
                      <th className="py-2.5 px-4 font-semibold text-right">{t.admin.auditWhen}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {actionLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-white">
                          {log.actorName}
                        </td>
                        <td className="py-2.5 px-4 font-semibold">{log.centerName}</td>
                        <td className="py-2.5 px-4 font-mono-tabular text-[#0943FF] dark:text-[#60A5FA] font-semibold">
                          {log.actionType}
                        </td>
                        <td className="py-2.5 px-4 space-y-0.5 text-[11px]">
                          <div className="font-medium text-slate-800 dark:text-slate-200">{log.summary}</div>
                          <div className="font-mono-tabular text-slate-500">
                            {t.superAi.beforeLabel} {log.beforeSummary} → {t.superAi.afterLabel}{' '}
                            {log.afterSummary}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular text-slate-500">
                          {formatLocalDateTime(log.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Record Payment / Plan */}
      {billingModalOpen && snapshot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {t.superAi.billingModalTitle}
              </h3>
              <button
                type="button"
                onClick={() => setBillingModalOpen(false)}
                className="p-1 rounded-lg text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRecordBillingSubmit} className="space-y-3.5 text-xs">
              <div className="space-y-1">
                <label className="block font-medium text-slate-700 dark:text-slate-300">
                  {t.superAi.selectCenterLabel}
                </label>
                <select
                  value={billCenterId}
                  onChange={(e) => setBillCenterId(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                >
                  {snapshot.centers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.plan})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-medium text-slate-700 dark:text-slate-300">
                    {t.superAi.planLabel}
                  </label>
                  <select
                    value={billPlan}
                    onChange={(e) => {
                      const nextP = e.target.value as SubscriptionPlan;
                      setBillPlan(nextP);
                      setBillAmount(String(PLAN_MONTHLY_PRICES[nextP] * Math.max(1, Number(billMonths) || 1)));
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                  >
                    <option value="trial">Trial (0 TJS)</option>
                    <option value="basic">Basic (290 TJS)</option>
                    <option value="pro">Pro (590 TJS)</option>
                    <option value="enterprise">Enterprise (1190 TJS)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block font-medium text-slate-700 dark:text-slate-300">
                    {t.superAi.extendMonthsLabel}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={36}
                    value={billMonths}
                    onChange={(e) => {
                      setBillMonths(e.target.value);
                      const m = Math.max(1, Number(e.target.value) || 1);
                      setBillAmount(String(PLAN_MONTHLY_PRICES[billPlan] * m));
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono-tabular"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-medium text-slate-700 dark:text-slate-300">
                    {t.superAi.paymentStatusLabel}
                  </label>
                  <select
                    value={billStatus}
                    onChange={(e) => setBillStatus(e.target.value as 'paid' | 'pending' | 'overdue')}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                  >
                    <option value="paid">{t.superAi.statusPaid}</option>
                    <option value="pending">{t.superAi.statusPending}</option>
                    <option value="overdue">{t.superAi.statusOverdue}</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block font-medium text-slate-700 dark:text-slate-300">
                    {t.superAi.paymentKindLabel}
                  </label>
                  <select
                    value={billKind}
                    onChange={(e) =>
                      setBillKind(e.target.value as 'payment' | 'invoice' | 'renewal' | 'upgrade')
                    }
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                  >
                    <option value="payment">{t.superAi.kindPayment}</option>
                    <option value="renewal">{t.superAi.kindRenewal}</option>
                    <option value="upgrade">{t.superAi.kindUpgrade}</option>
                    <option value="invoice">{t.superAi.kindInvoice}</option>
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <label className="block font-medium text-slate-700 dark:text-slate-300">
                  {t.superAi.amountLabel}
                </label>
                <input
                  type="number"
                  min={0}
                  value={billAmount}
                  onChange={(e) => setBillAmount(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono-tabular"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium text-slate-700 dark:text-slate-300">
                  {t.superAi.noteLabel}
                </label>
                <input
                  type="text"
                  value={billNote}
                  onChange={(e) => setBillNote(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBillingModalOpen(false)}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingBilling}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white font-semibold disabled:opacity-50"
                >
                  {savingBilling ? t.admin.saving : t.superAi.saveBillingBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Send Notification Composer -> Hands off to Confirmation Modal */}
      {noticeModalCenter && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {t.superAi.sendNoticeBtn}: {noticeModalCenter.name}
              </h3>
              <button
                type="button"
                onClick={() => setNoticeModalCenter(null)}
                className="p-1 rounded-lg text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <input
                type="text"
                value={noticeDraftTitle}
                onChange={(e) => setNoticeDraftTitle(e.target.value)}
                placeholder="HAMKOR Platform Notice"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <select
                value={noticeDraftSeverity}
                onChange={(e) =>
                  setNoticeDraftSeverity(e.target.value as 'info' | 'warning' | 'critical')
                }
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              >
                <option value="info">Info</option>
                <option value="warning">Warning</option>
                <option value="critical">Critical</option>
              </select>
              <textarea
                rows={3}
                value={noticeDraftMessage}
                onChange={(e) => setNoticeDraftMessage(e.target.value)}
                placeholder={t.superAi.inputPlaceholder}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNoticeModalCenter(null)}
                  className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="button"
                  disabled={!noticeDraftMessage.trim()}
                  onClick={() => {
                    const target = noticeModalCenter;
                    const title = noticeDraftTitle.trim() || 'HAMKOR Platform Notice';
                    const message = noticeDraftMessage.trim();
                    setNoticeModalCenter(null);
                    setPendingModalAction({
                      actionType: 'create_notification',
                      centerId: target.id,
                      centerName: target.name,
                      actionTitle: t.superAi.sendNoticeBtn,
                      changes: [
                        { field: 'title', from: '—', to: title },
                        { field: 'severity', from: '—', to: noticeDraftSeverity },
                      ],
                      expectedOutcome: `Notification delivered to Admin Panel of ${target.name}.`,
                      params: {
                        notificationTitle: title,
                        notificationMessage: message,
                        notificationSeverity: noticeDraftSeverity,
                      },
                    });
                  }}
                  className="min-h-[38px] px-4 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white font-semibold disabled:opacity-50"
                >
                  {t.common.confirm}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Explicit Confirmation Before Direct Action */}
      {pendingModalAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-center gap-2 text-xs font-bold text-[#0943FF] dark:text-[#60A5FA]">
              <ShieldCheck className="w-4 h-4" />
              <span>{t.superAi.confirmActionBadge}</span>
            </div>
            <div className="space-y-2 text-xs">
              <div>
                <span className="text-slate-400">{t.superAi.affectedCenter}: </span>
                <strong className="text-slate-900 dark:text-white">{pendingModalAction.centerName}</strong>
              </div>
              <div>
                <span className="text-slate-400">{t.superAi.actionTypeLabel}: </span>
                <strong className="font-mono-tabular">{pendingModalAction.actionTitle}</strong>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800 space-y-1 font-mono-tabular">
                {pendingModalAction.changes.map((c, idx) => (
                  <div key={idx}>
                    {c.field}: <span className="line-through text-slate-400">{c.from}</span> →{' '}
                    <strong>{c.to}</strong>
                  </div>
                ))}
              </div>
              <p className="text-slate-600 dark:text-slate-400">{pendingModalAction.expectedOutcome}</p>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={executingModalAction}
                onClick={() => setPendingModalAction(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                {t.superAi.cancelActionBtn}
              </button>
              <button
                type="button"
                disabled={executingModalAction}
                onClick={() => void handleConfirmDirectAction()}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-xs font-semibold disabled:opacity-50"
              >
                {executingModalAction ? t.superAi.executingAction : t.superAi.confirmExecuteBtn}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
