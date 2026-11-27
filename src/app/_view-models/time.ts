/**
 * 台北时间格式化的唯一实现（展示层）。
 *
 * 只做格式化：不读系统时钟、不判断「现在」、不参与过期/可售判定；输入由
 * 视图模型显式传入（DTO 快照时刻或页面注入的 now）。三个视图模型
 * （目录 / 详情 / 交接）原本各写一份 `Intl.DateTimeFormat`，现在共用这里。
 *
 * 返回 null = 输入不是合法时刻（数据脏了）。调用方应选择「不显示时间」而不是
 * 渲染 `NaN` / `Invalid Date`。
 */

const TAIPEI_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const TAIPEI_DATE = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const TAIPEI_MINUTE_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function toDate(value: Date | string): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function partOf(
  formatter: Intl.DateTimeFormat,
  date: Date,
  type: Intl.DateTimeFormatPartTypes,
): string {
  return (
    formatter.formatToParts(date).find((part) => part.type === type)?.value ?? ''
  );
}

/** 「12:39」（台北时间，24 小时制）；不合法时为 null。 */
export function taipeiClock(value: Date | string): string | null {
  const date = toDate(value);
  if (date === null) return null;
  const hour = partOf(TAIPEI_CLOCK, date, 'hour');
  const minute = partOf(TAIPEI_CLOCK, date, 'minute');
  return hour === '' || minute === '' ? null : `${hour}:${minute}`;
}

/** 「2026-11-18」（台北时区的日历日）；不合法时为 null。 */
export function taipeiDate(value: Date | string): string | null {
  const date = toDate(value);
  if (date === null) return null;
  const year = partOf(TAIPEI_DATE, date, 'year');
  const month = partOf(TAIPEI_DATE, date, 'month');
  const day = partOf(TAIPEI_DATE, date, 'day');
  return year === '' || month === '' || day === ''
    ? null
    : `${year}-${month}-${day}`;
}

export interface TaipeiMinuteParts {
  /** 「11」/「12」（两位数）。 */
  month: string;
  /** 「28」/「27」。 */
  day: string;
  /** 「20」（24 小时制）。 */
  hour: string;
  /** 「00」。 */
  minute: string;
}

/** 月/日/时/分片段，给「11/28 20:00 開賣」这类组合文案用；不合法时为 null。 */
export function taipeiMinuteParts(
  value: Date | string,
): TaipeiMinuteParts | null {
  const date = toDate(value);
  if (date === null) return null;
  const month = partOf(TAIPEI_MINUTE_PARTS, date, 'month');
  const day = partOf(TAIPEI_MINUTE_PARTS, date, 'day');
  const hour = partOf(TAIPEI_MINUTE_PARTS, date, 'hour');
  const minute = partOf(TAIPEI_MINUTE_PARTS, date, 'minute');
  if (month === '' || day === '' || hour === '' || minute === '') return null;
  return { month, day, hour, minute };
}
