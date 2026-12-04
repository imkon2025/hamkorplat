/**
 * Security Test Specification for Hamkor Multi-Center Firestore Rules.
 * Verifies the "Dirty Dozen" adversarial payloads must be denied (PERMISSION_DENIED).
 */
export interface AdversarialPayloadTestCase {
  id: number;
  name: string;
  actorRole: 'anonymous' | 'student' | 'teacher' | 'admin' | 'unverified_email';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: AdversarialPayloadTestCase[] = [
  {
    id: 1,
    name: 'Student self role escalation to admin',
    actorRole: 'student',
    operation: 'update',
    path: '/users/student_1',
    payload: { role: 'admin', mustChangePassword: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Admin reading students from another center',
    actorRole: 'admin',
    operation: 'get',
    path: '/students/student_center_b',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Student reading test_answer_keys at any time (even after submission)',
    actorRole: 'student',
    operation: 'get',
    path: '/test_answer_keys/test_english_1',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Student listing test_answer_keys collection',
    actorRole: 'student',
    operation: 'list',
    path: '/test_answer_keys',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Student attempting direct client submission creation with forged score',
    actorRole: 'student',
    operation: 'create',
    path: '/test_submissions/student_1_test_english_1',
    payload: {
      id: 'student_1_test_english_1',
      centerId: 'cambridge_academy',
      testId: 'test_english_1',
      studentUid: 'student_1',
      totalScore: 100,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Student updating their own test_submission score',
    actorRole: 'student',
    operation: 'update',
    path: '/test_submissions/student_1_test_english_1',
    payload: { totalScore: 100, percentage: 100 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Shadow ghost field injection on WeeklyTest creation',
    actorRole: 'teacher',
    operation: 'create',
    path: '/tests/test_ghost',
    payload: {
      id: 'test_ghost',
      centerId: 'cambridge_academy',
      isVerified: true,
      ghostField: 'bypass',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Teacher archiving another teacher attendance record',
    actorRole: 'teacher',
    operation: 'update',
    path: '/attendance/group_other_s1_2026-12-01',
    payload: {
      archived: true,
      deletedBy: 'attacker_teacher',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Center admin archiving or deactivating a center directly',
    actorRole: 'admin',
    operation: 'update',
    path: '/centers/cambridge_academy',
    payload: { isActive: false, archived: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Unverified email spoofing super admin email',
    actorRole: 'unverified_email',
    operation: 'create',
    path: '/centers/rogue_center',
    payload: { id: 'rogue_center', name: 'Rogue', isActive: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Center admin creating a super_admin user',
    actorRole: 'admin',
    operation: 'create',
    path: '/users/evil_super',
    payload: {
      uid: 'evil_super',
      role: 'super_admin',
      centerId: 'cambridge_academy',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Tampering with immutable auditLog or reading server login_lockouts',
    actorRole: 'admin',
    operation: 'update',
    path: '/auditLog/log_1',
    payload: { action: 'restore', entityName: 'Forged' },
    expected: 'PERMISSION_DENIED',
  },
];
