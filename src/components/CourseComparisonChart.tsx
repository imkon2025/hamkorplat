import { CourseComparisonExportRow } from '../utils/pdfExport';
import { useTranslation } from '../i18n/LanguageContext';

interface CourseComparisonChartProps {
  rows: CourseComparisonExportRow[];
}

export function CourseComparisonChart({ rows }: CourseComparisonChartProps) {
  const { t } = useTranslation();

  if (rows.length === 0) {
    return (
      <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
        {t.reports.noChartData}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-5 text-xs text-slate-600 dark:text-slate-300">
        <div className="inline-flex items-center gap-2">
          <span className="w-3 h-3 rounded-sm bg-[#0943FF] dark:bg-[#60A5FA] inline-block" />
          <span>{t.reports.avgGradeLegend}</span>
        </div>
        <div className="inline-flex items-center gap-2">
          <span className="w-3 h-3 rounded-sm bg-emerald-600 dark:bg-emerald-500 inline-block" />
          <span>{t.reports.attendanceLegend}</span>
        </div>
      </div>

      <div className="space-y-4">
        {rows.map((r) => {
          const avgScore = r.averageGrade ?? 0;
          const attPct = r.attendancePct ?? 0;
          return (
            <div key={r.groupId} className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {r.groupName}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 ml-2">
                    {r.course} · {r.studentCount} {t.superAdmin.studentsCount}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-xs font-mono-tabular shrink-0">
                  <span className="text-[#0943FF] dark:text-[#60A5FA] font-semibold">
                    {t.reports.avgGrade}: {r.averageGrade !== null ? `${avgScore}` : '—'}
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    {t.journal.attendanceCol}: {r.attendancePct !== null ? `${attPct}%` : '—'}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="h-2.5 w-full rounded-md bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-md bg-[#0943FF] dark:bg-[#60A5FA] transition-all duration-300"
                    style={{ width: `${r.averageGrade !== null ? Math.max(4, avgScore) : 0}%` }}
                  />
                </div>
                <div className="h-2.5 w-full rounded-md bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-md bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
                    style={{ width: `${r.attendancePct !== null && attPct > 0 ? Math.max(4, attPct) : 0}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
