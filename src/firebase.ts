import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import {
  doc,
  Firestore,
  getDocFromServer,
  getFirestore,
} from 'firebase/firestore';
import { getFunctions } from 'firebase/functions';
import firebaseConfig from '../firebase-applet-config.json';
import type { Center, DedicatedDbPublicConfig } from './types';

const app = getApps().find((a) => a.name === '[DEFAULT]') ?? initializeApp(firebaseConfig);

// CRITICAL: pass firestoreDatabaseId from firebase-applet-config.json
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const functions = getFunctions(app, 'us-central1');
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Secondary app instance so admins/super_admins can provision Auth accounts without losing their own session
const secondaryApp =
  getApps().find((a) => a.name === 'SecondaryAuthApp') ??
  initializeApp(firebaseConfig, 'SecondaryAuthApp');
const secondaryAuth = getAuth(secondaryApp);

// Cache for per-center dedicated Firestore instances
const dedicatedDbCache = new Map<string, Firestore>();
const dedicatedAppCache = new Map<string, FirebaseApp>();

export function getCenterDb(center?: Center | null): Firestore {
  if (!center || center.storageMode !== 'dedicated' || !center.dedicatedConfig) {
    return db;
  }
  const cfg = center.dedicatedConfig;
  const projectId = (cfg.projectId || '').trim();
  const databaseId = (cfg.firestoreDatabaseId || '(default)').trim() || '(default)';
  if (!projectId) {
    return db;
  }

  // Same project + same database -> reuse default db
  if (
    projectId === firebaseConfig.projectId &&
    databaseId === firebaseConfig.firestoreDatabaseId
  ) {
    return db;
  }

  // Same project + separate named Firestore database -> reuse default authenticated app session!
  if (projectId === firebaseConfig.projectId) {
    const cacheKey = `${projectId}::${databaseId}`;
    const existing = dedicatedDbCache.get(cacheKey);
    if (existing) return existing;
    const sameProjectDb = getFirestore(app, databaseId);
    dedicatedDbCache.set(cacheKey, sameProjectDb);
    return sameProjectDb;
  }

  // External Firebase project
  const cacheKey = `${center.id}::${projectId}::${databaseId}::${cfg.apiKey}`;
  const existing = dedicatedDbCache.get(cacheKey);
  if (existing) return existing;

  const appName = `center_db_${center.id}_${projectId}`.slice(0, 80);
  let targetApp =
    dedicatedAppCache.get(appName) ??
    getApps().find((a) => a.name === appName);

  if (!targetApp) {
    const appConfig: DedicatedDbPublicConfig = {
      apiKey: cfg.apiKey,
      projectId,
      firestoreDatabaseId: databaseId,
      authDomain: cfg.authDomain || `${projectId}.firebaseapp.com`,
      ...(cfg.appId ? { appId: cfg.appId } : {}),
      ...(cfg.storageBucket ? { storageBucket: cfg.storageBucket } : {}),
      ...(cfg.messagingSenderId ? { messagingSenderId: cfg.messagingSenderId } : {}),
    };
    targetApp = initializeApp(appConfig, appName);
    dedicatedAppCache.set(appName, targetApp);
  }

  const targetDb =
    databaseId === '(default)'
      ? getFirestore(targetApp)
      : getFirestore(targetApp, databaseId);
  dedicatedDbCache.set(cacheKey, targetDb);
  return targetDb;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

export function normalizeAuthIdentifier(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, '');
  if (!cleaned) return '';
  if (cleaned.includes('@')) return cleaned;
  const safeLocal = cleaned.replace(/[^a-z0-9._-]+/g, '') || 'user';
  return `${safeLocal}@hamkor.tj`;
}

export function generateStrongPassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%';
  const all = upper + lower + digits + symbols;
  const bytes = new Uint8Array(Math.max(12, length));
  crypto.getRandomValues(bytes);

  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];
  for (let i = chars.length; i < bytes.length; i++) {
    chars.push(all[bytes[i] % all.length]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

export function formatFirebaseErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    const msg = err.message || '';

    if (code === 'auth/email-already-in-use' || msg.includes('email-already-in-use')) {
      return 'Пользователь с таким логином или email уже существует.';
    }
    if (code === 'auth/invalid-email' || msg.includes('invalid-email')) {
      return 'Некорректный формат логина или email.';
    }
    if (code === 'auth/weak-password' || msg.includes('weak-password')) {
      return 'Слишком слабый пароль (минимум 8 символов).';
    }
    if (code === 'auth/operation-not-allowed' || msg.includes('operation-not-allowed')) {
      return 'Вход по логину и паролю отключён в настройках Firebase Authentication.';
    }
    if (code === 'auth/network-request-failed') {
      return 'Ошибка сети при обращении к Firebase. Проверьте подключение.';
    }
    if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
      return 'Недостаточно прав (Firestore Rules) для выполнения операции.';
    }
    if (code === 'not-found' || msg.includes('NOT_FOUND')) {
      return 'Запрошенная запись или база данных не найдена.';
    }
    if (code === 'unavailable' || msg.includes('offline')) {
      return 'База данных временно недоступна. Попробуйте повторить попытку.';
    }
    if (/internal\s*\[0\]/i.test(msg) || code === 'functions/internal') {
      return 'Серверная функция недоступна. Повторите попытку или проверьте настройки сервера.';
    }
    return msg || 'Неизвестная ошибка операции.';
  }
  return String(err || 'Неизвестная ошибка операции.');
}

export async function createSecondaryAuthUser(
  email: string,
  password: string,
  options?: { allowExistingSignIn?: boolean; keepSignedInForRollback?: boolean }
): Promise<{
  uid: string | null;
  errorCode?: string;
  errorMessage?: string;
  alreadyExisted?: boolean;
  rollbackAuthUser?: () => Promise<void>;
  signOutSecondary?: () => Promise<void>;
}> {
  const normalizedEmail = normalizeAuthIdentifier(email);
  const allowExistingSignIn = options?.allowExistingSignIn === true;
  const keepSignedInForRollback = options?.keepSignedInForRollback === true;

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, normalizedEmail, password);
    const createdUser = cred.user;
    const uid = createdUser.uid;

    const rollbackAuthUser = async () => {
      try {
        await deleteUser(createdUser);
      } catch {
        // Ignore if already signed out or deleted
      } finally {
        await firebaseSignOut(secondaryAuth).catch(() => {});
      }
    };

    const signOutSecondary = async () => {
      await firebaseSignOut(secondaryAuth).catch(() => {});
    };

    if (!keepSignedInForRollback) {
      await signOutSecondary();
    }

    return { uid, rollbackAuthUser, signOutSecondary };
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code: unknown }).code)
        : 'unknown';

    if (allowExistingSignIn && code === 'auth/email-already-in-use' && password) {
      try {
        const signInCred = await signInWithEmailAndPassword(secondaryAuth, normalizedEmail, password);
        const existingUid = signInCred.user.uid;
        await firebaseSignOut(secondaryAuth).catch(() => {});
        return { uid: existingUid, alreadyExisted: true };
      } catch {
        return {
          uid: null,
          errorCode: 'auth/email-already-in-use',
          errorMessage: formatFirebaseErrorMessage(err),
          alreadyExisted: true,
        };
      }
    }

    return {
      uid: null,
      errorCode: code,
      errorMessage: formatFirebaseErrorMessage(err),
      alreadyExisted: code === 'auth/email-already-in-use',
    };
  }
}

export function generateInviteCode(prefix = 'CA'): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < bytes.length; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return `${prefix}_${code}`;
}

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;
export const BOOTSTRAP_SUPER_ADMIN_EMAIL = 'barotzodachat@gmail.com';

export function sanitizeId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}
