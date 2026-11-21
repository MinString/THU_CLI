import type { Command } from "commander";
import { createLearnHelperFromSession } from "../../core/auth/helper-factory.js";
import { InfoAdapter } from "../../core/adapters/info.adapter.js";
import { emitError, emitSuccess } from "../output.js";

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
}
