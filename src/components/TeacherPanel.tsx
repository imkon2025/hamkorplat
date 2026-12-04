import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  BarChart3,
  BookOpenCheck,
  Calendar,
  CheckCircle2,
  EyeOff,
  FileText,
  Layers,
  Pencil,
  Plus,
  Save,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildFirestoreErrorInfo,
  getCenterDb,
  OperationType,
} from '../firebase';
import {
  AnswerKeyItem,
  AttendanceRecord,
  AttendanceStatus,
  BLUEPRINT_LIMITS,
  Center,
  GradeRecord,
  Group,
  Student,
  TestAnswerKey,
  TestQuestion,
  TestStatus,
  TestSubmission,
  UserAccount,
  WeeklyTest,
} from '../types';
import { useTranslation } from '../i18n/LanguageContext';
import {
  callGradeWrittenSubmission,
  extractCloudFunctionError,
} from '../services/cloudFunctions';
import { daysRemainingUntilPurge, logAuditEvent } from '../utils/auditLog';
import {
  formatTimestampLocalDate,
  getLocalDateString,
  toTimestampMillis,
} from '../utils/date';
import { ConfirmArchiveModal } from './ConfirmArchiveModal';
import { HamkorLogo } from './HamkorLogo';
import { ReportsWorkspace } from './ReportsWorkspace';
import { UnderDevelopmentView } from './UnderDevelopmentView';
import { FEATURE_FLAGS } from '../config/featureFlags';

function formatDateLabel(ts: unknown): string {
  if (!ts) return '';
  const formatted = formatTimestampLocalDate(ts);
  return formatted === '—' ? '' : formatted;
}

interface DraftQuestionInput {
  id: string;
  type: 'mcq' | 'written';
  prompt: string;
  options: [string, string, string, string];
  correctIndex: number;
  sampleAnswer: string;
  points: number;
}

const createEmptyQuestion = (index: number): DraftQuestionInput => ({
  id: `q_${Date.now()}_${index}`,
  type: 'mcq',
  prompt: '',
  options: ['', '', '', ''],
  correctIndex: 0,
  sampleAnswer: '',
  points: 20,
});

type TeacherTab = 'journal' | 'groups' | 'tests' | 'archive' | 'reports';

interface TeacherPanelProps {
  currentUser: UserAccount;
  center: Center;
}

interface DraftJournalRow {
  status: AttendanceStatus;
  score: string;
  comment: string;
}

export function TeacherPanel({ currentUser, center }: TeacherPanelProps) {
  const { t } = useTranslation();
  const centerDb = useMemo(() => getCenterDb(center), [center]);
  const journalLoadErrorRef = useRef(t.teacher.journalLoadError);
  journalLoadErrorRef.current = t.teacher.journalLoadError;
  const [activeTab, setActiveTab] = useState<TeacherTab>('journal');
  const [rawGroups, setRawGroups] = useState<Group[]>([]);
  const [rawStudents, setRawStudents] = useState<Student[]>([]);
  const [rawTests, setRawTests] = useState<WeeklyTest[]>([]);
  const [rawSubmissions, setRawSubmissions] = useState<TestSubmission[]>([]);
  const [rawAttendanceDocs, setRawAttendanceDocs] = useState<AttendanceRecord[]>([]);
  const [rawGradeDocs, setRawGradeDocs] = useState<GradeRecord[]>([]);

  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [journalDate, setJournalDate] = useState(() => getLocalDateString());
  const [journalDraft, setJournalDraft] = useState<Record<string, DraftJournalRow>>({});
  const [existingAttendanceIds, setExistingAttendanceIds] = useState<Set<string>>(new Set());
  const [existingGradeIds, setExistingGradeIds] = useState<Set<string>>(new Set());
  const [activeRowIds, setActiveRowIds] = useState<Set<string>>(new Set());
  const [loadingJournal, setLoadingJournal] = useState(false);
  const [savingJournal, setSavingJournal] = useState(false);

  // Create / Edit test modal
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [editingTest, setEditingTest] = useState<WeeklyTest | null>(null);
  const [editingKeyExists, setEditingKeyExists] = useState(true);
  const [initialQuestionIds, setInitialQuestionIds] = useState<string[]>([]);
  const [loadingEditTest, setLoadingEditTest] = useState(false);
  const [testTitle, setTestTitle] = useState('');
  const [testDescription, setTestDescription] = useState('');
  const [testGroupId, setTestGroupId] = useState('');
  const [testCourse, setTestCourse] = useState('');
  const [testDuration, setTestDuration] = useState(15);
  const [testDueDate, setTestDueDate] = useState('');
  const [draftQuestions, setDraftQuestions] = useState<DraftQuestionInput[]>([
    createEmptyQuestion(1),
  ]);
  const [savingTest, setSavingTest] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [togglingTestId, setTogglingTestId] = useState<string | null>(null);

  // Manual grading / submission inspection modal
  const [submissionFilter, setSubmissionFilter] = useState<'all' | 'pending_review' | 'graded'>('all');
  const [submissionsPage, setSubmissionsPage] = useState(1);
  const [groupsSearch, setGroupsSearch] = useState('');
  const [gradingSub, setGradingSub] = useState<TestSubmission | null>(null);
  const [manualPoints, setManualPoints] = useState<Record<string, string>>({});
  const [savingManualGrade, setSavingManualGrade] = useState(false);
  const [gradingModalError, setGradingModalError] = useState<string | null>(null);

  // Confirm Archive modal
  const [archiveTarget, setArchiveTarget] = useState<{
    kind: 'test' | 'journal';
    id: string;
    label: string;
  } | null>(null);
  const [archivingBusy, setArchivingBusy] = useState(false);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let isMounted = true;
    setRawGroups([]);
    setRawStudents([]);
    setRawTests([]);
    setRawSubmissions([]);
    setRawAttendanceDocs([]);
    setRawGradeDocs([]);

    const unsubGroups = onSnapshot(
      query(
        collection(centerDb, 'groups'),
        where('centerId', '==', center.id),
        where('teacherUid', '==', currentUser.uid)
      ),
      (snap) => {
        if (!isMounted) return;
        const list = snap.docs.map((d) => d.data() as Group);
        list.sort((a, b) => a.name.localeCompare(b.name));
        setRawGroups(list);
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'groups')));
      }
    );

    const unsubStudents = onSnapshot(
      query(
        collection(centerDb, 'students'),
        where('centerId', '==', center.id),
        where('teacherUid', '==', currentUser.uid)
      ),
      (snap) => {
        if (!isMounted) return;
        const list = snap.docs.map((d) => d.data() as Student);
        list.sort((a, b) => a.fullName.localeCompare(b.fullName));
        setRawStudents(list);
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'students')));
      }
    );

    const unsubTests = onSnapshot(
      query(
        collection(centerDb, 'tests'),
        where('centerId', '==', center.id),
        where('teacherUid', '==', currentUser.uid)
      ),
      (snap) => {
        if (isMounted) setRawTests(snap.docs.map((d) => d.data() as WeeklyTest));
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'tests')));
      }
    );

    const unsubSubs = onSnapshot(
      query(
        collection(centerDb, 'test_submissions'),
        where('centerId', '==', center.id),
        where('teacherUid', '==', currentUser.uid)
      ),
      (snap) => {
        if (isMounted) setRawSubmissions(snap.docs.map((d) => d.data() as TestSubmission));
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'test_submissions')));
      }
    );

    const unsubAtt = onSnapshot(
      query(
        collection(centerDb, 'attendance'),
        where('centerId', '==', center.id),
        where('teacherId', '==', currentUser.uid)
      ),
      (snap) => {
        if (isMounted) setRawAttendanceDocs(snap.docs.map((d) => d.data() as AttendanceRecord));
      },
      (err) => {
        console.error(
          'Firestore Error:',
          JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'attendance'))
        );
        if (isMounted) setFeedback({ type: 'error', text: journalLoadErrorRef.current });
      }
    );

    const unsubGrades = onSnapshot(
      query(
        collection(centerDb, 'grades'),
        where('centerId', '==', center.id),
        where('teacherId', '==', currentUser.uid)
      ),
      (snap) => {
        if (isMounted) setRawGradeDocs(snap.docs.map((d) => d.data() as GradeRecord));
      },
      (err) => {
        console.error(
          'Firestore Error:',
          JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'grades'))
        );
        if (isMounted) setFeedback({ type: 'error', text: journalLoadErrorRef.current });
      }
    );

    return () => {
      isMounted = false;
      unsubGroups();
      unsubStudents();
      unsubTests();
      unsubSubs();
      unsubAtt();
      unsubGrades();
    };
  }, [center.id, centerDb, currentUser.uid]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (testModalOpen && !savingTest) {
        setTestModalOpen(false);
        setEditingTest(null);
      } else if (gradingSub && !savingManualGrade) {
        setGradingSub(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [testModalOpen, savingTest, gradingSub, savingManualGrade]);

  const groups = useMemo(() => rawGroups.filter((g) => g.archived !== true), [rawGroups]);
  const students = useMemo(() => rawStudents.filter((s) => s.archived !== true), [rawStudents]);
  const tests = useMemo(() => rawTests.filter((tst) => tst.archived !== true), [rawTests]);
  const submissions = useMemo(
    () =>
      [...rawSubmissions.filter((s) => s.archived !== true)].sort(
        (a, b) =>
          toTimestampMillis(b.submittedAt ?? b.gradedAt) -
          toTimestampMillis(a.submittedAt ?? a.gradedAt)
      ),
    [rawSubmissions]
  );
  const filteredSubmissions = useMemo(() => {
    if (submissionFilter === 'all') return submissions;
    return submissions.filter((s) => s.status === submissionFilter);
  }, [submissions, submissionFilter]);

  const SUBMISSIONS_PAGE_SIZE = 20;
  useEffect(() => {
    setSubmissionsPage(1);
  }, [submissionFilter, activeTab]);

  const submissionsTotalPages = Math.max(
    1,
    Math.ceil(filteredSubmissions.length / SUBMISSIONS_PAGE_SIZE)
  );
  const safeSubmissionsPage = Math.min(submissionsPage, submissionsTotalPages);
  const paginatedSubmissions = useMemo(
    () =>
      filteredSubmissions.slice(
        (safeSubmissionsPage - 1) * SUBMISSIONS_PAGE_SIZE,
        safeSubmissionsPage * SUBMISSIONS_PAGE_SIZE
      ),
    [filteredSubmissions, safeSubmissionsPage]
  );

  const filteredMyGroups = useMemo(() => {
    const q = groupsSearch.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((gr) => {
      if (
        gr.name.toLowerCase().includes(q) ||
        gr.course.toLowerCase().includes(q) ||
        gr.schedule.toLowerCase().includes(q)
      ) {
        return true;
      }
      return students.some(
        (s) => s.groupId === gr.id && s.fullName.toLowerCase().includes(q)
      );
    });
  }, [groups, students, groupsSearch]);

  const archivedTests = useMemo(
    () =>
      rawTests
        .filter((tst) => tst.archived === true)
        .sort((a, b) => toTimestampMillis(b.deletedAt) - toTimestampMillis(a.deletedAt)),
    [rawTests]
  );

  const archivedJournalEntries = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        studentName: string;
        groupId: string;
        date: string;
        status?: AttendanceStatus;
        score?: number;
        deletedAt: unknown;
      }
    >();

    for (const a of rawAttendanceDocs) {
      if (a.archived === true) {
        map.set(a.id, {
          id: a.id,
          studentName: a.studentName,
          groupId: a.groupId,
          date: a.date,
          status: a.status,
          deletedAt: a.deletedAt,
        });
      }
    }
    for (const g of rawGradeDocs) {
      if (g.archived === true) {
        const existing = map.get(g.id);
        map.set(g.id, {
          id: g.id,
          studentName: g.studentName,
          groupId: g.groupId,
          date: g.date,
          status: existing?.status,
          score: g.score,
          deletedAt: existing?.deletedAt || g.deletedAt,
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => toTimestampMillis(b.deletedAt) - toTimestampMillis(a.deletedAt)
    );
  }, [rawAttendanceDocs, rawGradeDocs]);

  useEffect(() => {
    if (groups.length === 0) return;
    if (!selectedGroupId || !groups.some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId(groups[0].id);
    }
    if (!testGroupId || (testGroupId !== 'all' && !groups.some((g) => g.id === testGroupId))) {
      setTestGroupId(groups[0].id);
      setTestCourse((prev) => prev || groups[0].course);
    }
  }, [groups, selectedGroupId, testGroupId]);

  const teacherCourses = useMemo(() => {
    const set = new Set<string>(groups.map((g) => g.course).filter(Boolean));
    if (set.size === 0 && center.courses?.length) {
      center.courses.forEach((c) => set.add(c));
    }
    return Array.from(set);
  }, [groups, center.courses]);

  const sortedTests = useMemo(() => {
    return [...tests].sort(
      (a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt)
    );
  }, [tests]);

  const groupStudents = useMemo(
    () => students.filter((s) => s.groupId === selectedGroupId),
    [students, selectedGroupId]
  );
  const groupStudentsRef = useRef(groupStudents);
  groupStudentsRef.current = groupStudents;
  const groupStudentIdsKey = useMemo(
    () => groupStudents.map((s) => `${s.id}:${s.fullName}`).join('|'),
    [groupStudents]
  );

  const recentDates = useMemo(() => {
    if (!selectedGroupId) return [];
    const uniqueDates = Array.from(
      new Set(
        rawAttendanceDocs
          .filter((a) => a.groupId === selectedGroupId && a.archived !== true)
          .map((a) => a.date)
      )
    ).sort((a, b) => b.localeCompare(a));
    return uniqueDates.slice(0, 7);
  }, [rawAttendanceDocs, selectedGroupId]);

  // Load attendance + grades for selected group & date (tracks raw IDs even if archived so re-save restores)
  useEffect(() => {
    if (!selectedGroupId || !journalDate) return;
    let active = true;

    const loadDateJournal = async () => {
      setLoadingJournal(true);
      try {
        const [attSnap, gradeSnap] = await Promise.all([
          getDocs(
            query(
              collection(centerDb, 'attendance'),
              where('centerId', '==', center.id),
              where('teacherId', '==', currentUser.uid),
              where('groupId', '==', selectedGroupId),
              where('date', '==', journalDate)
            )
          ),
          getDocs(
            query(
              collection(centerDb, 'grades'),
              where('centerId', '==', center.id),
              where('teacherId', '==', currentUser.uid),
              where('groupId', '==', selectedGroupId),
              where('date', '==', journalDate)
            )
          ),
        ]);

        if (!active) return;

        const attMap: Record<string, AttendanceRecord> = {};
        const attIds = new Set<string>();
        const activeIds = new Set<string>();
        attSnap.docs.forEach((d) => {
          const rec = d.data() as AttendanceRecord;
          attIds.add(rec.id);
          if (rec.archived !== true) {
            attMap[rec.studentId] = rec;
            activeIds.add(rec.id);
          }
        });

        const grMap: Record<string, GradeRecord> = {};
        const grIds = new Set<string>();
        gradeSnap.docs.forEach((d) => {
          const rec = d.data() as GradeRecord;
          grIds.add(rec.id);
          if (rec.archived !== true) {
            grMap[rec.studentId] = rec;
            activeIds.add(rec.id);
          }
        });

        const nextDraft: Record<string, DraftJournalRow> = {};
        for (const st of groupStudentsRef.current) {
          const att = attMap[st.id];
          const gr = grMap[st.id];
          nextDraft[st.id] = {
            status: att ? att.status : 'present',
            score: gr ? String(gr.score) : '',
            comment: gr ? gr.comment : '',
          };
        }

        setExistingAttendanceIds(attIds);
        setExistingGradeIds(grIds);
        setActiveRowIds(activeIds);
        setJournalDraft(nextDraft);
      } catch (err) {
        console.error(
          'Firestore Error:',
          JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'attendance_grades'))
        );
        if (active) {
          setFeedback({ type: 'error', text: journalLoadErrorRef.current });
        }
      } finally {
        if (active) setLoadingJournal(false);
      }
    };

    void loadDateJournal();
    return () => {
      active = false;
    };
  }, [center.id, centerDb, currentUser.uid, selectedGroupId, journalDate, groupStudentIdsKey]);

  const handleSaveAllJournal = async () => {
    if (savingJournal || !selectedGroupId || !journalDate || groupStudents.length === 0) return;
    setFeedback(null);

    for (const st of groupStudents) {
      const row = journalDraft[st.id];
      if (row && row.score.trim() !== '') {
        const val = Number(row.score);
        if (Number.isNaN(val) || val < 0 || val > 100) {
          setFeedback({
            type: 'error',
            text: `${st.fullName}: 0–100`,
          });
          return;
        }
      }
    }

    setSavingJournal(true);
    try {
      const batch = writeBatch(centerDb);
      const nextAttIds = new Set(existingAttendanceIds);
      const nextGradeIds = new Set(existingGradeIds);
      const nextActiveIds = new Set(activeRowIds);

      for (const st of groupStudents) {
        const row = journalDraft[st.id] ?? {
          status: 'present' as AttendanceStatus,
          score: '',
          comment: '',
        };
        const docId = `${selectedGroupId}_${st.id}_${journalDate}`;
        const attRef = doc(centerDb, 'attendance', docId);

        if (existingAttendanceIds.has(docId)) {
          batch.update(attRef, {
            status: row.status,
            studentName: st.fullName,
            teacherId: currentUser.uid,
            archived: false,
            deletedAt: null,
            deletedBy: '',
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(attRef, {
            id: docId,
            centerId: center.id,
            groupId: selectedGroupId,
            studentId: st.id,
            studentUid: st.uid,
            studentName: st.fullName,
            date: journalDate,
            status: row.status,
            teacherId: currentUser.uid,
            archived: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          nextAttIds.add(docId);
        }
        nextActiveIds.add(docId);

        const gradeRef = doc(centerDb, 'grades', docId);
        if (row.score.trim() !== '') {
          const parsedScore = Math.round(Number(row.score));
          const cleanComment = row.comment.trim().slice(0, BLUEPRINT_LIMITS.NOTE_MAX);
          if (existingGradeIds.has(docId)) {
            batch.update(gradeRef, {
              score: parsedScore,
              comment: cleanComment,
              studentName: st.fullName,
              teacherId: currentUser.uid,
              archived: false,
              deletedAt: null,
              deletedBy: '',
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(gradeRef, {
              id: docId,
              centerId: center.id,
              groupId: selectedGroupId,
              studentId: st.id,
              studentUid: st.uid,
              studentName: st.fullName,
              date: journalDate,
              score: parsedScore,
              comment: cleanComment,
              teacherId: currentUser.uid,
              archived: false,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            nextGradeIds.add(docId);
          }
        } else if (existingGradeIds.has(docId)) {
          batch.update(gradeRef, {
            archived: true,
            deletedAt: serverTimestamp(),
            deletedBy: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
      setExistingAttendanceIds(nextAttIds);
      setExistingGradeIds(nextGradeIds);
      setActiveRowIds(nextActiveIds);
      setFeedback({
        type: 'success',
        text: `${t.teacher.saveAll}: ${journalDate} (${groupStudents.length})`,
      });
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(
          buildFirestoreErrorInfo(err, OperationType.WRITE, 'attendance_grades_batch')
        )
      );
      setFeedback({ type: 'error', text: t.errors.noPermission });
    } finally {
      setSavingJournal(false);
    }
  };

  const openCreateTestModal = () => {
    if (!FEATURE_FLAGS.testsEnabled) return;
    const defaultGrp = groups.find((g) => g.id === selectedGroupId) ?? groups[0];
    setEditingTest(null);
    setEditingKeyExists(true);
    setInitialQuestionIds([]);
    setTestTitle('');
    setTestDescription('');
    setTestGroupId(defaultGrp?.id || '');
    setTestCourse(defaultGrp?.course || teacherCourses[0] || '');
    setTestDuration(15);
    setTestDueDate('');
    setDraftQuestions([createEmptyQuestion(1)]);
    setModalError(null);
    setTestModalOpen(true);
  };

  const openEditTestModal = async (tst: WeeklyTest) => {
    if (!FEATURE_FLAGS.testsEnabled) return;
    setFeedback(null);
    setModalError(null);
    setLoadingEditTest(true);
    setEditingTest(tst);
    setTestTitle(tst.title);
    setTestDescription(tst.description || '');
    setTestGroupId(tst.groupId);
    setTestCourse(tst.course);
    setTestDuration(tst.durationMinutes || 15);
    setTestDueDate(tst.dueDate || '');
    setInitialQuestionIds(tst.questions.map((q) => q.id));

    try {
      const keySnap = await getDoc(doc(centerDb, 'test_answer_keys', tst.id));
      setEditingKeyExists(keySnap.exists());
      const keyData = keySnap.exists() ? (keySnap.data() as TestAnswerKey) : null;
      const merged: DraftQuestionInput[] = tst.questions.map((q) => {
        const keyItem = keyData?.answers.find((a) => a.questionId === q.id);
        const opts: [string, string, string, string] = [
          q.options?.[0] ?? '',
          q.options?.[1] ?? '',
          q.options?.[2] ?? '',
          q.options?.[3] ?? '',
        ];
        return {
          id: q.id,
          type: q.type,
          prompt: q.prompt,
          options: opts,
          correctIndex: typeof keyItem?.correctIndex === 'number' ? keyItem.correctIndex : 0,
          sampleAnswer: keyItem?.sampleAnswer ?? '',
          points: q.points || 20,
        };
      });
      setDraftQuestions(merged.length > 0 ? merged : [createEmptyQuestion(1)]);
      setTestModalOpen(true);
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(
          buildFirestoreErrorInfo(err, OperationType.GET, `test_answer_keys/${tst.id}`)
        )
      );
      setFeedback({ type: 'error', text: t.errors.noPermission });
    } finally {
      setLoadingEditTest(false);
    }
  };

  const handleSaveOrPublishTest = async (publishAction: 'draft' | 'publish' | 'keep') => {
    setModalError(null);
    const isAllGroups = testGroupId === 'all';
    const grp = isAllGroups ? null : groups.find((g) => g.id === testGroupId);
    const resolvedCourse = (isAllGroups ? testCourse : grp?.course ?? editingTest?.course ?? '').trim();
    const trimmedTitle = testTitle.trim().slice(0, BLUEPRINT_LIMITS.TITLE_MAX);
    const durationNum = Math.round(Number(testDuration));

    if ((!isAllGroups && !grp && !editingTest) || !resolvedCourse || trimmedTitle.length < 2) {
      setModalError(`${t.teacher.testTitleLabel} (${t.teacher.targetGroupLabel})`);
      return;
    }
    if (Number.isNaN(durationNum) || durationNum < 1 || durationNum > 180) {
      setModalError(`${t.teacher.durationLabel}: 1–180`);
      return;
    }
    if (draftQuestions.length === 0 || draftQuestions.length > BLUEPRINT_LIMITS.QUESTIONS_MAX) {
      setModalError(`${t.teacher.questionsTitle}: 1–${BLUEPRINT_LIMITS.QUESTIONS_MAX}`);
      return;
    }

    for (let i = 0; i < draftQuestions.length; i++) {
      const dq = draftQuestions[i];
      if (!dq.prompt.trim()) {
        setModalError(`${t.teacher.questionLabel} ${i + 1}: ${t.teacher.questionPromptPlaceholder}`);
        return;
      }
      if (dq.type === 'mcq' && dq.options.some((opt) => !opt.trim())) {
        setModalError(`${t.teacher.questionLabel} ${i + 1}: 4 ${t.teacher.optionPlaceholder}`);
        return;
      }
      if (Number(dq.points) < 1) {
        setModalError(`${t.teacher.questionLabel} ${i + 1}: ${t.teacher.pointsLabel} >= 1`);
        return;
      }
    }

    setSavingTest(true);
    setFeedback(null);
    try {
      const questions: TestQuestion[] = draftQuestions.map((dq, idx) => ({
        id: dq.id || `q_${Date.now()}_${idx + 1}`,
        type: dq.type,
        prompt: dq.prompt.trim(),
        ...(dq.type === 'mcq' ? { options: dq.options.map((o) => o.trim()) } : {}),
        points: Math.max(1, Math.round(Number(dq.points) || 20)),
      }));
      const answers: AnswerKeyItem[] = draftQuestions.map((dq, idx) => ({
        questionId: questions[idx].id,
        type: dq.type,
        ...(dq.type === 'mcq'
          ? { correctIndex: dq.correctIndex }
          : { sampleAnswer: dq.sampleAnswer.trim() }),
      }));

      const cleanDesc =
        testDescription.trim().slice(0, BLUEPRINT_LIMITS.DESCRIPTION_MAX) ||
        (isAllGroups
          ? `${resolvedCourse} — ${t.teacher.allCourseGroups}`
          : `${grp?.name ?? resolvedCourse}`);

      if (editingTest) {
        const nextPublished =
          publishAction === 'publish'
            ? true
            : publishAction === 'draft'
            ? false
            : editingTest.isPublished;
        const nextStatus: TestStatus = nextPublished
          ? 'published'
          : editingTest.status === 'unpublished'
          ? 'unpublished'
          : 'draft';

        const batch = writeBatch(centerDb);
        batch.update(doc(centerDb, 'tests', editingTest.id), {
          course: resolvedCourse,
          groupId: isAllGroups ? 'all' : grp ? grp.id : editingTest.groupId,
          title: trimmedTitle,
          description: cleanDesc,
          durationMinutes: durationNum,
          isPublished: nextPublished,
          status: nextStatus,
          ...(nextPublished && !editingTest.publishedAt ? { publishedAt: serverTimestamp() } : {}),
          ...(testDueDate ? { dueDate: testDueDate } : { dueDate: '' }),
          questions,
          updatedAt: serverTimestamp(),
        });
        if (editingKeyExists) {
          batch.update(doc(centerDb, 'test_answer_keys', editingTest.id), {
            answers,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(doc(centerDb, 'test_answer_keys', editingTest.id), {
            testId: editingTest.id,
            centerId: center.id,
            teacherUid: currentUser.uid,
            answers,
            archived: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();

        const currentIdSet = new Set(questions.map((q) => q.id));
        const removedIds = initialQuestionIds.filter((qId) => !currentIdSet.has(qId));
        if (removedIds.length > 0) {
          await logAuditEvent({
            actor: currentUser,
            centerId: center.id,
            action: 'archive',
            entityType: 'question',
            entityId: editingTest.id,
            entityName: `${trimmedTitle} (${removedIds.length} ${t.teacher.questionsCount})`,
            targetDb: centerDb,
          });
        }

        setTestModalOpen(false);
        setEditingTest(null);
        setFeedback({
          type: 'success',
          text: `${trimmedTitle} — ${t.teacher.updateTestBtn}`,
        });
      } else {
        const publishNow = publishAction === 'publish';
        const testId = `test_${Date.now()}`;
        const status: TestStatus = publishNow ? 'published' : 'draft';

        const batch = writeBatch(centerDb);
        batch.set(doc(centerDb, 'tests', testId), {
          id: testId,
          centerId: center.id,
          course: resolvedCourse,
          groupId: isAllGroups ? 'all' : grp!.id,
          title: trimmedTitle,
          description: cleanDesc,
          durationMinutes: durationNum,
          teacherUid: currentUser.uid,
          teacherName: currentUser.fullName,
          isPublished: publishNow,
          status,
          publishedAt: publishNow ? serverTimestamp() : null,
          ...(testDueDate ? { dueDate: testDueDate } : {}),
          questions,
          archived: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(centerDb, 'test_answer_keys', testId), {
          testId,
          centerId: center.id,
          teacherUid: currentUser.uid,
          answers,
          archived: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();

        setTestModalOpen(false);
        setFeedback({
          type: 'success',
          text: publishNow
            ? `${trimmedTitle} — ${t.teacher.statusPublished}`
            : `${trimmedTitle} — ${t.teacher.statusDraft}`,
        });
      }

      setTestTitle('');
      setTestDescription('');
      setTestDueDate('');
      setDraftQuestions([createEmptyQuestion(1)]);
    } catch (err) {
      const info = buildFirestoreErrorInfo(
        err,
        editingTest ? OperationType.UPDATE : OperationType.CREATE,
        'tests'
      );
      console.error('Firestore Error:', JSON.stringify(info));
      setModalError(t.errors.noPermission);
    } finally {
      setSavingTest(false);
    }
  };

  const handleTogglePublishTest = async (test: WeeklyTest, publish: boolean) => {
    setTogglingTestId(test.id);
    setFeedback(null);
    try {
      const nextStatus: TestStatus = publish ? 'published' : 'unpublished';
      await updateDoc(doc(centerDb, 'tests', test.id), {
        isPublished: publish,
        status: nextStatus,
        ...(publish ? { publishedAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp(),
      });
      setFeedback({
        type: 'success',
        text: `${test.title} — ${publish ? t.teacher.statusPublished : t.teacher.statusHidden}`,
      });
    } catch (err) {
      const info = buildFirestoreErrorInfo(err, OperationType.UPDATE, `tests/${test.id}`);
      console.error('Firestore Error:', JSON.stringify(info));
      setFeedback({ type: 'error', text: t.errors.noPermission });
    } finally {
      setTogglingTestId(null);
    }
  };

  const handleConfirmArchive = async () => {
    if (!archiveTarget) return;
    setArchivingBusy(true);
    setFeedback(null);
    try {
      const batch = writeBatch(centerDb);
      if (archiveTarget.kind === 'test') {
        batch.update(doc(centerDb, 'tests', archiveTarget.id), {
          archived: true,
          deletedAt: serverTimestamp(),
          deletedBy: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
        const keySnap = await getDoc(doc(centerDb, 'test_answer_keys', archiveTarget.id)).catch(() => null);
        if (keySnap?.exists()) {
          batch.update(doc(centerDb, 'test_answer_keys', archiveTarget.id), {
            archived: true,
            deletedAt: serverTimestamp(),
            deletedBy: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        await logAuditEvent({
          actor: currentUser,
          centerId: center.id,
          action: 'archive',
          entityType: 'test',
          entityId: archiveTarget.id,
          entityName: archiveTarget.label,
          targetDb: centerDb,
        });
      } else {
        if (existingAttendanceIds.has(archiveTarget.id)) {
          batch.update(doc(centerDb, 'attendance', archiveTarget.id), {
            archived: true,
            deletedAt: serverTimestamp(),
            deletedBy: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
        if (existingGradeIds.has(archiveTarget.id)) {
          batch.update(doc(centerDb, 'grades', archiveTarget.id), {
            archived: true,
            deletedAt: serverTimestamp(),
            deletedBy: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        await logAuditEvent({
          actor: currentUser,
          centerId: center.id,
          action: 'archive',
          entityType: 'journal',
          entityId: archiveTarget.id,
          entityName: archiveTarget.label,
          targetDb: centerDb,
        });
        setActiveRowIds((prev) => {
          const next = new Set(prev);
          next.delete(archiveTarget.id);
          return next;
        });
      }
      setArchiveTarget(null);
      setFeedback({ type: 'success', text: archiveTarget.label });
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.UPDATE, archiveTarget.id))
      );
      throw new Error(t.errors.noPermission);
    } finally {
      setArchivingBusy(false);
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

  const handleRestoreJournalEntry = async (entry: {
    id: string;
    studentName: string;
    date: string;
  }) => {
    if (restoringKey) return;
    setRestoringKey(`journal_${entry.id}`);
    setFeedback(null);
    try {
      const batch = writeBatch(centerDb);
      const hasAtt = rawAttendanceDocs.some((a) => a.id === entry.id);
      const hasGr = rawGradeDocs.some((g) => g.id === entry.id);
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

  const openGradingModal = (sub: TestSubmission) => {
    if (!FEATURE_FLAGS.testsEnabled) return;
    const initial: Record<string, string> = {};
    sub.answers.forEach((a) => {
      if (a.writtenText !== undefined) {
        initial[a.questionId] =
          typeof a.pointsAwarded === 'number' ? String(a.pointsAwarded) : '';
      }
    });
    setGradingModalError(null);
    setManualPoints(initial);
    setGradingSub(sub);
  };

  const handleSaveManualGrades = async () => {
    if (!gradingSub || savingManualGrade) return;
    setSavingManualGrade(true);
    setGradingModalError(null);
    setFeedback(null);
    try {
      const writtenScores: Record<string, number> = {};
      gradingSub.answers.forEach((ans) => {
        if (ans.writtenText !== undefined) {
          const val = Number(manualPoints[ans.questionId] ?? ans.pointsAwarded ?? 0);
          writtenScores[ans.questionId] = Number.isFinite(val) ? Math.max(0, val) : 0;
        }
      });
      await callGradeWrittenSubmission({
        submissionId: gradingSub.id,
        writtenScores,
      });
      setGradingSub(null);
      setFeedback({ type: 'success', text: t.teacher.saveGradeBtn });
    } catch (err) {
      const { message } = extractCloudFunctionError(err);
      setGradingModalError(message || t.errors.unexpected);
    } finally {
      setSavingManualGrade(false);
    }
  };

  const totalArchivedCount = archivedTests.length + archivedJournalEntries.length;

  const navItems: { id: TeacherTab; label: string; icon: React.ReactNode }[] = [
    { id: 'journal', label: t.teacher.tabJournal, icon: <BookOpenCheck className="w-4 h-4" /> },
    { id: 'groups', label: t.teacher.tabGroups, icon: <Layers className="w-4 h-4" /> },
    { id: 'tests', label: t.teacher.tabTests, icon: <FileText className="w-4 h-4" /> },
    { id: 'reports', label: t.teacher.tabReports, icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'archive', label: t.teacher.tabArchive, icon: <Archive className="w-4 h-4" /> },
  ];

  const isExistingDate = activeRowIds.size > 0;
  const gradingTest = useMemo(
    () => (gradingSub ? rawTests.find((tst) => tst.id === gradingSub.testId) ?? null : null),
    [gradingSub, rawTests]
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-8 py-6 pb-24 lg:pb-8 flex flex-col lg:flex-row gap-6">
      <aside className="hidden lg:flex lg:w-64 shrink-0 flex-col gap-2">
        <div className="p-4 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-2.5 mb-2">
          <div className="pb-2 border-b border-slate-100 dark:border-slate-800">
            <HamkorLogo variant="auto" className="h-5" alt={t.brand.name} />
          </div>
          <div className="space-y-0.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">{t.teacher.cabinetLabel}</div>
            <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {currentUser.fullName}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {groups.length} · {students.length} {t.teacher.groupsAndStudents}
            </div>
          </div>
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`w-full min-h-[44px] flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                activeTab === item.id
                  ? 'bg-[#0943FF] text-white'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-[#EEF4FF] hover:text-[#0132AB] dark:hover:bg-slate-800/80 dark:hover:text-white'
              }`}
            >
              <span className="inline-flex items-center gap-3">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {item.id === 'archive' && totalArchivedCount > 0 && (
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-mono-tabular ${
                    activeTab === item.id
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {totalArchivedCount}
                </span>
              )}
            </button>
          ))}
        </nav>
      </aside>

      <div className="flex-1 min-w-0 space-y-6">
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
              <span>{feedback.text}</span>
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

        {/* TAB 1: ELECTRONIC JOURNAL */}
        {activeTab === 'journal' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                  {t.teacher.journalTitle}
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {t.teacher.journalSubtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveAllJournal}
                disabled={savingJournal || loadingJournal || groupStudents.length === 0}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] disabled:opacity-50 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <Save className="w-4 h-4" />
                <span>{savingJournal ? t.teacher.savingJournal : t.teacher.saveAll}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-7 space-y-1">
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
                  {t.admin.groupLabel}
                </label>
                <select
                  value={selectedGroupId}
                  onChange={(e) => {
                    setSelectedGroupId(e.target.value);
                    setFeedback(null);
                  }}
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                >
                  {groups.length === 0 ? (
                    <option value="">{t.admin.noGroupsFound}</option>
                  ) : (
                    groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.course})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="sm:col-span-5 space-y-1">
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
                  {t.teacher.lessonDate}
                </label>
                <div className="relative">
                  <Calendar className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="date"
                    value={journalDate}
                    onChange={(e) => {
                      setJournalDate(e.target.value);
                      setFeedback(null);
                    }}
                    className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm font-mono-tabular text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                  />
                </div>
              </div>
            </div>

            {recentDates.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400">{t.teacher.savedDates}</span>
                {recentDates.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setJournalDate(d);
                      setFeedback(null);
                    }}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg font-mono-tabular border transition-colors ${
                      journalDate === d
                        ? 'bg-[#0943FF] border-[#0943FF] text-white font-semibold'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {d}
                  </button>
                ))}
                <span className="ml-auto text-xs text-slate-500 dark:text-slate-400">
                  {isExistingDate ? t.teacher.editingExistingRecord : t.teacher.newLessonRecord}
                </span>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
              {loadingJournal ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t.common.loading} ({journalDate})
                </div>
              ) : groupStudents.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t.teacher.noStudentsInGroup}
                </div>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                          <th className="py-3 px-4 font-medium">{t.roles.student}</th>
                          <th className="py-3 px-4 font-medium">{t.teacher.attendanceCol}</th>
                          <th className="py-3 px-4 font-medium w-32">{t.teacher.gradeCol}</th>
                          <th className="py-3 px-4 font-medium">{t.teacher.commentCol}</th>
                          <th className="py-3 px-4 text-right font-medium w-16">{t.common.actions}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {groupStudents.map((st) => {
                          const row = journalDraft[st.id] ?? {
                            status: 'present' as AttendanceStatus,
                            score: '',
                            comment: '',
                          };
                          const docId = `${selectedGroupId}_${st.id}_${journalDate}`;
                          const hasSavedRow = activeRowIds.has(docId);

                          return (
                            <tr key={st.id}>
                              <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-white">
                                {st.fullName}
                              </td>
                              <td className="py-3.5 px-4">
                                <div className="inline-flex items-center gap-1.5">
                                  {(['present', 'late', 'absent'] as const).map((status) => (
                                    <button
                                      key={status}
                                      type="button"
                                      onClick={() =>
                                        setJournalDraft((prev) => ({
                                          ...prev,
                                          [st.id]: { ...row, status },
                                        }))
                                      }
                                      className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                                        row.status === status
                                          ? status === 'present'
                                            ? 'bg-emerald-600 border-emerald-600 text-white'
                                            : status === 'absent'
                                            ? 'bg-red-600 border-red-600 text-white'
                                            : 'bg-amber-600 border-amber-600 text-white'
                                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                                      }`}
                                    >
                                      {t.attendance[status]}
                                    </button>
                                  ))}
                                </div>
                              </td>
                              <td className="py-3.5 px-4">
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  placeholder="0–100"
                                  value={row.score}
                                  onChange={(e) =>
                                    setJournalDraft((prev) => ({
                                      ...prev,
                                      [st.id]: { ...row, score: e.target.value },
                                    }))
                                  }
                                  className="w-24 min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                                />
                              </td>
                              <td className="py-3.5 px-4">
                                <input
                                  type="text"
                                  maxLength={BLUEPRINT_LIMITS.NOTE_MAX}
                                  placeholder={t.teacher.commentPlaceholder}
                                  value={row.comment}
                                  onChange={(e) =>
                                    setJournalDraft((prev) => ({
                                      ...prev,
                                      [st.id]: { ...row, comment: e.target.value },
                                    }))
                                  }
                                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                                />
                              </td>
                              <td className="py-3.5 px-4 text-right">
                                {hasSavedRow && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setArchiveTarget({
                                        kind: 'journal',
                                        id: docId,
                                        label: `${st.fullName} · ${journalDate}`,
                                      })
                                    }
                                    title={t.teacher.deleteDayEntry}
                                    aria-label={t.teacher.deleteDayEntry}
                                    className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Card List */}
                  <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                    {groupStudents.map((st) => {
                      const row = journalDraft[st.id] ?? {
                        status: 'present' as AttendanceStatus,
                        score: '',
                        comment: '',
                      };
                      const docId = `${selectedGroupId}_${st.id}_${journalDate}`;
                      const hasSavedRow = activeRowIds.has(docId);
                      return (
                        <div key={st.id} className="p-4 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm text-slate-900 dark:text-white">
                              {st.fullName}
                            </span>
                            {hasSavedRow && (
                              <button
                                type="button"
                                onClick={() =>
                                  setArchiveTarget({
                                    kind: 'journal',
                                    id: docId,
                                    label: `${st.fullName} · ${journalDate}`,
                                  })
                                }
                                aria-label={t.teacher.deleteDayEntry}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            {(['present', 'late', 'absent'] as const).map((status) => (
                              <button
                                key={status}
                                type="button"
                                onClick={() =>
                                  setJournalDraft((prev) => ({
                                    ...prev,
                                    [st.id]: { ...row, status },
                                  }))
                                }
                                className={`min-h-[42px] px-2 py-2 rounded-xl text-xs font-medium border transition-colors ${
                                  row.status === status
                                    ? status === 'present'
                                      ? 'bg-emerald-600 border-emerald-600 text-white'
                                      : status === 'absent'
                                      ? 'bg-red-600 border-red-600 text-white'
                                      : 'bg-amber-600 border-amber-600 text-white'
                                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {t.attendance[status]}
                              </button>
                            ))}
                          </div>
                          <div className="flex gap-2">
                            <input
                              type="number"
                              min={0}
                              max={100}
                              placeholder={t.teacher.gradeCol}
                              value={row.score}
                              onChange={(e) =>
                                setJournalDraft((prev) => ({
                                  ...prev,
                                  [st.id]: { ...row, score: e.target.value },
                                }))
                              }
                              className="w-28 min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                            />
                            <input
                              type="text"
                              maxLength={BLUEPRINT_LIMITS.NOTE_MAX}
                              placeholder={t.teacher.commentCol}
                              value={row.comment}
                              onChange={(e) =>
                                setJournalDraft((prev) => ({
                                  ...prev,
                                  [st.id]: { ...row, comment: e.target.value },
                                }))
                              }
                              className="flex-1 min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: MY GROUPS */}
        {activeTab === 'groups' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                {t.teacher.myGroupsTitle}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t.teacher.myGroupsSubtitle}
              </p>
            </div>

            {groups.length > 0 && (
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={groupsSearch}
                  onChange={(e) => setGroupsSearch(e.target.value)}
                  placeholder={t.admin.searchGroupsPlaceholder}
                  className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0943FF]"
                />
              </div>
            )}

            {groups.length === 0 ? (
              <div className="p-10 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-center text-sm text-slate-500">
                {t.teacher.noGroupsAssigned}
              </div>
            ) : filteredMyGroups.length === 0 ? (
              <div className="p-10 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-center text-sm text-slate-500">
                {t.admin.noGroupsFound}
              </div>
            ) : (
              <div className="space-y-4">
                {filteredMyGroups.map((gr) => {
                  const list = students.filter((s) => s.groupId === gr.id);
                  return (
                    <div
                      key={gr.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h2 className="text-base font-bold text-slate-900 dark:text-white">
                            {gr.name}
                          </h2>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {gr.course} · {gr.schedule}
                          </p>
                        </div>
                        <span className="text-xs font-mono-tabular font-semibold text-[#0943FF] dark:text-[#60A5FA]">
                          {list.length} {t.admin.totalCount}
                        </span>
                      </div>

                      {list.length > 0 && (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                          {list.map((st) => (
                            <div
                              key={st.id}
                              className="py-2.5 flex items-center justify-between gap-4 text-sm"
                            >
                              <span className="font-medium text-slate-800 dark:text-slate-200">
                                {st.fullName}
                              </span>
                              <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                                {st.phone || st.email}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: WEEKLY TESTS */}
        {activeTab === 'tests' &&
          (FEATURE_FLAGS.testsEnabled ? (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                  {t.teacher.weeklyTestsTitle}
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {t.teacher.weeklyTestsSubtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={openCreateTestModal}
                disabled={groups.length === 0}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] disabled:opacity-50 text-white text-sm font-semibold whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{t.teacher.createTestBtn}</span>
              </button>
            </div>

            {sortedTests.length === 0 ? (
              <div className="p-10 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-center text-sm text-slate-500 dark:text-slate-400">
                {t.teacher.noTestsYet}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {sortedTests.map((tst) => {
                  const isPublished = tst.isPublished && (!tst.status || tst.status === 'published');
                  const statusLabel = isPublished
                    ? t.teacher.statusPublished
                    : tst.status === 'unpublished'
                    ? t.teacher.statusHidden
                    : t.teacher.statusDraft;
                  const statusBadgeClass = isPublished
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900'
                    : tst.status === 'unpublished'
                    ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
                  const grpName =
                    tst.groupId === 'all'
                      ? t.teacher.allCourseGroups
                      : groups.find((g) => g.id === tst.groupId)?.name ?? tst.groupId;
                  const pubDate = formatDateLabel(tst.publishedAt ?? tst.createdAt);

                  return (
                    <div
                      key={tst.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-semibold text-[#0943FF] dark:text-[#60A5FA]">
                            {tst.course} · {grpName}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold shrink-0 ${statusBadgeClass}`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900 dark:text-white">
                          {tst.title}
                        </h3>
                        {tst.description && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                            {tst.description}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                          <span>
                            {tst.questions.length} {t.teacher.questionsCount} · {tst.durationMinutes}{' '}
                            {t.teacher.minutesShort}
                          </span>
                          {pubDate && (
                            <span>
                              {t.teacher.dateLabel} {pubDate}
                            </span>
                          )}
                          {tst.dueDate && (
                            <span>
                              {t.teacher.dueDateLabel} {tst.dueDate}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={loadingEditTest}
                            onClick={() => openEditTestModal(tst)}
                            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>{t.teacher.editTestBtn}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setArchiveTarget({
                                kind: 'test',
                                id: tst.id,
                                label: tst.title,
                              })
                            }
                            aria-label={t.common.delete}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 hover:border-red-300 dark:hover:border-red-900"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {isPublished ? (
                          <button
                            type="button"
                            disabled={togglingTestId === tst.id}
                            onClick={() => handleTogglePublishTest(tst, false)}
                            className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>{togglingTestId === tst.id ? t.teacher.updating : t.teacher.unpublishBtn}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={togglingTestId === tst.id}
                            onClick={() => handleTogglePublishTest(tst, true)}
                            className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-xs font-semibold disabled:opacity-50"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>{togglingTestId === tst.id ? t.teacher.publishing : t.teacher.publishBtn}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {submissions.length > 0 && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {t.teacher.submissionsTitle} ({filteredSubmissions.length})
                  </h2>
                  <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800">
                    {(
                      [
                        { id: 'all', label: t.teacher.allSubmissionsFilter },
                        { id: 'pending_review', label: t.teacher.pendingReviewFilter },
                        { id: 'graded', label: t.teacher.gradedFilter },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setSubmissionFilter(tab.id)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                          submissionFilter === tab.id
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredSubmissions.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    {t.teacher.noSubmissionsMatch}
                  </div>
                ) : (
                  <>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {paginatedSubmissions.map((sub) => (
                        <div
                          key={sub.id}
                          className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                        >
                          <div>
                            <div className="font-medium text-slate-900 dark:text-white">
                              {sub.studentName}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {sub.testTitle}
                            </div>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-mono-tabular font-semibold text-slate-900 dark:text-white">
                              {sub.totalScore}/{sub.maxScore} ({sub.percentage}%)
                            </span>
                            {sub.status === 'pending_review' ? (
                              <button
                                type="button"
                                onClick={() => openGradingModal(sub)}
                                className="px-3 py-1.5 rounded-lg bg-[#0943FF] hover:bg-[#0132AB] text-white text-xs font-medium transition-colors"
                              >
                                {t.teacher.checkWrittenBtn}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openGradingModal(sub)}
                                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium transition-colors"
                              >
                                {t.teacher.viewSubmissionBtn}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                    {submissionsTotalPages > 1 && (
                      <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                          {t.common.pageOf} {safeSubmissionsPage} {t.common.of} {submissionsTotalPages} · {filteredSubmissions.length} {t.common.totalLabel}
                        </span>
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={safeSubmissionsPage <= 1}
                            onClick={() => setSubmissionsPage((p) => Math.max(1, p - 1))}
                            className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                          >
                            {t.common.previous}
                          </button>
                          <button
                            type="button"
                            disabled={safeSubmissionsPage >= submissionsTotalPages}
                            onClick={() => setSubmissionsPage((p) => Math.min(submissionsTotalPages, p + 1))}
                            className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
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
          </div>
          ) : (
            <UnderDevelopmentView
              sectionTitle={t.teacher.tabTests}
              onBack={() => setActiveTab('journal')}
              icon={<FileText className="w-8 h-8" />}
            />
          ))}

        {/* TAB 4: REPORTS & EXPORT */}
        {activeTab === 'reports' && (
          <ReportsWorkspace
            role="teacher"
            currentUser={currentUser}
            center={center}
            groups={groups}
            students={students}
            tests={tests}
            submissions={submissions}
          />
        )}

        {/* TAB 5: TEACHER ARCHIVE */}
        {activeTab === 'archive' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                {t.teacher.archiveTitle}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t.teacher.archiveSubtitle}
              </p>
            </div>

            {totalArchivedCount === 0 ? (
              <div className="p-10 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-center text-sm text-slate-500 dark:text-slate-400">
                {t.teacher.archiveEmpty}
              </div>
            ) : (
              <div className="space-y-5">
                {archivedTests.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-3">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t.admin.archiveCategoryTests} ({archivedTests.length})
                    </h2>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {archivedTests.map((tst) => (
                        <div
                          key={tst.id}
                          className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                        >
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {tst.title}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                              {tst.course} · {daysRemainingUntilPurge(tst.deletedAt)} {t.common.daysLeft}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={restoringKey !== null}
                            onClick={() => handleRestoreTest(tst)}
                            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100 disabled:opacity-50"
                          >
                            <ArchiveRestore className="w-3.5 h-3.5" />
                            <span>{t.common.restore}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {archivedJournalEntries.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-3">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {t.admin.archiveCategoryJournal} ({archivedJournalEntries.length})
                    </h2>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {archivedJournalEntries.map((entry) => (
                        <div
                          key={entry.id}
                          className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
                        >
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {entry.studentName}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                              {entry.date}
                              {entry.status ? ` · ${t.attendance[entry.status]}` : ''}
                              {typeof entry.score === 'number' ? ` · ${entry.score}/100` : ''} ·{' '}
                              {daysRemainingUntilPurge(entry.deletedAt)} {t.common.daysLeft}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={restoringKey !== null}
                            onClick={() => handleRestoreJournalEntry(entry)}
                            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100 disabled:opacity-50"
                          >
                            <ArchiveRestore className="w-3.5 h-3.5" />
                            <span>{t.common.restore}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Mobile Bottom Nav */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 h-16">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`flex flex-col items-center justify-center gap-1 text-[10px] font-medium px-1 ${
              activeTab === item.id
                ? 'text-[#0943FF] dark:text-[#60A5FA] font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {item.icon}
            <span className="truncate max-w-[66px]">{item.label}</span>
          </button>
        ))}
      </nav>

      {/* Modal: Create / Edit Weekly Test */}
      {FEATURE_FLAGS.testsEnabled && testModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-4">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {editingTest ? t.teacher.editTestModalTitle : t.teacher.createTestModalTitle}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setTestModalOpen(false);
                  setEditingTest(null);
                }}
                aria-label={t.common.close}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveOrPublishTest(editingTest ? 'keep' : 'publish');
              }}
              className="space-y-4"
            >
              {modalError && (
                <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <span>{modalError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    {t.teacher.testTitleLabel}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.TITLE_MAX}
                    value={testTitle}
                    onChange={(e) => setTestTitle(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    {t.teacher.durationLabel}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={testDuration}
                    onChange={(e) => setTestDuration(Number(e.target.value))}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  {t.teacher.testDescLabel}
                </label>
                <textarea
                  rows={2}
                  maxLength={BLUEPRINT_LIMITS.DESCRIPTION_MAX}
                  value={testDescription}
                  onChange={(e) => setTestDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    {t.teacher.targetGroupLabel}
                  </label>
                  <select
                    value={testGroupId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTestGroupId(val);
                      if (val !== 'all') {
                        const matched = groups.find((g) => g.id === val);
                        if (matched) setTestCourse(matched.course);
                      }
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.course})
                      </option>
                    ))}
                    <option value="all">{t.teacher.allCourseGroups}</option>
                  </select>
                </div>

                {testGroupId === 'all' && (
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      {t.admin.courseLabel}
                    </label>
                    <select
                      value={testCourse}
                      onChange={(e) => setTestCourse(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    >
                      {teacherCourses.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className={testGroupId === 'all' ? 'sm:col-span-2 space-y-1' : 'space-y-1'}>
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    {t.teacher.dueDateInputLabel}
                  </label>
                  <input
                    type="date"
                    value={testDueDate}
                    onChange={(e) => setTestDueDate(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="space-y-4">
                {draftQuestions.map((dq, qIdx) => (
                  <div
                    key={dq.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        {t.teacher.questionLabel} {qIdx + 1}
                      </span>
                      <div className="flex items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                          <span>{t.teacher.pointsLabel}:</span>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={dq.points || ''}
                            onChange={(e) => {
                              const raw = e.target.value;
                              const val = raw === '' ? 0 : Number(raw);
                              setDraftQuestions((prev) =>
                                prev.map((item, idx) =>
                                  idx === qIdx
                                    ? { ...item, points: Number.isNaN(val) ? 0 : val }
                                    : item
                                )
                              );
                            }}
                            className="w-16 min-h-[30px] px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                          />
                        </label>
                        <select
                          value={dq.type}
                          onChange={(e) => {
                            const nextType = e.target.value as 'mcq' | 'written';
                            setDraftQuestions((prev) =>
                              prev.map((item, idx) =>
                                idx === qIdx ? { ...item, type: nextType } : item
                              )
                            );
                          }}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value="mcq">{t.teacher.typeMcq}</option>
                          <option value="written">{t.teacher.typeWritten}</option>
                        </select>
                        {draftQuestions.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraftQuestions((prev) => prev.filter((_, idx) => idx !== qIdx))
                            }
                            aria-label={t.teacher.deleteQuestionBtn}
                            title={t.teacher.deleteQuestionBtn}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type="text"
                      required
                      placeholder={t.teacher.questionPromptPlaceholder}
                      value={dq.prompt}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraftQuestions((prev) =>
                          prev.map((item, idx) =>
                            idx === qIdx ? { ...item, prompt: val } : item
                          )
                        );
                      }}
                      className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />

                    {dq.type === 'mcq' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {dq.options.map((opt, oIdx) => (
                          <div key={oIdx} className="flex items-center gap-2">
                            <input
                              type="radio"
                              name={`correct_${dq.id}`}
                              checked={dq.correctIndex === oIdx}
                              onChange={() => {
                                setDraftQuestions((prev) =>
                                  prev.map((item, idx) =>
                                    idx === qIdx ? { ...item, correctIndex: oIdx } : item
                                  )
                                );
                              }}
                            />
                            <input
                              type="text"
                              required
                              placeholder={`${t.teacher.optionPlaceholder} ${oIdx + 1}`}
                              value={opt}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraftQuestions((prev) =>
                                  prev.map((item, idx) => {
                                    if (idx !== qIdx) return item;
                                    const updatedOptions: [string, string, string, string] = [
                                      ...item.options,
                                    ] as [string, string, string, string];
                                    updatedOptions[oIdx] = val;
                                    return { ...item, options: updatedOptions };
                                  })
                                );
                              }}
                              className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                            />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <input
                        type="text"
                        placeholder={t.teacher.sampleAnswerPlaceholder}
                        value={dq.sampleAnswer}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDraftQuestions((prev) =>
                            prev.map((item, idx) =>
                              idx === qIdx ? { ...item, sampleAnswer: val } : item
                            )
                          );
                        }}
                        className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                      />
                    )}
                  </div>
                ))}

                {draftQuestions.length < BLUEPRINT_LIMITS.QUESTIONS_MAX && (
                  <button
                    type="button"
                    onClick={() =>
                      setDraftQuestions((prev) => [...prev, createEmptyQuestion(prev.length + 1)])
                    }
                    className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    + {t.teacher.addQuestionBtn}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={savingTest}
                  onClick={() => {
                    setTestModalOpen(false);
                    setEditingTest(null);
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.common.cancel}
                </button>
                {!editingTest ? (
                  <>
                    <button
                      type="button"
                      disabled={savingTest}
                      onClick={() => handleSaveOrPublishTest('draft')}
                      className="min-h-[44px] px-4 py-2 rounded-xl border border-[#0943FF]/40 dark:border-slate-600 text-[#0132AB] dark:text-slate-200 hover:bg-[#EEF4FF] dark:hover:bg-slate-800 text-sm font-semibold disabled:opacity-50"
                    >
                      {savingTest ? t.admin.saving : t.teacher.saveDraftBtn}
                    </button>
                    <button
                      type="submit"
                      disabled={savingTest}
                      className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold disabled:opacity-50"
                    >
                      <Send className="w-4 h-4" />
                      <span>{savingTest ? t.teacher.publishing : t.teacher.saveAndPublishBtn}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="submit"
                      disabled={savingTest}
                      className={`min-h-[44px] inline-flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-semibold disabled:opacity-50 ${
                        !editingTest.isPublished || editingTest.status !== 'published'
                          ? 'border border-[#0943FF]/40 dark:border-slate-600 text-[#0132AB] dark:text-slate-200 hover:bg-[#EEF4FF] dark:hover:bg-slate-800'
                          : 'bg-[#0943FF] hover:bg-[#0132AB] text-white'
                      }`}
                    >
                      <Save className="w-4 h-4" />
                      <span>{savingTest ? t.admin.saving : t.teacher.updateTestBtn}</span>
                    </button>
                    {(!editingTest.isPublished || editingTest.status !== 'published') && (
                      <button
                        type="button"
                        disabled={savingTest}
                        onClick={() => handleSaveOrPublishTest('publish')}
                        className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold disabled:opacity-50"
                      >
                        <Send className="w-4 h-4" />
                        <span>{savingTest ? t.teacher.publishing : t.teacher.publishBtn}</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Manual Grade Written Answers / View Submission Details */}
      {FEATURE_FLAGS.testsEnabled && gradingSub && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  {gradingSub.status === 'pending_review'
                    ? t.teacher.writtenGradeModalTitle
                    : t.teacher.submissionDetailsTitle}{' '}
                  — {gradingSub.studentName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {gradingSub.testTitle} · {gradingSub.totalScore}/{gradingSub.maxScore} (
                  {gradingSub.percentage}%)
                </p>
              </div>
              <button
                type="button"
                disabled={savingManualGrade}
                onClick={() => setGradingSub(null)}
                aria-label={t.common.close}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {gradingModalError && (
              <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                <span>{gradingModalError}</span>
              </div>
            )}
            <div className="space-y-3">
              {gradingSub.answers.map((ans, idx) => {
                const qObj = gradingTest?.questions.find((q) => q.id === ans.questionId);
                const isWritten = ans.writtenText !== undefined;
                return (
                  <div
                    key={ans.questionId}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {idx + 1}. {qObj ? qObj.prompt : `${t.teacher.questionIdLabel} ${ans.questionId}`}
                        {qObj ? ` (${qObj.points} ${t.student.pointsSuffix})` : ''}
                      </div>
                      {typeof ans.pointsAwarded === 'number' && (
                        <span className="text-xs font-mono-tabular font-semibold text-[#0943FF] dark:text-[#60A5FA] shrink-0">
                          {ans.pointsAwarded} {t.student.pointsSuffix}
                        </span>
                      )}
                    </div>
                    {isWritten ? (
                      <>
                        <div className="text-sm text-slate-900 dark:text-white">
                          {ans.writtenText || t.teacher.noAnswerProvided}
                        </div>
                        <input
                          type="number"
                          min={0}
                          max={qObj?.points ?? 100}
                          placeholder={t.teacher.pointsInputPlaceholder}
                          value={manualPoints[ans.questionId] ?? ''}
                          onChange={(e) =>
                            setManualPoints((prev) => ({
                              ...prev,
                              [ans.questionId]: e.target.value,
                            }))
                          }
                          className="w-28 min-h-[38px] px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                        />
                      </>
                    ) : (
                      <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                        <div>
                          {t.student.yourAnswer}:{' '}
                          <span
                            className={`font-medium ${
                              ans.isCorrect === true
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : ans.isCorrect === false
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {typeof ans.selectedIndex === 'number' && qObj?.options?.[ans.selectedIndex]
                              ? qObj.options[ans.selectedIndex]
                              : t.student.notSelected}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                disabled={savingManualGrade}
                onClick={() => setGradingSub(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-300"
              >
                {gradingSub.answers.some((a) => a.writtenText !== undefined)
                  ? t.common.cancel
                  : t.common.close}
              </button>
              {gradingSub.answers.some((a) => a.writtenText !== undefined) && (
                <button
                  type="button"
                  disabled={savingManualGrade}
                  onClick={handleSaveManualGrades}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold disabled:opacity-50"
                >
                  {savingManualGrade ? t.admin.saving : t.teacher.saveGradeBtn}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmArchiveModal
        isOpen={Boolean(archiveTarget)}
        title={t.admin.deleteConfirmTitle}
        description={
          archiveTarget?.kind === 'journal'
            ? t.teacher.deleteEntryConfirm
            : t.admin.deleteConfirmObjectDesc
        }
        entityName={archiveTarget?.label ?? ''}
        busy={archivingBusy}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={handleConfirmArchive}
      />
    </div>
  );
}
