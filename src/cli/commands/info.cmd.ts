import type { Command } from "commander";
import { createLearnHelperFromSession } from "../../core/auth/helper-factory.js";
import { InfoAdapter, filterSchedule } from "../../core/adapters/info.adapter.js";
import { emitError, emitSuccess } from "../output.js";
import { ThuError } from "../../core/errors.js";
import { loadSession } from "../../core/auth/session-store.js";
import {
  CLASSROOM_PERIODS,
  fetchClassroomState,
  freePeriodsOn,
  freeRoomsAt,
} from "../../core/auth/zhjw-roam.js";
import { teachingWeekOf } from "../../core/adapters/schedule-parse.js";
import { getConfigValue } from "../../core/config.js";

interface GlobalOpts {
  json?: boolean;
  fields?: string;
  limit?: number;
}

async function withAdapter<T>(fn: (adapter: InfoAdapter) => Promise<T>): Promise<T> {
  const { helper } = await createLearnHelperFromSession();
  return fn(new InfoAdapter(helper));
}

export function registerInfoCommands(program: Command): void {
  const info = program.command("info").description("教务与教学信息");

  info
    .command("semester")
    .description("当前/下一学期信息")
    .action(async (_opts, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const sem = await withAdapter((a) => a.currentSemester());
        emitSuccess(
          sem,
          { command: "info.semester", json: g.json },
          (d) => `当前学期: ${d.name} (${d.id})\n  起止: ${d.start} ~ ${d.end}`,
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  info
    .command("schedule")
    .description("课表查询（zhjw portal3rd；--date / --week 过滤）")
    .option("--date <date>", "只看某天：today / tomorrow / YYYY-MM-DD")
    .option("--week <n>", "只看某教学周")
    .action(async (opts: { date?: string; week?: string }, cmd: Command) => {
      const g = cmd.optsWithGlobals<GlobalOpts>();
      try {
        if (opts.date && opts.week) {
          throw new ThuError({
            code: "INVALID_ARGS",
            message: "--date 与 --week 只能二选一。",
            action: "FIX_ARGS",
          });
        }
        const date = opts.date ? parseDateArg(opts.date) : undefined;
        let week: number | undefined;
        if (opts.week !== undefined) {
          week = Number.parseInt(opts.week, 10);
          if (!Number.isInteger(week) || week < 1 || week > 30) {
            throw new ThuError({
              code: "INVALID_ARGS",
              message: "--week 必须是 1-30 的整数。",
              action: "FIX_ARGS",
            });
          }
        }
        const items = await withAdapter(async (a) => {
          const all = await a.schedule();
          if (!date && week === undefined) return all;
          const sem = await a.currentSemester();
          return filterSchedule(all, { date, week }, sem, teachingWeekOf).sort(
            (x, y) => (x.weekday ?? 0) - (y.weekday ?? 0) || x.start.localeCompare(y.start),
          );
        });
        emitSuccess(
          items,
          { command: "info.schedule", json: g.json, fields: g.fields, limit: g.limit },
          (d) =>
            d.length === 0
              ? "没有课。"
              : d
                  .map(
                    (x) =>
                      `${x.date || (x.weekday ? `周${"一二三四五六日"[x.weekday - 1] ?? ""}` : "")} ${x.start}-${x.end} ${x.title} @${x.location}` +
                      (x.weeks ? `（${x.weeks}）` : ""),
                  )
                  .join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  info
    .command("grades")
    .description("成绩单与 GPA 统计（--semester 过滤学期）")
    .option("--semester <term>", "学期（如 2026-2027-1；不传则全部）")
    .option("--summary", "只输出 GPA 统计")
    .action(async (opts: { semester?: string; summary?: boolean }, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const result = await withAdapter(async (a) => {
          const items = await a.grades();
          const filtered = opts.semester
            ? items.filter((x) => x.semester.includes(opts.semester ?? ""))
            : items;
          const { summarizeGrades } = await import("../../core/auth/zhjw-roam.js");
          return { items: filtered, summary: summarizeGrades(filtered) };
        });

        if (opts.summary) {
          emitSuccess(result.summary, { command: "info.grades.summary", json: g.json }, (x) =>
            [
              `总 GPA: ${String(x.overall_gpa)}  总学分: ${String(x.overall_credits)}  课程: ${String(x.total)} 门`,
              ...x.by_semester.map(
                (s) =>
                  `  ${s.semester}: GPA ${String(s.gpa)}  学分 ${String(s.credits)}  ${String(s.courses)} 门`,
              ),
            ].join("\n"),
          );
          return;
        }

        emitSuccess(result.items, {
          command: "info.grades",
          json: g.json,
          fields: g.fields,
          limit: g.limit,
        });
      } catch (err) {
        emitError(err, g.json);
      }
    });

  info
    .command("classroom")
    .description("空教室查询（某楼一周占用网格；可按日期/节次筛空闲教室）")
    .option("--building <name>", "楼名（如 六教 / 三教；默认取 config classroom_building）")
    .option("--week <n>", "教学周（默认当前周；与 --date 二选一）")
    .option("--date <date>", "日期 today / tomorrow / YYYY-MM-DD（自动换算教学周与星期）")
    .option("--period <n>", "节次 1-6（需配合 --date，只列该节空闲的教室）")
    .addHelpText(
      "after",
      [
        "",
        "示例:",
        "  $ thu info classroom --building 六教                     # 本周每教室空闲节数",
        "  $ thu info classroom --building 三教 --date today        # 今天各教室空闲节次",
        "  $ thu info classroom --building 三教 --date today --period 3   # 今天第3节空闲的教室",
      ].join("\n"),
    )
    .action(
      async (
        opts: { building?: string; week?: string; date?: string; period?: string },
        cmd: Command,
      ) => {
        const g: GlobalOpts = cmd.optsWithGlobals();
        try {
          const building = opts.building ?? getConfigValue("classroom_building");
          if (!building) {
            throw new ThuError({
              code: "CONFIG_MISSING",
              message: "需要 --building <楼名>。",
              action: "ASK_USER_INPUT",
              hint: "或设置默认值：thu config set classroom_building 六教",
            });
          }
          if (opts.week && opts.date) {
            throw new ThuError({
              code: "INVALID_ARGS",
              message: "--week 与 --date 只能二选一。",
              action: "FIX_ARGS",
            });
          }
          const period = opts.period === undefined ? undefined : Number.parseInt(opts.period, 10);
          if (
            period !== undefined &&
            (!Number.isInteger(period) || period < 1 || period > CLASSROOM_PERIODS)
          ) {
            throw new ThuError({
              code: "INVALID_ARGS",
              message: `--period 必须是 1-${String(CLASSROOM_PERIODS)}。`,
              action: "FIX_ARGS",
            });
          }
          if (period !== undefined && !opts.date) {
            throw new ThuError({
              code: "INVALID_ARGS",
              message: "--period 需要配合 --date 使用。",
              action: "FIX_ARGS",
            });
          }
          let explicitWeek: number | undefined;
          if (opts.week !== undefined) {
            explicitWeek = Number.parseInt(opts.week, 10);
            if (!Number.isInteger(explicitWeek) || explicitWeek < 1 || explicitWeek > 30) {
              throw new ThuError({
                code: "INVALID_ARGS",
                message: "--week 必须是 1-30 的整数。",
                action: "FIX_ARGS",
              });
            }
          }
          const targetDate = opts.date ? parseDateArg(opts.date) : undefined;

          const { helper } = await createLearnHelperFromSession();
          const session = await loadSession();
          if (!session) {
            throw new ThuError({
              code: "AUTH_REQUIRED",
              message: "未登录",
              action: "ASK_USER_LOGIN",
            });
          }

          let week = explicitWeek;
          if (week === undefined) {
            const sem = await new InfoAdapter(helper).currentSemester();
            const w = teachingWeekOf(sem.start, sem.end, targetDate ?? new Date());
            if (w === null) {
              throw new ThuError({
                code: "INVALID_ARGS",
                message: `${targetDate ? localDate(targetDate) : "今天"} 不在本学期教学周内。`,
                action: "FIX_ARGS",
                hint: "用 --week <n> 显式指定教学周。",
              });
            }
            week = w;
          }

          const rooms = await fetchClassroomState({
            fetch: (u, i) => helper.fetchWithSession(u, i),
            fingerPrint: session.fingerPrint,
            fingerGenPrint: session.fingerGenPrint,
            fingerGenPrint3: session.fingerGenPrint3,
            building,
            week,
          });
          const named = rooms.map((r) => ({
            ...r,
            classroom: /^\d/.test(r.classroom) ? `${building}${r.classroom}` : r.classroom,
          }));

          if (targetDate) {
            const weekday = ((targetDate.getDay() + 6) % 7) + 1; // 周一=1
            const list = (period !== undefined ? freeRoomsAt(named, weekday, period) : named)
              .map((r) => ({
                classroom: r.classroom,
                capacity: r.capacity,
                free_periods: freePeriodsOn(r, weekday),
              }))
              .filter((r) => r.free_periods.length > 0)
              .sort(
                (a, b) =>
                  b.free_periods.length - a.free_periods.length ||
                  a.classroom.localeCompare(b.classroom),
              );
            emitSuccess(
              {
                building,
                date: localDate(targetDate),
                week,
                weekday,
                period: period ?? null,
                rooms: list,
              },
              { command: "info.classroom", json: g.json, fields: g.fields, limit: g.limit },
              (d) =>
                [
                  `${d.building} ${d.date}（第 ${String(d.week)} 周 周${"一二三四五六日"[d.weekday - 1] ?? ""}）` +
                    (d.period
                      ? ` 第 ${String(d.period)} 节空闲 ${String(d.rooms.length)} 间:`
                      : ` 有空闲的教室 ${String(d.rooms.length)} 间:`),
                  ...d.rooms
                    .slice(0, 20)
                    .map(
                      (r) =>
                        `  ${r.classroom}${r.capacity ? `（${String(r.capacity)}人）` : ""}: 空闲节次 ${r.free_periods.join(",")}`,
                    ),
                ].join("\n"),
            );
            return;
          }

          const totalSlots = 7 * CLASSROOM_PERIODS;
          const summary = named
            .map((r) => {
              const free = r.slots.flat().filter(Boolean).length;
              return {
                classroom: r.classroom,
                capacity: r.capacity,
                free,
                busy: totalSlots - free,
              };
            })
            .sort((a, b) => b.free - a.free || a.classroom.localeCompare(b.classroom));
          emitSuccess(
            { week, building, rooms: summary },
            { command: "info.classroom", json: g.json, fields: g.fields, limit: g.limit },
            (d) =>
              [
                `${d.building} 第 ${String(d.week)} 周（共 ${String(d.rooms.length)} 间，每间 ${String(totalSlots)} 节）:`,
                ...d.rooms
                  .slice(0, 15)
                  .map(
                    (r) =>
                      `  ${r.classroom}: 空闲 ${String(r.free)} 节 / 有课 ${String(r.busy)} 节`,
                  ),
              ].join("\n"),
          );
        } catch (err) {
          emitError(err, g.json);
        }
      },
    );
}

/** 解析 today / tomorrow / YYYY-MM-DD。 */
export function parseDateArg(input: string, now: Date = new Date()): Date {
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  if (input === "today") return base;
  if (input === "tomorrow") return new Date(base.getTime() + 86_400_000);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
    if (d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3])) return d;
  }
  throw new ThuError({
    code: "INVALID_ARGS",
    message: `无法识别日期: ${input}`,
    action: "FIX_ARGS",
    hint: "用 today / tomorrow / YYYY-MM-DD",
  });
}

function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
