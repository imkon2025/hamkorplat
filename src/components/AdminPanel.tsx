import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BarChart3,
  Bell,
  BookOpenCheck,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Layers,
  LayoutDashboard,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  buildFirestoreErrorInfo,
  db,
  formatFirebaseErrorMessage,
  generateStrongPassword,
  getCenterDb,
  normalizeAuthIdentifier,
  OperationType,
} from '../firebase';
import {
  AttendanceRecord,
  AuditLogEntry,
  BLUEPRINT_LIMITS,
  Center,
  CenterNotification,
  DEFAULT_COURSES,
  GradeRecord,
  Group,
  Student,
  Teacher,
  TestSubmission,
  UserAccount,
  WeeklyTest,
} from '../types';
import { CourseChart } from './CourseChart';
import { AdminJournalView } from './AdminJournalView';
import { ReportsWorkspace } from './ReportsWorkspace';
import { HamkorLogo } from './HamkorLogo';
import { seedCambridgeDemoData } from '../utils/demoData';
import { useTranslation } from '../i18n/LanguageContext';
import {
  changeUserPasswordBySuperAdmin,
  createCenterUserDirect,
  resetUserPasswordByCenterAdmin,
} from '../services/centerService';
import { daysRemainingUntilPurge, logAuditEvent } from '../utils/auditLog';
import { formatLocalDateTime, toTimestampMillis } from '../utils/date';
import { TempPasswordModal } from './TempPasswordModal';
import { ConfirmArchiveModal } from './ConfirmArchiveModal';
import { UnderDevelopmentView } from './UnderDevelopmentView';
import { FEATURE_FLAGS } from '../config/featureFlags';

type AdminTab =
  | 'dashboard'
  | 'students'
  | 'teachers'
  | 'groups'
  | 'journal'
  | 'reports'
  | 'results'
  | 'archive'
  | 'settings';

interface AdminPanelProps {
  currentUser: UserAccount;
  center: Center;
  onBackToSuperAdmin?: () => void;
}

function formatAuditTime(ts: unknown): string {
  return formatLocalDateTime(ts);
}

export function AdminPanel({
  currentUser,
  center,
  onBackToSuperAdmin,
}: AdminPanelProps) {
  const { t } = useTranslation();
  const centerDb = useMemo(() => getCenterDb(center), [center]);
  const noPermissionRef = useRef(t.errors.noPermission);
  noPermissionRef.current = t.errors.noPermission;
  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');

  const [allStudents, setAllStudents] = useState<Student[]>([]);
  const [allTeachers, setAllTeachers] = useState<Teacher[]>([]);
  const [allGroups, setAllGroups] = useState<Group[]>([]);
  const [allTests, setAllTests] = useState<WeeklyTest[]>([]);
  const [allAttendance, setAllAttendance] = useState<AttendanceRecord[]>([]);
  const [allGrades, setAllGrades] = useState<GradeRecord[]>([]);
  const [allSubmissions, setAllSubmissions] = useState<TestSubmission[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [platformNotices, setPlatformNotices] = useState<CenterNotification[]>([]);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [selectedTestFilter, setSelectedTestFilter] = useState<string>('all');
  const [archiveSearch, setArchiveSearch] = useState('');
  const [studentsPage, setStudentsPage] = useState(1);
  const [teachersPage, setTeachersPage] = useState(1);
  const [groupsPage, setGroupsPage] = useState(1);
  const [resultsPage, setResultsPage] = useState(1);
  const [auditPage, setAuditPage] = useState(1);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [resettingUid, setResettingUid] = useState<string | null>(null);
  const [markingNoticeId, setMarkingNoticeId] = useState<string | null>(null);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // One-time temp password modal
  const [tempPwdModal, setTempPwdModal] = useState<{
    fullName?: string;
    email: string;
    tempPassword: string;
  } | null>(null);

  // Super Admin custom password change modal
  const [pwdChangeTarget, setPwdChangeTarget] = useState<{
    uid: string;
    fullName: string;
    email: string;
  } | null>(null);
  const [pwdChangeValue, setPwdChangeValue] = useState('');
  const [pwdChangeShow, setPwdChangeShow] = useState(false);
  const [pwdChangeForce, setPwdChangeForce] = useState(true);
  const [pwdChangeBusy, setPwdChangeBusy] = useState(false);
  const [pwdChangeError, setPwdChangeError] = useState<string | null>(null);

  // Student modal state
  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [stFullName, setStFullName] = useState('');
  const [stEmail, setStEmail] = useState('');
  const [stPassword, setStPassword] = useState('');
  const [stShowPassword, setStShowPassword] = useState(false);
  const [stPhone, setStPhone] = useState('');
  const [stGroupId, setStGroupId] = useState('');
  const [savingStudent, setSavingStudent] = useState(false);
  const [studentModalError, setStudentModalError] = useState<string | null>(null);
  const [archivedStudentGroupWarning, setArchivedStudentGroupWarning] = useState(false);

  // Teacher modal state
  const [teacherModalOpen, setTeacherModalOpen] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState<Teacher | null>(null);
  const [trFullName, setTrFullName] = useState('');
  const [trEmail, setTrEmail] = useState('');
  const [trPassword, setTrPassword] = useState('');
  const [trShowPassword, setTrShowPassword] = useState(false);
  const [trPhone, setTrPhone] = useState('');
  const [trCourses, setTrCourses] = useState<string[]>(['English']);
  const [savingTeacher, setSavingTeacher] = useState(false);
  const [teacherModalError, setTeacherModalError] = useState<string | null>(null);

  // Group modal state
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<Group | null>(null);
  const [grName, setGrName] = useState('');
  const [grCourse, setGrCourse] = useState(center.courses[0] ?? 'English');
  const [grTeacherId, setGrTeacherId] = useState('');
  const [grSchedule, setGrSchedule] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);
  const [groupModalError, setGroupModalError] = useState<string | null>(null);

  // Confirm soft-delete state
  const [archiveConfirm, setArchiveConfirm] = useState<{
    kind: 'student' | 'teacher' | 'group';
    id: string;
    label: string;
  } | null>(null);
  const [archivingBusy, setArchivingBusy] = useState(false);

  const coursesList = center.courses.length > 0 ? center.courses : DEFAULT_COURSES;

  useEffect(() => {
    let isMounted = true;
    setLoading(true);
    setAllStudents([]);
    setAllTeachers([]);
    setAllGroups([]);
    setAllTests([]);
    setAllAttendance([]);
    setAllGrades([]);
    setAllSubmissions([]);
    setAuditLogs([]);
    setPlatformNotices([]);

    const logListenerErr = (err: unknown, path: string) => {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, path))
      );
      if (isMounted) {
        setFeedback({ type: 'error', text: noPermissionRef.current });
      }
    };

    const unsubStudents = onSnapshot(
      query(collection(centerDb, 'students'), where('centerId', '==', center.id)),
      (snap) => {
        if (!isMounted) return;
        const list = snap.docs.map((d) => d.data() as Student);
        list.sort((a, b) => a.fullName.localeCompare(b.fullName));
        setAllStudents(list);
        setLoading(false);
      },
      (err) => {
        if (isMounted) setLoading(false);
        logListenerErr(err, 'students');
      }
    );

    const unsubTeachers = onSnapshot(
      query(collection(centerDb, 'teachers'), where('centerId', '==', center.id)),
      (snap) => {
        if (!isMounted) return;
        const list = snap.docs.map((d) => d.data() as Teacher);
        list.sort((a, b) => a.fullName.localeCompare(b.fullName));
        setAllTeachers(list);
      },
      (err) => logListenerErr(err, 'teachers')
    );

    const unsubGroups = onSnapshot(
      query(collection(centerDb, 'groups'), where('centerId', '==', center.id)),
      (snap) => {
        if (!isMounted) return;
        const list = snap.docs.map((d) => d.data() as Group);
        list.sort((a, b) => a.name.localeCompare(b.name));
        setAllGroups(list);
      },
      (err) => logListenerErr(err, 'groups')
    );

    const unsubTests = onSnapshot(
      query(collection(centerDb, 'tests'), where('centerId', '==', center.id)),
      (snap) => {
        if (isMounted) setAllTests(snap.docs.map((d) => d.data() as WeeklyTest));
      },
      (err) => logListenerErr(err, 'tests')
    );

    const unsubAttendance = onSnapshot(
      query(collection(centerDb, 'attendance'), where('centerId', '==', center.id)),
      (snap) => {
        if (isMounted) setAllAttendance(snap.docs.map((d) => d.data() as AttendanceRecord));
      },
      (err) => logListenerErr(err, 'attendance')
    );

    const unsubGrades = onSnapshot(
      query(collection(centerDb, 'grades'), where('centerId', '==', center.id)),
      (snap) => {
        if (isMounted) setAllGrades(snap.docs.map((d) => d.data() as GradeRecord));
      },
      (err) => logListenerErr(err, 'grades')
    );

    const unsubSubs = onSnapshot(
      query(collection(centerDb, 'test_submissions'), where('centerId', '==', center.id)),
      (snap) => {
        if (isMounted) {
          setAllSubmissions(snap.docs.map((d) => d.data() as TestSubmission));
        }
      },
      (err) => logListenerErr(err, 'test_submissions')
    );

    const unsubAudit = onSnapshot(
      query(collection(centerDb, 'auditLog'), where('centerId', '==', center.id)),
      (snap) => {
        if (!isMounted) return;
        const list = snap.docs.map((d) => d.data() as AuditLogEntry);
        list.sort(
          (a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt)
        );
        setAuditLogs(list.slice(0, 120));
      },
      () => {}
    );

    const unsubNotices = onSnapshot(
      query(collection(db, 'center_notifications'), where('centerId', '==', center.id)),
      (snap) => {
        if (!isMounted) return;
        const list = snap.docs.map((d) => d.data() as CenterNotification);
        list.sort(
          (a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt)
        );
        setPlatformNotices(list);
      },
      (err) => {
        console.error(
          'Firestore Error:',
          JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'center_notifications'))
        );
      }
    );

    return () => {
      isMounted = false;
      unsubStudents();
      unsubTeachers();
      unsubGroups();
      unsubTests();
      unsubAttendance();
      unsubGrades();
      unsubSubs();
      unsubAudit();
      unsubNotices();
    };
  }, [center.id, centerDb]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (studentModalOpen && !savingStudent) {
        setStudentModalOpen(false);
      } else if (teacherModalOpen && !savingTeacher) {
        setTeacherModalOpen(false);
      } else if (groupModalOpen && !savingGroup) {
        setGroupModalOpen(false);
      } else if (mobileMoreOpen) {
        setMobileMoreOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    studentModalOpen,
    savingStudent,
    teacherModalOpen,
    savingTeacher,
    groupModalOpen,
    savingGroup,
    mobileMoreOpen,
  ]);

  // Active subsets (backward-compatible: archived !== true)
  const students = useMemo(
    () => allStudents.filter((s) => s.archived !== true),
    [allStudents]
  );
  const teachers = useMemo(
    () => allTeachers.filter((tr) => tr.archived !== true),
    [allTeachers]
  );
  const groups = useMemo(
    () => allGroups.filter((g) => g.archived !== true),
    [allGroups]
  );
  const activeTests = useMemo(
    () =>
      [...allTests.filter((tst) => tst.archived !== true)].sort(
        (a, b) =>
          toTimestampMillis(b.publishedAt ?? b.createdAt) -
          toTimestampMillis(a.publishedAt ?? a.createdAt)
      ),
    [allTests]
  );
  const submissions = useMemo(
    () =>
      [...allSubmissions.filter((s) => s.archived !== true)].sort(
        (a, b) =>
          toTimestampMillis(b.submittedAt ?? b.gradedAt) -
          toTimestampMillis(a.submittedAt ?? a.gradedAt)
      ),
    [allSubmissions]
  );

  // Archived subsets for Archive tab
  const archivedStudents = useMemo(
    () => allStudents.filter((s) => s.archived === true),
    [allStudents]
  );
  const archivedTeachers = useMemo(
    () => allTeachers.filter((tr) => tr.archived === true),
    [allTeachers]
  );
  const archivedGroups = useMemo(
    () => allGroups.filter((g) => g.archived === true),
    [allGroups]
  );
  const archivedTests = useMemo(
    () => allTests.filter((tst) => tst.archived === true),
    [allTests]
  );
  const archivedJournalEntries = useMemo(() => {
    const map = new Map<string, { id: string; studentName: string; date: string; deletedAt: unknown }>();
    allAttendance
      .filter((a) => a.archived === true)
      .forEach((a) => {
        map.set(a.id, {
          id: a.id,
          studentName: a.studentName,
          date: a.date,
          deletedAt: a.deletedAt,
        });
      });
    allGrades
      .filter((g) => g.archived === true)
      .forEach((g) => {
        if (!map.has(g.id)) {
          map.set(g.id, {
            id: g.id,
            studentName: g.studentName,
            date: g.date,
            deletedAt: g.deletedAt,
          });
        }
      });
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [allAttendance, allGrades]);

  // Dashboard metrics
  const averageTestScore = useMemo(() => {
    if (submissions.length === 0) return 0;
    const sum = submissions.reduce((acc, s) => acc + (s.percentage || 0), 0);
    return Math.round(sum / submissions.length);
  }, [submissions]);

  const studentsPerCourse = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const c of coursesList) counts[c] = 0;
    for (const st of students) {
      counts[st.course] = (counts[st.course] || 0) + 1;
    }
    return Object.entries(counts).map(([course, count]) => ({ course, count }));
  }, [coursesList, students]);

  // Filtered lists
  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return students.filter((s) => {
      const matchesCourse = courseFilter === 'all' || s.course === courseFilter;
      const matchesQuery =
        !q ||
        s.fullName.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.groupName.toLowerCase().includes(q);
      return matchesCourse && matchesQuery;
    });
  }, [students, searchQuery, courseFilter]);

  const filteredTeachers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return teachers.filter((tr) => {
      const matchesCourse = courseFilter === 'all' || tr.courses.includes(courseFilter);
      const matchesQuery =
        !q ||
        tr.fullName.toLowerCase().includes(q) ||
        tr.email.toLowerCase().includes(q) ||
        tr.phone.toLowerCase().includes(q);
      return matchesCourse && matchesQuery;
    });
  }, [teachers, searchQuery, courseFilter]);

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return groups.filter((g) => {
      const matchesCourse = courseFilter === 'all' || g.course === courseFilter;
      const matchesQuery =
        !q ||
        g.name.toLowerCase().includes(q) ||
        g.teacherName.toLowerCase().includes(q) ||
        g.course.toLowerCase().includes(q);
      return matchesCourse && matchesQuery;
    });
  }, [groups, searchQuery, courseFilter]);

  const PAGE_SIZE = 20;

  useEffect(() => {
    setStudentsPage(1);
    setTeachersPage(1);
    setGroupsPage(1);
    setResultsPage(1);
  }, [searchQuery, courseFilter, selectedTestFilter, activeTab]);

  useEffect(() => {
    setAuditPage(1);
  }, [activeTab, auditLogs.length]);

  const studentsTotalPages = Math.max(1, Math.ceil(filteredStudents.length / PAGE_SIZE));
  const safeStudentsPage = Math.min(studentsPage, studentsTotalPages);
  const paginatedStudents = useMemo(
    () => filteredStudents.slice((safeStudentsPage - 1) * PAGE_SIZE, safeStudentsPage * PAGE_SIZE),
    [filteredStudents, safeStudentsPage]
  );

  const teachersTotalPages = Math.max(1, Math.ceil(filteredTeachers.length / PAGE_SIZE));
  const safeTeachersPage = Math.min(teachersPage, teachersTotalPages);
  const paginatedTeachers = useMemo(
    () => filteredTeachers.slice((safeTeachersPage - 1) * PAGE_SIZE, safeTeachersPage * PAGE_SIZE),
    [filteredTeachers, safeTeachersPage]
  );

  const groupsTotalPages = Math.max(1, Math.ceil(filteredGroups.length / PAGE_SIZE));
  const safeGroupsPage = Math.min(groupsPage, groupsTotalPages);
  const paginatedGroups = useMemo(
    () => filteredGroups.slice((safeGroupsPage - 1) * PAGE_SIZE, safeGroupsPage * PAGE_SIZE),
    [filteredGroups, safeGroupsPage]
  );

  const filteredSubmissions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return submissions.filter((s) => {
      const matchesCourse = courseFilter === 'all' || s.course === courseFilter;
      const matchesTest = selectedTestFilter === 'all' || s.testId === selectedTestFilter;
      const matchesQuery =
        !q ||
        s.studentName.toLowerCase().includes(q) ||
        s.testTitle.toLowerCase().includes(q);
      return matchesCourse && matchesTest && matchesQuery;
    });
  }, [submissions, searchQuery, courseFilter, selectedTestFilter]);

  const resultsTotalPages = Math.max(1, Math.ceil(filteredSubmissions.length / PAGE_SIZE));
  const safeResultsPage = Math.min(resultsPage, resultsTotalPages);
  const paginatedSubmissions = useMemo(
    () => filteredSubmissions.slice((safeResultsPage - 1) * PAGE_SIZE, safeResultsPage * PAGE_SIZE),
    [filteredSubmissions, safeResultsPage]
  );

  const auditTotalPages = Math.max(1, Math.ceil(auditLogs.length / PAGE_SIZE));
  const safeAuditPage = Math.min(auditPage, auditTotalPages);
  const paginatedAuditLogs = useMemo(
    () => auditLogs.slice((safeAuditPage - 1) * PAGE_SIZE, safeAuditPage * PAGE_SIZE),
    [auditLogs, safeAuditPage]
  );

  const filteredArchivedStudents = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    if (!q) return archivedStudents;
    return archivedStudents.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        s.groupName.toLowerCase().includes(q) ||
        s.course.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q)
    );
  }, [archivedStudents, archiveSearch]);

  const filteredArchivedTeachers = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    if (!q) return archivedTeachers;
    return archivedTeachers.filter(
      (tr) =>
        tr.fullName.toLowerCase().includes(q) ||
        tr.email.toLowerCase().includes(q)
    );
  }, [archivedTeachers, archiveSearch]);

  const filteredArchivedGroups = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    if (!q) return archivedGroups;
    return archivedGroups.filter(
      (gr) =>
        gr.name.toLowerCase().includes(q) ||
        gr.course.toLowerCase().includes(q) ||
        gr.teacherName.toLowerCase().includes(q)
    );
  }, [archivedGroups, archiveSearch]);

  const filteredArchivedTests = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    if (!q) return archivedTests;
    return archivedTests.filter(
      (tst) =>
        tst.title.toLowerCase().includes(q) ||
        tst.course.toLowerCase().includes(q) ||
        tst.teacherName.toLowerCase().includes(q)
    );
  }, [archivedTests, archiveSearch]);

  const filteredArchivedJournalEntries = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    if (!q) return archivedJournalEntries;
    return archivedJournalEntries.filter(
      (entry) =>
        entry.studentName.toLowerCase().includes(q) ||
        entry.date.toLowerCase().includes(q)
    );
  }, [archivedJournalEntries, archiveSearch]);

  const handleSeedDemo = async () => {
    setSeeding(true);
    setFeedback(null);
    try {
      const res = await seedCambridgeDemoData(currentUser.uid);
      setFeedback({
        type: 'success',
        text: res.emailPasswordDisabled
          ? t.auth.emailDisabledError
          : `${t.superAdmin.seedDemoBtn}: ${res.createdAuthUsers}`,
      });
    } catch (err) {
      console.error('Seed demo error:', err);
      setFeedback({ type: 'error', text: t.errors.unexpected });
    } finally {
      setSeeding(false);
    }
  };

  const handleResetUserTempPassword = async (uid: string, fullName: string, email: string) => {
    if (currentUser.role === 'super_admin') {
      setPwdChangeTarget({ uid, fullName, email });
      setPwdChangeValue(generateStrongPassword(12));
      setPwdChangeShow(false);
      setPwdChangeForce(true);
      setPwdChangeError(null);
      return;
    }

    setResettingUid(uid);
    setFeedback(null);
    try {
      const res = await resetUserPasswordByCenterAdmin(uid);
      if (centerDb !== db) {
        await logAuditEvent({
          actor: currentUser,
          centerId: center.id,
          action: 'reset_password',
          entityType: 'user',
          entityId: uid,
          entityName: fullName,
          targetDb: centerDb,
        });
      }
      setTempPwdModal({
        fullName: res.fullName || fullName,
        email: res.email || email,
        tempPassword: res.tempPassword || '',
      });
    } catch (err) {
      setFeedback({ type: 'error', text: formatFirebaseErrorMessage(err) });
    } finally {
      setResettingUid(null);
    }
  };

  const handleConfirmSuperAdminPwdChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pwdChangeTarget) return;
    setPwdChangeError(null);
    const trimmed = pwdChangeValue.trim();
    if (trimmed.length < 8) {
      setPwdChangeError(t.forcePassword.errMinLength);
      return;
    }
    setPwdChangeBusy(true);
    try {
      await changeUserPasswordBySuperAdmin({
        targetUid: pwdChangeTarget.uid,
        newPassword: trimmed,
        mustChangePassword: pwdChangeForce,
      });
      setTempPwdModal({
        fullName: pwdChangeTarget.fullName,
        email: pwdChangeTarget.email,
        tempPassword: trimmed,
      });
      setPwdChangeTarget(null);
    } catch (err) {
      setPwdChangeError(formatFirebaseErrorMessage(err));
    } finally {
      setPwdChangeBusy(false);
    }
  };

  // Student CRUD
  const openAddStudent = () => {
    setEditingStudent(null);
    setStudentModalError(null);
    setArchivedStudentGroupWarning(false);
    setStFullName('');
    setStEmail('');
    setStPassword('');
    setStShowPassword(false);
    setStPhone('');
    setStGroupId(groups[0]?.id ?? '');
    setStudentModalOpen(true);
  };

  const openEditStudent = (st: Student) => {
    setEditingStudent(st);
    setStudentModalError(null);
    const hasActiveGroup = groups.some((g) => g.id === st.groupId);
    setArchivedStudentGroupWarning(!hasActiveGroup);
    setStFullName(st.fullName);
    setStEmail(st.email);
    setStPassword('');
    setStShowPassword(false);
    setStPhone(st.phone);
    setStGroupId(hasActiveGroup ? st.groupId : groups[0]?.id ?? '');
    setStudentModalOpen(true);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setStudentModalError(null);

    const fullName = stFullName.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX);
    const rawLogin = stEmail.trim().slice(0, BLUEPRINT_LIMITS.EMAIL_MAX);
    const normalizedEmail = rawLogin ? normalizeAuthIdentifier(rawLogin) : '';
    const customPassword = stPassword.trim();
    const phone = stPhone.trim().slice(0, BLUEPRINT_LIMITS.PHONE_MAX);
    const selectedGroup = groups.find((g) => g.id === stGroupId);

    if (fullName.length < 2) {
      setStudentModalError(t.auth.invalidFullName);
      return;
    }
    if (!selectedGroup) {
      setStudentModalError(t.auth.selectGroupRequired);
      return;
    }
    if (rawLogin && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setStudentModalError(t.auth.invalidEmailFormat);
      return;
    }
    if (!editingStudent && customPassword && customPassword.length < 8) {
      setStudentModalError(t.forcePassword.errMinLength);
      return;
    }
    if (
      !editingStudent &&
      normalizedEmail &&
      allStudents.some((s) => s.email.toLowerCase() === normalizedEmail)
    ) {
      setStudentModalError(t.admin.duplicateEmailError);
      return;
    }

    setSavingStudent(true);
    try {
      if (editingStudent) {
        await updateDoc(doc(centerDb, 'students', editingStudent.id), {
          fullName,
          phone,
          groupId: selectedGroup.id,
          groupName: selectedGroup.name,
          course: selectedGroup.course,
          teacherUid: selectedGroup.teacherUid,
          updatedAt: serverTimestamp(),
        });
        if (!editingStudent.uid.startsWith('pending_') && !editingStudent.uid.startsWith('demo_')) {
          await updateDoc(doc(db, 'users', editingStudent.uid), {
            fullName,
            phone,
            updatedAt: serverTimestamp(),
          });
        }
        setFeedback({ type: 'success', text: `${fullName} — ${t.common.save}` });
        setStudentModalOpen(false);
      } else {
        const res = await createCenterUserDirect({
          actor: currentUser,
          center,
          role: 'student',
          fullName,
          emailOrLogin: rawLogin || undefined,
          phone,
          password: customPassword || undefined,
          group: selectedGroup,
        });
        setStudentModalOpen(false);
        setTempPwdModal({
          fullName,
          email: res.email,
          tempPassword: res.tempPassword,
        });
      }
    } catch (err) {
      setStudentModalError(formatFirebaseErrorMessage(err));
    } finally {
      setSavingStudent(false);
    }
  };

  // Teacher CRUD
  const openAddTeacher = () => {
    setEditingTeacher(null);
    setTeacherModalError(null);
    setTrFullName('');
    setTrEmail('');
    setTrPassword('');
    setTrShowPassword(false);
    setTrPhone('');
    setTrCourses([coursesList[0] ?? 'English']);
    setTeacherModalOpen(true);
  };

  const openEditTeacher = (tr: Teacher) => {
    setEditingTeacher(tr);
    setTeacherModalError(null);
    setTrFullName(tr.fullName);
    setTrEmail(tr.email);
    setTrPassword('');
    setTrShowPassword(false);
    setTrPhone(tr.phone);
    setTrCourses(tr.courses);
    setTeacherModalOpen(true);
  };

  const toggleTeacherCourse = (course: string) => {
    setTrCourses((prev) =>
      prev.includes(course)
        ? prev.length > 1
          ? prev.filter((c) => c !== course)
          : prev
        : [...prev, course].slice(0, BLUEPRINT_LIMITS.TEACHER_COURSES_MAX)
    );
  };

  const handleSaveTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeacherModalError(null);

    const fullName = trFullName.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX);
    const rawLogin = trEmail.trim().slice(0, BLUEPRINT_LIMITS.EMAIL_MAX);
    const normalizedEmail = rawLogin ? normalizeAuthIdentifier(rawLogin) : '';
    const customPassword = trPassword.trim();
    const phone = trPhone.trim().slice(0, BLUEPRINT_LIMITS.PHONE_MAX);

    if (fullName.length < 2) {
      setTeacherModalError(t.auth.invalidFullName);
      return;
    }
    if (trCourses.length === 0) {
      setTeacherModalError(t.auth.selectCourseRequired);
      return;
    }
    if (rawLogin && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setTeacherModalError(t.auth.invalidEmailFormat);
      return;
    }
    if (!editingTeacher && customPassword && customPassword.length < 8) {
      setTeacherModalError(t.forcePassword.errMinLength);
      return;
    }
    if (
      !editingTeacher &&
      normalizedEmail &&
      allTeachers.some((tr) => tr.email.toLowerCase() === normalizedEmail)
    ) {
      setTeacherModalError(t.admin.duplicateEmailError);
      return;
    }

    setSavingTeacher(true);
    try {
      if (editingTeacher) {
        const batch = writeBatch(centerDb);
        batch.update(doc(centerDb, 'teachers', editingTeacher.id), {
          fullName,
          phone,
          courses: trCourses,
          updatedAt: serverTimestamp(),
        });
        for (const grp of allGroups.filter((g) => g.teacherId === editingTeacher.id)) {
          batch.update(doc(centerDb, 'groups', grp.id), {
            teacherName: fullName,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        if (!editingTeacher.uid.startsWith('pending_') && !editingTeacher.uid.startsWith('demo_')) {
          await updateDoc(doc(db, 'users', editingTeacher.uid), {
            fullName,
            phone,
            updatedAt: serverTimestamp(),
          });
        }
        setFeedback({ type: 'success', text: `${fullName} — ${t.common.save}` });
        setTeacherModalOpen(false);
      } else {
        const res = await createCenterUserDirect({
          actor: currentUser,
          center,
          role: 'teacher',
          fullName,
          emailOrLogin: rawLogin || undefined,
          phone,
          password: customPassword || undefined,
          courses: trCourses,
        });
        setTeacherModalOpen(false);
        setTempPwdModal({
          fullName,
          email: res.email,
          tempPassword: res.tempPassword,
        });
      }
    } catch (err) {
      setTeacherModalError(formatFirebaseErrorMessage(err));
    } finally {
      setSavingTeacher(false);
    }
  };

  // Group CRUD
  const openAddGroup = () => {
    setEditingGroup(null);
    setGroupModalError(null);
    setGrName('');
    setGrCourse(coursesList[0] ?? 'English');
    setGrTeacherId(teachers[0]?.id ?? '');
    setGrSchedule('');
    setGroupModalOpen(true);
  };

  const openEditGroup = (gr: Group) => {
    setEditingGroup(gr);
    setGroupModalError(null);
    setGrName(gr.name);
    setGrCourse(gr.course);
    setGrTeacherId(gr.teacherId);
    setGrSchedule(gr.schedule);
    setGroupModalOpen(true);
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setGroupModalError(null);

    const name = grName.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX);
    const schedule = grSchedule.trim().slice(0, BLUEPRINT_LIMITS.SCHEDULE_MAX);
    const teacher = teachers.find((tr) => tr.id === grTeacherId);

    if (name.length < 2) {
      setGroupModalError(t.auth.invalidFullName);
      return;
    }
    if (!teacher) {
      setGroupModalError(t.admin.needTeacherFirst);
      return;
    }
    if (
      groups.some(
        (g) => g.id !== editingGroup?.id && g.name.trim().toLowerCase() === name.toLowerCase()
      )
    ) {
      setGroupModalError(t.admin.duplicateGroupError);
      return;
    }

    setSavingGroup(true);
    try {
      if (editingGroup) {
        const updates: Array<{
          ref: ReturnType<typeof doc>;
          data: Record<string, unknown>;
        }> = [
          {
            ref: doc(centerDb, 'groups', editingGroup.id),
            data: {
              name,
              course: grCourse,
              teacherId: teacher.id,
              teacherUid: teacher.uid,
              teacherName: teacher.fullName,
              schedule,
              updatedAt: serverTimestamp(),
            },
          },
        ];
        for (const st of allStudents.filter((s) => s.groupId === editingGroup.id)) {
          updates.push({
            ref: doc(centerDb, 'students', st.id),
            data: {
              groupName: name,
              course: grCourse,
              teacherUid: teacher.uid,
              updatedAt: serverTimestamp(),
            },
          });
        }
        if (teacher.uid !== editingGroup.teacherUid) {
          for (const att of allAttendance.filter((a) => a.groupId === editingGroup.id)) {
            updates.push({
              ref: doc(centerDb, 'attendance', att.id),
              data: {
                teacherId: teacher.uid,
                updatedAt: serverTimestamp(),
              },
            });
          }
          for (const gr of allGrades.filter((g) => g.groupId === editingGroup.id)) {
            updates.push({
              ref: doc(centerDb, 'grades', gr.id),
              data: {
                teacherId: teacher.uid,
                updatedAt: serverTimestamp(),
              },
            });
          }
        }
        for (let i = 0; i < updates.length; i += 400) {
          const chunk = updates.slice(i, i + 400);
          const batch = writeBatch(centerDb);
          chunk.forEach((op) => batch.update(op.ref, op.data));
          await batch.commit();
        }
        setFeedback({ type: 'success', text: `«${name}» — ${t.common.save}` });
      } else {
        const groupId = `group_${Date.now()}`;
        await setDoc(doc(centerDb, 'groups', groupId), {
          id: groupId,
          centerId: center.id,
          name,
          course: grCourse,
          teacherId: teacher.id,
          teacherUid: teacher.uid,
          teacherName: teacher.fullName,
          schedule,
          isActive: true,
          archived: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setFeedback({ type: 'success', text: `«${name}» — ${t.common.create}` });
      }
      setGroupModalOpen(false);
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.WRITE, 'groups'))
      );
      setGroupModalError(t.errors.noPermission);
    } finally {
      setSavingGroup(false);
    }
  };

  // Soft Delete handler (moves to Archive + cascades student records)
  const handleConfirmArchive = async () => {
    if (!archiveConfirm) return;
    setFeedback(null);
    setArchivingBusy(true);
    const { kind, id, label } = archiveConfirm;

    try {
      if (kind === 'student') {
        const st = allStudents.find((s) => s.id === id);
        const batch = writeBatch(centerDb);
        batch.update(doc(centerDb, 'students', id), {
          archived: true,
          isActive: false,
          deletedAt: serverTimestamp(),
          deletedBy: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
        for (const a of allAttendance.filter((r) => r.studentId === id && r.archived !== true)) {
          batch.update(doc(centerDb, 'attendance', a.id), {
            archived: true,
            deletedAt: serverTimestamp(),
            deletedBy: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
        for (const g of allGrades.filter((r) => r.studentId === id && r.archived !== true)) {
          batch.update(doc(centerDb, 'grades', g.id), {
            archived: true,
            deletedAt: serverTimestamp(),
            deletedBy: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
        for (const sub of allSubmissions.filter((s) => s.studentId === id && s.archived !== true)) {
          batch.update(doc(centerDb, 'test_submissions', sub.id), {
            archived: true,
            deletedAt: serverTimestamp(),
            deletedBy: currentUser.uid,
          });
        }
        await batch.commit();
        if (st?.uid && !st.uid.startsWith('demo_') && !st.uid.startsWith('pending_')) {
          const userSnap = await getDoc(doc(db, 'users', st.uid)).catch(() => null);
          if (userSnap?.exists()) {
            await updateDoc(doc(db, 'users', st.uid), {
              isActive: false,
              updatedAt: serverTimestamp(),
            });
          }
        }
        await logAuditEvent({
          actor: currentUser,
          centerId: center.id,
          action: 'archive',
          entityType: 'student',
          entityId: id,
          entityName: label,
          targetDb: centerDb,
        });
        setFeedback({ type: 'success', text: t.admin.studentArchivedMsg });
      } else if (kind === 'teacher') {
        const tr = allTeachers.find((item) => item.id === id);
        await updateDoc(doc(centerDb, 'teachers', id), {
          archived: true,
          isActive: false,
          deletedAt: serverTimestamp(),
          deletedBy: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
        if (tr?.uid && !tr.uid.startsWith('demo_') && !tr.uid.startsWith('pending_')) {
          const userSnap = await getDoc(doc(db, 'users', tr.uid)).catch(() => null);
          if (userSnap?.exists()) {
            await updateDoc(doc(db, 'users', tr.uid), {
              isActive: false,
              updatedAt: serverTimestamp(),
            });
          }
        }
        await logAuditEvent({
          actor: currentUser,
          centerId: center.id,
          action: 'archive',
          entityType: 'teacher',
          entityId: id,
          entityName: label,
          targetDb: centerDb,
        });
        setFeedback({ type: 'success', text: t.admin.teacherArchivedMsg });
      } else {
        await updateDoc(doc(centerDb, 'groups', id), {
          archived: true,
          isActive: false,
          deletedAt: serverTimestamp(),
          deletedBy: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
        await logAuditEvent({
          actor: currentUser,
          centerId: center.id,
          action: 'archive',
          entityType: 'group',
          entityId: id,
          entityName: label,
          targetDb: centerDb,
        });
        setFeedback({ type: 'success', text: t.admin.groupArchivedMsg });
      }
      setArchiveConfirm(null);
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.UPDATE, `${kind}s/${id}`))
      );
      throw new Error(t.errors.noPermission);
    } finally {
      setArchivingBusy(false);
    }
  };

  // Restore Handlers from Archive
  const handleRestoreStudent = async (st: Student) => {
    if (restoringKey) return;
    setRestoringKey(`student_${st.id}`);
    setFeedback(null);
    try {
      const batch = writeBatch(centerDb);
      batch.update(doc(centerDb, 'students', st.id), {
        archived: false,
        isActive: true,
        deletedAt: null,
        deletedBy: '',
        updatedAt: serverTimestamp(),
      });
      for (const a of allAttendance.filter((r) => r.studentId === st.id && r.archived === true)) {
        batch.update(doc(centerDb, 'attendance', a.id), {
          archived: false,
          deletedAt: null,
          deletedBy: '',
          updatedAt: serverTimestamp(),
        });
      }
      for (const g of allGrades.filter((r) => r.studentId === st.id && r.archived === true)) {
        batch.update(doc(centerDb, 'grades', g.id), {
          archived: false,
          deletedAt: null,
          deletedBy: '',
          updatedAt: serverTimestamp(),
        });
      }
      for (const sub of allSubmissions.filter((s) => s.studentId === st.id && s.archived === true)) {
        batch.update(doc(centerDb, 'test_submissions', sub.id), {
          archived: false,
          deletedAt: null,
          deletedBy: '',
        });
      }
      await batch.commit();
      if (st.uid && !st.uid.startsWith('demo_') && !st.uid.startsWith('pending_')) {
        const userSnap = await getDoc(doc(db, 'users', st.uid)).catch(() => null);
        if (userSnap?.exists()) {
          await updateDoc(doc(db, 'users', st.uid), {
            isActive: true,
            updatedAt: serverTimestamp(),
          });
        }
      }
      await logAuditEvent({
        actor: currentUser,
        centerId: center.id,
        action: 'restore',
        entityType: 'student',
        entityId: st.id,
        entityName: st.fullName,
        targetDb: centerDb,
      });
      setFeedback({ type: 'success', text: t.admin.restoredMsg });
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.UPDATE, `students/${st.id}`))
      );
      setFeedback({ type: 'error', text: t.errors.noPermission });
    } finally {
      setRestoringKey(null);
    }
  };

  const handleRestoreTeacher = async (tr: Teacher) => {
    if (restoringKey) return;
    setRestoringKey(`teacher_${tr.id}`);
    setFeedback(null);
    try {
      await updateDoc(doc(centerDb, 'teachers', tr.id), {
        archived: false,
        isActive: true,
        deletedAt: null,
        deletedBy: '',
        updatedAt: serverTimestamp(),
      });
      if (tr.uid && !tr.uid.startsWith('demo_') && !tr.uid.startsWith('pending_')) {
        const userSnap = await getDoc(doc(db, 'users', tr.uid)).catch(() => null);
        if (userSnap?.exists()) {
          await updateDoc(doc(db, 'users', tr.uid), {
            isActive: true,
            updatedAt: serverTimestamp(),
          });
        }
      }
      await logAuditEvent({
        actor: currentUser,
        centerId: center.id,
        action: 'restore',
        entityType: 'teacher',
        entityId: tr.id,
        entityName: tr.fullName,
        targetDb: centerDb,
      });
      setFeedback({ type: 'success', text: t.admin.restoredMsg });
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.UPDATE, `teachers/${tr.id}`))
      );
      setFeedback({ type: 'error', text: t.errors.noPermission });
    } finally {
      setRestoringKey(null);
    }
  };

  const handleRestoreGroup = async (gr: Group) => {
    if (restoringKey) return;
    setRestoringKey(`group_${gr.id}`);
    setFeedback(null);
    try {
      await updateDoc(doc(centerDb, 'groups', gr.id), {
        archived: false,
        isActive: true,
        deletedAt: null,
        deletedBy: '',
        updatedAt: serverTimestamp(),
      });
      await logAuditEvent({
        actor: currentUser,
        centerId: center.id,
        action: 'restore',
        entityType: 'group',
        entityId: gr.id,
        entityName: gr.name,
        targetDb: centerDb,
      });
      setFeedback({ type: 'success', text: t.admin.restoredMsg });
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.UPDATE, `groups/${gr.id}`))
      );
      setFeedback({ type: 'error', text: t.errors.noPermission });
    } finally {
      setRestoringKey(null);
    }
  };

  const handleRestoreTest = async (tst: WeeklyTest) => {
    if (restoringKey) return;
    setRestoringKey(`test_${tst.id}`);
    setFeedback(null);
    try {
      const batch = writeBatch(centerDb);
      batch.update(doc(centerDb, 'tests', tst.id), {
        archived: false,
        deletedAt: null,
        deletedBy: '',
        updatedAt: serverTimestamp(),
      });
      const keySnap = await getDoc(doc(centerDb, 'test_answer_keys', tst.id)).catch(() => null);
      if (keySnap?.exists()) {
        batch.update(doc(centerDb, 'test_answer_keys', tst.id), {
          archived: false,
          deletedAt: null,
          deletedBy: '',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await logAuditEvent({
        actor: currentUser,
        centerId: center.id,
        action: 'restore',
        entityType: 'test',
        entityId: tst.id,
        entityName: tst.title,
        targetDb: centerDb,
      });
      setFeedback({ type: 'success', text: t.admin.restoredMsg });
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.UPDATE, `tests/${tst.id}`))
      );
      setFeedback({ type: 'error', text: t.errors.noPermission });
    } finally {
      setRestoringKey(null);
    }
  };

  const handleRestoreJournalEntry = async (entry: { id: string; studentName: string; date: string }) => {
    if (restoringKey) return;
    setRestoringKey(`journal_${entry.id}`);
    setFeedback(null);
    try {
      const batch = writeBatch(centerDb);
      const hasAtt = allAttendance.some((a) => a.id === entry.id);
      const hasGr = allGrades.some((g) => g.id === entry.id);
      if (hasAtt) {
        batch.update(doc(centerDb, 'attendance', entry.id), {
          archived: false,
          deletedAt: null,
          deletedBy: '',
          updatedAt: serverTimestamp(),
        });
      }
      if (hasGr) {
        batch.update(doc(centerDb, 'grades', entry.id), {
          archived: false,
          deletedAt: null,
          deletedBy: '',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await logAuditEvent({
        actor: currentUser,
        centerId: center.id,
        action: 'restore',
        entityType: 'journal',
        entityId: entry.id,
        entityName: `${entry.studentName} (${entry.date})`,
        targetDb: centerDb,
      });
      setFeedback({ type: 'success', text: t.admin.restoredMsg });
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.UPDATE, `attendance/${entry.id}`))
      );
      setFeedback({ type: 'error', text: t.errors.noPermission });
    } finally {
      setRestoringKey(null);
    }
  };

  const totalArchivedCount =
    archivedStudents.length +
    archivedTeachers.length +
    archivedGroups.length +
    archivedTests.length +
    archivedJournalEntries.length;

  const navItems: { id: AdminTab; label: string; shortLabel: string; icon: React.ReactNode }[] = [
    { id: 'dashboard', label: t.admin.tabDashboard, shortLabel: t.admin.shortDashboard, icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'students', label: t.admin.tabStudents, shortLabel: t.admin.shortStudents, icon: <Users className="w-4 h-4" /> },
    { id: 'teachers', label: t.admin.tabTeachers, shortLabel: t.admin.shortTeachers, icon: <UserCheck className="w-4 h-4" /> },
    { id: 'groups', label: t.admin.tabGroups, shortLabel: t.admin.shortGroups, icon: <Layers className="w-4 h-4" /> },
    { id: 'journal', label: t.admin.tabJournal, shortLabel: t.admin.shortJournal, icon: <BookOpenCheck className="w-4 h-4" /> },
    { id: 'reports', label: t.admin.tabReports, shortLabel: t.admin.shortReports, icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'results', label: t.admin.tabResults, shortLabel: t.admin.shortResults, icon: <ClipboardCheck className="w-4 h-4" /> },
    { id: 'archive', label: t.admin.tabArchive, shortLabel: t.admin.shortArchive, icon: <Archive className="w-4 h-4" /> },
    { id: 'settings', label: t.admin.tabSettings, shortLabel: t.admin.shortSettings, icon: <Settings className="w-4 h-4" /> },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-8 py-6 pb-24 lg:pb-8 flex flex-col lg:flex-row gap-6">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 shrink-0 flex-col gap-2">
        {onBackToSuperAdmin && (
          <button
            type="button"
            onClick={onBackToSuperAdmin}
            className="mb-2 min-h-[40px] inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{t.admin.backToCenters}</span>
          </button>
        )}

        <div className="p-4 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-2.5 mb-2">
          <div className="pb-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <HamkorLogo variant="auto" className="h-5" alt={t.brand.name} />
            {center.logoUrl && (
              <img
                src={center.logoUrl}
                alt={center.name}
                className="w-7 h-7 rounded-md object-contain bg-white border border-slate-200"
              />
            )}
          </div>
          <div className="space-y-0.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">{t.admin.centerLabel}</div>
            <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {center.name}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {coursesList.length} {t.admin.fromCourses} · {center.isActive ? t.common.active : t.common.inactive}
            </div>
          </div>
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setSearchQuery('');
                  setCourseFilter('all');
                  setSelectedTestFilter('all');
                }}
                className={`w-full min-h-[44px] flex items-center justify-between gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#0943FF] text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-[#EEF4FF] hover:text-[#0132AB] dark:hover:bg-slate-800/80 dark:hover:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-3 min-w-0">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'archive' && totalArchivedCount > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono-tabular ${
                      active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {totalArchivedCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Main Content Viewport */}
      <div className="flex-1 min-w-0 space-y-6">
        {onBackToSuperAdmin && (
          <div className="lg:hidden">
            <button
              type="button"
              onClick={onBackToSuperAdmin}
              className="min-h-[40px] inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t.superAdmin.tabCenters}</span>
            </button>
          </div>
        )}

        {feedback && (
          <div
            className={`p-4 rounded-xl border text-sm flex items-start justify-between gap-3 ${
              feedback.type === 'success'
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
            }`}
          >
            <div className="flex items-start gap-3">
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertCircle className="w-5 h-5 shrink-0 text-red-600 dark:text-red-400" />
              )}
              <span className="leading-relaxed">{feedback.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label={t.common.dismiss}
              className="shrink-0 p-1 rounded-lg opacity-70 hover:opacity-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {platformNotices.some((n) => !n.readByAdmin) && (
          <div className="space-y-2">
            {platformNotices
              .filter((n) => !n.readByAdmin)
              .slice(0, 3)
              .map((notice) => (
                <div
                  key={notice.id}
                  className={`p-4 rounded-xl border text-xs sm:text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    notice.severity === 'critical'
                      ? 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
                      : notice.severity === 'warning'
                        ? 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                        : 'border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-blue-950 dark:text-blue-100'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Bell className="w-4 h-4 shrink-0 mt-0.5 text-[#0943FF] dark:text-[#60A5FA]" />
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-[11px] font-bold uppercase tracking-wide opacity-75">
                        {t.admin.platformNoticesTitle} · {notice.title}
                      </div>
                      <p className="leading-relaxed">{notice.message}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={markingNoticeId === notice.id}
                    onClick={() => {
                      setMarkingNoticeId(notice.id);
                      void updateDoc(doc(db, 'center_notifications', notice.id), {
                        readByAdmin: true,
                        updatedAt: serverTimestamp(),
                      })
                        .catch((err) => {
                          console.error(
                            'Firestore Error:',
                            JSON.stringify(
                              buildFirestoreErrorInfo(
                                err,
                                OperationType.UPDATE,
                                `center_notifications/${notice.id}`
                              )
                            )
                          );
                        })
                        .finally(() => {
                          setMarkingNoticeId((prev) => (prev === notice.id ? null : prev));
                        });
                    }}
                    className="min-h-[34px] px-3 py-1.5 rounded-lg border border-current/25 bg-white/80 dark:bg-slate-900/60 text-xs font-semibold shrink-0 hover:opacity-90 disabled:opacity-50"
                  >
                    {t.admin.markAsRead}
                  </button>
                </div>
              ))}
          </div>
        )}

        {/* TAB 1: DASHBOARD */}
        {activeTab === 'dashboard' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                  {t.admin.dashboardTitle} {center.name}
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {t.admin.dashboardSubtitle}
                </p>
              </div>
              {center.id === 'cambridge_academy' && (
                <button
                  type="button"
                  onClick={handleSeedDemo}
                  disabled={seeding}
                  className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium text-slate-800 dark:text-slate-100 transition-colors whitespace-nowrap"
                >
                  <Database className="w-4 h-4 text-[#0943FF] dark:text-[#60A5FA]" />
                  <span>{seeding ? t.superAdmin.seeding : t.superAdmin.seedDemoBtn}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-1.5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {t.admin.tabStudents}
                </div>
                <div className="text-2xl sm:text-3xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                  {loading ? '—' : students.length}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {t.admin.activeInCenter}
                </div>
              </div>

              <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-1.5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {t.admin.tabTeachers}
                </div>
                <div className="text-2xl sm:text-3xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                  {loading ? '—' : teachers.length}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {t.admin.teachingStaff}
                </div>
              </div>

              <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-1.5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {t.admin.tabGroups}
                </div>
                <div className="text-2xl sm:text-3xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                  {loading ? '—' : groups.length}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {coursesList.length} {t.admin.fromCourses}
                </div>
              </div>

              <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-1.5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {t.admin.avgTestScore}
                </div>
                <div className="text-2xl sm:text-3xl font-bold font-mono-tabular text-[#0943FF] dark:text-[#60A5FA]">
                  {loading ? '—' : `${averageTestScore}%`}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {submissions.length} {t.admin.submissionsCount}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {t.admin.studentsByCourse}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t.admin.currentDistribution}
                  </p>
                </div>
                <CourseChart data={studentsPerCourse} />
              </div>

              <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      {t.admin.recentTestResults}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t.admin.recentSubmissions}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('results')}
                    className="text-xs font-semibold text-[#0943FF] dark:text-[#60A5FA] hover:underline whitespace-nowrap"
                  >
                    {t.admin.viewAllResults}
                  </button>
                </div>

                {submissions.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    {t.admin.noSubmissionsYet}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 pr-4 font-medium">{t.roles.student}</th>
                          <th className="py-2.5 pr-4 font-medium">{t.admin.courseLabel}</th>
                          <th className="py-2.5 text-right font-medium">{t.reports.scoreCol}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {submissions.slice(0, 6).map((sub) => (
                          <tr key={sub.id}>
                            <td className="py-3 pr-4 font-medium text-slate-900 dark:text-slate-100">
                              {sub.studentName}
                            </td>
                            <td className="py-3 pr-4 text-slate-600 dark:text-slate-400">
                              {sub.course}
                            </td>
                            <td className="py-3 text-right font-mono-tabular font-semibold text-slate-900 dark:text-white">
                              {sub.totalScore}/{sub.maxScore} · {sub.percentage}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: STUDENTS CRUD */}
        {activeTab === 'students' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                  {t.admin.tabStudents}
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {students.length} {t.admin.totalCount}
                </p>
              </div>
              <button
                type="button"
                onClick={openAddStudent}
                disabled={groups.length === 0}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] disabled:opacity-50 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{t.admin.newStudent}</span>
              </button>
            </div>

            {groups.length === 0 && (
              <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200">
                {t.admin.needGroupFirst}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.admin.searchStudentsPlaceholder}
                  className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                />
              </div>
              <select
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
              >
                <option value="all">{t.common.allCourses}</option>
                {coursesList.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
              {filteredStudents.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t.admin.noStudentsFound}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                        <th className="py-3 px-4 font-medium">{t.admin.fullName}</th>
                        <th className="py-3 px-4 font-medium">{t.admin.contact}</th>
                        <th className="py-3 px-4 font-medium">{t.admin.groupCourse}</th>
                        <th className="py-3 px-4 text-right font-medium">{t.common.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {paginatedStudents.map((st) => {
                        const canReset =
                          Boolean(st.uid) &&
                          !st.uid.startsWith('demo_') &&
                          !st.uid.startsWith('pending_');
                        return (
                          <tr key={st.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30">
                            <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-white">
                              {st.fullName}
                            </td>
                            <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400 text-xs">
                              <div>{st.email}</div>
                              {st.phone && <div className="font-mono-tabular mt-0.5">{st.phone}</div>}
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300">
                              <span className="font-medium">{st.groupName}</span>
                              <span className="mx-1.5 text-slate-400">·</span>
                              <span className="text-[#0943FF] dark:text-[#60A5FA] font-medium">{st.course}</span>
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <div className="inline-flex items-center gap-1">
                                {canReset && (
                                  <button
                                    type="button"
                                    disabled={resettingUid === st.uid}
                                    onClick={() => handleResetUserTempPassword(st.uid, st.fullName, st.email)}
                                    title={t.admin.newTempPasswordBtn}
                                    className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-[11px] font-medium text-[#0943FF] dark:text-[#60A5FA]"
                                  >
                                    <KeyRound className="w-3.5 h-3.5" />
                                    <span className="hidden sm:inline">{t.admin.newTempPasswordBtn}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditStudent(st)}
                                  aria-label={t.common.edit}
                                  className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-[#0943FF] hover:bg-[#EEF4FF] dark:hover:bg-slate-800"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setArchiveConfirm({
                                      kind: 'student',
                                      id: st.id,
                                      label: st.fullName,
                                    })
                                  }
                                  aria-label={t.common.delete}
                                  className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            {studentsTotalPages > 1 && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {t.common.pageOf} {safeStudentsPage} {t.common.of} {studentsTotalPages} · {filteredStudents.length} {t.common.totalLabel}
                </span>
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safeStudentsPage <= 1}
                    onClick={() => setStudentsPage((p) => Math.max(1, p - 1))}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                  >
                    {t.common.previous}
                  </button>
                  <button
                    type="button"
                    disabled={safeStudentsPage >= studentsTotalPages}
                    onClick={() => setStudentsPage((p) => Math.min(studentsTotalPages, p + 1))}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                  >
                    {t.common.next}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: TEACHERS CRUD */}
        {activeTab === 'teachers' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                  {t.admin.tabTeachers}
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {teachers.length} {t.admin.totalCount}
                </p>
              </div>
              <button
                type="button"
                onClick={openAddTeacher}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{t.admin.newTeacher}</span>
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.admin.searchTeachersPlaceholder}
                  className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                />
              </div>
              <select
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
              >
                <option value="all">{t.common.allCourses}</option>
                {coursesList.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
              {filteredTeachers.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t.admin.noTeachersFound}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                        <th className="py-3 px-4 font-medium">{t.admin.fullName}</th>
                        <th className="py-3 px-4 font-medium">{t.admin.contact}</th>
                        <th className="py-3 px-4 font-medium">{t.admin.subjectsCourses}</th>
                        <th className="py-3 px-4 text-right font-medium">{t.common.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {paginatedTeachers.map((tr) => {
                        const canReset =
                          Boolean(tr.uid) &&
                          !tr.uid.startsWith('demo_') &&
                          !tr.uid.startsWith('pending_');
                        return (
                          <tr key={tr.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30">
                            <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-white">
                              {tr.fullName}
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-400">
                              <div>{tr.email}</div>
                              {tr.phone && <div className="font-mono-tabular mt-0.5">{tr.phone}</div>}
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300">
                              {tr.courses.join(' · ')}
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <div className="inline-flex items-center gap-1">
                                {canReset && (
                                  <button
                                    type="button"
                                    disabled={resettingUid === tr.uid}
                                    onClick={() => handleResetUserTempPassword(tr.uid, tr.fullName, tr.email)}
                                    title={t.admin.newTempPasswordBtn}
                                    className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-[11px] font-medium text-[#0943FF] dark:text-[#60A5FA]"
                                  >
                                    <KeyRound className="w-3.5 h-3.5" />
                                    <span className="hidden sm:inline">{t.admin.newTempPasswordBtn}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditTeacher(tr)}
                                  aria-label={t.common.edit}
                                  className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-[#0943FF] hover:bg-[#EEF4FF] dark:hover:bg-slate-800"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setArchiveConfirm({
                                      kind: 'teacher',
                                      id: tr.id,
                                      label: tr.fullName,
                                    })
                                  }
                                  aria-label={t.common.delete}
                                  className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            {teachersTotalPages > 1 && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {t.common.pageOf} {safeTeachersPage} {t.common.of} {teachersTotalPages} · {filteredTeachers.length} {t.common.totalLabel}
                </span>
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safeTeachersPage <= 1}
                    onClick={() => setTeachersPage((p) => Math.max(1, p - 1))}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                  >
                    {t.common.previous}
                  </button>
                  <button
                    type="button"
                    disabled={safeTeachersPage >= teachersTotalPages}
                    onClick={() => setTeachersPage((p) => Math.min(teachersTotalPages, p + 1))}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                  >
                    {t.common.next}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: GROUPS CRUD */}
        {activeTab === 'groups' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                  {t.admin.tabGroups}
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {groups.length} {t.admin.totalGroupsCount}
                </p>
              </div>
              <button
                type="button"
                onClick={openAddGroup}
                disabled={teachers.length === 0}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] disabled:opacity-50 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{t.admin.newGroup}</span>
              </button>
            </div>

            {teachers.length === 0 && (
              <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200">
                {t.admin.needTeacherFirst}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.admin.searchGroupsPlaceholder}
                  className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                />
              </div>
              <select
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
              >
                <option value="all">{t.common.allCourses}</option>
                {coursesList.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            {filteredGroups.length === 0 ? (
              <div className="p-10 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-center text-sm text-slate-500">
                {t.admin.noGroupsFound}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {paginatedGroups.map((gr) => {
                    const count = students.filter((s) => s.groupId === gr.id).length;
                    return (
                      <div
                        key={gr.id}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-3">
                            <h3 className="text-base font-bold text-slate-900 dark:text-white">
                              {gr.name}
                            </h3>
                            <span className="text-xs font-semibold text-[#0943FF] dark:text-[#60A5FA] shrink-0">
                              {gr.course}
                            </span>
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
                            <div>
                              {t.admin.teacherLabel}:{' '}
                              <span className="font-medium text-slate-800 dark:text-slate-200">
                                {gr.teacherName}
                              </span>
                            </div>
                            <div>{t.admin.schedule}: {gr.schedule}</div>
                            <div className="font-mono-tabular">
                              {t.admin.studentCount}: {count}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() => openEditGroup(gr)}
                            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>{t.common.edit}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setArchiveConfirm({
                                kind: 'group',
                                id: gr.id,
                                label: gr.name,
                              })
                            }
                            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{t.common.delete}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {groupsTotalPages > 1 && (
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                      {t.common.pageOf} {safeGroupsPage} {t.common.of} {groupsTotalPages} · {filteredGroups.length} {t.common.totalLabel}
                    </span>
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        disabled={safeGroupsPage <= 1}
                        onClick={() => setGroupsPage((p) => Math.max(1, p - 1))}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                      >
                        {t.common.previous}
                      </button>
                      <button
                        type="button"
                        disabled={safeGroupsPage >= groupsTotalPages}
                        onClick={() => setGroupsPage((p) => Math.min(groupsTotalPages, p + 1))}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                      >
                        {t.common.next}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB 5: ELECTRONIC JOURNAL */}
        {activeTab === 'journal' && (
          <AdminJournalView
            currentUser={currentUser}
            center={center}
            groups={groups}
            students={students}
          />
        )}

        {/* TAB 6: REPORTS & EXPORT */}
        {activeTab === 'reports' && (
          <ReportsWorkspace
            role="admin"
            currentUser={currentUser}
            center={center}
            groups={groups}
            students={students}
            tests={allTests}
            submissions={submissions}
          />
        )}

        {/* TAB 7: TEST RESULTS */}
        {activeTab === 'results' &&
          (FEATURE_FLAGS.testsEnabled ? (
          <div className="space-y-5">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                {t.admin.tabResults}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400 font-mono-tabular">
                {submissions.length} {t.admin.submissionsCount} · {averageTestScore}%
              </p>
            </div>

            {/* Center Tests Overview */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {t.admin.centerTestsTitle} ({activeTests.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t.admin.centerTestsSubtitle}
                </p>
              </div>
              {activeTests.length === 0 ? (
                <div className="py-4 text-xs text-slate-500 dark:text-slate-400">
                  {t.admin.noTestsInCenter}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {activeTests.map((tst) => {
                    const isPublished =
                      tst.isPublished && (!tst.status || tst.status === 'published');
                    const statusLabel = isPublished
                      ? t.teacher.statusPublished
                      : tst.status === 'unpublished'
                      ? t.teacher.statusHidden
                      : t.teacher.statusDraft;
                    const statusClass = isPublished
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900'
                      : tst.status === 'unpublished'
                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
                    const grpLabel =
                      tst.groupId === 'all'
                        ? t.teacher.allCourseGroups
                        : groups.find((g) => g.id === tst.groupId)?.name ?? tst.groupId;
                    const selected = selectedTestFilter === tst.id;

                    return (
                      <button
                        key={tst.id}
                        type="button"
                        onClick={() =>
                          setSelectedTestFilter((prev) => (prev === tst.id ? 'all' : tst.id))
                        }
                        className={`text-left p-3.5 rounded-xl border transition-colors space-y-1.5 ${
                          selected
                            ? 'border-[#0943FF] bg-[#EEF4FF]/60 dark:bg-[#0943FF]/15'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-semibold text-[#0943FF] dark:text-[#60A5FA] truncate">
                            {tst.course} · {grpLabel}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 ${statusClass}`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {tst.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {tst.teacherName} · {tst.questions.length} {t.teacher.questionsCount}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.admin.searchResultsPlaceholder}
                  className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                />
              </div>
              <select
                value={selectedTestFilter}
                onChange={(e) => setSelectedTestFilter(e.target.value)}
                aria-label={t.admin.filterByTest}
                className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
              >
                <option value="all">{t.admin.allTestsFilter}</option>
                {activeTests.map((tst) => (
                  <option key={tst.id} value={tst.id}>
                    {tst.title}
                  </option>
                ))}
              </select>
              <select
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
              >
                <option value="all">{t.common.allCourses}</option>
                {coursesList.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
              {filteredSubmissions.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t.admin.noResultsFound}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                        <th className="py-3 px-4 font-medium">{t.roles.student}</th>
                        <th className="py-3 px-4 font-medium">{t.reports.testCol}</th>
                        <th className="py-3 px-4 font-medium">{t.reports.courseCol}</th>
                        <th className="py-3 px-4 font-medium">{t.reports.statusCol}</th>
                        <th className="py-3 px-4 text-right font-medium">{t.reports.scoreCol}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {paginatedSubmissions.map((sub) => (
                        <tr key={sub.id}>
                          <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-white">
                            {sub.studentName}
                          </td>
                          <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">
                            {sub.testTitle}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-400">
                            {sub.course}
                          </td>
                          <td className="py-3.5 px-4 text-xs">
                            <span
                              className={
                                sub.status === 'graded'
                                  ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                  : 'text-amber-700 dark:text-amber-400 font-medium'
                              }
                            >
                              {sub.status === 'graded' ? t.admin.statusGraded : t.admin.statusPending}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono-tabular font-semibold text-slate-900 dark:text-white">
                            {sub.totalScore}/{sub.maxScore} · {sub.percentage}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            {resultsTotalPages > 1 && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {t.common.pageOf} {safeResultsPage} {t.common.of} {resultsTotalPages} · {filteredSubmissions.length} {t.common.totalLabel}
                </span>
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safeResultsPage <= 1}
                    onClick={() => setResultsPage((p) => Math.max(1, p - 1))}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                  >
                    {t.common.previous}
                  </button>
                  <button
                    type="button"
                    disabled={safeResultsPage >= resultsTotalPages}
                    onClick={() => setResultsPage((p) => Math.min(resultsTotalPages, p + 1))}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                  >
                    {t.common.next}
                  </button>
                </div>
              </div>
            )}
          </div>
          ) : (
            <UnderDevelopmentView
              sectionTitle={t.admin.tabResults}
              onBack={() => setActiveTab('dashboard')}
              icon={<ClipboardCheck className="w-8 h-8" />}
            />
          ))}

        {/* TAB 8: ARCHIVE (30-DAY SOFT DELETE) */}
        {activeTab === 'archive' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                {t.admin.archiveTitle}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t.admin.archiveSubtitle}
              </p>
            </div>

            {totalArchivedCount === 0 ? (
              <div className="p-10 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-center text-sm text-slate-500">
                {t.admin.archiveEmpty}
              </div>
            ) : (
              <div className="space-y-5">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={archiveSearch}
                    onChange={(e) => setArchiveSearch(e.target.value)}
                    placeholder={t.common.search}
                    className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                  />
                </div>

                {filteredArchivedStudents.length === 0 &&
                  filteredArchivedTeachers.length === 0 &&
                  filteredArchivedGroups.length === 0 &&
                  filteredArchivedTests.length === 0 &&
                  filteredArchivedJournalEntries.length === 0 && (
                    <div className="p-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-center text-sm text-slate-500">
                      {t.common.noData}
                    </div>
                  )}

                {filteredArchivedStudents.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-3">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t.admin.archiveCategoryStudents} ({filteredArchivedStudents.length})
                    </h2>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredArchivedStudents.map((st) => (
                        <div key={st.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">{st.fullName}</div>
                            <div className="text-xs text-slate-500">{st.groupName} · {st.course}</div>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className="text-xs font-mono-tabular text-amber-700 dark:text-amber-400">
                              {daysRemainingUntilPurge(st.deletedAt)} {t.common.daysLeft}
                            </span>
                            <button
                              type="button"
                              disabled={restoringKey !== null}
                              onClick={() => handleRestoreStudent(st)}
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold"
                            >
                              <ArchiveRestore className="w-3.5 h-3.5" />
                              <span>{t.common.restore}</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {filteredArchivedTeachers.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-3">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t.admin.archiveCategoryTeachers} ({filteredArchivedTeachers.length})
                    </h2>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredArchivedTeachers.map((tr) => (
                        <div key={tr.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">{tr.fullName}</div>
                            <div className="text-xs text-slate-500">{tr.email}</div>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className="text-xs font-mono-tabular text-amber-700 dark:text-amber-400">
                              {daysRemainingUntilPurge(tr.deletedAt)} {t.common.daysLeft}
                            </span>
                            <button
                              type="button"
                              disabled={restoringKey !== null}
                              onClick={() => handleRestoreTeacher(tr)}
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold"
                            >
                              <ArchiveRestore className="w-3.5 h-3.5" />
                              <span>{t.common.restore}</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {filteredArchivedGroups.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-3">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t.admin.archiveCategoryGroups} ({filteredArchivedGroups.length})
                    </h2>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredArchivedGroups.map((gr) => (
                        <div key={gr.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">{gr.name}</div>
                            <div className="text-xs text-slate-500">{gr.course} · {gr.teacherName}</div>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className="text-xs font-mono-tabular text-amber-700 dark:text-amber-400">
                              {daysRemainingUntilPurge(gr.deletedAt)} {t.common.daysLeft}
                            </span>
                            <button
                              type="button"
                              disabled={restoringKey !== null}
                              onClick={() => handleRestoreGroup(gr)}
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold"
                            >
                              <ArchiveRestore className="w-3.5 h-3.5" />
                              <span>{t.common.restore}</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {filteredArchivedTests.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-3">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t.admin.archiveCategoryTests} ({filteredArchivedTests.length})
                    </h2>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredArchivedTests.map((tst) => (
                        <div key={tst.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">{tst.title}</div>
                            <div className="text-xs text-slate-500">{tst.course} · {tst.teacherName}</div>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className="text-xs font-mono-tabular text-amber-700 dark:text-amber-400">
                              {daysRemainingUntilPurge(tst.deletedAt)} {t.common.daysLeft}
                            </span>
                            <button
                              type="button"
                              disabled={restoringKey !== null}
                              onClick={() => handleRestoreTest(tst)}
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold"
                            >
                              <ArchiveRestore className="w-3.5 h-3.5" />
                              <span>{t.common.restore}</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {filteredArchivedJournalEntries.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-3">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t.admin.archiveCategoryJournal} ({filteredArchivedJournalEntries.length})
                    </h2>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredArchivedJournalEntries.map((entry) => (
                        <div key={entry.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">{entry.studentName}</div>
                            <div className="text-xs font-mono-tabular text-slate-500">{entry.date}</div>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className="text-xs font-mono-tabular text-amber-700 dark:text-amber-400">
                              {daysRemainingUntilPurge(entry.deletedAt)} {t.common.daysLeft}
                            </span>
                            <button
                              type="button"
                              disabled={restoringKey !== null}
                              onClick={() => handleRestoreJournalEntry(entry)}
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold"
                            >
                              <ArchiveRestore className="w-3.5 h-3.5" />
                              <span>{t.common.restore}</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 9: SETTINGS & AUDIT LOG */}
        {activeTab === 'settings' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                {t.admin.settingsTitle}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t.admin.settingsSubtitle}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
              <div className="flex items-center gap-4">
                {center.logoUrl && (
                  <img
                    src={center.logoUrl}
                    alt={center.name}
                    className="w-12 h-12 rounded-xl object-contain bg-white border border-slate-200"
                  />
                )}
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {t.admin.centerInfoTitle}
                  </h2>
                  <p className="text-xs text-slate-500 font-mono-tabular">
                    {center.name} · ID: {center.id}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {coursesList.map((c) => (
                  <span
                    key={c}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    {c}
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
              <div className="p-5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
                <History className="w-4 h-4 text-[#0943FF]" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {t.admin.auditLogTitle}
                </h2>
              </div>

              {auditLogs.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t.admin.auditLogEmpty}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                        <th className="py-3 px-4 font-medium">{t.admin.auditActor}</th>
                        <th className="py-3 px-4 font-medium">{t.admin.auditAction}</th>
                        <th className="py-3 px-4 font-medium">{t.admin.auditTarget}</th>
                        <th className="py-3 px-4 font-medium text-right">{t.admin.auditWhen}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {paginatedAuditLogs.map((log) => (
                        <tr key={log.id}>
                          <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">
                            {log.actorName}{' '}
                            <span className="text-[11px] text-slate-400">({log.actorRole})</span>
                          </td>
                          <td className="py-3 px-4 font-mono-tabular font-semibold text-[#0943FF] dark:text-[#60A5FA]">
                            {log.action}
                          </td>
                          <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                            [{log.entityType}] {log.entityName}
                            {log.details ? ` · ${log.details}` : ''}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular text-slate-500">
                            {formatAuditTime(log.createdAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            {auditTotalPages > 1 && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {t.common.pageOf} {safeAuditPage} {t.common.of} {auditTotalPages} · {auditLogs.length} {t.common.totalLabel}
                </span>
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safeAuditPage <= 1}
                    onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                  >
                    {t.common.previous}
                  </button>
                  <button
                    type="button"
                    disabled={safeAuditPage >= auditTotalPages}
                    onClick={() => setAuditPage((p) => Math.min(auditTotalPages, p + 1))}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                  >
                    {t.common.next}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Mobile Bottom Tab Navigation (4 primary + More sheet) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 h-16">
        {navItems
          .filter((item) =>
            ['dashboard', 'students', 'journal', 'reports'].includes(item.id)
          )
          .map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setSearchQuery('');
                  setCourseFilter('all');
                  setSelectedTestFilter('all');
                  setMobileMoreOpen(false);
                }}
                className={`flex flex-col items-center justify-center gap-1 min-h-[44px] px-1 text-[10px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'text-[#0943FF] dark:text-[#60A5FA] font-semibold'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.icon}
                <span className="truncate max-w-[68px]">{item.shortLabel}</span>
              </button>
            );
          })}
        <button
          type="button"
          onClick={() => setMobileMoreOpen((prev) => !prev)}
          className={`relative flex flex-col items-center justify-center gap-1 min-h-[44px] px-1 text-[10px] font-medium transition-colors whitespace-nowrap ${
            mobileMoreOpen ||
            ['teachers', 'groups', 'results', 'archive', 'settings'].includes(activeTab)
              ? 'text-[#0943FF] dark:text-[#60A5FA] font-semibold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <MoreHorizontal className="w-4 h-4" />
          <span className="truncate max-w-[68px]">{t.common.more}</span>
          {totalArchivedCount > 0 && (
            <span className="absolute top-2 right-4 w-2 h-2 rounded-md bg-amber-500" />
          )}
        </button>
      </nav>

      {/* Mobile "More" Sections Sheet */}
      {mobileMoreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-end"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full rounded-t-2xl bg-white dark:bg-[#0F172A] border-t border-slate-200 dark:border-slate-800 p-4 pb-6 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <span className="text-sm font-bold text-slate-900 dark:text-white">
                {t.admin.moreSections}
              </span>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                aria-label={t.common.close}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-1">
              {navItems
                .filter((item) =>
                  ['teachers', 'groups', 'results', 'archive', 'settings'].includes(item.id)
                )
                .map((item) => {
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setSearchQuery('');
                        setCourseFilter('all');
                        setSelectedTestFilter('all');
                        setMobileMoreOpen(false);
                      }}
                      className={`w-full min-h-[44px] flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                        active
                          ? 'bg-[#0943FF] text-white'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="inline-flex items-center gap-3">
                        {item.icon}
                        <span>{item.label}</span>
                      </span>
                      {item.id === 'archive' && totalArchivedCount > 0 && (
                        <span
                          className={`px-2 py-0.5 rounded-md text-xs font-mono-tabular ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {totalArchivedCount}
                        </span>
                      )}
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Student Add/Edit */}
      {studentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-4">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {editingStudent ? t.admin.editStudentTitle : t.admin.addStudentTitle}
              </h3>
              <button
                type="button"
                disabled={savingStudent}
                onClick={() => setStudentModalOpen(false)}
                aria-label={t.common.close}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveStudent} className="space-y-4">
              {studentModalError && (
                <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <span>{studentModalError}</span>
                </div>
              )}

              {archivedStudentGroupWarning && (
                <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>{t.admin.archivedGroupWarning}</span>
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.admin.fullName}
                </label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                  value={stFullName}
                  onChange={(e) => setStFullName(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              {!editingStudent && (
                <>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.admin.emailOptionalHint}
                    </label>
                    <input
                      type="text"
                      maxLength={BLUEPRINT_LIMITS.EMAIL_MAX}
                      value={stEmail}
                      onChange={(e) => setStEmail(e.target.value)}
                      placeholder={t.auth.emailPlaceholder}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        {t.auth.passwordLabel} ({t.common.optional})
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setStPassword(generateStrongPassword(12));
                          setStShowPassword(true);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0943FF] dark:text-[#60A5FA] hover:underline"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Сгенерировать</span>
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={stShowPassword ? 'text' : 'password'}
                        maxLength={128}
                        value={stPassword}
                        onChange={(e) => setStPassword(e.target.value)}
                        placeholder={t.forcePassword.minLengthHint}
                        className="w-full min-h-[42px] pl-3.5 pr-10 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() => setStShowPassword((v) => !v)}
                        aria-label={stShowPassword ? t.auth.hidePassword : t.auth.showPassword}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        {stShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.admin.phoneOptional}
                </label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.PHONE_MAX}
                  value={stPhone}
                  onChange={(e) => setStPhone(e.target.value)}
                  placeholder="+992 ..."
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.admin.groupLabel}
                </label>
                <select
                  required
                  value={stGroupId}
                  onChange={(e) => setStGroupId(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.course})
                    </option>
                  ))}
                </select>
              </div>

              {!editingStudent && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{t.admin.emailAutoNote}</p>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={savingStudent}
                  onClick={() => setStudentModalOpen(false)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingStudent}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {savingStudent ? t.admin.saving : t.admin.saveBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Teacher Add/Edit */}
      {teacherModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-4">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {editingTeacher ? t.admin.editTeacherTitle : t.admin.addTeacherTitle}
              </h3>
              <button
                type="button"
                disabled={savingTeacher}
                onClick={() => setTeacherModalOpen(false)}
                aria-label={t.common.close}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveTeacher} className="space-y-4">
              {teacherModalError && (
                <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <span>{teacherModalError}</span>
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.admin.fullName}
                </label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                  value={trFullName}
                  onChange={(e) => setTrFullName(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              {!editingTeacher && (
                <>
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.admin.emailOptionalHint}
                    </label>
                    <input
                      type="text"
                      maxLength={BLUEPRINT_LIMITS.EMAIL_MAX}
                      value={trEmail}
                      onChange={(e) => setTrEmail(e.target.value)}
                      placeholder={t.auth.emailPlaceholder}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        {t.auth.passwordLabel} ({t.common.optional})
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setTrPassword(generateStrongPassword(12));
                          setTrShowPassword(true);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0943FF] dark:text-[#60A5FA] hover:underline"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Сгенерировать</span>
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={trShowPassword ? 'text' : 'password'}
                        maxLength={128}
                        value={trPassword}
                        onChange={(e) => setTrPassword(e.target.value)}
                        placeholder={t.forcePassword.minLengthHint}
                        className="w-full min-h-[42px] pl-3.5 pr-10 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() => setTrShowPassword((v) => !v)}
                        aria-label={trShowPassword ? t.auth.hidePassword : t.auth.showPassword}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        {trShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.admin.phoneOptional}
                </label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.PHONE_MAX}
                  value={trPhone}
                  onChange={(e) => setTrPhone(e.target.value)}
                  placeholder="+992 ..."
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.admin.coursesLabel}
                </label>
                <div className="flex flex-wrap gap-2">
                  {coursesList.map((c) => {
                    const selected = trCourses.includes(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => toggleTeacherCourse(c)}
                        className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          selected
                            ? 'bg-[#0943FF] border-[#0943FF] text-white'
                            : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {c}
                      </button>
                    );
                  })}
                </div>
              </div>

              {!editingTeacher && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{t.admin.emailAutoNote}</p>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={savingTeacher}
                  onClick={() => setTeacherModalOpen(false)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingTeacher}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {savingTeacher ? t.admin.saving : t.admin.saveBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Group Add/Edit */}
      {groupModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-5">
            <div className="flex items-center justify-between gap-4">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {editingGroup ? t.admin.editGroupTitle : t.admin.addGroupTitle}
              </h3>
              <button
                type="button"
                disabled={savingGroup}
                onClick={() => setGroupModalOpen(false)}
                aria-label={t.common.close}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveGroup} className="space-y-4">
              {groupModalError && (
                <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <span>{groupModalError}</span>
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.admin.groupLabel}
                </label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                  value={grName}
                  onChange={(e) => setGrName(e.target.value)}
                  placeholder="English Intermediate B1"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.admin.courseLabel}
                </label>
                <select
                  value={grCourse}
                  onChange={(e) => setGrCourse(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                >
                  {coursesList.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.admin.teacherLabel}
                </label>
                <select
                  required
                  value={grTeacherId}
                  onChange={(e) => setGrTeacherId(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                >
                  {teachers.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.fullName} ({tr.courses.join(', ')})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.admin.scheduleLabel}
                </label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.SCHEDULE_MAX}
                  value={grSchedule}
                  onChange={(e) => setGrSchedule(e.target.value)}
                  placeholder={t.admin.schedulePlaceholder}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={savingGroup}
                  onClick={() => setGroupModalOpen(false)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingGroup}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {savingGroup ? t.admin.saving : t.admin.saveBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Super Admin Custom Password Change Modal */}
      {pwdChangeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  Изменить пароль
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {pwdChangeTarget.fullName} · {pwdChangeTarget.email}
                </p>
              </div>
              <button
                type="button"
                disabled={pwdChangeBusy}
                onClick={() => setPwdChangeTarget(null)}
                aria-label={t.common.close}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleConfirmSuperAdminPwdChange} className="space-y-4">
              {pwdChangeError && (
                <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <span>{pwdChangeError}</span>
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.forcePassword.newPassword}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setPwdChangeValue(generateStrongPassword(12));
                      setPwdChangeShow(true);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0943FF] dark:text-[#60A5FA] hover:underline"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Сгенерировать</span>
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={pwdChangeShow ? 'text' : 'password'}
                    required
                    minLength={8}
                    maxLength={128}
                    value={pwdChangeValue}
                    onChange={(e) => setPwdChangeValue(e.target.value)}
                    className="w-full min-h-[42px] pl-3.5 pr-10 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setPwdChangeShow((v) => !v)}
                    aria-label={pwdChangeShow ? t.auth.hidePassword : t.auth.showPassword}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    {pwdChangeShow ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pwdChangeForce}
                  onChange={(e) => setPwdChangeForce(e.target.checked)}
                  className="rounded border-slate-300 text-[#0943FF] focus:ring-[#0943FF]"
                />
                <span>Потребовать смену пароля при следующем входе</span>
              </label>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={pwdChangeBusy}
                  onClick={() => setPwdChangeTarget(null)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={pwdChangeBusy}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {pwdChangeBusy ? t.admin.saving : t.admin.saveBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* One-time Temp Password Modal */}
      {tempPwdModal && (
        <TempPasswordModal
          isOpen={true}
          fullName={tempPwdModal.fullName}
          email={tempPwdModal.email}
          tempPassword={tempPwdModal.tempPassword}
          onClose={() => setTempPwdModal(null)}
        />
      )}

      {/* Confirm Soft-Delete Modal */}
      {archiveConfirm && (
        <ConfirmArchiveModal
          isOpen={true}
          title={t.admin.deleteConfirmTitle}
          description={t.admin.deleteConfirmObjectDesc}
          entityName={archiveConfirm.label}
          busy={archivingBusy}
          onCancel={() => setArchiveConfirm(null)}
          onConfirm={handleConfirmArchive}
        />
      )}
    </div>
  );
}
