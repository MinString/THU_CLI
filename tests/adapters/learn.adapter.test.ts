import { describe, expect, it } from "vitest";
import {
  CourseType,
  daysUntil,
  htmlToPlainText,
  mapLearnError,
  LearnAdapter,
  safeFileName,
} from "../../src/core/adapters/learn.adapter.js";
import type { Learn2018Helper } from "thu-learn-lib";

/**
 * LearnAdapter 契约测试：用 mock helper 验证归一化与过滤逻辑，
 * 不打真实上游（离线可跑，避免风控）。
 */

function mockHelper(overrides: Partial<Record<string, unknown>> = {}): Learn2018Helper {
  const base = {
    getCurrentSemester: async () => ({ id: "2026-2027-1", name: "2026秋" }),
    getSemesterIdList: async () => ["2026-2027-1"],
    getCourseList: async () => [
      {
        id: "c1",
        name: "数学分析(1)",
        teacherName: "张友金",
        timeAndLocation: ["星期一第3节，二教401"],
      },
      { id: "c2", name: "写作与沟通", teacherName: "邓耿", timeAndLocation: [] },
    ],
    getHomeworkList: async (courseId: string) => {
      if (courseId === "c1") {
        return [
          {
            id: "h1",
            title: "作业1",
            deadline: new Date(Date.now() + 2 * 86400000),
            submitted: false,
            graded: false,
            grade: null,
            lateSubmissionDeadline: null,
          },
          {
            id: "h2",
            title: "作业0",
            deadline: new Date(Date.now() - 3 * 86400000),
            submitted: true,
            graded: true,
            grade: 95,
            lateSubmissionDeadline: null,
          },
        ];
      }
      return [
        {
          id: "h3",
          title: "二稿",
          deadline: new Date(Date.now() + 5 * 86400000),
          submitted: false,
          graded: false,
          grade: null,
          lateSubmissionDeadline: null,
        },
      ];
    },
    getFileList: async () => [
      {
        id: "f1",
        title: "week1.pptx",
        size: "7.0M",
        rawSize: 7900527,
        category: { id: "cat1", title: "week 1" },
        uploadTime: new Date("2026-11-17T15:47:00Z"),
        downloadUrl: "https://learn/x",
      },
    ],
    getNotificationList: async (courseId: string) => [
      {
        id: `n-${courseId}`,
        title: "通知",
        content: "# 内容",
        hasRead: courseId === "c2",
        publishTime: new Date("2026-11-19T10:00:00Z"),
        publisher: "老师",
      },
    ],
    fetchWithSession: async () => new Response(Buffer.alloc(10)),
  };
  return { ...base, ...overrides } as unknown as Learn2018Helper;
}

describe("LearnAdapter 归一化", () => {
  it("课程列表：timeAndLocation 拼成 time，取当前学期", async () => {
    const a = new LearnAdapter(mockHelper());
    const courses = await a.listCourses();
    expect(courses).toHaveLength(2);
    expect(courses[0]).toMatchObject({
      id: "c1",
      name: "数学分析(1)",
      teacher: "张友金",
      semester_id: "2026-2027-1",
      time: "星期一第3节，二教401",
    });
    expect(courses[1]?.time).toBeNull(); // 空数组 → null 而非空串
  });

  it("作业：按 deadline 升序，days_left 正负正确", async () => {
    const a = new LearnAdapter(mockHelper());
    const hw = await a.listHomework({});
    expect(hw.map((h) => h.title)).toEqual(["作业0", "作业1", "二稿"]);
    expect(hw[0]?.days_left).toBeLessThan(0); // 已过期
    expect(hw[0]?.graded).toBe(true);
    expect(hw[0]?.grade).toBe(95);
    expect(hw[1]?.days_left).toBeGreaterThanOrEqual(1);
  });

  it("作业：--unsubmitted 与 --due-within 过滤", async () => {
    const a = new LearnAdapter(mockHelper());
    const unsubmitted = await a.listHomework({ unsubmittedOnly: true });
    expect(unsubmitted.every((h) => !h.submitted)).toBe(true);
    expect(unsubmitted).toHaveLength(2);

    const soon = await a.listHomework({ dueWithinDays: 3 });
    expect(soon.map((h) => h.title)).toEqual(["作业1"]); // 3 天内且未过期
  });

  it("作业：--course 不存在 → INVALID_ARGS / exit 2", async () => {
    const a = new LearnAdapter(mockHelper());
    await expect(a.listHomework({ courseId: "nope" })).rejects.toMatchObject({
      code: "INVALID_ARGS",
      exitCode: 2,
    });
  });

  it("单课程上游失败不影响其它课程（降级空列表）", async () => {
    const a = new LearnAdapter(
      mockHelper({
        getHomeworkList: async (courseId: string) => {
          if (courseId === "c1") throw new Error("boom");
          return [
            {
              id: "h3",
              title: "二稿",
              deadline: new Date(Date.now() + 86400000),
              submitted: false,
              graded: false,
              grade: null,
              lateSubmissionDeadline: null,
            },
          ];
        },
      }),
    );
    const hw = await a.listHomework({});
    expect(hw.map((h) => h.id)).toEqual(["h3"]);
  });

  it("文件：rawSize→size_bytes，category.title→category，downloadUrl→downloadable", async () => {
    const a = new LearnAdapter(mockHelper());
    const files = await a.listFiles({ courseId: "c1" });
    expect(files[0]).toMatchObject({
      id: "f1",
      size: "7.0M",
      size_bytes: 7900527,
      category: "week 1",
      downloadable: true,
      uploaded_at: "2026-11-17T15:47:00.000Z",
    });
  });

  it("公告：unreadOnly 过滤 + 按发布时间倒序 + content→markdown", async () => {
    const a = new LearnAdapter(mockHelper());
    const unread = await a.listNotices({ unreadOnly: true });
    expect(unread).toHaveLength(1);
    expect(unread[0]?.course_name).toBe("数学分析(1)");
    expect(unread[0]?.markdown).toBe("# 内容");

    const all = await a.listNotices({});
    expect(all).toHaveLength(2);
  });

  it("下载：字节数与 rawSize 不符 → UPSTREAM_CHANGED（防截断）", async () => {
    const a = new LearnAdapter(
      mockHelper({ fetchWithSession: async () => new Response(Buffer.alloc(5)) }),
    );
    const dir = "/tmp/thu-cli-test-dl";
    await expect(
      a.downloadFile({ fileId: "f1", outDir: dir, courseId: "c1" }),
    ).rejects.toMatchObject({
      code: "UPSTREAM_CHANGED",
    });
  });
});

describe("mapLearnError", () => {
  it("NOT_LOGGED_IN → AUTH_EXPIRED / exit 3", () => {
    const err = new Error("x") as Error & { reason: string };
    err.reason = "not logged in or login timeout";
    expect(mapLearnError(err, "courses")).toMatchObject({
      code: "AUTH_EXPIRED",
      exitCode: 3,
    });
  });

  it("invalid response → UPSTREAM_CHANGED / exit 7", () => {
    const err = new Error("x") as Error & { reason: string };
    err.reason = "invalid response";
    expect(mapLearnError(err, "courses")).toMatchObject({
      code: "UPSTREAM_CHANGED",
      exitCode: 7,
    });
  });

  it("其它 → UPSTREAM_TIMEOUT 且 retryable", () => {
    const mapped = mapLearnError(new Error("socket hang up"), "courses");
    expect(mapped.code).toBe("UPSTREAM_TIMEOUT");
    expect(mapped.retryable).toBe(true);
  });

  it("ThuError 原样透传", () => {
    const original = mapLearnError(new Error("boom"), "x");
    expect(mapLearnError(original, "y")).toBe(original);
  });
});

describe("CourseType 常量", () => {
  it("学生视角为 STUDENT", () => {
    expect(CourseType.STUDENT).toBeDefined();
  });
});

describe("parseJxrlJsonp（教务课表 JSONP）", () => {
  const SAMPLE =
    'm([{"nq":"2026-09-14","kssj":"08:00","jssj":"09:35","nr":"高等线性代数(1)","dd":"二教401","fl":"上课"},' +
    '{"nq":"2026-09-15","kssj":"09:50","jssj":"11:25","nr":"英语听说交流（A）","dd":"六教6B210","fl":"上课"}])';

  it("解析 JSONP 为归一化条目", async () => {
    const { parseJxrlJsonp } = await import("../../src/core/adapters/info.adapter.js");
    const items = parseJxrlJsonp(SAMPLE);
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      date: "2026-09-14",
      start: "08:00",
      end: "09:35",
      title: "高等线性代数(1)",
      location: "二教401",
      category: "上课",
    });
  });

  it("空数组 / 非 JSONP / HTML 均降级为空", async () => {
    const { parseJxrlJsonp } = await import("../../src/core/adapters/info.adapter.js");
    expect(parseJxrlJsonp("m([])")).toEqual([]);
    expect(parseJxrlJsonp("<html>login</html>")).toEqual([]);
    expect(parseJxrlJsonp("")).toEqual([]);
  });

  it("缺字段的条目按空串兜底，不会崩", async () => {
    const { parseJxrlJsonp } = await import("../../src/core/adapters/info.adapter.js");
    const items = parseJxrlJsonp('m([{"nq":"2026-09-14"}])');
    expect(items[0]).toMatchObject({ date: "2026-09-14", title: "", location: "" });
  });
});

describe("safeFileName（下载文件名安全）", () => {
  it.each([
    ["ppt-week 1", "pptx", "ppt-week 1.pptx"],
    ["a.pptx", "pdf", "a.pptx"],
    ["", "pptx", "unnamed.pptx"],
    ["..", "pptx", "_.pptx"],
    [".", "pdf", "unnamed.pdf"],
    ["..\u0000", "pdf", "_.pdf"],
  ])("%s + %s → %s", (name, ext, expected) => {
    expect(safeFileName(name, ext)).toBe(expected);
  });

  it("路径穿越被消除（分隔符与连点被替换，无逃逸可能）", () => {
    const evil = ["../../etc/passwd", "a/b/c.pdf", "..\\..\\windows\\x", "../x", "/etc/passwd"];
    for (const name of evil) {
      const out = safeFileName(name, "pdf");
      expect(out).not.toContain("/");
      expect(out).not.toContain("\\");
      expect(out.includes("..")).toBe(false);
    }
    expect(safeFileName("a/b/c.pdf")).toBe("a_b_c.pdf"); // 正常路径分隔符替换后可读
  });

  it("结果绝不含路径分隔符或 ..  段", () => {
    for (const evil of ["../x", "..\\x", "/etc/passwd", "a\u0000b", "../../../tmp/x"]) {
      const out = safeFileName(evil, "pdf");
      expect(out).not.toContain("/");
      expect(out).not.toContain("\\");
      expect(out.includes("..")).toBe(false);
    }
  });

  it("控制字符被剔除", () => {
    expect(safeFileName("a\u0000b\u001fc.pdf", "")).toBe("abc.pdf");
  });
});

describe("daysUntil（自然日，非 24 小时块）", () => {
  const now = new Date(2026, 10, 21, 10, 0, 0); // 2026-11-21 10:00 本地

  it("今天截止 → 0（而不是被四舍五入成 1）", () => {
    const today2359 = new Date(2026, 10, 21, 23, 59, 0);
    expect(daysUntil(today2359.toISOString(), now)).toBe(0);
  });

  it("明天截止 → 1", () => {
    expect(daysUntil(new Date(2026, 10, 22, 9, 0, 0).toISOString(), now)).toBe(1);
  });

  it("昨天已过期 → -1", () => {
    expect(daysUntil(new Date(2026, 10, 20, 23, 59, 0).toISOString(), now)).toBe(-1);
  });

  it("跨月/跨年正确", () => {
    expect(daysUntil(new Date(2026, 11, 1, 0, 1, 0).toISOString(), now)).toBe(10);
    expect(daysUntil(new Date(2027, 0, 2, 0, 0, 0).toISOString(), now)).toBe(42);
  });

  it("23:59 截止不会被算多一天（旧实现的 bug）", () => {
    const late2359 = new Date(2026, 10, 25, 23, 59, 0);
    // 21→25 是 4 个自然日差，旧实现返回 5
    expect(daysUntil(late2359.toISOString(), now)).toBe(4);
  });

  it("非法日期 → null", () => {
    expect(daysUntil("not-a-date", now)).toBeNull();
  });
});

describe("讨论与问卷", () => {
  const helper = mockHelper({
    getDiscussionList: async (courseId: string) =>
      [
        {
          id: "d1",
          title: "第二章讨论",
          publisherName: "老师",
          publishTime: new Date("2026-11-20T08:00:00Z"),
          lastReplierName: "同学A",
          lastReplyTime: new Date("2026-11-20T12:00:00Z"),
          replyCount: 3,
          visitCount: 42,
          url: "https://learn/x",
        },
        {
          id: "d2",
          title: "更早的讨论",
          publisherName: "老师",
          publishTime: new Date("2026-11-10T08:00:00Z"),
          lastReplierName: "同学B",
          lastReplyTime: new Date("2026-11-11T12:00:00Z"),
          replyCount: 0,
          visitCount: 5,
          url: "https://learn/y",
        },
      ].filter((d) => (courseId === "c1" ? true : d.id === "d1")),
    getQuestionnaireList: async () => [
      {
        id: "q1",
        title: "期中反馈",
        type: "questionnaire",
        startTime: new Date("2026-11-15T00:00:00Z"),
        endTime: new Date("2026-11-30T00:00:00Z"),
        uploadTime: new Date("2026-11-14T00:00:00Z"),
        uploaderId: "t1",
        uploaderName: "老师",
        submitTime: undefined,
        isFavorite: false,
        url: "https://learn/q1",
      },
      {
        id: "q2",
        title: "已交的问卷",
        type: "questionnaire",
        startTime: new Date("2026-11-01T00:00:00Z"),
        endTime: new Date("2026-11-10T00:00:00Z"),
        uploadTime: new Date("2026-10-31T00:00:00Z"),
        uploaderId: "t1",
        uploaderName: "老师",
        submitTime: new Date("2026-11-05T00:00:00Z"),
        isFavorite: false,
        url: "https://learn/q2",
      },
    ],
  });

  it("讨论：按最后回复倒序，字段归一", async () => {
    const a = new LearnAdapter(helper);
    const items = await a.listDiscussions({});
    expect(items.length).toBeGreaterThan(0);
    expect((items[0]?.last_reply_at ?? "") >= (items[1]?.last_reply_at ?? "")).toBe(true);
    expect(items[0]).toMatchObject({
      course_name: "数学分析(1)",
      publisher: "老师",
      reply_count: 3,
      visit_count: 42,
    });
  });

  it("讨论：单课程过滤生效", async () => {
    const a = new LearnAdapter(helper);
    const only = await a.listDiscussions({ courseId: "c2" });
    expect(only.every((d) => d.course_id === "c2")).toBe(true);
  });

  it("问卷：未提交标记正确，按截止升序", async () => {
    const a = new LearnAdapter(helper);
    const items = await a.listQuestionnaires({});
    expect(items.find((q) => q.id === "q1")?.submitted_at).toBeNull();
    expect(items.find((q) => q.id === "q2")?.submitted_at).not.toBeNull();
    expect(Date.parse(items[0]!.end_at) <= Date.parse(items[1]!.end_at)).toBe(true);
  });

  it("问卷：--unsubmitted 只留未提交", async () => {
    const a = new LearnAdapter(helper);
    const items = await a.listQuestionnaires({ unsubmittedOnly: true });
    expect(items.every((q) => q.submitted_at === null)).toBe(true);
    expect(items).toHaveLength(1);
  });

  it("单课程上游失败降级为空数组（不拖垮整体）", async () => {
    const a = new LearnAdapter(
      mockHelper({
        getDiscussionList: async (courseId: string) => {
          if (courseId === "c1") throw new Error("boom");
          return [];
        },
      }),
    );
    await expect(a.listDiscussions({})).resolves.toEqual([]);
  });
});

describe("多课程合并去重（真实 bug：同一 id 会重复出现）", () => {
  const dupHelper = mockHelper({
    // 每门课都返回同一份作业/问卷（模拟跨课程共享条目）
    getHomeworkList: async () => [
      {
        id: "shared-hw",
        title: "统一提交作业",
        deadline: new Date(Date.now() + 2 * 86400000),
        submitted: false,
        graded: false,
        grade: null,
        lateSubmissionDeadline: null,
      },
    ],
    getNotificationList: async () => [
      {
        id: "shared-notice",
        title: "统一公告",
        content: "x",
        hasRead: false,
        publishTime: new Date("2026-11-20T00:00:00Z"),
        publisher: "教务",
      },
    ],
  });

  it("作业：同 id 只保留一条", async () => {
    const a = new LearnAdapter(dupHelper);
    const hw = await a.listHomework({});
    expect(hw).toHaveLength(1);
    expect(hw[0]?.id).toBe("shared-hw");
  });

  it("公告：同 id 只保留一条", async () => {
    const a = new LearnAdapter(dupHelper);
    const notices = await a.listNotices({});
    expect(notices).toHaveLength(1);
  });
});

describe("summarizeHomework（作业汇总）", () => {
  const mk = (over: Record<string, unknown> = {}) => ({
    id: "x",
    course_id: "c",
    course_name: "课",
    title: "t",
    deadline: new Date().toISOString(),
    submitted: false,
    graded: false,
    grade: null,
    late_deadline: null,
    days_left: 5,
    attachment: null,
    ...over,
  });

  const build = (items: unknown[]) =>
    new LearnAdapter(mockHelper()).summarizeHomework(items as never);

  it("分桶：逾期/今天/3天内/7天内（只算未提交）", () => {
    const s = build([
      mk({ id: "1", days_left: -3 }),
      mk({ id: "2", days_left: 0 }),
      mk({ id: "3", days_left: 2 }),
      mk({ id: "4", days_left: 6 }),
      mk({ id: "5", days_left: 30 }),
      mk({ id: "6", submitted: true, days_left: -1 }),
    ]);
    expect(s).toMatchObject({
      total: 6,
      submitted: 1,
      unsubmitted: 5,
      overdue: 1,
      due_today: 1,
      due_within_3d: 2,
      due_within_7d: 3,
    });
  });

  it("平均分：只统计有分数的，保留两位", () => {
    const s = build([
      mk({ id: "1", graded: true, grade: 90 }),
      mk({ id: "2", graded: true, grade: 85 }),
      mk({ id: "3", grade: null }),
    ]);
    expect(s.graded).toBe(2);
    expect(s.average_grade).toBe(87.5);
  });

  it("无成绩 → null（不是 NaN）", () => {
    expect(build([mk()]).average_grade).toBeNull();
  });

  it("urgent：3 天内未交、按紧迫排序、最多 5 条", () => {
    const s = build([
      mk({ id: "1", days_left: 3 }),
      mk({ id: "2", days_left: -1 }),
      mk({ id: "3", days_left: 1 }),
      mk({ id: "4", days_left: 9 }),
      mk({ id: "5", days_left: 2 }),
      mk({ id: "6", days_left: 0 }),
    ]);
    expect(s.urgent.length).toBeLessThanOrEqual(5);
    expect(s.urgent.every((u) => u.days_left !== null && u.days_left <= 3)).toBe(true);
    expect(s.urgent[0]?.days_left).toBe(-1);
  });

  it("空列表不崩", () => {
    const s = build([]);
    expect(s).toMatchObject({ total: 0, unsubmitted: 0, average_grade: null });
    expect(s.urgent).toEqual([]);
  });
});

describe("htmlToPlainText（公告正文清洗）", () => {
  it("剥离标签、保留文本", () => {
    expect(htmlToPlainText("<p>你好</p><span>世界</span>")).toBe("你好\n世界");
  });

  it("块级标签转换为换行", () => {
    expect(htmlToPlainText("<p>第一段</p><p>第二段</p>")).toBe("第一段\n第二段");
  });

  it("图片替换为可访问链接（Agent 可能需要下载）", () => {
    const out = htmlToPlainText('<p><img src="https://learn/x.png" height="10"></p>');
    expect(out).toContain("[图片] https://learn/x.png");
  });

  it("实体解码", () => {
    expect(htmlToPlainText("a&nbsp;b &amp; c &lt;d&gt; &quot;e&quot;")).toBe('a b & c <d> "e"');
  });

  it("列表项转成 - 前缀", () => {
    expect(htmlToPlainText("<ul><li>一</li><li>二</li></ul>")).toContain("- 一");
  });

  it("压缩多余空行与行尾空格", () => {
    expect(htmlToPlainText("<p>a</p>\n\n\n\n<p>b</p>")).toBe("a\n\nb");
  });

  it("纯文本原样返回", () => {
    expect(htmlToPlainText("就是文本")).toBe("就是文本");
  });
});

describe("downloadCourseFiles 的筛选逻辑", () => {
  // 上游真实字段名：fileType / downloadUrl（downloadable 由 downloadUrl 推导）
  const rawFiles = [
    { id: "f1", title: "a", fileType: "pptx", downloadUrl: "https://learn/x" },
    { id: "f2", title: "b", fileType: "pdf", downloadUrl: "https://learn/x" },
    { id: "f3", title: "c", fileType: "pptx", downloadUrl: "" },
    { id: "f4", title: "d", fileType: "pptx", downloadUrl: "https://learn/x" },
  ];

  function adapter(files = rawFiles) {
    return new LearnAdapter(
      mockHelper({
        getFileList: async () =>
          files.map((f) => ({
            ...f,
            size: "1K",
            rawSize: 1000,
            uploadTime: new Date(),
            category: undefined,
          })),
        fetchWithSession: async () => new Response(Buffer.alloc(1000)),
      }),
    );
  }

  it("listFiles 正确推导 downloadable（无 downloadUrl = 不可下载）", async () => {
    const files = await adapter().listFiles({ courseId: "c1" });
    expect(files.find((f) => f.id === "f3")?.downloadable).toBe(false);
    expect(files.find((f) => f.id === "f1")?.downloadable).toBe(true);
    expect(files.find((f) => f.id === "f1")?.file_type).toBe("pptx");
  });

  it("扩展名过滤大小写不敏感、可带点前缀", async () => {
    // 用 listFiles + 与批量下载相同口径的过滤逻辑断言
    const files = await adapter().listFiles({ courseId: "c1" });
    const exts = [".PPTX"].map((e) => e.toLowerCase().replace(/^\./, ""));
    const targets = files.filter(
      (f) => f.downloadable && exts.includes((f.file_type ?? "").toLowerCase()),
    );
    expect(targets.map((f) => f.id).sort()).toEqual(["f1", "f4"]);
  });

  it("file_type 缺失时不崩溃", async () => {
    const a = adapter([
      { id: "n1", title: "n", fileType: undefined as never, downloadUrl: "https://learn/x" },
    ]);
    const files = await a.listFiles({ courseId: "c1" });
    expect(files[0]?.file_type).toBeUndefined();
  });
});

describe("parseJieliStatus（捷利洗衣机状态串）", () => {
  it("工作中 + 剩余时间", async () => {
    const { parseJieliStatus } = await import("../../src/core/adapters/life.adapter.js");
    const r = parseJieliStatus("状态:运转 剩余时间:27分钟 更新时间:2026-11-21 22:33:05");
    expect(r).toMatchObject({
      status: "working",
      eta_minutes: 27,
      update_time: "2026-11-21 22:33:05",
    });
  });

  it("待机（无剩余时间）", async () => {
    const { parseJieliStatus } = await import("../../src/core/adapters/life.adapter.js");
    const r = parseJieliStatus("状态:待机 更新时间:2026-11-21 22:24:02");
    expect(r).toMatchObject({ status: "idle", eta_minutes: -1 });
  });

  it("未知状态串不崩溃", async () => {
    const { parseJieliStatus } = await import("../../src/core/adapters/life.adapter.js");
    expect(parseJieliStatus("").status).toBe("unknown");
    expect(parseJieliStatus("乱七八糟").status).toBe("unknown");
  });
});

describe("decryptCardResponse（校园卡 AES-ECB）", () => {
  it("密文太短返回 null", async () => {
    const { decryptCardResponse } = await import("../../src/core/adapters/life.adapter.js");
    expect(decryptCardResponse("abc")).toBeNull();
  });

  it("乱数据返回 null 不崩溃", async () => {
    const { decryptCardResponse } = await import("../../src/core/adapters/life.adapter.js");
    expect(decryptCardResponse("0123456789abcdef" + "!!!!not-base64!!!!")).toBeNull();
  });

  it("合法 AES-ECB 密文能解出 JSON", async () => {
    const crypto = await import("node:crypto");
    const { decryptCardResponse } = await import("../../src/core/adapters/life.adapter.js");
    const key = Buffer.from("0123456789abcdef");
    const payload = JSON.stringify({ success: true, resultData: { balance: 3941 } });
    const cipher = crypto.createCipheriv("aes-128-ecb", key, null);
    const encrypted = Buffer.concat([cipher.update(Buffer.from(payload)), cipher.final()]).toString(
      "base64",
    );
    // 服务端格式：key(16字符) + base64 密文
    const data = "0123456789abcdef" + encrypted;
    const out = decryptCardResponse(data) as { success: boolean; resultData: { balance: number } };
    expect(out.success).toBe(true);
    expect(out.resultData.balance).toBe(3941);
  });
});
