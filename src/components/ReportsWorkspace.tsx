import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  ArrowUpDown,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { buildFirestoreErrorInfo, getCenterDb, OperationType } from '../firebase';
import { getLocalMonthString, toTimestampMillis } from '../utils/date';
import {
  AttendanceRecord,
  Center,
  DEFAULT_COURSES,
  GradeRecord,
  Group,
  Student,
  TestAnswerKey,
  TestSubmission,
  UserAccount,
  WeeklyTest,
} from '../types';
import { useTranslation } from '../i18n/LanguageContext';
import { CourseComparisonChart } from './CourseComparisonChart';
import { ProgressLineChart } from './ProgressLineChart';
import {
  exportCourseReportToExcel,
  exportGroupReportToExcel,
  exportStudentReportToExcel,
  exportTestReportToExcel,
} from '../utils/excelExport';
import {
  CourseComparisonExportRow,
  exportCourseReportToPdf,
  exportGroupReportToPdf,
  exportStudentReportToPdf,
  exportTestReportToPdf,
  GroupReportExportRow,
  StudentPdfLessonRow,
  StudentPdfTestRow,
  TestReportExportRow,
  TestWrongQuestionExportItem,
} from '../utils/pdfExport';

type ReportType = 'student' | 'group' | 'test' | 'course';
type GroupSortKey = 'fullName' | 'averageGrade' | 'attendancePct' | 'lastTestPct';

interface ReportsWorkspaceProps {
  role: 'admin' | 'teacher' | 'student';
  currentUser: UserAccount;
  center: Center;
  groups: Group[];
  students: Student[];
  tests?: WeeklyTest[];
  submissions: TestSubmission[];
  studentAttendance?: AttendanceRecord[];
  studentGrades?: GradeRecord[];
}

function formatTimeSpent(seconds?: number): string {
  if (typeof seconds !== 'number' || Number.isNaN(seconds) || seconds < 0) {
    return '—';
  }
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ReportsWorkspace({
  role,
  currentUser,
  center,
  groups: rawGroups,
  students: rawStudents,
  tests: propTests,
  submissions: rawSubmissions,
  studentAttendance,
  studentGrades,
}: ReportsWorkspaceProps) {
  const { t } = useTranslation();
  const centerDb = useMemo(() => getCenterDb(center), [center]);
  const noPermissionRef = useRef(t.errors.noPermission);
  noPermissionRef.current = t.errors.noPermission;
  const [reportType, setReportType] = useState<ReportType>(
    role === 'student' ? 'student' : 'group'
  );
  const [rawAttendance, setRawAttendance] = useState<AttendanceRecord[]>(
    studentAttendance ?? []
  );
  const [rawGrades, setRawGrades] = useState<GradeRecord[]>(studentGrades ?? []);
  const [rawCenterTests, setRawCenterTests] = useState<WeeklyTest[]>(propTests ?? []);
  const [answerKeysMap, setAnswerKeysMap] = useState<Record<string, TestAnswerKey>>({});

  const groups = useMemo(() => rawGroups.filter((g) => g.archived !== true), [rawGroups]);
  const students = useMemo(() => rawStudents.filter((s) => s.archived !== true), [rawStudents]);
  const submissions = useMemo(
    () => rawSubmissions.filter((s) => s.archived !== true),
    [rawSubmissions]
  );
  const attendanceRecords = useMemo(
    () => rawAttendance.filter((a) => a.archived !== true),
    [rawAttendance]
  );
  const gradeRecords = useMemo(
    () => rawGrades.filter((g) => g.archived !== true),
    [rawGrades]
  );
  const activeTests = useMemo(
    () => (propTests ?? rawCenterTests).filter((tst) => tst.archived !== true),
    [propTests, rawCenterTests]
  );

  // Filters & sorting
  const [selectedStudentId, setSelectedStudentId] = useState<string>(students[0]?.id ?? '');
  const [selectedGroupId, setSelectedGroupId] = useState<string>(groups[0]?.id ?? '');
  const [groupMonthMode, setGroupMonthMode] = useState<'all' | 'month'>('all');
  const [groupMonth, setGroupMonth] = useState<string>(() => getLocalMonthString());
  const [groupSortKey, setGroupSortKey] = useState<GroupSortKey>('fullName');
  const [groupSortAsc, setGroupSortAsc] = useState<boolean>(true);
  const [selectedTestId, setSelectedTestId] = useState<string>('');
  const [selectedCourseFilter, setSelectedCourseFilter] = useState<string>('all');

  const [exportingType, setExportingType] = useState<'excel' | 'pdf' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (studentAttendance) setRawAttendance(studentAttendance);
  }, [studentAttendance]);

  useEffect(() => {
    if (studentGrades) setRawGrades(studentGrades);
  }, [studentGrades]);

  useEffect(() => {
    if (propTests) setRawCenterTests(propTests);
  }, [propTests]);

  useEffect(() => {
    if (students.length === 0) {
      if (selectedStudentId) setSelectedStudentId('');
      return;
    }
    if (!selectedStudentId || !students.some((s) => s.id === selectedStudentId)) {
      setSelectedStudentId(students[0].id);
    }
  }, [students, selectedStudentId]);

  useEffect(() => {
    if (groups.length === 0) {
      if (selectedGroupId) setSelectedGroupId('');
      return;
    }
    if (!selectedGroupId || !groups.some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId(groups[0].id);
    }
  }, [groups, selectedGroupId]);

  useEffect(() => {
    if (activeTests.length === 0) {
      if (selectedTestId) setSelectedTestId('');
      return;
    }
    if (!selectedTestId || !activeTests.some((tst) => tst.id === selectedTestId)) {
      setSelectedTestId(activeTests[0].id);
    }
  }, [activeTests, selectedTestId]);

  // Role-scoped Firestore reads: students NEVER access test_answer_keys
  useEffect(() => {
    if (role === 'student') {
      return;
    }

    let isMounted = true;
    setRawAttendance([]);
    setRawGrades([]);
    setAnswerKeysMap({});
    if (!propTests) {
      setRawCenterTests([]);
    }

    const attQuery =
      role === 'admin'
        ? query(collection(centerDb, 'attendance'), where('centerId', '==', center.id))
        : query(
            collection(centerDb, 'attendance'),
            where('centerId', '==', center.id),
            where('teacherId', '==', currentUser.uid)
          );

    const gradeQuery =
      role === 'admin'
        ? query(collection(centerDb, 'grades'), where('centerId', '==', center.id))
        : query(
            collection(centerDb, 'grades'),
            where('centerId', '==', center.id),
            where('teacherId', '==', currentUser.uid)
          );

    const keyQuery =
      role === 'admin'
        ? query(collection(centerDb, 'test_answer_keys'), where('centerId', '==', center.id))
        : query(
            collection(centerDb, 'test_answer_keys'),
            where('centerId', '==', center.id),
            where('teacherUid', '==', currentUser.uid)
          );

    const unsubAtt = onSnapshot(
      attQuery,
      (snap) => {
        if (isMounted) setRawAttendance(snap.docs.map((d) => d.data() as AttendanceRecord));
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'attendance')));
        if (isMounted) setFeedback({ type: 'error', text: noPermissionRef.current });
      }
    );

    const unsubGr = onSnapshot(
      gradeQuery,
      (snap) => {
        if (isMounted) setRawGrades(snap.docs.map((d) => d.data() as GradeRecord));
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'grades')));
        if (isMounted) setFeedback({ type: 'error', text: noPermissionRef.current });
      }
    );

    const unsubKeys = onSnapshot(
      keyQuery,
      (snap) => {
        if (!isMounted) return;
        const map: Record<string, TestAnswerKey> = {};
        snap.docs.forEach((d) => {
          const data = d.data() as TestAnswerKey;
          if (data.archived !== true) {
            map[data.testId] = data;
          }
        });
        setAnswerKeysMap(map);
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'test_answer_keys')));
      }
    );

    let unsubTests: (() => void) | undefined;
    if (!propTests && role === 'admin') {
      unsubTests = onSnapshot(
        query(collection(centerDb, 'tests'), where('centerId', '==', center.id)),
        (snap) => {
          if (isMounted) setRawCenterTests(snap.docs.map((d) => d.data() as WeeklyTest));
        },
        (err) => {
          console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'tests')));
        }
      );
    }

    return () => {
      isMounted = false;
      unsubAtt();
      unsubGr();
      unsubKeys();
      unsubTests?.();
    };
  }, [role, center.id, centerDb, currentUser.uid, propTests]);

  const evaluateSubmission = (sub: TestSubmission) => {
    const testObj = activeTests.find((tst) => tst.id === sub.testId);
    const keyObj = answerKeysMap[sub.testId];
    const wrongQuestions: TestWrongQuestionExportItem[] = [];

    let computedAutoScore = sub.autoScore;
    let computedMaxScore = sub.maxScore || 100;

    if (testObj) {
      let autoSum = 0;
      let maxSum = 0;

      testObj.questions.forEach((q, idx) => {
        const pts = q.points || 20;
        maxSum += pts;
        const ans = sub.answers.find((a) => a.questionId === q.id);
        const key = keyObj?.answers.find((k) => k.questionId === q.id);

        if (q.type === 'mcq') {
          const resolvedCorrectIdx =
            typeof key?.correctIndex === 'number'
              ? key.correctIndex
              : typeof ans?.correctIndex === 'number'
              ? ans.correctIndex
              : null;

          const isCorrect =
            ans?.isCorrect === true ||
            (typeof ans?.selectedIndex === 'number' &&
              resolvedCorrectIdx !== null &&
              ans.selectedIndex === resolvedCorrectIdx);

          if (isCorrect) {
            autoSum += pts;
          } else {
            const studentAnswerText =
              typeof ans?.selectedIndex === 'number' && q.options?.[ans.selectedIndex]
                ? q.options[ans.selectedIndex]
                : t.student.notSelected;
            const correctAnswerText =
              ans?.correctAnswerText ||
              (resolvedCorrectIdx !== null && q.options?.[resolvedCorrectIdx]
                ? q.options[resolvedCorrectIdx]
                : '—');
            wrongQuestions.push({
              questionIndex: idx + 1,
              prompt: q.prompt,
              studentAnswer: studentAnswerText,
              correctAnswer: correctAnswerText,
            });
          }
        } else if (q.type === 'written') {
          const ptsAwarded = ans?.pointsAwarded ?? 0;
          if (sub.status === 'graded' && ptsAwarded < pts) {
            wrongQuestions.push({
              questionIndex: idx + 1,
              prompt: q.prompt,
              studentAnswer: ans?.writtenText?.trim() || t.teacher.noAnswerProvided,
              correctAnswer: key?.sampleAnswer || ans?.sampleAnswer || t.reports.noComment,
            });
          }
        }
      });

      if (sub.autoScore === 0 && autoSum > 0) {
        computedAutoScore = autoSum;
      }
      if (maxSum > 0) {
        computedMaxScore = maxSum;
      }
    }

    const totalScore =
      sub.totalScore > 0 ? sub.totalScore : computedAutoScore + (sub.manualScore || 0);
    const percentage =
      sub.percentage > 0
        ? sub.percentage
        : computedMaxScore > 0
        ? Math.min(100, Math.round((totalScore / computedMaxScore) * 100))
        : 0;

    return {
      totalScore,
      maxScore: computedMaxScore,
      percentage,
      timeSpentLabel: formatTimeSpent(sub.timeSpentSeconds),
      statusLabel: sub.status === 'graded' ? t.admin.statusGraded : t.admin.statusPending,
      wrongQuestions,
    };
  };

  // 1. STUDENT REPORT DATA
  const targetStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) ?? students[0] ?? null,
    [students, selectedStudentId]
  );

  const studentAttList = useMemo(() => {
    if (!targetStudent) return [];
    return attendanceRecords
      .filter((a) => a.studentId === targetStudent.id || a.studentUid === targetStudent.uid)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [attendanceRecords, targetStudent]);

  const studentGradeList = useMemo(() => {
    if (!targetStudent) return [];
    return gradeRecords
      .filter((g) => g.studentId === targetStudent.id || g.studentUid === targetStudent.uid)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [gradeRecords, targetStudent]);

  const studentAvgGrade = useMemo(() => {
    if (studentGradeList.length === 0) return null;
    const sum = studentGradeList.reduce((acc, g) => acc + g.score, 0);
    return Math.round(sum / studentGradeList.length);
  }, [studentGradeList]);

  const studentAttendancePct = useMemo(() => {
    if (studentAttList.length === 0) return null;
    const attended = studentAttList.filter(
      (a) => a.status === 'present' || a.status === 'late'
    ).length;
    return Math.round((attended / studentAttList.length) * 100);
  }, [studentAttList]);

  const studentSubList = useMemo(() => {
    if (!targetStudent) return [];
    return submissions
      .filter((s) => s.studentId === targetStudent.id || s.studentUid === targetStudent.uid)
      .sort(
        (a, b) =>
          toTimestampMillis(b.submittedAt ?? b.gradedAt) -
          toTimestampMillis(a.submittedAt ?? a.gradedAt)
      );
  }, [submissions, targetStudent]);

  const studentTestRows: StudentPdfTestRow[] = useMemo(() => {
    return studentSubList.map((sub) => {
      const ev = evaluateSubmission(sub);
      return {
        testTitle: sub.testTitle,
        course: sub.course,
        scoreLabel: `${ev.totalScore}/${ev.maxScore}`,
        percentage: ev.percentage,
        timeSpentLabel: ev.timeSpentLabel,
        statusLabel: ev.statusLabel,
      };
    });
  }, [studentSubList, activeTests, answerKeysMap, t]);

  const studentLessonRows: StudentPdfLessonRow[] = useMemo(() => {
    const allDates = Array.from(
      new Set([
        ...studentAttList.map((a) => a.date),
        ...studentGradeList.map((g) => g.date),
      ])
    ).sort((a, b) => b.localeCompare(a));

    return allDates.map((d) => {
      const att = studentAttList.find((a) => a.date === d);
      const gr = studentGradeList.find((g) => g.date === d);
      return {
        date: d,
        attendanceStatus: att?.status ?? null,
        score: gr ? gr.score : null,
        comment: gr?.comment ?? '',
      };
    });
  }, [studentAttList, studentGradeList]);

  // 2. GROUP REPORT DATA
  const selectedGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) ?? groups[0] ?? null,
    [groups, selectedGroupId]
  );

  const groupReportRows: GroupReportExportRow[] = useMemo(() => {
    if (!selectedGroup) return [];
    const groupStudents = students.filter((s) => s.groupId === selectedGroup.id);

    const rows: GroupReportExportRow[] = groupStudents.map((st) => {
      const attList = attendanceRecords.filter(
        (a) =>
          a.groupId === selectedGroup.id &&
          (a.studentId === st.id || a.studentUid === st.uid) &&
          (groupMonthMode === 'all' || a.date.startsWith(groupMonth))
      );
      const grList = gradeRecords.filter(
        (g) =>
          g.groupId === selectedGroup.id &&
          (g.studentId === st.id || g.studentUid === st.uid) &&
          (groupMonthMode === 'all' || g.date.startsWith(groupMonth))
      );

      const attended = attList.filter((a) => a.status === 'present' || a.status === 'late').length;
      const attendancePct = attList.length > 0 ? Math.round((attended / attList.length) * 100) : null;
      const averageGrade =
        grList.length > 0
          ? Math.round(grList.reduce((acc, g) => acc + g.score, 0) / grList.length)
          : null;

      const stSubs = submissions
        .filter((s) => s.studentId === st.id || s.studentUid === st.uid)
        .sort(
          (a, b) =>
            toTimestampMillis(b.submittedAt ?? b.gradedAt) -
            toTimestampMillis(a.submittedAt ?? a.gradedAt)
        );
      const latestSub = stSubs[0];
      let lastTestScoreLabel = '—';
      let lastTestPct: number | null = null;
      if (latestSub) {
        const ev = evaluateSubmission(latestSub);
        lastTestScoreLabel = `${ev.totalScore}/${ev.maxScore} (${ev.percentage}%)`;
        lastTestPct = ev.percentage;
      }

      return {
        studentId: st.id,
        fullName: st.fullName,
        averageGrade,
        attendancePct,
        lastTestScoreLabel,
        lastTestPct,
        lessonsCount: attList.length,
      };
    });

    rows.sort((a, b) => {
      let cmp = 0;
      if (groupSortKey === 'fullName') {
        cmp = a.fullName.localeCompare(b.fullName);
      } else if (groupSortKey === 'averageGrade') {
        cmp = (a.averageGrade ?? -1) - (b.averageGrade ?? -1);
      } else if (groupSortKey === 'attendancePct') {
        cmp = (a.attendancePct ?? -1) - (b.attendancePct ?? -1);
      } else {
        cmp = (a.lastTestPct ?? -1) - (b.lastTestPct ?? -1);
      }
      return groupSortAsc ? cmp : -cmp;
    });

    return rows;
  }, [
    selectedGroup,
    students,
    attendanceRecords,
    gradeRecords,
    submissions,
    groupMonthMode,
    groupMonth,
    groupSortKey,
    groupSortAsc,
    activeTests,
    answerKeysMap,
    t,
  ]);

  const toggleGroupSort = (key: GroupSortKey) => {
    if (groupSortKey === key) {
      setGroupSortAsc((prev) => !prev);
    } else {
      setGroupSortKey(key);
      setGroupSortAsc(key === 'fullName');
    }
  };

  // 3. TEST REPORT DATA
  const selectedTest = useMemo(
    () => activeTests.find((tst) => tst.id === selectedTestId) ?? activeTests[0] ?? null,
    [activeTests, selectedTestId]
  );

  const testReportRows: TestReportExportRow[] = useMemo(() => {
    if (!selectedTest) return [];
    const testSubs = submissions.filter((s) => s.testId === selectedTest.id);
    return testSubs
      .map((sub) => {
        const ev = evaluateSubmission(sub);
        return {
          studentId: sub.studentId,
          studentName: sub.studentName,
          scoreLabel: `${ev.totalScore}/${ev.maxScore}`,
          totalScore: ev.totalScore,
          maxScore: ev.maxScore,
          percentage: ev.percentage,
          timeSpentLabel: ev.timeSpentLabel,
          statusLabel: ev.statusLabel,
          wrongQuestions: ev.wrongQuestions,
        };
      })
      .sort((a, b) => b.percentage - a.percentage);
  }, [selectedTest, submissions, activeTests, answerKeysMap, t]);

  const testAveragePct = useMemo(() => {
    if (testReportRows.length === 0) return 0;
    return Math.round(
      testReportRows.reduce((acc, r) => acc + r.percentage, 0) / testReportRows.length
    );
  }, [testReportRows]);

  // 4. COURSE COMPARISON REPORT DATA (ADMIN)
  const coursesList = center.courses.length > 0 ? center.courses : DEFAULT_COURSES;

  const courseComparisonRows: CourseComparisonExportRow[] = useMemo(() => {
    const filteredGroups =
      selectedCourseFilter === 'all'
        ? groups
        : groups.filter((g) => g.course === selectedCourseFilter);

    return filteredGroups.map((gr) => {
      const grStudents = students.filter((s) => s.groupId === gr.id);
      const grAtt = attendanceRecords.filter((a) => a.groupId === gr.id);
      const grGrades = gradeRecords.filter((g) => g.groupId === gr.id);
      const grSubs = submissions.filter((s) => s.groupId === gr.id);

      const attended = grAtt.filter((a) => a.status === 'present' || a.status === 'late').length;
      const attendancePct = grAtt.length > 0 ? Math.round((attended / grAtt.length) * 100) : null;
      const averageGrade =
        grGrades.length > 0
          ? Math.round(grGrades.reduce((acc, g) => acc + g.score, 0) / grGrades.length)
          : null;

      const avgTestPct =
        grSubs.length > 0
          ? Math.round(
              grSubs.reduce((acc, s) => acc + evaluateSubmission(s).percentage, 0) / grSubs.length
            )
          : null;

      return {
        groupId: gr.id,
        groupName: gr.name,
        course: gr.course,
        teacherName: gr.teacherName,
        studentCount: grStudents.length,
        averageGrade,
        attendancePct,
        averageTestPct: avgTestPct,
      };
    });
  }, [
    groups,
    students,
    attendanceRecords,
    gradeRecords,
    submissions,
    selectedCourseFilter,
    activeTests,
    answerKeysMap,
    t,
  ]);

  // EXPORT HANDLERS
  const handleExportExcel = async () => {
    setFeedback(null);
    setExportingType('excel');
    try {
      if (reportType === 'student' && targetStudent) {
        await exportStudentReportToExcel({
          studentName: targetStudent.fullName,
          groupName: targetStudent.groupName,
          course: targetStudent.course,
          averageGrade: studentAvgGrade,
          attendancePct: studentAttendancePct,
          testRows: studentTestRows,
          lessonRows: studentLessonRows,
        });
      } else if (reportType === 'group' && selectedGroup) {
        await exportGroupReportToExcel({
          groupName: selectedGroup.name,
          course: selectedGroup.course,
          monthLabel: groupMonthMode === 'all' ? t.reports.allMonths : groupMonth,
          rows: groupReportRows,
        });
      } else if (reportType === 'test' && selectedTest) {
        await exportTestReportToExcel({
          testTitle: selectedTest.title,
          rows: testReportRows,
        });
      } else if (reportType === 'course') {
        await exportCourseReportToExcel({
          courseLabel: selectedCourseFilter === 'all' ? t.common.allCourses : selectedCourseFilter,
          rows: courseComparisonRows,
        });
      }
      setFeedback({ type: 'success', text: `${t.common.exportExcel} — ${t.reports.exportReady}` });
    } catch (err) {
      console.error('Excel export error:', err);
      setFeedback({ type: 'error', text: t.errors.unexpected });
    } finally {
      setExportingType(null);
    }
  };

  const handleExportPdf = async () => {
    setFeedback(null);
    setExportingType('pdf');
    try {
      if (reportType === 'student' && targetStudent) {
        await exportStudentReportToPdf({
          centerName: center.name,
          centerLogoUrl: center.logoUrl,
          studentName: targetStudent.fullName,
          groupName: targetStudent.groupName,
          course: targetStudent.course,
          averageGrade: studentAvgGrade,
          attendancePct: studentAttendancePct,
          testRows: studentTestRows,
          lessonRows: studentLessonRows,
        });
      } else if (reportType === 'group' && selectedGroup) {
        await exportGroupReportToPdf({
          centerName: center.name,
          centerLogoUrl: center.logoUrl,
          groupName: selectedGroup.name,
          course: selectedGroup.course,
          teacherName: selectedGroup.teacherName,
          monthLabel: groupMonthMode === 'all' ? t.reports.allMonths : groupMonth,
          rows: groupReportRows,
        });
      } else if (reportType === 'test' && selectedTest) {
        const grpName =
          groups.find((g) => g.id === selectedTest.groupId)?.name ?? selectedTest.course;
        await exportTestReportToPdf({
          centerName: center.name,
          centerLogoUrl: center.logoUrl,
          testTitle: selectedTest.title,
          course: selectedTest.course,
          groupName: grpName,
          averagePct: testAveragePct,
          rows: testReportRows,
        });
      } else if (reportType === 'course') {
        await exportCourseReportToPdf({
          centerName: center.name,
          centerLogoUrl: center.logoUrl,
          courseLabel: selectedCourseFilter === 'all' ? t.common.allCourses : selectedCourseFilter,
          rows: courseComparisonRows,
        });
      }
      setFeedback({ type: 'success', text: `${t.common.exportPdf} — ${t.reports.exportReady}` });
    } catch (err) {
      console.error('PDF export error:', err);
      setFeedback({ type: 'error', text: t.errors.unexpected });
    } finally {
      setExportingType(null);
    }
  };

  const canExport =
    (reportType === 'student' && Boolean(targetStudent)) ||
    (reportType === 'group' && Boolean(selectedGroup)) ||
    (reportType === 'test' && Boolean(selectedTest)) ||
    reportType === 'course';

  const reportTabs: { id: ReportType; label: string; icon: React.ReactNode }[] = [
    ...(role !== 'student'
      ? [{ id: 'group' as ReportType, label: t.reports.tabGroup, icon: <Layers className="w-4 h-4" /> }]
      : []),
    {
      id: 'student',
      label: role === 'student' ? t.reports.tabMyReport : t.reports.tabStudent,
      icon: <User className="w-4 h-4" />,
    },
    ...(role !== 'student'
      ? [{ id: 'test' as ReportType, label: t.reports.tabTest, icon: <ClipboardList className="w-4 h-4" /> }]
      : []),
    ...(role === 'admin'
      ? [{ id: 'course' as ReportType, label: t.reports.tabCourse, icon: <BarChart3 className="w-4 h-4" /> }]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            {role === 'student' ? t.reports.studentHeaderTitle : t.reports.staffHeaderTitle}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {role === 'student'
              ? t.reports.studentHeaderSubtitle
              : role === 'teacher'
              ? t.reports.teacherHeaderSubtitle
              : t.reports.adminHeaderSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exportingType !== null || !canExport}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>{exportingType === 'excel' ? t.common.loading : t.common.exportExcel}</span>
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            disabled={exportingType !== null || !canExport}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>{exportingType === 'pdf' ? t.common.loading : t.common.exportPdf}</span>
          </button>
        </div>
      </div>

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
            className="p-1 rounded-lg opacity-70 hover:opacity-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {role !== 'student' && (
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/70 w-fit max-w-full">
          {reportTabs.map((tabItem) => {
            const active = reportType === tabItem.id;
            return (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => {
                  setReportType(tabItem.id);
                  setFeedback(null);
                }}
                className={`min-h-[38px] inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-[#0F172A] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tabItem.icon}
                <span>{tabItem.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* 1. STUDENT REPORT */}
      {reportType === 'student' && (
        <div className="space-y-6">
          {role !== 'student' && (
            <div className="max-w-md space-y-1">
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
                {t.reports.selectStudent}
              </label>
              <select
                value={targetStudent?.id ?? ''}
                onChange={(e) => setSelectedStudentId(e.target.value)}
                className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100"
              >
                {students.length === 0 ? (
                  <option value="">{t.reports.noStudentsFound}</option>
                ) : (
                  students.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.fullName} · {st.groupName} ({st.course})
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          {!targetStudent ? (
            <div className="p-10 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-center text-sm text-slate-500">
              {t.reports.noStudentsFound}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-1">
                  <div className="text-xs text-slate-500 dark:text-slate-400">{t.reports.studentAndCourse}</div>
                  <div className="text-base font-bold text-slate-900 dark:text-white truncate">
                    {targetStudent.fullName}
                  </div>
                  <div className="text-xs text-[#0943FF] dark:text-[#60A5FA] truncate">
                    {targetStudent.groupName} · {targetStudent.course}
                  </div>
                </div>

                <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-1">
                  <div className="text-xs text-slate-500 dark:text-slate-400">{t.reports.avgGrade}</div>
                  <div className="text-2xl sm:text-3xl font-bold font-mono-tabular text-[#0943FF] dark:text-[#60A5FA]">
                    {studentAvgGrade !== null ? `${studentAvgGrade}` : '—'}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {t.reports.outOf100} ({studentGradeList.length})
                  </div>
                </div>

                <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-1">
                  <div className="text-xs text-slate-500 dark:text-slate-400">{t.reports.attendancePct}</div>
                  <div className="text-2xl sm:text-3xl font-bold font-mono-tabular text-emerald-700 dark:text-emerald-400">
                    {studentAttendancePct !== null ? `${studentAttendancePct}%` : '—'}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {studentAttList.length} {t.reports.recordedLessons}
                  </div>
                </div>

                <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] space-y-1">
                  <div className="text-xs text-slate-500 dark:text-slate-400">{t.student.testsLabel}</div>
                  <div className="text-2xl sm:text-3xl font-bold font-mono-tabular text-slate-900 dark:text-white">
                    {studentTestRows.length}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {t.reports.submittedTests}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {t.reports.progressChartTitle}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {targetStudent.fullName}
                  </p>
                </div>
                <ProgressLineChart grades={studentGradeList} />
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
                <div className="p-5 border-b border-slate-100 dark:border-slate-800">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {t.reports.testResultsTitle}
                  </h2>
                </div>
                {studentTestRows.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    {t.reports.noTestsSubmitted}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                          <th className="py-3 px-4 font-medium">{t.reports.testCol}</th>
                          <th className="py-3 px-4 font-medium">{t.reports.courseCol}</th>
                          <th className="py-3 px-4 text-right font-medium">{t.reports.scoreCol}</th>
                          <th className="py-3 px-4 text-right font-medium">{t.reports.percentCol}</th>
                          <th className="py-3 px-4 text-right font-medium">{t.reports.timeSpentCol}</th>
                          <th className="py-3 px-4 font-medium">{t.reports.statusCol}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {studentTestRows.map((row, idx) => (
                          <tr key={`${row.testTitle}_${idx}`}>
                            <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-white">
                              {row.testTitle}
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-400">
                              {row.course}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-800 dark:text-slate-200">
                              {row.scoreLabel}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-[#0943FF] dark:text-[#60A5FA]">
                              {row.percentage}%
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-600 dark:text-slate-300">
                              {row.timeSpentLabel}
                            </td>
                            <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                              {row.statusLabel}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* 2. GROUP REPORT */}
      {reportType === 'group' && role !== 'student' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-5 space-y-1">
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
                {t.admin.groupLabel}
              </label>
              <select
                value={selectedGroup?.id ?? ''}
                onChange={(e) => setSelectedGroupId(e.target.value)}
                className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100"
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

            <div className="md:col-span-4 space-y-1">
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
                {t.reports.periodFilter}
              </label>
              <div className="flex items-center gap-1 p-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] min-h-[44px]">
                <button
                  type="button"
                  onClick={() => setGroupMonthMode('all')}
                  className={`flex-1 min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    groupMonthMode === 'all'
                      ? 'bg-[#0943FF] text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {t.reports.allMonths}
                </button>
                <button
                  type="button"
                  onClick={() => setGroupMonthMode('month')}
                  className={`flex-1 min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    groupMonthMode === 'month'
                      ? 'bg-[#0943FF] text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {t.reports.byMonth}
                </button>
              </div>
            </div>

            <div className="md:col-span-3 space-y-1">
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
                {t.reports.monthLabel}
              </label>
              <input
                type="month"
                disabled={groupMonthMode === 'all'}
                value={groupMonth}
                onChange={(e) => setGroupMonth(e.target.value)}
                className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] disabled:opacity-50 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
            {groupReportRows.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                {t.teacher.noStudentsInGroup}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                      <th className="py-3 px-4 font-medium">
                        <button
                          type="button"
                          onClick={() => toggleGroupSort('fullName')}
                          className="inline-flex items-center gap-1.5 font-medium hover:text-slate-900 dark:hover:text-white"
                        >
                          <span>{t.roles.student}</span>
                          <ArrowUpDown className="w-3.5 h-3.5" />
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right font-medium">{t.reports.lessonsCol}</th>
                      <th className="py-3 px-4 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleGroupSort('averageGrade')}
                          className="inline-flex items-center gap-1.5 font-medium hover:text-slate-900 dark:hover:text-white ml-auto"
                        >
                          <span>{t.reports.avgGrade}</span>
                          <ArrowUpDown className="w-3.5 h-3.5" />
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleGroupSort('attendancePct')}
                          className="inline-flex items-center gap-1.5 font-medium hover:text-slate-900 dark:hover:text-white ml-auto"
                        >
                          <span>{t.reports.attendancePct}</span>
                          <ArrowUpDown className="w-3.5 h-3.5" />
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => toggleGroupSort('lastTestPct')}
                          className="inline-flex items-center gap-1.5 font-medium hover:text-slate-900 dark:hover:text-white ml-auto"
                        >
                          <span>{t.reports.lastTestCol}</span>
                          <ArrowUpDown className="w-3.5 h-3.5" />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {groupReportRows.map((row) => (
                      <tr key={row.studentId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-white">
                          {row.fullName}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-600 dark:text-slate-300">
                          {row.lessonsCount}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular font-semibold text-slate-900 dark:text-white">
                          {row.averageGrade !== null ? `${row.averageGrade}/100` : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-emerald-700 dark:text-emerald-400">
                          {row.attendancePct !== null ? `${row.attendancePct}%` : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular text-[#0943FF] dark:text-[#60A5FA] font-semibold">
                          {row.lastTestScoreLabel}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. TEST REPORT */}
      {reportType === 'test' && role !== 'student' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-7 space-y-1">
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
                {t.reports.selectTest}
              </label>
              <select
                value={selectedTest?.id ?? ''}
                onChange={(e) => setSelectedTestId(e.target.value)}
                className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100"
              >
                {activeTests.length === 0 ? (
                  <option value="">{t.common.noData}</option>
                ) : (
                  activeTests.map((tst) => (
                    <option key={tst.id} value={tst.id}>
                      {tst.title} ({tst.course})
                    </option>
                  ))
                )}
              </select>
            </div>

            {selectedTest && (
              <div className="md:col-span-5 flex items-center justify-between gap-4 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] min-h-[44px] text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  {t.reports.submittedCountLabel}{' '}
                  <strong className="font-mono-tabular text-slate-900 dark:text-white">
                    {testReportRows.length}
                  </strong>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {t.reports.avgResultLabel}{' '}
                  <strong className="font-mono-tabular text-[#0943FF] dark:text-[#60A5FA]">
                    {testAveragePct}%
                  </strong>
                </span>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
            {testReportRows.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                {t.reports.noTestSubmissions}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                      <th className="py-3 px-4 font-medium">{t.roles.student}</th>
                      <th className="py-3 px-4 text-right font-medium">{t.reports.scoreCol}</th>
                      <th className="py-3 px-4 text-right font-medium">{t.reports.percentCol}</th>
                      <th className="py-3 px-4 text-right font-medium">{t.reports.timeSpentCol}</th>
                      <th className="py-3 px-4 font-medium">{t.reports.statusCol}</th>
                      <th className="py-3 px-4 text-right font-medium">{t.reports.errorsCol}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {testReportRows.map((row) => (
                      <tr key={row.studentId}>
                        <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-white">
                          {row.studentName}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-800 dark:text-slate-200">
                          {row.scoreLabel}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-[#0943FF] dark:text-[#60A5FA]">
                          {row.percentage}%
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-600 dark:text-slate-300">
                          {row.timeSpentLabel}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                          {row.statusLabel}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular font-semibold text-red-600 dark:text-red-400">
                          {row.wrongQuestions.length}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {testReportRows.some((r) => r.wrongQuestions.length > 0) && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-5">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#0943FF] dark:text-[#60A5FA]" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {t.reports.wrongQuestionsTitle}
                </h2>
              </div>

              <div className="space-y-5">
                {testReportRows
                  .filter((r) => r.wrongQuestions.length > 0)
                  .map((row) => (
                    <div
                      key={row.studentId}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-slate-900 dark:text-white">
                          {row.studentName}
                        </span>
                        <span className="text-xs font-mono-tabular text-red-600 dark:text-red-400 font-semibold">
                          {row.wrongQuestions.length} {t.reports.wrongCountSuffix}
                        </span>
                      </div>

                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {row.wrongQuestions.map((w) => (
                          <div key={w.questionIndex} className="py-2.5 space-y-1 text-xs">
                            <div className="font-medium text-slate-800 dark:text-slate-200 flex items-start gap-2">
                              <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0 mt-0.5" />
                              <span>
                                {w.questionIndex}. {w.prompt}
                              </span>
                            </div>
                            <div className="pl-5 text-slate-600 dark:text-slate-400">
                              {t.student.yourAnswer}{' '}
                              <span className="text-red-700 dark:text-red-400 font-medium">
                                {w.studentAnswer}
                              </span>
                            </div>
                            <div className="pl-5 text-emerald-700 dark:text-emerald-400">
                              {t.student.correctAnswer}{' '}
                              <span className="font-semibold">{w.correctAnswer}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. COURSE COMPARISON REPORT (ADMIN ONLY) */}
      {reportType === 'course' && role === 'admin' && (
        <div className="space-y-6">
          <div className="max-w-xs space-y-1">
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
              {t.reports.selectCourse}
            </label>
            <select
              value={selectedCourseFilter}
              onChange={(e) => setSelectedCourseFilter(e.target.value)}
              className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100"
            >
              <option value="all">{t.common.allCourses}</option>
              {coursesList.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#0943FF] dark:text-[#60A5FA]" />
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {t.reports.courseChartTitle}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t.reports.courseChartSubtitle}
                </p>
              </div>
            </div>
            <CourseComparisonChart rows={courseComparisonRows} />
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
            {courseComparisonRows.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                {t.admin.noGroupsFound}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                      <th className="py-3 px-4 font-medium">{t.reports.groupCol}</th>
                      <th className="py-3 px-4 font-medium">{t.reports.courseCol}</th>
                      <th className="py-3 px-4 font-medium">{t.admin.teacherLabel}</th>
                      <th className="py-3 px-4 text-right font-medium">{t.admin.tabStudents}</th>
                      <th className="py-3 px-4 text-right font-medium">{t.reports.avgGrade}</th>
                      <th className="py-3 px-4 text-right font-medium">{t.reports.attendancePct}</th>
                      <th className="py-3 px-4 text-right font-medium">{t.reports.avgTestCol}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {courseComparisonRows.map((row) => (
                      <tr key={row.groupId}>
                        <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-white">
                          {row.groupName}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-[#0943FF] dark:text-[#60A5FA] font-semibold">
                          {row.course}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-400">
                          {row.teacherName}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-700 dark:text-slate-300">
                          {row.studentCount}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular font-semibold text-slate-900 dark:text-white">
                          {row.averageGrade !== null ? `${row.averageGrade}/100` : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-emerald-700 dark:text-emerald-400">
                          {row.attendancePct !== null ? `${row.attendancePct}%` : '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-tabular font-semibold text-[#0943FF] dark:text-[#60A5FA]">
                          {row.averageTestPct !== null ? `${row.averageTestPct}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
