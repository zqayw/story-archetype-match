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
├── codes.json      # 初始空码表（上传到 OSS）
├── admin.mjs       # 卖家本地命令行：发码 / 封禁 / 列表
└── DEPLOY.md       # 本手册
```

## 三、开通 OSS 并上传码表

1. 登录阿里云控制台，开通 **对象存储 OSS**。
2. **创建 Bucket**：
   - 地域建议与后面的 FC 函数**同一地域**（如华东 1 · 杭州）。
   - 读写权限选「私有」（码表不允许公开读）。
3. 进入 Bucket → **文件管理 → 上传文件**，把本目录 `codes.json` 上传到根目录（对象键保持 `codes.json`）。
4. 记下 Bucket 名称，后面函数环境变量要用。

## 四、创建 FC 函数并上传代码

1. 控制台开通 **函数计算 FC**，创建函数：
   - 运行环境选 **Node.js**（内置运行时，版本选当前 LTS）。
   - 触发方式先选「HTTP 触发器」（后面第五步再核对配置）。
2. **打包代码**（在本地 `server` 目录执行）：
   ```bash
   npm install --no-audit --no-fund
   ```
   把 `index.js`、`package.json`、`node_modules` 一起打成 zip（`codes.json` 不用打进函数包，它在 OSS 里）。
3. 在函数代码页选择「**上传代码包**」，上传这个 zip。
4. **配置环境变量**（函数配置 → 环境变量）：

   | 变量名 | 填写内容 |
   | --- | --- |
   | `OSS_REGION` | OSS 地域，如 `oss-cn-hangzhou` |
   | `OSS_BUCKET` | 上一步的 Bucket 名称 |
   | `OSS_KEY` | `codes.json`（可留空，默认即此值） |
   | `ADMIN_TOKEN` | 你自己设置的复杂管理员令牌，**不要告诉买家** |

5. **授权函数访问 OSS**：
   - 在函数的「权限」配置里绑定一个 RAM 角色；该角色需具备对该 Bucket 的读写权限。
   - 最省事的方式：新建角色并附加系统策略 `AliyunOSSFullAccess`；更严谨可自建自定义策略，只放行该 Bucket 的 `GetObject` / `PutObject`。
   - 函数代码通过 `context.credentials` 取该角色的临时凭证访问 OSS，**代码里不写 AccessKey**。
   - 如控制台界面与上述名称有出入，以阿里云 FC / RAM 官方文档当前界面为准。

## 五、配置 HTTP 触发器并拿到接口地址

1. 函数 → **触发器** → 添加 HTTP 触发器：
   - 认证方式：**无需认证**（校验接口公开只读；管理接口靠 `X-Admin-Token` 令牌保护）。
   - 允许公网访问：开启。
2. 创建后复制触发器公网地址，形如：
   `https://<http-trigger-id>.<region>.fcapp.run`
3. **自测校验接口**（浏览器或 curl）：
   - `https://<地址>/api/check?code=TEST0000` 应返回 `{"ok":false,"reason":"invalid"}`，说明接口连通、码表可读。
   - 管理接口不带令牌访问应返回 `401 unauthorized`。

## 六、前端接入后端

1. 打开前端 `index.html`，找到常量区：
   ```js
   const API_BASE = "";          // 填上一步的触发器公网地址
   const FALLBACK_CODE = "STORY2026";
   ```
2. 把 `API_BASE` 填成触发器地址，例如：
   ```js
   const API_BASE = "https://xxxx.cn-hangzhou.fcapp.run";
   ```
3. **正式售卖前**：确认后端校验生效后，清空或删除 `FALLBACK_CODE` 回退码（回退码仅用于未接后端时的本地演示，避免有人绕过后端用固定码进入）。
4. 前端专属链接格式：`https://你的静态页地址/?code=口令`。

### 静态页国内托管建议

- **首选**：把整个前端项目（`index.html` + `assets/`）上传到 OSS，用 OSS **静态网站托管** 功能发布，国内访问稳定；长图与页面同域加载。
- 也可使用其他国内静态托管/云托管。不建议正式售卖时依赖 GitHub Pages、Vercel、Netlify 等海外默认域名。

## 七、日常运营命令（卖家本地执行）

在 `server` 目录下，先配置连接（二选一）：

- 环境变量（推荐）：
  ```bash
  # Windows PowerShell
  $env:SAP_API_BASE="https://xxxx.cn-hangzhou.fcapp.run"
  $env:SAP_ADMIN_TOKEN="你的管理员令牌"
  ```
- 或直接改 `admin.mjs` 顶部的 `API_BASE`、`ADMIN_TOKEN` 常量。

常用操作：

```bash
# 发一个新口令（可附订单备注），输出口令与专属链接
node admin.mjs issue 订单备注

# 查看全部口令与状态
node admin.mjs list

# 封禁某个口令（泄露 / 退款 / 争议订单）
node admin.mjs ban ABCD2345
```

## 八、常见问题

- **接口超时 / 500**：先查函数环境变量 `OSS_REGION`、`OSS_BUCKET` 是否正确，RAM 角色是否已授权 OSS 读写，Bucket 里是否存在 `codes.json`。
- **管理接口返回 401**：`X-Admin-Token` 与函数 `ADMIN_TOKEN` 不一致，或令牌为空。
- **买家反馈口令无效**：用 `list` 查看该口令是否存在、是否已被封禁；注意口令不区分大小写。
- **冷启动稍慢**：低频调用时函数首次唤醒可能有几百毫秒延迟，属正常现象；后续调用会变快。
- **想恢复成纯静态固定码**：把前端 `API_BASE` 留空即可回退到演示固定码（不建议用于正式售卖）。
