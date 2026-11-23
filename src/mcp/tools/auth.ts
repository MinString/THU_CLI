import { collectAuthStatus, type AuthStatus } from "../../core/auth/status.js";

/** 与 CLI `thu auth status` 语义一致。 */
export class LoginAdapter {
  status(): Promise<AuthStatus> {
    return collectAuthStatus();
  }
}
