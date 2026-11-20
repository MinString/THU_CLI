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
    .description("课表查询（待接入，见错误提示）")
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
    .description("成绩查询（待接入，见错误提示）")
    .option("--semester <term>", "学期")
    .action(async (_opts, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const items = await withAdapter((a) => a.grades());
        emitSuccess(items, {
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
