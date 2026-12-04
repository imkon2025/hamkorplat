import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Database,
  Download,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { buildFirestoreErrorInfo, getCenterDb, OperationType } from '../firebase';
import { getLocalDateString, getLocalMonthString } from '../utils/date';
import {
  AttendanceRecord,
  AttendanceStatus,
  BLUEPRINT_LIMITS,
  Center,
  GradeRecord,
  Group,
  Student,
  UserAccount,
} from '../types';
import {
  exportDailyJournalToExcel,
  exportMonthlyGroupJournalToExcel,
  MonthlyReportRow,
} from '../utils/excelExport';
import { seedDemoAttendanceAndGradesForCenter } from '../utils/demoData';
import { useTranslation } from '../i18n/LanguageContext';
import { logAuditEvent } from '../utils/auditLog';
import { ConfirmArchiveModal } from './ConfirmArchiveModal';

interface AdminJournalViewProps {
  currentUser: UserAccount;
  center: Center;
  groups: Group[];
  students: Student[];
}

interface DraftRow {
  status: AttendanceStatus;
  score: string;
  comment: string;
}

export function AdminJournalView({
  currentUser,
  center,
  groups,
  students,
}: AdminJournalViewProps) {
  const { t } = useTranslation();
  const centerDb = useMemo(() => getCenterDb(center), [center]);
  const journalLoadErrorRef = useRef(t.teacher.journalLoadError);
  journalLoadErrorRef.current = t.teacher.journalLoadError;
  const [subTab, setSubTab] = useState<'daily' | 'monthly'>('daily');
  const [selectedGroupId, setSelectedGroupId] = useState<string>(groups[0]?.id ?? '');
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalDateString());
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getLocalMonthString());

  const [rawGroupAttendance, setRawGroupAttendance] = useState<AttendanceRecord[]>([]);
  const [rawGroupGrades, setRawGroupGrades] = useState<GradeRecord[]>([]);
  const [draftRows, setDraftRows] = useState<Record<string, DraftRow>>({});
  const [saving, setSaving] = useState(false);
  const [seedingJournal, setSeedingJournal] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<{
    student: Student;
    docId: string;
  } | null>(null);
  const [archivingRow, setArchivingRow] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!selectedGroupId && groups.length > 0) {
      setSelectedGroupId(groups[0].id);
    }
  }, [groups, selectedGroupId]);

  useEffect(() => {
    setRawGroupAttendance([]);
    setRawGroupGrades([]);

    if (!selectedGroupId) {
      return;
    }

    let isMounted = true;

    const unsubAtt = onSnapshot(
      query(
        collection(centerDb, 'attendance'),
        where('centerId', '==', center.id),
        where('groupId', '==', selectedGroupId)
      ),
      (snap) => {
        if (!isMounted) return;
        setRawGroupAttendance(snap.docs.map((d) => d.data() as AttendanceRecord));
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'attendance')));
        if (isMounted) {
          setFeedback({ type: 'error', text: journalLoadErrorRef.current });
        }
      }
    );

    const unsubGr = onSnapshot(
      query(
        collection(centerDb, 'grades'),
        where('centerId', '==', center.id),
        where('groupId', '==', selectedGroupId)
      ),
      (snap) => {
        if (!isMounted) return;
        setRawGroupGrades(snap.docs.map((d) => d.data() as GradeRecord));
      },
      (err) => {
        console.error('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, 'grades')));
        if (isMounted) {
          setFeedback({ type: 'error', text: journalLoadErrorRef.current });
        }
      }
    );

    return () => {
      isMounted = false;
      unsubAtt();
      unsubGr();
    };
  }, [center.id, centerDb, selectedGroupId]);

  const groupAttendance = useMemo(
    () => rawGroupAttendance.filter((a) => a.archived !== true),
    [rawGroupAttendance]
  );

  const groupGrades = useMemo(
    () => rawGroupGrades.filter((g) => g.archived !== true),
    [rawGroupGrades]
  );

  const selectedGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) ?? null,
    [groups, selectedGroupId]
  );

  const groupStudents = useMemo(
    () => students.filter((s) => s.groupId === selectedGroupId),
    [students, selectedGroupId]
  );

  const recentDates = useMemo(() => {
    return Array.from(new Set(groupAttendance.map((a) => a.date)))
      .sort((a, b) => b.localeCompare(a))
      .slice(0, 8);
  }, [groupAttendance]);

  const dailyAttMap = useMemo(() => {
    const map: Record<string, AttendanceRecord> = {};
    groupAttendance
      .filter((a) => a.date === selectedDate)
      .forEach((a) => {
        map[a.studentId] = a;
      });
    return map;
  }, [groupAttendance, selectedDate]);

  const rawDailyAttMap = useMemo(() => {
    const map: Record<string, AttendanceRecord> = {};
    rawGroupAttendance
      .filter((a) => a.date === selectedDate)
      .forEach((a) => {
        map[a.studentId] = a;
      });
    return map;
  }, [rawGroupAttendance, selectedDate]);

  const dailyGradeMap = useMemo(() => {
    const map: Record<string, GradeRecord> = {};
    groupGrades
      .filter((g) => g.date === selectedDate)
      .forEach((g) => {
        map[g.studentId] = g;
      });
    return map;
  }, [groupGrades, selectedDate]);

  const rawDailyGradeMap = useMemo(() => {
    const map: Record<string, GradeRecord> = {};
    rawGroupGrades
      .filter((g) => g.date === selectedDate)
      .forEach((g) => {
        map[g.studentId] = g;
      });
    return map;
  }, [rawGroupGrades, selectedDate]);

  useEffect(() => {
    const next: Record<string, DraftRow> = {};
    for (const st of groupStudents) {
      const att = dailyAttMap[st.id];
      const gr = dailyGradeMap[st.id];
      next[st.id] = {
        status: att ? att.status : 'present',
        score: gr ? String(gr.score) : '',
        comment: gr ? gr.comment : '',
      };
    }
    setDraftRows(next);
  }, [groupStudents, dailyAttMap, dailyGradeMap]);

  const handleSaveAll = async () => {
    if (saving || !selectedGroup || !selectedDate || groupStudents.length === 0) return;
    setFeedback(null);

    for (const st of groupStudents) {
      const row = draftRows[st.id];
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

    setSaving(true);
    try {
      const batch = writeBatch(centerDb);
      for (const st of groupStudents) {
        const row = draftRows[st.id] ?? {
          status: 'present' as AttendanceStatus,
          score: '',
          comment: '',
        };
        const docId = `${selectedGroup.id}_${st.id}_${selectedDate}`;
        const attRef = doc(centerDb, 'attendance', docId);
        const existsAtt = Boolean(rawDailyAttMap[st.id]);

        if (existsAtt) {
          batch.update(attRef, {
            status: row.status,
            studentName: st.fullName,
            teacherId: selectedGroup.teacherUid,
            archived: false,
            deletedAt: null,
            deletedBy: '',
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(attRef, {
            id: docId,
            centerId: center.id,
            groupId: selectedGroup.id,
            studentId: st.id,
            studentUid: st.uid,
            studentName: st.fullName,
            date: selectedDate,
            status: row.status,
            teacherId: selectedGroup.teacherUid,
            archived: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const gradeRef = doc(centerDb, 'grades', docId);
        const existsGr = Boolean(rawDailyGradeMap[st.id]);
        if (row.score.trim() !== '') {
          const parsedScore = Math.round(Number(row.score));
          const cleanComment = row.comment.trim().slice(0, BLUEPRINT_LIMITS.NOTE_MAX);
          if (existsGr) {
            batch.update(gradeRef, {
              score: parsedScore,
              comment: cleanComment,
              studentName: st.fullName,
              teacherId: selectedGroup.teacherUid,
              archived: false,
              deletedAt: null,
              deletedBy: '',
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(gradeRef, {
              id: docId,
              centerId: center.id,
              groupId: selectedGroup.id,
              studentId: st.id,
              studentUid: st.uid,
              studentName: st.fullName,
              date: selectedDate,
              score: parsedScore,
              comment: cleanComment,
              teacherId: selectedGroup.teacherUid,
              archived: false,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } else if (existsGr) {
          batch.update(gradeRef, {
            archived: true,
            deletedAt: serverTimestamp(),
            deletedBy: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
      setFeedback({
        type: 'success',
        text: `${selectedDate} — ${t.teacher.saveAll}`,
      });
    } catch (err) {
      console.error('Admin journal save error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.WRITE, 'admin_journal_save')));
      setFeedback({ type: 'error', text: t.errors.unexpected });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmArchiveEntry = async () => {
    if (!archiveTarget) return;
    setArchivingRow(true);
    setFeedback(null);
    try {
      const { student, docId } = archiveTarget;
      const batch = writeBatch(centerDb);
      if (rawDailyAttMap[student.id]) {
        batch.update(doc(centerDb, 'attendance', docId), {
          archived: true,
          deletedAt: serverTimestamp(),
          deletedBy: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
      }
      if (rawDailyGradeMap[student.id]) {
        batch.update(doc(centerDb, 'grades', docId), {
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
        entityId: docId,
        entityName: `${student.fullName} (${selectedDate})`,
        targetDb: centerDb,
      });
      setArchiveTarget(null);
    } catch (err) {
      console.error('Archive journal entry error:', JSON.stringify(buildFirestoreErrorInfo(err, OperationType.UPDATE, `attendance/${archiveTarget.docId}`)));
      setFeedback({ type: 'error', text: t.errors.unexpected });
    } finally {
      setArchivingRow(false);
    }
  };

  const monthlyAttendance = useMemo(
    () => groupAttendance.filter((a) => a.date.startsWith(selectedMonth)),
    [groupAttendance, selectedMonth]
  );

  const monthlyGrades = useMemo(
    () => groupGrades.filter((g) => g.date.startsWith(selectedMonth)),
    [groupGrades, selectedMonth]
  );

  const monthlyReportRows: MonthlyReportRow[] = useMemo(() => {
    return groupStudents.map((st) => {
      const stAtt = monthlyAttendance.filter((a) => a.studentId === st.id);
      const stGr = monthlyGrades.filter((g) => g.studentId === st.id);
      const presentCount = stAtt.filter((a) => a.status === 'present').length;
      const lateCount = stAtt.filter((a) => a.status === 'late').length;
      const absentCount = stAtt.filter((a) => a.status === 'absent').length;
      const totalLessons = stAtt.length;
      const attendancePct =
        totalLessons > 0
          ? Math.round(((presentCount + lateCount) / totalLessons) * 100)
          : null;
      const averageScore =
        stGr.length > 0
          ? Math.round(stGr.reduce((acc, g) => acc + g.score, 0) / stGr.length)
          : null;
      return {
        studentId: st.id,
        fullName: st.fullName,
        totalLessons,
        presentCount,
        lateCount,
        absentCount,
        attendancePct,
        averageScore,
      };
    });
  }, [groupStudents, monthlyAttendance, monthlyGrades]);

  const handleExportExcel = async () => {
    if (!selectedGroup) return;
    setExporting(true);
    setFeedback(null);
    try {
      if (subTab === 'daily') {
        await exportDailyJournalToExcel({
          group: selectedGroup,
          date: selectedDate,
          students: groupStudents,
          attendanceMap: dailyAttMap,
          gradeMap: dailyGradeMap,
        });
      } else {
        await exportMonthlyGroupJournalToExcel({
          group: selectedGroup,
          month: selectedMonth,
          reportRows: monthlyReportRows,
          attendanceRecords: monthlyAttendance,
          gradeRecords: monthlyGrades,
        });
      }
      setFeedback({
        type: 'success',
        text: `${t.common.exportExcel} — ${t.reports.exportReady}`,
      });
    } catch (err) {
      console.error('Admin journal export error:', err);
      setFeedback({ type: 'error', text: t.errors.unexpected });
    } finally {
      setExporting(false);
    }
  };

  const handleSeedDemoJournal = async () => {
    setSeedingJournal(true);
    setFeedback(null);
    try {
      const count = await seedDemoAttendanceAndGradesForCenter(center.id);
      setFeedback({
        type: 'success',
        text: `${t.journal.seed5Lessons}: ${count}`,
      });
    } catch (err) {
      console.error('Seed demo journal error:', err);
      setFeedback({ type: 'error', text: t.errors.unexpected });
    } finally {
      setSeedingJournal(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            {t.journal.title}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {t.journal.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {center.id === 'cambridge_academy' && (
            <button
              type="button"
              onClick={handleSeedDemoJournal}
              disabled={seedingJournal || students.length === 0}
              className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 disabled:opacity-50 whitespace-nowrap"
            >
              <Database className="w-4 h-4 text-[#0943FF] dark:text-[#60A5FA]" />
              <span>{seedingJournal ? t.journal.seeding : t.journal.seed5Lessons}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exporting || !selectedGroup || groupStudents.length === 0}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>{exporting ? t.common.loading : t.common.exportExcel}</span>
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

      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/70">
        <button
          type="button"
          onClick={() => setSubTab('daily')}
          className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
            subTab === 'daily'
              ? 'bg-white dark:bg-[#0F172A] text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
          }`}
        >
          {t.journal.dailyTab}
        </button>
        <button
          type="button"
          onClick={() => setSubTab('monthly')}
          className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
            subTab === 'monthly'
              ? 'bg-white dark:bg-[#0F172A] text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
          }`}
        >
          {t.journal.monthlyTab}
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-7 space-y-1">
          <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
            {t.admin.groupLabel}
          </label>
          <select
            value={selectedGroupId}
            onChange={(e) => setSelectedGroupId(e.target.value)}
            className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100"
          >
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} · {g.teacherName}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-5 space-y-1">
          <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
            {subTab === 'daily' ? t.teacher.lessonDate : t.journal.monthLabel}
          </label>
          <div className="relative">
            <Calendar className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            {subTab === 'daily' ? (
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            ) : (
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            )}
          </div>
        </div>
      </div>

      {subTab === 'daily' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {recentDates.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400">{t.teacher.savedDates}</span>
                {recentDates.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setSelectedDate(d)}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg font-mono-tabular border transition-colors ${
                      selectedDate === d
                        ? 'bg-[#0943FF] border-[#0943FF] text-white font-semibold'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            ) : (
              <div />
            )}

            <button
              type="button"
              onClick={handleSaveAll}
              disabled={saving || groupStudents.length === 0}
              className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? t.teacher.savingJournal : t.teacher.saveAll}</span>
            </button>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
            {groupStudents.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                {t.teacher.noStudentsInGroup}
              </div>
            ) : (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                        <th className="py-3 px-4 font-medium">{t.roles.student}</th>
                        <th className="py-3 px-4 font-medium">{t.teacher.attendanceCol}</th>
                        <th className="py-3 px-4 font-medium w-32">{t.teacher.gradeCol}</th>
                        <th className="py-3 px-4 font-medium">{t.teacher.commentCol}</th>
                        <th className="py-3 px-4 text-right font-medium">{t.common.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {groupStudents.map((st) => {
                        const row = draftRows[st.id] ?? {
                          status: 'present' as AttendanceStatus,
                          score: '',
                          comment: '',
                        };
                        const hasSaved = Boolean(dailyAttMap[st.id] || dailyGradeMap[st.id]);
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
                                      setDraftRows((prev) => ({
                                        ...prev,
                                        [st.id]: { ...row, status },
                                      }))
                                    }
                                    className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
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
                            </td>
                            <td className="py-3.5 px-4">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                placeholder="0–100"
                                value={row.score}
                                onChange={(e) =>
                                  setDraftRows((prev) => ({
                                    ...prev,
                                    [st.id]: { ...row, score: e.target.value },
                                  }))
                                }
                                className="w-24 min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                              />
                            </td>
                            <td className="py-3.5 px-4">
                              <input
                                type="text"
                                maxLength={BLUEPRINT_LIMITS.NOTE_MAX}
                                placeholder={t.teacher.commentPlaceholder}
                                value={row.comment}
                                onChange={(e) =>
                                  setDraftRows((prev) => ({
                                    ...prev,
                                    [st.id]: { ...row, comment: e.target.value },
                                  }))
                                }
                                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                              />
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              {hasSaved && selectedGroup && (
                                <button
                                  type="button"
                                  title={t.teacher.deleteDayEntry}
                                  onClick={() =>
                                    setArchiveTarget({
                                      student: st,
                                      docId: `${selectedGroup.id}_${st.id}_${selectedDate}`,
                                    })
                                  }
                                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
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

                <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                  {groupStudents.map((st) => {
                    const row = draftRows[st.id] ?? {
                      status: 'present' as AttendanceStatus,
                      score: '',
                      comment: '',
                    };
                    const hasSaved = Boolean(dailyAttMap[st.id] || dailyGradeMap[st.id]);
                    return (
                      <div key={st.id} className="p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-sm text-slate-900 dark:text-white">
                            {st.fullName}
                          </span>
                          {hasSaved && selectedGroup && (
                            <button
                              type="button"
                              onClick={() =>
                                setArchiveTarget({
                                  student: st,
                                  docId: `${selectedGroup.id}_${st.id}_${selectedDate}`,
                                })
                              }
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
                                setDraftRows((prev) => ({
                                  ...prev,
                                  [st.id]: { ...row, status },
                                }))
                              }
                              className={`min-h-[40px] px-2 py-1.5 rounded-xl text-xs font-medium border ${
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
                              setDraftRows((prev) => ({
                                ...prev,
                                [st.id]: { ...row, score: e.target.value },
                              }))
                            }
                            className="w-24 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                          />
                          <input
                            type="text"
                            placeholder={t.teacher.commentPlaceholder}
                            value={row.comment}
                            onChange={(e) =>
                              setDraftRows((prev) => ({
                                ...prev,
                                [st.id]: { ...row, comment: e.target.value },
                              }))
                            }
                            className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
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

      {subTab === 'monthly' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
          {monthlyReportRows.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              {t.teacher.noStudentsInGroup}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                    <th className="py-3 px-4 font-medium">{t.roles.student}</th>
                    <th className="py-3 px-4 text-right font-medium">{t.journal.lessonsCol}</th>
                    <th className="py-3 px-4 text-right font-medium">{t.journal.presentCol}</th>
                    <th className="py-3 px-4 text-right font-medium">{t.journal.lateCol}</th>
                    <th className="py-3 px-4 text-right font-medium">{t.journal.absentCol}</th>
                    <th className="py-3 px-4 text-right font-medium">{t.journal.attendanceCol}</th>
                    <th className="py-3 px-4 text-right font-medium">{t.journal.avgGradeCol}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {monthlyReportRows.map((row) => (
                    <tr key={row.studentId}>
                      <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-white">
                        {row.fullName}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-600 dark:text-slate-300">
                        {row.totalLessons}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular text-emerald-700 dark:text-emerald-400">
                        {row.presentCount}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular text-amber-700 dark:text-amber-400">
                        {row.lateCount}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular text-red-700 dark:text-red-400">
                        {row.absentCount}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-[#0943FF] dark:text-[#60A5FA]">
                        {row.attendancePct !== null ? `${row.attendancePct}%` : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular font-semibold text-slate-900 dark:text-white">
                        {row.averageScore !== null ? `${row.averageScore}/100` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {archiveTarget && (
        <ConfirmArchiveModal
          isOpen={true}
          title={t.teacher.deleteDayEntry}
          description={t.teacher.deleteEntryConfirm}
          entityName={`${archiveTarget.student.fullName} · ${selectedDate}`}
          busy={archivingRow}
          onCancel={() => setArchiveTarget(null)}
          onConfirm={handleConfirmArchiveEntry}
        />
      )}
    </div>
  );
}
