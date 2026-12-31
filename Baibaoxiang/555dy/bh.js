'use strict';
/* 午夜蓝光（笔盒）数据模块 —— 零依赖
 * 上游：笔盒发布页 → 真实域名列表（XOR 加密）→ /api/* JSON（AES-128-CBC 加密）
 */
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const zlib = require('zlib');

const AES_KEY = Buffer.from('f6322fa1c064370ea40c8cdc20649f8e', 'hex');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

/* 用户给的地址 + 发布页里解出来的备用域名 */
const SEEDS = [
  'bhdizhi47.com',
  'bh8046.top', 'bh7948.top', 'bh7661.top', 'bh5046.top', 'bh8965.top',
  'bh2303.top', 'bh4896.top', 'bh7518.top', 'bh3801.top',
  'bihe280.com', 'beabox.live', 'beabox.cc',
];

const agent = new https.Agent({ keepAlive: true, maxSockets: 24 });

function req(url, opt) {
  return new Promise((resolve, reject) => {
    const o = Object.assign({ headers: {} }, opt || {});
    let u;
    try { u = new URL(url); } catch (e) { return reject(e); }
    const mod = u.protocol === 'http:' ? http : https;
    const r = mod.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port || (u.protocol === 'http:' ? 80 : 443),
      path: u.pathname + u.search, method: o.method || 'GET', agent,
      headers: Object.assign({
        'User-Agent': UA,
        'Accept': 'application/json, text/html;q=0.9, */*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Accept-Encoding': 'identity',
      }, o.headers || {}),
      timeout: o.timeout || 15000,
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size <= (o.max || 4 * 1024 * 1024)) chunks.push(c); });
      res.on('end', () => {
        let body = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        try {
          if (enc === 'gzip') body = zlib.gunzipSync(body);
          else if (enc === 'deflate') body = zlib.inflateSync(body);
          else if (enc === 'br') body = zlib.brotliDecompressSync(body);
        } catch (e) { /* 解不开就按原样用 */ }
        resolve({ status: res.statusCode, headers: res.headers, body });
      });
    });
    r.on('timeout', () => { r.destroy(new Error('timeout')); });
    r.on('error', reject);
    r.end(o.body || undefined);
  });
}

function decodeHex(hex) {
  const b = Buffer.from(String(hex), 'hex');
  if (b.length < 17) throw new Error('payload too short');
  const iv = b.subarray(0, 16);
  const ct = b.subarray(16);
  const d = crypto.createDecipheriv('aes-128-cbc', AES_KEY, iv);
  const out = Buffer.concat([d.update(ct), d.final()]).toString('utf8');
  try { return JSON.parse(out); } catch (e) { return out; }
}

/* ---------- 域名发现：发布页里的域名是 base64 + XOR(secureKey) ---------- */
function pickDomainsFromHtml(html) {
  const out = [];
  const m = html.match(/__ENC_DOMAINS\s*=\s*"([^"]+)"/);
  if (m) {
    try {
      const raw = Buffer.from(m[1], 'base64').toString('binary');
      const key = 'secureKey';
      let s = '';
      for (let i = 0; i < raw.length; i++) s += String.fromCharCode(raw.charCodeAt(i) ^ key.charCodeAt(i % key.length));
      const arr = JSON.parse(s);
      if (Array.isArray(arr)) arr.forEach((d) => { if (typeof d === 'string' && /^[a-z0-9.-]+$/i.test(d)) out.push(d); });
    } catch (e) {}
  }
  const cfg = html.match(/__MH_ENTRY_CONFIG__\s*=\s*(\{[\s\S]{0,400}?\});/);
  if (cfg) {
    try {
      const o = JSON.parse(cfg[1]);
      const d = o && o.data ? o.data : {};
      ['publish_url', 'permanent_url'].forEach((k) => {
        if (d[k] && /^[a-z0-9.-]+$/i.test(d[k])) out.push(d[k]);
      });
    } catch (e) {}
  }
  return out;
}

const state = { domain: null, exp: 0, list: [], health: new Map() };

async function probe(domain) {
  const url = 'https://' + domain + '/api/configs';
  const started = Date.now();
  try {
    const r = await req(url, { timeout: 9000, headers: { Referer: 'https://' + domain + '/home' } });
    if (r.status !== 200) throw new Error('HTTP ' + r.status);
    const j = JSON.parse(r.body.toString('utf8'));
    if (!j || j.code !== 200 || typeof j.data !== 'string') throw new Error(j && j.msg ? j.msg : 'bad payload');
    const cfg = decodeHex(j.data);
    const ok = Date.now() - started;
    state.health.set(domain, { ok: true, ms: ok });
    return cfg;
  } catch (e) {
    state.health.set(domain, { ok: false, err: e.message });
    throw e;
  }
}

async function collectDomains() {
  const set = new Set(SEEDS);
  const pool = SEEDS.slice(0, 6);
  await Promise.all(pool.map(async (d) => {
    try {
      const r = await req('https://' + d + '/', { timeout: 8000 });
      if (r.status === 200) pickDomainsFromHtml(r.body.toString('utf8')).forEach((x) => set.add(x));
    } catch (e) {}
  }));
  const list = Array.from(set).filter(Boolean);
  /* 把能连通的排前面 */
  const good = list.filter((d) => state.health.get(d) && state.health.get(d).ok);
  state.list = good.concat(list.filter((d) => !good.includes(d)));
  return state.list;
}

async function ensureDomain(force) {
  if (!force && state.domain && state.exp > Date.now()) return state.domain;
  let list = state.list.length ? state.list : await collectDomains();
  if (!list.length) list = SEEDS.slice();
  for (const d of list) {
    try {
      await probe(d);
      state.domain = d;
      state.exp = Date.now() + 10 * 60 * 1000;
      return d;
    } catch (e) {}
  }
  /* 全部失败再来一轮，可能刚换了域名 */
  const fresh = await collectDomains();
  for (const d of fresh) {
    try {
      await probe(d);
      state.domain = d;
      state.exp = Date.now() + 10 * 60 * 1000;
      return d;
    } catch (e) {}
  }
  state.domain = null;
  state.exp = 0;
  throw new Error('午夜蓝光线路都没连上');
}

/* ---------- 上游接口 ---------- */
async function api(path, params) {
  let qs = '';
  if (params) {
    const sp = new URLSearchParams();
    Object.keys(params).forEach((k) => { if (params[k] !== undefined && params[k] !== null && params[k] !== '') sp.set(k, params[k]); });
    qs = '?' + sp.toString();
  }
  const once = async () => {
    const dm = await ensureDomain(false);
    const r = await req('https://' + dm + '/api' + path + qs, { timeout: 15000, headers: { Referer: 'https://' + dm + '/home' } });
    if (r.status !== 200) throw new Error('HTTP ' + r.status);
    const j = JSON.parse(r.body.toString('utf8'));
    if (!j || j.code !== 200) throw new Error((j && j.msg) || '接口返回异常');
    return decodeHex(j.data);
  };
  try {
    return await once();
  } catch (e) {
    /* 域名被换了就重找一次 */
    await ensureDomain(true);
    return once();
  }
}

/* ---------- 数据规整 ---------- */
function stripTags(v) {
  return String(v == null ? '' : v).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
}
function normVod(v) {
  if (!v) return null;
  return {
    id: v.vodId,
    name: stripTags(v.vodName),
    pic: v.vodPic || v.vodThumb || '',
    cls: Array.isArray(v.vodClass) ? v.vodClass.map(stripTags).filter(Boolean) : [],
    ts: v.vodTime || 0,
    preview: v.vodPreview || '',
    hits: v.heatValue || 0,
    rating: v.rating || '',
  };
}

function normArt(a) {
  if (!a) return null;
  return {
    id: a.artId,
    name: stripTags(a.artName),
    pic: a.artPic || '',
    cls: Array.isArray(a.artClass) ? a.artClass.map(stripTags).filter(Boolean) : [],
    ts: a.artTime || 0,
    blurb: stripTags(a.artBlurb),
    hits: a.artHits || 0,
  };
}

function normPlaylist(p) {
  if (!p) return null;
  return {
    code: String(p.shareCode || ''),
    title: p.title || '片单',
    ts: p.generatedAt || '',
    views: Number(p.viewCount || 0),
    count: Number(p.itemCount || 0),
    covers: (p.covers || []).map((c) => ({ url: c.url || '', title: c.title || '' })).slice(0, 6),
    titles: (p.previewTitles || []).slice(0, 4),
  };
}

/* ---------- 对外 ---------- */
async function getConfig() {
  const cfg = await api('/configs');
  return {
    hotWords: String(cfg.hot_search_words || '').split(',').filter(Boolean),
    artTags: String(cfg.art_tags || '').split(',').filter(Boolean),
    shareLink: cfg.share_links || '',
  };
}

async function getHome() {
  const [car, latest, plLatest, plPop] = await Promise.all([
    api('/vod/carousel').catch(() => []),
    api('/vod/latest', { page: 1, limit: 24 }).catch(() => ({ data: [] })),
    api('/creative/midnight/playlists/latest').catch(() => []),
    api('/creative/midnight/playlists/popular').catch(() => []),
  ]);
  return {
    banners: (Array.isArray(car) ? car : []).map(normVod).filter(Boolean),
    latest: (latest && latest.data ? latest.data : []).map(normVod).filter(Boolean),
    playlists: {
      latest: (Array.isArray(plLatest) ? plLatest : []).map(normPlaylist).filter((x) => x && x.code),
      popular: (Array.isArray(plPop) ? plPop : []).map(normPlaylist).filter((x) => x && x.code),
    },
  };
}

async function getList(page, sort) {
  const d = await api('/vod/latest', { page: page || 1, limit: 24, sort: sort || '' });
  return {
    page: d.page || page || 1,
    total: d.total || 0,
    totalPages: d.totalPages || 1,
    items: (d.data || []).map(normVod).filter(Boolean),
  };
}

async function getRecommend() {
  const d = await api('/vod/recommend');
  return {
    page: 1,
    total: d.total || 0,
    totalPages: 1,
    items: (d.data || []).map(normVod).filter(Boolean),
  };
}

async function getSearch(keyword, page) {
  const d = await api('/vod/search', { keyword, page: page || 1, limit: 20 });
  return {
    page: d.page || page || 1,
    total: d.total || 0,
    totalPages: d.totalPages || 1,
    items: (d.data || []).map(normVod).filter(Boolean),
  };
}

async function getVod(id) {
  const d = await api('/vod/detail/' + encodeURIComponent(id));
  const srcs = [];
  const raw = d.vodPlaySource || {};
  Object.keys(raw).forEach((k) => {
    (raw[k] || []).forEach((s, i) => {
      const url = s.playUrl || s.url || '';
      if (!url) return;
      srcs.push({ sid: srcs.length + 1, name: s.flag || (k + ' ' + (i + 1)), url, needParse: !!s.needParse });
    });
  });
  return {
    id: d.vodId,
    name: d.vodName || '',
    pic: d.vodPic || '',
    cls: Array.isArray(d.vodClass) ? d.vodClass : [],
    ts: d.vodTime || 0,
    sources: srcs,
  };
}

async function getArts(tag, page) {
  const d = await api('/art/search', { keyword: tag || '精选作品', page: page || 1, limit: 20, sort: 'latest' });
  return {
    page: d.page || page || 1,
    total: d.total || 0,
    totalPages: d.totalPages || 1,
    items: (d.data || []).map(normArt).filter(Boolean),
  };
}

async function getArt(id) {
  const d = await api('/art/detail/' + encodeURIComponent(id));
  let content = String(d.artContent || '');
  content = content.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '');
  content = content.replace(/\r/g, '').split('\n').map((s) => s.trim()).filter(Boolean).join('\n');
  return Object.assign(normArt(d), { content, author: d.artAuthor || '' });
}

async function status() {
  let domain = '';
  try { domain = await ensureDomain(false); } catch (e) { domain = ''; }
  return {
    ok: !!domain,
    domain,
    domains: state.list.length ? state.list : SEEDS,
    health: Array.from(state.health.entries()).map(([d, h]) => ({ domain: d, ok: h.ok, ms: h.ms || 0, err: h.err || '' })),
  };
}

module.exports = { status, getHome, getList, getRecommend, getSearch, getVod, getArts, getArt, getConfig, ensureDomain, SEEDS };
