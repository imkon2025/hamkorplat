import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, buildFirestoreErrorInfo, db, OperationType } from '../firebase';
import type {
  AppLanguage,
  SubscriptionPlan,
  SubscriptionStatus,
  SuperAiActionLog,
  SuperAiAllowedActionType,
  SuperAiMessage,
  SuperAiPendingAction,
  SuperAiSession,
  SuperAiStructuredPayload,
} from '../types';
import { toTimestampMillis } from '../utils/date';

export interface PlatformSnapshotDto {
  generatedAt: string;
  health: {
    dbConnected: boolean;
    dbLatencyMs: number;
    geminiConfigured: boolean;
    collectionErrors: string[];
  };
  kpis: {
    totalCenters: number;
    activeCenters: number;
    inactiveCenters: number;
    archivedCenters: number;
    newCentersThisMonth: number;
    newCentersToday: number;
    inactiveOver30DaysCount: number;
    totalUsers: number;
    totalStudents: number;
    totalTeachers: number;
    totalAdmins: number;
    totalGroups: number;
    totalTests: number;
    totalSubmissions: number;
    newUsersToday: number;
    newUsersLast7Days: number;
    newUsersThisMonth: number;
    inactiveUsersCount: number;
  };
  subscriptions: {
    byPlan: Record<SubscriptionPlan, number>;
    activeCount: number;
    trialCount: number;
    expiringWithin7Days: number;
    expiringWithin30Days: number;
    expiredCount: number;
    unpaidCount: number;
    cancelledOrBlockedCount: number;
    upgradesBasicToPro: number;
    renewalsCount: number;
  };
  financials: {
    currency: string;
    realizedTotal: number;
    realizedToday: number;
    realizedLast7Days: number;
    realizedThisMonth: number;
    realizedPrevMonth: number;
    monthOverMonthDeltaPct: number | null;
    paidPaymentsCount: number;
    expectedUnpaidTotal: number;
    unpaidInvoicesCount: number;
    revenueByPlan: Record<SubscriptionPlan, number>;
    monthlyTrend: Array<{
      month: string;
      paidRevenue: number;
      expectedUnpaid: number;
    }>;
  };
  userGrowthTrend: Array<{
    month: string;
    newUsers: number;
    cumulativeUsers: number;
  }>;
  centers: Array<{
    id: string;
    name: string;
    isActive: boolean;
    archived: boolean;
    plan: SubscriptionPlan;
    previousPlan: SubscriptionPlan | null;
    subscriptionStatus: SubscriptionStatus;
    paymentStatus: 'paid' | 'pending' | 'overdue' | 'trial';
    monthlyPrice: number;
    subscriptionExpiresAt: string;
    trialEndsAt: string;
    createdAt: string;
    lastActivityAt: string;
    daysSinceActivity: number | null;
    isInactive30Days: boolean;
    daysUntilExpiry: number | null;
    isExpiringSoon: boolean;
    adminEmail: string;
    adminNames: string[];
    studentsCount: number;
    teachersCount: number;
    groupsCount: number;
    testsCount: number;
    submissionsCount: number;
    recentAuditCount: number;
    issues: string[];
    blockedReason: string;
  }>;
  payments: Array<{
    id: string;
    centerId: string;
    centerName: string;
    plan: SubscriptionPlan;
    previousPlan: SubscriptionPlan | null;
    amount: number;
    currency: string;
    status: string;
    kind: string;
    date: string;
    note: string;
  }>;
  securityAlerts: Array<{
    severity: 'info' | 'warning' | 'critical';
    title: string;
    description: string;
  }>;
  recentAudit: Array<{
    id: string;
    centerId: string;
    actorName: string;
    actorRole: string;
    action: string;
    entityType: string;
    entityName: string;
    details: string;
    createdAt: string;
  }>;
}

export interface SuperAiChatApiResponse {
  reply: string;
  exportTitle?: string;
  cards?: SuperAiStructuredPayload['cards'];
  chart?: SuperAiStructuredPayload['chart'];
  table?: SuperAiStructuredPayload['table'];
  alerts?: SuperAiStructuredPayload['alerts'];
  pendingAction?: SuperAiPendingAction | null;
}

async function getBearerHeaders(): Promise<HeadersInit> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication session expired. Please sign in again.');
  }
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function handleApiResponse<T>(res: Response): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();
  let parsed: unknown = null;
  if (text && (contentType.includes('application/json') || text.trim().startsWith('{') || text.trim().startsWith('['))) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  if (parsed === null || typeof parsed !== 'object') {
    throw new Error('Invalid API response: expected JSON from Super AI endpoint.');
  }
  return parsed as T;
}

export async function fetchSuperAiOverview(): Promise<PlatformSnapshotDto> {
  const headers = await getBearerHeaders();
  const res = await fetch('/api/super-ai/overview', { method: 'GET', headers });
  const data = await handleApiResponse<{ snapshot: PlatformSnapshotDto }>(res);
  return data.snapshot;
}

export async function sendSuperAiChat(params: {
  message: string;
  language: AppLanguage;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}): Promise<{ response: SuperAiChatApiResponse; snapshotGeneratedAt: string }> {
  const headers = await getBearerHeaders();
  const res = await fetch('/api/super-ai/chat', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  return handleApiResponse<{
    response: SuperAiChatApiResponse;
    snapshotGeneratedAt: string;
  }>(res);
}

export async function executeConfirmedSuperAiAction(params: {
  sessionId?: string;
  actionType: Exclude<SuperAiAllowedActionType, 'export_report'>;
  centerId: string;
  params: SuperAiPendingAction['params'];
}): Promise<{
  success: boolean;
  summary: string;
  beforeSummary: string;
  afterSummary: string;
  actionLogId: string;
}> {
  const headers = await getBearerHeaders();
  const res = await fetch('/api/super-ai/execute-action', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  return handleApiResponse(res);
}

export async function recordSuperAiBillingUpdate(params: {
  centerId: string;
  plan: SubscriptionPlan;
  amount: number;
  status: 'paid' | 'pending' | 'overdue';
  kind: 'payment' | 'invoice' | 'renewal' | 'upgrade';
  extendMonths?: number;
  note?: string;
}): Promise<{ paymentId: string }> {
  const headers = await getBearerHeaders();
  const res = await fetch('/api/super-ai/billing/record', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  return handleApiResponse(res);
}

// ---------------------------------------------------------------------------
// Firestore Session, Message & AI Audit Log Persistence
// ---------------------------------------------------------------------------

export function subscribeSuperAiSessions(
  ownerUid: string,
  onUpdate: (sessions: SuperAiSession[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(db, 'super_ai_sessions'),
    where('ownerUid', '==', ownerUid)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as SuperAiSession);
      list.sort(
        (a, b) =>
          toTimestampMillis(b.updatedAt ?? b.createdAt) -
          toTimestampMillis(a.updatedAt ?? a.createdAt)
      );
      onUpdate(list);
    },
    (err) => {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'super_ai_sessions'))
      );
      onError?.(err);
    }
  );
}

export function subscribeSuperAiMessages(
  sessionId: string,
  ownerUid: string,
  onUpdate: (messages: SuperAiMessage[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(db, 'super_ai_sessions', sessionId, 'messages'),
    where('ownerUid', '==', ownerUid)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as SuperAiMessage);
      list.sort((a, b) => {
        const diff = toTimestampMillis(a.createdAt) - toTimestampMillis(b.createdAt);
        if (diff !== 0) return diff;
        return a.id.localeCompare(b.id);
      });
      onUpdate(list);
    },
    (err) => {
      console.error(
        'Firestore Error:',
        JSON.stringify(
          buildFirestoreErrorInfo(
            err,
            OperationType.LIST,
            `super_ai_sessions/${sessionId}/messages`
          )
        )
      );
      onError?.(err);
    }
  );
}

export function subscribeSuperAiActionLogs(
  onUpdate: (logs: SuperAiActionLog[]) => void,
  onError?: (err: unknown) => void
): () => void {
  return onSnapshot(
    collection(db, 'super_ai_action_logs'),
    (snap) => {
      const list = snap.docs.map((d) => d.data() as SuperAiActionLog);
      list.sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
      onUpdate(list.slice(0, 150));
    },
    (err) => {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'super_ai_action_logs'))
      );
      onError?.(err);
    }
  );
}

export async function createSuperAiSession(params: {
  ownerUid: string;
  title: string;
  language: AppLanguage;
}): Promise<string> {
  const id = `aisess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const docData: SuperAiSession = {
    id,
    ownerUid: params.ownerUid,
    title: params.title.trim().slice(0, 160) || 'HAMKOR SUPER AI',
    language: params.language,
    messageCount: 0,
    lastMessagePreview: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  await setDoc(doc(db, 'super_ai_sessions', id), docData);
  return id;
}

export async function appendSuperAiMessage(params: {
  sessionId: string;
  ownerUid: string;
  role: 'user' | 'assistant';
  content: string;
  payload?: SuperAiStructuredPayload | null;
  actionStatus?: 'none' | 'pending' | 'confirmed' | 'cancelled';
  nextTitle?: string;
  nextCount: number;
}): Promise<string> {
  const msgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const batch = writeBatch(db);
  const msgRef = doc(db, 'super_ai_sessions', params.sessionId, 'messages', msgId);
  const sessionRef = doc(db, 'super_ai_sessions', params.sessionId);

  const sanitizedPayload =
    params.payload && typeof params.payload === 'object'
      ? (JSON.parse(JSON.stringify(params.payload)) as SuperAiStructuredPayload)
      : null;

  batch.set(msgRef, {
    id: msgId,
    sessionId: params.sessionId,
    ownerUid: params.ownerUid,
    role: params.role,
    content: params.content.slice(0, 12000),
    payload: sanitizedPayload,
    actionStatus: params.actionStatus ?? 'none',
    createdAt: serverTimestamp(),
  });

  const sessionUpdate: Record<string, unknown> = {
    messageCount: Math.min(1000, Math.max(0, params.nextCount)),
    lastMessagePreview: params.content.replace(/\s+/g, ' ').trim().slice(0, 280),
    updatedAt: serverTimestamp(),
  };
  if (params.nextTitle) {
    sessionUpdate.title = params.nextTitle.trim().slice(0, 160);
  }
  batch.update(sessionRef, sessionUpdate);

  await batch.commit();
  return msgId;
}

export async function updateSuperAiMessageActionStatus(params: {
  sessionId: string;
  messageId: string;
  actionStatus: 'confirmed' | 'cancelled';
}): Promise<void> {
  await updateDoc(
    doc(db, 'super_ai_sessions', params.sessionId, 'messages', params.messageId),
    { actionStatus: params.actionStatus }
  );
}

export async function deleteSuperAiSession(
  sessionId: string,
  ownerUid: string
): Promise<void> {
  const snap = await getDocs(
    query(
      collection(db, 'super_ai_sessions', sessionId, 'messages'),
      where('ownerUid', '==', ownerUid)
    )
  );
  const refs = snap.docs.map((d) => d.ref);
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(db);
    for (const ref of refs.slice(i, i + 400)) {
      batch.delete(ref);
    }
    await batch.commit();
  }
  const finalBatch = writeBatch(db);
  finalBatch.delete(doc(db, 'super_ai_sessions', sessionId));
  await finalBatch.commit();
}
