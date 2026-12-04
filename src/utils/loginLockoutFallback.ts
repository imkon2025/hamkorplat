import type { LockoutStatus } from '../services/cloudFunctions';

async function postLockoutApi(url: string, body: unknown): Promise<LockoutStatus> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Lockout API error (${res.status})`);
  }
  return (await res.json()) as LockoutStatus;
}

const STORAGE_PREFIX = 'hamkor_lockout_v2_';
const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

interface FallbackLockoutRecord {
  failedAttempts: number;
  lockedUntil: number;
  cooldownUntil: number;
}

// In-memory store survives localStorage.clear() within the active SPA session
const memoryStore = new Map<string, FallbackLockoutRecord>();

async function computeEmailKey(rawIdentifier: string): Promise<string> {
  const normalized = rawIdentifier.trim().toLowerCase();
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const data = new TextEncoder().encode(normalized);
      const digest = await crypto.subtle.digest('SHA-256', data);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return `${STORAGE_PREFIX}${hex}`;
    }
  } catch {
    // Fallback deterministic FNV-1a hash below
  }
  let h1 = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    h1 ^= normalized.charCodeAt(i);
    h1 = Math.imul(h1, 16777619);
  }
  return `${STORAGE_PREFIX}${(h1 >>> 0).toString(16)}`;
}

function parseStoredRecord(raw: string | null): FallbackLockoutRecord {
  if (!raw) return { failedAttempts: 0, lockedUntil: 0, cooldownUntil: 0 };
  try {
    const parsed = JSON.parse(raw) as Partial<FallbackLockoutRecord>;
    return {
      failedAttempts: typeof parsed.failedAttempts === 'number' && Number.isFinite(parsed.failedAttempts) ? parsed.failedAttempts : 0,
      lockedUntil: typeof parsed.lockedUntil === 'number' && Number.isFinite(parsed.lockedUntil) ? parsed.lockedUntil : 0,
      cooldownUntil: typeof parsed.cooldownUntil === 'number' && Number.isFinite(parsed.cooldownUntil) ? parsed.cooldownUntil : 0,
    };
  } catch {
    return { failedAttempts: 0, lockedUntil: 0, cooldownUntil: 0 };
  }
}

function readRecord(key: string): FallbackLockoutRecord {
  const candidates: FallbackLockoutRecord[] = [];
  const mem = memoryStore.get(key);
  if (mem) candidates.push(mem);

  try {
    candidates.push(parseStoredRecord(sessionStorage.getItem(key)));
  } catch {
    // Ignore storage mode errors
  }
  try {
    candidates.push(parseStoredRecord(localStorage.getItem(key)));
  } catch {
    // Ignore storage mode errors
  }

  if (candidates.length === 0) {
    return { failedAttempts: 0, lockedUntil: 0, cooldownUntil: 0 };
  }

  return candidates.reduce<FallbackLockoutRecord>(
    (acc, cur) => ({
      failedAttempts: Math.max(acc.failedAttempts, cur.failedAttempts),
      lockedUntil: Math.max(acc.lockedUntil, cur.lockedUntil),
      cooldownUntil: Math.max(acc.cooldownUntil, cur.cooldownUntil),
    }),
    { failedAttempts: 0, lockedUntil: 0, cooldownUntil: 0 }
  );
}

function writeRecord(key: string, rec: FallbackLockoutRecord): void {
  memoryStore.set(key, rec);
  const serialized = JSON.stringify(rec);
  try {
    sessionStorage.setItem(key, serialized);
  } catch {
    // Ignore storage quota/privacy mode errors
  }
  try {
    localStorage.setItem(key, serialized);
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

function toLockoutStatus(rec: FallbackLockoutRecord, now: number): LockoutStatus {
  if (rec.lockedUntil > now) {
    return {
      locked: true,
      failedAttempts: Math.max(rec.failedAttempts, LOCKOUT_THRESHOLD),
      lockedUntil: rec.lockedUntil,
      remainingSeconds: Math.ceil((rec.lockedUntil - now) / 1000),
    };
  }
  if (rec.cooldownUntil > now) {
    return {
      locked: true,
      failedAttempts: rec.failedAttempts,
      lockedUntil: rec.cooldownUntil,
      remainingSeconds: Math.ceil((rec.cooldownUntil - now) / 1000),
    };
  }
  return {
    locked: false,
    failedAttempts: rec.lockedUntil > 0 ? 0 : rec.failedAttempts,
    remainingSeconds: 0,
  };
}

export async function checkFallbackLockout(identifier: string): Promise<LockoutStatus> {
  const key = await computeEmailKey(identifier);
  const rec = readRecord(key);
  return toLockoutStatus(rec, Date.now());
}

export async function syncFallbackLockout(identifier: string, serverStatus: LockoutStatus): Promise<void> {
  if (!identifier.trim()) return;
  const key = await computeEmailKey(identifier);
  const prev = readRecord(key);
  const now = Date.now();
  const serverLockedUntil =
    serverStatus.locked && typeof serverStatus.lockedUntil === 'number'
      ? serverStatus.lockedUntil
      : serverStatus.locked && serverStatus.remainingSeconds > 0
        ? now + serverStatus.remainingSeconds * 1000
        : 0;

  writeRecord(key, {
    failedAttempts: Math.max(prev.failedAttempts, serverStatus.failedAttempts || 0),
    lockedUntil: Math.max(prev.lockedUntil, serverLockedUntil),
    cooldownUntil: prev.cooldownUntil,
  });
}

export async function recordFallbackFailedAttempt(identifier: string): Promise<LockoutStatus> {
  const key = await computeEmailKey(identifier);
  const prev = readRecord(key);
  const now = Date.now();
  const baseAttempts = prev.lockedUntil > 0 && prev.lockedUntil <= now ? 0 : prev.failedAttempts;
  const nextAttempts = baseAttempts + 1;
  const lockedUntil = nextAttempts >= LOCKOUT_THRESHOLD ? now + LOCKOUT_DURATION_MS : 0;

  // Progressive client-side cooldown on 3rd and 4th failed attempt to slow automated retries
  let cooldownUntil = 0;
  if (lockedUntil === 0 && nextAttempts >= 3) {
    const cooldownMs = nextAttempts === 3 ? 5_000 : 15_000;
    cooldownUntil = now + cooldownMs;
  }

  const nextRec: FallbackLockoutRecord = {
    failedAttempts: nextAttempts,
    lockedUntil,
    cooldownUntil,
  };
  writeRecord(key, nextRec);

  return toLockoutStatus(nextRec, now);
}

export async function clearFallbackLockout(identifier: string): Promise<void> {
  if (!identifier.trim()) return;
  const key = await computeEmailKey(identifier);
  memoryStore.delete(key);
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

export async function checkPreLoginLockout(email: string): Promise<LockoutStatus> {
  const localStatus = await checkFallbackLockout(email);
  if (localStatus.locked) {
    return localStatus;
  }

  try {
    const serverStatus = await postLockoutApi('/api/auth/lockout-check', { email });
    if (serverStatus.locked || serverStatus.failedAttempts > 0) {
      await syncFallbackLockout(email, serverStatus);
    }
    return serverStatus;
  } catch {
    return checkFallbackLockout(email);
  }
}

export async function recordAuthFailureWithLockout(params: {
  email?: string;
  secondaryKey?: string;
}): Promise<LockoutStatus> {
  const cleanEmail = (params.email || '').trim().toLowerCase();
  const primaryId = cleanEmail || params.secondaryKey || 'unknown_auth_actor';

  const localResult = await recordFallbackFailedAttempt(primaryId);
  if (params.secondaryKey && params.secondaryKey !== primaryId) {
    await recordFallbackFailedAttempt(params.secondaryKey);
  }

  if (!cleanEmail || !cleanEmail.includes('@')) {
    return localResult;
  }

  try {
    const serverRes = await postLockoutApi('/api/auth/lockout-record', {
      email: cleanEmail,
      success: false,
    });
    await syncFallbackLockout(cleanEmail, serverRes);
    return {
      locked: serverRes.locked || localResult.locked,
      failedAttempts: Math.max(serverRes.failedAttempts, localResult.failedAttempts),
      lockedUntil: Math.max(serverRes.lockedUntil || 0, localResult.lockedUntil || 0) || undefined,
      remainingSeconds: Math.max(serverRes.remainingSeconds, localResult.remainingSeconds),
    };
  } catch {
    return localResult;
  }
}

export async function recordAuthSuccessWithLockout(
  email: string,
  secondaryKey?: string
): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (cleanEmail) {
    await clearFallbackLockout(cleanEmail);
  }
  if (secondaryKey && secondaryKey !== cleanEmail) {
    await clearFallbackLockout(secondaryKey);
  }
  if (cleanEmail && cleanEmail.includes('@')) {
    try {
      await postLockoutApi('/api/auth/lockout-record', {
        email: cleanEmail,
        success: true,
      });
    } catch {
      // Non-blocking fallback
    }
  }
}
