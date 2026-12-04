import { useTranslation } from '../i18n/LanguageContext';

interface CourseStat {
  course: string;
  count: number;
}

interface CourseChartProps {
  data: CourseStat[];
}

export function CourseChart({ data }: CourseChartProps) {
  const { t } = useTranslation();
  const maxCount = Math.max(1, ...data.map((d) => d.count));

  if (data.length === 0) {
    return (
      <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
        {t.reports.noChartData}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-3.5">
        {data.map((item, idx) => {
          const widthPct = Math.round((item.count / maxCount) * 100);
          const barColor =
            idx % 2 === 0
              ? 'bg-[#0943FF] dark:bg-[#3B82F6]'
              : 'bg-[#0132AB] dark:bg-[#60A5FA]';
          return (
            <div key={item.course} className="space-y-1.5">
              <div className="flex items-center justify-between gap-4 text-sm">
                <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                  {item.course}
                </span>
                <span className="font-mono-tabular text-xs font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                  {item.count} {t.superAdmin.studentsCount}
                </span>
              </div>
              <div className="h-3 w-full rounded-md bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-md transition-all duration-300 ${barColor}`}
                  style={{ width: `${Math.max(item.count > 0 ? 6 : 0, widthPct)}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
