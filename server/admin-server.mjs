#!/usr/bin/env node
/**
 * 卖家后台本地代理（仅在卖家自己电脑运行）
 *
 * 作用：
 *   1. 在本机托管 admin-panel.html（卖家后台页面）；
 *   2. 把页面的 /api/* 请求服务端转发到阿里云 FC 后端，并在服务端附加管理员令牌。
 *
 * 为什么需要它：
 *   FC 平台层会自动注入一套 CORS 头，与函数返回的头叠加后，浏览器直连会被
 *   跨域拦截；走本机同源代理后，浏览器只访问 127.0.0.1，不再触发跨域预检，
 *   管理员令牌也不进入浏览器。
 *
 * 启动：
 *   node admin-server.mjs
 *   然后浏览器打开 http://127.0.0.1:8788  （端口可用 SAP_PORT 环境变量改）
 *
 * 配置读同目录 local.env（已被 .gitignore 排除，勿提交、勿外发）。
 */

import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadLocalEnv(){
  const p = join(__dirname, 'local.env');
  if(!existsSync(p)) return;
  readFileSync(p, 'utf8').split(/\r?\n/).forEach(line=>{
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if(m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  });
}
loadLocalEnv();

const API_BASE = (process.env.SAP_API_BASE || '').replace(/\/+$/, '');
const TOKEN = process.env.SAP_ADMIN_TOKEN || '';
const PORT = parseInt(process.env.SAP_PORT || '8788', 10);

if(!API_BASE || !TOKEN){
  console.error('❌ 缺少 SAP_API_BASE 或 SAP_ADMIN_TOKEN，请检查 server/local.env');
  process.exit(1);
}

const panelHtml = () => readFileSync(join(__dirname, 'admin-panel.html'));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');

  // 浏览器自动请求 favicon，直接静默返回 204
  if(url.pathname === '/favicon.ico'){
    res.writeHead(204);
    res.end();
    return;
  }

  // 后台页面
  if(url.pathname === '/' || url.pathname === '/admin-panel.html'){
    try{
      const body = panelHtml();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(body);
    }catch(e){
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok:false, reason:'panel_read_failed', message:String(e.message||e) }));
    }
    return;
  }

  // 接口转发
  if(url.pathname.startsWith('/api/')){
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', async () => {
      const body = Buffer.concat(chunks);
      const target = API_BASE + url.pathname + url.search;
      try{
        const upstream = await fetch(target, {
          method: req.method,
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': TOKEN },
          body: ['GET', 'HEAD'].includes(req.method) ? undefined : body
        });
        const text = await upstream.text();
        res.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(text);
      }catch(e){
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok:false, reason:'proxy_error', message:String(e.message||e) }));
      }
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ ok:false, reason:'not_found' }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('✅ 卖家后台已启动：http://127.0.0.1:' + PORT);
  console.log('   关闭此窗口即停止后台服务。');
});
