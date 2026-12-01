# 一人一码后端 · 阿里云部署手册

> 本手册把「固定口令」升级为「一人一码、可封禁」：每笔订单生成一个专属口令，买家凭专属链接进入；口令泄露或退款时可在后台单独封禁。
>
> **方案**：阿里云函数计算 FC（Node.js）做校验接口 + OSS 对象存储存码表 JSON。前端静态页通过接口远程校验，不再把有效口令写死在页面里。

## 一、成本与前置须知

- **需要阿里云账号并完成实名认证**（个人实名即可）。
- **费用**：FC 每月有免费调用额度（百万次级调用、几十万 GB-秒执行时间），OSS 5GB 内存储与亿次级读写请求在免费额度内；本场景调用量很小，正常使用基本不产生费用，超出后按量计费。具体额度以阿里云当前定价页为准。
- **边界**：本方案实现「一人一码、可单独封禁」；未做「用后一次性失效」（如需可在后端再加）。管理令牌只保存在后端函数和卖家脚本里，**不会出现在前端页面**。
- **静态页托管提醒**：GitHub Pages / 海外托管在国内手机上可能打不开或很慢。正式售卖建议把前端静态页也放到国内可达的托管（见第六节）。

## 二、目录说明

```
server/
├── index.js        # FC 函数入口：校验 / 发码 / 封禁 / 列表
├── package.json    # 依赖（ali-oss）
├── codes.json      # 初始空码表（上传到 OSS，不打进函数包）
├── admin.mjs       # 卖家本地命令行：发码 / 封禁 / 列表
├── deploy.zip      # 已打好的函数代码包（含依赖，直接上传 FC）
└── DEPLOY.md       # 本手册
```

## 三、开通 OSS 并上传码表

1. 登录阿里云控制台，开通 **对象存储 OSS**。
2. **创建 Bucket**：
   - 地域建议与后面的 FC 函数**同一地域**（本次实例：华北 2 · 北京，地域代码 `oss-cn-beijing`）。
   - 读写权限选「私有」（码表不允许公开读）。
3. 进入 Bucket → **文件管理 → 上传文件**，把本目录 `codes.json` 上传到根目录（对象键保持 `codes.json`）。
4. 记下 Bucket 名称，后面函数环境变量要用。

> 本次已部署实例：Bucket `story-archetype-codes`（华北 2 · 北京，私有、本地冗余、标准存储）。

## 四、创建 FC 函数并上传代码

1. 控制台开通 **函数计算 FC**，地域选得和 OSS **同一地域**（本次：华北 2 · 北京）。
2. **创建函数**：
   - 创建方式选「Web 函数」/「事件函数」（内置运行时事件模型即可）。
   - 运行环境（运行时）选 **Node.js 18**（内置运行时）。
   - 触发器类型先选 **HTTP 触发器**（认证方式见第五步）。
   - 函数名自取；本次实例为 `story-archetype-access`。
3. **上传代码包**：本地已打好 `server/deploy.zip`（含 `index.js`、`package.json`、依赖 `node_modules`），在函数代码页选择「**上传代码包 / 上传 ZIP 包**」直接上传这个 zip 即可，无需自己执行 `npm install`。
   - 若以后改了后端代码，重新在 `server` 目录执行 `npm install` 后重新打包 zip 再上传。
4. **配置环境变量**（函数配置 → 环境变量）：

   | 变量名 | 填写内容 | 本次实例值 |
   | --- | --- | --- |
   | `OSS_REGION` | OSS 地域代码 | `oss-cn-beijing` |
   | `OSS_BUCKET` | 上一步的 Bucket 名称 | `story-archetype-codes` |
   | `OSS_KEY` | 码表对象键 | `codes.json` |
   | `ADMIN_TOKEN` | 复杂管理员令牌，**不要告诉买家**；明文仅保存在函数环境变量与本地 `local.env` | 见 `server/local.env`，勿提交 git |

5. **授权函数访问 OSS**（函数角色 / RAM 角色）：
   1. 打开 **RAM 控制台 → 角色 → 创建角色**；可信主体类型选「云服务」，信任主体选 **函数计算 / FC**。本次实例角色名 `StoryArchetypeFcRole`。
   2. 进入该角色 → **新增授权**，勾选系统策略 **`AliyunOSSFullAccess`** 并确认（更严谨可自建自定义策略，只放行该 Bucket 的 `GetObject` / `PutObject`）。
   3. 回到 **FC 控制台 → 函数详情 → 配置 → 权限**，函数角色选择刚创建的角色，保存并**部署**。
   - 函数代码通过 `context.credentials` 取该角色的临时凭证访问 OSS，**代码里不写 AccessKey**。
   - 如控制台界面与上述名称有出入，以阿里云 FC / RAM 官方文档当前界面为准。

## 五、配置 HTTP 触发器并拿到接口地址

1. 函数 → **触发器** → 添加 HTTP 触发器：
   - 认证方式：**无需认证**（校验接口公开只读；管理接口靠 `X-Admin-Token` 令牌保护）。
   - 允许公网访问：开启。
2. 创建后复制触发器公网地址，形如：
   `https://<http-trigger-id>.<region>.fcapp.run`
   - 本次实例公网地址：`https://story-ae-access-sbtelhrvls.cn-beijing.fcapp.run`
3. **自测校验接口**（浏览器或 curl）：
   - `https://<地址>/api/check?code=TEST0000` 应返回 `{"ok":false,"reason":"invalid"}`，说明接口连通、码表可读。
   - 管理接口不带令牌访问应返回 `401 unauthorized`。

## 五·补、弹性实例与成本（重要）

- **最小实例数设为 0**：函数 → 弹性配置 → 弹性策略，最小实例数保持 **0**。无请求时不占常驻资源、不计费；有人访问时弹性拉起，首次冷启动约几百毫秒~1 秒，之后正常。
- **不要把最小实例设为 ≥1**：常驻实例 7×24 运行，即使无请求内存也持续计费，会产生固定月费。
- **免费额度口径**：本账号已不是 FC/OSS 产品新用户，**领不到 3 个月试用包**（FC 每月 15 万 CU、OSS 20GB 试用均不可再领）。长期可用的固定免费额度：FC 每月 100 万次调用 + 40 万 GB-秒执行时间；OSS 标准存储 0~5GB 长期免费。
- **实际成本**：最小实例=0 后，低频售卖场景的 FC 用量落在固定免费额度内，长期每月约 0 元；OSS 用量约 17.6MB，长期 0 元。公网出流量极小，可忽略。最终以费用中心账单为准。

## 六、前端接入后端

1. 打开前端 `index.html`，找到常量区：
   ```js
   const API_BASE = "";          // 填触发器公网地址
   const FALLBACK_CODE = "STORY2026";
   ```
2. 把 `API_BASE` 填成触发器地址。本次已回填为：
   ```js
   const API_BASE = "https://story-ae-access-sbtelhrvls.cn-beijing.fcapp.run";
   const FALLBACK_CODE = "";
   ```
3. **正式售卖前**：确认后端校验生效后，清空或删除 `FALLBACK_CODE` 回退码（回退码仅用于未接后端时的本地演示，避免有人绕过后端用固定码进入）。本次已清空。
4. 前端专属链接格式：`https://你的静态页地址/?code=口令`。

### 静态页国内托管说明（重要，避免重复踩坑）

- **OSS 默认 Bucket 域名不能直接在线打开 HTML**：即便在 OSS 配好静态网站托管，访问默认域名（`…oss-cn-beijing.aliyuncs.com`）时，对象响应仍带 `Content-Disposition: attachment` 与 `x-oss-force-download: true`，浏览器会**强制下载 HTML 而不是内联渲染**；阿里云也不单独提供可解析的默认 `oss-website` 子域名。要在 OSS 上在线浏览网页，**必须绑定一个已完成 ICP 备案的自定义域名**（需购买域名 + 实名备案 1–3 周）。
- **本次正式入口采用豆包在线应用托管**（免备案、国内可访问、外部买家凭链接进入）：应用 `app_17k1jx68vas`，线上地址 `https://tcnbwyblwhdg.doubao.link/app/app_17k1jx68vas`，可见范围已设为外部可凭链接访问。后端 CORS 为 `Access-Control-Allow-Origin: *`，跨域直连不受限。
- 前端项目仍保留在 OSS 公开桶 `story-archetype-web` 作为备用/备份；若日后买了备案域名，可再把该域名 CNAME 到 OSS 桶走静态托管。
- 不建议正式售卖时依赖 GitHub Pages、Vercel、Netlify、Cloudflare 等海外默认域名（国内手机常被污染或打不开）。

### 后端新增的托管配置路由

- `POST /api/admin/setup-website`：受 `X-Admin-Token` 保护，复用函数角色凭证调用 OSS `putBucketWebsite`，为前端桶开通静态网站托管（默认首页 `index.html`、404 兜底 `index.html`）。前端桶名可用环境变量 `FRONT_BUCKET` 覆盖，默认 `story-archetype-web`。
- 卖家脚本对应命令：`node admin.mjs setup-site`（详见第七节）。

## 七、日常运营命令（卖家本地执行）

在 `server` 目录下配置连接（二选一；脚本启动时会自动读取同目录已被 `.gitignore` 排除的 `local.env`）：

- 环境变量（推荐）：
  ```bash
  # Windows PowerShell
  $env:SAP_API_BASE="https://story-ae-access-sbtelhrvls.cn-beijing.fcapp.run"
  $env:SAP_ADMIN_TOKEN="你的管理员令牌"
  ```
- 或把连接值写进 `server/local.env`（`SAP_API_BASE` / `SAP_ADMIN_TOKEN`），脚本自动加载；**该文件禁止提交 git、禁止外发买家**。

常用操作：

```bash
# 发一个新口令（可附订单备注），输出口令与专属链接
node admin.mjs issue 订单备注

# 查看全部口令与状态
node admin.mjs list

# 封禁某个口令（泄露 / 退款 / 争议订单）
node admin.mjs ban ABCD2345

# 为前端桶开通/更新 OSS 静态网站托管（默认首页、404 兜底均为 index.html）
node admin.mjs setup-site
```

### 网页卖家后台（可选，免敲命令）

除命令行外，还提供一个本机运行的网页后台：一键发码、批量备货、查码、封禁，并自动拼好专属链接和发货话术。

启动（在 `server` 目录）：

```bash
node admin-server.mjs
```

也可以直接双击同目录的 `启动卖家后台.bat`（会自动启动服务并打开浏览器）。

然后浏览器打开 `http://127.0.0.1:8788`（端口可用环境变量 `SAP_PORT` 修改）。

- 页面由本机代理 `admin-server.mjs` 托管；接口在服务端转发到 FC 并附加管理员令牌，**令牌不经过浏览器、不写进页面文件**。
- 首次打开在配置里填写前端测试地址（专属链接前缀），保存到本机浏览器即可。
- 批量出码可复制「口令,链接」清单或下载 CSV，导入第三方自动发货工具备货。
- 关闭运行窗口即停止后台服务；该页面仅限卖家本机使用，不要上传到公开网站。

> 为什么要走本机代理：FC 平台层会自动注入一套 CORS 头，与函数返回的头叠加后，浏览器直连会被跨域预检拦截（`Access-Control-Allow-Origin` 出现多值）。后台请求本机 `127.0.0.1` 属同源，不再触发跨域预检；命令行 `admin.mjs` 是服务端发起请求，不受此限制。

## 八、常见问题

- **接口超时 / 500**：先查函数环境变量 `OSS_REGION`、`OSS_BUCKET` 是否正确，RAM 角色是否已授权 OSS 读写，Bucket 里是否存在 `codes.json`。
- **管理接口返回 401**：`X-Admin-Token` 与函数 `ADMIN_TOKEN` 不一致，或令牌为空。
- **买家反馈口令无效**：用 `list` 查看该口令是否存在、是否已被封禁；注意口令不区分大小写。
- **冷启动稍慢**：低频调用时函数首次唤醒可能有几百毫秒延迟，属正常现象；后续调用会变快。
- **想恢复成纯静态固定码**：把前端 `API_BASE` 留空即可回退到演示固定码（不建议用于正式售卖）。

## 九、本次实现要点与排查记录

- **事件入参兼容**：FC 内置运行时传给 handler 的 `event` 可能是 JSON 字符串、Buffer 或对象，代码统一先解析成对象；方法取 `requestContext.http.method` / `httpMethod`，路径取 `rawPath` / `requestContext.http.path`。
- **OSS 写入必须传 Buffer**：`ali-oss` 的 `client.put(name, file)` 若第二参传 JSON 字符串，会被当作本地文件路径去 `stat`，报 `ENOENT`；需传 `Buffer.from(json, 'utf8')`，并带 `mime` 头。
- **本地浏览器直连后端报 `Failed to fetch` / CORS 多值拦截**：FC 平台层会叠加一套 CORS 头，浏览器直连预检会被拦；卖家后台已通过本机代理 `admin-server.mjs` 绕开（见第七节）。命令行 `admin.mjs` 为服务端请求，不受浏览器跨域限制。
- **码表清空**：正式售卖前把 OSS 根目录 `codes.json` 覆盖为 `{"codes": {}}`；临时自测码用完及时 `ban` 或清空表，避免留下有效口令。
- **静态托管开通走后端代理**：当前 RAM 用户没有单独 AccessKey，`setup-website` 路由复用 FC 函数已绑定的 `StoryArchetypeFcRole` 角色临时凭证（`context.credentials`）代调 OSS `putBucketWebsite`；代码里不写 AccessKey，也无需新建 RAM 用户。
- **OSS 默认域名强制下载**：默认 Bucket 域名访问 HTML 会带 `Content-Disposition: attachment`，浏览器下载不渲染；在线浏览必须绑已备案自定义域名。本次正式前端入口走豆包应用托管，OSS 桶仅作备用。
