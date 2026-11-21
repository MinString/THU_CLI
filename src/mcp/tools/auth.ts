import { loadSession } from "../../core/auth/session-store.js";
import { createLearnHelperFromSession } from "../../core/auth/helper-factory.js";

/** 与 CLI `thu auth status` 语义一致（但不读写文件之外的状态）。 */
export class LoginAdapter {
  async status(): Promise<{
    authenticated: boolean;
    username: string | null;
    updated_at: string | null;
    learn: "valid" | "expired" | "missing";
  }> {
    const session = await loadSession();
    if (!session) {
      return { authenticated: false, username: null, updated_at: null, learn: "missing" };
    }
    try {
      const { helper } = await createLearnHelperFromSession();
      await helper.getSemesterIdList();
      const u = session.username ?? null;
      const masked = u && u.length > 6 ? `${u.slice(0, 4)}***${u.slice(-2)}` : u;
      return {
        authenticated: true,
        username: masked,
        updated_at: session.updatedAt,
        learn: "valid",
      };
    } catch {
      return {
        authenticated: false,
        username: null,
        updated_at: session.updatedAt,
        learn: "expired",
      };
    }
  }
}
