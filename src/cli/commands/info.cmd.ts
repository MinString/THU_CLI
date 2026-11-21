import type { Command } from "commander";
import { createLearnHelperFromSession } from "../../core/auth/helper-factory.js";
import { InfoAdapter } from "../../core/adapters/info.adapter.js";
import { emitError, emitSuccess } from "../output.js";
import { ThuError } from "../../core/errors.js";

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
    .description("课表查询（zhjw portal3rd）")
    .option("--date <date>", "指定日期")
    .option("--week <n>", "教学周")
    .action(async (_opts, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const items = await withAdapter((a) => a.schedule());
        emitSuccess(items, {
          command: "info.schedule",
          json: g.json,
          fields: g.fields,
          limit: g.limit,
        });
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
    .description("空教室查询（某楼本周占用状态，--building 楼名 --week 教学周）")
    .requiredOption("--building <name>", "楼名关键词（如 六教 / 三教）")
    .option("--week <n>", "教学周（默认当前周）")
    .action(async (opts: { building: string; week?: string }, cmd: Command) => {
      const g: GlobalOpts = cmd.optsWithGlobals();
      try {
        const { helper } = await createLearnHelperFromSession();
        const { loadSession } = await import("../../core/auth/session-store.js");
        const { fetchClassroomState } = await import("../../core/auth/zhjw-roam.js");
        const session = await loadSession();
        if (!session)
          throw new ThuError({
            code: "AUTH_REQUIRED",
            message: "未登录",
            action: "ASK_USER_LOGIN",
          });
        const week = opts.week
          ? Number.parseInt(opts.week, 10)
          : await (async () => {
              const adapter = new InfoAdapter(helper);
              const semInfo = await adapter.currentSemester();
              const { teachingWeekOf } = await import("../../core/adapters/schedule-parse.js");
              return teachingWeekOf(semInfo.start, semInfo.end) ?? 1;
            })();
        const states = await fetchClassroomState({
          fetch: (u, i) => helper.fetchWithSession(u, i),
          fingerPrint: session.fingerPrint,
          fingerGenPrint: session.fingerGenPrint,
          fingerGenPrint3: session.fingerGenPrint3,
          building: opts.building,
          week: Number.isFinite(week) ? week : 1,
        });
        // 汇总：每教室占用节数 → 空闲节数
        const byRoom = new Map<string, number>();
        for (const st of states) byRoom.set(st.classroom, (byRoom.get(st.classroom) ?? 0) + 1);
        const totalSlots = 7 * 6; // 7天×6节（页面口径）
        const rooms = [...byRoom.entries()]
          .map(([classroom, busy]) => ({ classroom, busy, free: totalSlots - busy }))
          .sort((a, b) => b.free - a.free);
        emitSuccess(
          { week, building: opts.building, rooms },
          { command: "info.classroom", json: g.json, fields: g.fields, limit: g.limit },
          (d) =>
            [
              `${d.building} 第 ${String(d.week)} 周（每教室共 ${String(totalSlots)} 节）:`,
              ...d.rooms
                .slice(0, 15)
                .map(
                  (r) => `  ${r.classroom}: 空闲 ${String(r.free)} 节 / 有课 ${String(r.busy)} 节`,
                ),
            ].join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });
}
