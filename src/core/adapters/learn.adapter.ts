import { ThuError } from "../errors.js";
import { TTL, withCache } from "../cache.js";
import type { Learn2018Helper } from "thu-learn-lib";
import { ContentType, CourseType } from "thu-learn-lib";

/**
 * 网络学堂 adapter：把 thu-learn-lib 的原始模型归一化成 CLI 契约。
 * 所有网络学堂相关的上游差异只在这一层处理。
 */

export interface NormalizedCourse {
  id: string;
  name: string;
  teacher: string;
  semester_id: string;
  time: string | null;
  location: string | null;
}

export interface NormalizedFile {
  id: string;
  course_id: string;
  course_name: string;
  title: string;
  size: string;
  size_bytes: number;
  category: string | null;
  uploaded_at: string;
  downloadable: boolean;
  /** 上游给的文件类型（如 pptx/pdf），用于补全本地扩展名。上游可能缺失。 */
  file_type: string | undefined;
}

export interface NormalizedHomework {
  id: string;
  course_id: string;
  course_name: string;
  title: string;
  deadline: string;
  submitted: boolean;
  graded: boolean;
  grade: number | null;
  late_deadline: string | null;
  /** 距截止的天数（负数=已过期），便于 Agent 判断紧迫度。 */
  days_left: number | null;
  /** 教师附的作业文档。 */
  attachment: { id: string; name: string; size: string } | null;
}

export interface NormalizedDiscussion {
  id: string;
  course_id: string;
  course_name: string;
  title: string;
  publisher: string;
  published_at: string;
  last_reply_by: string;
  last_reply_at: string;
  reply_count: number;
  visit_count: number;
  url: string;
}

export interface NormalizedQuestionnaire {
  id: string;
  course_id: string;
  course_name: string;
  title: string;
  type: string;
  start_at: string;
  end_at: string;
  submitted_at: string | null;
  url: string;
}

export interface NormalizedNotice {
  id: string;
  course_id: string;
  course_name: string;
  title: string;
  publisher: string;
  published_at: string;
  has_read: boolean;
  markdown: string | null;
}

/** 上游 ApiError 是纯类型（运行时不可 instanceof），用 reason 判别。 */
function upstreamFailReason(err: unknown): string | undefined {
  if (err instanceof Error && "reason" in err && typeof err.reason === "string") {
    return err.reason;
  }
  return undefined;
}

/** 统一把网络学堂上游错误翻译成 ThuError。 */
export function mapLearnError(err: unknown, operation: string): ThuError {
  if (err instanceof ThuError) return err;
  const reason = upstreamFailReason(err);
  const msg = err instanceof Error ? err.message : String(err);

  if (reason === "not logged in or login timeout" || msg.includes("NOT_LOGGED_IN")) {
    return new ThuError({
      code: "AUTH_EXPIRED",
      message: `网络学堂会话已失效（${operation}）。`,
      action: "ASK_USER_LOGIN",
      hint: "请提示用户在终端执行 `thu auth login` 重新认证。",
      cause: err,
    });
  }
  if (
    reason === "not implemented" ||
    reason === "invalid response" ||
    reason === "could not fetch ticket from id.tsinghua.edu.cn"
  ) {
    return new ThuError({
      code: "UPSTREAM_CHANGED",
      message: `网络学堂接口异常（${operation}）: ${reason}`,
      action: "REPORT_BUG",
      hint: "学校接口可能改版，请检查 vendor/thu-learn-lib 是否有上游更新。",
      cause: err,
    });
  }
  return new ThuError({
    code: "UPSTREAM_TIMEOUT",
    message: `网络学堂请求失败（${operation}）: ${msg}`,
    action: "RETRY_LATER",
    hint: "请稍后重试；若持续失败请检查校园网连通性。",
    retryable: true,
    cause: err,
  });
}

/**
 * 把上游标题变成**安全的**文件名：
 * - 去掉路径分隔符与控制字符（防路径穿越：title 来自服务端，不可信）
 * - 拒绝 `.` / `..`
 * - 标题无扩展名时用 fileType 补上
 */
export function safeFileName(name: string, fileType = ""): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex -- 故意剔除控制字符（文件名不可信）
    .replace(/[\u0000-\u001f\u007f]/g, "") // 控制字符
    .replace(/[\\/]/g, "_") // 路径分隔符
    .replace(/\.{2,}/g, "_") // 连续点号（.. 段）
    .replace(/^\.+/, "") // 开头的点（隐藏文件/当前目录）
    .trim();
  const base = cleaned === "" ? "unnamed" : cleaned;
  const ext = fileType.replace(/^\./, "").toLowerCase();
  if (!ext) return base;
  if (/\.[A-Za-z0-9]{1,8}$/.test(base)) return base;
  return `${base}.${ext}`;
}

/**
 * 距截止还剩几个**自然日**（按本地时区的日历日，不是 24 小时块）。
 *
 * 用 Math.round 会把 23:59 截止算成"还剩 5 天"，而实际上今天之后只剩 4 天多，
 * 对"还剩几天交作业"这种提示是错的。这里按日历日差计算：
 * 今天截止 → 0；明天截止 → 1；已过期 → 负数。
 */
/**
 * 公告正文归一化：上游 content 是 HTML（含 <p>/<span>/style），
 * 直接给 Agent 会浪费大量 token。这里压平成纯文本 + 保留基本结构。
 * 保留图片链接（！注意：附件图片必需），其余标签剥离。
 */
export function htmlToPlainText(html: string): string {
  return (
    html
      // 图片单独保留（Agent 可能需要下载附件图）
      .replace(/<img[^>]*src="([^"]*)"[^>]*>/gi, "\n[图片] $1\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, "") // 其余标签
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

/** 合并多课程结果后按 id 去重（同一份问卷可能出现在多门课里）。 */
function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Map<string, T>();
  for (const item of items) if (!seen.has(item.id)) seen.set(item.id, item);
  return [...seen.values()];
}

export function daysUntil(iso: string, now: Date = new Date()): number | null {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const target = new Date(t);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(target) - startOfDay(now)) / 86_400_000);
  return diffDays;
}

export class LearnAdapter {
  constructor(private readonly helper: Learn2018Helper) {}

  async listCourses(semesterId?: string): Promise<NormalizedCourse[]> {
    return withCache("learn.courses", { semesterId }, TTL.SLOW, () =>
      this.listCoursesUncached(semesterId),
    );
  }

  private async listCoursesUncached(semesterId?: string): Promise<NormalizedCourse[]> {
    if (semesterId === "all") return this.listAllSemesterCourses();
    try {
      const semester =
        semesterId === undefined || semesterId === "current"
          ? (await this.helper.getCurrentSemester()).id
          : semesterId;
      const courses = await this.helper.getCourseList(semester, CourseType.STUDENT);
      return courses.map((c) => ({
        id: c.id,
        name: c.name,
        teacher: c.teacherName,
        semester_id: semester,
        time: c.timeAndLocation.join(" / ") || null,
        location: null,
      }));
    } catch (err) {
      throw mapLearnError(err, "courses");
    }
  }

  /**
   * 所有学期的课程（新学期在前）。逐个学期串行请求，避免一次并发十几个请求触发风控；
   * 某个学期失败就跳过，全部失败才报错。
   */
  private async listAllSemesterCourses(): Promise<NormalizedCourse[]> {
    let ids: string[];
    try {
      ids = [...new Set(await this.helper.getSemesterIdList())].sort().reverse();
    } catch (err) {
      throw mapLearnError(err, "courses");
    }
    const out: NormalizedCourse[] = [];
    let lastErr: unknown;
    let okCount = 0;
    for (const id of ids) {
      try {
        out.push(...(await this.listCoursesUncached(id)));
        okCount++;
      } catch (err) {
        lastErr = err;
      }
    }
    if (okCount === 0 && lastErr !== undefined) {
      throw lastErr instanceof Error ? lastErr : mapLearnError(lastErr, "courses");
    }
    return out;
  }

  /** 一次拉全部课程的作业（并行，失败降级为部分结果）。 */
  async listHomework(params: {
    courseId?: string | undefined;
    unsubmittedOnly?: boolean | undefined;
    dueWithinDays?: number | undefined;
    semesterId?: string | undefined;
  }): Promise<NormalizedHomework[]> {
    return withCache("learn.hw", params, TTL.MEDIUM, () => this.listHomeworkUncached(params));
  }

  private async listHomeworkUncached(params: {
    courseId?: string | undefined;
    unsubmittedOnly?: boolean | undefined;
    dueWithinDays?: number | undefined;
    semesterId?: string | undefined;
  }): Promise<NormalizedHomework[]> {
    const courses = await this.listCourses(params.semesterId);
    const targets = params.courseId ? courses.filter((c) => c.id === params.courseId) : courses;
    if (params.courseId && targets.length === 0) {
      throw new ThuError({
        code: "INVALID_ARGS",
        message: `未找到课程 ${params.courseId}`,
        action: "FIX_ARGS",
        hint: "先用 `thu learn courses` 查看可用的课程 id。",
      });
    }

    const perCourse = await Promise.all(
      targets.map(async (course) => {
        try {
          const list = await this.helper.getHomeworkList(course.id, CourseType.STUDENT);
          return list.map((hw): NormalizedHomework => ({
            id: hw.id,
            course_id: course.id,
            course_name: course.name,
            title: hw.title,
            deadline: new Date(hw.deadline).toISOString(),
            submitted: hw.submitted,
            graded: hw.graded,
            grade: hw.grade ?? null,
            late_deadline: hw.lateSubmissionDeadline
              ? new Date(hw.lateSubmissionDeadline).toISOString()
              : null,
            days_left: daysUntil(new Date(hw.deadline).toISOString()),
            attachment: hw.attachment
              ? { id: hw.attachment.id, name: hw.attachment.name, size: hw.attachment.size }
              : null,
          }));
        } catch {
          return []; // 单课程失败不影响整体列表
        }
      }),
    );

    let items = dedupeById(perCourse.flat());
    if (params.unsubmittedOnly) items = items.filter((i) => !i.submitted);
    if (typeof params.dueWithinDays === "number") {
      const limit = params.dueWithinDays;
      items = items.filter((i) => i.days_left !== null && i.days_left >= 0 && i.days_left <= limit);
    }
    return items.sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline));
  }

  async listFiles(params: { courseId: string }): Promise<NormalizedFile[]> {
    const courses = await this.listCourses();
    const course = courses.find((c) => c.id === params.courseId);
    if (!course) {
      throw new ThuError({
        code: "INVALID_ARGS",
        message: `未找到课程 ${params.courseId}`,
        action: "FIX_ARGS",
        hint: "先用 `thu learn courses` 查看可用的课程 id。",
      });
    }
    try {
      const files = await this.helper.getFileList(course.id, CourseType.STUDENT);
      return files.map((f) => ({
        id: f.id,
        course_id: course.id,
        course_name: course.name,
        title: f.title,
        size: f.size,
        size_bytes: f.rawSize,
        category: f.category?.title ?? null,
        uploaded_at: new Date(f.uploadTime).toISOString(),
        downloadable: Boolean(f.downloadUrl),
        file_type: f.fileType,
      }));
    } catch (err) {
      throw mapLearnError(err, "files");
    }
  }

  async listNotices(params: {
    courseId?: string | undefined;
    unreadOnly?: boolean | undefined;
    since?: string | undefined;
    semesterId?: string | undefined;
  }): Promise<NormalizedNotice[]> {
    return withCache("learn.notices", params, TTL.MEDIUM, () => this.listNoticesUncached(params));
  }

  private async listNoticesUncached(params: {
    courseId?: string | undefined;
    unreadOnly?: boolean | undefined;
    since?: string | undefined;
    semesterId?: string | undefined;
  }): Promise<NormalizedNotice[]> {
    const courses = await this.listCourses(params.semesterId);
    const targets = params.courseId ? courses.filter((c) => c.id === params.courseId) : courses;

    const perCourse = await Promise.all(
      targets.map(async (course) => {
        try {
          const list = await this.helper.getNotificationList(course.id, CourseType.STUDENT);
          return list.map((n): NormalizedNotice => ({
            id: n.id,
            course_id: course.id,
            course_name: course.name,
            title: n.title,
            publisher: n.publisher,
            published_at: new Date(n.publishTime).toISOString(),
            has_read: n.hasRead,
            markdown: n.content ? htmlToPlainText(n.content) : null,
          }));
        } catch {
          return [];
        }
      }),
    );

    let items = dedupeById(perCourse.flat());
    if (params.unreadOnly) items = items.filter((i) => !i.has_read);
    if (params.since) {
      const since = Date.parse(params.since);
      if (!Number.isNaN(since)) items = items.filter((i) => Date.parse(i.published_at) >= since);
    }
    return items.sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
  }

  /** 下载单个课件到目录，返回落盘路径。 */
  /**
   * 批量下载某课程文件（可按扩展名过滤）。
   * 串行执行以避免对上游造成并发压力；单文件失败不影响其余。
   */
  async downloadCourseFiles(params: {
    courseId: string;
    outDir: string;
    extensions?: string[] | undefined;
    limit?: number | undefined;
  }): Promise<{
    downloaded: { name: string; bytes: number }[];
    skipped: number;
    failed: { name: string; reason: string }[];
  }> {
    const files = await this.listFiles({ courseId: params.courseId });
    const exts = params.extensions?.map((e) => e.toLowerCase().replace(/^\./, ""));
    let targets = files.filter((f) => f.downloadable);
    if (exts?.length) {
      // file_type 上游可能缺失（类型已标为可选），缺失时视为不匹配
      targets = targets.filter(
        (f) => f.file_type !== undefined && exts.includes(f.file_type.toLowerCase()),
      );
    }
    if (params.limit !== undefined) targets = targets.slice(0, params.limit);

    const downloaded: { name: string; bytes: number }[] = [];
    const failed: { name: string; reason: string }[] = [];
    for (const file of targets) {
      try {
        const r = await this.downloadFile({
          fileId: file.id,
          outDir: params.outDir,
          courseId: params.courseId,
        });
        downloaded.push({ name: safeFileName(file.title, file.file_type), bytes: r.bytes });
      } catch (err) {
        failed.push({
          name: file.title,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { downloaded, skipped: files.length - targets.length, failed };
  }

  async downloadFile(params: {
    fileId: string;
    outDir: string;
    courseId?: string | undefined;
  }): Promise<{ path: string; bytes: number }> {
    const courses = await this.listCourses();
    const targets = params.courseId ? courses.filter((c) => c.id === params.courseId) : courses;

    for (const course of targets) {
      let files;
      try {
        files = await this.helper.getFileList(course.id, CourseType.STUDENT);
      } catch {
        continue;
      }
      const file = files.find((f) => f.id === params.fileId);
      if (!file) continue;
      if (!file.downloadUrl) {
        throw new ThuError({
          code: "INVALID_ARGS",
          message: `课件 ${file.title} 不可下载（可能是外部链接）。`,
          action: "FIX_ARGS",
          hint: "该条目没有可下载文件，请用浏览器打开。",
        });
      }
      try {
        const fs = await import("node:fs/promises");
        const path = await import("node:path");
        await fs.mkdir(params.outDir, { recursive: true });
        const resp = await this.helper.fetchWithSession(file.downloadUrl);
        if (!resp.ok) {
          throw new ThuError({
            code: "UPSTREAM_TIMEOUT",
            message: `下载失败 HTTP ${resp.status}`,
            action: "RETRY_LATER",
            hint: "请稍后重试。",
          });
        }
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.length !== file.rawSize) {
          throw new ThuError({
            code: "UPSTREAM_CHANGED",
            message: `下载字节数不符（期望 ${file.rawSize}，实际 ${buf.length}）`,
            action: "REPORT_BUG",
            hint: "文件可能被截断，请重试；若持续请上报。",
          });
        }
        const dest = path.resolve(params.outDir, safeFileName(file.title, file.fileType));
        if (!dest.startsWith(path.resolve(params.outDir) + path.sep)) {
          throw new ThuError({
            code: "UPSTREAM_CHANGED",
            message: `文件名异常，拒绝写入目标目录之外: ${file.title}`,
            action: "REPORT_BUG",
            hint: "上游标题包含路径分隔符，可能是接口改版或被篡改。",
          });
        }
        await fs.writeFile(dest, buf);
        return { path: dest, bytes: buf.length };
      } catch (err) {
        throw mapLearnError(err, "downloadFile");
      }
    }

    throw new ThuError({
      code: "INVALID_ARGS",
      message: `未找到课件 ${params.fileId}`,
      action: "FIX_ARGS",
      hint: "先用 `thu learn files --course <id>` 查看可用的文件 id。",
    });
  }

  /**
   * 作业汇总：Agent 判断紧迫度用，避免自己遍历累加。
   * 分桶口径：逾期 / 今天 / 3 天内 / 7 天内（只统计未提交）。
   */
  summarizeHomework(items: NormalizedHomework[]): {
    total: number;
    submitted: number;
    unsubmitted: number;
    overdue: number;
    due_today: number;
    due_within_3d: number;
    due_within_7d: number;
    graded: number;
    average_grade: number | null;
    urgent: NormalizedHomework[];
  } {
    const unsubmitted = items.filter((i) => !i.submitted);
    const grades = items.map((i) => i.grade).filter((g): g is number => typeof g === "number");
    const inRange = (max: number) =>
      unsubmitted.filter((i) => i.days_left !== null && i.days_left >= 0 && i.days_left <= max);
    return {
      total: items.length,
      submitted: items.filter((i) => i.submitted).length,
      unsubmitted: unsubmitted.length,
      overdue: unsubmitted.filter((i) => i.days_left !== null && i.days_left < 0).length,
      due_today: inRange(0).length,
      due_within_3d: inRange(3).length,
      due_within_7d: inRange(7).length,
      graded: grades.length,
      average_grade:
        grades.length > 0
          ? Number((grades.reduce((a, b) => a + b, 0) / grades.length).toFixed(2))
          : null,
      urgent: unsubmitted
        .filter((i) => i.days_left !== null && i.days_left <= 3)
        .sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0))
        .slice(0, 5),
    };
  }

  /** 下载某次作业的附件（教师发的题目文档）。 */
  async downloadHomeworkAttachment(params: {
    homeworkId: string;
    courseId: string;
    outDir: string;
  }): Promise<{ path: string; bytes: number; name: string }> {
    let list;
    try {
      list = await this.helper.getHomeworkList(params.courseId, CourseType.STUDENT);
    } catch (err) {
      throw mapLearnError(err, "homework");
    }
    const hw = list.find((h) => h.id === params.homeworkId);
    if (!hw) {
      throw new ThuError({
        code: "INVALID_ARGS",
        message: `未找到作业 ${params.homeworkId}`,
        action: "FIX_ARGS",
        hint: "先用 `thu learn hw --course <id>` 查看作业列表与 id。",
      });
    }
    const attachment = hw.attachment;
    if (!attachment?.downloadUrl) {
      throw new ThuError({
        code: "INVALID_ARGS",
        message: `作业「${hw.title}」没有可下载的附件。`,
        action: "FIX_ARGS",
        hint: "该作业没有教师附件（或附件是外部链接）。",
      });
    }
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    await fs.mkdir(params.outDir, { recursive: true });
    let resp: Response;
    try {
      resp = await this.helper.fetchWithSession(attachment.downloadUrl);
    } catch (err) {
      throw mapLearnError(err, "downloadHomeworkAttachment");
    }
    if (!resp.ok) {
      throw new ThuError({
        code: "UPSTREAM_TIMEOUT",
        message: `附件下载失败 HTTP ${resp.status}`,
        action: "RETRY_LATER",
        hint: "请稍后重试。",
      });
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    const dest = path.resolve(params.outDir, safeFileName(attachment.name));
    await fs.writeFile(dest, buf);
    return { path: dest, bytes: buf.length, name: attachment.name };
  }

  /** 讨论区列表（可按课程过滤）。 */
  async listDiscussions(params: {
    courseId?: string | undefined;
    semesterId?: string | undefined;
  }): Promise<NormalizedDiscussion[]> {
    const courses = await this.listCourses(params.semesterId);
    const targets = params.courseId ? courses.filter((c) => c.id === params.courseId) : courses;

    const perCourse = await Promise.all(
      targets.map(async (course) => {
        try {
          const list = await this.helper.getDiscussionList(course.id, CourseType.STUDENT);
          return list.map((d): NormalizedDiscussion => ({
            id: d.id,
            course_id: course.id,
            course_name: course.name,
            title: d.title,
            publisher: d.publisherName,
            published_at: new Date(d.publishTime).toISOString(),
            last_reply_by: d.lastReplierName,
            last_reply_at: new Date(d.lastReplyTime).toISOString(),
            reply_count: d.replyCount,
            visit_count: d.visitCount,
            url: d.url,
          }));
        } catch {
          return [];
        }
      }),
    );
    return perCourse
      .flat()
      .sort((a, b) => Date.parse(b.last_reply_at) - Date.parse(a.last_reply_at));
  }

  /** 问卷列表（含未提交的，Agent 最关心这个）。 */
  async listQuestionnaires(params: {
    courseId?: string | undefined;
    unsubmittedOnly?: boolean | undefined;
    semesterId?: string | undefined;
  }): Promise<NormalizedQuestionnaire[]> {
    const courses = await this.listCourses(params.semesterId);
    const targets = params.courseId ? courses.filter((c) => c.id === params.courseId) : courses;

    const perCourse = await Promise.all(
      targets.map(async (course) => {
        try {
          const list = await this.helper.getQuestionnaireList(course.id);
          return list.map((q): NormalizedQuestionnaire => ({
            id: q.id,
            course_id: course.id,
            course_name: course.name,
            title: q.title,
            type: q.type,
            start_at: new Date(q.startTime).toISOString(),
            end_at: new Date(q.endTime).toISOString(),
            submitted_at: q.submitTime ? new Date(q.submitTime).toISOString() : null,
            url: q.url,
          }));
        } catch {
          return [];
        }
      }),
    );

    let items = dedupeById(perCourse.flat());
    if (params.unsubmittedOnly) items = items.filter((q) => q.submitted_at === null);
    return items.sort((a, b) => Date.parse(a.end_at) - Date.parse(b.end_at));
  }

  async semesterList(): Promise<string[]> {
    try {
      return await this.helper.getSemesterIdList(CourseType.STUDENT);
    } catch (err) {
      throw mapLearnError(err, "semesters");
    }
  }
}

export { ContentType, CourseType };
