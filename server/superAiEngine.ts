import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

export type SubscriptionPlan = 'trial' | 'basic' | 'pro' | 'enterprise';
export type SubscriptionStatus =
  | 'trial'
  | 'active'
  | 'expiring'
  | 'expired'
  | 'unpaid'
  | 'cancelled'
  | 'blocked';

export const PLAN_PRICES_TJS: Record<SubscriptionPlan, number> = {
  trial: 0,
  basic: 290,
  pro: 590,
  enterprise: 1190,
};

const BOOTSTRAP_SUPER_ADMIN_EMAIL = 'barotzodachat@gmail.com';
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const CANDIDATE_CONFIG_PATHS = [
  path.resolve(process.cwd(), 'firebase-applet-config.json'),
  path.resolve(MODULE_DIR, '../firebase-applet-config.json'),
];

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = CANDIDATE_CONFIG_PATHS.find((p) => fs.existsSync(p));
  if (!configPath) {
    throw new Error('firebase-applet-config.json not found');
  }
  const raw = fs.readFileSync(configPath, 'utf-8');
  const parsed = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
  if (!parsed.projectId || !parsed.firestoreDatabaseId) {
    throw new Error('Invalid firebase-applet-config.json');
  }
  return {
    projectId: parsed.projectId,
    firestoreDatabaseId: parsed.firestoreDatabaseId,
  };
}

const FB_CONFIG = loadFirebaseConfig();
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FB_CONFIG.projectId}/databases/${FB_CONFIG.firestoreDatabaseId}/documents`;
const FIRESTORE_COMMIT_URL = `https://firestore.googleapis.com/v1/projects/${FB_CONFIG.projectId}/databases/${FB_CONFIG.firestoreDatabaseId}:commit`;

// ---------------------------------------------------------------------------
// Firebase ID Token RS256 Verification (Works on any Firebase project, zero IAM)
// ---------------------------------------------------------------------------

let certCache: { certs: Record<string, string>; expiresAt: number } = {
  certs: {},
  expiresAt: 0,
};

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache.expiresAt > now && Object.keys(certCache.certs).length > 0) {
    return certCache.certs;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) {
    throw new Error(`Failed to load Google public certs (${res.status})`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const match = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = match ? Number(match[1]) : 3600;
  certCache = {
    certs,
    expiresAt: now + Math.max(60, maxAgeSec) * 1000,
  };
  return certs;
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export interface VerifiedFirebaseToken {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseToken> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed bearer token');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf-8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf-8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token algorithm');
  }

  const certs = await getGooglePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error('Signing certificate not found');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  const signatureOk = verifier.verify(cert, base64UrlDecode(sigB64));
  if (!signatureOk) {
    throw new Error('Invalid token signature');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${FB_CONFIG.projectId}`;
  if (payload.aud !== FB_CONFIG.projectId || payload.iss !== expectedIss) {
    throw new Error('Token audience/issuer mismatch');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Token expired');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Token issued-at invalid');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Token subject missing');
  }

  return {
    uid: payload.sub,
    email: String(payload.email || '').trim().toLowerCase(),
    emailVerified: payload.email_verified === true,
    idToken,
  };
}

// ---------------------------------------------------------------------------
// Firestore REST API Encoder / Decoder (Executes strictly under caller's ID token)
// ---------------------------------------------------------------------------

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

function decodeFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((v) => decodeFirestoreValue(v));
  }
  if ('mapValue' in val) {
    const obj: Record<string, unknown> = {};
    const fields = val.mapValue.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      obj[k] = decodeFirestoreValue(v);
    }
    return obj;
  }
  return null;
}

function decodeFirestoreDoc(doc: FirestoreDocument): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const fields = doc.fields || {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  const idPart = doc.name.split('/').pop() || '';
  if (!out.id && idPart) {
    out._docId = idPart;
  }
  return out;
}

function encodeFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeFields(obj: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = encodeFirestoreValue(v);
    }
  }
  return fields;
}

async function firestoreGetDoc(
  collectionPath: string,
  docId: string,
  idToken: string
): Promise<Record<string, unknown> | null> {
  const url = `${FIRESTORE_BASE}/${encodeURIComponent(collectionPath)}/${encodeURIComponent(docId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firestore GET ${collectionPath}/${docId} failed (${res.status}): ${errText}`);
  }
  const doc = (await res.json()) as FirestoreDocument;
  return decodeFirestoreDoc(doc);
}

async function firestoreListCollection(
  collectionName: string,
  idToken: string,
  maxDocs = 1200
): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let pageToken = '';
  for (let page = 0; page < 5; page++) {
    const qs = new URLSearchParams({ pageSize: '300' });
    if (pageToken) qs.set('pageToken', pageToken);
    const url = `${FIRESTORE_BASE}/${encodeURIComponent(collectionName)}?${qs.toString()}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Firestore LIST ${collectionName} failed (${res.status}): ${errText}`);
    }
    const json = (await res.json()) as {
      documents?: FirestoreDocument[];
      nextPageToken?: string;
    };
    if (Array.isArray(json.documents)) {
      for (const doc of json.documents) {
        items.push(decodeFirestoreDoc(doc));
        if (items.length >= maxDocs) return items;
      }
    }
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return items;
}

interface CommitWrite {
  update: {
    name: string;
    fields: Record<string, FirestoreValue>;
  };
  updateMask?: { fieldPaths: string[] };
  currentDocument?: { exists: boolean };
  updateTransforms?: Array<{
    fieldPath: string;
    setToServerValue: 'REQUEST_TIME';
  }>;
}

async function firestoreCommit(writes: CommitWrite[], idToken: string): Promise<void> {
  const res = await fetch(FIRESTORE_COMMIT_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firestore commit failed (${res.status}): ${errText}`);
  }
}

function docResourceName(collectionName: string, docId: string): string {
  return `projects/${FB_CONFIG.projectId}/databases/${FB_CONFIG.firestoreDatabaseId}/documents/${collectionName}/${docId}`;
}

// ---------------------------------------------------------------------------
// Server-Side Super Admin Authorization Check
// ---------------------------------------------------------------------------

export interface AuthenticatedSuperAdmin {
  uid: string;
  email: string;
  fullName: string;
  idToken: string;
}

export async function verifySuperAdminFromAuthHeader(
  authHeader: string | undefined
): Promise<AuthenticatedSuperAdmin> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw Object.assign(new Error('Missing authorization token.'), { httpStatus: 401 });
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) {
    throw Object.assign(new Error('Empty authorization token.'), { httpStatus: 401 });
  }

  let verified: VerifiedFirebaseToken;
  try {
    verified = await verifyFirebaseIdToken(rawToken);
  } catch (err) {
    throw Object.assign(
      new Error(err instanceof Error ? err.message : 'Invalid authentication token.'),
      { httpStatus: 401 }
    );
  }

  let userProfile: Record<string, unknown> | null = null;
  try {
    userProfile = await firestoreGetDoc('users', verified.uid, verified.idToken);
  } catch {
    userProfile = null;
  }

  const isBootstrapped =
    verified.emailVerified && verified.email === BOOTSTRAP_SUPER_ADMIN_EMAIL;
  const isRoleSuperAdmin =
    userProfile !== null &&
    userProfile.role === 'super_admin' &&
    userProfile.isActive === true;

  if (!isBootstrapped && !isRoleSuperAdmin) {
    throw Object.assign(
      new Error('Access denied: Super Admin privileges required on server.'),
      { httpStatus: 403 }
    );
  }

  return {
    uid: verified.uid,
    email: verified.email,
    fullName: String(userProfile?.fullName || verified.email || 'Super Admin'),
    idToken: verified.idToken,
  };
}

// ---------------------------------------------------------------------------
// Real Platform Analytics & Health Snapshot
// ---------------------------------------------------------------------------

function toMillis(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return 0;
}

function toIsoDate(ms: number): string {
  if (!ms) return '';
  return new Date(ms).toISOString().slice(0, 10);
}

function toYearMonth(ms: number): string {
  if (!ms) return '';
  return new Date(ms).toISOString().slice(0, 7);
}

function getRecentMonths(count = 6): string[] {
  const now = new Date();
  const months: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push(d.toISOString().slice(0, 7));
  }
  return months;
}

export interface EnrichedCenterSummary {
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
}

export interface PlatformSnapshot {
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
  centers: EnrichedCenterSummary[];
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

export async function buildPlatformSnapshot(idToken: string): Promise<PlatformSnapshot> {
  const startMs = Date.now();
  const collectionErrors: string[] = [];

  async function safeList(col: string): Promise<Record<string, unknown>[]> {
    try {
      return await firestoreListCollection(col, idToken);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      collectionErrors.push(`${col}: ${msg.slice(0, 140)}`);
      return [];
    }
  }

  const [
    rawCenters,
    rawUsers,
    rawTeachers,
    rawGroups,
    rawStudents,
    rawTests,
    rawSubmissions,
    rawAudit,
    rawPayments,
  ] = await Promise.all([
    safeList('centers'),
    safeList('users'),
    safeList('teachers'),
    safeList('groups'),
    safeList('students'),
    safeList('tests'),
    safeList('test_submissions'),
    safeList('auditLog'),
    safeList('subscription_payments'),
  ]);

  const dbLatencyMs = Date.now() - startMs;
  const nowMs = Date.now();
  const todayStr = toIsoDate(nowMs);
  const currentMonth = toYearMonth(nowMs);
  const prevMonthDate = new Date();
  prevMonthDate.setUTCMonth(prevMonthDate.getUTCMonth() - 1);
  const prevMonth = prevMonthDate.toISOString().slice(0, 7);
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

  // Compute last activity per center from audit logs, tests, submissions, students, teachers
  const centerLastActivityMap = new Map<string, number>();
  const centerAuditCountMap = new Map<string, number>();

  const touchActivity = (centerId: unknown, ts: unknown) => {
    if (typeof centerId !== 'string' || !centerId || centerId === 'global') return;
    const ms = toMillis(ts);
    if (!ms) return;
    const prev = centerLastActivityMap.get(centerId) || 0;
    if (ms > prev) centerLastActivityMap.set(centerId, ms);
  };

  for (const log of rawAudit) {
    const cid = String(log.centerId || '');
    const ms = toMillis(log.createdAt);
    touchActivity(cid, log.createdAt);
    if (cid && cid !== 'global' && ms >= nowMs - thirtyDaysMs) {
      centerAuditCountMap.set(cid, (centerAuditCountMap.get(cid) || 0) + 1);
    }
  }
  for (const sub of rawSubmissions) touchActivity(sub.centerId, sub.submittedAt);
  for (const tst of rawTests) touchActivity(tst.centerId, tst.updatedAt || tst.createdAt);
  for (const st of rawStudents) touchActivity(st.centerId, st.updatedAt || st.createdAt);
  for (const tr of rawTeachers) touchActivity(tr.centerId, tr.updatedAt || tr.createdAt);
  for (const gr of rawGroups) touchActivity(gr.centerId, gr.updatedAt || gr.createdAt);

  const activeCentersRaw = rawCenters.filter((c) => c.archived !== true);
  const archivedCentersRaw = rawCenters.filter((c) => c.archived === true);

  const byPlan: Record<SubscriptionPlan, number> = {
    trial: 0,
    basic: 0,
    pro: 0,
    enterprise: 0,
  };

  let activeSubCount = 0;
  let trialSubCount = 0;
  let expiringWithin7Days = 0;
  let expiringWithin30Days = 0;
  let expiredCount = 0;
  let unpaidSubCount = 0;
  let cancelledOrBlockedCount = 0;
  let upgradesBasicToPro = 0;
  let inactiveOver30DaysCount = 0;
  let newCentersThisMonth = 0;
  let newCentersToday = 0;

  const enrichedCenters: EnrichedCenterSummary[] = activeCentersRaw.map((c) => {
    const cid = String(c.id || c._docId || '');
    const name = String(c.name || cid);
    const isActive = c.isActive === true;
    const createdMs = toMillis(c.createdAt);
    const createdDate = toIsoDate(createdMs);
    if (toYearMonth(createdMs) === currentMonth) newCentersThisMonth += 1;
    if (createdDate === todayStr) newCentersToday += 1;

    const rawPlan = String(c.plan || 'trial');
    const plan: SubscriptionPlan =
      rawPlan === 'basic' || rawPlan === 'pro' || rawPlan === 'enterprise' ? rawPlan : 'trial';
    const rawPrevPlan = String(c.previousPlan || '');
    const previousPlan: SubscriptionPlan | null =
      rawPrevPlan === 'trial' || rawPrevPlan === 'basic' || rawPrevPlan === 'pro' || rawPrevPlan === 'enterprise'
        ? rawPrevPlan
        : null;

    if (previousPlan === 'basic' && plan === 'pro') {
      upgradesBasicToPro += 1;
    }

    const monthlyPrice =
      typeof c.monthlyPrice === 'number' && Number.isFinite(c.monthlyPrice)
        ? c.monthlyPrice
        : PLAN_PRICES_TJS[plan];

    const expiresMs = toMillis(c.subscriptionExpiresAt || c.trialEndsAt);
    const daysUntilExpiry =
      expiresMs > 0 ? Math.ceil((expiresMs - nowMs) / (24 * 60 * 60 * 1000)) : null;

    const rawSubStatus = String(c.subscriptionStatus || (plan === 'trial' ? 'trial' : isActive ? 'active' : 'blocked'));
    let subscriptionStatus: SubscriptionStatus =
      rawSubStatus === 'trial' ||
      rawSubStatus === 'active' ||
      rawSubStatus === 'expiring' ||
      rawSubStatus === 'expired' ||
      rawSubStatus === 'unpaid' ||
      rawSubStatus === 'cancelled' ||
      rawSubStatus === 'blocked'
        ? rawSubStatus
        : 'trial';

    if (!isActive && subscriptionStatus !== 'cancelled' && subscriptionStatus !== 'expired') {
      subscriptionStatus = 'blocked';
    } else if (daysUntilExpiry !== null && daysUntilExpiry < 0 && subscriptionStatus !== 'cancelled') {
      subscriptionStatus = 'expired';
    } else if (
      daysUntilExpiry !== null &&
      daysUntilExpiry >= 0 &&
      daysUntilExpiry <= 7 &&
      subscriptionStatus === 'active'
    ) {
      subscriptionStatus = 'expiring';
    }

    const rawPayStatus = String(
      c.paymentStatus || (plan === 'trial' ? 'trial' : subscriptionStatus === 'unpaid' ? 'overdue' : 'paid')
    );
    const paymentStatus: 'paid' | 'pending' | 'overdue' | 'trial' =
      rawPayStatus === 'paid' || rawPayStatus === 'pending' || rawPayStatus === 'overdue'
        ? rawPayStatus
        : 'trial';

    byPlan[plan] += 1;
    if (subscriptionStatus === 'active' || subscriptionStatus === 'expiring') activeSubCount += 1;
    if (subscriptionStatus === 'trial' || plan === 'trial') trialSubCount += 1;
    if (daysUntilExpiry !== null && daysUntilExpiry >= 0 && daysUntilExpiry <= 7) expiringWithin7Days += 1;
    if (daysUntilExpiry !== null && daysUntilExpiry >= 0 && daysUntilExpiry <= 30) expiringWithin30Days += 1;
    if (subscriptionStatus === 'expired') expiredCount += 1;
    if (paymentStatus === 'overdue' || paymentStatus === 'pending' || subscriptionStatus === 'unpaid') {
      unpaidSubCount += 1;
    }
    if (subscriptionStatus === 'cancelled' || subscriptionStatus === 'blocked' || !isActive) {
      cancelledOrBlockedCount += 1;
    }

    const explicitLastMs = toMillis(c.lastActivityAt);
    const derivedLastMs = Math.max(explicitLastMs, centerLastActivityMap.get(cid) || 0, createdMs);
    const daysSinceActivity =
      derivedLastMs > 0 ? Math.max(0, Math.floor((nowMs - derivedLastMs) / (24 * 60 * 60 * 1000))) : null;
    const isInactive30Days = daysSinceActivity !== null && daysSinceActivity > 30;
    if (isInactive30Days) inactiveOver30DaysCount += 1;

    const cAdmins = rawUsers.filter((u) => u.centerId === cid && u.role === 'admin');
    const cStudents = rawStudents.filter((s) => s.centerId === cid && s.archived !== true);
    const cTeachers = rawTeachers.filter((tr) => tr.centerId === cid && tr.archived !== true);
    const cGroups = rawGroups.filter((g) => g.centerId === cid && g.archived !== true);
    const cTests = rawTests.filter((t) => t.centerId === cid && t.archived !== true);
    const cSubs = rawSubmissions.filter((s) => s.centerId === cid && s.archived !== true);

    const issues: string[] = [];
    if (cAdmins.length === 0) issues.push('no_admin');
    if (!isActive || subscriptionStatus === 'blocked') issues.push('blocked_or_inactive');
    if (isInactive30Days) issues.push('inactive_30d');
    if (daysUntilExpiry !== null && daysUntilExpiry >= 0 && daysUntilExpiry <= 7) issues.push('expiring_soon');
    if (subscriptionStatus === 'expired') issues.push('expired');
    if (paymentStatus === 'overdue' || paymentStatus === 'pending') issues.push('unpaid');
    if (!isActive && cStudents.length > 0) issues.push('disabled_with_students');

    return {
      id: cid,
      name,
      isActive,
      archived: false,
      plan,
      previousPlan,
      subscriptionStatus,
      paymentStatus,
      monthlyPrice,
      subscriptionExpiresAt: expiresMs ? toIsoDate(expiresMs) : '',
      trialEndsAt: toIsoDate(toMillis(c.trialEndsAt)),
      createdAt: createdDate,
      lastActivityAt: derivedLastMs ? toIsoDate(derivedLastMs) : '',
      daysSinceActivity,
      isInactive30Days,
      daysUntilExpiry,
      isExpiringSoon: daysUntilExpiry !== null && daysUntilExpiry >= 0 && daysUntilExpiry <= 7,
      adminEmail: String(c.adminEmail || cAdmins[0]?.email || ''),
      adminNames: cAdmins.map((a) => String(a.fullName || a.email || '')).filter(Boolean),
      studentsCount: cStudents.length,
      teachersCount: cTeachers.length,
      groupsCount: cGroups.length,
      testsCount: cTests.length,
      submissionsCount: cSubs.length,
      recentAuditCount: centerAuditCountMap.get(cid) || 0,
      issues,
      blockedReason: String(c.blockedReason || ''),
    };
  });

  // Sort active centers by students + activity desc for clarity
  enrichedCenters.sort((a, b) => b.studentsCount - a.studentsCount || a.name.localeCompare(b.name));

  // User metrics
  const activeStudents = rawStudents.filter((s) => s.archived !== true);
  const activeTeachers = rawTeachers.filter((tr) => tr.archived !== true);
  const activeGroups = rawGroups.filter((g) => g.archived !== true);
  const activeTests = rawTests.filter((t) => t.archived !== true);
  const activeSubmissions = rawSubmissions.filter((s) => s.archived !== true);
  const adminUsers = rawUsers.filter((u) => u.role === 'admin');

  let newUsersToday = 0;
  let newUsersLast7Days = 0;
  let newUsersThisMonth = 0;
  let inactiveUsersCount = 0;

  const recentMonths = getRecentMonths(6);
  const monthNewUserMap = new Map<string, number>();
  for (const m of recentMonths) monthNewUserMap.set(m, 0);

  let usersBeforeWindow = 0;
  const firstWindowMonth = recentMonths[0];

  for (const u of rawUsers) {
    if (u.isActive === false) inactiveUsersCount += 1;
    const ms = toMillis(u.createdAt);
    if (!ms) continue;
    const dStr = toIsoDate(ms);
    const mStr = toYearMonth(ms);
    if (dStr === todayStr) newUsersToday += 1;
    if (ms >= nowMs - sevenDaysMs) newUsersLast7Days += 1;
    if (mStr === currentMonth) newUsersThisMonth += 1;
    if (mStr < firstWindowMonth) {
      usersBeforeWindow += 1;
    } else if (monthNewUserMap.has(mStr)) {
      monthNewUserMap.set(mStr, (monthNewUserMap.get(mStr) || 0) + 1);
    }
  }

  let runningCumulative = usersBeforeWindow;
  const userGrowthTrend = recentMonths.map((month) => {
    const newUsers = monthNewUserMap.get(month) || 0;
    runningCumulative += newUsers;
    return { month, newUsers, cumulativeUsers: runningCumulative };
  });

  // Financial metrics (strictly separating paid vs pending/overdue)
  let realizedTotal = 0;
  let realizedToday = 0;
  let realizedLast7Days = 0;
  let realizedThisMonth = 0;
  let realizedPrevMonth = 0;
  let paidPaymentsCount = 0;
  let expectedUnpaidTotal = 0;
  let unpaidInvoicesCount = 0;
  let renewalsCount = 0;

  const revenueByPlan: Record<SubscriptionPlan, number> = {
    trial: 0,
    basic: 0,
    pro: 0,
    enterprise: 0,
  };

  const monthPaidMap = new Map<string, number>();
  const monthUnpaidMap = new Map<string, number>();
  for (const m of recentMonths) {
    monthPaidMap.set(m, 0);
    monthUnpaidMap.set(m, 0);
  }

  const normalizedPayments = rawPayments
    .map((p) => {
      const amount = typeof p.amount === 'number' && Number.isFinite(p.amount) ? p.amount : 0;
      const status = String(p.status || 'pending');
      const kind = String(p.kind || 'payment');
      const rawPlan = String(p.plan || 'basic');
      const plan: SubscriptionPlan =
        rawPlan === 'trial' || rawPlan === 'basic' || rawPlan === 'pro' || rawPlan === 'enterprise'
          ? rawPlan
          : 'basic';
      const rawPrevPlan = String(p.previousPlan || '');
      const previousPlan: SubscriptionPlan | null =
        rawPrevPlan === 'trial' || rawPrevPlan === 'basic' || rawPrevPlan === 'pro' || rawPrevPlan === 'enterprise'
          ? rawPrevPlan
          : null;

      const effectiveMs = toMillis(p.paidAt || p.createdAt || p.dueDate);
      const effectiveDate = toIsoDate(effectiveMs);
      const effectiveMonth = toYearMonth(effectiveMs);

      if (kind === 'renewal') renewalsCount += 1;
      if (kind === 'upgrade' && previousPlan === 'basic' && plan === 'pro') {
        upgradesBasicToPro += 1;
      }

      if (status === 'paid') {
        realizedTotal += amount;
        paidPaymentsCount += 1;
        revenueByPlan[plan] += amount;
        if (effectiveDate === todayStr) realizedToday += amount;
        if (effectiveMs >= nowMs - sevenDaysMs) realizedLast7Days += amount;
        if (effectiveMonth === currentMonth) realizedThisMonth += amount;
        if (effectiveMonth === prevMonth) realizedPrevMonth += amount;
        if (monthPaidMap.has(effectiveMonth)) {
          monthPaidMap.set(effectiveMonth, (monthPaidMap.get(effectiveMonth) || 0) + amount);
        }
      } else if (status === 'pending' || status === 'overdue') {
        expectedUnpaidTotal += amount;
        unpaidInvoicesCount += 1;
        if (monthUnpaidMap.has(effectiveMonth)) {
          monthUnpaidMap.set(effectiveMonth, (monthUnpaidMap.get(effectiveMonth) || 0) + amount);
        }
      }

      return {
        id: String(p.id || p._docId || ''),
        centerId: String(p.centerId || ''),
        centerName: String(p.centerName || ''),
        plan,
        previousPlan,
        amount,
        currency: String(p.currency || 'TJS'),
        status,
        kind,
        date: effectiveDate,
        note: String(p.note || ''),
        _ms: effectiveMs,
      };
    })
    .sort((a, b) => b._ms - a._ms)
    .map(({ _ms: _ignored, ...rest }) => rest);

  const monthOverMonthDeltaPct =
    realizedPrevMonth > 0
      ? Math.round(((realizedThisMonth - realizedPrevMonth) / realizedPrevMonth) * 100)
      : null;

  const monthlyRevenueTrend = recentMonths.map((month) => ({
    month,
    paidRevenue: monthPaidMap.get(month) || 0,
    expectedUnpaid: monthUnpaidMap.get(month) || 0,
  }));

  // Security & System Health Alerts
  const securityAlerts: PlatformSnapshot['securityAlerts'] = [];

  if (collectionErrors.length > 0) {
    securityAlerts.push({
      severity: 'critical',
      title: 'Firestore read warnings',
      description: collectionErrors.join(' | '),
    });
  }
  if (!process.env.GEMINI_API_KEY) {
    securityAlerts.push({
      severity: 'critical',
      title: 'GEMINI_API_KEY missing on server',
      description: 'Configure GEMINI_API_KEY in server secrets for AI responses.',
    });
  }
  const noAdminCenters = enrichedCenters.filter((c) => c.issues.includes('no_admin'));
  if (noAdminCenters.length > 0) {
    securityAlerts.push({
      severity: 'warning',
      title: `${noAdminCenters.length} center(s) without assigned admin`,
      description: noAdminCenters.map((c) => c.name).join(', '),
    });
  }
  const unpaidOrExpiredCenters = enrichedCenters.filter(
    (c) => c.issues.includes('unpaid') || c.issues.includes('expired')
  );
  if (unpaidOrExpiredCenters.length > 0) {
    securityAlerts.push({
      severity: 'warning',
      title: `${unpaidOrExpiredCenters.length} center(s) with unpaid or expired subscription`,
      description: unpaidOrExpiredCenters.map((c) => c.name).join(', '),
    });
  }
  const recentAuditSorted = [...rawAudit]
    .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
    .slice(0, 40)
    .map((log) => ({
      id: String(log.id || log._docId || ''),
      centerId: String(log.centerId || ''),
      actorName: String(log.actorName || ''),
      actorRole: String(log.actorRole || ''),
      action: String(log.action || ''),
      entityType: String(log.entityType || ''),
      entityName: String(log.entityName || ''),
      details: String(log.details || ''),
      createdAt: toIsoDate(toMillis(log.createdAt)),
    }));

  const sensitiveActions = recentAuditSorted.filter((l) =>
    [
      'delete',
      'block_center',
      'reset_password',
      'change_password',
      'toggle_center',
      'activate_center',
      'regenerate_activation_code',
      'connect_dedicated_db',
    ].includes(l.action)
  );
  if (sensitiveActions.length > 0) {
    securityAlerts.push({
      severity: 'info',
      title: `${sensitiveActions.length} sensitive administrative events in recent audit log`,
      description: sensitiveActions
        .slice(0, 4)
        .map((a) => `${a.action}: ${a.entityName} (${a.actorName})`)
        .join(' · '),
    });
  }

  return {
    generatedAt: new Date(nowMs).toISOString(),
    health: {
      dbConnected: collectionErrors.length === 0,
      dbLatencyMs,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      collectionErrors,
    },
    kpis: {
      totalCenters: enrichedCenters.length,
      activeCenters: enrichedCenters.filter((c) => c.isActive).length,
      inactiveCenters: enrichedCenters.filter((c) => !c.isActive).length,
      archivedCenters: archivedCentersRaw.length,
      newCentersThisMonth,
      newCentersToday,
      inactiveOver30DaysCount,
      totalUsers: rawUsers.length,
      totalStudents: activeStudents.length,
      totalTeachers: activeTeachers.length,
      totalAdmins: adminUsers.length,
      totalGroups: activeGroups.length,
      totalTests: activeTests.length,
      totalSubmissions: activeSubmissions.length,
      newUsersToday,
      newUsersLast7Days,
      newUsersThisMonth,
      inactiveUsersCount,
    },
    subscriptions: {
      byPlan,
      activeCount: activeSubCount,
      trialCount: trialSubCount,
      expiringWithin7Days,
      expiringWithin30Days,
      expiredCount,
      unpaidCount: unpaidSubCount,
      cancelledOrBlockedCount,
      upgradesBasicToPro,
      renewalsCount,
    },
    financials: {
      currency: 'TJS',
      realizedTotal,
      realizedToday,
      realizedLast7Days,
      realizedThisMonth,
      realizedPrevMonth,
      monthOverMonthDeltaPct,
      paidPaymentsCount,
      expectedUnpaidTotal,
      unpaidInvoicesCount,
      revenueByPlan,
      monthlyTrend: monthlyRevenueTrend,
    },
    userGrowthTrend,
    centers: enrichedCenters,
    payments: normalizedPayments.slice(0, 120),
    securityAlerts,
    recentAudit: recentAuditSorted,
  };
}

// ---------------------------------------------------------------------------
// Gemini Server-Side Reasoning & Structured Output
// ---------------------------------------------------------------------------

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  content: string;
}

export interface SuperAiChatResponse {
  reply: string;
  cards?: Array<{
    label: string;
    value: string;
    hint?: string;
    tone?: 'default' | 'positive' | 'warning' | 'danger';
  }>;
  chart?: {
    title: string;
    type: 'bar' | 'line';
    unit?: string;
    primaryLabel?: string;
    secondaryLabel?: string;
    items: Array<{
      label: string;
      value: number;
      secondaryValue?: number;
    }>;
  } | null;
  table?: {
    title: string;
    columns: string[];
    rows: string[][];
  } | null;
  alerts?: Array<{
    severity: 'info' | 'warning' | 'critical';
    title: string;
    description: string;
  }>;
  exportTitle?: string;
  pendingAction?: {
    actionType:
      | 'change_plan'
      | 'extend_subscription'
      | 'change_status'
      | 'create_notification'
      | 'block_center'
      | 'unblock_center';
    centerId: string;
    centerName: string;
    actionTitle: string;
    changes: Array<{ field: string; from: string; to: string }>;
    expectedOutcome: string;
    params: {
      plan?: SubscriptionPlan;
      months?: number;
      newIsActive?: boolean;
      subscriptionStatus?: SubscriptionStatus;
      notificationTitle?: string;
      notificationMessage?: string;
      notificationSeverity?: 'info' | 'warning' | 'critical';
      reason?: string;
      recordPaymentAmount?: number;
      markAsPaid?: boolean;
    };
  } | null;
}

export async function runSuperAdminAiChat(params: {
  snapshot: PlatformSnapshot;
  message: string;
  language: 'tj' | 'ru' | 'en';
  history: ChatTurnInput[];
}): Promise<SuperAiChatResponse> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw Object.assign(
      new Error('GEMINI_API_KEY is not configured on the server.'),
      { httpStatus: 503 }
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const compactContext = {
    generatedAt: params.snapshot.generatedAt,
    health: params.snapshot.health,
    kpis: params.snapshot.kpis,
    subscriptions: params.snapshot.subscriptions,
    financials: params.snapshot.financials,
    userGrowthTrend: params.snapshot.userGrowthTrend,
    centers: params.snapshot.centers,
    recentPayments: params.snapshot.payments.slice(0, 40),
    securityAlerts: params.snapshot.securityAlerts,
    recentAudit: params.snapshot.recentAudit.slice(0, 25),
    planPricesTJS: PLAN_PRICES_TJS,
  };

  const langLabel =
    params.language === 'ru'
      ? 'Russian (Русский)'
      : params.language === 'en'
        ? 'English'
        : 'Tajik (Тоҷикӣ)';

  const systemInstruction = `You are HAMKOR SUPER AI — the executive AI operations, analytics, finance, and security assistant for the Super Admin owner of the entire HAMKOR SaaS EdTech platform.

STRICT RULES:
1. Language: Reply in the user's message language (Tajik or Russian). If ambiguous, default to ${langLabel}. Keep every label, chart title, table header, card label, and action summary in that same language.
2. Truthfulness & Grounding: Use ONLY the exact real figures provided in PLATFORM_DATA_JSON. Never fabricate numbers, center names, users, or payments. If a list is empty or revenue is 0, clearly explain that based on current live records.
3. Financial Discipline: ALWAYS strictly separate realized/paid revenue (financials.realizedTotal, paidPaymentsCount) from expected/unpaid invoices (financials.expectedUnpaidTotal, unpaidInvoicesCount). Never add unpaid/pending/overdue amounts into received revenue.
4. Security & Boundaries:
   - Never suggest or generate raw SQL.
   - Never allow deleting centers/users, permanently purging archives, or editing/deleting historical financial records via AI actions. If asked, refuse politely and state that destructive/financial-history actions remain strictly in the protected Super Admin UI.
   - Never automatically execute mutations. When the Super Admin requests an allowed administrative operation on a real center from PLATFORM_DATA_JSON, prepare a \`pendingAction\` object so the Super Admin can inspect and confirm it first:
     Allowed \`actionType\` values:
     * \`change_plan\` (requires params.plan in ['trial','basic','pro','enterprise'])
     * \`extend_subscription\` (requires params.months 1..36, optionally params.recordPaymentAmount and params.markAsPaid)
     * \`change_status\` (requires params.newIsActive boolean and/or params.subscriptionStatus)
     * \`create_notification\` (requires params.notificationTitle, params.notificationMessage, params.notificationSeverity in ['info','warning','critical'])
     * \`block_center\` (sets isActive=false, subscriptionStatus='blocked', optional params.reason)
     * \`unblock_center\` (sets isActive=true, subscriptionStatus='active')
   - Whenever preparing \`pendingAction\`, verify \`centerId\` and \`centerName\` match an existing center in PLATFORM_DATA_JSON. If the center is ambiguous or not found, ask for clarification instead of guessing.
5. Rich Visual Output: Populate \`cards\`, \`chart\`, \`table\`, \`alerts\`, and \`exportTitle\` when helpful (analytics, comparisons, center lists, subscription stats, monthly reports, financial summaries) so the Super Admin can view charts/tables and export to PDF or Excel in one click.`;

  const historyContents = params.history.slice(-10).map((h) => ({
    role: h.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: h.content }],
  }));

  const promptText = `PLATFORM_DATA_JSON:\n${JSON.stringify(compactContext)}\n\nSUPER_ADMIN_REQUEST:\n${params.message}`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [...historyContents, { role: 'user', parts: [{ text: promptText }] }],
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          reply: {
            type: Type.STRING,
            description: 'Clear executive response in Tajik or Russian.',
          },
          exportTitle: {
            type: Type.STRING,
            description: 'Short report title if table/cards represent an exportable report.',
          },
          cards: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                value: { type: Type.STRING },
                hint: { type: Type.STRING },
                tone: {
                  type: Type.STRING,
                  enum: ['default', 'positive', 'warning', 'danger'],
                },
              },
              required: ['label', 'value'],
            },
          },
          chart: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              type: { type: Type.STRING, enum: ['bar', 'line'] },
              unit: { type: Type.STRING },
              primaryLabel: { type: Type.STRING },
              secondaryLabel: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    value: { type: Type.NUMBER },
                    secondaryValue: { type: Type.NUMBER },
                  },
                  required: ['label', 'value'],
                },
              },
            },
            required: ['title', 'type', 'items'],
          },
          table: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              columns: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              rows: {
                type: Type.ARRAY,
                items: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
            },
            required: ['title', 'columns', 'rows'],
          },
          alerts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                severity: { type: Type.STRING, enum: ['info', 'warning', 'critical'] },
                title: { type: Type.STRING },
                description: { type: Type.STRING },
              },
              required: ['severity', 'title', 'description'],
            },
          },
          pendingAction: {
            type: Type.OBJECT,
            properties: {
              actionType: {
                type: Type.STRING,
                enum: [
                  'change_plan',
                  'extend_subscription',
                  'change_status',
                  'create_notification',
                  'block_center',
                  'unblock_center',
                ],
              },
              centerId: { type: Type.STRING },
              centerName: { type: Type.STRING },
              actionTitle: { type: Type.STRING },
              changes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    field: { type: Type.STRING },
                    from: { type: Type.STRING },
                    to: { type: Type.STRING },
                  },
                  required: ['field', 'from', 'to'],
                },
              },
              expectedOutcome: { type: Type.STRING },
              params: {
                type: Type.OBJECT,
                properties: {
                  plan: { type: Type.STRING, enum: ['trial', 'basic', 'pro', 'enterprise'] },
                  months: { type: Type.NUMBER },
                  newIsActive: { type: Type.BOOLEAN },
                  subscriptionStatus: {
                    type: Type.STRING,
                    enum: ['trial', 'active', 'expiring', 'expired', 'unpaid', 'cancelled', 'blocked'],
                  },
                  notificationTitle: { type: Type.STRING },
                  notificationMessage: { type: Type.STRING },
                  notificationSeverity: { type: Type.STRING, enum: ['info', 'warning', 'critical'] },
                  reason: { type: Type.STRING },
                  recordPaymentAmount: { type: Type.NUMBER },
                  markAsPaid: { type: Type.BOOLEAN },
                },
              },
            },
            required: ['actionType', 'centerId', 'centerName', 'actionTitle', 'changes', 'expectedOutcome', 'params'],
          },
        },
        required: ['reply'],
      },
    },
  });

  const rawText = (response.text || '').trim();
  if (!rawText) {
    throw new Error('Empty response returned from Gemini model.');
  }

  const parsed = JSON.parse(rawText) as SuperAiChatResponse;
  return parsed;
}

// ---------------------------------------------------------------------------
// Confirmed Administrative Action Execution (Predefined Allowlisted Writes Only)
// ---------------------------------------------------------------------------

export interface ExecuteActionRequest {
  sessionId?: string;
  actionType:
    | 'change_plan'
    | 'extend_subscription'
    | 'change_status'
    | 'create_notification'
    | 'block_center'
    | 'unblock_center';
  centerId: string;
  params: {
    plan?: SubscriptionPlan;
    months?: number;
    newIsActive?: boolean;
    subscriptionStatus?: SubscriptionStatus;
    notificationTitle?: string;
    notificationMessage?: string;
    notificationSeverity?: 'info' | 'warning' | 'critical';
    reason?: string;
    recordPaymentAmount?: number;
    markAsPaid?: boolean;
  };
}

export async function executeSuperAdminAction(
  admin: AuthenticatedSuperAdmin,
  req: ExecuteActionRequest
): Promise<{
  success: boolean;
  summary: string;
  beforeSummary: string;
  afterSummary: string;
  actionLogId: string;
}> {
  const allowed = new Set([
    'change_plan',
    'extend_subscription',
    'change_status',
    'create_notification',
    'block_center',
    'unblock_center',
  ]);
  if (!allowed.has(req.actionType)) {
    throw Object.assign(new Error('Unsupported or prohibited AI operation.'), { httpStatus: 400 });
  }
  if (!req.centerId || !/^[a-zA-Z0-9_-]{1,128}$/.test(req.centerId)) {
    throw Object.assign(new Error('Invalid centerId.'), { httpStatus: 400 });
  }

  const centerDoc = await firestoreGetDoc('centers', req.centerId, admin.idToken);
  if (!centerDoc) {
    throw Object.assign(new Error('Target center not found.'), { httpStatus: 404 });
  }

  const centerName = String(centerDoc.name || req.centerId);
  const currentPlan = String(centerDoc.plan || 'trial') as SubscriptionPlan;
  const currentIsActive = centerDoc.isActive === true;
  const currentSubStatus = String(centerDoc.subscriptionStatus || (currentIsActive ? 'active' : 'blocked'));
  const currentExpiryIso = String(centerDoc.subscriptionExpiresAt || centerDoc.trialEndsAt || '');

  const writes: CommitWrite[] = [];
  let summary = '';
  let beforeSummary = '';
  let afterSummary = '';
  let auditAction = 'super_ai_action';
  let auditEntityType = 'center';

  if (req.actionType === 'change_plan') {
    const nextPlan = req.params.plan;
    if (!nextPlan || !['trial', 'basic', 'pro', 'enterprise'].includes(nextPlan)) {
      throw Object.assign(new Error('Valid plan is required.'), { httpStatus: 400 });
    }
    const nextPrice = PLAN_PRICES_TJS[nextPlan];
    const nextStatus: SubscriptionStatus = nextPlan === 'trial' ? 'trial' : 'active';
    const nextPayStatus = nextPlan === 'trial' ? 'trial' : 'paid';
    const nextExpiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

    writes.push({
      update: {
        name: docResourceName('centers', req.centerId),
        fields: encodeFields({
          plan: nextPlan,
          previousPlan: currentPlan,
          monthlyPrice: nextPrice,
          subscriptionStatus: nextStatus,
          paymentStatus: nextPayStatus,
          subscriptionExpiresAt: nextExpiry,
        }),
      },
      updateMask: {
        fieldPaths: [
          'plan',
          'previousPlan',
          'monthlyPrice',
          'subscriptionStatus',
          'paymentStatus',
          'subscriptionExpiresAt',
        ],
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    });

    if (nextPrice > 0) {
      const paymentId = `pay_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      writes.push({
        update: {
          name: docResourceName('subscription_payments', paymentId),
          fields: encodeFields({
            id: paymentId,
            centerId: req.centerId,
            centerName,
            plan: nextPlan,
            previousPlan: currentPlan,
            amount: nextPrice,
            currency: 'TJS',
            status: req.params.markAsPaid === false ? 'pending' : 'paid',
            kind: 'upgrade',
            ...(req.params.markAsPaid === false
              ? { dueDate: nextExpiry }
              : { paidAt: new Date() }),
            note: `Plan changed via HAMKOR SUPER AI (${currentPlan} -> ${nextPlan})`,
            createdBy: admin.uid,
          }),
        },
        currentDocument: { exists: false },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
      });
    }

    summary = `Plan changed: ${centerName} (${currentPlan} -> ${nextPlan})`;
    beforeSummary = `plan=${currentPlan}, status=${currentSubStatus}`;
    afterSummary = `plan=${nextPlan}, price=${nextPrice} TJS, expires=${nextExpiry.toISOString().slice(0, 10)}`;
    auditAction = 'change_plan';
    auditEntityType = 'subscription';
  } else if (req.actionType === 'extend_subscription') {
    const months = Math.max(1, Math.min(36, Math.round(Number(req.params.months || 1))));
    const baseMs = Math.max(Date.now(), toMillis(currentExpiryIso));
    const nextExpiry = new Date(baseMs + months * 30 * 24 * 60 * 60 * 1000);
    const plan = (req.params.plan && ['trial', 'basic', 'pro', 'enterprise'].includes(req.params.plan)
      ? req.params.plan
      : currentPlan) as SubscriptionPlan;
    const price = PLAN_PRICES_TJS[plan];
    const payAmount =
      typeof req.params.recordPaymentAmount === 'number' && req.params.recordPaymentAmount >= 0
        ? req.params.recordPaymentAmount
        : price * months;

    writes.push({
      update: {
        name: docResourceName('centers', req.centerId),
        fields: encodeFields({
          plan,
          subscriptionStatus: plan === 'trial' ? 'trial' : 'active',
          paymentStatus: req.params.markAsPaid === false ? 'pending' : plan === 'trial' ? 'trial' : 'paid',
          subscriptionExpiresAt: nextExpiry,
          isActive: true,
        }),
      },
      updateMask: {
        fieldPaths: [
          'plan',
          'subscriptionStatus',
          'paymentStatus',
          'subscriptionExpiresAt',
          'isActive',
        ],
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    });

    if (payAmount > 0) {
      const paymentId = `pay_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      writes.push({
        update: {
          name: docResourceName('subscription_payments', paymentId),
          fields: encodeFields({
            id: paymentId,
            centerId: req.centerId,
            centerName,
            plan,
            amount: payAmount,
            currency: 'TJS',
            status: req.params.markAsPaid === false ? 'pending' : 'paid',
            kind: 'renewal',
            ...(req.params.markAsPaid === false
              ? { dueDate: nextExpiry }
              : { paidAt: new Date() }),
            note: `Extended +${months} mo via HAMKOR SUPER AI`,
            createdBy: admin.uid,
          }),
        },
        currentDocument: { exists: false },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
      });
    }

    summary = `Subscription extended +${months} mo for ${centerName}`;
    beforeSummary = `expires=${currentExpiryIso ? currentExpiryIso.slice(0, 10) : 'none'}, status=${currentSubStatus}`;
    afterSummary = `expires=${nextExpiry.toISOString().slice(0, 10)}, status=active`;
    auditAction = 'extend_subscription';
    auditEntityType = 'subscription';
  } else if (req.actionType === 'block_center' || req.actionType === 'unblock_center' || req.actionType === 'change_status') {
    const nextIsActive =
      req.actionType === 'block_center'
        ? false
        : req.actionType === 'unblock_center'
          ? true
          : Boolean(req.params.newIsActive ?? !currentIsActive);
    const nextSubStatus: SubscriptionStatus =
      req.params.subscriptionStatus || (nextIsActive ? 'active' : 'blocked');
    const reason = String(req.params.reason || '').slice(0, 300);

    writes.push({
      update: {
        name: docResourceName('centers', req.centerId),
        fields: encodeFields({
          isActive: nextIsActive,
          subscriptionStatus: nextSubStatus,
          blockedReason: nextIsActive ? '' : reason,
        }),
      },
      updateMask: {
        fieldPaths: ['isActive', 'subscriptionStatus', 'blockedReason'],
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    });

    summary = `${nextIsActive ? 'Activated / Unblocked' : 'Blocked / Deactivated'} center ${centerName}`;
    beforeSummary = `isActive=${currentIsActive}, status=${currentSubStatus}`;
    afterSummary = `isActive=${nextIsActive}, status=${nextSubStatus}`;
    auditAction = nextIsActive ? 'unblock_center' : 'block_center';
    auditEntityType = 'center';
  } else if (req.actionType === 'create_notification') {
    const title = String(req.params.notificationTitle || 'HAMKOR Platform Notice').trim().slice(0, 160);
    const message = String(req.params.notificationMessage || '').trim().slice(0, 2000);
    const severity =
      req.params.notificationSeverity === 'critical' || req.params.notificationSeverity === 'warning'
        ? req.params.notificationSeverity
        : 'info';

    if (!message) {
      throw Object.assign(new Error('Notification message is required.'), { httpStatus: 400 });
    }

    const notifId = `notif_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    writes.push({
      update: {
        name: docResourceName('center_notifications', notifId),
        fields: encodeFields({
          id: notifId,
          centerId: req.centerId,
          centerName,
          title,
          message,
          severity,
          readByAdmin: false,
          createdByUid: admin.uid,
          createdByName: admin.fullName.slice(0, 120),
        }),
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    });

    summary = `Notification sent to ${centerName}: ${title}`;
    beforeSummary = 'unread notifications';
    afterSummary = `severity=${severity}, title=${title}`;
    auditAction = 'send_notification';
    auditEntityType = 'notification';
  }

  const actionLogId = `aiact_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  writes.push({
    update: {
      name: docResourceName('super_ai_action_logs', actionLogId),
      fields: encodeFields({
        id: actionLogId,
        sessionId: String(req.sessionId || '').slice(0, 128),
        actorUid: admin.uid,
        actorName: admin.fullName.slice(0, 120),
        centerId: req.centerId,
        centerName: centerName.slice(0, 120),
        actionType: req.actionType,
        summary: summary.slice(0, 400),
        beforeSummary: beforeSummary.slice(0, 500),
        afterSummary: afterSummary.slice(0, 500),
        status: 'confirmed',
      }),
    },
    currentDocument: { exists: false },
    updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
  });

  const auditId = `log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  writes.push({
    update: {
      name: docResourceName('auditLog', auditId),
      fields: encodeFields({
        id: auditId,
        centerId: req.centerId,
        actorUid: admin.uid,
        actorName: admin.fullName.slice(0, 120),
        actorRole: 'super_admin',
        action: auditAction,
        entityType: auditEntityType,
        entityId: req.centerId,
        entityName: centerName.slice(0, 200),
        details: summary.slice(0, 400),
      }),
    },
    currentDocument: { exists: false },
    updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
  });

  await firestoreCommit(writes, admin.idToken);

  return {
    success: true,
    summary,
    beforeSummary,
    afterSummary,
    actionLogId,
  };
}

// ---------------------------------------------------------------------------
// Direct Billing Record Creation (From Finance / Subscription Tab)
// ---------------------------------------------------------------------------

export async function recordCenterBillingUpdate(
  admin: AuthenticatedSuperAdmin,
  payload: {
    centerId: string;
    plan: SubscriptionPlan;
    amount: number;
    status: 'paid' | 'pending' | 'overdue';
    kind: 'payment' | 'invoice' | 'renewal' | 'upgrade';
    extendMonths?: number;
    note?: string;
  }
): Promise<{ paymentId: string }> {
  if (!payload.centerId || !/^[a-zA-Z0-9_-]{1,128}$/.test(payload.centerId)) {
    throw Object.assign(new Error('Invalid centerId.'), { httpStatus: 400 });
  }
  if (!['trial', 'basic', 'pro', 'enterprise'].includes(payload.plan)) {
    throw Object.assign(new Error('Invalid subscription plan.'), { httpStatus: 400 });
  }
  const amount = Number(payload.amount);
  if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) {
    throw Object.assign(new Error('Invalid amount.'), { httpStatus: 400 });
  }

  const centerDoc = await firestoreGetDoc('centers', payload.centerId, admin.idToken);
  if (!centerDoc) {
    throw Object.assign(new Error('Center not found.'), { httpStatus: 404 });
  }

  const centerName = String(centerDoc.name || payload.centerId);
  const currentPlan = String(centerDoc.plan || 'trial') as SubscriptionPlan;
  const months = Math.max(1, Math.min(36, Math.round(Number(payload.extendMonths || 1))));
  const baseMs = Math.max(
    Date.now(),
    toMillis(centerDoc.subscriptionExpiresAt || centerDoc.trialEndsAt)
  );
  const nextExpiry = new Date(baseMs + months * 30 * 24 * 60 * 60 * 1000);
  const paymentId = `pay_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  const writes: CommitWrite[] = [
    {
      update: {
        name: docResourceName('subscription_payments', paymentId),
        fields: encodeFields({
          id: paymentId,
          centerId: payload.centerId,
          centerName: centerName.slice(0, 120),
          plan: payload.plan,
          previousPlan: currentPlan,
          amount,
          currency: 'TJS',
          status: payload.status,
          kind: payload.kind,
          ...(payload.status === 'paid' ? { paidAt: new Date() } : { dueDate: nextExpiry }),
          note: String(payload.note || '').slice(0, 400),
          createdBy: admin.uid,
        }),
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    },
    {
      update: {
        name: docResourceName('centers', payload.centerId),
        fields: encodeFields({
          plan: payload.plan,
          previousPlan: currentPlan,
          monthlyPrice: PLAN_PRICES_TJS[payload.plan],
          subscriptionStatus:
            payload.status === 'overdue'
              ? 'unpaid'
              : payload.plan === 'trial'
                ? 'trial'
                : 'active',
          paymentStatus:
            payload.plan === 'trial'
              ? 'trial'
              : payload.status === 'paid'
                ? 'paid'
                : payload.status === 'overdue'
                  ? 'overdue'
                  : 'pending',
          subscriptionExpiresAt: nextExpiry,
        }),
      },
      updateMask: {
        fieldPaths: [
          'plan',
          'previousPlan',
          'monthlyPrice',
          'subscriptionStatus',
          'paymentStatus',
          'subscriptionExpiresAt',
        ],
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    },
  ];

  await firestoreCommit(writes, admin.idToken);
  return { paymentId };
}
