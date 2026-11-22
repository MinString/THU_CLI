/**
 * 从网络学堂课程的 `timeAndLocation` 解析「今天有什么课」。
 *
 * 实测格式（2026 秋）：
 *   "星期二第6节(前八周)，三教3307"
 *   "星期四第6节(8周)，六教6C300"
 *   "星期一第3节(全周)，二教401"
 *   "星期二第2节(7周)，三教3513"
 *
 * 注意：这里只做**轻量日期匹配**（星期 + 周次），不依赖节次时间表，
 * 因为节次到时刻的映射随学期/校历变化，硬编码会错（历史教训见 MEMORY）。
 */

export interface ParsedSlot {
  weekday: number; // 1=周一 … 7=周日
  period: number; // 第几节
  weeks: string; // 原始周次描述，如 "全周" / "前八周" / "1-7周"
  location: string;
  raw: string;
}

const WEEKDAY_MAP: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 7,
  天: 7,
};

/** 解析单条 timeAndLocation 字符串。格式不符时返回 null（不抛错）。 */
export function parseSlot(text: string): ParsedSlot | null {
  const m = /^星期([一二三四五六日天])第(\d+)节\(([^)]*)\)[，,]\s*(.+)$/.exec(text.trim());
  if (!m) return null;
  const weekday = WEEKDAY_MAP[m[1] ?? ""];
  const period = Number.parseInt(m[2] ?? "", 10);
  if (!weekday || !Number.isFinite(period)) return null;
  return {
    weekday,
    period,
    weeks: (m[3] ?? "").trim(),
    location: (m[4] ?? "").trim(),
    raw: text.trim(),
  };
}

export interface TeachingWeek {
  /** 当前是第几教学周（1-based）；未知时传 null。 */
  current: number | null;
}

/** 判断某条周次描述是否覆盖指定教学周。 */
export function weeksInclude(weeksDesc: string, currentWeek: number | null): boolean {
  if (currentWeek === null) return true; // 不知道周次时不排除
  const d = weeksDesc.replace(/\s/g, "");

  if (/^全周$/.test(d)) return currentWeek >= 1 && currentWeek <= 16;
  if (/^前八周$/.test(d)) return currentWeek >= 1 && currentWeek <= 8;
  if (/^后八周$/.test(d)) return currentWeek >= 9 && currentWeek <= 16;

  // 单个周："8周"
  const single = /^(\d+)周$/.exec(d);
  if (single) return currentWeek === Number.parseInt(single[1] ?? "", 10);

  // 区间："1-7周"
  const range = /^(\d+)-(\d+)周$/.exec(d);
  if (range) {
    const lo = Number.parseInt(range[1] ?? "", 10);
    const hi = Number.parseInt(range[2] ?? "", 10);
    return currentWeek >= lo && currentWeek <= hi;
  }

  // 无法识别时不排除（宁可多显示，不要漏课）
  return true;
}

export interface TodayCourse {
  course_name: string;
  period: number;
  location: string;
  weeks: string;
}

/** 从课程列表里挑出「今天（按星期）且周次覆盖当前周」的课，按节次排序。 */
export function coursesOnWeekday(
  courses: { name: string; time: string | null }[],
  weekday: number,
  currentWeek: number | null,
): TodayCourse[] {
  const out: TodayCourse[] = [];
  for (const course of courses) {
    if (!course.time) continue;
    for (const part of course.time.split(" / ")) {
      const slot = parseSlot(part);
      if (slot?.weekday !== weekday) continue;
      if (!weeksInclude(slot.weeks, currentWeek)) continue;
      out.push({
        course_name: course.name,
        period: slot.period,
        location: slot.location,
        weeks: slot.weeks,
      });
    }
  }
  return out.sort((a, b) => a.period - b.period);
}

/**
 * 由学期起止推算当前教学周（第 1 周从学期开始那周的周一起算）。
 * 学期尚未开始或已结束时返回 null。
 */
export function teachingWeekOf(
  semesterStart: string,
  semesterEnd: string,
  today: Date = new Date(),
): number | null {
  const start = new Date(`${semesterStart}T00:00:00`);
  const end = new Date(`${semesterEnd}T23:59:59`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;

  // 学校口径（2026-11-22 用 bks_jxrl_all 真实排课核对）：
  // 学期起始日 2026-09-12 是周六，而第 1 周周一是 **2026-09-14**
  // （「形势与政策 第8周」落在 11-05，「行健书院 5-12周」首节在 10-12）。
  // 规则：起始日为周末 → 顺延到下周一；为工作日 → 回退到本周一。
  const startMonday = new Date(start);
  const dow = (startMonday.getDay() + 6) % 7; // 周一=0 … 周日=6
  startMonday.setDate(startMonday.getDate() + (dow >= 5 ? 7 - dow : -dow));
  const firstMonday = new Date(
    startMonday.getFullYear(),
    startMonday.getMonth(),
    startMonday.getDate(),
  );

  if (today < firstMonday) return null; // 真正的假期（第 1 周之前）
  if (today > end) return null; // 学期已结束

  const ms = today.getTime() - firstMonday.getTime();
  const week = Math.floor(ms / (7 * 86_400_000)) + 1;
  return week >= 1 && week <= 30 ? week : null;
}

/** 学期阶段：教学周 / 考试周 / 假期。 */
export type TermPhase = "teaching" | "exam" | "break" | "before" | "after";

/**
 * 判断学期阶段。
 * 清华口径：前 16 周为教学周，其后到学期结束为考试周（不含课）。
 * 这里的「课程是否显示」只看 teaching 阶段。
 */
export function termPhaseOf(
  semesterStart: string,
  semesterEnd: string,
  today: Date = new Date(),
  teachingWeeks = 16,
): TermPhase {
  const week = teachingWeekOf(semesterStart, semesterEnd, today);
  if (week === null) {
    const start = new Date(`${semesterStart}T00:00:00`);
    if (!Number.isNaN(start.getTime()) && today < start) return "before";
    return "after";
  }
  if (week <= teachingWeeks) return "teaching";
  return "exam";
}
