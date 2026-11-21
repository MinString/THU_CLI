import { createLearnHelperFromSession } from "../../core/auth/helper-factory.js";
import { InfoAdapter } from "../../core/adapters/info.adapter.js";

export class InfoTools {
  private async withAdapter<T>(fn: (a: InfoAdapter) => Promise<T>): Promise<T> {
    const { helper } = await createLearnHelperFromSession();
    return fn(new InfoAdapter(helper));
  }

  async semester() {
    return this.withAdapter((a) => a.currentSemester());
  }

  async schedule() {
    return this.withAdapter((a) => a.schedule());
  }
}
