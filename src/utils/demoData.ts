import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  db,
  createSecondaryAuthUser,
  OperationType,
  handleFirestoreError,
} from '../firebase';
import {
  AttendanceStatus,
  DEFAULT_COURSES,
  Group,
  Student,
  TestQuestion,
  AnswerKeyItem,
} from '../types';
import { getLocalDateString } from './date';

export const DEMO_CENTER_ID = 'cambridge_academy';
export const DEMO_DEFAULT_PASSWORD = 'Cambridge2026!';

interface DemoTeacherSeed {
  id: string;
  fallbackUid: string;
  fullName: string;
  email: string;
  phone: string;
  courses: string[];
}

interface DemoGroupSeed {
  id: string;
  name: string;
  course: string;
  teacherKey: string;
  schedule: string;
}

interface DemoStudentSeed {
  id: string;
  fallbackUid: string;
  fullName: string;
  email: string;
  phone: string;
  groupId: string;
}

const DEMO_TEACHERS: DemoTeacherSeed[] = [
  {
    id: 'teacher_farhod',
    fallbackUid: 'demo_teacher_farhod',
    fullName: 'Фарҳод Раҳимов',
    email: 'farhod@cambridge.tj',
    phone: '+992 90 111 2201',
    courses: ['English', 'TOEFL'],
  },
  {
    id: 'teacher_saida',
    fallbackUid: 'demo_teacher_saida',
    fullName: 'Саида Каримова',
    email: 'saida@cambridge.tj',
    phone: '+992 91 222 3302',
    courses: ['Chinese', 'Korean'],
  },
  {
    id: 'teacher_behruz',
    fallbackUid: 'demo_teacher_behruz',
    fullName: 'Беҳрӯз Назаров',
    email: 'behruz@cambridge.tj',
    phone: '+992 93 333 4403',
    courses: ['German', 'English'],
  },
];

const DEMO_GROUPS: DemoGroupSeed[] = [
  {
    id: 'group_english_a1',
    name: 'English Pre-Intermediate A1',
    course: 'English',
    teacherKey: 'teacher_farhod',
    schedule: 'Душ / Чор / Ҷум · 09:00',
  },
  {
    id: 'group_toefl_pro',
    name: 'TOEFL iBT Intensive 100+',
    course: 'TOEFL',
    teacherKey: 'teacher_farhod',
    schedule: 'Сеш / Панҷ / Шан · 16:00',
  },
  {
    id: 'group_chinese_hsk2',
    name: 'Chinese HSK-2',
    course: 'Chinese',
    teacherKey: 'teacher_saida',
    schedule: 'Душ / Чор / Ҷум · 14:00',
  },
  {
    id: 'group_korean_topik1',
    name: 'Korean TOPIK I',
    course: 'Korean',
    teacherKey: 'teacher_saida',
    schedule: 'Сеш / Панҷ / Шан · 10:30',
  },
  {
    id: 'group_german_a2',
    name: 'German Start A2',
    course: 'German',
    teacherKey: 'teacher_behruz',
    schedule: 'Душ / Чор / Ҷум · 17:30',
  },
  {
    id: 'group_english_b2',
    name: 'English Upper-Intermediate B2',
    course: 'English',
    teacherKey: 'teacher_behruz',
    schedule: 'Сеш / Панҷ / Шан · 14:00',
  },
];

const DEMO_STUDENTS: DemoStudentSeed[] = [
  {
    id: 'student_1',
    fallbackUid: 'demo_student_1',
    fullName: 'Амирҷон Сафаров',
    email: 'amirjon@cambridge.tj',
    phone: '+992 90 501 1001',
    groupId: 'group_english_a1',
  },
  {
    id: 'student_2',
    fallbackUid: 'demo_student_2',
    fullName: 'Мадина Ҳакимова',
    email: 'madina@cambridge.tj',
    phone: '+992 90 502 1002',
    groupId: 'group_english_a1',
  },
  {
    id: 'student_3',
    fallbackUid: 'demo_student_3',
    fullName: 'Сиёвуш Мирзоев',
    email: 'siyovush@cambridge.tj',
    phone: '+992 91 503 1003',
    groupId: 'group_toefl_pro',
  },
  {
    id: 'student_4',
    fallbackUid: 'demo_student_4',
    fullName: 'Нигина Юсупова',
    email: 'nigina@cambridge.tj',
    phone: '+992 93 504 1004',
    groupId: 'group_chinese_hsk2',
  },
  {
    id: 'student_5',
    fallbackUid: 'demo_student_5',
    fullName: 'Далер Шарифов',
    email: 'daler@cambridge.tj',
    phone: '+992 92 505 1005',
    groupId: 'group_korean_topik1',
  },
  {
    id: 'student_6',
    fallbackUid: 'demo_student_6',
    fullName: 'Заррина Қосимова',
    email: 'zarrina@cambridge.tj',
    phone: '+992 90 506 1006',
    groupId: 'group_german_a2',
  },
  {
    id: 'student_7',
    fallbackUid: 'demo_student_7',
    fullName: 'Комрон Ғафуров',
    email: 'komron@cambridge.tj',
    phone: '+992 98 507 1007',
    groupId: 'group_english_b2',
  },
  {
    id: 'student_8',
    fallbackUid: 'demo_student_8',
    fullName: 'Фарангис Бобоева',
    email: 'farangis@cambridge.tj',
    phone: '+992 91 508 1008',
    groupId: 'group_toefl_pro',
  },
];

interface DemoTestSeed {
  id: string;
  course: string;
  groupId: string;
  title: string;
  description: string;
  durationMinutes: number;
  teacherKey: string;
  questions: TestQuestion[];
  answers: AnswerKeyItem[];
}

const DEMO_TESTS: DemoTestSeed[] = [
  {
    id: 'test_english_week1',
    course: 'English',
    groupId: 'group_english_a1',
    title: 'Санҷиши ҳафтаинаи English (Grammar & Vocabulary)',
    description: '5 савол аз замонҳои феъл ва луғати асосии забони англисӣ.',
    durationMinutes: 15,
    teacherKey: 'teacher_farhod',
    questions: [
      {
        id: 'en_q1',
        type: 'mcq',
        prompt: 'Choose the correct form: "She ___ to Cambridge Academy every morning."',
        options: ['go', 'goes', 'going', 'is go'],
        points: 20,
      },
      {
        id: 'en_q2',
        type: 'mcq',
        prompt: 'Which word is a synonym for "diligent"?',
        options: ['Lazy', 'Hardworking', 'Careless', 'Slow'],
        points: 20,
      },
      {
        id: 'en_q3',
        type: 'mcq',
        prompt: 'Complete the sentence: "They ___ finished their homework yet."',
        options: ['has not', 'have not', 'did not', 'are not'],
        points: 20,
      },
      {
        id: 'en_q4',
        type: 'mcq',
        prompt: 'Select the correct preposition: "The exam starts ___ 9:00 AM."',
        options: ['in', 'on', 'at', 'by'],
        points: 20,
      },
      {
        id: 'en_q5',
        type: 'mcq',
        prompt: 'Which sentence is grammatically correct?',
        options: [
          'If I will study, I pass.',
          'If I study, I will pass.',
          'If I studied, I will pass.',
          'If I studying, I pass.',
        ],
        points: 20,
      },
    ],
    answers: [
      { questionId: 'en_q1', type: 'mcq', correctIndex: 1, explanation: 'Бо шахси сеюми танҳо (She) дар Present Simple "-es" илова мешавад: goes.' },
      { questionId: 'en_q2', type: 'mcq', correctIndex: 1, explanation: 'Diligent маънои меҳнатдӯст (Hardworking)-ро дорад.' },
      { questionId: 'en_q3', type: 'mcq', correctIndex: 1, explanation: 'Бо "They" дар Present Perfect "have not" истифода мешавад.' },
      { questionId: 'en_q4', type: 'mcq', correctIndex: 2, explanation: 'Пеш аз соати дақиқ пешоянди "at" меояд.' },
      { questionId: 'en_q5', type: 'mcq', correctIndex: 1, explanation: 'Дар First Conditional: If + Present Simple, will + Verb.' },
    ],
  },
  {
    id: 'test_chinese_week1',
    course: 'Chinese',
    groupId: 'group_chinese_hsk2',
    title: 'Санҷиши ҳафтаинаи Chinese (HSK-2)',
    description: 'Санҷиши 5-савола аз иероглифҳо, пинин ва сохтори ҷумла.',
    durationMinutes: 15,
    teacherKey: 'teacher_saida',
    questions: [
      {
        id: 'zh_q1',
        type: 'mcq',
        prompt: 'Иероглифи "谢谢 (xièxie)" чӣ маъно дорад?',
        options: ['Салом', 'Ташаккур', 'Хайр', 'Бубахшед'],
        points: 20,
      },
      {
        id: 'zh_q2',
        type: 'mcq',
        prompt: 'Шумораи "15" ба забони чинӣ чӣ гуна навишта мешавад?',
        options: ['五十 (wǔshí)', '十五 (shíwǔ)', '二十五 (èrshíwǔ)', '十一 (shíyī)'],
        points: 20,
      },
      {
        id: 'zh_q3',
        type: 'mcq',
        prompt: 'Калимаи "学习 (xuéxí)" кадом амалро ифода мекунад?',
        options: ['Хӯрдан', 'Хондан / Омӯхтан', 'Хоб рафтан', 'Сайр кардан'],
        points: 20,
      },
      {
        id: 'zh_q4',
        type: 'mcq',
        prompt: 'Пурсиши "Ту чӣ хел ҳастӣ?" кадом аст?',
        options: ['你好吗？', '你叫什么？', '你是谁？', '几点了？'],
        points: 20,
      },
      {
        id: 'zh_q5',
        type: 'mcq',
        prompt: 'Ҳиссачаи "吗 (ma)" дар охири ҷумла барои чӣ истифода мешавад?',
        options: ['Инкор', 'Саволи умумӣ', 'Замони гузашта', 'Ҷамъбандӣ'],
        points: 20,
      },
    ],
    answers: [
      { questionId: 'zh_q1', type: 'mcq', correctIndex: 1, explanation: '谢谢 (xièxie) маънои "Ташаккур"-ро дорад.' },
      { questionId: 'zh_q2', type: 'mcq', correctIndex: 1, explanation: '十 (10) + 五 (5) = 十五 (15).' },
      { questionId: 'zh_q3', type: 'mcq', correctIndex: 1, explanation: '学习 (xuéxí) маънои омӯхтан дорад.' },
      { questionId: 'zh_q4', type: 'mcq', correctIndex: 0, explanation: '你好吗？(Nǐ hǎo ma?) — "Аҳволат чӣ тавр аст?"' },
      { questionId: 'zh_q5', type: 'mcq', correctIndex: 1, explanation: '吗 (ma) ҷумлаи хабариро ба саволӣ табдил медиҳад.' },
    ],
  },
  {
    id: 'test_korean_week1',
    course: 'Korean',
    groupId: 'group_korean_topik1',
    title: 'Санҷиши ҳафтаинаи Korean (TOPIK I)',
    description: '5 савол аз алифбои Ҳангул, ибораҳои муошират ва грамматика.',
    durationMinutes: 15,
    teacherKey: 'teacher_saida',
    questions: [
      {
        id: 'ko_q1',
        type: 'mcq',
        prompt: '"안녕하세요 (Annyeonghaseyo)" чӣ маъно дорад?',
        options: ['Хайр', 'Салом', 'Ташаккур', 'Бале'],
        points: 20,
      },
      {
        id: 'ko_q2',
        type: 'mcq',
        prompt: 'Калимаи "학생 (haksaeng)" чӣ маъно дорад?',
        options: ['Омӯзгор', 'Донишҷӯ', 'Мактаб', 'Китоб'],
        points: 20,
      },
      {
        id: 'ko_q3',
        type: 'mcq',
        prompt: 'Дар забони кореягӣ барои "Ташаккур" кадом ибора истифода мешавад?',
        options: ['감사합니다', '죄송합니다', '만나서 반갑습니다', '잘 가요'],
        points: 20,
      },
      {
        id: 'ko_q4',
        type: 'mcq',
        prompt: 'Ҳиссачаи мубтадо пас аз ҳамсадо кадом аст?',
        options: ['가', '이', '를', '에'],
        points: 20,
      },
      {
        id: 'ko_q5',
        type: 'mcq',
        prompt: 'Калимаи "한국어 (Hangug-eo)" чӣ маъно дорад?',
        options: ['Кишвари Корея', 'Забони кореягӣ', 'Пойтахти Корея', 'Таърихи Корея'],
        points: 20,
      },
    ],
    answers: [
      { questionId: 'ko_q1', type: 'mcq', correctIndex: 1, explanation: '안녕하세요 саломи расмӣ ва эҳтиромона аст.' },
      { questionId: 'ko_q2', type: 'mcq', correctIndex: 1, explanation: '학생 (haksaeng) маънои донишҷӯ/хонанда дорад.' },
      { questionId: 'ko_q3', type: 'mcq', correctIndex: 0, explanation: '감사합니다 (gamsahamnida) — "Ташаккур".' },
      { questionId: 'ko_q4', type: 'mcq', correctIndex: 1, explanation: 'Пас аз патчим (ҳамсадои охир) "이" меояд.' },
      { questionId: 'ko_q5', type: 'mcq', correctIndex: 1, explanation: '한국어 забони кореягӣ мебошад.' },
    ],
  },
  {
    id: 'test_german_week1',
    course: 'German',
    groupId: 'group_german_a2',
    title: 'Санҷиши ҳафтаинаи German (A2 Basis)',
    description: '5 савол аз артиклҳо, тасрифи феъл ва тартиби калимаҳо дар забони олмонӣ.',
    durationMinutes: 15,
    teacherKey: 'teacher_behruz',
    questions: [
      {
        id: 'de_q1',
        type: 'mcq',
        prompt: 'Артикли дурусти калимаи "Buch" (китоб) кадом аст?',
        options: ['der', 'die', 'das', 'den'],
        points: 20,
      },
      {
        id: 'de_q2',
        type: 'mcq',
        prompt: 'Шакли дурусти феъл: "Wir ___ Deutsch."',
        options: ['lerne', 'lernst', 'lernen', 'lernt'],
        points: 20,
      },
      {
        id: 'de_q3',
        type: 'mcq',
        prompt: '"Guten Morgen" чӣ маъно дорад?',
        options: ['Шаби хуш', 'Субҳ ба хайр', 'Рӯз ба хайр', 'Хайр'],
        points: 20,
      },
      {
        id: 'de_q4',
        type: 'mcq',
        prompt: 'Феъли асосӣ дар ҷумлаи хабарии олмонӣ дар кадом ҷой меистад?',
        options: ['Ҷои 1-ум', 'Ҷои 2-юм', 'Охири ҷумла', 'Пеш аз артикл'],
        points: 20,
      },
      {
        id: 'de_q5',
        type: 'mcq',
        prompt: 'Калимаи "die Schule" чӣ маъно дорад?',
        options: ['Донишгоҳ', 'Мактаб', 'Китобхона', 'Синфхона'],
        points: 20,
      },
    ],
    answers: [
      { questionId: 'de_q1', type: 'mcq', correctIndex: 2, explanation: 'das Buch — ҷинси миёна (Neutrum).' },
      { questionId: 'de_q2', type: 'mcq', correctIndex: 2, explanation: 'Бо "Wir" шакли масдар "lernen" меояд.' },
      { questionId: 'de_q3', type: 'mcq', correctIndex: 1, explanation: 'Guten Morgen — Субҳ ба хайр.' },
      { questionId: 'de_q4', type: 'mcq', correctIndex: 1, explanation: 'Дар ҷумлаи хабарӣ феъли тасрифшуда ҳамеша дар ҷои дуюм меистад.' },
      { questionId: 'de_q5', type: 'mcq', correctIndex: 1, explanation: 'die Schule маънои мактаб дорад.' },
    ],
  },
  {
    id: 'test_toefl_week1',
    course: 'TOEFL',
    groupId: 'group_toefl_pro',
    title: 'Санҷиши ҳафтаинаи TOEFL (Academic Reading & Structure)',
    description: '5 саволи академӣ дар сатҳи TOEFL iBT барои санҷиши сохтор ва фаҳмиши матн.',
    durationMinutes: 20,
    teacherKey: 'teacher_farhod',
    questions: [
      {
        id: 'tf_q1',
        type: 'mcq',
        prompt: 'In academic writing, "mitigate" most nearly means:',
        options: ['Intensify', 'Alleviate or reduce', 'Ignore completely', 'Postpone indefinitely'],
        points: 20,
      },
      {
        id: 'tf_q2',
        type: 'mcq',
        prompt: 'Choose the best completion: "Not only ___ the experiment succeed, but it also revealed new data."',
        options: ['did', 'was', 'has', 'had been'],
        points: 20,
      },
      {
        id: 'tf_q3',
        type: 'mcq',
        prompt: 'Which transition signals contrast in a TOEFL essay?',
        options: ['Furthermore', 'Consequently', 'Nevertheless', 'Similarly'],
        points: 20,
      },
      {
        id: 'tf_q4',
        type: 'mcq',
        prompt: '"The research findings were corroborated by three independent labs." Here "corroborated" means:',
        options: ['Contradicted', 'Confirmed', 'Published', 'Delayed'],
        points: 20,
      },
      {
        id: 'tf_q5',
        type: 'mcq',
        prompt: 'Select the error-free sentence:',
        options: [
          'The number of applicants have risen sharply.',
          'A number of applicants has risen sharply.',
          'The number of applicants has risen sharply.',
          'Number of applicants have risen sharply.',
        ],
        points: 20,
      },
    ],
    answers: [
      { questionId: 'tf_q1', type: 'mcq', correctIndex: 1, explanation: 'Mitigate means to make less severe or painful (reduce).' },
      { questionId: 'tf_q2', type: 'mcq', correctIndex: 0, explanation: 'Инверсия пас аз "Not only" феъли ёридиҳандаи "did"-ро талаб мекунад.' },
      { questionId: 'tf_q3', type: 'mcq', correctIndex: 2, explanation: 'Nevertheless муқоиса ва зиддиятро ифода мекунад.' },
      { questionId: 'tf_q4', type: 'mcq', correctIndex: 1, explanation: 'Corroborated маънои тасдиқ кардан (Confirmed)-ро дорад.' },
      { questionId: 'tf_q5', type: 'mcq', correctIndex: 2, explanation: '"The number of..." бо феъли танҳо (has) меояд.' },
    ],
  },
];

const LESSON_COMMENTS_TG = [
  'Фаъол дар муҳокимаи дарс',
  'Кори хонагӣ пурра иҷро шуд',
  'Луғатҳои навро аъло аз худ кард',
  'Ба грамматика диққати бештар диҳед',
  'Натиҷаи хуб дар супориши шифоҳӣ',
];

function getLast5LessonDates(): string[] {
  const offsets = [8, 6, 4, 2, 0];
  const now = new Date();
  return offsets.map((daysAgo) => {
    const d = new Date(now);
    d.setDate(now.getDate() - daysAgo);
    return getLocalDateString(d);
  });
}

export interface SeedResult {
  createdAuthUsers: number;
  emailPasswordDisabled: boolean;
}

export async function seedDemoAttendanceAndGradesForCenter(
  centerId: string
): Promise<number> {
  const studentsSnap = await getDocs(
    query(collection(db, 'students'), where('centerId', '==', centerId))
  );
  const groupsSnap = await getDocs(
    query(collection(db, 'groups'), where('centerId', '==', centerId))
  );

  const students = studentsSnap.docs.map((d) => d.data() as Student);
  const groups = groupsSnap.docs.map((d) => d.data() as Group);
  if (students.length === 0) return 0;

  const groupMap: Record<string, Group> = {};
  groups.forEach((g) => {
    groupMap[g.id] = g;
  });

  const dates = getLast5LessonDates();
  const statusesPattern: AttendanceStatus[] = [
    'present',
    'present',
    'late',
    'present',
    'present',
  ];

  const batch = writeBatch(db);
  let count = 0;

  for (let stIdx = 0; stIdx < students.length; stIdx++) {
    const st = students[stIdx];
    const grp = groupMap[st.groupId];
    const teacherId = grp?.teacherUid || st.teacherUid;

    for (let dIdx = 0; dIdx < dates.length; dIdx++) {
      const date = dates[dIdx];
      const docId = `${st.groupId}_${st.id}_${date}`;
      const status: AttendanceStatus =
        stIdx % 4 === 2 && dIdx === 1
          ? 'absent'
          : statusesPattern[(stIdx + dIdx) % statusesPattern.length];
      const baseScore = 72 + ((stIdx * 3) % 12) + dIdx * 4;
      const score = Math.min(100, status === 'absent' ? 60 : baseScore);
      const comment =
        status === 'absent'
          ? 'Дар дарс ҳузур надошт — мавод такрор карда шавад'
          : LESSON_COMMENTS_TG[(stIdx + dIdx) % LESSON_COMMENTS_TG.length];

      const attRef = doc(db, 'attendance', docId);
      const existingAtt = await getDoc(attRef);
      if (!existingAtt.exists()) {
        batch.set(attRef, {
          id: docId,
          centerId,
          groupId: st.groupId,
          studentId: st.id,
          studentUid: st.uid,
          studentName: st.fullName,
          date,
          status,
          teacherId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const grRef = doc(db, 'grades', docId);
      const existingGr = await getDoc(grRef);
      if (!existingGr.exists()) {
        batch.set(grRef, {
          id: docId,
          centerId,
          groupId: st.groupId,
          studentId: st.id,
          studentUid: st.uid,
          studentName: st.fullName,
          date,
          score,
          comment,
          teacherId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      count++;
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'attendance_grades_demo_seed');
  }
  return count;
}

export const DEMO_ADMIN = {
  fullName: 'Рустам Валиев',
  email: 'admin@cambridge.tj',
  phone: '+992 90 100 0001',
};

export async function seedCambridgeDemoData(currentUserUid: string): Promise<SeedResult> {
  let createdAuthUsers = 0;
  let emailPasswordDisabled = false;

  // 1. Create Cambridge Academy Center if not exists
  const centerRef = doc(db, 'centers', DEMO_CENTER_ID);
  try {
    const existingCenter = await getDoc(centerRef);
    if (!existingCenter.exists()) {
      await setDoc(centerRef, {
        id: DEMO_CENTER_ID,
        name: 'Cambridge Academy',
        courses: DEFAULT_COURSES,
        isActive: true,
        adminEmail: DEMO_ADMIN.email,
        createdBy: currentUserUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `centers/${DEMO_CENTER_ID}`);
  }

  // 1b. Provision Center Admin (admin@cambridge.tj) if not already linked
  let adminUid: string | null = null;
  try {
    const existingAdminSnap = await getDocs(
      query(
        collection(db, 'users'),
        where('centerId', '==', DEMO_CENTER_ID),
        where('role', '==', 'admin')
      )
    );
    const matchedAdmin = existingAdminSnap.docs
      .map((d) => d.data())
      .find((u) => String(u.email || '').toLowerCase() === DEMO_ADMIN.email && !String(u.uid || '').startsWith('demo_'));
    if (matchedAdmin?.uid) {
      adminUid = matchedAdmin.uid as string;
    }
  } catch {
    // non-admin caller or empty
  }

  if (!adminUid) {
    const adminRes = await createSecondaryAuthUser(DEMO_ADMIN.email, DEMO_DEFAULT_PASSWORD);
    if (adminRes.uid) {
      adminUid = adminRes.uid;
      if (!adminRes.alreadyExisted) createdAuthUsers++;
    } else if (adminRes.errorCode === 'auth/operation-not-allowed') {
      emailPasswordDisabled = true;
    }
  }

  // 2. Provision Auth accounts (upgrading any demo_* or pending_* placeholders to real UIDs)
  const teacherUids: Record<string, string> = {};
  for (const t of DEMO_TEACHERS) {
    const existingT = await getDoc(doc(db, 'teachers', t.id));
    const existingUid = existingT.exists() ? (existingT.data().uid as string | undefined) : undefined;
    if (existingUid && !existingUid.startsWith('demo_') && !existingUid.startsWith('pending_')) {
      teacherUids[t.id] = existingUid;
      continue;
    }
    let uid = t.fallbackUid;
    if (!emailPasswordDisabled) {
      const res = await createSecondaryAuthUser(t.email, DEMO_DEFAULT_PASSWORD);
      if (res.uid) {
        uid = res.uid;
        if (!res.alreadyExisted) createdAuthUsers++;
      } else if (res.errorCode === 'auth/operation-not-allowed') {
        emailPasswordDisabled = true;
      }
    }
    teacherUids[t.id] = uid;
  }

  const studentUids: Record<string, string> = {};
  for (const s of DEMO_STUDENTS) {
    const existingS = await getDoc(doc(db, 'students', s.id));
    const existingUid = existingS.exists() ? (existingS.data().uid as string | undefined) : undefined;
    if (existingUid && !existingUid.startsWith('demo_') && !existingUid.startsWith('pending_')) {
      studentUids[s.id] = existingUid;
      continue;
    }
    let uid = s.fallbackUid;
    if (!emailPasswordDisabled) {
      const res = await createSecondaryAuthUser(s.email, DEMO_DEFAULT_PASSWORD);
      if (res.uid) {
        uid = res.uid;
        if (!res.alreadyExisted) createdAuthUsers++;
      } else if (res.errorCode === 'auth/operation-not-allowed') {
        emailPasswordDisabled = true;
      }
    }
    studentUids[s.id] = uid;
  }

  const batch = writeBatch(db);

  if (adminUid) {
    const existingAdminDoc = await getDoc(doc(db, 'users', adminUid));
    if (!existingAdminDoc.exists()) {
      batch.set(doc(db, 'users', adminUid), {
        uid: adminUid,
        email: DEMO_ADMIN.email.toLowerCase(),
        fullName: DEMO_ADMIN.fullName,
        phone: DEMO_ADMIN.phone,
        role: 'admin',
        centerId: DEMO_CENTER_ID,
        isActive: true,
        mustChangePassword: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // 3. Teachers & Teacher User docs
  for (const t of DEMO_TEACHERS) {
    const uid = teacherUids[t.id];
    const existingT = await getDoc(doc(db, 'teachers', t.id));
    if (existingT.exists()) {
      batch.update(doc(db, 'teachers', t.id), {
        uid,
        fullName: t.fullName,
        email: t.email.toLowerCase(),
        phone: t.phone,
        courses: t.courses,
        isActive: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'teachers', t.id), {
        id: t.id,
        centerId: DEMO_CENTER_ID,
        uid,
        fullName: t.fullName,
        email: t.email.toLowerCase(),
        phone: t.phone,
        courses: t.courses,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const existingU = await getDoc(doc(db, 'users', uid));
    if (!existingU.exists()) {
      batch.set(doc(db, 'users', uid), {
        uid,
        email: t.email.toLowerCase(),
        fullName: t.fullName,
        phone: t.phone,
        role: 'teacher',
        centerId: DEMO_CENTER_ID,
        isActive: true,
        mustChangePassword: true,
        linkedRecordId: t.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // 4. Groups
  const groupLookup: Record<string, { name: string; course: string; teacherUid: string }> = {};
  for (const g of DEMO_GROUPS) {
    const teacher = DEMO_TEACHERS.find((t) => t.id === g.teacherKey)!;
    const teacherUid = teacherUids[g.teacherKey];
    groupLookup[g.id] = { name: g.name, course: g.course, teacherUid };
    const existingG = await getDoc(doc(db, 'groups', g.id));
    if (existingG.exists()) {
      batch.update(doc(db, 'groups', g.id), {
        name: g.name,
        course: g.course,
        teacherId: teacher.id,
        teacherUid,
        teacherName: teacher.fullName,
        schedule: g.schedule,
        isActive: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'groups', g.id), {
        id: g.id,
        centerId: DEMO_CENTER_ID,
        name: g.name,
        course: g.course,
        teacherId: teacher.id,
        teacherUid,
        teacherName: teacher.fullName,
        schedule: g.schedule,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // 5. Students & Student User docs
  for (const s of DEMO_STUDENTS) {
    const uid = studentUids[s.id];
    const grp = groupLookup[s.groupId];
    const existingS = await getDoc(doc(db, 'students', s.id));
    if (existingS.exists()) {
      batch.update(doc(db, 'students', s.id), {
        uid,
        fullName: s.fullName,
        email: s.email.toLowerCase(),
        phone: s.phone,
        groupId: s.groupId,
        groupName: grp.name,
        course: grp.course,
        teacherUid: grp.teacherUid,
        isActive: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'students', s.id), {
        id: s.id,
        centerId: DEMO_CENTER_ID,
        uid,
        fullName: s.fullName,
        email: s.email.toLowerCase(),
        phone: s.phone,
        groupId: s.groupId,
        groupName: grp.name,
        course: grp.course,
        teacherUid: grp.teacherUid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const existingU = await getDoc(doc(db, 'users', uid));
    if (!existingU.exists()) {
      batch.set(doc(db, 'users', uid), {
        uid,
        email: s.email.toLowerCase(),
        fullName: s.fullName,
        phone: s.phone,
        role: 'student',
        centerId: DEMO_CENTER_ID,
        isActive: true,
        mustChangePassword: true,
        linkedRecordId: s.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // 6. Tests (without answers) + Protected Answer Keys
  for (const test of DEMO_TESTS) {
    const teacher = DEMO_TEACHERS.find((t) => t.id === test.teacherKey)!;
    const teacherUid = teacherUids[test.teacherKey];
    const testRef = doc(db, 'tests', test.id);
    if (!(await getDoc(testRef)).exists()) {
      batch.set(testRef, {
        id: test.id,
        centerId: DEMO_CENTER_ID,
        course: test.course,
        groupId: test.groupId,
        title: test.title,
        description: test.description,
        durationMinutes: test.durationMinutes,
        teacherUid,
        teacherName: teacher.fullName,
        isPublished: true,
        status: 'published',
        publishedAt: serverTimestamp(),
        questions: test.questions,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const keyRef = doc(db, 'test_answer_keys', test.id);
    if (!(await getDoc(keyRef)).exists()) {
      batch.set(keyRef, {
        testId: test.id,
        centerId: DEMO_CENTER_ID,
        teacherUid,
        answers: test.answers,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // 7. Sample Test Submissions
  const sampleSubConfigs = [
    { studentIdx: 0, testIdx: 0, correctCount: 4, timeSpentSeconds: 412 },
    { studentIdx: 1, testIdx: 0, correctCount: 5, timeSpentSeconds: 358 },
    { studentIdx: 2, testIdx: 4, correctCount: 4, timeSpentSeconds: 495 },
    { studentIdx: 3, testIdx: 1, correctCount: 5, timeSpentSeconds: 390 },
    { studentIdx: 4, testIdx: 2, correctCount: 3, timeSpentSeconds: 540 },
    { studentIdx: 5, testIdx: 3, correctCount: 4, timeSpentSeconds: 445 },
  ];

  for (const sub of sampleSubConfigs) {
    const st = DEMO_STUDENTS[sub.studentIdx];
    const stUid = studentUids[st.id];
    const tst = DEMO_TESTS[sub.testIdx];
    const teacherUid = teacherUids[tst.teacherKey];
    const subId = `${stUid}_${tst.id}`;
    const subRef = doc(db, 'test_submissions', subId);
    if (!(await getDoc(subRef)).exists()) {
      const score = sub.correctCount * 20;
      const answers = tst.questions.map((q, idx) => {
        const key = tst.answers[idx];
        const correctIdx = key.correctIndex ?? 0;
        const isCorrect = idx < sub.correctCount;
        const selectedIndex = isCorrect ? correctIdx : (correctIdx + 1) % 4;
        return {
          questionId: q.id,
          selectedIndex,
          isCorrect,
          pointsAwarded: isCorrect ? 20 : 0,
          correctIndex: correctIdx,
          correctAnswerText: q.options?.[correctIdx] ?? '',
        };
      });

      batch.set(subRef, {
        id: subId,
        centerId: DEMO_CENTER_ID,
        testId: tst.id,
        testTitle: tst.title,
        course: tst.course,
        groupId: st.groupId,
        studentId: st.id,
        studentUid: stUid,
        studentName: st.fullName,
        teacherUid,
        answers,
        autoScore: score,
        manualScore: 0,
        totalScore: score,
        maxScore: 100,
        percentage: score,
        timeSpentSeconds: sub.timeSpentSeconds,
        status: 'graded',
        submittedAt: serverTimestamp(),
        gradedAt: serverTimestamp(),
      });
    }
  }

  // 8. Seed last 5 lessons of demo attendance & grades for every demo student
  const lessonDates = getLast5LessonDates();
  const statusesPattern: AttendanceStatus[] = [
    'present',
    'present',
    'late',
    'present',
    'present',
  ];

  for (let stIdx = 0; stIdx < DEMO_STUDENTS.length; stIdx++) {
    const st = DEMO_STUDENTS[stIdx];
    const stUid = studentUids[st.id];
    const grp = groupLookup[st.groupId];
    for (let dIdx = 0; dIdx < lessonDates.length; dIdx++) {
      const date = lessonDates[dIdx];
      const docId = `${st.groupId}_${st.id}_${date}`;
      const status: AttendanceStatus =
        stIdx % 4 === 2 && dIdx === 1
          ? 'absent'
          : statusesPattern[(stIdx + dIdx) % statusesPattern.length];
      const baseScore = 72 + ((stIdx * 3) % 12) + dIdx * 4;
      const score = Math.min(100, status === 'absent' ? 60 : baseScore);
      const comment =
        status === 'absent'
          ? 'Дар дарс ҳузур надошт — мавод такрор карда шавад'
          : LESSON_COMMENTS_TG[(stIdx + dIdx) % LESSON_COMMENTS_TG.length];

      const attRef = doc(db, 'attendance', docId);
      if (!(await getDoc(attRef)).exists()) {
        batch.set(attRef, {
          id: docId,
          centerId: DEMO_CENTER_ID,
          groupId: st.groupId,
          studentId: st.id,
          studentUid: stUid,
          studentName: st.fullName,
          date,
          status,
          teacherId: grp.teacherUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const grRef = doc(db, 'grades', docId);
      if (!(await getDoc(grRef)).exists()) {
        batch.set(grRef, {
          id: docId,
          centerId: DEMO_CENTER_ID,
          groupId: st.groupId,
          studentId: st.id,
          studentUid: stUid,
          studentName: st.fullName,
          date,
          score,
          comment,
          teacherId: grp.teacherUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'batch_demo_seed');
  }

  return { createdAuthUsers, emailPasswordDisabled };
}
