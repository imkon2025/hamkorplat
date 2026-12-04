import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  User,
  X,
  XCircle,
} from 'lucide-react';
import {
  buildFirestoreErrorInfo,
  getCenterDb,
  OperationType,
} from '../firebase';
import {
  AttendanceRecord,
  Center,
  GradeRecord,
  Student,
  SubmissionAnswerItem,
  TestSubmission,
  UserAccount,
  WeeklyTest,
} from '../types';
import { useTranslation } from '../i18n/LanguageContext';
import {
  callSubmitAndGradeTest,
  extractCloudFunctionError,
} from '../services/cloudFunctions';
import { formatTimestampLocalDate, toTimestampMillis } from '../utils/date';
import { HamkorLogo } from './HamkorLogo';
import { ProgressLineChart } from './ProgressLineChart';
import { ReportsWorkspace } from './ReportsWorkspace';
import { UnderDevelopmentView } from './UnderDevelopmentView';
import { FEATURE_FLAGS } from '../config/featureFlags';

function formatDateLabel(ts: unknown): string {
  const formatted = formatTimestampLocalDate(ts);
  return formatted === '—' ? '' : formatted;
}

type StudentTab = 'cabinet' | 'tests' | 'report';

interface StudentPanelProps {
  currentUser: UserAccount;
  center: Center;
}

export function StudentPanel({ currentUser, center }: StudentPanelProps) {
  const { t } = useTranslation();
  const centerDb = useMemo(() => getCenterDb(center), [center]);
  const [activeTab, setActiveTab] = useState<StudentTab>('cabinet');
  const [studentProfile, setStudentProfile] = useState<Student | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [rawAttendance, setRawAttendance] = useState<AttendanceRecord[]>([]);
  const [rawGrades, setRawGrades] = useState<GradeRecord[]>([]);
  const [rawTests, setRawTests] = useState<WeeklyTest[]>([]);
  const [rawSubmissions, setRawSubmissions] = useState<TestSubmission[]>([]);
  const [testSubmitError, setTestSubmitError] = useState<string | null>(null);
  const [testSubmitSuccess, setTestSubmitSuccess] = useState<string | null>(null);

  // Active test taking state
  const [takingTest, setTakingTest] = useState<WeeklyTest | null>(null);
  const [currentQuestionIdx, setCurrentQuestionIdx] = useState(0);
  const [selectedMcq, setSelectedMcq] = useState<Record<string, number>>({});
  const [writtenAnswers, setWrittenAnswers] = useState<Record<string, string>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [submittingTest, setSubmittingTest] = useState(false);
  const [confirmExitTest, setConfirmExitTest] = useState(false);
  const autoSubmittedRef = useRef(false);
  const testDeadlineMsRef = useRef<number>(0);
  const latestSubmitRef = useRef<() => Promise<void>>(async () => {});

  // Post-submission review state (uses graded answers from test_submissions only; never reads test_answer_keys)
  const [reviewSubmission, setReviewSubmission] = useState<TestSubmission | null>(null);
  const [reviewTest, setReviewTest] = useState<WeeklyTest | null>(null);

  useEffect(() => {
    let isMounted = true;
    setStudentProfile(null);
    setProfileLoaded(false);
    setRawAttendance([]);
    setRawGrades([]);
    setRawTests([]);
    setRawSubmissions([]);

    const unsubStudent = onSnapshot(
      query(
        collection(centerDb, 'students'),
        where('centerId', '==', center.id),
        where('uid', '==', currentUser.uid)
      ),
      async (snap) => {
        if (!isMounted) return;
        const activeDoc = snap.docs
          .map((d) => d.data() as Student)
          .find((s) => s.archived !== true);
        if (activeDoc) {
          setStudentProfile(activeDoc);
          setProfileLoaded(true);
          return;
        }
        if (currentUser.linkedRecordId) {
          try {
            const fallbackSnap = await getDoc(doc(centerDb, 'students', currentUser.linkedRecordId));
            if (!isMounted) return;
            if (fallbackSnap.exists()) {
              const data = fallbackSnap.data() as Student;
              if (data.centerId === center.id && data.archived !== true) {
                setStudentProfile(data);
              } else {
                setStudentProfile(null);
              }
            } else {
              setStudentProfile(null);
            }
          } catch {
            if (isMounted) setStudentProfile(null);
          }
        } else {
          setStudentProfile(null);
        }
        if (isMounted) {
          setProfileLoaded(true);
        }
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'students')));
        if (isMounted) setProfileLoaded(true);
      }
    );

    const unsubAttendance = onSnapshot(
      query(
        collection(centerDb, 'attendance'),
        where('centerId', '==', center.id),
        where('studentUid', '==', currentUser.uid)
      ),
      (snap) => {
        if (!isMounted) return;
        const list = snap.docs.map((d) => d.data() as AttendanceRecord);
        list.sort((a, b) => b.date.localeCompare(a.date));
        setRawAttendance(list);
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'attendance')));
      }
    );

    const unsubGrades = onSnapshot(
      query(
        collection(centerDb, 'grades'),
        where('centerId', '==', center.id),
        where('studentUid', '==', currentUser.uid)
      ),
      (snap) => {
        if (!isMounted) return;
        const list = snap.docs.map((d) => d.data() as GradeRecord);
        list.sort((a, b) => b.date.localeCompare(a.date));
        setRawGrades(list);
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'grades')));
      }
    );

    const unsubTests = onSnapshot(
      query(
        collection(centerDb, 'tests'),
        where('centerId', '==', center.id),
        where('isPublished', '==', true)
      ),
      (snap) => {
        if (!isMounted) return;
        setRawTests(snap.docs.map((d) => d.data() as WeeklyTest));
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'tests')));
      }
    );

    const unsubSubs = onSnapshot(
      query(
        collection(centerDb, 'test_submissions'),
        where('centerId', '==', center.id),
        where('studentUid', '==', currentUser.uid)
      ),
      (snap) => {
        if (!isMounted) return;
        setRawSubmissions(snap.docs.map((d) => d.data() as TestSubmission));
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'test_submissions')));
      }
    );

    return () => {
      isMounted = false;
      unsubStudent();
      unsubAttendance();
      unsubGrades();
      unsubTests();
      unsubSubs();
    };
  }, [center.id, centerDb, currentUser.uid, currentUser.linkedRecordId]);

  const attendanceRecords = useMemo(
    () => rawAttendance.filter((a) => a.archived !== true),
    [rawAttendance]
  );
  const gradeRecords = useMemo(
    () => rawGrades.filter((g) => g.archived !== true),
    [rawGrades]
  );
  const submissions = useMemo(
    () =>
      rawSubmissions
        .filter((s) => s.archived !== true)
        .sort(
          (a, b) =>
            toTimestampMillis(b.submittedAt ?? b.gradedAt) -
            toTimestampMillis(a.submittedAt ?? a.gradedAt)
        ),
    [rawSubmissions]
  );

  const relevantTests = useMemo(() => {
    if (!studentProfile) return [];
    const studentGroupId = studentProfile.groupId;
    const studentCourse = (studentProfile.course || '').trim().toLowerCase();

    return rawTests
      .filter((tst) => {
        if (tst.archived === true) return false;
        const isPublishedStatus =
          tst.isPublished === true && (!tst.status || tst.status === 'published');
        if (!isPublishedStatus || tst.centerId !== center.id) return false;
        const testCourse = (tst.course || '').trim().toLowerCase();
        const matchesGroup = tst.groupId === studentGroupId;
        const matchesCourseWide = tst.groupId === 'all' && testCourse === studentCourse;
        return matchesGroup || matchesCourseWide;
      })
      .sort(
        (a, b) =>
          toTimestampMillis(b.publishedAt ?? b.createdAt) -
          toTimestampMillis(a.publishedAt ?? a.createdAt)
      );
  }, [rawTests, studentProfile, center.id]);

  const averageGrade = useMemo(() => {
    if (gradeRecords.length === 0) return null;
    const sum = gradeRecords.reduce((acc, g) => acc + g.score, 0);
    return Math.round(sum / gradeRecords.length);
  }, [gradeRecords]);

  const attendanceStats = useMemo(() => {
    const total = attendanceRecords.length;
    const present = attendanceRecords.filter((a) => a.status === 'present').length;
    const late = attendanceRecords.filter((a) => a.status === 'late').length;
    const absent = attendanceRecords.filter((a) => a.status === 'absent').length;
    const percentage = total > 0 ? Math.round(((present + late) / total) * 100) : null;
    return { total, present, late, absent, percentage };
  }, [attendanceRecords]);

  const openReview = useCallback((sub: TestSubmission, testObj: WeeklyTest | null) => {
    setReviewSubmission(sub);
    setReviewTest(testObj);
    setTestSubmitSuccess(null);
  }, []);

  const handleSubmitTest = useCallback(async () => {
    if (!takingTest || !studentProfile || submittingTest) return;
    setSubmittingTest(true);
    setTestSubmitError(null);
    setTestSubmitSuccess(null);

    try {
      const answersPayload = takingTest.questions.map((q) => ({
        questionId: q.id,
        selectedIndex: q.type === 'mcq' ? selectedMcq[q.id] ?? null : null,
        ...(q.type === 'written' ? { writtenText: (writtenAnswers[q.id] ?? '').trim() } : {}),
      }));

      const totalDurationSecs = (takingTest.durationMinutes || 15) * 60;
      const timeSpentSeconds = Math.max(1, totalDurationSecs - Math.max(0, secondsLeft));

      const res = await callSubmitAndGradeTest({
        testId: takingTest.id,
        timeSpentSeconds,
        answers: answersPayload,
      });

      let gradedSubmission: TestSubmission | null = null;
      try {
        const subSnap = await getDoc(doc(centerDb, 'test_submissions', res.id));
        if (subSnap.exists()) {
          gradedSubmission = subSnap.data() as TestSubmission;
        }
      } catch {
        // Fallback below if transient read fails
      }

      if (!gradedSubmission) {
        const fallbackAnswers: SubmissionAnswerItem[] = answersPayload.map((a) => ({
          questionId: a.questionId,
          selectedIndex: a.selectedIndex,
          writtenText: a.writtenText,
        }));
        gradedSubmission = {
          id: res.id,
          centerId: center.id,
          testId: takingTest.id,
          testTitle: takingTest.title,
          course: takingTest.course,
          groupId: studentProfile.groupId,
          studentId: studentProfile.id,
          studentUid: currentUser.uid,
          studentName: studentProfile.fullName,
          teacherUid: takingTest.teacherUid,
          answers: fallbackAnswers,
          autoScore: res.autoScore,
          manualScore: 0,
          totalScore: res.totalScore,
          maxScore: res.maxScore,
          percentage: res.percentage,
          timeSpentSeconds,
          status: res.status,
        };
      }

      const finishedTest = takingTest;
      setTakingTest(null);
      setReviewTest(finishedTest);
      setReviewSubmission(gradedSubmission);
      setTestSubmitSuccess(t.student.testSavedServerMsg);
    } catch (err) {
      const { message } = extractCloudFunctionError(err);
      console.error('Submit test error:', err);
      setTestSubmitError(message || t.student.submitError);
    } finally {
      setSubmittingTest(false);
    }
  }, [
    takingTest,
    studentProfile,
    submittingTest,
    selectedMcq,
    writtenAnswers,
    secondsLeft,
    center.id,
    centerDb,
    currentUser.uid,
    t.student.testSavedServerMsg,
    t.student.submitError,
  ]);

  useEffect(() => {
    latestSubmitRef.current = handleSubmitTest;
  }, [handleSubmitTest]);

  useEffect(() => {
    if (!takingTest) return;
    const updateRemaining = () => {
      const remaining = Math.max(0, Math.ceil((testDeadlineMsRef.current - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining <= 0 && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        void latestSubmitRef.current();
      }
    };
    updateRemaining();
    const timer = window.setInterval(updateRemaining, 500);
    return () => window.clearInterval(timer);
  }, [takingTest?.id]);

  const startTest = (tst: WeeklyTest) => {
    if (!FEATURE_FLAGS.testsEnabled) return;
    const totalSeconds = (tst.durationMinutes || 15) * 60;
    autoSubmittedRef.current = false;
    testDeadlineMsRef.current = Date.now() + totalSeconds * 1000;
    setTestSubmitError(null);
    setTestSubmitSuccess(null);
    setConfirmExitTest(false);
    setTakingTest(tst);
    setCurrentQuestionIdx(0);
    setSelectedMcq({});
    setWrittenAnswers({});
    setSecondsLeft(totalSeconds);
    setReviewSubmission(null);
  };

  const formatTimer = (secs: number) => {
    const m = Math.floor(Math.max(0, secs) / 60);
    const s = Math.max(0, secs) % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  if (FEATURE_FLAGS.testsEnabled && takingTest) {
    const q = takingTest.questions[currentQuestionIdx];
    const isLast = currentQuestionIdx === takingTest.questions.length - 1;
    const answeredCount = takingTest.questions.filter((item) =>
      item.type === 'mcq'
        ? selectedMcq[item.id] !== undefined
        : Boolean((writtenAnswers[item.id] ?? '').trim())
    ).length;

    return (
      <div className="max-w-2xl mx-auto px-4 py-6 sm:py-8 space-y-5">
        {testSubmitError && (
          <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
              <span>{testSubmitError}</span>
            </div>
            <button
              type="button"
              onClick={() => void handleSubmitTest()}
              disabled={submittingTest}
              className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-semibold shrink-0"
            >
              {t.common.retry}
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A]">
          <div className="min-w-0">
            <div className="text-xs text-slate-500 dark:text-slate-400">{takingTest.course}</div>
            <div className="text-sm font-bold text-slate-900 dark:text-white truncate">{takingTest.title}</div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div
              className={`flex items-center gap-1.5 font-mono-tabular text-base font-bold ${
                secondsLeft <= 60 ? 'text-red-600 dark:text-red-400' : 'text-[#0943FF] dark:text-[#60A5FA]'
              }`}
            >
              <Clock className="w-4 h-4" />
              <span>{formatTimer(secondsLeft)}</span>
            </div>
            <button
              type="button"
              disabled={submittingTest}
              onClick={() => setConfirmExitTest((prev) => !prev)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {t.student.exitTestBtn}
            </button>
          </div>
        </div>

        {confirmExitTest && (
          <div className="p-4 rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-amber-950 dark:text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span>{t.student.exitTestConfirm}</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmExitTest(false)}
                className="min-h-[36px] px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 font-medium"
              >
                {t.student.continueTestBtn}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmExitTest(false);
                  setTakingTest(null);
                }}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold"
              >
                {t.student.exitTestBtn}
              </button>
            </div>
          </div>
        )}

        {takingTest.questions.length > 1 && (
          <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>{t.student.questionNavLabel}</span>
              <span className="font-mono-tabular">
                {answeredCount}/{takingTest.questions.length} {t.student.answeredCount}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {takingTest.questions.map((item, idx) => {
                const isCurrent = idx === currentQuestionIdx;
                const isAnswered =
                  item.type === 'mcq'
                    ? selectedMcq[item.id] !== undefined
                    : Boolean((writtenAnswers[item.id] ?? '').trim());
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setCurrentQuestionIdx(idx)}
                    className={`min-w-[34px] h-[34px] px-2 rounded-lg text-xs font-mono-tabular font-semibold border transition-colors ${
                      isCurrent
                        ? 'bg-[#0943FF] border-[#0943FF] text-white'
                        : isAnswered
                        ? 'bg-[#EEF4FF] dark:bg-blue-950/60 border-blue-300 dark:border-blue-800 text-[#0132AB] dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
            <span>
              {t.teacher.questionLabel} {currentQuestionIdx + 1} {t.student.questionOf}{' '}
              {takingTest.questions.length}
            </span>
            <span>
              {q.points} {t.student.pointsSuffix}
            </span>
          </div>

          <h2 className="text-lg font-semibold text-slate-900 dark:text-white leading-relaxed">
            {q.prompt}
          </h2>

          {q.type === 'mcq' && q.options ? (
            <div className="space-y-2.5">
              {q.options.map((opt, idx) => {
                const selected = selectedMcq[q.id] === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedMcq((prev) => ({ ...prev, [q.id]: idx }))}
                    className={`w-full min-h-[48px] text-left px-4 py-3 rounded-xl border text-sm transition-colors ${
                      selected
                        ? 'border-[#0943FF] bg-[#0943FF] text-white font-medium'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          ) : (
            <textarea
              rows={4}
              value={writtenAnswers[q.id] ?? ''}
              onChange={(e) => setWrittenAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
              placeholder={t.student.writtenPlaceholder}
              className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
            />
          )}

          <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              disabled={currentQuestionIdx === 0}
              onClick={() => setCurrentQuestionIdx((i) => Math.max(0, i - 1))}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
            >
              {t.common.previous}
            </button>

            {isLast ? (
              <button
                type="button"
                onClick={() => void handleSubmitTest()}
                disabled={submittingTest}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold disabled:opacity-50"
              >
                {submittingTest ? t.student.submittingTest : t.student.finishSubmitBtn}
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  setCurrentQuestionIdx((i) => Math.min(takingTest.questions.length - 1, i + 1))
                }
                className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold"
              >
                <span>{t.common.next}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-8 py-6 pb-24 lg:pb-8 flex flex-col lg:flex-row gap-6">
      <aside className="hidden lg:flex lg:w-64 shrink-0 flex-col gap-2">
        <div className="p-4 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-2.5 mb-2">
          <div className="pb-2 border-b border-slate-100 dark:border-slate-800">
            <HamkorLogo variant="auto" className="h-5" alt={t.brand.name} />
          </div>
          <div className="space-y-0.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">{t.student.cabinetLabel}</div>
            <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {studentProfile?.fullName ?? currentUser.fullName}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {studentProfile ? `${studentProfile.groupName} · ${studentProfile.course}` : center.name}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setActiveTab('cabinet')}
          className={`w-full min-h-[44px] flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors ${
            activeTab === 'cabinet'
              ? 'bg-[#0943FF] text-white'
              : 'text-slate-700 dark:text-slate-300 hover:bg-[#EEF4FF] hover:text-[#0132AB] dark:hover:bg-slate-800/80 dark:hover:text-white'
          }`}
        >
          <User className="w-4 h-4" />
          <span>{t.student.tabCabinet}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('tests')}
          className={`w-full min-h-[44px] flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors ${
            activeTab === 'tests'
              ? 'bg-[#0943FF] text-white'
              : 'text-slate-700 dark:text-slate-300 hover:bg-[#EEF4FF] hover:text-[#0132AB] dark:hover:bg-slate-800/80 dark:hover:text-white'
          }`}
        >
          <FileCheck2 className="w-4 h-4" />
          <span>{t.student.tabTests}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('report')}
          className={`w-full min-h-[44px] flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors ${
            activeTab === 'report'
              ? 'bg-[#0943FF] text-white'
              : 'text-slate-700 dark:text-slate-300 hover:bg-[#EEF4FF] hover:text-[#0132AB] dark:hover:bg-slate-800/80 dark:hover:text-white'
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          <span>{t.student.tabReport}</span>
        </button>
      </aside>

      <div className="flex-1 min-w-0 space-y-6">
        {activeTab === 'cabinet' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                {t.student.personalCabinetTitle}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {studentProfile
                  ? `${studentProfile.groupName} · ${studentProfile.course}`
                  : t.student.personalCabinetSubtitle}
              </p>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-1">
                <div className="text-xs text-slate-500 dark:text-slate-400">{t.student.attendancePct}</div>
                <div className="text-2xl sm:text-3xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                  {attendanceStats.percentage !== null ? `${attendanceStats.percentage}%` : '—'}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {attendanceStats.present} · {attendanceStats.late} · {attendanceStats.absent}
                </div>
              </div>

              <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-1">
                <div className="text-xs text-slate-500 dark:text-slate-400">{t.student.avgGrade}</div>
                <div className="text-2xl sm:text-3xl font-bold font-mono-tabular text-[#0943FF] dark:text-[#60A5FA]">
                  {averageGrade !== null ? averageGrade : '—'}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                  {t.reports.outOf100} ({gradeRecords.length})
                </div>
              </div>

              <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-1">
                <div className="text-xs text-slate-500 dark:text-slate-400">{t.student.recordedLessons}</div>
                <div className="text-2xl sm:text-3xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                  {attendanceStats.total}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {t.student.inJournal}
                </div>
              </div>

              <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-1">
                <div className="text-xs text-slate-500 dark:text-slate-400">{t.student.testsLabel}</div>
                <div className="text-2xl sm:text-3xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                  {submissions.length}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {t.student.submittedLabel}
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {t.student.progressChartTitle}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t.student.progressChartSubtitle}
                </p>
              </div>
              <ProgressLineChart grades={gradeRecords} />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {t.student.attendanceHistoryTitle}
                  </h2>
                  <span className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
                    {attendanceStats.percentage !== null ? `${attendanceStats.percentage}%` : '—'}{' '}
                    {t.student.presentShort}
                  </span>
                </div>

                {attendanceRecords.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
                    {t.student.noAttendanceYet}
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {attendanceRecords.map((rec) => {
                      const statusColor =
                        rec.status === 'present'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : rec.status === 'late'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-red-700 dark:text-red-400';
                      const StatusIcon =
                        rec.status === 'present'
                          ? CheckCircle2
                          : rec.status === 'late'
                          ? Clock
                          : XCircle;
                      return (
                        <div
                          key={rec.id}
                          className="py-3 flex items-center justify-between gap-4 text-sm"
                        >
                          <span className="font-mono-tabular text-slate-800 dark:text-slate-200">
                            {rec.date}
                          </span>
                          <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${statusColor}`}>
                            <StatusIcon className="w-4 h-4 shrink-0" />
                            <span>{t.attendance[rec.status]}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {t.student.gradesListTitle}
                  </h2>
                  <span className="text-xs font-mono-tabular text-[#0943FF] dark:text-[#60A5FA] font-semibold">
                    {t.student.avgPrefix} {averageGrade !== null ? `${averageGrade}/100` : '—'}
                  </span>
                </div>

                {gradeRecords.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
                    {t.student.noGradesYet}
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {gradeRecords.map((gr) => (
                      <div key={gr.id} className="py-3 space-y-1">
                        <div className="flex items-center justify-between gap-4 text-sm">
                          <span className="font-mono-tabular text-slate-700 dark:text-slate-300">
                            {gr.date}
                          </span>
                          <span className="font-mono-tabular font-bold text-[#0943FF] dark:text-[#60A5FA]">
                            {gr.score} / 100
                          </span>
                        </div>
                        {gr.comment && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                            {gr.comment}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'tests' &&
          (FEATURE_FLAGS.testsEnabled ? (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                {t.student.weeklyTestsTitle}
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t.student.oneAttemptHint}
              </p>
            </div>

            {testSubmitSuccess && (
              <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 text-sm flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{testSubmitSuccess}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setTestSubmitSuccess(null)}
                  aria-label={t.common.dismiss}
                  className="p-1 rounded-lg opacity-70 hover:opacity-100 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {reviewSubmission && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      {t.student.resultPrefix} {reviewSubmission.testTitle}
                    </h2>
                    <p className="text-sm font-mono-tabular text-[#0943FF] dark:text-[#60A5FA] font-semibold">
                      {t.reports.scoreCol}: {reviewSubmission.totalScore}/{reviewSubmission.maxScore} (
                      {reviewSubmission.percentage}%)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReviewSubmission(null)}
                    className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    {t.common.close}
                  </button>
                </div>

                {reviewTest && (
                  <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                    {reviewTest.questions.map((q, idx) => {
                      const stuAns = reviewSubmission.answers.find((a) => a.questionId === q.id);
                      const isCorrect =
                        stuAns?.isCorrect === true ||
                        (q.type === 'mcq' &&
                          typeof stuAns?.correctIndex === 'number' &&
                          stuAns?.selectedIndex === stuAns.correctIndex);

                      const selectedOptionText =
                        typeof stuAns?.selectedIndex === 'number' && q.options?.[stuAns.selectedIndex]
                          ? q.options[stuAns.selectedIndex]
                          : t.student.notSelected;

                      const correctOptionText =
                        stuAns?.correctAnswerText ||
                        (typeof stuAns?.correctIndex === 'number' && q.options?.[stuAns.correctIndex]
                          ? q.options[stuAns.correctIndex]
                          : '');

                      return (
                        <div
                          key={q.id}
                          className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5 text-sm"
                        >
                          <div className="flex items-start gap-2 font-medium text-slate-900 dark:text-white">
                            {q.type === 'written' && stuAns?.isCorrect === null ? (
                              <Clock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                            ) : isCorrect ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            ) : (
                              <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                            )}
                            <span>
                              {idx + 1}. {q.prompt}
                            </span>
                          </div>

                          {q.type === 'mcq' ? (
                            <div className="pl-6 text-xs space-y-1 text-slate-600 dark:text-slate-400">
                              <div>
                                {t.student.yourAnswer}{' '}
                                <span className="font-medium text-slate-800 dark:text-slate-200">
                                  {selectedOptionText}
                                </span>
                              </div>
                              {!isCorrect && correctOptionText && (
                                <div className="text-emerald-700 dark:text-emerald-400">
                                  {t.student.correctAnswer} {correctOptionText}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="pl-6 text-xs space-y-1 text-slate-600 dark:text-slate-400">
                              <div>
                                {t.student.yourAnswer}{' '}
                                <span className="font-medium text-slate-800 dark:text-slate-200">
                                  {stuAns?.writtenText || t.teacher.noAnswerProvided}
                                </span>
                              </div>
                              {stuAns?.sampleAnswer && (
                                <div className="text-emerald-700 dark:text-emerald-400">
                                  {t.student.correctAnswer} {stuAns.sampleAnswer}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {!profileLoaded ? (
              <div className="p-10 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-center text-sm text-slate-500 dark:text-slate-400">
                {t.student.loadingTests}
              </div>
            ) : !studentProfile ? (
              <div className="p-10 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-center text-sm text-slate-500 dark:text-slate-400">
                {t.student.noProfileLinked}
              </div>
            ) : relevantTests.length === 0 ? (
              <div className="p-10 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-center text-sm text-slate-500 dark:text-slate-400">
                {t.student.noPublishedTests} ({studentProfile.groupName} · {studentProfile.course})
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {relevantTests.map((tst) => {
                  const existingSub = submissions.find((s) => s.testId === tst.id);
                  const pubDate = formatDateLabel(tst.publishedAt ?? tst.createdAt);
                  return (
                    <div
                      key={tst.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#0943FF] dark:text-[#60A5FA]">
                            {tst.course}
                          </span>
                          <span className="text-xs font-mono-tabular text-slate-500">
                            {tst.questions.length} {t.teacher.questionsCount} · {tst.durationMinutes}{' '}
                            {t.teacher.minutesShort}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900 dark:text-white">
                          {tst.title}
                        </h3>
                        {tst.description && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            {tst.description}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 pt-1">
                          <span>
                            {t.student.teacherPrefix} {tst.teacherName}
                          </span>
                          {pubDate && (
                            <span className="inline-flex items-center gap-1 font-mono-tabular">
                              <Calendar className="w-3.5 h-3.5" />
                              {t.student.publishedPrefix} {pubDate}
                            </span>
                          )}
                          {tst.dueDate && (
                            <span className="font-mono-tabular text-amber-700 dark:text-amber-400 font-medium">
                              {t.student.duePrefix} {tst.dueDate}
                            </span>
                          )}
                        </div>
                      </div>

                      {existingSub ? (
                        <button
                          type="button"
                          onClick={() => openReview(existingSub, tst)}
                          className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          {t.student.resultPrefix} {existingSub.percentage}% · {t.student.viewResultBtn}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => startTest(tst)}
                          className="min-h-[42px] px-4 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-xs font-semibold"
                        >
                          {t.student.startTestBtn}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          ) : (
            <UnderDevelopmentView
              sectionTitle={t.student.tabTests}
              onBack={() => setActiveTab('cabinet')}
              icon={<FileCheck2 className="w-8 h-8" />}
            />
          ))}

        {activeTab === 'report' && (
          <ReportsWorkspace
            role="student"
            currentUser={currentUser}
            center={center}
            groups={[]}
            students={studentProfile ? [studentProfile] : []}
            tests={relevantTests}
            submissions={submissions}
            studentAttendance={attendanceRecords}
            studentGrades={gradeRecords}
          />
        )}
      </div>

      {/* Mobile Bottom Nav */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 h-16">
        <button
          type="button"
          onClick={() => setActiveTab('cabinet')}
          className={`flex flex-col items-center justify-center gap-1 text-xs font-medium ${
            activeTab === 'cabinet'
              ? 'text-[#0943FF] dark:text-[#60A5FA] font-semibold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <User className="w-4 h-4" />
          <span className="truncate max-w-[90px]">{t.student.tabCabinet}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('tests')}
          className={`flex flex-col items-center justify-center gap-1 text-xs font-medium ${
            activeTab === 'tests'
              ? 'text-[#0943FF] dark:text-[#60A5FA] font-semibold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <FileCheck2 className="w-4 h-4" />
          <span className="truncate max-w-[90px]">{t.student.tabTests}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('report')}
          className={`flex flex-col items-center justify-center gap-1 text-xs font-medium ${
            activeTab === 'report'
              ? 'text-[#0943FF] dark:text-[#60A5FA] font-semibold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          <span className="truncate max-w-[90px]">{t.student.tabReport}</span>
        </button>
      </nav>
    </div>
  );
}
