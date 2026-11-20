import { NetAdapter } from "../../core/adapters/net.adapter.js";

export class NetTools {
  async status() {
    return new NetAdapter().status();
  }
}
