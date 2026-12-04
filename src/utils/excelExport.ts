import writeXlsxFile, { SheetData } from 'write-excel-file/browser';
import {
  ATTENDANCE_LABELS_TG,
  AttendanceRecord,
  GradeRecord,
  Group,
  Student,
} from '../types';
import {
  CourseComparisonExportRow,
  GroupReportExportRow,
  StudentPdfLessonRow,
  StudentPdfTestRow,
  TestReportExportRow,
} from './pdfExport';
import { getLocalDateString, toSafeDownloadFileName } from './date';

export interface MonthlyReportRow {
  studentId: string;
  fullName: string;
  totalLessons: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  attendancePct: number | null;
  averageScore: number | null;
}

function sanitizeFileName(raw: string): string {
  return toSafeDownloadFileName(raw, 'export');
}

export async function exportDailyJournalToExcel(params: {
  group: Group;
  date: string;
  students: Student[];
  attendanceMap: Record<string, AttendanceRecord>;
  gradeMap: Record<string, GradeRecord>;
}) {
  const { group, date, students, attendanceMap, gradeMap } = params;

  const headerRow = [
    { value: '№', fontWeight: 'bold' as const },
    { value: 'Ному насаби донишҷӯ', fontWeight: 'bold' as const },
    { value: 'Гурӯҳ', fontWeight: 'bold' as const },
    { value: 'Сана', fontWeight: 'bold' as const },
    { value: 'Давомот', fontWeight: 'bold' as const },
    { value: 'Баҳо (0-100)', fontWeight: 'bold' as const },
    { value: 'Шарҳи омӯзгор', fontWeight: 'bold' as const },
  ];

  const dataRows: SheetData = students.map((st, idx) => {
    const att = attendanceMap[st.id];
    const gr = gradeMap[st.id];
    return [
      { type: Number, value: idx + 1 },
      { type: String, value: st.fullName },
      { type: String, value: group.name },
      { type: String, value: date },
      { type: String, value: att ? ATTENDANCE_LABELS_TG[att.status] : 'Қайд нашудааст' },
      gr ? { type: Number, value: gr.score } : null,
      { type: String, value: gr?.comment || '' },
    ];
  });

  const safeName = sanitizeFileName(group.name);
  await writeXlsxFile([headerRow, ...dataRows], {
    sheet: 'Журнали рӯзона',
    columns: [
      { width: 6 },
      { width: 28 },
      { width: 26 },
      { width: 14 },
      { width: 18 },
      { width: 15 },
      { width: 38 },
    ],
  }).toFile(`journal_${safeName}_${date}.xlsx`);
}

export async function exportMonthlyGroupJournalToExcel(params: {
  group: Group;
  month: string;
  reportRows: MonthlyReportRow[];
  attendanceRecords: AttendanceRecord[];
  gradeRecords: GradeRecord[];
}) {
  const { group, month, reportRows, attendanceRecords, gradeRecords } = params;

  const summaryHeader = [
    { value: '№', fontWeight: 'bold' as const },
    { value: 'Ному насаби донишҷӯ', fontWeight: 'bold' as const },
    { value: 'Ҳамагӣ дарсҳо', fontWeight: 'bold' as const },
    { value: 'Ҳозир', fontWeight: 'bold' as const },
    { value: 'Дермонда', fontWeight: 'bold' as const },
    { value: 'Ғоиб', fontWeight: 'bold' as const },
    { value: 'Давомот (%)', fontWeight: 'bold' as const },
    { value: 'Баҳои миёна', fontWeight: 'bold' as const },
  ];

  const summaryRows: SheetData = reportRows.map((r, idx) => [
    { type: Number, value: idx + 1 },
    { type: String, value: r.fullName },
    { type: Number, value: r.totalLessons },
    { type: Number, value: r.presentCount },
    { type: Number, value: r.lateCount },
    { type: Number, value: r.absentCount },
    r.attendancePct !== null ? { type: Number, value: r.attendancePct } : null,
    r.averageScore !== null ? { type: Number, value: r.averageScore } : null,
  ]);

  const gradeLookup: Record<string, GradeRecord> = {};
  gradeRecords.forEach((g) => {
    gradeLookup[`${g.studentId}_${g.date}`] = g;
  });

  const detailHeader = [
    { value: 'Сана', fontWeight: 'bold' as const },
    { value: 'Ному насаби донишҷӯ', fontWeight: 'bold' as const },
    { value: 'Давомот', fontWeight: 'bold' as const },
    { value: 'Баҳо (0-100)', fontWeight: 'bold' as const },
    { value: 'Шарҳ', fontWeight: 'bold' as const },
  ];

  const sortedAtt = [...attendanceRecords].sort((a, b) => b.date.localeCompare(a.date));
  const detailRows: SheetData = sortedAtt.map((a) => {
    const gr = gradeLookup[`${a.studentId}_${a.date}`];
    return [
      { type: String, value: a.date },
      { type: String, value: a.studentName },
      { type: String, value: ATTENDANCE_LABELS_TG[a.status] },
      gr ? { type: Number, value: gr.score } : null,
      { type: String, value: gr?.comment || '' },
    ];
  });

  const safeName = sanitizeFileName(group.name);
  await writeXlsxFile([
    {
      sheet: 'Ҳисоботи моҳона',
      data: [summaryHeader, ...summaryRows],
      columns: [
        { width: 6 },
        { width: 28 },
        { width: 16 },
        { width: 12 },
        { width: 12 },
        { width: 12 },
        { width: 16 },
        { width: 16 },
      ],
    },
    {
      sheet: 'Сабтҳои рӯзона',
      data: [detailHeader, ...detailRows],
      columns: [
        { width: 14 },
        { width: 28 },
        { width: 18 },
        { width: 15 },
        { width: 38 },
      ],
    },
  ]).toFile(`journal_${safeName}_${month}.xlsx`);
}

export async function exportStudentReportToExcel(params: {
  studentName: string;
  groupName: string;
  course: string;
  averageGrade: number | null;
  attendancePct: number | null;
  testRows: StudentPdfTestRow[];
  lessonRows: StudentPdfLessonRow[];
}) {
  const { studentName, groupName, course, averageGrade, attendancePct, testRows, lessonRows } = params;

  const summaryHeader = [
    { value: 'Донишҷӯ', fontWeight: 'bold' as const },
    { value: 'Гурӯҳ', fontWeight: 'bold' as const },
    { value: 'Курс', fontWeight: 'bold' as const },
    { value: 'Баҳои миёна', fontWeight: 'bold' as const },
    { value: 'Давомот (%)', fontWeight: 'bold' as const },
  ];

  const summaryRow: SheetData = [
    [
      { type: String, value: studentName },
      { type: String, value: groupName },
      { type: String, value: course },
      averageGrade !== null ? { type: Number, value: averageGrade } : null,
      attendancePct !== null ? { type: Number, value: attendancePct } : null,
    ],
  ];

  const testsHeader = [
    { value: '№', fontWeight: 'bold' as const },
    { value: 'Номи тест', fontWeight: 'bold' as const },
    { value: 'Курс', fontWeight: 'bold' as const },
    { value: 'Хол', fontWeight: 'bold' as const },
    { value: 'Фоиз (%)', fontWeight: 'bold' as const },
    { value: 'Вақти сарфшуда', fontWeight: 'bold' as const },
    { value: 'Ҳолат', fontWeight: 'bold' as const },
  ];

  const testsData: SheetData = testRows.map((r, i) => [
    { type: Number, value: i + 1 },
    { type: String, value: r.testTitle },
    { type: String, value: r.course },
    { type: String, value: r.scoreLabel },
    { type: Number, value: r.percentage },
    { type: String, value: r.timeSpentLabel },
    { type: String, value: r.statusLabel },
  ]);

  const lessonsHeader = [
    { value: 'Сана', fontWeight: 'bold' as const },
    { value: 'Давомот', fontWeight: 'bold' as const },
    { value: 'Баҳо (0-100)', fontWeight: 'bold' as const },
    { value: 'Шарҳи омӯзгор', fontWeight: 'bold' as const },
  ];

  const lessonsData: SheetData = lessonRows.map((r) => [
    { type: String, value: r.date },
    { type: String, value: r.attendanceStatus ? ATTENDANCE_LABELS_TG[r.attendanceStatus] : '—' },
    r.score !== null ? { type: Number, value: r.score } : null,
    { type: String, value: r.comment || '' },
  ]);

  await writeXlsxFile([
    {
      sheet: 'Тестҳои донишҷӯ',
      data: [summaryHeader, ...summaryRow, [], testsHeader, ...testsData],
      columns: [
        { width: 24 },
        { width: 28 },
        { width: 16 },
        { width: 14 },
        { width: 14 },
        { width: 18 },
        { width: 20 },
      ],
    },
    {
      sheet: 'Дарсҳо ва баҳоҳо',
      data: [lessonsHeader, ...lessonsData],
      columns: [
        { width: 14 },
        { width: 18 },
        { width: 15 },
        { width: 38 },
      ],
    },
  ]).toFile(`student_report_${sanitizeFileName(studentName)}.xlsx`);
}

export async function exportGroupReportToExcel(params: {
  groupName: string;
  course: string;
  monthLabel: string;
  rows: GroupReportExportRow[];
}) {
  const { groupName, course, monthLabel, rows } = params;

  const headerRow = [
    { value: '№', fontWeight: 'bold' as const },
    { value: 'Ному насаби донишҷӯ', fontWeight: 'bold' as const },
    { value: 'Гурӯҳ', fontWeight: 'bold' as const },
    { value: 'Курс', fontWeight: 'bold' as const },
    { value: 'Давра', fontWeight: 'bold' as const },
    { value: 'Дарсҳо', fontWeight: 'bold' as const },
    { value: 'Давомот (%)', fontWeight: 'bold' as const },
    { value: 'Баҳои миёна', fontWeight: 'bold' as const },
    { value: 'Тести охирин', fontWeight: 'bold' as const },
  ];

  const dataRows: SheetData = rows.map((r, i) => [
    { type: Number, value: i + 1 },
    { type: String, value: r.fullName },
    { type: String, value: groupName },
    { type: String, value: course },
    { type: String, value: monthLabel },
    { type: Number, value: r.lessonsCount },
    r.attendancePct !== null ? { type: Number, value: r.attendancePct } : null,
    r.averageGrade !== null ? { type: Number, value: r.averageGrade } : null,
    { type: String, value: r.lastTestScoreLabel },
  ]);

  await writeXlsxFile([headerRow, ...dataRows], {
    sheet: 'Ҳисоботи гурӯҳ',
    columns: [
      { width: 6 },
      { width: 28 },
      { width: 24 },
      { width: 14 },
      { width: 16 },
      { width: 12 },
      { width: 15 },
      { width: 15 },
      { width: 18 },
    ],
  }).toFile(`group_report_${sanitizeFileName(groupName)}.xlsx`);
}

export async function exportTestReportToExcel(params: {
  testTitle: string;
  rows: TestReportExportRow[];
}) {
  const { testTitle, rows } = params;

  const summaryHeader = [
    { value: '№', fontWeight: 'bold' as const },
    { value: 'Донишҷӯ', fontWeight: 'bold' as const },
    { value: 'Хол', fontWeight: 'bold' as const },
    { value: 'Холи максималӣ', fontWeight: 'bold' as const },
    { value: 'Фоиз (%)', fontWeight: 'bold' as const },
    { value: 'Вақти сарфшуда', fontWeight: 'bold' as const },
    { value: 'Ҳолат', fontWeight: 'bold' as const },
    { value: 'Шумораи хатоҳо', fontWeight: 'bold' as const },
  ];

  const summaryRows: SheetData = rows.map((r, i) => [
    { type: Number, value: i + 1 },
    { type: String, value: r.studentName },
    { type: Number, value: r.totalScore },
    { type: Number, value: r.maxScore },
    { type: Number, value: r.percentage },
    { type: String, value: r.timeSpentLabel },
    { type: String, value: r.statusLabel },
    { type: Number, value: r.wrongQuestions.length },
  ]);

  const wrongHeader = [
    { value: 'Донишҷӯ', fontWeight: 'bold' as const },
    { value: '№ Савол', fontWeight: 'bold' as const },
    { value: 'Матни савол', fontWeight: 'bold' as const },
    { value: 'Ҷавоби донишҷӯ', fontWeight: 'bold' as const },
    { value: 'Ҷавоби дуруст', fontWeight: 'bold' as const },
  ];

  const wrongRows: SheetData = rows.flatMap((r) =>
    r.wrongQuestions.map((w) => [
      { type: String, value: r.studentName },
      { type: Number, value: w.questionIndex },
      { type: String, value: w.prompt },
      { type: String, value: w.studentAnswer },
      { type: String, value: w.correctAnswer },
    ])
  );

  await writeXlsxFile([
    {
      sheet: 'Натиҷаҳои тест',
      data: [summaryHeader, ...summaryRows],
      columns: [
        { width: 6 },
        { width: 26 },
        { width: 12 },
        { width: 16 },
        { width: 12 },
        { width: 18 },
        { width: 20 },
        { width: 16 },
      ],
    },
    {
      sheet: 'Саволҳои нодуруст',
      data: [wrongHeader, ...wrongRows],
      columns: [
        { width: 24 },
        { width: 10 },
        { width: 42 },
        { width: 28 },
        { width: 28 },
      ],
    },
  ]).toFile(`test_report_${sanitizeFileName(testTitle)}.xlsx`);
}

export async function exportCourseReportToExcel(params: {
  courseLabel: string;
  rows: CourseComparisonExportRow[];
}) {
  const { courseLabel, rows } = params;

  const headerRow = [
    { value: '№', fontWeight: 'bold' as const },
    { value: 'Гурӯҳ', fontWeight: 'bold' as const },
    { value: 'Курс', fontWeight: 'bold' as const },
    { value: 'Омӯзгор', fontWeight: 'bold' as const },
    { value: 'Шумораи донишҷӯён', fontWeight: 'bold' as const },
    { value: 'Баҳои миёна', fontWeight: 'bold' as const },
    { value: 'Давомот (%)', fontWeight: 'bold' as const },
    { value: 'Натиҷаи миёнаи тест (%)', fontWeight: 'bold' as const },
  ];

  const dataRows: SheetData = rows.map((r, i) => [
    { type: Number, value: i + 1 },
    { type: String, value: r.groupName },
    { type: String, value: r.course },
    { type: String, value: r.teacherName },
    { type: Number, value: r.studentCount },
    r.averageGrade !== null ? { type: Number, value: r.averageGrade } : null,
    r.attendancePct !== null ? { type: Number, value: r.attendancePct } : null,
    r.averageTestPct !== null ? { type: Number, value: r.averageTestPct } : null,
  ]);

  await writeXlsxFile([headerRow, ...dataRows], {
    sheet: 'Ҳисоботи курсҳо',
    columns: [
      { width: 6 },
      { width: 26 },
      { width: 14 },
      { width: 24 },
      { width: 18 },
      { width: 16 },
      { width: 16 },
      { width: 22 },
    ],
  }).toFile(`course_report_${sanitizeFileName(courseLabel)}.xlsx`);
}

export async function exportCenterFullArchiveToExcel(params: {
  centerName: string;
  students: Student[];
  attendanceRecords: AttendanceRecord[];
  gradeRecords: GradeRecord[];
  submissions: {
    studentName: string;
    testTitle: string;
    course: string;
    totalScore: number;
    maxScore: number;
    percentage: number;
    status: string;
  }[];
}) {
  const { centerName, students, attendanceRecords, gradeRecords, submissions } = params;

  const studentsHeader = [
    { value: 'ID', fontWeight: 'bold' as const },
    { value: 'Full Name', fontWeight: 'bold' as const },
    { value: 'Email', fontWeight: 'bold' as const },
    { value: 'Phone', fontWeight: 'bold' as const },
    { value: 'Group', fontWeight: 'bold' as const },
    { value: 'Course', fontWeight: 'bold' as const },
    { value: 'Archived', fontWeight: 'bold' as const },
  ];
  const studentsRows: SheetData = students.map((s) => [
    { type: String, value: s.id },
    { type: String, value: s.fullName },
    { type: String, value: s.email },
    { type: String, value: s.phone || '' },
    { type: String, value: s.groupName },
    { type: String, value: s.course },
    { type: String, value: s.archived ? 'Yes' : 'No' },
  ]);

  const gradesHeader = [
    { value: 'Date', fontWeight: 'bold' as const },
    { value: 'Student', fontWeight: 'bold' as const },
    { value: 'Group ID', fontWeight: 'bold' as const },
    { value: 'Score', fontWeight: 'bold' as const },
    { value: 'Comment', fontWeight: 'bold' as const },
  ];
  const gradesRows: SheetData = gradeRecords.map((g) => [
    { type: String, value: g.date },
    { type: String, value: g.studentName },
    { type: String, value: g.groupId },
    { type: Number, value: g.score },
    { type: String, value: g.comment || '' },
  ]);

  const attHeader = [
    { value: 'Date', fontWeight: 'bold' as const },
    { value: 'Student', fontWeight: 'bold' as const },
    { value: 'Group ID', fontWeight: 'bold' as const },
    { value: 'Status', fontWeight: 'bold' as const },
  ];
  const attRows: SheetData = attendanceRecords.map((a) => [
    { type: String, value: a.date },
    { type: String, value: a.studentName },
    { type: String, value: a.groupId },
    { type: String, value: ATTENDANCE_LABELS_TG[a.status] },
  ]);

  const subHeader = [
    { value: 'Student', fontWeight: 'bold' as const },
    { value: 'Test', fontWeight: 'bold' as const },
    { value: 'Course', fontWeight: 'bold' as const },
    { value: 'Score', fontWeight: 'bold' as const },
    { value: 'Max Score', fontWeight: 'bold' as const },
    { value: 'Percent (%)', fontWeight: 'bold' as const },
    { value: 'Status', fontWeight: 'bold' as const },
  ];
  const subRows: SheetData = submissions.map((s) => [
    { type: String, value: s.studentName },
    { type: String, value: s.testTitle },
    { type: String, value: s.course },
    { type: Number, value: s.totalScore },
    { type: Number, value: s.maxScore },
    { type: Number, value: s.percentage },
    { type: String, value: s.status },
  ]);

  const today = getLocalDateString();
  await writeXlsxFile([
    {
      sheet: 'Students',
      data: [studentsHeader, ...studentsRows],
      columns: [
        { width: 20 },
        { width: 26 },
        { width: 28 },
        { width: 18 },
        { width: 24 },
        { width: 14 },
        { width: 10 },
      ],
    },
    {
      sheet: 'Grades',
      data: [gradesHeader, ...gradesRows],
      columns: [
        { width: 14 },
        { width: 26 },
        { width: 20 },
        { width: 10 },
        { width: 38 },
      ],
    },
    {
      sheet: 'Attendance',
      data: [attHeader, ...attRows],
      columns: [
        { width: 14 },
        { width: 26 },
        { width: 20 },
        { width: 16 },
      ],
    },
    {
      sheet: 'Test Results',
      data: [subHeader, ...subRows],
      columns: [
        { width: 26 },
        { width: 32 },
        { width: 16 },
        { width: 10 },
        { width: 12 },
        { width: 14 },
        { width: 16 },
      ],
    },
  ]).toFile(`center_archive_${sanitizeFileName(centerName)}_${today}.xlsx`);
}

export async function exportSuperAiReportToExcel(params: {
  title: string;
  summaryCards?: Array<{ label: string; value: string; hint?: string }>;
  columns: string[];
  rows: string[][];
}): Promise<void> {
  const { title, summaryCards = [], columns, rows } = params;

  const headerRow = columns.map((col) => ({
    value: col,
    fontWeight: 'bold' as const,
  }));

  const dataRows: SheetData = rows.map((r) =>
    columns.map((_, idx) => ({
      type: String,
      value: r[idx] ?? '',
    }))
  );

  const sheets: Array<{
    sheet: string;
    data: SheetData;
    columns: Array<{ width: number }>;
  }> = [
    {
      sheet: 'Ҳисобот',
      data: [headerRow, ...dataRows],
      columns: columns.map((col) => ({
        width: Math.min(42, Math.max(14, col.length + 6)),
      })),
    },
  ];

  if (summaryCards.length > 0) {
    const kpiHeader = [
      { value: 'Нишондиҳанда', fontWeight: 'bold' as const },
      { value: 'Қимат', fontWeight: 'bold' as const },
      { value: 'Шарҳ', fontWeight: 'bold' as const },
    ];
    const kpiRows: SheetData = summaryCards.map((c) => [
      { type: String, value: c.label },
      { type: String, value: c.value },
      { type: String, value: c.hint || '' },
    ]);
    sheets.unshift({
      sheet: 'Нишондиҳандаҳо',
      data: [kpiHeader, ...kpiRows],
      columns: [{ width: 30 }, { width: 20 }, { width: 38 }],
    });
  }

  await writeXlsxFile(sheets).toFile(
    `hamkor_super_ai_${sanitizeFileName(title)}_${getLocalDateString()}.xlsx`
  );
}

