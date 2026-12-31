/* 555影库 · 前端（ES5 兼容写法，老电视盒子也能跑） */
(function () {
  'use strict';

  /* ---------------- 基础工具 ---------------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var PLACEHOLDER = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 176"><rect width="120" height="176" fill="#151a23"/><circle cx="60" cy="80" r="16" fill="#232b38"/><path d="M54 74l14 9-14 9z" fill="#38424f"/></svg>');

  function xhr(url, opt) {
    opt = opt || {};
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      try { x.open(opt.method || 'GET', url, true); } catch (e) { return reject({ ok: false, msg: '请求失败' }); }
      x.timeout = opt.timeout || 25000;
      if (opt.body) x.setRequestHeader('Content-Type', 'application/json');
      x.onload = function () {
        var d = null;
        try { d = JSON.parse(x.responseText); } catch (e) {}
        if (x.status >= 200 && x.status < 300 && d) resolve(d);
        else reject(d || { ok: false, msg: '连接失败 (' + x.status + ')' });
      };
      x.onerror = function () { reject({ ok: false, msg: '网络不通' }); };
      x.ontimeout = function () { reject({ ok: false, msg: '请求超时' }); };
      x.send(opt.body || null);
    });
  }
  function api(p, params) {
    var qs = [];
    if (params) { for (var k in params) { if (params.hasOwnProperty(k) && params[k] != null) qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k])); } }
    return xhr(p + (qs.length ? '?' + qs.join('&') : ''));
  }
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('z555:' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('z555:' + k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem('z555:' + k); } catch (e) {} }
  };
  function imgUrl(u) { return u ? '/api/img?u=' + encodeURIComponent(u) : PLACEHOLDER; }
  function cssBg(u) { return "url('" + imgUrl(u).replace(/'/g, '%27') + "')"; }
  function fmt(t) {
    t = Math.max(0, Math.floor(t || 0));
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return (h > 0 ? h + ':' : '') + (m < 10 ? (h > 0 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  var toastTimer = null;
  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2200);
  }

  /* ---------------- 懒加载图片 ---------------- */
  var io = ('IntersectionObserver' in window) ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { loadImg(e.target); io.unobserve(e.target); } });
  }, { rootMargin: '400px 0px' }) : null;
  function markWide(img) {
    var box = img.parentNode;
    if (!box || !box.className) return;
    if (box.className.indexOf('poster') < 0 && box.className.indexOf('d-poster') < 0) return;
    var w = img.naturalWidth || 0, h = img.naturalHeight || 0;
    if (w && h && w / h > 1.18) box.className += ' wide';
  }
  function markFailed(img) {
    var box = img.parentNode;
    if (box && box.className && box.className.indexOf('poster') >= 0) {
      box.className += ' failed';
      img.style.display = 'none';
    }
  }
  function guardImg(img) {
    var src = img.getAttribute('src');
    if (!src) return;
    img.onload = function () { markWide(img); };
    img.onerror = function () {
      if (!img.getAttribute('data-retry')) {
        img.setAttribute('data-retry', '1');
        img.src = src + (src.indexOf('?') >= 0 ? '&' : '?') + 'r=' + (Date.now() % 100000);
        return;
      }
      img.onerror = null;
      img.style.display = 'none';
      if (img.parentNode) img.parentNode.className += ' failed';
    };
  }
  function loadImg(img) {
    var src = img.getAttribute('data-src');
    if (!src) return;
    img.removeAttribute('data-src');
    var tried = img.getAttribute('data-retry') === '1';
    img.onload = function () { markWide(img); img.className = (img.className ? img.className + ' ' : '') + 'ready'; };
    img.onerror = function () {
      /* 首次失败：去缓存绕一次再试（不少线路边缘节点会偶尔抽风） */
      if (!tried) {
        img.setAttribute('data-retry', '1');
        img.src = src + (src.indexOf('?') >= 0 ? '&' : '?') + 'r=' + (Date.now() % 100000);
        return;
      }
      img.onerror = null;
      img.className = (img.className ? img.className + ' ' : '') + 'ready';
      markFailed(img);
    };
    img.src = src;
  }
  function bindLazy(root) {
    var h = window.innerHeight || 800;
    $$('img[data-src]', root || document).forEach(function (im) {
      var r = im.getBoundingClientRect();
      if (!io || (r.top < h + 800 && r.bottom > -400)) loadImg(im);
      else io.observe(im);
    });
    // 兜底：万一观察器没触发（部分老内核/小程序内核），2 秒后强制补载
    setTimeout(function () {
      $$('img[data-src]', root || document).forEach(function (im) {
        var r = im.getBoundingClientRect();
        if (r.top < (window.innerHeight || 800) + 400) loadImg(im);
      });
    }, 1500);
  }

  /* ---------------- 卡片 ---------------- */
  function hueOf(id) {
    var h = 0, s = String(id || '');
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return h;
  }
  function initialOf(name) {
    var n = String(name || '').trim();
    return n ? n.charAt(0) : '影';
  }
  function cardHTML(it) {
    var href = it.href || ('#/d/' + esc(it.id));
    var hasPic = !!it.pic;
    var pic = hasPic ? imgUrl(it.pic) : '';
    var pv = hasPic ? ("--pic:url('" + imgUrl(it.pic).replace(/'/g, '%27') + "')") : '';
    return '<a class="card" href="' + href + '" data-id="' + esc(it.id) + '">' +
      '<div class="poster' + (hasPic ? '' : ' failed') + '" style="--h:' + hueOf(it.id) + ';' + pv + '">' +
        '<i class="pglow"></i><div class="pmark"><svg><use href="#i-play"/></svg></div>' +
        (hasPic ? '<img data-src="' + pic + '" alt="' + esc(it.name) + '" referrerpolicy="no-referrer">' : '') +
        (it.note ? '<div class="note">' + esc(it.note) + '</div>' : '') +
        (it.score && parseFloat(it.score) > 0 ? '<div class="score">' + esc(it.score) + '</div>' : '') +
      '</div>' +
      '<div class="c-title">' + esc(it.name) + '</div>' +
      (it.type ? '<div class="c-sub">' + esc(it.type) + '</div>' : '') +
    '</a>';
  }
  function cardsHTML(items) {
    var h = '';
    for (var i = 0; i < items.length; i++) h += cardHTML(items[i]);
    return h;
  }
  function skeletonCards(n) {
    var h = '';
    for (var i = 0; i < n; i++) h += '<div class="card"><div class="poster sk" style="padding-top:146%"></div><div class="sk" style="height:12px;margin-top:7px"></div></div>';
    return h;
  }

  /* ---------------- 全局状态 ---------------- */
  var APP = { nav: [], extra: [], status: null, bound: false };

  /* ---------------- 顶栏 / 路由 ---------------- */
  var VIEWS = { home: '#view-home', list: '#view-list', detail: '#view-detail', player: '#view-player', bh: '#view-bh', arts: '#view-arts', reader: '#view-reader', me: '#view-home' };
  var lastRoute = null;

  function showView(name) {
    var target = (name === 'me') ? 'home' : name;
    for (var k in VIEWS) {
      var el = $(VIEWS[k]);
      if (!el || k === 'me') continue;
      el.hidden = (k !== target);
    }
    var isPlayer = name === 'player';
    document.body.className = isPlayer ? 'in-player' : (name === 'reader' ? 'in-reader' : '');
    $('#topbar').style.display = isPlayer ? 'none' : '';
    $('#tabbar').style.display = isPlayer ? 'none' : '';
    $('#btnBack').hidden = (name === 'home');
    if (name !== 'player') window.scrollTo(0, 0);
    markTab(name);
  }
  function markTab(name) {
    $$('#tabbar a').forEach(function (a) { a.className = ''; });
    var k = 'home';
    if (name === 'list') k = (lastRoute && lastRoute.q && lastRoute.q.k) || '';
    if (name === 'me') k = 'me';
    if (name === 'bh') k = 'bh';
    if (name === 'arts' || name === 'reader') k = 'arts';
    var a = $('#tabbar a[data-k="' + k + '"]');
    if (a) a.className = 'on';
    else if (name === 'detail') { var b = $('#tabbar a[data-k="home"]'); if (b) b.className = 'on'; }
  }

  function parseHash() {
    var h = location.hash.replace(/^#/, '') || '/';
    var qi = h.indexOf('?');
    var p = qi >= 0 ? h.slice(0, qi) : h;
    var q = {};
    if (qi >= 0) {
      h.slice(qi + 1).split('&').forEach(function (kv) {
        if (!kv) return;
        var i = kv.indexOf('=');
        var k = decodeURIComponent(i < 0 ? kv : kv.slice(0, i));
        var v = decodeURIComponent(i < 0 ? '' : kv.slice(i + 1).replace(/\+/g, ' '));
        q[k] = v;
      });
    }
    return { path: p, q: q };
  }

  function router() {
    var r = parseHash();
    lastRoute = r;
    if ($('#searchPanel')) $('#searchPanel').hidden = true;
    if ($('#setPanel')) $('#setPanel').hidden = true;
    if (!(r.path === '/list')) { if (LST.guard) { window.removeEventListener('scroll', LST.guard); LST.guard = null; } }
    if (r.path !== '/bh') { if (BHS.guard) { window.removeEventListener('scroll', BHS.guard); BHS.guard = null; } }
    if (r.path.indexOf('/p/') !== 0) { stopPlayer(); }
    if (r.path === '/' || r.path === '') { showView('home'); return renderHome(); }
    if (r.path === '/me') { showView('me'); return renderMe(); }
    if (r.path.indexOf('/d/') === 0) return renderDetail(r.path.slice(3), r);
    if (r.path.indexOf('/p/') === 0) return renderPlayer(r.path.slice(3), r.q);
    if (r.path === '/list') { showView('list'); return renderList(r.q); }
    if (r.path === '/bh') { showView('bh'); return renderBh(); }
    if (r.path.indexOf('/bh/p/') === 0) { var bq = { src: 'bh' }; for (var bk in r.q) bq[bk] = r.q[bk]; return renderPlayer(r.path.slice(6), bq); }
    if (r.path === '/arts') { showView('arts'); return renderArts(); }
    if (r.path.indexOf('/arts/r/') === 0) { showView('reader'); return renderReader(r.path.slice(8)); }
    showView('home'); renderHome();
  }

  /* ---------------- 首页 ---------------- */
  var heroTimer = null, heroIdx = 0, heroCount = 0;
  function renderHome() {
    var v = $('#view-home');
    v.innerHTML =
      '<div class="hero"><div class="hero-track" id="heroTrack">' +
        '<div class="hero-slide"><div class="sk" style="height:100%"></div></div>' +
      '</div><div class="hero-dots" id="heroDots"></div></div>' +
      '<div class="quick-nav" id="quickNav"></div>' +
      '<div id="homeSecs"><div class="sec"><div class="sec-head"><h2 class="sec-title">正在加载</h2></div>' +
        '<div class="row">' + skeletonCards(6) + '</div></div></div>';
    renderQuickNav();
    api('/api/home').then(function (d) {
      if (!d.ok) {
        $('#homeSecs').innerHTML = '<div class="empty"><b>没连上片源</b>备用线路正在自动重试，稍等一下再下拉刷新</div>';
        return;
      }
      buildHero(d.banners || []);
      var secs = d.sections || [];
      var html = '';
      for (var i = 0; i < secs.length; i++) {
        var s = secs[i];
        var more = s.href ? ('<a class="sec-more" href="#/list?path=' + encodeURIComponent(s.href) + '&title=' + encodeURIComponent(s.title) + '">更多 ›</a>') : '';
        html += '<div class="sec"><div class="sec-head"><h2 class="sec-title">' + esc(s.title) + '</h2>' + more + '</div>' +
          '<div class="row">' + cardsHTML(s.items) + '</div></div>';
      }
      if (!html) html = '<div class="empty"><b>暂时没有拿到内容</b>换个时间再试试</div>';
      $('#homeSecs').innerHTML = html;
      bindLazy($('#homeSecs'));
    }).catch(function (e) {
      $('#homeSecs').innerHTML = '<div class="empty"><b>没连上片源</b>' + esc(e.msg || '') + '<br><br>点右上角圆点可以在「线路与设置」里换备用域名</div>';
    });
  }

  function buildHero(banners) {
    var track = $('#heroTrack'), dots = $('#heroDots');
    if (!track) return;
    heroCount = banners.length;
    if (!heroCount) { track.innerHTML = '<div class="hero-slide"><div class="sk" style="height:100%"></div></div>'; return; }
    var html = '';
    for (var i = 0; i < banners.length; i++) {
      var b = banners[i];
      html += '<div class="hero-slide' + (i === 0 ? ' on' : '') + '">' +
        '<div class="bg" style="background-image:' + cssBg(b.pic) + '"></div>' +
        '<div class="mask"></div>' +
        '<div class="hero-info">' +
          '<h1 class="hero-title">' + esc(b.name) + '</h1>' +
          '<div class="hero-meta">' +
            (b.note ? '<span class="tag-pill hot">' + esc(b.note) + '</span>' : '') +
          '</div>' +
          (b.desc ? '<p class="hero-desc">' + esc(b.desc) + '</p>' : '') +
          '<div class="hero-btns"><a class="btn btn-main" href="#/d/' + esc(b.id) + '"><svg><use href="#i-play"/></svg>立即观看</a>' +
          '<a class="btn btn-ghost" href="#/d/' + esc(b.id) + '">详情</a></div>' +
        '</div></div>';
    }
    track.innerHTML = html;
    var dh = '';
    for (var j = 0; j < banners.length; j++) dh += '<i class="' + (j === 0 ? 'on' : '') + '"></i>';
    dots.innerHTML = dh;
    heroIdx = 0; setHero(0, true);
    clearInterval(heroTimer);
    heroTimer = setInterval(function () { setHero(heroIdx + 1); }, 6000);
    bindHeroSwipe();
  }
  function setHero(i, instant) {
    if (!heroCount) return;
    heroIdx = ((i % heroCount) + heroCount) % heroCount;
    var track = $('#heroTrack');
    if (!track) return;
    track.style.transition = instant ? 'none' : '';
    track.style.transform = 'translateX(' + (-heroIdx * 100) + '%)';
    if (instant) setTimeout(function () { track.style.transition = ''; }, 30);
    $$('.hero-slide', track).forEach(function (s, k) { s.className = 'hero-slide' + (k === heroIdx ? ' on' : ''); });
    $$('#heroDots i').forEach(function (d, k) { d.className = k === heroIdx ? 'on' : ''; });
  }
  function bindHeroSwipe() {
    var hero = $('.hero');
    if (!hero || hero.getAttribute('data-bind')) return;
    hero.setAttribute('data-bind', '1');
    var sx = 0, sy = 0, moved = false;
    hero.addEventListener('touchstart', function (e) {
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; moved = false;
      clearInterval(heroTimer);
    }, { passive: true });
    hero.addEventListener('touchmove', function (e) {
      if (Math.abs(e.touches[0].clientX - sx) > 12) moved = true;
    }, { passive: true });
    hero.addEventListener('touchend', function (e) {
      var dx = (e.changedTouches[0].clientX - sx);
      var dy = (e.changedTouches[0].clientY - sy);
      if (moved && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
        setHero(heroIdx + (dx < 0 ? 1 : -1));
      }
      heroTimer = setInterval(function () { setHero(heroIdx + 1); }, 6000);
    }, { passive: true });
  }

  function renderQuickNav() {
    var nav = APP.nav || [];
    var h = '';
    var all = nav.concat(APP.extra || []);
    for (var i = 0; i < all.length; i++) {
      h += '<a class="qn" href="#/list?k=' + esc(all[i].key) + '">' + esc(all[i].name) + '</a>';
    }
    var q = $('#quickNav');
    if (q) q.innerHTML = h;
  }

  /* ---------------- 列表页 ---------------- */
  var LST = { path: '', next: '', items: [], pages: 0, loading: false, ended: false, guard: null };
  function renderList(q) {
    var v = $('#view-list');
    var nav = (APP.nav || []).concat(APP.extra || []);
    var path = q.path || '';
    var title = q.title || '';
    if (!path && q.k) {
      for (var i = 0; i < nav.length; i++) if (nav[i].key === q.k) { path = nav[i].path; title = nav[i].name; break; }
    }
    if (!path) { path = '/vodshow/1-----------.html'; title = title || '电影'; }
    LST = { path: path, next: '', items: [], pages: 0, loading: false, ended: false, guard: null, title: title };
    v.innerHTML = '<div class="list-head"><h1 class="list-title">' + esc(title || '片库') + '</h1>' +
      '<div class="list-sub" id="listSub">正在加载…</div></div>' +
      '<div class="filters" id="listFilters"></div>' +
      '<div class="grid list-grid" id="listGrid">' + skeletonCards(9) + '</div>' +
      '<div class="loadmore" id="listMore" hidden><button id="btnMore">加载更多</button></div>' +
      '<div class="end-tip" id="listEnd" hidden>已经到底啦</div>';
    $('#btnMore').onclick = function () { loadList(false); };
    loadList(true);
    bindInfinite();
  }
  function loadList(first) {
    if (LST.loading || LST.ended) return;
    LST.loading = true;
    var path = first ? LST.path : LST.next;
    if (!path) { LST.loading = false; LST.ended = true; return; }
    api('/api/list', { path: path }).then(function (d) {
      LST.loading = false;
      if (!d.ok) {
        if (first) {
          $('#listGrid').innerHTML = '<div class="empty"><b>这页没打开</b>' + esc(d.msg || '') + '<br><br>备用域名正在自动切换，过几秒点「加载更多」再试</div>';
        } else toast('加载失败，稍后再试');
        return;
      }
      if (first) {
        $('#listSub').textContent = '共 ' + (d.page && d.page.last ? d.page.last + ' 页 · ' : '') + '下拉自动加载';
        if (d.filters && d.filters.length) renderFilters(d.filters, LST.title);
        $('#listGrid').innerHTML = cardsHTML(d.items || []);
      } else {
        $('#listGrid').insertAdjacentHTML('beforeend', cardsHTML(d.items || []));
      }
      LST.items = LST.items.concat(d.items || []);
      LST.pages++;
      bindLazy($('#listGrid'));
      LST.next = (d.page && d.page.next) ? d.page.next : '';
      if (!LST.next || !(d.items || []).length) {
        LST.ended = true;
        $('#listMore').hidden = true;
        $('#listEnd').hidden = false;
      } else {
        $('#listMore').hidden = false;
      }
    }).catch(function (e) {
      LST.loading = false;
      if (first) $('#listGrid').innerHTML = '<div class="empty"><b>没连上</b>' + esc(e.msg || '') + '</div>';
      else toast(e.msg || '加载失败');
    });
  }
  function renderFilters(groups, baseTitle) {
    var h = '';
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      var chips = '';
      for (var j = 0; j < g.opts.length; j++) {
        var o = g.opts[j];
        var tt = (baseTitle || '') + (o.a ? '' : ' · ' + o.t);
        chips += '<a class="fchip' + (o.a ? ' on' : '') + '" href="#/list?path=' + encodeURIComponent(o.h) + '&title=' + encodeURIComponent(tt) + '">' + esc(o.t) + '</a>';
      }
      h += '<div class="fgroup"><div class="fname">' + esc(g.name) + '</div><div class="fchips">' + chips + '</div></div>';
    }
    $('#listFilters').innerHTML = h;
  }
  function bindInfinite() {
    if (LST.guard) window.removeEventListener('scroll', LST.guard);
    LST.guard = function () {
      if (LST.ended || LST.loading) return;
      var st = window.pageYOffset || document.documentElement.scrollTop;
      var hgt = window.innerHeight;
      var total = document.documentElement.scrollHeight;
      if (total - (st + hgt) < 700) loadList(false);
    };
    window.addEventListener('scroll', LST.guard);
  }

  /* ---------------- 详情页 ---------------- */
  var DET = { data: null, sid: 0 };
  function renderDetail(id, r) {
    var v = $('#view-detail');
    showView('detail');
    v.innerHTML = '<div class="d-hero"><div class="d-top"><div class="sk" style="width:108px;height:158px"></div>' +
      '<div style="flex:1"><div class="sk" style="height:22px;width:70%"></div><div class="sk" style="height:12px;width:50%;margin-top:10px"></div></div></div></div>';
    api('/api/detail', { id: id }).then(function (d) {
      if (!d.ok) { v.innerHTML = '<div class="empty"><b>详情没打开</b>' + esc(d.msg || '') + '</div>'; return; }
      DET.data = d;
      var resume = store.get('last:' + id, null);
      var favs = store.get('fav', []);
      var isFav = false;
      for (var i = 0; i < favs.length; i++) if (String(favs[i].id) === String(id)) isFav = true;
      var srcs = d.sources || [];
      DET.sid = 0;
      if (resume && resume.sid) {
        for (var s = 0; s < srcs.length; s++) if (String(srcs[s].sid) === String(resume.sid)) DET.sid = s;
      }
      var meta = '';
      if (d.year) meta += '<span>' + esc(d.year) + '</span>';
      if (d.area) meta += '<span>' + esc(d.area) + '</span>';
      if (d.info && d.info['集数']) meta += '<span>' + esc(d.info['集数']) + '</span>';
      if (d.info && d.info['豆瓣'] && parseFloat(d.info['豆瓣']) > 0) meta += '<span class="d-score">豆瓣 ' + esc(d.info['豆瓣']) + '</span>';

      var tags = '';
      (d.classes || []).slice(0, 8).forEach(function (c) { tags += '<span class="d-tag">' + esc(c) + '</span>'; });

      var credit = '';
      if (d.info) {
        ['导演', '编剧', '主演', '上映', '更新'].forEach(function (k) {
          if (d.info[k]) credit += '<div><b>' + k + '</b>' + esc(d.info[k]) + '</div>';
        });
      }

      var playLabel = resume ? ('继续看 ' + (resume.epName || '')) : '立即播放';
      v.innerHTML =
        '<div class="d-hero"><div class="d-bg" style="background-image:' + cssBg(d.pic) + '"></div>' +
          '<div class="d-top">' +
            '<div class="d-poster" style="--h:' + hueOf(d.id || id) + ';--pic:url(\'' + imgUrl(d.pic).replace(/'/g, '%27') + '\')">' +
              '<i class="pglow"></i><b class="pchar">' + esc(initialOf(d.name)) + '</b>' +
              '<img src="' + imgUrl(d.pic) + '" referrerpolicy="no-referrer" alt=""></div>' +
            '<div class="d-info"><h1 class="d-name">' + esc(d.name) + '</h1>' +
              '<div class="d-meta">' + meta + '</div>' +
              '<div class="d-btns"><button class="btn btn-main" id="btnPlay"><svg><use href="#i-play"/></svg>' + esc(playLabel) + '</button>' +
              '<button class="btn btn-ghost" id="btnFav"><svg><use href="#i-heart"/></svg>' + (isFav ? '已收藏' : '收藏') + '</button></div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="d-body">' +
          (tags ? '<div class="d-tags">' + tags + '</div>' : '') +
          (d.desc ? '<p class="d-desc clamp" id="dDesc">' + esc(d.desc) + '</p><div class="d-desc-toggle" id="dDescToggle">展开全部</div>' : '') +
          (credit ? '<div class="d-credit">' + credit + '</div>' : '') +
          (srcs.length ? (
            '<div class="sec small"><div class="sec-head" style="padding-left:0;padding-right:0"><h2 class="sec-title">选集播放</h2>' +
            '<span class="sec-more" id="srcCount">' + srcs.length + ' 条线路</span></div>' +
            '<div class="src-bar" id="srcBar"></div>' +
            '<div class="ep-wrap"><div class="eps" id="epGrid"></div></div></div>'
          ) : '<div class="empty">这部暂时没有可播线路</div>') +
          '<div class="sec" id="relBlock"></div>' +
        '</div>';

      bindLazy(v);
      var dp = $('#view-detail .d-poster img');
      if (dp) guardImg(dp);
      paintRelated(d);
      var dsc = $('#dDesc');
      if (dsc) {
        $('#dDescToggle').onclick = function () {
          if (dsc.className.indexOf('clamp') >= 0) { dsc.className = 'd-desc'; this.textContent = '收起'; }
          else { dsc.className = 'd-desc clamp'; this.textContent = '展开全部'; }
        };
      }
      $('#btnFav').onclick = function () {
        var arr = store.get('fav', []);
        var idx = -1;
        for (var i = 0; i < arr.length; i++) if (String(arr[i].id) === String(id)) idx = i;
        if (idx >= 0) { arr.splice(idx, 1); this.innerHTML = '<svg><use href="#i-heart"/></svg>收藏'; toast('已取消收藏'); }
        else { arr.unshift({ id: d.id, name: d.name, pic: d.pic, note: (d.info && (d.info['集数'] || d.info['备注'])) || '', ts: Date.now() }); this.innerHTML = '<svg><use href="#i-heart"/></svg>已收藏'; toast('已收藏'); }
        store.set('fav', arr.slice(0, 200));
      };
      $('#btnPlay').onclick = function () {
        var src = srcs[DET.sid] || srcs[0];
        if (!src) { toast('没有线路'); return; }
        var eid = 1;
        if (resume && String(resume.sid) === String(src.sid)) eid = resume.eid || 1;
        goPlay(id, src.sid, eid);
      };
      if (srcs.length) renderSources(srcs, resume);
    }).catch(function (e) {
      v.innerHTML = '<div class="empty"><b>详情没打开</b>' + esc(e.msg || '') + '</div>';
    });
  }
  function renderSources(srcs, resume) {
    var bar = $('#srcBar'), grid = $('#epGrid');
    var h = '';
    for (var i = 0; i < srcs.length; i++) {
      h += '<button class="src' + (i === DET.sid ? ' on' : '') + '" data-i="' + i + '">' + esc(srcs[i].name) + '<small>' + srcs[i].count + '</small></button>';
    }
    bar.innerHTML = h;
    renderEps(srcs[DET.sid], resume);
    bar.onclick = function (e) {
      var t = e.target;
      while (t && t !== bar && t.className.indexOf('src') < 0) t = t.parentNode;
      if (!t || t === bar) return;
      DET.sid = parseInt(t.getAttribute('data-i'), 10) || 0;
      $$('.src', bar).forEach(function (b, k) { b.className = 'src' + (k === DET.sid ? ' on' : ''); });
      renderEps(srcs[DET.sid], null);
    };
  }
  function renderEps(src, resume) {
    if (!src) return;
    var id = DET.data.id;
    var h = '';
    for (var i = 0; i < src.eps.length; i++) {
      var ep = src.eps[i];
      var on = resume && String(resume.sid) === String(src.sid) && String(resume.eid) === String(ep.eid);
      h += '<button class="ep' + (on ? ' playing' : '') + '" data-eid="' + ep.eid + '">' + esc(ep.name) + '</button>';
    }
    var grid = $('#epGrid');
    grid.innerHTML = h;
    grid.onclick = function (e) {
      var t = e.target;
      while (t && t !== grid && t.className.indexOf('ep') < 0) t = t.parentNode;
      if (!t || t === grid) return;
      goPlay(id, src.sid, parseInt(t.getAttribute('data-eid'), 10));
    };
  }
  function goPlay(id, sid, eid) { location.hash = '#/p/' + id + '?sid=' + sid + '&eid=' + eid; }


  function paintRelated(d) {
    var box = $('#relBlock');
    if (!box) return;
    function fill(items) {
      items = (items || []).filter(function (x) { return String(x.id) !== String(d.id); }).slice(0, 12);
      if (!items.length) { box.style.display = 'none'; return; }
      box.innerHTML = '<div class="sec-head" style="padding-left:0;padding-right:0"><h2 class="sec-title">猜你喜欢</h2></div>' +
        '<div class="grid related" style="padding:0">' + cardsHTML(items) + '</div>';
      bindLazy(box);
    }
    if (d.related && d.related.length) return fill(d.related);
    if (!d.tagHref) { box.style.display = 'none'; return; }
    api('/api/list', { path: d.tagHref }).then(function (r) {
      if (r && r.ok) fill(r.items); else box.style.display = 'none';
    }).catch(function () { box.style.display = 'none'; });
  }

  /* ---------------- 我的 ---------------- */
  function renderMe() {
    var v = $('#view-home');
    var hist = store.get('hist', []);
    var favs = store.get('fav', []);
    var h = '<div class="me-head"><div class="me-avatar">555</div><div><div class="me-name">我的影库</div>' +
      '<div class="me-sub">收藏 ' + favs.length + ' 部 · 看过 ' + hist.length + ' 部</div></div></div>';
    h += '<div class="sec"><div class="sec-head"><h2 class="sec-title">继续观看</h2>' +
      (hist.length ? '<a class="sec-more" id="clearHist">清空</a>' : '') + '</div>' +
      (hist.length ? '<div class="grid">' + cardsHTML(hist.map(function (x) {
        return {
          id: x.id, name: x.name, pic: x.pic, note: (x.epName ? ('看到 ' + x.epName) : ''), score: '',
          href: '#/p/' + x.id + '?sid=' + x.sid + '&eid=' + x.eid
        };
      })) + '</div>'
        : '<div class="empty"><b>还没有观看记录</b>看过的片会出现在这里</div>') + '</div>';
    h += '<div class="sec"><div class="sec-head"><h2 class="sec-title">我的收藏</h2></div>' +
      (favs.length ? '<div class="grid">' + cardsHTML(favs) + '</div>' : '<div class="empty"><b>还没有收藏</b>在详情页点收藏，下次好找</div>') + '</div>';
    h += '<div class="sec" style="padding:0 14px 30px"><button class="set-btn" id="btnSet2">线路与设置</button>' +
      '<button class="set-btn" id="btnClearAll">清除本机数据</button></div>';
    v.innerHTML = h;
    bindLazy(v);
    var ch = $('#clearHist');
    if (ch) ch.onclick = function () { store.del('hist'); toast('已清空记录'); renderMe(); };
    $('#btnSet2').onclick = openSettings;
    $('#btnClearAll').onclick = function () { store.del('hist'); store.del('fav'); store.del('last'); toast('已清除'); renderMe(); };
  }

  /* ---------------- 通用：插入并绑定懒加载 ---------------- */
  function appendHTML(container, html) {
    var tmp = document.createElement('div');
    tmp.innerHTML = html;
    var nodes = Array.prototype.slice.call(tmp.children);
    for (var i = 0; i < nodes.length; i++) {
      container.appendChild(nodes[i]);
      bindLazy(nodes[i]);
    }
    return nodes;
  }

  /* ---------------- 午夜蓝光（笔盒） ---------------- */
  var BHS = { page: 1, sort: 'latest', loading: false, done: false, guard: null, gen: 0 };

  function realPic(u) {
    if (!u) return '';
    if (/\.txt(\?|$)/i.test(u)) return '';
    return u;
  }
  function bhCard(it) {
    var cls = (it.cls && it.cls[0]) || '';
    return cardHTML({ id: it.id, name: it.name, pic: realPic(it.pic), href: '#/bh/p/' + encodeURIComponent(it.id), type: cls });
  }

  function renderBh() {
    var v = $('#view-bh');
    BHS.page = 1; BHS.done = false; BHS.loading = false; BHS.gen++;
    var gen = BHS.gen;
    v.innerHTML =
      '<div class="bh-top">' +
        '<div class="bh-h"><h2>午夜蓝光</h2><span class="bh-src" id="bhSrc">连接中</span></div>' +
        '<div class="bh-tabs"><button data-s="latest" class="on">最新更新</button><button data-s="rec">精选推荐</button></div>' +
      '</div>' +
      '<div class="grid" id="bhGrid">' + skeletonCards(9) + '</div>' +
      '<div class="more-tip" id="bhMore"><div class="ring"></div></div>';

    api('/api/bh/status').then(function (d) {
      if (gen !== BHS.gen) return;
      var el = $('#bhSrc');
      if (!el) return;
      if (d.domain) { el.textContent = d.domain; el.className = 'bh-src on'; }
      else { el.textContent = '线路连接中'; }
    }).catch(function () {});

    $$('#view-bh .bh-tabs button').forEach(function (b) {
      b.onclick = function () {
        if (b.className === 'on') return;
        $$('#view-bh .bh-tabs button').forEach(function (x) { x.className = ''; });
        b.className = 'on';
        BHS.sort = b.getAttribute('data-s') || 'latest';
        BHS.page = 1; BHS.done = false;
        $('#bhGrid').innerHTML = skeletonCards(9);
        $('#bhMore').innerHTML = '<div class="ring"></div>';
        loadBh(true);
      };
    });

    loadBh(true);

    if (BHS.guard) window.removeEventListener('scroll', BHS.guard);
    BHS.guard = function () {
      if (!lastRoute || lastRoute.path !== '/bh') return;
      var el = $('#bhMore');
      if (!el) return;
      if (el.getBoundingClientRect().top < (window.innerHeight || 800) + 240) loadBh(false);
    };
    window.addEventListener('scroll', BHS.guard, { passive: true });
  }

  function loadBh(first) {
    if (BHS.loading || (!first && BHS.done)) return;
    BHS.loading = true;
    var gen = BHS.gen;
    api('/api/bh/list', { page: BHS.page, sort: BHS.sort }).then(function (d) {
      if (gen !== BHS.gen) return;
      var grid = $('#bhGrid'), more = $('#bhMore');
      var items = d.items || [];
      if (first && grid) grid.innerHTML = '';
      if (!items.length) {
        BHS.done = true;
        if (more) more.innerHTML = '<p class="tip">' + (first ? '这条线路暂时没数据，过会儿再来看' : '到底了') + '</p>';
        return;
      }
      var h = '';
      for (var i = 0; i < items.length; i++) h += bhCard(items[i]);
      appendHTML(grid, h);
      BHS.page++;
      if (BHS.page > (d.totalPages || 1)) {
        BHS.done = true;
        if (more) more.innerHTML = '<p class="tip">到底了，上滑没有更多</p>';
      } else if (more) {
        more.innerHTML = '<div class="ring"></div>';
      }
    }).catch(function (e) {
      var more = $('#bhMore');
      if (more) {
        more.innerHTML = '<p class="tip">' + esc(e.msg || '这条线路暂时不通') + '</p><button class="btn btn-ghost" id="bhRetry">重试</button>';
        var btn = $('#bhRetry');
        if (btn) btn.onclick = function () { more.innerHTML = '<div class="ring"></div>'; BHS.done = false; loadBh(BHS.page === 1); };
      }
    }).then(function () { BHS.loading = false; });
  }

  function bhToPlayer(d) {
    var srcs = [];
    var list = d.sources || [];
    for (var i = 0; i < list.length; i++) {
      srcs.push({ sid: i + 1, name: list[i].name || ('线路' + (i + 1)), eps: [{ eid: 1, name: '正片', u: list[i].url }] });
    }
    return { id: d.id, name: d.name, pic: d.pic, sources: srcs };
  }

  /* ---------------- 精品作品（图集/短文流，上滑翻页） ---------------- */
  var ARTS = { tag: '精选作品', page: 1, loading: false, done: false, gen: 0 };

  function artCard(a) {
    var tags = '';
    var cls = (a.cls || []).slice(0, 4);
    for (var i = 0; i < cls.length; i++) tags += '<span>' + esc(cls[i]) + '</span>';
    return '<div class="acard" style="--h:' + hueOf(a.id) + '">' +
      '<a class="acard-in" href="#/arts/r/' + encodeURIComponent(a.id) + '">' +
        '<div class="acover">' +
          '<i class="pglow"></i><i class="acgrid"></i>' +
          '<span class="acno">NO.' + esc(String(a.id || '').toUpperCase().slice(0, 4)) + '</span>' +
          '<span class="abook">短篇</span>' +
          '<div class="acvert">' + esc(a.name || '') + '</div>' +
          '<span class="acline"></span>' +
        '</div>' +
        '<div class="ainfo">' +
          '<h3>' + esc(a.name) + '</h3>' +
          '<div class="atagrow">' + tags + '</div>' +
          '<p class="ablurb">' + esc(a.blurb || '') + '</p>' +
          '<span class="aopen">阅读全文 ›</span>' +
        '</div>' +
        '<div class="aup"><svg><use href="#i-up"/></svg>上滑看下一个</div>' +
      '</a>' +
    '</div>';
  }

  function renderArts() {
    var v = $('#view-arts');
    ARTS.page = 1; ARTS.done = false; ARTS.loading = false; ARTS.gen++;
    var gen = ARTS.gen;
    v.innerHTML =
      '<div class="arts-head"><h2>精品作品</h2><p class="sub">一屏一篇 · 上滑翻页</p></div>' +
      '<div class="arts-tags" id="artsTags"><button class="atag on" data-t="精选作品">精选作品</button></div>' +
      '<div class="arts-feed" id="artsFeed"></div>';

    api('/api/bh/config').then(function (d) {
      if (gen !== ARTS.gen) return;
      var tags = (d.artTags || []).slice(0, 16);
      if (!tags.length) return;
      if (tags.indexOf('精选作品') < 0) tags.unshift('精选作品');
      var box = $('#artsTags');
      if (!box) return;
      var h = '';
      for (var i = 0; i < tags.length; i++) h += '<button class="atag' + (i === 0 ? ' on' : '') + '" data-t="' + esc(tags[i]) + '">' + esc(tags[i]) + '</button>';
      box.innerHTML = h;
      $$('.atag', box).forEach(function (b) {
        b.onclick = function () {
          if (b.className === 'atag on') return;
          $$('.atag', box).forEach(function (x) { x.className = 'atag'; });
          b.className = 'atag on';
          ARTS.tag = b.getAttribute('data-t') || '精选作品';
          ARTS.page = 1; ARTS.done = false;
          var feed = $('#artsFeed');
          feed.innerHTML = '<div class="acard"><div class="ainfo"><h3>正在取这一类的作品…</h3></div></div>';
          feed.scrollTop = 0;
          loadArts(true);
        };
      });
    }).catch(function () {});

    loadArts(true);

    setTimeout(function () {
      var feed = $('#artsFeed');
      if (!feed) return;
      feed.onscroll = function () {
        if (feed.scrollTop + feed.clientHeight > feed.scrollHeight - feed.clientHeight * 1.2) loadArts(false);
      };
    }, 60);
  }

  function loadArts(first) {
    if (ARTS.loading || (!first && ARTS.done)) return;
    ARTS.loading = true;
    var gen = ARTS.gen;
    api('/api/bh/arts', { tag: ARTS.tag, page: ARTS.page }).then(function (d) {
      if (gen !== ARTS.gen) return;
      var feed = $('#artsFeed');
      if (!feed) return;
      var items = d.items || [];
      if (first) feed.innerHTML = '';
      if (!items.length) {
        ARTS.done = true;
        if (first) feed.innerHTML = '<div class="acard"><div class="ainfo"><h3>这一类暂时没有作品</h3><p class="ablurb">换个标签看看</p></div></div>';
        return;
      }
      var h = '';
      for (var i = 0; i < items.length; i++) h += artCard(items[i]);
      feed.insertAdjacentHTML('beforeend', h);
      ARTS.page++;
      if (ARTS.page > (d.totalPages || 1)) ARTS.done = true;
    }).catch(function (e) {
      var feed = $('#artsFeed');
      if (feed && first) feed.innerHTML = '<div class="acard"><div class="ainfo"><h3>没连上</h3><p class="ablurb">' + esc(e.msg || '线路暂时不通') + '</p></div></div>';
    }).then(function () { ARTS.loading = false; });
  }

  /* ---------------- 阅读页（上滑翻页） ---------------- */
  function splitPages(text, per) {
    var paras = String(text || '').split('\n');
    var pages = [], cur = '';
    function flush() { if (cur) { pages.push(cur); cur = ''; } }
    for (var i = 0; i < paras.length; i++) {
      var p = paras[i].trim();
      if (!p) continue;
      while (p.length > per) {
        var cut = per;
        var idx = Math.max(p.lastIndexOf('。', per), p.lastIndexOf('！', per), p.lastIndexOf('？', per));
        if (idx > per * 0.5) cut = idx + 1;
        flush();
        pages.push(p.slice(0, cut));
        p = p.slice(cut);
      }
      if (cur && (cur.length + p.length + 1) > per) flush();
      cur += (cur ? '\n' : '') + p;
    }
    flush();
    return pages.length ? pages : ['（这篇没有正文）'];
  }

  function renderReader(id) {
    var v = $('#view-reader');
    v.innerHTML =
      '<div class="rd-head">' +
        '<button class="icon-btn" id="rdBack"><svg><use href="#i-back"/></svg></button>' +
        '<div class="rd-t" id="rdTitle">加载中…</div>' +
        '<span class="rd-ind" id="rdInd">–</span>' +
      '</div>' +
      '<div class="rd-body" id="rdBody"><div class="rd-loading"><div class="ring"></div></div></div>';
    $('#rdBack').onclick = function () { history.back(); };

    api('/api/bh/art', { id: id }).then(function (d) {
      if (!d.ok) throw { msg: d.msg || '这篇打不开' };
      $('#rdTitle').textContent = d.name || '精品作品';
      document.title = (d.name || '精品作品') + ' · 555影库';
      var pages = splitPages(d.content, 460);
      var body = $('#rdBody');
      var ind = $('#rdInd');
      var h = '';
      for (var i = 0; i < pages.length; i++) {
        var ps = pages[i].split('\n');
        var ph = '';
        for (var j = 0; j < ps.length; j++) ph += '<p>' + esc(ps[j]) + '</p>';
        h += '<section class="rd-page">' +
          '<div class="rd-meta">' + esc((d.cls && d.cls[0]) || '精品作品') + '</div>' +
          (i === 0 ? '<h1>' + esc(d.name) + '</h1>' : '') +
          '<div class="rd-text">' + ph + '</div>' +
          '<div class="rd-foot">' + (i < pages.length - 1 ? '<svg><use href="#i-up"/></svg>上滑翻页' : '—— 完 ——') + '</div>' +
        '</section>';
      }
      body.innerHTML = h;
      if (ind) ind.textContent = '1/' + pages.length;
      body.onscroll = function () {
        var n = Math.round(body.scrollTop / (body.clientHeight || 1));
        if (ind) ind.textContent = Math.min(pages.length, n + 1) + '/' + pages.length;
      };
      /* 点右半边往后翻一页 */
      body.onclick = function (ev) {
        if (ev.target && ev.target.tagName === 'A') return;
        if (ev.clientX < (window.innerWidth || 400) * 0.35) return;
        var idx = Math.round(body.scrollTop / (body.clientHeight || 1));
        if (idx < pages.length - 1) body.scrollTo({ top: (idx + 1) * body.clientHeight, behavior: 'smooth' });
      };
    }).catch(function (e) {
      var body = $('#rdBody');
      if (body) body.innerHTML = '<div class="rd-loading"><p>' + esc(e.msg || '加载失败') + '</p><button class="btn btn-ghost" onclick="history.back()">返回</button></div>';
    });
  }

  /* ---------------- 播放器 ---------------- */
  var P = null;
  function renderPlayer(id, q) {
    showView('player');
    var v = $('#view-player');
    var sid = parseInt(q.sid, 10) || 1;
    var eid = parseInt(q.eid, 10) || 1;
    v.innerHTML = '<div class="pl-wrap"><div class="pl-loading"><div class="ring"></div></div></div>';
    api(q.src === 'bh' ? '/api/bh/vod' : '/api/detail', { id: id }).then(function (d) {
      if (!d.ok) throw { msg: d.msg || '详情没打开' };
      if (q.src === 'bh') d = bhToPlayer(d);
      var srcs = d.sources || [];
      var si = 0;
      for (var i = 0; i < srcs.length; i++) if (String(srcs[i].sid) === String(sid)) si = i;
      P = {
        id: id, name: d.name, pic: d.pic, srcs: srcs, si: si, ei: 0, forceProxy: (q.proxy === '1'),
        video: null, hls: null, retry: 0, useProxy: store.get('proxy', false)
      };
      var src = srcs[si] || srcs[0];
      if (!src) throw { msg: '这部没有可播线路' };
      if (q.proxy === '1') P.useProxy = true;
      P.si = si;
      for (var j = 0; j < src.eps.length; j++) if (String(src.eps[j].eid) === String(eid)) P.ei = j;
      buildPlayerDom(d, src);
      loadEpisode();
    }).catch(function (e) {
      v.innerHTML = '<div class="pl-err"><p>' + esc(e.msg || '加载失败') + '</p><small>返回换一条线路试试</small>' +
        '<button class="btn btn-ghost" onclick="history.back()">返回</button></div>';
    });
  }

  function buildPlayerDom(d, src) {
    var v = $('#view-player');
    v.innerHTML =
      '<div class="pl-wrap" id="plWrap">' +
        '<video id="plVideo" playsinline webkit-playsinline x5-playsinline preload="meta"></video>' +
        '<div class="pl-layer" id="plLayer">' +
          '<div class="pl-top"><button class="icon-btn" id="plBack"><svg><use href="#i-back"/></svg></button>' +
            '<div class="t" id="plTitle">' + esc(d.name) + '<span class="s" id="plEp"></span></div>' +
            '<button class="icon-btn" id="plListBtn"><svg><use href="#i-list"/></svg></button></div>' +
          '<div class="pl-center"><button class="pl-side" id="plPrev"><svg><use href="#i-back"/></svg></button>' +
            '<button class="pl-big" id="plToggle"><svg><use href="#i-play"/></svg></button>' +
            '<button class="pl-side" id="plNext"><svg><use href="#i-next"/></svg></button></div>' +
          '<div class="pl-bottom">' +
            '<div class="pl-prog" id="plProg"><div class="track"><div class="buf" id="plBuf"></div>' +
              '<div class="cur" id="plCur"></div><div class="dot" id="plDot"></div></div></div>' +
            '<div class="pl-btns"><span class="time" id="plTime">00:00 / 00:00</span>' +
              '<span class="sp"></span>' +
              '<div class="pl-rate"><button class="pl-btn" id="plRate">1.0x</button>' +
                '<div class="menu" id="plRateMenu"><div data-r="0.75">0.75x</div><div data-r="1" class="on">1.0x</div><div data-r="1.25">1.25x</div><div data-r="1.5">1.5x</div><div data-r="2">2.0x</div></div></div>' +
              '<button class="pl-btn" id="plSource">线路</button>' +
              '<button class="pl-btn" id="plFull"><svg><use href="#i-full"/></svg></button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="pl-overlay-bg" id="plMask"></div>' +
        '<div class="pl-drawer" id="plDrawer"><div class="dh"><h4>选集</h4>' +
          '<button class="icon-btn" id="plDrawerClose"><svg><use href="#i-close"/></svg></button></div>' +
          '<div class="db" id="plDrawerBody"></div></div>' +
        '<div class="pl-hud" id="plHud"></div>' +
      '</div>';

    P.video = $('#plVideo');
    bindPlayerEvents();
    $('#plBack').onclick = function () { stopPlayer(); history.back(); };
    $('#plListBtn').onclick = openDrawer;
    $('#plDrawerClose').onclick = closeDrawer;
    $('#plMask').onclick = closeDrawer;
    $('#plToggle').onclick = togglePlay;
    $('#plNext').onclick = function () { nextEp(1); };
    $('#plPrev').onclick = function () { nextEp(-1); };
    $('#plFull').onclick = toggleFull;
    $('#plRate').onclick = function (e) { e.stopPropagation(); $('#plRateMenu').className = 'menu' + ($('#plRateMenu').className.indexOf('on') >= 0 ? '' : ' on'); };
    $('#plRateMenu').onclick = function (e) {
      var r = e.target.getAttribute('data-r');
      if (!r) return;
      P.video.playbackRate = parseFloat(r);
      $('#plRate').textContent = parseFloat(r).toFixed(2).replace(/0$/, '') + 'x';
      $$('#plRateMenu div').forEach(function (x) { x.className = x.getAttribute('data-r') === r ? 'on' : ''; });
      this.className = 'menu';
    };
    $('#plSource').onclick = function () {
      var i = P.si + 1;
      if (i >= P.srcs.length) i = 0;
      switchSource(i);
    };
    // 手势
    var wrap = $('#plWrap');
    var layer = $('#plLayer');
    var gest = document.createElement('div');
    gest.className = 'pl-gest';
    wrap.appendChild(gest);
    bindGestures(gest, layer);
    // 自动隐藏控制栏
    P.hideTimer = null;
    function showCtl() {
      layer.className = 'pl-layer';
      clearTimeout(P.hideTimer);
      P.hideTimer = setTimeout(function () {
        if (alive() && !P.video.paused) layer.className = 'pl-layer hide';
      }, 4000);
    }
    P.showCtl = showCtl;
    gest.addEventListener('click', function () {
      if (layer.className.indexOf('hide') >= 0) { layer.className = 'pl-layer'; if (P.showCtl) P.showCtl(); }
      else { layer.className = 'pl-layer hide'; clearTimeout(P.hideTimer); }
    });
    layer.addEventListener('click', function () { showCtl(); });
    showCtl();
  }

  function alive() { return !!(P && P.video); }
  function bindPlayerEvents() {
    var vd = P.video;
    vd.addEventListener('loadedmetadata', function () {
      if (!alive()) return;
      $('#plTime').textContent = '00:00 / ' + fmt(vd.duration);
      var last = store.get('pos:' + posKey(), 0);
      if (last > 5 && last < vd.duration - 10) { vd.currentTime = last; }
    });
    vd.addEventListener('timeupdate', function () {
      if (!alive() || P.dragging) return;
      var d = vd.duration || 0;
      var p = d ? (vd.currentTime / d * 100) : 0;
      $('#plCur').style.width = p + '%';
      $('#plDot').style.left = p + '%';
      $('#plTime').textContent = fmt(vd.currentTime) + ' / ' + fmt(d);
      try {
        if (vd.buffered.length) $('#plBuf').style.width = (vd.buffered.end(vd.buffered.length - 1) / d * 100) + '%';
      } catch (e) {}
      if (!P.saveAt || Date.now() - P.saveAt > 5000) { P.saveAt = Date.now(); saveProgress(); }
    });
    vd.addEventListener('play', function () { if (!alive()) return; $('#plToggle').innerHTML = '<svg><use href="#i-pause"/></svg>'; if (P.showCtl) P.showCtl(); });
    vd.addEventListener('pause', function () { if (!alive()) return; $('#plToggle').innerHTML = '<svg><use href="#i-play"/></svg>'; var l = $('#plLayer'); if (l) l.className = 'pl-layer'; });
    vd.addEventListener('waiting', function () { loading(true); });
    vd.addEventListener('playing', function () { loading(false); });
    // 自检用：地址里带 probe=1 时把播放状态写进标题，方便无头浏览器核对
    if (location.hash.indexOf('probe=1') >= 0) {
      var probe = function () {
        if (!alive()) return;
        document.title = 'PROBE ' + (P.video.videoWidth || 0) + 'x' + (P.video.videoHeight || 0) +
          ' t=' + Math.floor(P.video.currentTime * 10) / 10 + ' rs=' + P.video.readyState + ' paused=' + P.video.paused +
          ' lv=' + (P.hls ? P.hls.levels.length : -1) + ' err=' + (window.__hlsErr || 'none') + ' buf=' + (P.video.buffered.length ? P.video.buffered.end(0).toFixed(1) : 0);
      };
      setInterval(probe, 700);
      probe();
    }
    vd.addEventListener('canplay', function () { loading(false); });
    vd.addEventListener('ended', function () { if (!alive()) return; nextEp(1, true); });
    vd.addEventListener('error', function () { if (!alive()) return; handlePlayError(); });
    // 进度条拖动
    var prog = $('#plProg');
    function seekTo(clientX) {
      var r = prog.getBoundingClientRect();
      var p = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
      var d = vd.duration || 0;
      $('#plCur').style.width = (p * 100) + '%';
      $('#plDot').style.left = (p * 100) + '%';
      $('#plTime').textContent = fmt(p * d) + ' / ' + fmt(d);
      return p * d;
    }
    function startDrag(e) {
      if (!alive()) return;
      P.dragging = true;
      var x = e.touches ? e.touches[0].clientX : e.clientX;
      seekTo(x);
      e.preventDefault();
    }
    function moveDrag(e) {
      if (!alive() || !P.dragging) return;
      var x = e.touches ? e.touches[0].clientX : e.clientX;
      P.dragTarget = seekTo(x);
      e.preventDefault();
    }
    function endDrag(e) {
      if (!alive() || !P.dragging) return;
      P.dragging = false;
      if (P.dragTarget != null) { vd.currentTime = P.dragTarget; P.dragTarget = null; }
    }
    prog.addEventListener('mousedown', startDrag);
    document.addEventListener('mousemove', moveDrag);
    document.addEventListener('mouseup', endDrag);
    prog.addEventListener('touchstart', startDrag, { passive: false });
    prog.addEventListener('touchmove', moveDrag, { passive: false });
    prog.addEventListener('touchend', endDrag);
  }
  function loading(on) {
    var w = $('#plWrap');
    if (!w) return;
    var el = $('.pl-loading', w);
    if (on && !el) {
      var d = document.createElement('div');
      d.className = 'pl-loading';
      d.innerHTML = '<div class="ring"></div>';
      w.appendChild(d);
    } else if (!on && el) {
      el.parentNode.removeChild(el);
    }
  }
  function posKey() { return P ? (P.id + ':' + curSrc().sid + ':' + curEp().eid) : ''; }
  function curSrc() { return (P && P.srcs[P.si]) || { eps: [] }; }
  function curEp() { return curSrc().eps[(P && P.ei) || 0] || { name: '', eid: 1 }; }

  function saveProgress() {
    if (!P || !P.video || !P.video.duration) return;
    var key = posKey();
    store.set('pos:' + key, Math.floor(P.video.currentTime));
    var hist = store.get('hist', []);
    var idx = -1;
    for (var i = 0; i < hist.length; i++) if (String(hist[i].id) === String(P.id)) idx = i;
    var item = { id: P.id, name: P.name, pic: P.pic, sid: curSrc().sid, eid: curEp().eid, epName: curEp().name, ts: Date.now() };
    if (idx >= 0) hist.splice(idx, 1);
    hist.unshift(item);
    store.set('hist', hist.slice(0, 60));
    store.set('last:' + P.id, { sid: curSrc().sid, eid: curEp().eid, epName: curEp().name });
  }

  function loadEpisode() {
    if (!alive()) return;
    var src = curSrc(), ep = curEp();
    if (!ep) return;
    loading(true);
    $('#plEp').textContent = ' · ' + src.name + ' · ' + ep.name;
    if (ep.u) { P.url = ep.u; P.nextPath = ''; return playUrl(ep.u); }
    if (!ep.h) return;
    api('/api/play', { path: ep.h }).then(function (d) {
      if (!d.ok) throw { msg: d.msg || '没有播放地址' };
      P.url = d.url;
      P.nextPath = d.next || '';
      playUrl(d.url);
    }).catch(function (e) {
      loading(false);
      showErr(e.msg || '地址取不到');
    });
  }

  function playUrl(url) {
    if (!alive()) return;
    var vd = P.video;
    var useProxy = !!P.useProxy;
    var src2 = useProxy ? ('/api/hls?u=' + encodeURIComponent(url)) : url;
    window.__hlsErr = '';
    destroyHls();
    vd.pause();
    vd.removeAttribute('src');
    vd.load();
    if (window.Hls && Hls.isSupported && Hls.isSupported()) {
      var hls = new Hls({
        maxBufferLength: 30, maxMaxBufferLength: 60, enableWorker: true,
        lowLatencyMode: false, backBufferLength: 30, manifestLoadingTimeOut: 15000,
        manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 2, fragLoadingMaxRetry: 3
      });
      P.hls = hls;
      hls.on(Hls.Events.ERROR, function (evt, data) {
        if (data) window.__hlsErr = (data.type || '') + ':' + (data.details || '') + ':' + (data.response && data.response.code || '');
        if (data && data.fatal) handlePlayError();
      });
      hls.loadSource(src2);
      hls.attachMedia(vd);
      hls.on(Hls.Events.MANIFEST_PARSED, function () { vd.play().catch(function () {}); });
    } else if (vd.canPlayType('application/vnd.apple.mpegurl')) {
      vd.src = src2;
      vd.addEventListener('loadedmetadata', function once() {
        vd.removeEventListener('loadedmetadata', once);
        vd.play().catch(function () {});
      });
    } else {
      showErr('这个浏览器不支持 m3u8 播放');
    }
  }
  function destroyHls() {
    if (P && P.hls) { try { P.hls.destroy(); } catch (e) {} P.hls = null; }
  }
  function handlePlayError() {
    loading(false);
    if (!alive()) return;
    P.retry = (P.retry || 0) + 1;
    if (P.retry === 1 && !P.useProxy) {
      P.useProxy = true;
      toast('直连被挡，自动走代理重试');
      playUrl(P.url);
      return;
    }
    if (P.retry === 2 && P.useProxy && !(P.origProxy)) {
      // 代理也不行，试试切回直连（有些线路只有浏览器能过）
      P.useProxy = false;
      toast('换直连再试一次');
      playUrl(P.url);
      return;
    }
    if (P.retry <= 3) { toast('这条线路不行，自动换线'); switchSource((P.si + 1) % P.srcs.length, true); return; }
    showErr('这条片源暂时播不了');
  }
  function showErr(msg) {
    var w = $('#plWrap');
    if (!w || $('.pl-err', w)) return;
    var d = document.createElement('div');
    d.className = 'pl-err';
    d.innerHTML = '<p>' + esc(msg) + '</p><small>换条线路或换一集试试</small>' +
      '<div><button class="btn btn-main" id="errNextSrc">换线路</button> ' +
      '<button class="btn btn-ghost" id="errBack">返回</button></div>';
    w.appendChild(d);
    $('#errNextSrc').onclick = function () { w.removeChild(d); P.retry = 0; switchSource((P.si + 1) % P.srcs.length, true); };
    $('#errBack').onclick = function () { stopPlayer(); history.back(); };
  }
  function switchSource(i, keepEp) {
    if (!alive()) return;
    P.si = i; P.retry = 0;
    var src = curSrc();
    var idx = keepEp ? Math.min(P.ei, src.eps.length - 1) : 0;
    P.ei = idx;
    toast('已切换到 ' + src.name);
    loadEpisode();
  }
  function nextEp(dir, auto) {
    if (!alive()) return;
    var src = curSrc();
    var n = P.ei + dir;
    if (n < 0) { toast('已经是第一集'); return; }
    if (n >= src.eps.length) {
      if (auto) toast('已经是最后一集');
      return;
    }
    P.ei = n; P.retry = 0;
    loadEpisode();
  }
  function togglePlay() {
    if (!alive()) return;
    var vd = P.video;
    if (vd.paused) { vd.play().catch(function () {}); if (P.showCtl) P.showCtl(); }
    else vd.pause();
  }
  function toggleFull() {
    if (!alive()) return;
    var el = $('#plWrap');
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
    } else {
      var fn = el.requestFullscreen || el.webkitRequestFullscreen || P.video.webkitEnterFullscreen;
      if (fn) { try { fn.call(el); } catch (e) { try { fn.call(P.video); } catch (e2) {} } }
      else toast('这个设备不支持全屏');
    }
  }
  function openDrawer() {
    if (!alive()) return;
    var src = curSrc();
    var h = '<div class="src-bar" id="drawerSrcBar">';
    for (var i = 0; i < P.srcs.length; i++) h += '<button class="src' + (i === P.si ? ' on' : '') + '" data-i="' + i + '">' + esc(P.srcs[i].name) + '<small>' + P.srcs[i].count + '</small></button>';
    h += '</div><div class="eps" id="drawerEps">';
    for (var j = 0; j < src.eps.length; j++) {
      h += '<button class="ep' + (j === P.ei ? ' on' : '') + '" data-ei="' + j + '">' + esc(src.eps[j].name) + '</button>';
    }
    h += '</div>';
    $('#plDrawerBody').innerHTML = h;
    $('#plDrawer').className = 'pl-drawer on';
    $('#plMask').className = 'pl-overlay-bg on';
    $('#drawerSrcBar').onclick = function (e) {
      var t = e.target;
      while (t && t.className && t.className.indexOf('src') < 0) t = t.parentNode;
      if (!t || !t.getAttribute) return;
      var i = parseInt(t.getAttribute('data-i'), 10) || 0;
      P.si = i; P.ei = 0; P.retry = 0;
      closeDrawer(); loadEpisode();
    };
    $('#drawerEps').onclick = function (e) {
      var t = e.target;
      while (t && t.className && t.className.indexOf('ep') < 0) t = t.parentNode;
      if (!t || !t.getAttribute) return;
      P.ei = parseInt(t.getAttribute('data-ei'), 10) || 0; P.retry = 0;
      closeDrawer(); loadEpisode();
    };
  }
  function closeDrawer() {
    var d = $('#plDrawer'); if (d) d.className = 'pl-drawer';
    var m = $('#plMask'); if (m) m.className = 'pl-overlay-bg';
  }
  function stopPlayer() {
    if (!P) return;
    clearTimeout(P.hideTimer);
    saveProgress();
    destroyHls();
    try { P.video.pause(); } catch (e) {}
    P = null;
  }

  function bindGestures(zone, layer) {
    var sx = 0, sy = 0, st = 0, mode = '', baseVal = 0, targetTime = 0, lastTap = 0, moved = false;
    var hud = $('#plHud');
    function showHud(txt) {
      if (!hud) return;
      hud.textContent = txt; hud.className = 'pl-hud on';
      clearTimeout(hud._t);
      hud._t = setTimeout(function () { hud.className = 'pl-hud'; }, 700);
    }
    var brightLayer = document.createElement('div');
    brightLayer.style.cssText = 'position:absolute;inset:0;background:#000;opacity:0;pointer-events:none;z-index:2';
    $('#plWrap').appendChild(brightLayer);

    zone.addEventListener('touchstart', function (e) {
      if (!alive() || e.touches.length > 1) return;
      var t = e.touches[0];
      sx = t.clientX; sy = t.clientY; st = Date.now(); moved = false;
      mode = t.clientX < window.innerWidth / 2 ? 'bright' : 'vol';
      baseVal = mode === 'vol' ? (P.video.volume || 0) : parseFloat(store.get('bright', 1)) || 1;
    }, { passive: true });

    zone.addEventListener('touchmove', function (e) {
      if (!alive() || e.touches.length > 1) return;
      var t = e.touches[0];
      var dx = t.clientX - sx, dy = t.clientY - sy;
      if (!moved && Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      moved = true;
      if (Math.abs(dx) > Math.abs(dy)) {
        // 横滑：快进快退
        var delta = dx / (window.innerWidth * 0.8) * Math.min(180, P.video.duration || 180);
        targetTime = Math.min((P.video.duration || 0), Math.max(0, P.video.currentTime + delta));
        showHud((delta > 0 ? '▶ ' : '◀ ') + fmt(targetTime) + ' / ' + fmt(P.video.duration || 0));
        e.preventDefault();
      } else {
        if (mode === 'vol') {
          var nv = Math.min(1, Math.max(0, baseVal - dy / (window.innerHeight * 0.6)));
          P.video.volume = nv;
          showHud('音量 ' + Math.round(nv * 100) + '%');
        } else {
          var nb = Math.min(1, Math.max(0.15, baseVal - dy / (window.innerHeight * 0.6)));
          brightLayer.style.opacity = String(1 - nb);
          showHud('亮度 ' + Math.round(nb * 100) + '%');
          store.set('bright', nb);
        }
        e.preventDefault();
      }
    }, { passive: false });

    zone.addEventListener('touchend', function (e) {
      if (!alive()) { moved = false; return; }
      if (moved && targetTime) {
        P.video.currentTime = targetTime;
        targetTime = 0;
      } else if (!moved && Date.now() - st < 250) {
        var now = Date.now();
        if (now - lastTap < 300) { togglePlay(); lastTap = 0; }
        else { lastTap = now; setTimeout(function () { if (lastTap) { lastTap = 0; if (layer.className.indexOf('hide') >= 0) { layer.className = 'pl-layer'; if (P.showCtl) P.showCtl(); } } }, 320); }
      }
      moved = false;
      setTimeout(function () { brightLayer.style.opacity = '0'; }, 200);
    }, { passive: true });
  }

  /* ---------------- 搜索 ---------------- */
  var SR = { page: 1, wd: '', loading: false, ended: false };
  function openSearch() {
    $('#searchPanel').hidden = false;
    renderSearchHome();
    setTimeout(function () { $('#searchInput').focus(); }, 100);
  }
  function closeSearch() { $('#searchPanel').hidden = true; }
  function renderSearchHome() {
    var hist = store.get('search', []);
    var h = '';
    if (hist.length) {
      h += '<div class="tip-line">搜索历史 <span style="float:right;color:var(--acc)" id="clearSch">清空</span></div><div class="chip-row">';
      hist.forEach(function (w) { h += '<button class="hist-chip" data-w="' + esc(w) + '">' + esc(w) + '</button>'; });
      h += '</div>';
    }
    h += '<div class="tip-line">大家都在搜</div><div class="chip-row">' +
      ['狂飙', '庆余年', '三体', '孤注一掷', '漫长的季节', '怒潮', '封神', '偷偷藏不住'].map(function (w) {
        return '<button class="hist-chip" data-w="' + w + '">' + w + '</button>';
      }).join('') + '</div>';
    h += '<div id="searchResult"><div class="empty"><b>输入片名开始搜</b>支持剧名、演员名</div></div>';
    var body = $('#searchBody');
    body.innerHTML = h;
    $$('.hist-chip', body).forEach(function (b) {
      b.onclick = function () { $('#searchInput').value = b.getAttribute('data-w'); doSearch(); };
    });
    var cs = $('#clearSch');
    if (cs) cs.onclick = function () { store.del('search'); renderSearchHome(); };
  }
  function doSearch() {
    var wd = ($('#searchInput').value || '').trim();
    if (!wd) return;
    SR = { page: 1, wd: wd, loading: false, ended: false };
    var hist = store.get('search', []);
    if (hist.indexOf(wd) < 0) hist.unshift(wd);
    store.set('search', hist.slice(0, 12));
    $('#searchResult').innerHTML = '<div class="grid" id="srGrid">' + skeletonCards(6) + '</div>';
    searchPage();
  }
  function searchPage() {
    if (SR.loading || SR.ended) return;
    SR.loading = true;
    api('/api/search', { wd: SR.wd, page: SR.page }).then(function (d) {
      SR.loading = false;
      if (!d.ok) { $('#searchResult').innerHTML = '<div class="empty"><b>没搜到</b>' + esc(d.msg || '') + '</div>'; return; }
      var grid = $('#srGrid');
      if (SR.page === 1) {
        if (!d.items.length) { $('#searchResult').innerHTML = '<div class="empty"><b>没有找到「' + esc(SR.wd) + '」</b>换个关键词试试</div>'; return; }
        grid.innerHTML = cardsHTML(d.items);
      } else {
        grid.insertAdjacentHTML('beforeend', cardsHTML(d.items));
      }
      bindLazy($('#searchResult'));
      if (!d.page || !d.page.next || !d.items.length) {
        SR.ended = true;
        grid.insertAdjacentHTML('afterend', '<div class="end-tip">到底啦</div>');
      } else {
        SR.page++;
      }
    }).catch(function (e) {
      SR.loading = false;
      if (SR.page === 1) $('#searchResult').innerHTML = '<div class="empty"><b>搜索失败</b>' + esc(e.msg || '') + '</div>';
    });
  }

  /* ---------------- 设置 ---------------- */
  function openSettings() {
    var p = $('#setPanel');
    p.hidden = false;
    $('#setBody').innerHTML = '<div class="set-row"><h4>正在读取线路状态…</h4></div>';
    api('/api/status').then(function (d) {
      APP.nav = d.nav || []; APP.extra = d.extra || [];
      var h = '<div class="set-row"><h4>片源线路</h4><p>程序会自动探测主域名，连不上时自动切到备用域名。也可以自己改，一行一个。</p>';
      h += '<textarea class="set-input" id="domInput" rows="4">' + esc((d.domains || []).join('\n')) + '</textarea>' +
        '<div><button class="set-btn pri" id="btnSaveDom">保存并重新探测</button>' +
        '<button class="set-btn" id="btnDiscover">自动寻找可用域名</button></div></div>';
      h += '<div class="set-row"><h4>线路状态</h4>';
      (d.health || []).forEach(function (x) {
        h += '<div class="set-dom"><span class="st ' + (x.ok ? 'ok' : (x.bad ? 'bad' : '')) + '"></span>' +
          '<span>' + esc(x.domain) + (d.domain === x.domain ? ' · 当前使用' : '') + '</span>' +
          '<span class="ms">' + (x.ok ? x.ms + 'ms' : (x.err || '不通')) + '</span></div>';
      });
      if (!(d.health || []).length) h += '<p>还没探测过，点上面的按钮试一次。</p>';
      h += '</div>';
      h += '<div class="set-row"><h4>播放设置</h4><p>有些线路直连会被 CDN 挡，打开代理更稳；正常情况不用开。</p>' +
        '<button class="set-btn" id="btnProxy">' + (store.get('proxy', false) ? '播放代理：已开启' : '播放代理：已关闭') + '</button></div>';
      h += '<div class="set-row"><h4>关于</h4><p>555影库纯净版 v' + esc(d.version) + ' · 只做干净界面，不带任何广告和外链。<br>片源来自公开网络，仅供个人学习测试。</p></div>';
      $('#setBody').innerHTML = h;
      $('#btnSaveDom').onclick = function () {
        var arr = ($('#domInput').value || '').split(/\n+/).map(function (x) { return x.trim(); }).filter(Boolean);
        if (!arr.length) { toast('至少填一个域名'); return; }
        toast('正在重新探测…');
        xhr('/api/domains', { method: 'POST', body: JSON.stringify({ domains: arr }) }).then(function (r) {
          toast(r.ok ? ('已切换到 ' + r.domain) : '没连上，检查下域名');
          updateDomBadge();
          setTimeout(openSettings, 400);
        }).catch(function () { toast('保存失败'); });
      };
      $('#btnDiscover').onclick = function () {
        toast('正在全网寻找可用域名，稍等…');
        api('/api/discover').then(function (r) {
          toast(r.domains && r.domains.length ? ('找到 ' + r.domains.length + ' 个可用域名') : '暂时没找到');
          if (r.domains && r.domains.length) { DM_DISCOVERED = r.domains; updateDomBadge(); }
          setTimeout(openSettings, 600);
        }).catch(function () { toast('查找失败'); });
      };
      $('#btnProxy').onclick = function () {
        var v = !store.get('proxy', false);
        store.set('proxy', v);
        if (P) { P.useProxy = v; }
        this.textContent = v ? '播放代理：已开启' : '播放代理：已关闭';
        toast(v ? '已开启，播放更稳（略耗服务器流量）' : '已关闭');
      };
    });
  }
  var DM_DISCOVERED = [];
  function updateDomBadge() {
    api('/api/status').then(function (d) {
      APP.nav = d.nav || []; APP.extra = d.extra || [];
      var el = $('#domStatus');
      el.className = 'dom-status ' + (d.domain ? 'ok' : 'bad');
      $('em', el).textContent = d.domain || '未连接';
    }).catch(function () {
      var el = $('#domStatus');
      el.className = 'dom-status bad';
      $('em', el).textContent = '未连接';
    });
  }

  /* ---------------- TV / 键盘 ---------------- */
  function focusables() {
    var list = $$('.card, .qn, .fchip, .ep, .src, .btn, .pl-btn, .icon-btn, .hist-chip, .set-btn');
    return list.filter(function (el) {
      if (el.offsetParent === null) return false;
      var r = el.getBoundingClientRect();
      return r.width > 4 && r.height > 4;
    });
  }
  function moveFocus(dir) {
    var els = focusables();
    if (!els.length) return;
    var cur = document.activeElement;
    var i = els.indexOf(cur);
    if (i < 0) { els[0].focus(); markFocus(); return; }
    var r0 = cur.getBoundingClientRect();
    var cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
    var best = null, bestScore = 1e9;
    for (var k = 0; k < els.length; k++) {
      if (k === i) continue;
      var r = els[k].getBoundingClientRect();
      var dx = (r.left + r.width / 2) - cx;
      var dy = (r.top + r.height / 2) - cy;
      var ok = false, score = 0;
      if (dir === 'left') { ok = dx < -4; score = Math.abs(dx) + Math.abs(dy) * 2.2; }
      if (dir === 'right') { ok = dx > 4; score = Math.abs(dx) + Math.abs(dy) * 2.2; }
      if (dir === 'up') { ok = dy < -4; score = Math.abs(dy) + Math.abs(dx) * 2.2; }
      if (dir === 'down') { ok = dy > 4; score = Math.abs(dy) + Math.abs(dx) * 2.2; }
      if (ok && score < bestScore) { bestScore = score; best = els[k]; }
    }
    if (best) { best.focus(); markFocus(); }
  }
  function markFocus() {
    $$('.focused').forEach(function (e) { e.className = e.className.replace(/\s*focused/g, ''); });
    var a = document.activeElement;
    if (a && a.className && a.className.indexOf('card') >= 0) a.className += ' focused';
  }
  document.addEventListener('keydown', function (e) {
    var k = e.key;
    if ($('#searchPanel').hidden === false && k === 'Escape') { closeSearch(); return; }
    if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
      moveFocus(k.replace('Arrow', '').toLowerCase());
      e.preventDefault();
    } else if (k === 'Escape' || k === 'Backspace') {
      if (!$('#setPanel').hidden) { $('#setPanel').hidden = true; return; }
      if (document.location.hash && document.location.hash !== '#/') { history.back(); e.preventDefault(); }
    } else if (k === 'Enter') {
      var a = document.activeElement;
      if (a && (a.tagName === 'BUTTON' || a.tagName === 'A')) { /* 原生点击 */ }
    }
  });

  /* ---------------- 事件绑定 ---------------- */
  function bindGlobal() {
    if (APP.bound) return;
    APP.bound = true;
    $('#btnSearch').onclick = openSearch;
    $('#btnSearchClose').onclick = closeSearch;
    $('#searchInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') doSearch(); });
    $('#searchInput').addEventListener('input', function () { if (!this.value) renderSearchHome(); });
    $('#domStatus').onclick = openSettings;
    $('#btnSetClose').onclick = function () { $('#setPanel').hidden = true; };
    $('#btnBack').onclick = function () { history.back(); };
    $('#btnLogo').onclick = function () { location.hash = '#/'; };
    window.addEventListener('hashchange', router);
    window.addEventListener('scroll', function () {
      var tb = $('#topbar');
      if (!tb) return;
      if ((window.pageYOffset || 0) > 40) tb.className = 'solid';
      else tb.className = '';
    }, { passive: true });
    // 搜索面板滚动加载
    $('#searchBody').addEventListener('scroll', function () {
      var el = this;
      if (el.scrollHeight - (el.scrollTop + el.clientHeight) < 300) searchPage();
    }, { passive: true });
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    bindGlobal();
    updateDomBadge();
    api('/api/status').then(function (d) {
      APP.nav = d.nav || []; APP.extra = d.extra || [];
      if (d.domain) {
        var el = $('#domStatus');
        el.className = 'dom-status ok';
        $('em', el).textContent = d.domain;
      }
    }).catch(function () {});
    router();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
