import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';
import {
  verifyFirebaseIdToken,
  verifySuperAdminFromAuthHeader,
  type AuthenticatedSuperAdmin,
  type VerifiedFirebaseToken,
} from './superAiEngine.ts';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const CANDIDATE_CONFIG_PATHS = [
  path.resolve(process.cwd(), 'firebase-applet-config.json'),
  path.resolve(MODULE_DIR, '../firebase-applet-config.json'),
];

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
  apiKey?: string;
  authDomain?: string;
  appId?: string;
}

function loadConfig(): FirebaseAppletConfig {
  const configPath = CANDIDATE_CONFIG_PATHS.find((p) => fs.existsSync(p));
  if (!configPath) {
    throw new Error('firebase-applet-config.json not found');
  }
  return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
}

const FB_CONFIG = loadConfig();
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FB_CONFIG.projectId}/databases/${FB_CONFIG.firestoreDatabaseId}/documents`;
const FIRESTORE_COMMIT_URL = `https://firestore.googleapis.com/v1/projects/${FB_CONFIG.projectId}/databases/${FB_CONFIG.firestoreDatabaseId}:commit`;

const ACTIVATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ACTIVATION_MAX_ATTEMPTS = 5;
const ACTIVATION_LOCK_MS = 15 * 60 * 1000;

// ---------------------------------------------------------------------------
// Server Key Management (AES-256-GCM + HMAC-SHA256)
// ---------------------------------------------------------------------------

let cachedKey: Buffer | null = null;

function getServerDataKey(): Buffer {
  if (cachedKey) return cachedKey;

  const envSecret = (process.env.HAMKOR_DATA_KEY || '').trim();
  if (envSecret.length >= 16) {
    cachedKey = crypto.scryptSync(envSecret, 'hamkor_data_key_v1', 32);
    return cachedKey;
  }

  // In non-production / preview mode, persist an ephemeral random key outside the workspace
  // in os.tmpdir() so server restarts do not invalidate previously encrypted secrets or activation hashes.
  const devKeyFile = path.join(os.tmpdir(), '.hamkor-dev-master-key');
  try {
    if (fs.existsSync(devKeyFile)) {
      const hex = fs.readFileSync(devKeyFile, 'utf-8').trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) {
        cachedKey = Buffer.from(hex, 'hex');
        return cachedKey;
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(devKeyFile, generated.toString('hex'), { mode: 0o600 });
    cachedKey = generated;
    return cachedKey;
  } catch {
    cachedKey = crypto.randomBytes(32);
    return cachedKey;
  }
}

export function encryptSensitivePayload(plaintext: string): string {
  const key = getServerDataKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSensitivePayload(ciphertext: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted payload format');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = getServerDataKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivB64, 'base64')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

// ---------------------------------------------------------------------------
// Password Hashing (scrypt, salted, zero plaintext storage)
// ---------------------------------------------------------------------------

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt}$${derived.toString('hex')}`;
}

// ---------------------------------------------------------------------------
// Activation Code Generation, HMAC Verification & Unlock Proof
// ---------------------------------------------------------------------------

export function generateActivationCode(): string {
  const digits = crypto.randomInt(1000, 10000);
  return `H-${digits}`;
}

export function normalizeActivationCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function createActivationSecurityMaterial(centerId: string): {
  activationCode: string;
  activationCodeHash: string;
  activationCodeSalt: string;
  activationUnlockDigest: string;
  activationExpiresAtMs: number;
  activationExpiresAtIso: string;
} {
  const key = getServerDataKey();
  const activationCode = generateActivationCode();
  const activationCodeSalt = crypto.randomBytes(16).toString('hex');
  const activationCodeHash = crypto
    .createHmac('sha256', key)
    .update(`${centerId}:${activationCodeSalt}:${activationCode}`)
    .digest('hex');

  const proofSecret = crypto
    .createHmac('sha256', key)
    .update(`unlock:${centerId}:${activationCodeSalt}:${activationCodeHash}`)
    .digest('hex');
  const activationUnlockDigest = crypto
    .createHash('sha256')
    .update(proofSecret, 'utf8')
    .digest('base64');

  const activationExpiresAtMs = Date.now() + ACTIVATION_TTL_MS;
  return {
    activationCode,
    activationCodeHash,
    activationCodeSalt,
    activationUnlockDigest,
    activationExpiresAtMs,
    activationExpiresAtIso: new Date(activationExpiresAtMs).toISOString(),
  };
}

function computeExpectedCodeHash(centerId: string, salt: string, code: string): string {
  const key = getServerDataKey();
  return crypto
    .createHmac('sha256', key)
    .update(`${centerId}:${salt}:${normalizeActivationCode(code)}`)
    .digest('hex');
}

function computeActivationProofSecret(centerId: string, salt: string, codeHash: string): string {
  const key = getServerDataKey();
  return crypto
    .createHmac('sha256', key)
    .update(`unlock:${centerId}:${salt}:${codeHash}`)
    .digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// ---------------------------------------------------------------------------
// Minimal Firestore REST Helpers
// ---------------------------------------------------------------------------

type FsValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } };

interface FsDoc {
  name: string;
  fields?: Record<string, FsValue>;
}

function decodeFsVal(val: FsValue | undefined): unknown {
  if (!val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((v) => decodeFsVal(v));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = decodeFsVal(v);
    }
    return out;
  }
  return null;
}

function decodeFsDoc(doc: FsDoc): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields || {})) {
    out[k] = decodeFsVal(v);
  }
  return out;
}

function encodeFsVal(val: unknown): FsValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeFsVal(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = encodeFsVal(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeFsFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = encodeFsVal(v);
  }
  return fields;
}

async function fsGet(collectionName: string, docId: string, token: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(`${FIRESTORE_BASE}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text();
    throw Object.assign(new Error(`Firestore read failed (${res.status}): ${errText}`), {
      httpStatus: res.status === 403 ? 403 : 502,
    });
  }
  return decodeFsDoc((await res.json()) as FsDoc);
}

interface FsCommitWrite {
  update: {
    name: string;
    fields: Record<string, FsValue>;
  };
  updateMask?: { fieldPaths: string[] };
  currentDocument?: { exists: boolean };
  updateTransforms?: Array<{
    fieldPath: string;
    setToServerValue: 'REQUEST_TIME';
  }>;
}

function fsDocName(collectionName: string, docId: string): string {
  return `projects/${FB_CONFIG.projectId}/databases/${FB_CONFIG.firestoreDatabaseId}/documents/${collectionName}/${docId}`;
}

async function fsCommit(writes: FsCommitWrite[], token: string): Promise<void> {
  const res = await fetch(FIRESTORE_COMMIT_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw Object.assign(new Error(`Firestore write failed (${res.status}): ${errText}`), {
      httpStatus: res.status === 403 ? 403 : 502,
    });
  }
}

// ---------------------------------------------------------------------------
// Google Service Account OAuth2 Token (Pure Node crypto, zero extra deps)
// ---------------------------------------------------------------------------

interface ServiceAccountCreds {
  project_id?: string;
  client_email: string;
  private_key: string;
}

function parseServiceAccountJson(raw: unknown): ServiceAccountCreds | null {
  if (!raw) return null;
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    obj = JSON.parse(trimmed);
  }
  if (typeof obj !== 'object' || obj === null) return null;
  const rec = obj as Record<string, unknown>;
  if (typeof rec.client_email !== 'string' || typeof rec.private_key !== 'string') {
    return null;
  }
  return {
    project_id: typeof rec.project_id === 'string' ? rec.project_id : undefined,
    client_email: rec.client_email,
    private_key: rec.private_key.replace(/\\n/g, '\n'),
  };
}

function b64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function mintGoogleAccessToken(
  creds: ServiceAccountCreds,
  scopes: string[]
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = b64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64Url(
    JSON.stringify({
      iss: creds.client_email,
      scope: scopes.join(' '),
      aud: 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );
  const signingInput = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  const signature = signer.sign(creds.private_key);
  const jwt = `${signingInput}.${b64Url(signature)}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw Object.assign(new Error(`OAuth token exchange failed (${res.status}): ${txt}`), {
      httpStatus: 422,
    });
  }
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) {
    throw Object.assign(new Error('OAuth access_token missing in response'), { httpStatus: 422 });
  }
  return data.access_token;
}

// ---------------------------------------------------------------------------
// Caller Auth Helpers (Center Admin & Super Admin)
// ---------------------------------------------------------------------------

export interface AuthenticatedAdminOrSuper {
  uid: string;
  email: string;
  fullName: string;
  role: 'super_admin' | 'admin';
  centerId: string;
  idToken: string;
}

export async function verifyAdminOrSuperFromAuthHeader(
  authHeader: string | undefined
): Promise<AuthenticatedAdminOrSuper> {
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

  const profile = await fsGet('users', verified.uid, verified.idToken);
  if (
    verified.emailVerified &&
    verified.email === 'barotzodachat@gmail.com'
  ) {
    return {
      uid: verified.uid,
      email: verified.email,
      fullName: String(profile?.fullName || verified.email || 'Super Admin'),
      role: 'super_admin',
      centerId: String(profile?.centerId || 'global'),
      idToken: verified.idToken,
    };
  }

  if (!profile || profile.isActive !== true) {
    throw Object.assign(new Error('User account is inactive or missing.'), { httpStatus: 403 });
  }

  if (profile.role === 'super_admin') {
    return {
      uid: verified.uid,
      email: verified.email,
      fullName: String(profile.fullName || verified.email || 'Super Admin'),
      role: 'super_admin',
      centerId: String(profile.centerId || 'global'),
      idToken: verified.idToken,
    };
  }

  if (profile.role === 'admin') {
    return {
      uid: verified.uid,
      email: verified.email,
      fullName: String(profile.fullName || verified.email || 'Admin'),
      role: 'admin',
      centerId: String(profile.centerId || ''),
      idToken: verified.idToken,
    };
  }

  throw Object.assign(new Error('Admin privileges required.'), { httpStatus: 403 });
}

// ---------------------------------------------------------------------------
// Dedicated Database Connection Test (Write -> Read -> Delete Probe)
// ---------------------------------------------------------------------------

export interface DedicatedDbTestInput {
  projectId: string;
  apiKey?: string;
  authDomain?: string;
  appId?: string;
  firestoreDatabaseId?: string;
  serviceAccountJson?: string;
}

export async function testDedicatedDatabaseConnection(
  admin: AuthenticatedSuperAdmin,
  input: DedicatedDbTestInput
): Promise<{ ok: true; latencyMs: number; databaseId: string }> {
  const projectId = (input.projectId || '').trim();
  const apiKey = (input.apiKey || '').trim();
  const databaseId = (input.firestoreDatabaseId || '(default)').trim() || '(default)';

  if (!projectId || !/^[a-z0-9-]+$/i.test(projectId)) {
    throw Object.assign(new Error('Укажите корректный Project ID (только латинские буквы, цифры и дефис).'), {
      httpStatus: 400,
    });
  }

  let authHeaders: Record<string, string> = {};
  let querySuffix = '';

  const saRaw = (input.serviceAccountJson || '').trim();
  if (saRaw) {
    let creds: ServiceAccountCreds | null = null;
    try {
      creds = parseServiceAccountJson(saRaw);
    } catch {
      creds = null;
    }
    if (!creds) {
      throw Object.assign(
        new Error('Некорректный формат Service Account JSON (требуются client_email и private_key).'),
        { httpStatus: 400 }
      );
    }
    const token = await mintGoogleAccessToken(creds, [
      'https://www.googleapis.com/auth/datastore',
    ]);
    authHeaders = { Authorization: `Bearer ${token}` };
  } else if (projectId === FB_CONFIG.projectId) {
    authHeaders = { Authorization: `Bearer ${admin.idToken}` };
  } else {
    if (!apiKey) {
      throw Object.assign(
        new Error('Укажите API Key или Service Account JSON для проверки внешней базы данных.'),
        { httpStatus: 400 }
      );
    }
    querySuffix = `?key=${encodeURIComponent(apiKey)}`;
  }

  const probeId = `probe_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const probeNonce = crypto.randomBytes(8).toString('hex');
  const baseDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/test_connection/${probeId}`;

  const startedAt = Date.now();

  // 1. Write probe document
  const writeRes = await fetch(`${baseDocUrl}${querySuffix}`, {
    method: 'PATCH',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: encodeFsFields({
        id: probeId,
        nonce: probeNonce,
        checkedBy: admin.uid,
        checkedAt: new Date().toISOString(),
      }),
    }),
  });

  if (!writeRes.ok) {
    const errTxt = await writeRes.text();
    let readable = `Ошибка записи в БД (${writeRes.status}).`;
    if (writeRes.status === 404) {
      readable = `База данных "${databaseId}" в проекте "${projectId}" не найдена (404). Проверьте Project ID и Database ID.`;
    } else if (writeRes.status === 403 || writeRes.status === 401) {
      readable = `Нет прав на запись в Firestore проекта "${projectId}" (${writeRes.status}). Проверьте правила безопасности или укажите Service Account JSON.`;
    } else if (errTxt.includes('API_KEY_INVALID')) {
      readable = 'Указан неверный Firebase API Key.';
    }
    throw Object.assign(new Error(readable), { httpStatus: 422 });
  }

  // 2. Read probe document back
  const readRes = await fetch(`${baseDocUrl}${querySuffix}`, {
    headers: { ...authHeaders },
  });
  if (!readRes.ok) {
    throw Object.assign(
      new Error(`Тестовая запись создана, но чтение не удалось (${readRes.status}). Проверьте права чтения.`),
      { httpStatus: 422 }
    );
  }
  const readJson = decodeFsDoc((await readRes.json()) as FsDoc);
  if (readJson.nonce !== probeNonce) {
    throw Object.assign(
      new Error('Проверка целостности чтения/записи не пройдена.'),
      { httpStatus: 422 }
    );
  }

  // 3. Best-effort cleanup
  await fetch(`${baseDocUrl}${querySuffix}`, {
    method: 'DELETE',
    headers: { ...authHeaders },
  }).catch(() => {});

  return {
    ok: true,
    latencyMs: Math.max(1, Date.now() - startedAt),
    databaseId,
  };
}

// ---------------------------------------------------------------------------
// Center Creation Security Preparation & Secret Storage
// ---------------------------------------------------------------------------

export async function prepareCenterSecurity(
  admin: AuthenticatedSuperAdmin,
  body: {
    centerId: string;
    adminPassword: string;
    dedicatedServiceAccountJson?: string;
  }
): Promise<{
  activationCode: string;
  activationCodeHash: string;
  activationCodeSalt: string;
  activationUnlockDigest: string;
  activationExpiresAtMs: number;
  activationExpiresAtIso: string;
  passwordHash: string;
  hasDedicatedSecrets: boolean;
}> {
  const centerId = (body.centerId || '').trim();
  const adminPassword = String(body.adminPassword || '');
  if (!centerId || !/^[a-zA-Z0-9_-]{2,128}$/.test(centerId)) {
    throw Object.assign(new Error('Некорректный идентификатор центра.'), { httpStatus: 400 });
  }
  if (adminPassword.length < 8 || adminPassword.length > 128) {
    throw Object.assign(new Error('Пароль администратора должен содержать от 8 до 128 символов.'), {
      httpStatus: 400,
    });
  }

  const security = createActivationSecurityMaterial(centerId);
  const passwordHash = hashPasswordScrypt(adminPassword);

  let hasDedicatedSecrets = false;
  const saJson = (body.dedicatedServiceAccountJson || '').trim();
  if (saJson) {
    const parsed = parseServiceAccountJson(saJson);
    if (!parsed) {
      throw Object.assign(new Error('Некорректный формат Service Account JSON.'), { httpStatus: 400 });
    }
    const encryptedPayload = encryptSensitivePayload(JSON.stringify(parsed));
    await fsCommit(
      [
        {
          update: {
            name: fsDocName('center_secrets', centerId),
            fields: encodeFsFields({
              centerId,
              encryptedPayload,
              updatedBy: admin.uid,
            }),
          },
          updateTransforms: [
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ],
      admin.idToken
    );
    hasDedicatedSecrets = true;
  }

  return {
    ...security,
    passwordHash,
    hasDedicatedSecrets,
  };
}

// ---------------------------------------------------------------------------
// Center Activation Gate (Single-use, 7-day TTL, 5-attempt Lockout)
// ---------------------------------------------------------------------------

export async function activateCenterWithCode(
  caller: AuthenticatedAdminOrSuper,
  body: { centerId: string; code: string }
): Promise<{ ok: true; activatedAt: string }> {
  const centerId = (body.centerId || '').trim();
  const rawCode = normalizeActivationCode(body.code || '');

  if (!centerId || !rawCode) {
    throw Object.assign(new Error('Введите код активации.'), { httpStatus: 400 });
  }
  if (caller.role === 'admin' && caller.centerId !== centerId) {
    throw Object.assign(new Error('Доступ запрещён для данного учебного центра.'), { httpStatus: 403 });
  }

  const centerDoc = await fsGet('centers', centerId, caller.idToken);
  if (!centerDoc) {
    throw Object.assign(new Error('Учебный центр не найден.'), { httpStatus: 404 });
  }

  const status = String(centerDoc.activationStatus || 'active');
  if (status === 'active') {
    return { ok: true, activatedAt: String(centerDoc.activatedAt || new Date().toISOString()) };
  }

  const now = Date.now();
  const lockedUntil =
    typeof centerDoc.activationLockedUntil === 'number' ? centerDoc.activationLockedUntil : 0;
  if (lockedUntil > now) {
    const minsLeft = Math.max(1, Math.ceil((lockedUntil - now) / 60000));
    throw Object.assign(
      new Error(`Превышено число попыток активации. Повторите через ${minsLeft} мин. или запросите новый код.`),
      { httpStatus: 429 }
    );
  }

  const expiresRaw = centerDoc.activationExpiresAt;
  const expiresMs =
    typeof expiresRaw === 'string'
      ? Date.parse(expiresRaw)
      : typeof expiresRaw === 'number'
        ? expiresRaw
        : 0;
  if (expiresMs > 0 && expiresMs <= now) {
    throw Object.assign(
      new Error('Срок действия кода активации истёк (7 дней). Запросите новый код у специалистов HAMKOR.'),
      { httpStatus: 410 }
    );
  }

  const expectedHash = String(centerDoc.activationCodeHash || '');
  const salt = String(centerDoc.activationCodeSalt || '');
  if (!expectedHash || !salt) {
    throw Object.assign(
      new Error('Код активации не настроен. Запросите новый код у специалистов HAMKOR.'),
      { httpStatus: 400 }
    );
  }

  const candidateHash = computeExpectedCodeHash(centerId, salt, rawCode);
  const matches = timingSafeHexEqual(candidateHash, expectedHash);

  if (!matches) {
    const prevAttempts =
      typeof centerDoc.activationAttempts === 'number' ? centerDoc.activationAttempts : 0;
    const baseAttempts = lockedUntil > 0 && lockedUntil <= now ? 0 : prevAttempts;
    const nextAttempts = baseAttempts + 1;
    const nextLockedUntil = nextAttempts >= ACTIVATION_MAX_ATTEMPTS ? now + ACTIVATION_LOCK_MS : null;

    await fsCommit(
      [
        {
          update: {
            name: fsDocName('centers', centerId),
            fields: encodeFsFields({
              activationAttempts: nextAttempts,
              activationLockedUntil: nextLockedUntil,
            }),
          },
          updateMask: {
            fieldPaths: ['activationAttempts', 'activationLockedUntil'],
          },
          currentDocument: { exists: true },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ],
      caller.idToken
    );

    if (nextLockedUntil) {
      throw Object.assign(
        new Error('Превышено количество неверных попыток (5). Активация заблокирована на 15 минут.'),
        { httpStatus: 429 }
      );
    }

    const left = ACTIVATION_MAX_ATTEMPTS - nextAttempts;
    throw Object.assign(
      new Error(`Неверный код активации. Осталось попыток: ${left}.`),
      { httpStatus: 400 }
    );
  }

  const activationProof = computeActivationProofSecret(centerId, salt, expectedHash);
  const nowIso = new Date().toISOString();

  await fsCommit(
    [
      {
        update: {
          name: fsDocName('centers', centerId),
          fields: encodeFsFields({
            activationStatus: 'active',
            activationProof,
            activationCodeHash: '',
            activationCodeSalt: '',
            activationUnlockDigest: '',
            activationAttempts: 0,
            activationLockedUntil: null,
          }),
        },
        updateMask: {
          fieldPaths: [
            'activationStatus',
            'activationProof',
            'activationCodeHash',
            'activationCodeSalt',
            'activationUnlockDigest',
            'activationAttempts',
            'activationLockedUntil',
          ],
        },
        currentDocument: { exists: true },
        updateTransforms: [
          { fieldPath: 'activatedAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
      },
    ],
    caller.idToken
  );

  // Write audit log now that center is active
  const logId = `log_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  await fsCommit(
    [
      {
        update: {
          name: fsDocName('auditLog', logId),
          fields: encodeFsFields({
            id: logId,
            centerId,
            actorUid: caller.uid,
            actorName: caller.fullName.slice(0, 120),
            actorRole: caller.role,
            action: 'activate_center',
            entityType: 'center',
            entityId: centerId,
            entityName: String(centerDoc.name || centerId).slice(0, 200),
            details: 'Center activated with one-time code',
          }),
        },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    caller.idToken
  ).catch(() => {});

  return { ok: true, activatedAt: nowIso };
}

// ---------------------------------------------------------------------------
// Super Admin: Regenerate One-Time Activation Code
// ---------------------------------------------------------------------------

export async function regenerateActivationCodeForCenter(
  admin: AuthenticatedSuperAdmin,
  centerIdRaw: string
): Promise<{ activationCode: string; activationExpiresAtIso: string }> {
  const centerId = (centerIdRaw || '').trim();
  if (!centerId) {
    throw Object.assign(new Error('Не указан ID центра.'), { httpStatus: 400 });
  }
  const centerDoc = await fsGet('centers', centerId, admin.idToken);
  if (!centerDoc) {
    throw Object.assign(new Error('Учебный центр не найден.'), { httpStatus: 404 });
  }

  const security = createActivationSecurityMaterial(centerId);
  const logId = `log_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  await fsCommit(
    [
      {
        update: {
          name: fsDocName('centers', centerId),
          fields: encodeFsFields({
            activationStatus: 'pending',
            activationCodeHash: security.activationCodeHash,
            activationCodeSalt: security.activationCodeSalt,
            activationUnlockDigest: security.activationUnlockDigest,
            activationProof: '',
            activationAttempts: 0,
            activationLockedUntil: null,
            activationExpiresAt: new Date(security.activationExpiresAtMs),
          }),
        },
        updateMask: {
          fieldPaths: [
            'activationStatus',
            'activationCodeHash',
            'activationCodeSalt',
            'activationUnlockDigest',
            'activationProof',
            'activationAttempts',
            'activationLockedUntil',
            'activationExpiresAt',
          ],
        },
        currentDocument: { exists: true },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
      {
        update: {
          name: fsDocName('auditLog', logId),
          fields: encodeFsFields({
            id: logId,
            centerId,
            actorUid: admin.uid,
            actorName: admin.fullName.slice(0, 120),
            actorRole: 'super_admin',
            action: 'regenerate_activation_code',
            entityType: 'center',
            entityId: centerId,
            entityName: String(centerDoc.name || centerId).slice(0, 200),
            details: 'Generated new one-time activation code (valid 7 days)',
          }),
        },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    admin.idToken
  );

  return {
    activationCode: security.activationCode,
    activationExpiresAtIso: security.activationExpiresAtIso,
  };
}

// ---------------------------------------------------------------------------
// Super Admin: Connect / Update Dedicated DB for Existing Center
// ---------------------------------------------------------------------------

export async function connectDedicatedDbForCenter(
  admin: AuthenticatedSuperAdmin,
  body: {
    centerId: string;
    dedicatedConfig: DedicatedDbTestInput;
  }
): Promise<{ ok: true; latencyMs: number; hasDedicatedSecrets: boolean }> {
  const centerId = (body.centerId || '').trim();
  if (!centerId || !body.dedicatedConfig) {
    throw Object.assign(new Error('Укажите центр и настройки подключения.'), { httpStatus: 400 });
  }

  const centerDoc = await fsGet('centers', centerId, admin.idToken);
  if (!centerDoc) {
    throw Object.assign(new Error('Учебный центр не найден.'), { httpStatus: 404 });
  }

  // Test write + read + cleanup before persisting
  const testRes = await testDedicatedDatabaseConnection(admin, body.dedicatedConfig);

  const publicConfig = {
    projectId: body.dedicatedConfig.projectId.trim(),
    apiKey: (body.dedicatedConfig.apiKey || '').trim(),
    firestoreDatabaseId: testRes.databaseId,
    authDomain:
      (body.dedicatedConfig.authDomain || '').trim() ||
      `${body.dedicatedConfig.projectId.trim()}.firebaseapp.com`,
    ...(body.dedicatedConfig.appId?.trim() ? { appId: body.dedicatedConfig.appId.trim() } : {}),
  };

  let hasDedicatedSecrets = Boolean(centerDoc.hasDedicatedSecrets);
  const writes: FsCommitWrite[] = [];

  const saJson = (body.dedicatedConfig.serviceAccountJson || '').trim();
  if (saJson) {
    const parsed = parseServiceAccountJson(saJson);
    if (!parsed) {
      throw Object.assign(new Error('Некорректный формат Service Account JSON.'), { httpStatus: 400 });
    }
    const encryptedPayload = encryptSensitivePayload(JSON.stringify(parsed));
    writes.push({
      update: {
        name: fsDocName('center_secrets', centerId),
        fields: encodeFsFields({
          centerId,
          encryptedPayload,
          updatedBy: admin.uid,
        }),
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    });
    hasDedicatedSecrets = true;
  }

  const logId = `log_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  writes.push(
    {
      update: {
        name: fsDocName('centers', centerId),
        fields: encodeFsFields({
          storageMode: 'dedicated',
          dedicatedConfig: publicConfig,
          hasDedicatedSecrets,
        }),
      },
      updateMask: {
        fieldPaths: ['storageMode', 'dedicatedConfig', 'hasDedicatedSecrets'],
      },
      currentDocument: { exists: true },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    },
    {
      update: {
        name: fsDocName('auditLog', logId),
        fields: encodeFsFields({
          id: logId,
          centerId,
          actorUid: admin.uid,
          actorName: admin.fullName.slice(0, 120),
          actorRole: 'super_admin',
          action: 'connect_dedicated_db',
          entityType: 'center',
          entityId: centerId,
          entityName: String(centerDoc.name || centerId).slice(0, 200),
          details: `Connected dedicated DB: ${publicConfig.projectId}/${publicConfig.firestoreDatabaseId}`,
        }),
      },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
    }
  );

  await fsCommit(writes, admin.idToken);

  return {
    ok: true,
    latencyMs: testRes.latencyMs,
    hasDedicatedSecrets,
  };
}

// ---------------------------------------------------------------------------
// Super Admin & Center Admin: Password Management
// ---------------------------------------------------------------------------

function generateStrongPasswordServer(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%';
  const all = upper + lower + digits + symbols;
  const targetLen = Math.max(12, length);
  const chars = [
    upper[crypto.randomInt(0, upper.length)],
    lower[crypto.randomInt(0, lower.length)],
    digits[crypto.randomInt(0, digits.length)],
    symbols[crypto.randomInt(0, symbols.length)],
  ];
  while (chars.length < targetLen) {
    chars.push(all[crypto.randomInt(0, all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

function parseTimestampToMs(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

export async function changeOrResetUserPassword(
  caller: AuthenticatedAdminOrSuper,
  body: {
    targetUid: string;
    newPassword?: string;
    mustChangePassword?: boolean;
  }
): Promise<{
  ok: boolean;
  authUpdated: boolean;
  email: string;
  fullName: string;
  mustChangePassword: boolean;
  tempPassword?: string;
}> {
  const targetUid = (body.targetUid || '').trim();
  const providedPassword = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';

  if (!targetUid || !/^[a-zA-Z0-9_-]{2,128}$/.test(targetUid)) {
    throw Object.assign(new Error('Некорректный UID пользователя.'), { httpStatus: 400 });
  }

  let effectivePassword = providedPassword;
  let generatedPassword = false;
  if (caller.role === 'super_admin') {
    if (effectivePassword.length < 8 || effectivePassword.length > 128) {
      throw Object.assign(new Error('Новый пароль должен содержать от 8 до 128 символов.'), {
        httpStatus: 400,
      });
    }
  } else {
    if (!effectivePassword) {
      effectivePassword = generateStrongPasswordServer(12);
      generatedPassword = true;
    } else if (effectivePassword.length < 8 || effectivePassword.length > 128) {
      throw Object.assign(new Error('Новый пароль должен содержать от 8 до 128 символов.'), {
        httpStatus: 400,
      });
    }
  }

  const mustChangePassword = caller.role === 'admin' ? true : body.mustChangePassword !== false;

  if (caller.role === 'admin') {
    if (!caller.centerId) {
      throw Object.assign(new Error('Администратор не привязан к учебному центру.'), { httpStatus: 403 });
    }
    const centerDoc = await fsGet('centers', caller.centerId, caller.idToken);
    if (!centerDoc || centerDoc.isActive !== true || centerDoc.archived === true) {
      throw Object.assign(new Error('Учебный центр неактивен или не найден.'), { httpStatus: 403 });
    }
    if (String(centerDoc.activationStatus || 'active') !== 'active') {
      throw Object.assign(new Error('Учебный центр ещё не активирован.'), { httpStatus: 403 });
    }
    const subStatus = String(centerDoc.subscriptionStatus || 'trial');
    const nowMs = Date.now();
    const trialEndsMs = parseTimestampToMs(centerDoc.trialEndsAt);
    const subEndsMs = parseTimestampToMs(centerDoc.subscriptionExpiresAt);
    const expired =
      subStatus === 'blocked' ||
      subStatus === 'expired' ||
      (subStatus === 'trial' && trialEndsMs !== null && trialEndsMs <= nowMs) ||
      (subEndsMs !== null && subEndsMs <= nowMs);
    if (expired) {
      throw Object.assign(new Error('Подписка учебного центра истекла или заблокирована.'), {
        httpStatus: 403,
      });
    }
  }

  const targetProfile = await fsGet('users', targetUid, caller.idToken);
  if (!targetProfile) {
    throw Object.assign(new Error('Профиль пользователя не найден в базе данных.'), {
      httpStatus: 404,
    });
  }

  const targetRole = String(targetProfile.role || '');
  const targetCenterId = String(targetProfile.centerId || 'global');

  if (caller.role === 'admin') {
    if (targetCenterId !== caller.centerId) {
      throw Object.assign(new Error('Нет доступа к пользователям другого учебного центра.'), {
        httpStatus: 403,
      });
    }
    if (targetRole !== 'teacher' && targetRole !== 'student') {
      throw Object.assign(
        new Error('Администратор центра может сбрасывать пароли только преподавателям и студентам.'),
        { httpStatus: 403 }
      );
    }
  }

  const targetEmail = String(targetProfile.email || '');
  const targetName = String(targetProfile.fullName || targetEmail || targetUid);
  const passwordHash = hashPasswordScrypt(effectivePassword);

  let authUpdated = false;
  let lastAuthReason = '';

  const isVirtualRecord = targetUid.startsWith('demo_') || targetUid.startsWith('pending_');
  if (!isVirtualRecord) {
    // Strategy 1: Server-side Firebase Service Account JWT -> Identity Toolkit Admin API
    const envSa = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
    if (envSa) {
      const creds = parseServiceAccountJson(envSa);
      if (creds) {
        try {
          const accessToken = await mintGoogleAccessToken(creds, [
            'https://www.googleapis.com/auth/identitytoolkit',
          ]);
          const projectId = creds.project_id || FB_CONFIG.projectId;
          const res = await fetch(
            `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
              projectId
            )}/accounts:update`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                localId: targetUid,
                password: effectivePassword,
              }),
            }
          );
          if (res.ok) {
            authUpdated = true;
          } else {
            lastAuthReason = `Identity Toolkit (${res.status})`;
          }
        } catch (err) {
          lastAuthReason = err instanceof Error ? err.message : 'Service account auth error';
        }
      }
    }

    // Strategy 2: Optional deployed Cloud Function (only if deployed)
    if (!authUpdated) {
      try {
        const fnUrl = `https://us-central1-${FB_CONFIG.projectId}.cloudfunctions.net/resetUserTempPassword`;
        const fnRes = await fetch(fnUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${caller.idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            data: { targetUid, customPassword: effectivePassword, mustChangePassword },
          }),
        });
        if (fnRes.ok) {
          authUpdated = true;
        } else {
          lastAuthReason = lastAuthReason || `Cloud Function (${fnRes.status})`;
        }
      } catch {
        lastAuthReason = lastAuthReason || 'Cloud Function unavailable';
      }
    }

    if (!authUpdated) {
      throw Object.assign(
        new Error(
          `Не удалось мгновенно обновить пароль в Firebase Auth (${lastAuthReason || 'отсутствует FIREBASE_SERVICE_ACCOUNT_JSON'}). Настройте FIREBASE_SERVICE_ACCOUNT_JSON на сервере или воспользуйтесь восстановлением пароля по email.`
        ),
        { httpStatus: 412 }
      );
    }
  } else {
    authUpdated = true;
  }

  const logId = `log_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  await fsCommit(
    [
      {
        update: {
          name: fsDocName('users', targetUid),
          fields: encodeFsFields({
            passwordHash,
            mustChangePassword,
          }),
        },
        updateMask: {
          fieldPaths: ['passwordHash', 'mustChangePassword'],
        },
        currentDocument: { exists: true },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
      {
        update: {
          name: fsDocName('auditLog', logId),
          fields: encodeFsFields({
            id: logId,
            centerId: targetCenterId,
            actorUid: caller.uid,
            actorName: caller.fullName.slice(0, 120),
            actorRole: caller.role,
            action: caller.role === 'admin' ? 'reset_password' : 'change_password',
            entityType: 'user',
            entityId: targetUid,
            entityName: targetName.slice(0, 200),
            details: mustChangePassword
              ? `Temporary password set (${targetEmail})`
              : `New password set (${targetEmail})`,
          }),
        },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ],
    caller.idToken
  );

  return {
    ok: true,
    authUpdated,
    email: targetEmail,
    fullName: targetName,
    mustChangePassword,
    ...(generatedPassword || caller.role === 'admin' ? { tempPassword: effectivePassword } : {}),
  };
}

export async function changeUserPasswordBySuperAdmin(
  admin: AuthenticatedSuperAdmin,
  body: {
    targetUid: string;
    newPassword: string;
    mustChangePassword?: boolean;
  }
) {
  return changeOrResetUserPassword(
    { ...admin, role: 'super_admin', centerId: 'global' },
    body
  );
}

// ---------------------------------------------------------------------------
// Server-Side Login Lockout (Firestore via Service Account + In-Memory Store)
// ---------------------------------------------------------------------------

export interface ServerLockoutStatus {
  locked: boolean;
  failedAttempts: number;
  lockedUntil?: number;
  remainingSeconds: number;
}

interface LockoutRecord {
  failedAttempts: number;
  lockedUntil: number;
}

const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_LOCK_DURATION_MS = 15 * 60 * 1000;
const serverLockoutStore = new Map<string, LockoutRecord>();

function hashIdentifier(raw: string): string {
  const clean = raw.trim().toLowerCase();
  return crypto.createHash('sha256').update(clean).digest('hex');
}

function buildLockoutResponse(rec: LockoutRecord, now: number): ServerLockoutStatus {
  if (rec.lockedUntil > now) {
    return {
      locked: true,
      failedAttempts: Math.max(rec.failedAttempts, LOGIN_MAX_ATTEMPTS),
      lockedUntil: rec.lockedUntil,
      remainingSeconds: Math.ceil((rec.lockedUntil - now) / 1000),
    };
  }
  return {
    locked: false,
    failedAttempts: rec.lockedUntil > 0 ? 0 : rec.failedAttempts,
    remainingSeconds: 0,
  };
}

async function getLockoutServiceToken(): Promise<string | null> {
  const envSa = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!envSa) return null;
  const creds = parseServiceAccountJson(envSa);
  if (!creds) return null;
  try {
    return await mintGoogleAccessToken(creds, ['https://www.googleapis.com/auth/datastore']);
  } catch {
    return null;
  }
}

export async function checkLoginLockoutServer(emailRaw: string): Promise<ServerLockoutStatus> {
  const cleanEmail = (emailRaw || '').trim().toLowerCase();
  if (!cleanEmail) {
    return { locked: false, failedAttempts: 0, remainingSeconds: 0 };
  }
  const emailHash = hashIdentifier(cleanEmail);
  const now = Date.now();

  const token = await getLockoutServiceToken();
  if (token) {
    try {
      const docData = await fsGet('login_lockouts', emailHash, token);
      if (docData) {
        const rec: LockoutRecord = {
          failedAttempts: typeof docData.failedAttempts === 'number' ? docData.failedAttempts : 0,
          lockedUntil: typeof docData.lockedUntil === 'number' ? docData.lockedUntil : 0,
        };
        serverLockoutStore.set(emailHash, rec);
        return buildLockoutResponse(rec, now);
      }
      return { locked: false, failedAttempts: 0, remainingSeconds: 0 };
    } catch {
      // Fall back to process store if Firestore REST is unavailable
    }
  }

  const mem = serverLockoutStore.get(emailHash) || { failedAttempts: 0, lockedUntil: 0 };
  return buildLockoutResponse(mem, now);
}

export async function recordLoginAttemptServer(
  emailRaw: string,
  success: boolean
): Promise<ServerLockoutStatus> {
  const cleanEmail = (emailRaw || '').trim().toLowerCase();
  if (!cleanEmail) {
    return { locked: false, failedAttempts: 0, remainingSeconds: 0 };
  }
  const emailHash = hashIdentifier(cleanEmail);
  const now = Date.now();

  const token = await getLockoutServiceToken();

  if (success) {
    serverLockoutStore.delete(emailHash);
    if (token) {
      await fetch(`${FIRESTORE_BASE}/login_lockouts/${encodeURIComponent(emailHash)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    return { locked: false, failedAttempts: 0, remainingSeconds: 0 };
  }

  let prev = serverLockoutStore.get(emailHash) || { failedAttempts: 0, lockedUntil: 0 };
  if (token) {
    try {
      const docData = await fsGet('login_lockouts', emailHash, token);
      if (docData) {
        prev = {
          failedAttempts: typeof docData.failedAttempts === 'number' ? docData.failedAttempts : 0,
          lockedUntil: typeof docData.lockedUntil === 'number' ? docData.lockedUntil : 0,
        };
      }
    } catch {
      // Keep memory record
    }
  }

  if (prev.lockedUntil > now) {
    return buildLockoutResponse(prev, now);
  }

  const baseAttempts = prev.lockedUntil > 0 && prev.lockedUntil <= now ? 0 : prev.failedAttempts;
  const nextAttempts = baseAttempts + 1;
  const lockedUntil = nextAttempts >= LOGIN_MAX_ATTEMPTS ? now + LOGIN_LOCK_DURATION_MS : 0;
  const nextRec: LockoutRecord = { failedAttempts: nextAttempts, lockedUntil };
  serverLockoutStore.set(emailHash, nextRec);

  if (token) {
    await fsCommit(
      [
        {
          update: {
            name: fsDocName('login_lockouts', emailHash),
            fields: encodeFsFields({
              failedAttempts: nextAttempts,
              lockedUntil,
            }),
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ],
      token
    ).catch(() => {});
  }

  return buildLockoutResponse(nextRec, now);
}

export async function hashPasswordForSignedInUser(
  authHeader: string | undefined,
  password: string
): Promise<{ passwordHash: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw Object.assign(new Error('Missing authorization token.'), { httpStatus: 401 });
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) {
    throw Object.assign(new Error('Empty authorization token.'), { httpStatus: 401 });
  }
  await verifyFirebaseIdToken(rawToken);
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw Object.assign(new Error('Пароль должен содержать от 8 до 128 символов.'), {
      httpStatus: 400,
    });
  }
  return { passwordHash: hashPasswordScrypt(password) };
}

export { verifySuperAdminFromAuthHeader, verifyFirebaseIdToken };
