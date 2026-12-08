# 本地补丁说明（相对上游）

上游：https://github.com/Harry-Chen/thu-learn-lib
基线 commit：见 `.upstream-commit`

## 补丁内容：cookie jar 可注入（会话持久化必需）
1. `src/cookie.ts` — `CookieJar` 类型导出；`makeFetch(initialJar?)` 接受外部 jar，
   返回的 fetch 函数挂有 `.jar` 活引用。
2. `src/types.ts` — `HelperConfig` 新增 `cookieJar?: CookieJar`。
3. `src/index.ts` — 构造器接受 `cookieJar` 注入；新增 `getCookieJar()`。
   （构造器注释本来就说 "you can provide a CookieJar"，上游只是没实现。）
4. `tsdown.config.ts` — `exports: { devExports: true }` → `exports: true`
   （devExports 会把 package.json exports 指回 TS 源码，Node 无法运行）。

5. `src/types.ts` + `src/index.ts` — HelperConfig 新增 `twoFactorHandler?: (fetch) => Promise<string>`：
   遇到「二次认证」页面时调用（传入内部带 cookie 的 fetch），由外部完成验证码流程并返回
   最终跳转页 HTML（含 ticket 锚点），login 继续漫游。未提供时保持原 DOUBLE_AUTH 抛错。

6. `src/index.ts` — 新增 `getFetch()`：暴露内部带 cookie 的 fetch，供 CLI 侧的
   实名认证扫码 / Passkey 等带外认证流程复用同一会话。

7. `src/index.ts` — 抽出 `#finishIdLogin(resp)` 公共尾部（二次认证 hook → ticket → 漫游 → CSRF 探活），
   新增 `loginWithPasskey()`（i_pass 提交 SM2(用户名)，学校侧约定）与 `resumeLoginFromUrl()`（实名扫码回调收尾）。
8. `src/index.ts` — 新增 `fetchWithSession(url, init)` 暴露内部 cookie fetch（二维码/WebAuthn 需共享会话）；
   并 `export * from './urls'` 供外部取 `ID_LOGIN` 等入口 URL。

## 同步上游流程
```bash
git clone --depth 1 https://github.com/Harry-Chen/thu-learn-lib.git /tmp/tll
# 重新应用上述 8 处补丁，然后：
cd vendor/thu-learn-lib && npm install && npx tsdown
cd ../.. && rm -rf node_modules/thu-learn-lib && npm install && npm run verify
```

## 补丁 #8 / #9（2026-12-08）
- #8 loginWithPasskey：verify 后登录页若已是 checkSingle 表单（无 SM2 公钥），改走 checkSingle 而非报 invalid response。
- #9 finishIdLogin：学校把漫游路径 /b/j_spring_security_thauth_roaming_entry 改成 /f/…，旧路径 403。改为优先跟随页面锚点的 learn 链接，旧拼接仅作兜底。
