import {
  deleteDoc,
  doc,
  Firestore,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  createSecondaryAuthUser,
  db,
  formatFirebaseErrorMessage,
  generateStrongPassword,
  getCenterDb,
  normalizeAuthIdentifier,
} from '../firebase';
import type {
  Center,
  DedicatedDbPublicConfig,
  Group,
  StorageMode,
  UserAccount,
} from '../types';
import { logAuditEvent } from '../utils/auditLog';

const CYRILLIC_MAP: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', ғ: 'gh', д: 'd', е: 'e', ё: 'yo',
  ж: 'zh', з: 'z', и: 'i', ӣ: 'i', й: 'y', к: 'k', қ: 'q', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u',
  ӯ: 'u', ф: 'f', х: 'kh', ҳ: 'h', ц: 'ts', ч: 'ch', ҷ: 'j', ш: 'sh',
  щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function transliterate(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .split('')
    .map((ch) => CYRILLIC_MAP[ch] ?? ch)
    .join('');
}

function slugifyId(input: string, fallback = 'center', maxLen = 40): string {
  const cleaned = transliterate(input)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen);
  return cleaned || fallback;
}

function slugifyDomainLabel(input: string): string {
  const cleaned = transliterate(input)
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 28);
  return cleaned || 'center';
}

function buildAutoLoginLocalPart(fullName: string): string {
  const parts = transliterate(fullName)
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'user';
  if (parts.length === 1) return parts[0].slice(0, 24);
  return `${parts[0].slice(0, 14)}.${parts[1].slice(0, 14)}`;
}

function randomHex(len = 6): string {
  const bytes = new Uint8Array(Math.ceil(len / 2));
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, len);
}

async function getCallerIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Требуется авторизация. Войдите в систему снова.');
  }
  return user.getIdToken();
}

async function postAuthedJson<T>(url: string, body: unknown): Promise<T> {
  const idToken = await getCallerIdToken();
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  let parsed: { error?: string } & T = {} as { error?: string } & T;
  try {
    parsed = (await res.json()) as { error?: string } & T;
  } catch {
    // Non-JSON response
  }
  if (!res.ok) {
    const msg = parsed?.error || `Ошибка сервера (${res.status})`;
    throw Object.assign(new Error(msg), { httpStatus: res.status, data: parsed });
  }
  return parsed;
}

export interface DedicatedDbConnectionInput {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
  authDomain?: string;
  appId?: string;
  serviceAccountJson?: string;
}

export async function testDedicatedDbConnection(
  input: DedicatedDbConnectionInput
): Promise<{ ok: true; latencyMs: number; databaseId: string }> {
  return postAuthedJson('/api/centers/test-db', input);
}

export async function activateCenterWithCode(
  centerId: string,
  code: string
): Promise<{ ok: true; activatedAt: string }> {
  return postAuthedJson('/api/centers/activate', { centerId, code });
}

export async function regenerateCenterActivationCode(
  centerId: string
): Promise<{ activationCode: string; activationExpiresAtIso: string }> {
  return postAuthedJson('/api/centers/regenerate-code', { centerId });
}

export async function connectCenterDedicatedDb(
  centerId: string,
  dedicatedConfig: DedicatedDbConnectionInput
): Promise<{ ok: true; latencyMs: number; hasDedicatedSecrets: boolean }> {
  return postAuthedJson('/api/centers/connect-dedicated-db', {
    centerId,
    dedicatedConfig,
  });
}

export async function hashUserPassword(password: string): Promise<string> {
  const res = await postAuthedJson<{ passwordHash: string }>('/api/users/hash-password', {
    password,
  });
  return res.passwordHash;
}

export async function changeUserPasswordBySuperAdmin(params: {
  targetUid: string;
  newPassword: string;
  mustChangePassword?: boolean;
}): Promise<{
  ok: boolean;
  authUpdated: boolean;
  email: string;
  fullName: string;
  mustChangePassword: boolean;
  tempPassword?: string;
}> {
  return postAuthedJson('/api/users/change-password', params);
}

export async function resetUserPasswordByCenterAdmin(targetUid: string): Promise<{
  ok: boolean;
  authUpdated: boolean;
  email: string;
  fullName: string;
  mustChangePassword: boolean;
  tempPassword?: string;
}> {
  return postAuthedJson('/api/users/change-password', {
    targetUid,
    mustChangePassword: true,
  });
}

export interface CreateCenterWizardPayload {
  actor: Pick<UserAccount, 'uid' | 'fullName' | 'role'>;
  centerName: string;
  courses: string[];
  logoUrl?: string;
  adminFullName: string;
  adminLoginOrEmail: string;
  adminPhone?: string;
  adminPassword: string;
  mustChangePassword?: boolean;
  storageMode: StorageMode;
  dedicatedConfig?: DedicatedDbConnectionInput | null;
}

export interface CreateCenterWizardResult {
  centerId: string;
  adminUid: string;
  email: string;
  adminPassword: string;
  activationCode: string;
  activationExpiresAtIso: string;
  storageMode: StorageMode;
}

export async function createCenterAndAdminDirect(
  payload: CreateCenterWizardPayload
): Promise<CreateCenterWizardResult> {
  const cleanName = payload.centerName.trim().slice(0, 120);
  const cleanAdminName = payload.adminFullName.trim().slice(0, 120);
  const adminEmail = normalizeAuthIdentifier(payload.adminLoginOrEmail).slice(0, 150);
  const adminPhone = (payload.adminPhone || '').trim().slice(0, 40);
  const adminPassword = payload.adminPassword.trim();
  const courses = payload.courses.map((c) => c.trim()).filter(Boolean).slice(0, 20);

  if (cleanName.length < 2) {
    throw new Error('Название центра должно содержать не менее 2 символов.');
  }
  if (courses.length === 0) {
    throw new Error('Укажите хотя бы один курс.');
  }
  if (cleanAdminName.length < 2) {
    throw new Error('Введите полное имя администратора.');
  }
  if (!adminEmail || !adminEmail.includes('@')) {
    throw new Error('Введите корректный логин или email администратора.');
  }
  if (adminPassword.length < 8) {
    throw new Error('Пароль администратора должен содержать не менее 8 символов.');
  }

  let publicDedicatedConfig: DedicatedDbPublicConfig | null = null;
  if (payload.storageMode === 'dedicated') {
    if (!payload.dedicatedConfig || !payload.dedicatedConfig.projectId.trim()) {
      throw new Error('Укажите настройки подключения к отдельной базе данных.');
    }
    const testResult = await testDedicatedDbConnection(payload.dedicatedConfig);
    publicDedicatedConfig = {
      projectId: payload.dedicatedConfig.projectId.trim(),
      apiKey: payload.dedicatedConfig.apiKey.trim(),
      firestoreDatabaseId: testResult.databaseId,
      authDomain:
        (payload.dedicatedConfig.authDomain || '').trim() ||
        `${payload.dedicatedConfig.projectId.trim()}.firebaseapp.com`,
      ...(payload.dedicatedConfig.appId?.trim()
        ? { appId: payload.dedicatedConfig.appId.trim() }
        : {}),
    };
  }

  const baseId = slugifyId(cleanName, 'center', 40);
  const centerId = `${baseId}_${randomHex(4)}`;

  // 1. Prepare security material (scrypt hash, H-XXXX activation code, HMAC, optional AES-256-GCM DB secrets)
  const security = await postAuthedJson<{
    activationCode: string;
    activationCodeHash: string;
    activationCodeSalt: string;
    activationUnlockDigest: string;
    activationExpiresAtMs: number;
    activationExpiresAtIso: string;
    passwordHash: string;
    hasDedicatedSecrets: boolean;
  }>('/api/centers/prepare-security', {
    centerId,
    adminPassword,
    ...(payload.storageMode === 'dedicated' && payload.dedicatedConfig?.serviceAccountJson
      ? { dedicatedServiceAccountJson: payload.dedicatedConfig.serviceAccountJson }
      : {}),
  });

  // 2. Create Center Admin Firebase Auth account (reject duplicate emails cleanly)
  const authRes = await createSecondaryAuthUser(adminEmail, adminPassword, {
    allowExistingSignIn: false,
    keepSignedInForRollback: true,
  });

  if (!authRes.uid) {
    throw new Error(
      authRes.errorMessage || 'Не удалось создать учётную запись администратора.'
    );
  }

  const adminUid = authRes.uid;
  let centerCreated = false;

  try {
    // 3. Create Center doc FIRST (users/{uid} create rule checks centerExists(centerId))
    const trialEndsAt = Timestamp.fromMillis(Date.now() + 14 * 24 * 60 * 60 * 1000);
    const centerPayload: Record<string, unknown> = {
      id: centerId,
      name: cleanName,
      courses,
      isActive: true,
      adminEmail,
      ...(payload.logoUrl ? { logoUrl: payload.logoUrl } : {}),
      plan: 'trial',
      subscriptionStatus: 'trial',
      paymentStatus: 'trial',
      monthlyPrice: 0,
      trialEndsAt,
      storageMode: payload.storageMode,
      ...(publicDedicatedConfig ? { dedicatedConfig: publicDedicatedConfig } : {}),
      hasDedicatedSecrets: security.hasDedicatedSecrets,
      activationStatus: 'pending',
      activationCodeHash: security.activationCodeHash,
      activationCodeSalt: security.activationCodeSalt,
      activationUnlockDigest: security.activationUnlockDigest,
      activationAttempts: 0,
      activationLockedUntil: null,
      activationExpiresAt: Timestamp.fromMillis(security.activationExpiresAtMs),
      archived: false,
      createdBy: payload.actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'centers', centerId), centerPayload);
    centerCreated = true;

    // 4. Create Center Admin UserAccount doc in shared db
    await setDoc(doc(db, 'users', adminUid), {
      uid: adminUid,
      email: adminEmail,
      fullName: cleanAdminName,
      phone: adminPhone,
      role: 'admin',
      centerId,
      isActive: true,
      mustChangePassword: payload.mustChangePassword === true,
      passwordHash: security.passwordHash,
      language: 'tj',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await authRes.signOutSecondary?.();

    await logAuditEvent({
      actor: payload.actor,
      centerId,
      action: 'create_center',
      entityType: 'center',
      entityId: centerId,
      entityName: cleanName,
      details: `Admin: ${adminEmail}, storageMode: ${payload.storageMode}`,
    });

    return {
      centerId,
      adminUid,
      email: adminEmail,
      adminPassword,
      activationCode: security.activationCode,
      activationExpiresAtIso: security.activationExpiresAtIso,
      storageMode: payload.storageMode,
    };
  } catch (err) {
    // Atomic cleanup on failure so no zombie center or Auth user remains
    if (centerCreated) {
      await deleteDoc(doc(db, 'centers', centerId)).catch(() => {});
    }
    await authRes.rollbackAuthUser?.();
    throw new Error(formatFirebaseErrorMessage(err));
  }
}

export async function assignCenterAdminDirect(params: {
  actor: Pick<UserAccount, 'uid' | 'fullName' | 'role'>;
  center: Center;
  fullName: string;
  loginOrEmail: string;
  phone?: string;
  manualUid?: string;
  password?: string;
}): Promise<{
  mode: 'created' | 'linked';
  uid: string;
  email: string;
  fullName: string;
  tempPassword?: string;
}> {
  const fullName = params.fullName.trim().slice(0, 120);
  const email = normalizeAuthIdentifier(params.loginOrEmail).slice(0, 150);
  const phone = (params.phone || '').trim().slice(0, 40);
  const manualUid = (params.manualUid || '').trim();

  if (fullName.length < 2) {
    throw new Error('Введите полное имя администратора.');
  }
  if (!email || !email.includes('@')) {
    throw new Error('Введите корректный логин или email.');
  }

  if (manualUid) {
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(manualUid)) {
      throw new Error('Некорректный формат Firebase UID.');
    }
    const existingSnap = await getDoc(doc(db, 'users', manualUid));
    if (existingSnap.exists()) {
      const existing = existingSnap.data() as UserAccount;
      if (existing.role === 'super_admin') {
        throw new Error('Нельзя переназначить учётную запись Super Admin.');
      }
      if (existing.centerId !== params.center.id) {
        throw new Error('Этот UID уже привязан к другому учебному центру.');
      }
    }
    await setDoc(
      doc(db, 'users', manualUid),
      {
        uid: manualUid,
        email,
        fullName,
        phone,
        role: 'admin',
        centerId: params.center.id,
        isActive: true,
        mustChangePassword: false,
        language: 'tj',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await logAuditEvent({
      actor: params.actor,
      centerId: params.center.id,
      action: 'create_user',
      entityType: 'user',
      entityId: manualUid,
      entityName: fullName,
      details: `Linked admin ${email}`,
    });
    return { mode: 'linked', uid: manualUid, email, fullName };
  }

  const chosenPassword = (params.password || '').trim() || generateStrongPassword(12);
  if (chosenPassword.length < 8) {
    throw new Error('Пароль должен содержать не менее 8 символов.');
  }
  const passwordHash = await hashUserPassword(chosenPassword);

  const authRes = await createSecondaryAuthUser(email, chosenPassword, {
    allowExistingSignIn: false,
    keepSignedInForRollback: true,
  });

  if (!authRes.uid) {
    throw new Error(authRes.errorMessage || 'Не удалось создать учётную запись.');
  }

  const uid = authRes.uid;
  try {
    await setDoc(doc(db, 'users', uid), {
      uid,
      email,
      fullName,
      phone,
      role: 'admin',
      centerId: params.center.id,
      isActive: true,
      mustChangePassword: true,
      passwordHash,
      language: 'tj',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await authRes.signOutSecondary?.();

    await logAuditEvent({
      actor: params.actor,
      centerId: params.center.id,
      action: 'create_user',
      entityType: 'user',
      entityId: uid,
      entityName: fullName,
      details: `Created admin ${email}`,
    });

    return {
      mode: 'created',
      uid,
      email,
      fullName,
      tempPassword: chosenPassword,
    };
  } catch (err) {
    await authRes.rollbackAuthUser?.();
    throw new Error(formatFirebaseErrorMessage(err));
  }
}

export interface CreateCenterUserDirectPayload {
  actor: Pick<UserAccount, 'uid' | 'fullName' | 'role'>;
  center: Center;
  role: 'teacher' | 'student';
  fullName: string;
  emailOrLogin?: string;
  phone?: string;
  password?: string;
  courses?: string[];
  group?: Group;
}

export interface CreateCenterUserDirectResult {
  uid: string;
  email: string;
  recordId: string;
  tempPassword: string;
}

export async function createCenterUserDirect(
  payload: CreateCenterUserDirectPayload
): Promise<CreateCenterUserDirectResult> {
  const fullName = payload.fullName.trim().slice(0, 120);
  const phone = (payload.phone || '').trim().slice(0, 40);

  if (fullName.length < 2) {
    throw new Error('Введите полное имя (минимум 2 символа).');
  }

  if (payload.role === 'teacher') {
    if (!payload.courses || payload.courses.length === 0) {
      throw new Error('Выберите хотя бы один курс для преподавателя.');
    }
  } else {
    if (!payload.group) {
      throw new Error('Выберите учебную группу для студента.');
    }
    if (!payload.group.teacherUid) {
      throw new Error('У выбранной группы не назначен преподаватель.');
    }
  }

  let resolvedEmail = (payload.emailOrLogin || '').trim();
  if (resolvedEmail) {
    resolvedEmail = normalizeAuthIdentifier(resolvedEmail).slice(0, 150);
  } else {
    const domainLabel = slugifyDomainLabel(payload.center.name || payload.center.id);
    const localPart = buildAutoLoginLocalPart(fullName);
    resolvedEmail = `${localPart}_${randomHex(4)}@${domainLabel}.hamkor.tj`;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedEmail)) {
    throw new Error('Некорректный формат логина или email.');
  }

  const chosenPassword = (payload.password || '').trim() || generateStrongPassword(12);
  if (chosenPassword.length < 8) {
    throw new Error('Пароль должен содержать не менее 8 символов.');
  }

  const passwordHash = await hashUserPassword(chosenPassword);
  const authRes = await createSecondaryAuthUser(resolvedEmail, chosenPassword, {
    allowExistingSignIn: false,
    keepSignedInForRollback: true,
  });

  if (!authRes.uid) {
    throw new Error(authRes.errorMessage || 'Не удалось создать учётную запись пользователя.');
  }

  const uid = authRes.uid;
  const recordId = `${payload.role}_${Date.now()}_${randomHex(4)}`;
  const targetDb: Firestore = getCenterDb(payload.center);
  const usesSameDb = targetDb === db;

  let userDocCreated = false;

  try {
    const userPayload = {
      uid,
      email: resolvedEmail,
      fullName,
      phone,
      role: payload.role,
      centerId: payload.center.id,
      isActive: true,
      mustChangePassword: true,
      passwordHash,
      language: 'tj',
      linkedRecordId: recordId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const recordPayload =
      payload.role === 'teacher'
        ? {
            id: recordId,
            centerId: payload.center.id,
            uid,
            fullName,
            email: resolvedEmail,
            phone,
            courses: payload.courses!.slice(0, 10),
            isActive: true,
            archived: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }
        : {
            id: recordId,
            centerId: payload.center.id,
            uid,
            fullName,
            email: resolvedEmail,
            phone,
            groupId: payload.group!.id,
            groupName: payload.group!.name,
            course: payload.group!.course,
            teacherUid: payload.group!.teacherUid,
            isActive: true,
            archived: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };

    const recordCollection = payload.role === 'teacher' ? 'teachers' : 'students';

    if (usesSameDb) {
      const batch = writeBatch(db);
      batch.set(doc(db, 'users', uid), userPayload);
      batch.set(doc(db, recordCollection, recordId), recordPayload);
      await batch.commit();
      userDocCreated = true;
    } else {
      await setDoc(doc(db, 'users', uid), userPayload);
      userDocCreated = true;
      await setDoc(doc(targetDb, recordCollection, recordId), recordPayload);
    }

    await authRes.signOutSecondary?.();

    await logAuditEvent({
      actor: payload.actor,
      centerId: payload.center.id,
      action: 'create_user',
      entityType: payload.role,
      entityId: recordId,
      entityName: fullName,
      details: `${resolvedEmail} (${payload.center.storageMode || 'shared'})`,
      targetDb,
    });

    return {
      uid,
      email: resolvedEmail,
      recordId,
      tempPassword: chosenPassword,
    };
  } catch (err) {
    if (userDocCreated && !usesSameDb) {
      await deleteDoc(doc(db, 'users', uid)).catch(() => {});
    }
    await authRes.rollbackAuthUser?.();
    throw new Error(formatFirebaseErrorMessage(err));
  }
}
