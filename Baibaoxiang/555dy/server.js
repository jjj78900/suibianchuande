'use strict';
/**
 * 555影库 · 本地/服务器版（零依赖 Node）
 * - 自动探测主域名，失败自动切换备用域名
 * - 服务端解析 + 去广告，只输出干净数据
 * - m3u8 直连播放，遇到 CDN 限制可走内置代理
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const dns = require('dns');
const net = require('net');
const { URL } = require('url');

const BH = require('./bh.js');

const VERSION = '1.1.0';
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');

/* ------------------------------ 配置 ------------------------------ */
const DEFAULT_CFG = {
  port: 3000,
  domains: ['555mov.vip', '555dy8.com', '555mov.cc', '555dy.tv'],
  publishPages: ['https://555dy.com/'],
  extraSections: [],
  proxyPlaylistByDefault: false,
  requestTimeout: 15000,
};
let CFG = Object.assign({}, DEFAULT_CFG);
try {
  const raw = fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8');
  CFG = Object.assign(CFG, JSON.parse(raw));
} catch (e) { /* 没有配置文件就用默认 */ }
const PORT = Number(process.env.PORT) || CFG.port || 3000;

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

/* ------------------------------ 日志 ------------------------------ */
function log(...a) {
  const t = new Date().toISOString().replace('T', ' ').slice(0, 19);
  console.log('[' + t + ']', ...a);
}

/* ------------------------------ 小工具 ------------------------------ */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function decodeHtml(s) {
  if (!s) return '';
  return String(s)
    .replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, g) => {
      if (g[0] === '#') {
        const code = g[1] === 'x' || g[1] === 'X' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
        return Number.isFinite(code) ? String.fromCharCode(code) : m;
      }
      return Object.prototype.hasOwnProperty.call(ENT, g) ? ENT[g] : m;
    });
}
function stripTags(s) {
  return decodeHtml(String(s || '').replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function attr(tag, name) {
  const m = tag.match(new RegExp(name + '\\s*=\\s*"([^"]*)"', 'i')) || tag.match(new RegExp(name + "\\s*=\\s*'([^']*)'", 'i'));
  return m ? decodeHtml(m[1]) : '';
}
function normPic(u, base) {
  if (!u) return '';
  if (u.charAt(0) === '/' && base) u = base + u;
  u = decodeHtml(String(u).trim().replace(/^\/\//, 'https://'));
  // 站方用百度图片代理转发封面，取里面的真实地址
  const m = u.match(/[?&]src=([^&]+)/);
  if (m && /baidu\.com/.test(u)) {
    const real = decodeURIComponent(m[1]);
    if (real) return 'https://' + real.replace(/^https?:\/\//, '');
  }
  return u;
}
function toInt(v, d) { const n = parseInt(v, 10); return Number.isFinite(n) ? n : (d || 0); }

/* ------------------------------ 上游请求 ------------------------------ */
function rawRequest(target, opts) {
  opts = opts || {};
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(target); } catch (e) { return reject(new Error('bad url')); }
    const mod = u.protocol === 'http:' ? http : https;
    const headers = Object.assign({
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/json,image/*,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Accept-Encoding': 'gzip, deflate, br',
      'Connection': 'keep-alive',
    }, opts.headers || {});
    const req = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || undefined,
      path: u.pathname + u.search,
      method: opts.method || 'GET',
      headers,
      timeout: opts.timeout || CFG.requestTimeout,
      rejectUnauthorized: false,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let body = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        try {
          if (enc === 'gzip') body = zlib.gunzipSync(body);
          else if (enc === 'deflate') body = zlib.inflateSync(body);
          else if (enc === 'br') body = zlib.brotliDecompressSync(body);
        } catch (e) { /* 忽略解压失败 */ }
        resolve({ status: res.statusCode, headers: res.headers, body });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
    req.end(opts.body || undefined);
  });
}
async function httpGet(target, opts) {
  opts = opts || {};
  let cur = target;
  for (let i = 0; i < 5; i++) {
    const r = await rawRequest(cur, opts);
    if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location) {
      cur = new URL(r.headers.location, cur).href;
      continue;
    }
    return r;
  }
  throw new Error('too many redirects');
}

// 上游并发闸门：对目标站礼貌一点，避免被临时封
let active = 0, lastAt = 0;
const waiters = [];
function gate() {
  return new Promise((resolve) => {
    const run = () => {
      const wait = Math.max(0, 120 - (Date.now() - lastAt));
      setTimeout(() => { lastAt = Date.now(); active++; resolve(); }, wait);
    };
    if (active < 3) run(); else waiters.push(run);
  });
}
function ungated() { active = Math.max(0, active - 1); const n = waiters.shift(); if (n) n(); }

/* ------------------------------ 域名管理 ------------------------------ */
const DM = {
  current: null,     // https://xxx
  name: '',
  exp: 0,
  lastGood: null,
  discovered: [],    // 自动发现的可用域名
  health: new Map(), // domain -> { ok, badUntil, ms, checkedAt }
  running: null,
};

function candidates() {
  const list = [];
  const push = (d) => {
    d = String(d || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
    if (!d || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return;
    if (!list.includes(d)) list.push(d);
  };
  (CFG.domains || []).forEach(push);
  DM.discovered.forEach(push);
  return list;
}

async function probe(domain, timeout) {
  const t0 = Date.now();
  const base = 'https://' + domain;
  try {
    await gate();
    const r = await httpGet(base + '/', { timeout: timeout || 9000 });
    ungated();
    const html = r.body.toString('utf8');
    const ok = r.status === 200 && html.length > 3000 && !/请先完成安全验证|Just a moment/.test(html) && (/555电影/.test(html) || /module-poster-item/.test(html) || /\/vodtype\//.test(html));
    DM.health.set(domain, { ok, ms: Date.now() - t0, checkedAt: Date.now(), badUntil: ok ? 0 : Date.now() + 120000 });
    return ok;
  } catch (e) {
    try { ungated(); } catch (x) {}
    DM.health.set(domain, { ok: false, ms: Date.now() - t0, checkedAt: Date.now(), badUntil: Date.now() + 120000, err: String(e.message || e) });
    return false;
  }
}

async function ensureDomain(force) {
  const now = Date.now();
  if (!force && DM.current && DM.exp > now) return DM.current;
  const list = candidates();
  for (const d of list) {
    const h = DM.health.get(d);
    if (!force && h && h.badUntil > now) continue;
    if (await probe(d)) {
      DM.current = 'https://' + d;
      DM.name = d;
      DM.lastGood = DM.current;
      DM.exp = now + 5 * 60 * 1000;
      log('上游域名可用:', d);
      return DM.current;
    }
  }
  if (DM.lastGood) {
    // 全都探测失败时，先用上次可用的再试一次（可能只是抖动）
    DM.current = DM.lastGood;
    DM.exp = now + 60 * 1000;
    return DM.current;
  }
  return null;
}

function markBad(base) {
  if (!base) return;
  const d = String(base).replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  DM.health.set(d, { ok: false, badUntil: Date.now() + 90 * 1000, checkedAt: Date.now() });
  if (DM.current === base) { DM.current = null; DM.exp = 0; }
}

// 从发布页 / 路由页里捞真实域名
async function resolveRouterPage(html, base) {
  try {
    const host = new URL(base).hostname;
    const enc = Buffer.from(host).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const r = await httpGet(base.replace(/\/$/, '') + '/publish-check.php/' + enc, { timeout: 9000 });
    const txt = r.body.toString('utf8');
    const j = JSON.parse(txt);
    if (j && j.domain) return String(j.domain).replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  } catch (e) {}
  const m = html && html.match(/["'](?:domain|url)["']\s*:\s*["']([a-z0-9.-]+\.[a-z]{2,})["']/i);
  return m ? m[1] : null;
}

async function discover() {
  if (DM.running) return DM.running;
  DM.running = (async () => {
    const found = new Set();
    for (const page of (CFG.publishPages || [])) {
      try {
        const r = await httpGet(page, { timeout: 12000 });
        const html = r.body.toString('utf8');
        const hosts = new Set();
        (html.match(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi) || []).forEach((u) => {
          hosts.add(u.replace(/^https?:\/\//, '').toLowerCase());
        });
        hosts.add(new URL(page).hostname);
        for (const h of hosts) {
          if (/baidu|qq\.com|weixin|meituan|cloudflare|cdnjs|google|github/.test(h)) continue;
          if (await probe(h, 8000)) { found.add(h); continue; }
          // 路由中转页 → 问它要真实域名
          try {
            const rr = await httpGet('https://' + h + '/', { timeout: 8000 });
            const bh = rr.body.toString('utf8');
            if (/publish-check\.php/.test(bh)) {
              const real = await resolveRouterPage(bh, 'https://' + h);
              if (real && await probe(real, 8000)) found.add(real);
            }
          } catch (e) {}
        }
      } catch (e) { /* 发布页打不开就算了 */ }
    }
    DM.discovered = Array.from(found);
    if (DM.discovered.length) log('自动发现可用域名:', DM.discovered.join(', '));
    return DM.discovered;
  })();
  try { return await DM.running; } finally { DM.running = null; }
}

/* 对上游取页面（带域名自动切换 + 重试） */
async function siteGet(p, opt) {
  opt = opt || {};
  const tries = opt.retry == null ? 2 : opt.retry;
  let lastErr = null;
  for (let i = 0; i <= tries; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 350 * i));
    const base = await ensureDomain(i > 0);
    if (!base) { lastErr = new Error('所有备用域名都连不上'); continue; }
    const target = /^https?:\/\//i.test(p) ? p : base + p;
    try {
      await gate();
      const r = await httpGet(target, { timeout: CFG.requestTimeout, headers: { Referer: base + '/' } });
      ungated();
      if (r.status >= 400) throw new Error('HTTP ' + r.status);
      const html = r.body.toString('utf8');
      if (html.length < 300) throw new Error('返回内容为空');
      if (/正在为您连接|publish-check\.php/.test(html)) throw new Error('域名中转页');
      if (/请先完成安全验证|人机验证|cf-browser-verification|Just a moment/.test(html)) throw new Error('上游要求安全验证');
      return { html, base };
    } catch (e) {
      try { ungated(); } catch (x) {}
      lastErr = e;
      markBad(base);
    }
  }
  throw lastErr || new Error('取数据失败');
}

/* ------------------------------ 解析 ------------------------------ */
function parseItems(html, base) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href="\/voddetail\/(\d+)\.html"[^>]*>/g;
  const marks = [];
  let m;
  while ((m = re.exec(html))) marks.push({ idx: m.index, end: re.lastIndex, id: m[1], tag: m[0] });
  for (let i = 0; i < marks.length; i++) {
    const it = marks[i];
    if (seen.has(it.id)) continue;
    const stop = i + 1 < marks.length ? marks[i + 1].idx : Math.min(html.length, it.end + 2000);
    const seg = html.slice(it.end, Math.min(stop, it.end + 2000));
    let name = attr(it.tag, 'title');
    if (!name) {
      const t = seg.match(/module-poster-item-title[^>]*>([\s\S]*?)<\/div>/) ||
                seg.match(/module-card-item-title[^>]*>([\s\S]*?)<\/div>/);
      if (t) name = stripTags(t[1]);
    }
    if (!name) {
      const t = seg.match(/alt="([^"]*)"/);
      if (t) name = decodeHtml(t[1]);
    }
    name = stripTags(name || '');
    if (!name) continue;
    seen.add(it.id);
    const pic = (seg.match(/data-original="([^"]+)"/) || seg.match(/data-src="([^"]+)"/) ||
                 seg.match(/src="(https?:\/\/[^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/i) || [])[1] || '';
    const note = stripTags((seg.match(/module-item-note[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '');
    const score = ((seg.match(/豆瓣[:：]\s*([\d.]+)/) || [])[1] || '').trim();
    const cls = stripTags((seg.match(/module-card-item-class[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '');
    out.push({ id: it.id, name, pic: normPic(pic, base), note, score, type: cls });
  }
  return out;
}

function parseFilters(html) {
  const groups = [];
  const re = /<div class="module-item-title">([\s\S]*?)<\/div>\s*<div class="module-item-box">([\s\S]*?)<\/div>/g;
  let m;
  while ((m = re.exec(html))) {
    const title = stripTags(m[1].replace(/<i[\s\S]*?<\/i>/g, ''));
    const box = m[2];
    const opts = [];
    const ore = /<a\s+([^>]*)>([\s\S]*?)<\/a>/g;
    let o;
    while ((o = ore.exec(box))) {
      const tag = o[1];
      const href = attr(tag, 'href');
      if (!href) continue;
      const label = stripTags(o[2]) || attr(tag, 'title');
      if (!label) continue;
      opts.push({ t: label, h: href, a: /class="[^"]*\bactive\b/.test(tag) ? 1 : 0 });
    }
    if (opts.length) groups.push({ name: title, opts });
  }
  return groups;
}

function parsePager(html) {
  const curM = html.match(/<span class="page-link page-current[^"]*"[^>]*>(\d+)<\/span>/) ||
               html.match(/class="page-link page-current[^"]*"[^>]*>(\d+)/);
  const nums = Array.from(html.matchAll(/class="page-link page-number[^"]*"[^>]*href="([^"]+)"[^>]*>(\d+)</g))
    .map((x) => ({ h: x[1], n: toInt(x[2]) }));
  let last = 0, lastHref = '';
  for (const x of nums) if (x.n > last) { last = x.n; lastHref = x.h; }
  const tailM = html.match(/<a\s+href="([^"]+)"[^>]*class="page-link page-next"[^>]*title="尾页"|class="page-link page-next"[^>]*title="尾页"[^>]*href="([^"]+)"/);
  if (tailM) { const h = tailM[1] || tailM[2]; const mm = h && h.match(/(\d+)---\.html/); if (mm) { last = Math.max(last, toInt(mm[1])); lastHref = h; } }
  const nextM = html.match(/<a\s+href="([^"]+)"[^>]*class="page-link page-next"[^>]*title="下一页"/) ||
                html.match(/class="page-link page-next"[^>]*title="下一页"[^>]*href="([^"]+)"/);
  return { cur: curM ? toInt(curM[1], 1) : 1, last: last || 0, next: nextM ? nextM[1] : '', lastHref };
}

function parseHome(html, base) {
  const banners = [];
  const parts = html.split('class="swiper-slide"');
  for (let i = 1; i < parts.length; i++) {
    const seg = parts[i].slice(0, 4000);
    const id = (seg.match(/\/voddetail\/(\d+)\.html/) || [])[1];
    if (!id) continue;
    const pic = (seg.match(/data-bg="([^"]+)"/) || [])[1] || '';
    const title = stripTags((seg.match(/v-title[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '');
    const ps = Array.from(seg.matchAll(/<p>([\s\S]*?)<\/p>/g)).map((x) => stripTags(x[1]));
    banners.push({ id, name: title, pic: normPic(pic, base), note: ps[0] || '', desc: (ps[1] || '').slice(0, 140) });
    if (banners.length >= 8) break;
  }
  const sections = [];
  const blocks = html.split(/<section class="module/);
  for (let i = 1; i < blocks.length; i++) {
    const seg = blocks[i];
    const tm = seg.match(/class="module-title"[^>]*>\s*<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/) ||
               seg.match(/class="module-title"[^>]*>([\s\S]*?)<\/h2>/);
    const items = parseItems(seg, base);
    if (!items.length) continue;
    const title = stripTags(tm ? (tm[2] || tm[1]) : '') || '推荐';
    const href = tm && tm[1] && tm[1].indexOf('/') === 0 ? tm[1] : '';
    sections.push({ title, href, items: items.slice(0, 18) });
  }
  return { banners, sections };
}

function parseList(html, base) {
  const titleM = html.match(/<title>([\s\S]*?)<\/title>/);
  const headM = html.match(/module-heading-tab-link[^>]*>([\s\S]*?)<\/a>/);
  const items = parseItems(html, base);
  return {
    title: stripTags((headM && headM[1]) || (titleM && titleM[1]) || ''),
    items,
    filters: parseFilters(html),
    page: parsePager(html),
  };
}

function parseDetail(html, id, base) {
  const out = { id, name: '', pic: '', year: '', area: '', classes: [], info: {}, desc: '', sources: [], related: [] };
  out.name = stripTags((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '');
  const poster = (html.match(/<div class="module-info-poster">([\s\S]{0,4000}?)<\/div>\s*<\/div>/) || [])[1] || '';
  out.pic = normPic((poster.match(/data-original="([^"]+)"/) || poster.match(/src="([^"]+)"/) || [])[1] || '', base);
  if (!out.pic) {
    const ic = html.match(/module-info-poster[\s\S]{0,1500}?data-original="([^"]+)"/);
    if (ic) out.pic = normPic(ic[1], base);
  }

  // 标签：年份 / 地区 / 类型
  const tagLinks = [];
  const tre = /<div class="module-info-tag-link">([\s\S]*?)<\/div>/g;
  let tm;
  while ((tm = tre.exec(html))) tagLinks.push(tm[1]);
  if (tagLinks[0]) out.year = stripTags(tagLinks[0]);
  if (tagLinks[1]) out.area = stripTags(tagLinks[1]);
  if (tagLinks[2]) {
    out.classes = Array.from(tagLinks[2].matchAll(/<a[^>]*>([\s\S]*?)<\/a>/g)).map((x) => stripTags(x[1])).filter(Boolean);
    const th = tagLinks[2].match(/href="(\/vodshow\/\d+-[^"]*)"/);
    if (th) out.tagHref = th[1];
  }
  if (!out.tagHref) {
    const th2 = html.match(/<div class="module-info-tag">[\s\S]{0,2000}?href="(\/vodshow\/\d+-[^"]*)"/);
    if (th2) out.tagHref = th2[1];
  }

  // 导演/编剧/主演/上映/更新/集数/豆瓣
  const ire = /<span class="module-info-item-title">([\s\S]*?)<\/span>\s*<div class="module-info-item-content">([\s\S]*?)<\/div>/g;
  let im;
  while ((im = ire.exec(html))) {
    const k = stripTags(im[1]).replace(/[:：]/g, '');
    const v = stripTags(im[2].replace(/<span class="slash">[\s\S]*?<\/span>/g, ' ')).replace(/\s*\/\s*$/, '').replace(/\s*\/\s*/g, '、');
    if (k && v) out.info[k] = v;
  }

  const dM = html.match(/module-info-introduction-content[^>]*>([\s\S]*?)<\/div>/);
  out.desc = dM ? stripTags(dM[1]) : '';

  // 播放源 + 选集
  const names = Array.from(html.matchAll(/<div class="module-tab-item[^"]*"[^>]*data-dropdown-value="([^"]*)"/g)).map((x) => decodeHtml(x[1]));
  const blocks = html.split('<div class="module-play-list">').slice(1);
  blocks.forEach((blk, i) => {
    const eps = [];
    const ere = /<a\s+[^>]*href="\/vodplay\/(\d+)-(\d+)-(\d+)\.html"[^>]*>([\s\S]*?)<\/a>/g;
    let em;
    while ((em = ere.exec(blk))) {
      eps.push({ name: stripTags(em[4]).replace(/^播放/, '') || ('第' + em[3] + '集'), h: '/vodplay/' + em[1] + '-' + em[2] + '-' + em[3] + '.html', sid: toInt(em[2]), eid: toInt(em[3]) });
    }
    if (!eps.length) return;
    const sid = eps[0].sid;
    out.sources.push({ name: names[i] || ('线路' + (i + 1)), sid, count: eps.length, eps });
  });
  if (!out.sources.length) {
    // 兜底：直接从页面里捞所有播放链接
    const eps = [];
    const ere = /<a\s+[^>]*href="\/vodplay\/(\d+)-(\d+)-(\d+)\.html"[^>]*>([\s\S]*?)<\/a>/g;
    let em;
    while ((em = ere.exec(html))) eps.push({ name: stripTags(em[4]) || ('第' + em[3] + '集'), h: '/vodplay/' + em[1] + '-' + em[2] + '-' + em[3] + '.html', sid: toInt(em[2]), eid: toInt(em[3]) });
    if (eps.length) out.sources.push({ name: '默认线路', sid: eps[0].sid, count: eps.length, eps });
  }

  out.related = parseItems(html, base).filter((x) => x.id !== String(id)).slice(0, 12);
  if (!out.info['集数']) {
    const rem = Array.from(html.matchAll(/module-item-note[^>]*>([\s\S]*?)<\/div>/g)).map((x) => stripTags(x[1]));
    if (rem.length) out.info['备注'] = rem[0];
  }
  return out;
}

function parsePlay(html) {
  const out = { url: '', next: '', prev: '', encrypt: 0, flag: '', name: '', from: '' };
  const m = html.match(/var\s+player_aaaa\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/);
  if (m) {
    try {
      const j = JSON.parse(m[1]);
      out.url = j.url || '';
      out.next = j.link_next || '';
      out.prev = j.link_pre || '';
      out.encrypt = toInt(j.encrypt, 0);
      out.flag = j.flag || '';
      out.from = j.from || '';
      out.name = (j.vod_data && j.vod_data.vod_name) || '';
    } catch (e) { /* 解析失败走兜底 */ }
  }
  if (!out.url) {
    const z = html.match(/https?:\/\/[^"'\s\\]+?\.(?:m3u8|mp4)[^"'\s\\]*/);
    if (z) out.url = z[0];
  }
  if (out.url) out.url = decodeHtml(out.url).replace(/\\\//g, '/');
  const nxt = html.match(/<a[^>]*href="(\/vodplay\/[0-9-]+\.html)"[^>]*>\s*下一集/);
  if (!out.next && nxt) out.next = nxt[1];
  return out;
}

/* ------------------------------ 缓存 ------------------------------ */
const cache = new Map();
function cacheGet(k) {
  const e = cache.get(k);
  if (!e) return null;
  if (e.exp < Date.now()) { cache.delete(k); return null; }
  return e.v;
}
function cacheSet(k, v, ttl) {
  if (cache.size > 400) {
    const drop = Array.from(cache.keys()).slice(0, 120);
    drop.forEach((x) => cache.delete(x));
  }
  cache.set(k, { v, exp: Date.now() + ttl, hard: Date.now() + ttl + 6 * 3600 * 1000 });
  return v;
}
// 上游抽风时用旧数据兜底，界面不至于空白
function cacheStale(k) {
  const e = cache.get(k);
  if (e && e.hard > Date.now()) return e.v;
  return null;
}
// 同一路径的并发请求只打一次上游
const inflight = new Map();
function once(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const pr = Promise.resolve().then(fn).finally(() => inflight.delete(key));
  inflight.set(key, pr);
  return pr;
}

/* ------------------------------ 安全 ------------------------------ */
const SAFE_PREFIX = /^\/(vodshow|voddetail|vodplay|vodsearch|vodtype|label|type|topic|index\.php|search)/;

function cleanPath(p) {
  if (!p) return null;
  p = String(p).trim();
  if (/^https?:\/\//i.test(p)) {
    try { const u = new URL(p); p = u.pathname + (u.search || ''); } catch (e) { return null; }
  }
  if (!p.startsWith('/') || p.startsWith('//')) return null;
  if (/[\s<>"'\\]/.test(p)) return null;
  if (!SAFE_PREFIX.test(p)) return null;
  return p;
}

const PRIVATE = [/^localhost$/i, /^127\./, /^10\./, /^192\.168\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^0\./, /^::1$/, /^\[?::1\]?$/];
function isPrivateHost(h) {
  if (!h) return true;
  if (PRIVATE.some((r) => r.test(h))) return true;
  if (net.isIP(h) && net.isIP(h) === 4) {
    const p = h.split('.').map(Number);
    if (p[0] === 10 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || p[0] === 127) return true;
  }
  return false;
}
async function assertPublicUrl(u) {
  let parsed;
  try { parsed = new URL(u); } catch (e) { return false; }
  if (!/^https?:$/.test(parsed.protocol)) return false;
  const host = parsed.hostname;
  if (isPrivateHost(host)) return false;
  if (!net.isIP(host)) {
    try {
      const addrs = await dns.promises.lookup(host, { all: true });
      if (addrs.some((a) => isPrivateHost(a.address))) return false;
    } catch (e) { return false; }
  }
  return true;
}

/* ------------------------------ 图片代理 ------------------------------ */
const imgCache = new Map();
let imgBytes = 0;
const IMG_MAX = 96 * 1024 * 1024;

function sniffImage(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xFF && b[1] === 0xD8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
  if (b.slice(0, 3).toString('latin1') === 'GIF') return 'image/gif';
  if (b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b.slice(4, 8).toString('latin1') === 'ftyp' && /avi[fs]/.test(b.slice(8, 12).toString('latin1'))) return 'image/avif';
  if (b.slice(0, 4).toString('latin1') === 'BM') return 'image/bmp';
  /* SVG 之类文本图 */
  const head = b.slice(0, 300).toString('utf8').trim();
  if (head.charAt(0) === '<' && /<svg[\s>]/i.test(head)) return 'image/svg+xml';
  return null;
}

async function proxyImage(u, res) {
  if (!u) return notFound(res);
  u = decodeHtml(String(u));
  if (!/^https?:\/\//i.test(u)) return notFound(res);
  const key = u;
  const hit = imgCache.get(key);
  if (hit && hit.exp > Date.now()) {
    res.writeHead(200, { 'Content-Type': hit.type, 'Cache-Control': 'public, max-age=604800', 'Content-Length': hit.body.length });
    return res.end(hit.body);
  }
  if (!(await assertPublicUrl(u))) return notFound(res);
  const ref = DM.current ? DM.current + '/' : 'https://' + (DM.name || '555mov.vip') + '/';
  const tries = [
    { Referer: ref, Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
    { Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
  ];
  for (let i = 0; i < tries.length; i++) {
    try {
      const r = await httpGet(u, { timeout: i === 0 ? 12000 : 15000, headers: tries[i] });
      if (r.status !== 200 || !r.body.length) { if (i === 0) continue; break; }
      const type = sniffImage(r.body);
      /* 不是图片（站点有时把封面放进加密容器或返回 HTML），直接 404，让前端立刻出兜底图，别白等 */
      if (!type) { if (i === 0) continue; break; }
      const entry = { type, body: r.body, exp: Date.now() + 7 * 86400000 };
      imgCache.set(key, entry);
      imgBytes += r.body.length;
      while (imgBytes > IMG_MAX && imgCache.size > 1) {
        const k = imgCache.keys().next().value;
        imgBytes -= imgCache.get(k).body.length;
        imgCache.delete(k);
      }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=604800', 'Content-Length': r.body.length });
      return res.end(r.body);
    } catch (e) { /* 换下一组头再试 */ }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=600' });
  return res.end('no image');
}

/* ------------------------------ 播放清单代理 ------------------------------ */
async function proxyPlaylist(u, res) {
  if (!u) return notFound(res);
  u = decodeHtml(String(u));
  if (!/^https?:\/\//i.test(u)) return notFound(res);
  if (!(await assertPublicUrl(u))) return notFound(res);
  try {
    const r = await httpGet(u, { timeout: 20000, headers: { Referer: DM.current ? DM.current + '/' : undefined, Accept: '*/*' } });
    if (r.status !== 200) return jsonOut(res, r.status, { ok: false, msg: '上游 ' + r.status });
    const ctype = String(r.headers['content-type'] || '');
    const isPlaylist = /mpegurl/i.test(ctype) || /\.m3u8(\?|$)/i.test(u);
    if (!isPlaylist) {
      // 分片或密钥：原样透传
      res.writeHead(200, { 'Content-Type': ctype || 'application/octet-stream', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=3600' });
      return res.end(r.body);
    }
    const base = new URL(u);
    const wrap = (abs) => '/api/hls?u=' + encodeURIComponent(abs);
    const lines = r.body.toString('utf8').split(/\r?\n/).map((line) => {
      if (!line.trim()) return line;
      if (line[0] === '#') {
        return line.replace(/URI="([^"]+)"/g, (m0, uri) => 'URI="' + wrap(new URL(uri, base).href) + '"');
      }
      try { return wrap(new URL(line.trim(), base).href); } catch (e) { return line; }
    });
    const body = Buffer.from(lines.join('\n'), 'utf8');
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'Content-Length': body.length });
    return res.end(body);
  } catch (e) {
    return jsonOut(res, 502, { ok: false, msg: '代理失败' });
  }
}

/* ------------------------------ HTTP 输出 ------------------------------ */
function jsonOut(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': body.length });
  res.end(body);
}
function notFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('not found');
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};
function serveStatic(p, res) {
  let rel = decodeURIComponent(p.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) return notFound(res);
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return notFound(res);
    const ext = path.extname(file).toLowerCase();
    const head = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400',
    };
    res.writeHead(200, head);
    fs.createReadStream(file).pipe(res);
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 256 * 1024) { req.destroy(); } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
}
function saveConfig() {
  try {
    fs.writeFileSync(path.join(ROOT, 'config.json'), JSON.stringify(CFG, null, 2), 'utf8');
    return true;
  } catch (e) { return false; }
}

/* ------------------------------ 路由 ------------------------------ */
const NAV = [
  { key: 'movie', name: '电影', path: '/vodshow/1-----------.html' },
  { key: 'tv', name: '连续剧', path: '/vodshow/2-----------.html' },
  { key: 'variety', name: '综艺纪录', path: '/vodshow/3-----------.html' },
  { key: 'anime', name: '动漫', path: '/vodshow/4-----------.html' },
  { key: 'short', name: '短剧', path: '/vodshow/126-----------.html' },
  { key: 'welfare', name: '福利库', path: '/vodshow/124-----------.html' },
  { key: 'trailer', name: '预告片', path: '/vodshow/71-----------.html' },
  { key: 'live', name: '电视直播', path: '/vodshow/112-----------.html' },
];
const EXTRA = [
  { key: 'label-netflix', name: 'Netflix专区', path: '/label/netflix.html' },
  { key: 'label-week', name: '追剧周表', path: '/label/week.html' },
  { key: 'label-new', name: '今日更新', path: '/label/new.html' },
  { key: 'label-topic', name: '专题合集', path: '/label/topic.html' },
  { key: 'label-hot', name: '排行榜', path: '/label/hot.html' },
];

/* ------------------------------ 午夜蓝光（笔盒）接口 ------------------------------ */
async function handleBh(req, res, u, q) {
  const p = u.pathname;
  const page = Math.max(1, parseInt(q.get('page') || '1', 10) || 1);
  const cached = async (key, ttl, fn) => {
    const hit = cacheGet(key);
    if (hit) return jsonOut(res, 200, Object.assign({ ok: true, cached: true }, hit));
    const fresh = await once('bh-run:' + key, () => fn()).then((v) => cacheSet(key, v, ttl));
    return jsonOut(res, 200, Object.assign({ ok: true }, fresh));
  };
  try {
    if (p === '/api/bh/status') {
      const st = await BH.status();
      return jsonOut(res, 200, Object.assign({ ok: true, version: VERSION }, st));
    }
    if (p === '/api/bh/home') {
      return await cached('bh:home', 3 * 60 * 1000, () => BH.getHome());
    }
    if (p === '/api/bh/list') {
      const sort = q.get('sort') || '';
      if (sort === 'rec') return await cached('bh:rec', 5 * 60 * 1000, () => BH.getRecommend());
      return await cached('bh:list:' + sort + ':' + page, 2 * 60 * 1000, () => BH.getList(page, sort));
    }
    if (p === '/api/bh/search') {
      const kw = (q.get('q') || '').trim();
      if (!kw) return jsonOut(res, 200, { ok: true, items: [], page: 1, total: 0, totalPages: 1 });
      return await cached('bh:search:' + kw + ':' + page, 3 * 60 * 1000, () => BH.getSearch(kw, page));
    }
    if (p === '/api/bh/vod') {
      const id = q.get('id');
      if (!id) return jsonOut(res, 400, { ok: false, msg: '缺少 id' });
      return await cached('bh:vod:' + id, 10 * 60 * 1000, () => BH.getVod(id));
    }
    if (p === '/api/bh/arts') {
      const tag = q.get('tag') || '精选作品';
      return await cached('bh:arts:' + tag + ':' + page, 3 * 60 * 1000, () => BH.getArts(tag, page));
    }
    if (p === '/api/bh/art') {
      const id = q.get('id');
      if (!id) return jsonOut(res, 400, { ok: false, msg: '缺少 id' });
      return await cached('bh:art:' + id, 30 * 60 * 1000, () => BH.getArt(id));
    }
    if (p === '/api/bh/config') {
      return await cached('bh:config', 30 * 60 * 1000, () => BH.getConfig());
    }
    return jsonOut(res, 404, { ok: false, msg: '没有这个接口' });
  } catch (e) {
    return jsonOut(res, 502, { ok: false, msg: e.message || '午夜蓝光暂时连不上' });
  }
}

async function handleApi(req, res, u) {
  const q = u.searchParams;

  if (u.pathname.startsWith('/api/bh/')) return handleBh(req, res, u, q);

  if (u.pathname === '/api/status') {
    return jsonOut(res, 200, {
      ok: true, version: VERSION,
      domain: DM.name, base: DM.current,
      domains: candidates(),
      health: Array.from(DM.health.entries()).map(([d, h]) => ({ domain: d, ok: h.ok, ms: h.ms || 0, err: h.err || '', bad: (h.badUntil || 0) > Date.now() })),
      nav: NAV, extra: EXTRA.concat(CFG.extraSections || []),
      proxyPlaylist: !!CFG.proxyPlaylistByDefault,
    });
  }

  if (u.pathname === '/api/discover') {
    try {
      const list = await discover();
      return jsonOut(res, 200, { ok: true, domains: list, status: Array.from(DM.health.entries()).map(([d, h]) => ({ domain: d, ok: h.ok, ms: h.ms || 0 })) });
    } catch (e) {
      return jsonOut(res, 200, { ok: false, msg: '自动发现失败', domains: [] });
    }
  }

  if (u.pathname === '/api/domains' && req.method === 'POST') {
    const body = await readBody(req);
    let data = {};
    try { data = JSON.parse(body || '{}'); } catch (e) { return jsonOut(res, 400, { ok: false, msg: '格式不对' }); }
    if (Array.isArray(data.domains)) {
      CFG.domains = data.domains.map((x) => String(x).trim()).filter(Boolean).slice(0, 20);
      saveConfig();
      DM.current = null; DM.exp = 0; DM.health.clear();
      const base = await ensureDomain(true);
      return jsonOut(res, 200, { ok: !!base, domain: DM.name, domains: candidates() });
    }
    return jsonOut(res, 400, { ok: false, msg: '缺少 domains' });
  }

  if (u.pathname === '/api/home') {
    const key = 'home:' + (DM.name || '');
    const hit = cacheGet(key);
    if (hit) return jsonOut(res, 200, Object.assign({ ok: true, cached: true }, hit));
    try {
      const data = await once(key, async () => {
        const { html, base } = await siteGet('/', { retry: 2 });
        const d = parseHome(html, base);
        d.base = base;
        return cacheSet(key, d, 3 * 60 * 1000);
      });
      return jsonOut(res, 200, Object.assign({ ok: true }, data));
    } catch (e) {
      const st = cacheStale(key);
      if (st) return jsonOut(res, 200, Object.assign({ ok: true, stale: true }, st));
      return jsonOut(res, 502, { ok: false, msg: '取首页失败，备用域名也没连上' });
    }
  }

  if (u.pathname === '/api/list') {
    let p = cleanPath(q.get('path'));
    if (!p) p = '/vodshow/1-----------.html';
    const key = 'list:' + p;
    const hit = cacheGet(key);
    if (hit) return jsonOut(res, 200, Object.assign({ ok: true, cached: true, path: p }, hit));
    try {
      const data = await once(key, async () => {
        const { html, base } = await siteGet(p);
        const d = parseList(html, base);
        d.base = base;
        return cacheSet(key, d, 3 * 60 * 1000);
      });
      return jsonOut(res, 200, Object.assign({ ok: true, path: p }, data));
    } catch (e) {
      const st = cacheStale(key);
      if (st) return jsonOut(res, 200, Object.assign({ ok: true, stale: true, path: p }, st));
      return jsonOut(res, 502, { ok: false, msg: '取列表失败', path: p });
    }
  }

  if (u.pathname === '/api/search') {
    const wd = String(q.get('wd') || '').trim().slice(0, 40);
    const page = Math.max(1, toInt(q.get('page'), 1));
    if (!wd) return jsonOut(res, 400, { ok: false, msg: '关键词为空' });
    const p = '/vodsearch/' + encodeURIComponent(wd) + '----------' + page + '---.html';
    const key = 'search:' + p;
    const hit = cacheGet(key);
    if (hit) return jsonOut(res, 200, Object.assign({ ok: true, cached: true, path: p, wd }, hit));
    try {
      const data = await once(key, async () => {
        const { html, base } = await siteGet(p);
        return cacheSet(key, parseList(html, base), 2 * 60 * 1000);
      });
      return jsonOut(res, 200, Object.assign({ ok: true, path: p, wd }, data));
    } catch (e) {
      const st = cacheStale(key);
      if (st) return jsonOut(res, 200, Object.assign({ ok: true, stale: true, path: p, wd }, st));
      return jsonOut(res, 502, { ok: false, msg: '搜索失败' });
    }
  }

  if (u.pathname === '/api/detail') {
    let p = cleanPath(q.get('path'));
    const id = String(q.get('id') || '').replace(/\D/g, '');
    if (!p && id) p = '/voddetail/' + id + '.html';
    if (!p) return jsonOut(res, 400, { ok: false, msg: '缺少参数' });
    const key = 'detail:' + p;
    const hit = cacheGet(key);
    if (hit) return jsonOut(res, 200, Object.assign({ ok: true, cached: true, path: p }, hit));
    try {
      const data = await once(key, async () => {
        const { html, base } = await siteGet(p);
        const d = parseDetail(html, id || (p.match(/(\d+)/) || [])[1], base);
        d.base = base;
        return cacheSet(key, d, 10 * 60 * 1000);
      });
      return jsonOut(res, 200, Object.assign({ ok: true, path: p }, data));
    } catch (e) {
      const st = cacheStale(key);
      if (st) return jsonOut(res, 200, Object.assign({ ok: true, stale: true, path: p }, st));
      return jsonOut(res, 502, { ok: false, msg: '取详情失败' });
    }
  }

  if (u.pathname === '/api/play') {
    let p = cleanPath(q.get('path'));
    const id = String(q.get('id') || '').replace(/\D/g, '');
    if (!p && id) p = '/vodplay/' + id + '-' + toInt(q.get('sid'), 1) + '-' + toInt(q.get('eid'), 1) + '.html';
    if (!p) return jsonOut(res, 400, { ok: false, msg: '缺少参数' });
    const key = 'play:' + p;
    const hit = cacheGet(key);
    if (hit) return jsonOut(res, 200, Object.assign({ ok: true, cached: true, path: p }, hit));
    try {
      const data = await once(key, async () => {
        const { html, base } = await siteGet(p);
        const d = parsePlay(html);
        if (!d.url) return null;
        d.proxy = '/api/hls?u=' + encodeURIComponent(d.url);
        d.base = base;
        return cacheSet(key, d, 3 * 60 * 1000);
      });
      if (!data) return jsonOut(res, 404, { ok: false, msg: '这条线路没有可用播放地址', path: p });
      return jsonOut(res, 200, Object.assign({ ok: true, path: p }, data));
    } catch (e) {
      return jsonOut(res, 502, { ok: false, msg: '取播放地址失败' });
    }
  }

  if (u.pathname === '/api/img') return proxyImage(q.get('u'), res);
  if (u.pathname === '/api/hls') return proxyPlaylist(q.get('u'), res);

  return jsonOut(res, 404, { ok: false, msg: 'no such api' });
}

/* ------------------------------ 启动 ------------------------------ */
const server = http.createServer((req, res) => {
  let u;
  try { u = new URL(req.url, 'http://' + (req.headers.host || 'localhost')); } catch (e) { return notFound(res); }

  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' });
    return res.end();
  }

  if (u.pathname.startsWith('/api/')) {
    handleApi(req, res, u).catch((e) => {
      log('接口错误', u.pathname, e.message);
      try { jsonOut(res, 500, { ok: false, msg: '内部错误' }); } catch (x) {}
    });
    return;
  }
  serveStatic(u.pathname, res);
});

server.listen(PORT, () => {
  log('555影库 v' + VERSION + ' 已启动 → http://localhost:' + PORT);
  ensureDomain(true).then((b) => {
    if (b) log('当前主域名:', DM.name);
    else {
      log('主域名没连上，开始自动寻找备用域名…');
      discover().then((list) => {
        if (list.length) { DM.current = null; DM.exp = 0; ensureDomain(true); }
        else log('暂时没找到可用域名，服务照常运行，稍后会自动重试');
      });
    }
  });
  setInterval(() => {
    if (!DM.current || DM.exp - Date.now() < 60 * 1000) ensureDomain(false).catch(() => {});
  }, 90 * 1000);
});
