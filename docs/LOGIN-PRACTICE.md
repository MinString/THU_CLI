# 登录实践指引

## 三种登录方式（`thu auth login` 交互选择）

```bash
cd ~/THU/THU_CLI
thu auth login        # 或在仓库内 ./bin/thu auth login
```

```
选择登录方式:
  1) 学号密码登录
  2) 实名认证扫码登录（国家网络身份认证 APP）
  3) Passkey 无密码登录（本机已开启）
  q) 取消
```

| 方式     | 命令                       | 说明                                             |
| -------- | -------------------------- | ------------------------------------------------ |
| 账号密码 | `thu auth login`           | 首次登录；可能触发二次认证（见下）               |
| 实名扫码 | `thu auth login --qr`      | 「国家网络身份认证」APP 扫码；需先绑定过实名信息 |
| 无密码   | `thu auth login --passkey` | 本机 Passkey（WebAuthn，注册于密码/扫码登录后）  |

## 二次认证（密码登录时可能触发，全程终端完成）

```
检测到二次认证，请选择验证方式:
  1) 清华大学信息服务（企业微信）验证码
  2) 短信验证（138****1234）
  3) TOTP 动态验证码
  q) 放弃登录
```

选一种 → 收到验证码 → 终端输入 → 询问「信任此设备」→ 默认 Y（之后走 checkSingle 免密免 2FA）。
协议：`/b/doubleAuth/login`（FIND_APPROACHES / SEND_CODE / VERITY_CODE|VERITY_TOTP_CODE）+ `/b/doubleAuth/personal/saveFinger`。

## Passkey（无密码登录）

密码/扫码登录成功后会自动询问「是否在本机开启 Passkey」。

### 私钥保护（重要）

`passkey.json` **不含明文私钥**，落盘的是 AES-256-GCM 密文：

```json
{
  "v": 1,
  "alg": "aes-256-gcm",
  "source": "keyring",
  "iv": "...",
  "tag": "...",
  "ciphertext": "..."
}
```

- **主密钥不落盘**：存系统密钥环（Linux `secret-tool`/libsecret，macOS `security`）
- 密钥环不可用 → 降级 scrypt（N=2^15）口令派生；**绝不回落明文**
- AAD 绑定用途 + GCM 认证标签，文件被篡改会直接拒绝解密
- 查看/清理：`secret-tool search service thu-cli account passkey-master-key`

> 威胁模型：仅文件泄露（误备份、同步到云盘）不足以伪造登录 —— 还需要拿到系统密钥环里的主密钥。

协议：`/api/webauthn/login/options` → ES256 断言（计数器单调递增）→ `/api/webauthn/login/verify` → 提交登录表单（`i_pass` = SM2(用户名)）。

## 登录失败会退回上一层（不会直接退出）

| 失败                        | 回退到                               | 次数 |
| --------------------------- | ------------------------------------ | ---- |
| 密码/账号错误               | 重新输入账号密码（默认保留上次账号） | 3    |
| 验证码错误/过期             | 重新选择二次认证方式                 | 3    |
| 验证码阶段输入 `r`          | 重新发送验证码                       | 3    |
| 验证码阶段输入 `b`          | 换一种验证方式                       | —    |
| 扫码过期 / Passkey 不可用   | 回到登录方式选择                     | 3    |
| 网络/超时                   | 整轮重来                             | 2    |
| 用户 `q` / Ctrl+C、上游改版 | 立即退出                             | —    |

## 实名认证扫码协议

`/api/identity/identityVerification_for_login?mode=mode_Login&appId=…&seq=…` 取二维码内容
→ 终端渲染 ASCII 二维码 → 每 2s `POST /api/identity/check`
→ `object` 非 0 即回调 URL（可能是相对路径，按 id 域补全）→ 带 fingerPrint 走 checkSingle 漫游进 learn。

- 二维码实测**约 2 分 45 秒**就被服务端判为失效，出码后要尽快扫。
- 学号从 id 域的 `TSINGHUAUSERID` cookie 取得，所以扫码登录后同样会询问开启 Passkey。
- 已登录时再扫码：登录页会只返回免密页、没有扫码参数，所以扫码流程会去掉 id 域 cookie 重新申请。

## 验收状态

- `npm run verify`（typecheck / eslint / prettier / vitest）全绿，GitHub Actions CI 通过
- 真实环境已验证（截至 2026-11-25）：密码 + 二次认证、实名扫码、Passkey（计数器递增）三种方式均可登录；
  会话持久化、损坏会话文件不挡登录、已登录时再扫码
