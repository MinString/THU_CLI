import type { Command } from "commander";
import { createLearnHelperFromSession } from "../../core/auth/helper-factory.js";
import { LearnAdapter } from "../../core/adapters/learn.adapter.js";
import { emitError, emitSuccess } from "../output.js";

interface GlobalOpts {
  json?: boolean;
  fields?: string;
  limit?: number;
}

async function withAdapter<T>(fn: (adapter: LearnAdapter) => Promise<T>): Promise<T> {
  const { helper } = await createLearnHelperFromSession();
  return fn(new LearnAdapter(helper));
}

interface CoursesOpts {
  semester?: string;
}
interface HwOpts {
  course?: string;
  unsubmitted?: boolean;
  dueWithin?: string;
  summary?: boolean;
}
interface NoticesOpts {
  course?: string;
  unread?: boolean;
  since?: string;
}
interface FilesOpts {
  course: string;
}
interface DownloadOpts {
  out: string;
  course?: string;
}

export function registerLearnCommands(program: Command): void {
  const learn = program.command("learn").description("网络学堂（learn.tsinghua.edu.cn）");

  learn
    .command("courses")
    .description("课程列表")
    .option("--semester <id>", "学期 id（如 2026-2027-1）、current（默认）或 all（所有学期）")
    .action(async (opts: CoursesOpts, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const items = await withAdapter((a) => a.listCourses(opts.semester));
        emitSuccess(
          items,
          { command: "learn.courses", json: g.json, fields: g.fields, limit: g.limit },
          (d) =>
            [
              "课程列表:",
              ...d.map((c) => `  ${c.id}  ${c.name}${c.teacher ? ` (${c.teacher})` : ""}`),
            ].join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  learn
    .command("hw")
    .description("作业列表（默认全部；可按截止时间过滤）")
    .option("--course <id>", "只看某个课程")
    .option("--unsubmitted", "只看未提交")
    .option("--due-within <days>", "只看 N 天内截止")
    .option("--summary", "只输出汇总统计（Agent 友好）")
    .action(async (opts: HwOpts, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const dueWithin =
          opts.dueWithin === undefined ? undefined : Number.parseInt(opts.dueWithin, 10);
        const result = await withAdapter(async (a) => {
          const items = await a.listHomework({
            courseId: opts.course,
            unsubmittedOnly: opts.unsubmitted,
            dueWithinDays: Number.isFinite(dueWithin) ? dueWithin : undefined,
          });
          return opts.summary ? { items, summary: a.summarizeHomework(items) } : { items };
        });

        if (opts.summary && result.summary) {
          const sm = result.summary;
          emitSuccess(sm, { command: "learn.hw.summary", json: g.json }, (x) =>
            [
              `作业汇总（共 ${String(x.total)} 项）`,
              `  已交 ${String(x.submitted)} / 未交 ${String(x.unsubmitted)}`,
              `  逾期 ${String(x.overdue)} / 今天 ${String(x.due_today)} / 3 天内 ${String(x.due_within_3d)} / 7 天内 ${String(x.due_within_7d)}`,
              x.average_grade !== null ? `  平均分 ${String(x.average_grade)}` : "  暂无成绩",
              ...(x.urgent.length
                ? [
                    "  最紧迫:",
                    ...x.urgent.map(
                      (u: { course_name: string; title: string; days_left: number | null }) =>
                        `    ${u.course_name} / ${u.title}（${String(u.days_left)} 天）`,
                    ),
                  ]
                : []),
            ].join("\n"),
          );
          return;
        }

        const items = result.items;
        emitSuccess(
          items,
          { command: "learn.hw", json: g.json, fields: g.fields, limit: g.limit },
          (d) =>
            d.length === 0
              ? "没有符合条件的作业。"
              : [
                  `共 ${d.length} 项作业:`,
                  ...d.map(
                    (h) =>
                      `  [${h.submitted ? "已交" : "未交"}] ${h.course_name} / ${h.title}  ${h.id}  截止 ${h.deadline.slice(0, 16).replace("T", " ")}${h.days_left !== null ? `（剩 ${h.days_left} 天）` : ""}${h.attachment ? `  📎 ${h.attachment.name}` : ""}`,
                  ),
                ].join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  learn
    .command("notices")
    .description("课程公告")
    .option("--course <id>", "只看某个课程")
    .option("--unread", "只看未读")
    .option("--since <iso-date>", "只看该日期之后发布")
    .action(async (opts: NoticesOpts, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const items = await withAdapter((a) =>
          a.listNotices({
            courseId: opts.course,
            unreadOnly: opts.unread,
            since: opts.since,
          }),
        );
        emitSuccess(
          items,
          { command: "learn.notices", json: g.json, fields: g.fields, limit: g.limit },
          (d) =>
            d.length === 0
              ? "没有符合条件的公告。"
              : [
                  `共 ${d.length} 条公告:`,
                  ...d.map(
                    (n) =>
                      `  [${n.has_read ? "已读" : "未读"}] ${n.course_name} / ${n.title}  ${n.published_at.slice(0, 10)}`,
                  ),
                ].join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  interface HwDownloadOpts {
    course: string;
    homework: string;
    out: string;
  }

  learn
    .command("download-course")
    .description("批量下载某课程的全部文件（可过滤扩展名）")
    .requiredOption("--course <id>", "课程 id")
    .requiredOption("--out <dir>", "保存目录")
    .option("--ext <list>", "只要这些扩展名，逗号分隔（如 pptx,pdf）")
    .option("--max <n>", "最多下载几个（与全局 --limit 区分）")
    .action(async (opts: { course: string; out: string; ext?: string; max?: string }, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const limit = opts.max === undefined ? undefined : Number.parseInt(opts.max, 10);
        const result = await withAdapter((a) =>
          a.downloadCourseFiles({
            courseId: opts.course,
            outDir: opts.out,
            extensions: opts.ext
              ?.split(",")
              .map((x) => x.trim())
              .filter(Boolean),
            limit: Number.isFinite(limit) ? limit : undefined,
          }),
        );
        emitSuccess(result, { command: "learn.download-course", json: g.json }, (d) =>
          [
            `已下载 ${String(d.downloaded.length)} 个文件（跳过 ${String(d.skipped)}）`,
            ...d.downloaded.map((f) => `  ✅ ${f.name}  ${String(f.bytes)} 字节`),
            ...d.failed.map((f) => `  ❌ ${f.name}: ${f.reason}`),
          ].join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  learn
    .command("hw-download")
    .description("下载某次作业的教师附件（题目文档）")
    .requiredOption("--course <id>", "课程 id")
    .requiredOption("--homework <id>", "作业 id（thu learn hw 里可见）")
    .requiredOption("--out <dir>", "保存目录")
    .action(async (opts: HwDownloadOpts, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const result = await withAdapter((a) =>
          a.downloadHomeworkAttachment({
            homeworkId: opts.homework,
            courseId: opts.course,
            outDir: opts.out,
          }),
        );
        emitSuccess(
          { path: result.path, bytes: result.bytes, name: result.name },
          { command: "learn.hw-download", json: g.json },
          (d) => `已下载 ${d.path}（${String(d.bytes)} 字节）`,
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  learn
    .command("discussions")
    .description("讨论区列表（按最后回复排序）")
    .option("--course <id>", "只看某个课程")
    .action(async (opts: { course?: string }, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const items = await withAdapter((a) => a.listDiscussions({ courseId: opts.course }));
        emitSuccess(
          items,
          { command: "learn.discussions", json: g.json, fields: g.fields, limit: g.limit },
          (d) =>
            d.length === 0
              ? "没有讨论。"
              : [
                  `共 ${d.length} 个讨论:`,
                  ...d.map(
                    (x) =>
                      `  ${x.course_name} / ${x.title}  回复 ${String(x.reply_count)}  最后 ${x.last_reply_at.slice(0, 16).replace("T", " ")}`,
                  ),
                ].join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  learn
    .command("questionnaires")
    .description("问卷列表（默认全部，--unsubmitted 只看未提交）")
    .option("--course <id>", "只看某个课程")
    .option("--unsubmitted", "只看未提交")
    .action(async (opts: { course?: string; unsubmitted?: boolean }, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const items = await withAdapter((a) =>
          a.listQuestionnaires({ courseId: opts.course, unsubmittedOnly: opts.unsubmitted }),
        );
        emitSuccess(
          items,
          { command: "learn.questionnaires", json: g.json, fields: g.fields, limit: g.limit },
          (d) =>
            d.length === 0
              ? "没有问卷。"
              : [
                  `共 ${d.length} 份问卷:`,
                  ...d.map(
                    (x) =>
                      `  [${x.submitted_at ? "已提交" : "未提交"}] ${x.course_name} / ${x.title}  截止 ${x.end_at.slice(0, 16).replace("T", " ")}`,
                  ),
                ].join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  learn
    .command("files")
    .description("课件列表")
    .requiredOption("--course <id>", "课程 id（先 thu learn courses 查看）")
    .action(async (opts: FilesOpts, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const items = await withAdapter((a) => a.listFiles({ courseId: opts.course }));
        emitSuccess(
          items,
          { command: "learn.files", json: g.json, fields: g.fields, limit: g.limit },
          (d) =>
            d.length === 0
              ? "该课程没有课件。"
              : [
                  `共 ${d.length} 个文件:`,
                  ...d.map(
                    (f) =>
                      `  ${f.id}  ${f.title}  ${f.size}${f.category ? `  [${f.category}]` : ""}  ${f.uploaded_at.slice(0, 10)}`,
                  ),
                ].join("\n"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  learn
    .command("download")
    .description("下载课件")
    .argument("<file-id>", "文件 id")
    .requiredOption("--out <dir>", "下载目录")
    .option("--course <id>", "限定课程（加速定位）")
    .action(async (fileId: string, opts: DownloadOpts, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const result = await withAdapter((a) =>
          a.downloadFile({ fileId, outDir: opts.out, courseId: opts.course }),
        );
        emitSuccess(
          { path: result.path, bytes: result.bytes },
          { command: "learn.download", json: g.json },
          (d) => `已下载 ${d.path}（${String(d.bytes)} 字节）`,
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });
}
