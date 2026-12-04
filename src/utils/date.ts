const CYRILLIC_TRANSLIT_MAP: Record<string, string> = {
  а: 'a', А: 'A',
  б: 'b', Б: 'B',
  в: 'v', В: 'V',
  г: 'g', Г: 'G',
  ғ: 'gh', Ғ: 'Gh',
  д: 'd', Д: 'D',
  е: 'e', Е: 'E',
  ё: 'yo', Ё: 'Yo',
  ж: 'zh', Ж: 'Zh',
  з: 'z', З: 'Z',
  и: 'i', И: 'I',
  ӣ: 'i', Ӣ: 'I',
  й: 'y', Й: 'Y',
  к: 'k', К: 'K',
  қ: 'q', Қ: 'Q',
  л: 'l', Л: 'L',
  м: 'm', М: 'M',
  н: 'n', Н: 'N',
  о: 'o', О: 'O',
  п: 'p', П: 'P',
  р: 'r', Р: 'R',
  с: 's', С: 'S',
  т: 't', Т: 'T',
  у: 'u', У: 'U',
  ӯ: 'u', Ӯ: 'U',
  ф: 'f', Ф: 'F',
  х: 'kh', Х: 'Kh',
  ҳ: 'h', Ҳ: 'H',
  ц: 'ts', Ц: 'Ts',
  ч: 'ch', Ч: 'Ch',
  ҷ: 'j', Ҷ: 'J',
  ш: 'sh', Ш: 'Sh',
  щ: 'shch', Щ: 'Shch',
  ъ: '', Ъ: '',
  ы: 'y', Ы: 'Y',
  ь: '', Ь: '',
  э: 'e', Э: 'E',
  ю: 'yu', Ю: 'Yu',
  я: 'ya', Я: 'Ya',
};

export function getLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getLocalMonthString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function toTimestampMillis(ts: unknown): number {
  if (!ts) return 0;
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? 0 : ts.getTime();
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : 0;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof ts === 'object') {
    const maybe = ts as { toDate?: () => Date; seconds?: number };
    if (typeof maybe.toDate === 'function') {
      const d = maybe.toDate();
      return Number.isNaN(d.getTime()) ? 0 : d.getTime();
    }
    if (typeof maybe.seconds === 'number') {
      return maybe.seconds * 1000;
    }
  }
  return 0;
}

export function toDateObject(ts: unknown): Date | null {
  const ms = toTimestampMillis(ts);
  if (ms <= 0) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatLocalDateTime(ts: unknown): string {
  const d = toDateObject(ts);
  if (!d) return '—';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}`;
}

export function formatTimestampLocalDate(ts: unknown): string {
  const d = toDateObject(ts);
  if (!d) return '—';
  return getLocalDateString(d);
}

export function toSafeDownloadFileName(raw: string, fallback = 'report'): string {
  const transliterated = Array.from(raw || '')
    .map((ch) => CYRILLIC_TRANSLIT_MAP[ch] ?? ch)
    .join('');

  const cleaned = transliterated
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '');

  return (cleaned || fallback).slice(0, 80);
}
