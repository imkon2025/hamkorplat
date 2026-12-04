import type { AppLanguage } from './i18n/types';

export type { AppLanguage };

export type UserRole = 'super_admin' | 'admin' | 'teacher' | 'student';

export type CourseName = 'English' | 'Chinese' | 'Korean' | 'German' | 'TOEFL' | string;

export const DEFAULT_COURSES: string[] = [
  'English',
  'Chinese',
  'Korean',
  'German',
  'TOEFL',
];

export const ROLE_LABELS_TG: Record<UserRole, string> = {
  super_admin: 'Роҳбари кулл',
  admin: 'Админи марказ',
  teacher: 'Омӯзгор',
  student: 'Донишҷӯ',
};

export const ATTENDANCE_LABELS_TG: Record<'present' | 'absent' | 'late', string> = {
  present: 'Ҳозир',
  absent: 'Ғоиб',
  late: 'Дермонда',
};

export const BLUEPRINT_LIMITS = {
  NAME_MAX: 120,
  EMAIL_MAX: 150,
  PHONE_MAX: 40,
  SCHEDULE_MAX: 100,
  TITLE_MAX: 160,
  DESCRIPTION_MAX: 400,
  NOTE_MAX: 300,
  COURSES_MAX: 20,
  TEACHER_COURSES_MAX: 10,
  QUESTIONS_MAX: 30,
  DUE_DATE_MAX: 32,
  LOGO_URL_MAX: 300000,
} as const;

export type SubscriptionPlan = 'trial' | 'basic' | 'pro' | 'enterprise';
export type SubscriptionStatus =
  | 'trial'
  | 'active'
  | 'expiring'
  | 'expired'
  | 'unpaid'
  | 'cancelled'
  | 'blocked';
export type PaymentStatus = 'paid' | 'pending' | 'overdue' | 'trial';

export const PLAN_MONTHLY_PRICES: Record<SubscriptionPlan, number> = {
  trial: 0,
  basic: 290,
  pro: 590,
  enterprise: 1190,
};

export type StorageMode = 'shared' | 'dedicated';
export type ActivationStatus = 'pending' | 'active';

export interface DedicatedDbPublicConfig {
  apiKey: string;
  authDomain?: string;
  projectId: string;
  appId?: string;
  firestoreDatabaseId: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

export interface Center {
  id: string;
  name: string;
  courses: string[];
  isActive: boolean;
  adminEmail?: string;
  logoUrl?: string;
  plan?: SubscriptionPlan;
  previousPlan?: SubscriptionPlan;
  subscriptionStatus?: SubscriptionStatus;
  subscriptionExpiresAt?: unknown;
  trialEndsAt?: unknown;
  monthlyPrice?: number;
  paymentStatus?: PaymentStatus;
  lastActivityAt?: unknown;
  blockedReason?: string;
  storageMode?: StorageMode;
  dedicatedConfig?: DedicatedDbPublicConfig | null;
  hasDedicatedSecrets?: boolean;
  activationStatus?: ActivationStatus;
  activationCodeHash?: string;
  activationCodeSalt?: string;
  activationUnlockDigest?: string;
  activationProof?: string;
  activatedAt?: unknown;
  activationAttempts?: number;
  activationLockedUntil?: number | null;
  activationExpiresAt?: unknown;
  archived?: boolean;
  deletedAt?: unknown;
  deletedBy?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserAccount {
  uid: string;
  email: string;
  fullName: string;
  phone?: string;
  role: UserRole;
  centerId: string;
  isActive: boolean;
  mustChangePassword: boolean;
  passwordHash?: string;
  language?: AppLanguage;
  mfaEnabled?: boolean;
  linkedRecordId?: string;
  inviteCode?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuthInvite {
  inviteCode: string;
  centerId: string;
  centerName: string;
  role: 'admin' | 'teacher' | 'student';
  fullName: string;
  targetEmail: string;
  linkedRecordId?: string;
  used: boolean;
  claimedByUid?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Teacher {
  id: string;
  centerId: string;
  uid: string;
  fullName: string;
  email: string;
  phone: string;
  courses: string[];
  isActive: boolean;
  archived?: boolean;
  deletedAt?: unknown;
  deletedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Group {
  id: string;
  centerId: string;
  name: string;
  course: string;
  teacherId: string;
  teacherUid: string;
  teacherName: string;
  schedule: string;
  isActive: boolean;
  archived?: boolean;
  deletedAt?: unknown;
  deletedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Student {
  id: string;
  centerId: string;
  uid: string;
  fullName: string;
  email: string;
  phone: string;
  groupId: string;
  groupName: string;
  course: string;
  teacherUid: string;
  isActive: boolean;
  archived?: boolean;
  deletedAt?: unknown;
  deletedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface JournalEntry {
  id: string;
  centerId: string;
  groupId: string;
  teacherUid: string;
  studentId: string;
  studentUid: string;
  studentName: string;
  date: string;
  attendance: 'present' | 'absent' | 'late';
  grade?: number | null;
  note?: string;
  archived?: boolean;
  deletedAt?: unknown;
  deletedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AttendanceStatus = 'present' | 'absent' | 'late';

export interface AttendanceRecord {
  id: string;
  centerId: string;
  groupId: string;
  studentId: string;
  studentUid: string;
  studentName: string;
  date: string;
  status: AttendanceStatus;
  teacherId: string;
  archived?: boolean;
  deletedAt?: unknown;
  deletedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GradeRecord {
  id: string;
  centerId: string;
  groupId: string;
  studentId: string;
  studentUid: string;
  studentName: string;
  date: string;
  score: number;
  comment: string;
  teacherId: string;
  archived?: boolean;
  deletedAt?: unknown;
  deletedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TestQuestion {
  id: string;
  type: 'mcq' | 'written';
  prompt: string;
  options?: string[];
  points: number;
}

export type TestStatus = 'draft' | 'published' | 'unpublished';

export interface WeeklyTest {
  id: string;
  centerId: string;
  course: string;
  groupId: string;
  title: string;
  description?: string;
  durationMinutes: number;
  teacherUid: string;
  teacherName: string;
  isPublished: boolean;
  status?: TestStatus;
  publishedAt?: unknown;
  dueDate?: string;
  questions: TestQuestion[];
  archived?: boolean;
  deletedAt?: unknown;
  deletedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AnswerKeyItem {
  questionId: string;
  type: 'mcq' | 'written';
  correctIndex?: number;
  sampleAnswer?: string;
  explanation?: string;
}

export interface TestAnswerKey {
  testId: string;
  centerId: string;
  teacherUid: string;
  answers: AnswerKeyItem[];
  archived?: boolean;
  deletedAt?: unknown;
  deletedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SubmissionAnswerItem {
  questionId: string;
  selectedIndex?: number | null;
  writtenText?: string;
  isCorrect?: boolean | null;
  pointsAwarded?: number;
  correctIndex?: number | null;
  correctAnswerText?: string;
  sampleAnswer?: string;
}

export interface TestSubmission {
  id: string;
  centerId: string;
  testId: string;
  testTitle: string;
  course: string;
  groupId: string;
  studentId: string;
  studentUid: string;
  studentName: string;
  teacherUid: string;
  answers: SubmissionAnswerItem[];
  autoScore: number;
  manualScore: number;
  totalScore: number;
  maxScore: number;
  percentage: number;
  timeSpentSeconds?: number;
  status: 'pending_review' | 'graded';
  archived?: boolean;
  deletedAt?: unknown;
  deletedBy?: string;
  submittedAt?: unknown;
  gradedAt?: unknown;
}

export type AuditAction =
  | 'archive'
  | 'restore'
  | 'delete'
  | 'create_user'
  | 'reset_password'
  | 'change_password'
  | 'create_center'
  | 'activate_center'
  | 'regenerate_activation_code'
  | 'connect_dedicated_db'
  | 'toggle_center'
  | 'change_plan'
  | 'extend_subscription'
  | 'send_notification'
  | 'block_center'
  | 'unblock_center'
  | 'super_ai_action';

export type AuditEntityType =
  | 'center'
  | 'student'
  | 'teacher'
  | 'group'
  | 'test'
  | 'question'
  | 'journal'
  | 'user'
  | 'subscription'
  | 'notification'
  | 'report';

export interface AuditLogEntry {
  id: string;
  centerId: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  entityName: string;
  details?: string;
  createdAt?: unknown;
}

export interface SubscriptionPayment {
  id: string;
  centerId: string;
  centerName: string;
  plan: SubscriptionPlan;
  previousPlan?: SubscriptionPlan | null;
  amount: number;
  currency: string;
  status: 'paid' | 'pending' | 'overdue' | 'refunded';
  kind: 'payment' | 'invoice' | 'renewal' | 'upgrade';
  paidAt?: unknown;
  dueDate?: unknown;
  note?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CenterNotification {
  id: string;
  centerId: string;
  centerName: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'critical';
  readByAdmin: boolean;
  createdByUid: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type SuperAiAllowedActionType =
  | 'change_plan'
  | 'extend_subscription'
  | 'change_status'
  | 'create_notification'
  | 'block_center'
  | 'unblock_center'
  | 'export_report';

export interface SuperAiStatCard {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'positive' | 'warning' | 'danger';
}

export interface SuperAiChartSeries {
  title: string;
  type: 'bar' | 'line';
  unit?: string;
  items: Array<{
    label: string;
    value: number;
    secondaryValue?: number;
  }>;
  primaryLabel?: string;
  secondaryLabel?: string;
}

export interface SuperAiTableData {
  title: string;
  columns: string[];
  rows: string[][];
}

export interface SuperAiAlertItem {
  severity: 'info' | 'warning' | 'critical';
  title: string;
  description: string;
}

export interface SuperAiPendingAction {
  actionType: Exclude<SuperAiAllowedActionType, 'export_report'>;
  centerId: string;
  centerName: string;
  actionTitle: string;
  changes: Array<{
    field: string;
    from: string;
    to: string;
  }>;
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
}

export interface SuperAiStructuredPayload {
  cards?: SuperAiStatCard[];
  chart?: SuperAiChartSeries | null;
  table?: SuperAiTableData | null;
  alerts?: SuperAiAlertItem[];
  pendingAction?: SuperAiPendingAction | null;
  exportTitle?: string;
}

export interface SuperAiSession {
  id: string;
  ownerUid: string;
  title: string;
  language: AppLanguage;
  messageCount: number;
  lastMessagePreview: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SuperAiMessage {
  id: string;
  sessionId: string;
  ownerUid: string;
  role: 'user' | 'assistant';
  content: string;
  payload?: SuperAiStructuredPayload | null;
  actionStatus?: 'none' | 'pending' | 'confirmed' | 'cancelled';
  createdAt?: unknown;
}

export interface SuperAiActionLog {
  id: string;
  sessionId?: string;
  actorUid: string;
  actorName: string;
  centerId: string;
  centerName: string;
  actionType: SuperAiAllowedActionType;
  summary: string;
  beforeSummary: string;
  afterSummary: string;
  status: 'confirmed' | 'rejected';
  createdAt?: unknown;
}
