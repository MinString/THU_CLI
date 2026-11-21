import { createLearnHelperFromSession } from "../../core/auth/helper-factory.js";
import { LearnAdapter } from "../../core/adapters/learn.adapter.js";

/** 与 CLI `thu learn *` 共享同一 adapter，保证行为一致。 */
export class LearnTools {
  private async withAdapter<T>(fn: (a: LearnAdapter) => Promise<T>): Promise<T> {
    const { helper } = await createLearnHelperFromSession();
    return fn(new LearnAdapter(helper));
  }

  async courses(params: { semester?: string | undefined }) {
    return this.withAdapter((a) => a.listCourses(params.semester));
  }

  async homework(params: {
    courseId?: string | undefined;
    unsubmittedOnly?: boolean | undefined;
    dueWithinDays?: number | undefined;
    limit?: number | undefined;
  }) {
    const items = await this.withAdapter((a) =>
      a.listHomework({
        courseId: params.courseId,
        unsubmittedOnly: params.unsubmittedOnly,
        dueWithinDays: params.dueWithinDays,
      }),
    );
    return params.limit === undefined ? items : items.slice(0, params.limit);
  }

  async notices(params: {
    courseId?: string | undefined;
    unreadOnly?: boolean | undefined;
    since?: string | undefined;
    limit?: number | undefined;
  }) {
    const items = await this.withAdapter((a) =>
      a.listNotices({
        courseId: params.courseId,
        unreadOnly: params.unreadOnly,
        since: params.since,
      }),
    );
    return params.limit === undefined ? items : items.slice(0, params.limit);
  }

  async discussions(params: { courseId?: string | undefined; limit?: number | undefined }) {
    const items = await this.withAdapter((a) => a.listDiscussions({ courseId: params.courseId }));
    return params.limit === undefined ? items : items.slice(0, params.limit);
  }

  async questionnaires(params: {
    courseId?: string | undefined;
    unsubmittedOnly?: boolean | undefined;
  }) {
    return this.withAdapter((a) =>
      a.listQuestionnaires({
        courseId: params.courseId,
        unsubmittedOnly: params.unsubmittedOnly,
      }),
    );
  }

  async files(params: { courseId: string }) {
    return this.withAdapter((a) => a.listFiles({ courseId: params.courseId }));
  }
}
