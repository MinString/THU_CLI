import type { Command } from "commander";
import { createLearnHelperFromSession } from "../../core/auth/helper-factory.js";
import { LearnAdapter } from "../../core/adapters/learn.adapter.js";
import { InfoAdapter } from "../../core/adapters/info.adapter.js";
import { NetAdapter } from "../../core/adapters/net.adapter.js";
import { fetchLibraryLoans } from "../../core/adapters/library.adapter.js";
import { loadSession } from "../../core/auth/session-store.js";
import {
  coursesOnWeekday,
  termPhaseOf,
  teachingWeekOf,
} from "../../core/adapters/schedule-parse.js";
import { emitError, emitSuccess } from "../output.js";

interface GlobalOpts {
  json?: boolean;
  fields?: string;
  limit?: number;
}

const WEEKDAY_CN = ["", "一", "二", "三", "四", "五", "六", "日"];

export interface BriefData {
  generated_at: string;
  date: string;
  weekday: string;
  semester: { id: string; name: string; start: string; end: string } | null;
  teaching_week: number | null;
  term_phase: "teaching" | "exam" | "break" | "before" | "after";
  today_courses: { course_name: string; period: number; location: string; weeks: string }[];
  homework: {
    total: number;
    unsubmitted: number;
    overdue: number;
    due_today: number;
    due_within_3d: number;
    average_grade: number | null;
    urgent: { course_name: string; title: string; days_left: number | null }[];
  } | null;
  unread_notices: number | null;
  network: { online: boolean; ip: string | null; total_human: string } | null;
  /** 图书馆在借；urgent = 7 天内到期或已逾期 */
  library: {
    loans: number;
    overdue: number;
    urgent: {
      title: string;
      due_date: string | null;
      days_left: number | null;
      renewable: boolean;
    }[];
  } | null;
  errors: string[];
}

/** 并行收集各部分；任何一块失败都不拖垮整体，记录到 errors。 */
export async function collectBrief(): Promise<BriefData> {
  const now = new Date();
  const errors: string[] = [];
  const brief: BriefData = {
    generated_at: now.toISOString(),
    date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`,
    weekday: `星期${WEEKDAY_CN[((now.getDay() + 6) % 7) + 1] ?? ""}`,
    semester: null,
    teaching_week: null,
    term_phase: "teaching",
    today_courses: [],
    homework: null,
    unread_notices: null,
    network: null,
    library: null,
    errors,
  };

  const [semesterRes, netRes, libRes] = await Promise.allSettled([
    (async () => {
      const { helper } = await createLearnHelperFromSession();
      return new InfoAdapter(helper).currentSemester();
    })(),
    new NetAdapter().status(),
    (async () => {
      const session = await loadSession();
      if (!session) throw new Error("未登录");
      const { helper } = await createLearnHelperFromSession();
      return fetchLibraryLoans({
        fetch: (u, i) => helper.fetchWithSession(u, i),
        fingerPrint: session.fingerPrint,
        fingerGenPrint: session.fingerGenPrint,
        fingerGenPrint3: session.fingerGenPrint3,
      });
    })(),
  ]);

  if (libRes.status === "fulfilled") {
    const loans = libRes.value;
    brief.library = {
      loans: loans.length,
      overdue: loans.filter((l) => l.overdue).length,
      urgent: loans
        .filter((l) => l.days_left !== null && l.days_left <= 7)
        .map((l) => ({
          title: l.title,
          due_date: l.due_date,
          days_left: l.days_left,
          renewable: l.renewable,
        })),
    };
  } else {
    errors.push(`图书馆: ${describe(libRes.reason)}`);
  }

  if (semesterRes.status === "fulfilled") {
    brief.semester = semesterRes.value;
    brief.teaching_week = teachingWeekOf(semesterRes.value.start, semesterRes.value.end, now);
    brief.term_phase = termPhaseOf(semesterRes.value.start, semesterRes.value.end, now);
  } else {
    errors.push(`学期信息: ${describe(semesterRes.reason)}`);
  }

  if (netRes.status === "fulfilled") {
    brief.network = {
      online: netRes.value.online,
      ip: netRes.value.ip,
      total_human: netRes.value.total_human,
    };
  } else {
    errors.push(`校园网: ${describe(netRes.reason)}`);
  }

  // learn 相关的三块共享一次登录
  try {
    const { helper } = await createLearnHelperFromSession();
    const learn = new LearnAdapter(helper);

    const [courses, hw, notices] = await Promise.allSettled([
      learn.listCourses(brief.semester?.id),
      learn.listHomework({}),
      learn.listNotices({ unreadOnly: true }),
    ]);

    if (courses.status === "fulfilled") {
      const weekday = ((now.getDay() + 6) % 7) + 1;
      brief.today_courses = coursesOnWeekday(courses.value, weekday, brief.teaching_week);
    } else {
      errors.push(`课程: ${describe(courses.reason)}`);
    }

    if (hw.status === "fulfilled") {
      const summary = learn.summarizeHomework(hw.value);
      brief.homework = {
        total: summary.total,
        unsubmitted: summary.unsubmitted,
        overdue: summary.overdue,
        due_today: summary.due_today,
        due_within_3d: summary.due_within_3d,
        average_grade: summary.average_grade,
        urgent: summary.urgent.map((u) => ({
          course_name: u.course_name,
          title: u.title,
          days_left: u.days_left,
        })),
      };
    } else {
      errors.push(`作业: ${describe(hw.reason)}`);
    }

    if (notices.status === "fulfilled") {
      brief.unread_notices = notices.value.length;
    } else {
      errors.push(`公告: ${describe(notices.reason)}`);
    }
  } catch (err) {
    errors.push(`网络学堂: ${describe(err)}`);
  }

  return brief;
}

function describe(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function formatBrief(b: BriefData): string {
  const lines: string[] = [`📅 ${b.date} ${b.weekday}`, ""];

  if (b.semester) {
    const week =
      b.teaching_week === null ? "（假期/非教学周）" : `第 ${String(b.teaching_week)} 周`;
    lines.push(`学期: ${b.semester.name}  ${week}`);
  }

  lines.push(
    b.term_phase === "teaching"
      ? `课程: ${b.today_courses.length === 0 ? "今天没有课 🎉" : ""}`
      : "课程: 非教学周，无课",
  );
  for (const c of b.today_courses) {
    lines.push(
      `  ${String(c.period).padStart(2)} 节  ${c.course_name}  @${c.location}  (${c.weeks})`,
    );
  }

  if (b.homework) {
    const hw = b.homework;
    lines.push(
      "",
      `作业: 未交 ${String(hw.unsubmitted)} / 逾期 ${String(hw.overdue)} / 3 天内 ${String(hw.due_within_3d)}`,
    );
    for (const u of hw.urgent) {
      const days = u.days_left === null ? "?" : String(u.days_left);
      lines.push(`  ⚠ ${u.course_name} / ${u.title}（${days} 天）`);
    }
  }

  if (b.unread_notices !== null) lines.push("", `未读公告: ${String(b.unread_notices)} 条`);

  if (b.library) {
    const lib = b.library;
    lines.push(
      "",
      `图书馆: 在借 ${String(lib.loans)} 本` +
        (lib.overdue ? `，⚠ 逾期 ${String(lib.overdue)} 本` : ""),
    );
    for (const u of lib.urgent) {
      const when =
        u.days_left === null
          ? "?"
          : u.days_left < 0
            ? `已逾期 ${String(-u.days_left)} 天`
            : `${String(u.days_left)} 天后到期`;
      lines.push(`  ⚠ ${u.title}（${when}${u.renewable ? "，可续借" : ""}）`);
    }
  }

  if (b.network) {
    lines.push(
      "",
      `校园网: ${b.network.online ? `在线 ${b.network.ip ?? ""}（${b.network.total_human}）` : "离线"}`,
    );
  }

  if (b.errors.length) lines.push("", `⚠ 部分数据缺失:`, ...b.errors.map((e) => `  - ${e}`));

  return lines.join("\n");
}

export function registerBriefCommand(program: Command): void {
  program
    .command("brief")
    .description("今日简报：课程 + 作业紧迫度 + 公告 + 图书馆到期 + 校园网（一次调用拿全）")
    .action(async (_opts, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const brief = await collectBrief();
        emitSuccess(brief, { command: "brief", json: g.json }, formatBrief);
      } catch (err) {
        emitError(err, g.json);
      }
    });
}
