#!/usr/bin/env node
/**
 * 卖家管理脚本：发码 / 封禁 / 查看列表
 *
 * 用法（在 server 目录下）：
 *   node admin.mjs issue [订单备注]   生成并发放一个新口令
 *   node admin.mjs ban <口令>         封禁某个口令（泄露/退款时使用）
 *   node admin.mjs list              查看全部口令与状态
 *
 * 连接配置（二选一）：
 *   1) 环境变量（推荐，避免把令牌写进文件）：
 *        SAP_API_BASE   后端函数触发器公网地址，如 https://xxx.cn-hangzhou.fcapp.run
 *        SAP_ADMIN_TOKEN 与函数环境变量 ADMIN_TOKEN 一致的管理员令牌
 *   2) 直接在下面两个常量里填写。
 *
 * 说明：专属链接指向的是你的静态测试页（前端），后端只负责校验。
 *       发码后把「静态页地址/?code=口令」发给买家即可。
 */

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

/* 优先用环境变量；缺失时从同目录 local.env 读取（该文件已被 .gitignore 排除，勿提交） */
function loadLocalEnv(){
  const p = join(__dirname, 'local.env');
  if(!existsSync(p)) return;
  readFileSync(p, 'utf8').split(/\r?\n/).forEach(line=>{
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if(m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  });
}
loadLocalEnv();

const API_BASE = process.env.SAP_API_BASE || "";
const ADMIN_TOKEN = process.env.SAP_ADMIN_TOKEN || "";
/* 前端正式线上地址（不含结尾斜杠）；专属链接在此基础上拼 ?code=口令 */
const FRONT_URL = (process.env.SAP_FRONT_URL || "https://你的静态页地址").replace(/\/+$/, "");

function arg(i){ return process.argv[i] || ""; }

async function call(path, options = {}){
  const base = API_BASE.replace(/\/+$/, "");
  const resp = await fetch(base + path, {
    method: options.method || "GET",
    headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  let data = {};
  try{ data = await resp.json(); }catch(e){}
  if(!resp.ok || !data.ok){
    throw new Error((data && data.reason) || ("HTTP " + resp.status));
  }
  return data;
}

async function main(){
  if(!API_BASE || !ADMIN_TOKEN){
    console.error("请先配置 API_BASE 与 ADMIN_TOKEN（环境变量 SAP_API_BASE / SAP_ADMIN_TOKEN，或改脚本顶部常量）。");
    process.exit(1);
  }

  const cmd = arg(2);

  if(cmd === "issue"){
    const note = process.argv.slice(3).join(" ").trim();
    const data = await call("/api/admin/issue", { method: "POST", body: { note } });
    console.log("✅ 新口令：" + data.code);
    console.log("   发给买家的专属链接：");
    console.log("   " + FRONT_URL + "/?code=" + data.code);
  }else if(cmd === "ban"){
    const code = arg(3).toUpperCase();
    if(!code){ console.error("用法：node admin.mjs ban <口令>"); process.exit(1); }
    await call("/api/admin/ban", { method: "POST", body: { code } });
    console.log("✅ 已封禁：" + code);
  }else if(cmd === "list"){
    const data = await call("/api/admin/list");
    if(!data.list || !data.list.length){ console.log("（暂无口令）"); return; }
    data.list.forEach(e=>{
      const tag = e.status === "banned" ? "⛔ 已封禁" : "✅ 有效";
      console.log(`${tag}  ${e.code}${e.note ? "  备注：" + e.note : ""}`);
    });
  }else if(cmd === "setup-site"){
    const data = await call("/api/admin/setup-website", { method: "POST", body: {} });
    console.log("✅ 已开通静态网站托管：桶 " + data.bucket + "，首页 " + data.index + "，404 兜底 " + data.error);
  }else{
    console.log("可用命令：issue [备注] | ban <口令> | list | setup-site");
    process.exit(1);
  }
}

main().catch(e=>{ console.error("❌ 操作失败：" + e.message); process.exit(1); });
