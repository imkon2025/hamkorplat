import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import notoRegularUrl from '../assets/fonts/NotoSans-Regular.ttf?url';
import notoBoldUrl from '../assets/fonts/NotoSans-Bold.ttf?url';
import { ATTENDANCE_LABELS_TG } from '../types';
import { getLocalDateString, toSafeDownloadFileName } from './date';

export interface StudentPdfTestRow {
  testTitle: string;
  course: string;
  scoreLabel: string;
  percentage: number;
  timeSpentLabel: string;
  statusLabel: string;
}

export interface StudentPdfLessonRow {
  date: string;
  attendanceStatus: 'present' | 'absent' | 'late' | null;
  score: number | null;
  comment: string;
}

export interface GroupReportExportRow {
  studentId: string;
  fullName: string;
  averageGrade: number | null;
  attendancePct: number | null;
  lastTestScoreLabel: string;
  lastTestPct: number | null;
  lessonsCount: number;
}

export interface TestWrongQuestionExportItem {
  questionIndex: number;
  prompt: string;
  studentAnswer: string;
  correctAnswer: string;
}

export interface TestReportExportRow {
  studentId: string;
  studentName: string;
  scoreLabel: string;
  totalScore: number;
  maxScore: number;
  percentage: number;
  timeSpentLabel: string;
  statusLabel: string;
  wrongQuestions: TestWrongQuestionExportItem[];
}

export interface CourseComparisonExportRow {
  groupId: string;
  groupName: string;
  course: string;
  teacherName: string;
  studentCount: number;
  averageGrade: number | null;
  attendancePct: number | null;
  averageTestPct: number | null;
}

let cachedRegularBase64: string | null = null;
let cachedBoldBase64: string | null = null;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function ensureUnicodeFonts(doc: jsPDF): Promise<void> {
  if (!cachedRegularBase64) {
    const res = await fetch(notoRegularUrl);
    if (!res.ok) throw new Error('Failed to load NotoSans-Regular.ttf');
    cachedRegularBase64 = arrayBufferToBase64(await res.arrayBuffer());
  }
  if (!cachedBoldBase64) {
    const res = await fetch(notoBoldUrl);
    if (!res.ok) throw new Error('Failed to load NotoSans-Bold.ttf');
    cachedBoldBase64 = arrayBufferToBase64(await res.arrayBuffer());
  }

  doc.addFileToVFS('NotoSans-Regular.ttf', cachedRegularBase64);
  doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
  doc.addFileToVFS('NotoSans-Bold.ttf', cachedBoldBase64);
  doc.addFont('NotoSans-Bold.ttf', 'NotoSans', 'bold');
  doc.setFont('NotoSans', 'normal');
}

let cachedHamkorLogoDataUrl: string | null = null;

async function getHamkorPdfLogoDataUrl(): Promise<string> {
  if (cachedHamkorLogoDataUrl) return cachedHamkorLogoDataUrl;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        // Crop strictly the outer transparent padding of IMG_9907_6c48576e.PNG
        // while preserving exact original aspect ratio (814x284) and transparency.
        const sx = 112;
        const sy = 578;
        const sw = 814;
        const sh = 284;
        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve('');
          return;
        }
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
        cachedHamkorLogoDataUrl = canvas.toDataURL('image/png');
        resolve(cachedHamkorLogoDataUrl);
      } catch {
        resolve('');
      }
    };
    img.onerror = () => resolve('');
    img.src = '/assets/aistudio/IMG_9907_6c48576e.PNG';
  });
}

async function resolvePdfLogoInfo(centerLogoUrl?: string): Promise<{ dataUrl: string; format: 'PNG' | 'JPEG'; aspect: number }> {
  if (centerLogoUrl && centerLogoUrl.startsWith('data:image/')) {
    const format: 'PNG' | 'JPEG' = centerLogoUrl.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG';
    const aspect = await new Promise<number>((resolve) => {
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolve(Math.min(3.5, Math.max(0.5, img.naturalWidth / img.naturalHeight)));
        } else {
          resolve(1);
        }
      };
      img.onerror = () => resolve(1);
      img.src = centerLogoUrl;
    });
    return { dataUrl: centerLogoUrl, format, aspect };
  }
  const hamkor = await getHamkorPdfLogoDataUrl();
  return { dataUrl: hamkor, format: 'PNG', aspect: 814 / 284 };
}

function addPdfHeader(params: {
  doc: jsPDF;
  logoInfo: { dataUrl: string; format: 'PNG' | 'JPEG'; aspect: number };
  centerName: string;
  reportTitle: string;
  subtitleLines: string[];
}): number {
  const { doc, logoInfo, centerName, reportTitle, subtitleLines } = params;
  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 14;

  const logoH = 9.5;
  const logoW = logoH * logoInfo.aspect;
  if (logoInfo.dataUrl) {
    doc.addImage(logoInfo.dataUrl, logoInfo.format, marginX, 12.5, logoW, logoH);
  }

  const textX = logoInfo.dataUrl ? marginX + logoW + 5 : marginX;
  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(15, 23, 42);
  doc.text(centerName, textX, 16.8);

  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(9, 67, 255);
  doc.text(reportTitle, textX, 22.8);

  const today = getLocalDateString();
  doc.setFont('NotoSans', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`Санаи содирот: ${today}`, pageW - marginX, 16.8, { align: 'right' });

  let y = 32;
  doc.setFont('NotoSans', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);
  for (const line of subtitleLines) {
    doc.text(line, marginX, y);
    y += 5;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(marginX, y + 1, pageW - marginX, y + 1);
  return y + 7;
}

function addPdfFooters(doc: jsPDF, centerName: string): void {
  const pageCount = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  doc.setFont('NotoSans', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.text(centerName, 14, pageH - 8);
    doc.text(`Саҳифа ${i} аз ${pageCount}`, pageW - 14, pageH - 8, { align: 'right' });
  }
}

function sanitizeFileName(raw: string): string {
  return toSafeDownloadFileName(raw, 'report');
}

export async function exportStudentReportToPdf(params: {
  centerName: string;
  centerLogoUrl?: string;
  studentName: string;
  groupName: string;
  course: string;
  averageGrade: number | null;
  attendancePct: number | null;
  testRows: StudentPdfTestRow[];
  lessonRows: StudentPdfLessonRow[];
}): Promise<void> {
  const {
    centerName,
    centerLogoUrl,
    studentName,
    groupName,
    course,
    averageGrade,
    attendancePct,
    testRows,
    lessonRows,
  } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const [, logoInfo] = await Promise.all([
    ensureUnicodeFonts(doc),
    resolvePdfLogoInfo(centerLogoUrl),
  ]);

  let y = addPdfHeader({
    doc,
    logoInfo,
    centerName,
    reportTitle: 'Ҳисоботи инфиродии донишҷӯ',
    subtitleLines: [
      `Донишҷӯ: ${studentName}  ·  Гурӯҳ: ${groupName}  ·  Курс: ${course}`,
      `Баҳои миёна: ${averageGrade !== null ? `${averageGrade}/100` : '—'}  ·  Давомот: ${attendancePct !== null ? `${attendancePct}%` : '—'}  ·  Тестҳои супоридашуда: ${testRows.length}`,
    ],
  });

  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Натиҷаҳои тестҳо', 14, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    head: [['№', 'Номи тест', 'Курс', 'Хол', 'Фоиз', 'Вақти сарфшуда', 'Ҳолат']],
    body:
      testRows.length > 0
        ? testRows.map((r, i) => [
            String(i + 1),
            r.testTitle,
            r.course,
            r.scoreLabel,
            `${r.percentage}%`,
            r.timeSpentLabel,
            r.statusLabel,
          ])
        : [['—', 'Натиҷаи тест мавҷуд нест', '', '', '', '', '']],
    styles: { font: 'NotoSans', fontSize: 8.5, cellPadding: 2.5 },
    headStyles: {
      font: 'NotoSans',
      fontStyle: 'bold',
      fillColor: [1, 50, 171],
      textColor: 255,
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14 },
  });

  const lastY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 20;
  const nextY = lastY + 10;

  doc.setFont('NotoSans', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Таърихи дарсҳо (давомот ва баҳоҳо)', 14, nextY);

  autoTable(doc, {
    startY: nextY + 3,
    head: [['Сана', 'Давомот', 'Баҳо (0-100)', 'Шарҳи омӯзгор']],
    body:
      lessonRows.length > 0
        ? lessonRows.map((r) => [
            r.date,
            r.attendanceStatus ? ATTENDANCE_LABELS_TG[r.attendanceStatus] : '—',
            r.score !== null ? `${r.score}` : '—',
            r.comment || '—',
          ])
        : [['—', 'Сабти дарс мавҷуд нест', '', '']],
    styles: { font: 'NotoSans', fontSize: 8.5, cellPadding: 2.5 },
    headStyles: {
      font: 'NotoSans',
      fontStyle: 'bold',
      fillColor: [9, 67, 255],
      textColor: 255,
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14 },
  });

  addPdfFooters(doc, centerName);
  doc.save(`student_report_${sanitizeFileName(studentName)}.pdf`);
}

export async function exportGroupReportToPdf(params: {
  centerName: string;
  centerLogoUrl?: string;
  groupName: string;
  course: string;
  teacherName: string;
  monthLabel: string;
  rows: GroupReportExportRow[];
}): Promise<void> {
  const { centerName, centerLogoUrl, groupName, course, teacherName, monthLabel, rows } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const [, logoInfo] = await Promise.all([
    ensureUnicodeFonts(doc),
    resolvePdfLogoInfo(centerLogoUrl),
  ]);

  const y = addPdfHeader({
    doc,
    logoInfo,
    centerName,
    reportTitle: 'Ҳисоботи гурӯҳ',
    subtitleLines: [
      `Гурӯҳ: ${groupName}  ·  Курс: ${course}  ·  Омӯзгор: ${teacherName}`,
      `Давра: ${monthLabel}  ·  Шумораи донишҷӯён: ${rows.length}`,
    ],
  });

  autoTable(doc, {
    startY: y,
    head: [['№', 'Ному насаби донишҷӯ', 'Дарсҳо', 'Давомот (%)', 'Баҳои миёна', 'Тести охирин']],
    body:
      rows.length > 0
        ? rows.map((r, i) => [
            String(i + 1),
            r.fullName,
            String(r.lessonsCount),
            r.attendancePct !== null ? `${r.attendancePct}%` : '—',
            r.averageGrade !== null ? `${r.averageGrade}/100` : '—',
            r.lastTestScoreLabel,
          ])
        : [['—', 'Донишҷӯён ёфт нашуданд', '', '', '', '']],
    styles: { font: 'NotoSans', fontSize: 8.5, cellPadding: 2.8 },
    headStyles: {
      font: 'NotoSans',
      fontStyle: 'bold',
      fillColor: [1, 50, 171],
      textColor: 255,
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14 },
  });

  addPdfFooters(doc, centerName);
  doc.save(`group_report_${sanitizeFileName(groupName)}.pdf`);
}

export async function exportTestReportToPdf(params: {
  centerName: string;
  centerLogoUrl?: string;
  testTitle: string;
  course: string;
  groupName: string;
  averagePct: number;
  rows: TestReportExportRow[];
}): Promise<void> {
  const { centerName, centerLogoUrl, testTitle, course, groupName, averagePct, rows } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const [, logoInfo] = await Promise.all([
    ensureUnicodeFonts(doc),
    resolvePdfLogoInfo(centerLogoUrl),
  ]);

  let y = addPdfHeader({
    doc,
    logoInfo,
    centerName,
    reportTitle: 'Ҳисоботи тест ва хатоҳои донишҷӯён',
    subtitleLines: [
      `Тест: ${testTitle}  ·  Курс: ${course}  ·  Гурӯҳ: ${groupName}`,
      `Супоридашуда: ${rows.length}  ·  Натиҷаи миёна: ${averagePct}%`,
    ],
  });

  autoTable(doc, {
    startY: y,
    head: [['№', 'Донишҷӯ', 'Хол', 'Фоиз', 'Вақти сарфшуда', 'Ҳолат', 'Хатоҳо']],
    body:
      rows.length > 0
        ? rows.map((r, i) => [
            String(i + 1),
            r.studentName,
            r.scoreLabel,
            `${r.percentage}%`,
            r.timeSpentLabel,
            r.statusLabel,
            String(r.wrongQuestions.length),
          ])
        : [['—', 'Супориши тест мавҷуд нест', '', '', '', '', '']],
    styles: { font: 'NotoSans', fontSize: 8.5, cellPadding: 2.5 },
    headStyles: {
      font: 'NotoSans',
      fontStyle: 'bold',
      fillColor: [1, 50, 171],
      textColor: 255,
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14 },
  });

  const wrongFlat = rows.flatMap((r) =>
    r.wrongQuestions.map((w) => [
      r.studentName,
      `${w.questionIndex}. ${w.prompt}`,
      w.studentAnswer,
      w.correctAnswer,
    ])
  );

  if (wrongFlat.length > 0) {
    const lastY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 20;
    y = lastY + 10;
    doc.setFont('NotoSans', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text('Рӯйхати саволҳои нодуруст ва ҷавобҳои дуруст', 14, y);

    autoTable(doc, {
      startY: y + 3,
      head: [['Донишҷӯ', 'Савол', 'Ҷавоби донишҷӯ', 'Ҷавоби дуруст']],
      body: wrongFlat,
      styles: { font: 'NotoSans', fontSize: 8, cellPadding: 2.5 },
      headStyles: {
        font: 'NotoSans',
        fontStyle: 'bold',
        fillColor: [9, 67, 255],
        textColor: 255,
      },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { left: 14, right: 14 },
    });
  }

  addPdfFooters(doc, centerName);
  doc.save(`test_report_${sanitizeFileName(testTitle)}.pdf`);
}

export async function exportCourseReportToPdf(params: {
  centerName: string;
  centerLogoUrl?: string;
  courseLabel: string;
  rows: CourseComparisonExportRow[];
}): Promise<void> {
  const { centerName, centerLogoUrl, courseLabel, rows } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const [, logoInfo] = await Promise.all([
    ensureUnicodeFonts(doc),
    resolvePdfLogoInfo(centerLogoUrl),
  ]);

  const y = addPdfHeader({
    doc,
    logoInfo,
    centerName,
    reportTitle: 'Ҳисоботи муқоисавии курсҳо ва гурӯҳҳо',
    subtitleLines: [
      `Филтри курс: ${courseLabel}  ·  Шумораи гурӯҳҳо: ${rows.length}`,
    ],
  });

  autoTable(doc, {
    startY: y,
    head: [['№', 'Гурӯҳ', 'Курс', 'Омӯзгор', 'Донишҷӯён', 'Баҳои миёна', 'Давомот (%)', 'Миёнаи тест (%)']],
    body:
      rows.length > 0
        ? rows.map((r, i) => [
            String(i + 1),
            r.groupName,
            r.course,
            r.teacherName,
            String(r.studentCount),
            r.averageGrade !== null ? `${r.averageGrade}/100` : '—',
            r.attendancePct !== null ? `${r.attendancePct}%` : '—',
            r.averageTestPct !== null ? `${r.averageTestPct}%` : '—',
          ])
        : [['—', 'Гурӯҳҳо ёфт нашуданд', '', '', '', '', '', '']],
    styles: { font: 'NotoSans', fontSize: 8.2, cellPadding: 2.5 },
    headStyles: {
      font: 'NotoSans',
      fontStyle: 'bold',
      fillColor: [1, 50, 171],
      textColor: 255,
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14 },
  });

  addPdfFooters(doc, centerName);
  doc.save(`course_report_${sanitizeFileName(courseLabel)}.pdf`);
}

export async function exportSuperAiReportToPdf(params: {
  title: string;
  subtitleLines?: string[];
  summaryCards?: Array<{ label: string; value: string; hint?: string }>;
  columns: string[];
  rows: string[][];
}): Promise<void> {
  const { title, subtitleLines = [], summaryCards = [], columns, rows } = params;

  const orientation = columns.length > 6 ? 'landscape' : 'portrait';
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const [, logoInfo] = await Promise.all([
    ensureUnicodeFonts(doc),
    resolvePdfLogoInfo(),
  ]);

  let y = addPdfHeader({
    doc,
    logoInfo,
    centerName: 'HAMKOR SUPER AI',
    reportTitle: title,
    subtitleLines: subtitleLines.length > 0 ? subtitleLines : [`Ҳисоботи таҳлилии платформа · ${rows.length} сатр`],
  });

  if (summaryCards.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [['Нишондиҳанда', 'Қимат', 'Шарҳ']],
      body: summaryCards.map((c) => [c.label, c.value, c.hint || '—']),
      styles: { font: 'NotoSans', fontSize: 8.5, cellPadding: 2.3 },
      headStyles: {
        font: 'NotoSans',
        fontStyle: 'bold',
        fillColor: [9, 67, 255],
        textColor: 255,
      },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { left: 14, right: 14 },
    });
    const lastY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 16;
    y = lastY + 8;
  }

  autoTable(doc, {
    startY: y,
    head: [columns],
    body: rows.length > 0 ? rows : [columns.map((_, idx) => (idx === 0 ? 'Маълумот нест' : ''))],
    styles: { font: 'NotoSans', fontSize: 8, cellPadding: 2.4 },
    headStyles: {
      font: 'NotoSans',
      fontStyle: 'bold',
      fillColor: [1, 50, 171],
      textColor: 255,
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14 },
  });

  addPdfFooters(doc, 'HAMKOR Platform · Super Admin');
  doc.save(`hamkor_super_ai_${sanitizeFileName(title)}_${getLocalDateString()}.pdf`);
}

