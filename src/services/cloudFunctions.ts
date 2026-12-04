import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

export interface LockoutStatus {
  locked: boolean;
  failedAttempts: number;
  lockedUntil?: number;
  remainingSeconds: number;
}

export interface CreateCenterAndAdminPayload {
  centerName: string;
  courses: string[];
  logoUrl?: string;
  adminFullName: string;
  adminEmail: string;
  adminPhone?: string;
}

export interface CreateCenterAndAdminResult {
  centerId: string;
  adminUid: string;
  email: string;
  tempPassword: string;
}

export interface AssignCenterAdminPayload {
  centerId: string;
  fullName: string;
  email: string;
  phone?: string;
  manualUid?: string;
}

export interface AssignCenterAdminResult {
  mode: 'created' | 'linked';
  uid: string;
  email: string;
  fullName: string;
  tempPassword?: string;
}

export interface CreateCenterUserPayload {
  role: 'teacher' | 'student';
  centerId?: string;
  fullName: string;
  email?: string;
  phone?: string;
  courses?: string[];
  groupId?: string;
}

export interface CreateCenterUserResult {
  uid: string;
  email: string;
  recordId: string;
  tempPassword: string;
}

export interface ResetTempPasswordResult {
  tempPassword: string;
  email: string;
  fullName: string;
}

export interface SubmitAndGradeTestPayload {
  testId: string;
  timeSpentSeconds: number;
  answers: Array<{
    questionId: string;
    selectedIndex?: number | null;
    writtenText?: string;
  }>;
}

export interface SubmitAndGradeTestResult {
  id: string;
  autoScore: number;
  totalScore: number;
  maxScore: number;
  percentage: number;
  status: 'pending_review' | 'graded';
}

export interface GradeWrittenSubmissionPayload {
  submissionId: string;
  writtenScores: Record<string, number>;
}

export async function callCheckLoginLockout(email: string): Promise<LockoutStatus> {
  const fn = httpsCallable<{ email: string }, LockoutStatus>(functions, 'checkLoginLockout');
  const res = await fn({ email });
  return res.data;
}

export async function callRecordLoginAttempt(email: string, success: boolean): Promise<LockoutStatus> {
  const fn = httpsCallable<{ email: string; success: boolean }, LockoutStatus>(functions, 'recordLoginAttempt');
  const res = await fn({ email, success });
  return res.data;
}

export async function callCreateCenterAndAdmin(
  payload: CreateCenterAndAdminPayload
): Promise<CreateCenterAndAdminResult> {
  const fn = httpsCallable<CreateCenterAndAdminPayload, CreateCenterAndAdminResult>(
    functions,
    'createCenterAndAdmin'
  );
  const res = await fn(payload);
  return res.data;
}

export async function callAssignCenterAdmin(
  payload: AssignCenterAdminPayload
): Promise<AssignCenterAdminResult> {
  const fn = httpsCallable<AssignCenterAdminPayload, AssignCenterAdminResult>(
    functions,
    'assignCenterAdmin'
  );
  const res = await fn(payload);
  return res.data;
}

export async function callCreateCenterUser(
  payload: CreateCenterUserPayload
): Promise<CreateCenterUserResult> {
  const fn = httpsCallable<CreateCenterUserPayload, CreateCenterUserResult>(functions, 'createCenterUser');
  const res = await fn(payload);
  return res.data;
}

export async function callResetUserTempPassword(targetUid: string): Promise<ResetTempPasswordResult> {
  const fn = httpsCallable<{ targetUid: string }, ResetTempPasswordResult>(
    functions,
    'resetUserTempPassword'
  );
  const res = await fn({ targetUid });
  return res.data;
}

export async function callSubmitAndGradeTest(
  payload: SubmitAndGradeTestPayload
): Promise<SubmitAndGradeTestResult> {
  const fn = httpsCallable<SubmitAndGradeTestPayload, SubmitAndGradeTestResult>(
    functions,
    'submitAndGradeTest'
  );
  const res = await fn(payload);
  return res.data;
}

export async function callGradeWrittenSubmission(
  payload: GradeWrittenSubmissionPayload
): Promise<{ success: boolean; manualScore: number; totalScore: number; percentage: number }> {
  const fn = httpsCallable<
    GradeWrittenSubmissionPayload,
    { success: boolean; manualScore: number; totalScore: number; percentage: number }
  >(functions, 'gradeWrittenSubmission');
  const res = await fn(payload);
  return res.data;
}

export function extractCloudFunctionError(err: unknown): { code: string; message: string } {
  if (typeof err === 'object' && err !== null) {
    const e = err as { code?: unknown; message?: unknown };
    const code = typeof e.code === 'string' ? e.code : 'unknown';
    const rawMsg = typeof e.message === 'string' ? e.message : String(err);

    if (
      code === 'functions/internal' ||
      code === 'internal' ||
      /internal\s*\[0\]/i.test(rawMsg) ||
      rawMsg.trim().toLowerCase() === 'internal'
    ) {
      return {
        code,
        message: 'Серверная функция временно недоступна. Используется прямое сохранение или проверьте настройки сервера.',
      };
    }

    if (code === 'auth/email-already-in-use' || rawMsg.includes('email-already-in-use')) {
      return {
        code,
        message: 'Пользователь с таким логином или email уже существует.',
      };
    }

    if (code === 'permission-denied' || rawMsg.includes('Missing or insufficient permissions')) {
      return {
        code,
        message: 'Недостаточно прав доступа (Firestore Rules) для выполнения операции.',
      };
    }

    return {
      code,
      message: rawMsg,
    };
  }
  return { code: 'unknown', message: String(err) };
}
