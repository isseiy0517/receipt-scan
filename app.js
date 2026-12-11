// 領収書スキャン：撮影画面。写真はGoogle側の受け取り役へ直接送る。この置き場所には何も送られない。
(function () {
  'use strict';

  var BUILD = 4;                     // version.txt・index.html の ?v= と同じ数にする。上げて公開すると、iPadが自分で読み直す
  var VERSION = 'お試し' + BUILD;
  var IDLE_MS = 30 * 60 * 1000;      // 30分さわらなければ、作業者の選択にもどす
  var SEND_LIMIT_MS = 90 * 1000;
  var RETRY_MS = [5000, 15000, 30000];
  var SHOTS = 5, SHOT_WAIT = 250, SHOT_GAP = 160;   // 1回の撮影で見るコマ数・押した時のゆれが収まるまで・コマの間（ミリ秒）
  var $ = function (id) { return document.getElementById(id); };
  var VIEWS = ['message', 'home', 'pick', 'shoot', 'check', 'fix', 'saving', 'done', 'fail'];
  var S = { view: '', workers: [], companies: [], worker: null, company: null, today: 0, photo: null, busy: false, stream: null, sending: false, tries: 0, timer: 0, touched: Date.now(), day: new Date().toDateString(), lastSec: '', cropSec: '' };

  /* ---------- 画面の切り替え ---------- */

  function show(name) {
    S.view = name;
    VIEWS.forEach(function (v) { $('v-' + v).hidden = v !== name; });
    each('.js-company', function (e) { e.textContent = S.company ? S.company.name : ''; });
    each('.js-worker', function (e) { e.textContent = S.worker ? S.worker.name : ''; });
    each('.js-today', function (e) { e.textContent = S.today; });
    window.scrollTo(0, 0);
  }
  function each(q, f) { Array.prototype.forEach.call(document.querySelectorAll(q), f); }
  function message(title, text, label, fn, subLabel, subFn) {
    $('msg-title').textContent = title;
    $('msg-text').textContent = text || '';
    button($('msg-button'), label, fn);
    button($('msg-sub'), subLabel, subFn);
    show('message');
  }
  function button(b, label, fn) { b.hidden = !label; b.textContent = label || ''; b.onclick = fn || null; }

  /* ---------- 端末に残すもの ---------- */

  function load(k) { try { return localStorage.getItem('rs-' + k); } catch (e) { return null; } }
  function store(k, v) { localStorage.setItem('rs-' + k, v); }

  var dbp = null;
  function db() {
    return dbp || (dbp = new Promise(function (ok, ng) {
      var r = indexedDB.open('receipt-scan', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('pending'); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { dbp = null; ng(r.error); };
    }));
  }
  // 書き込みが終わったことを確かめてから次へ進む
  function pending(mode, value) {
    return db().then(function (d) {
      return new Promise(function (ok, ng) {
        var t = d.transaction('pending', mode === 'get' ? 'readonly' : 'readwrite'), s = t.objectStore('pending');
        var r = mode === 'get' ? s.get('one') : mode === 'put' ? s.put(value, 'one') : s.delete('one');
        t.oncomplete = function () { ok(r.result); };
        t.onerror = t.onabort = function () { ng(t.error || new Error('保存領域')); };
      });
    });
  }

  /* ---------- 通信 ---------- */

  function api(body) {
    var id = load('api'), c = new AbortController(), t = setTimeout(function () { c.abort(); }, SEND_LIMIT_MS);
    // text/plain にすると事前確認の通信が起きず、GASでも受け取れる
    return fetch('https://script.google.com/macros/s/' + id + '/exec', {
      method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', credentials: 'omit', signal: c.signal
    }).then(function (r) { return r.json(); }).catch(function () { throw { code: 'net', retry: true }; }).then(function (j) {
      clearTimeout(t);
      if (!j || !j.ok) throw { code: (j && j.code) || 'server', retry: !j || j.retry !== false };
      return j;
    }, function (e) { clearTimeout(t); throw e; });
  }

  var WORDS = {
    net: 'Wi-Fiを確かめて、「もう一度送る」を押してください。',
    server: '少し待ってから、「もう一度送る」を押してください。',
    busy: 'こみ合っています。少し待ってから、「もう一度送る」を押してください。',
    device: 'このiPadは使えなくなっています。職員さんを呼んでください。',
    worker: '作業者の設定が変わっています。職員さんを呼んでください。',
    company: '会社の設定が変わっています。職員さんを呼んでください。',
    folder: '保存先のフォルダがありません。職員さんを呼んでください。',
    limit: 'きょう送れる枚数をこえました。職員さんを呼んでください。',
    clock: 'iPadの時計がずれています。職員さんを呼んでください。',
    image: '写真がうまく送れませんでした。「もう一度送る」でもだめなら、撮り直してください。',
    full: 'iPadの空きが足りません。職員さんを呼んでください。'
  };
  function words(code) { return WORDS[code] || '職員さんを呼んでください。（' + code + '）'; }

  /* ---------- はじまり ---------- */

  function start() {
    var h = new URLSearchParams(location.hash.slice(1)), a = h.get('a') || '', r = h.get('r') || '';
    if (load('key') && load('api')) return boot();
    if (!/^[A-Za-z0-9_-]{20,120}$/.test(a) || !/^[0-9a-f]{64}$/.test(r)) {
      return message('まだ使えません', '職員さんに登録のQRコードを出してもらってください。');
    }
    if (navigator.standalone !== true && !matchMedia('(display-mode: standalone)').matches) return show('home');
    message('登録しています', 'そのまま待ってください');
    store('api', a);
    api({ a: 'register', r: r }).then(function (j) {
      store('key', j.key);
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
      boot();
    }).catch(function (e) {
      if (e.code === 'net' || e.code === 'server' || e.code === 'busy') return message('登録できませんでした', 'Wi-Fiを確かめてください。', 'もう一度', start);
      message('登録できませんでした', 'QRコードの期限が切れたか、使用済みです。職員さんに新しいQRコードを出してもらい、ホーム画面のアイコンも作り直してください。');
    });
  }

  function boot() {
    message('読み込んでいます', 'そのまま待ってください');
    renew().then(function (going) { if (!going) enter(); });
  }
  // 新しい版が出ていたら読み直す。送っていない写真がある時・確かめられない時は、今の版のまま進む
  function renew() {
    var c = new AbortController(), t = setTimeout(function () { c.abort(); }, 4000);
    return pending('get').then(function (p) {
      if (p) return false;
      return fetch('version.txt?t=' + Date.now(), { cache: 'no-store', credentials: 'omit', signal: c.signal }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (x) {
        x = x.trim();
        if (!/^\d{1,6}$/.test(x) || Number(x) <= BUILD) return false;
        // 置き場所の古い控えが返ることがある。同じ版への読み直しは、10分あけて3回まで
        var last = (load('tried') || '').split(' '), n = last[0] === x ? Number(last[1]) : 0;
        if (n >= 3 || (n && Date.now() - Number(last[2]) < 600000)) return false;
        store('tried', x + ' ' + (n + 1) + ' ' + Date.now());
        location.reload();
        return true;
      });
    }).catch(function () { return false; }).then(function (going) { clearTimeout(t); return going; });
  }
  function enter() {
    api({ a: 'boot', k: load('key') }).then(function (j) {
      S.workers = j.workers; S.companies = j.companies;
      return pending('get').catch(function () { return null; });
    }).then(function (p) {
      if (p) { restore(p); send(); } else pickWorker();
    }).catch(function (e) { message('つながりません', words(e.code), 'もう一度', boot); });
  }

  // 前に送れなかった写真があれば、その時の作業者・会社のまま送り直す
  function restore(p) {
    S.worker = S.workers.filter(function (w) { return w.id === p.worker; })[0] || { id: p.worker, name: p.worker };
    S.company = S.companies.filter(function (c) { return c.id === p.company; })[0] || { id: p.company, name: p.company };
  }

  /* ---------- 選ぶ ---------- */

  function pickWorker() {
    stopCamera();
    S.worker = S.company = null; S.photo = null; S.day = new Date().toDateString();
    pick('あなたの名前を押してください', S.workers, function (w) { S.worker = w; S.today = w.today || 0; pickCompany(); });
  }
  function pickCompany() {
    pick('会社を押してください', S.companies, function (c) { S.company = c; shoot(); }, pickWorker);
  }
  function pick(title, list, fn, back) {
    $('pick-title').textContent = title;
    button($('pick-back'), back ? 'もどる' : '', back);
    var box = $('pick-list');
    box.textContent = '';
    list.forEach(function (x) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'btn'; b.textContent = x.name;
      b.onclick = function () { fn(x); };
      box.appendChild(b);
    });
    show('pick');
  }

  /* ---------- 撮影 ---------- */

  function shoot() {
    S.photo = null;
    show('shoot');
    startCamera();
  }

  function live() { return S.stream && S.stream.getVideoTracks().some(function (t) { return t.readyState === 'live' && !t.muted; }); }

  function startCamera() {
    var v = $('video');
    note('');
    if (live()) { $('shot').disabled = false; v.play().catch(function () { }); return diag(); }
    $('shot').disabled = true; $('shot').hidden = false; $('native-label').hidden = true;
    note('カメラを準備しています');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return noCamera('NoCamera');
    navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3264 }, height: { ideal: 2448 } } }).then(function (st) {
      if (S.view !== 'shoot') { st.getTracks().forEach(function (t) { t.stop(); }); return; }
      S.stream = st;
      st.getVideoTracks()[0].onended = function () { S.stream = null; if (S.view === 'shoot') startCamera(); };
      v.srcObject = st;
      return v.play().then(function () { note(''); $('shot').disabled = false; diag(); });
    }).catch(function (e) { noCamera(e && e.name || 'エラー'); });
  }
  function noCamera(why) {
    stopCamera();
    note('カメラが映せません。下のボタンで撮ってください。');
    $('shot').hidden = true; $('native-label').hidden = false;
    $('diag').textContent = VERSION + '　カメラ: ' + why;
  }
  function stopCamera() {
    if (S.stream) { S.stream.getTracks().forEach(function (t) { t.onended = null; t.stop(); }); S.stream = null; }
    $('video').srcObject = null;
  }
  function note(t) { $('cam-note').textContent = t; $('cam-note').hidden = !t; }
  function diag() {
    var v = $('video');
    $('diag').textContent = VERSION + '　映像 ' + v.videoWidth + '×' + v.videoHeight + (S.frame ? '　' + S.frame + 'コマ目' : '') + (S.lastSec ? '　切り抜き ' + S.cropSec + '秒　保存 ' + S.lastSec + '秒' : '');
  }

  // 大きすぎる写真は長い辺3264までに縮める
  function toCanvas(src, w, h, old) {
    var k = Math.min(1, 3264 / Math.max(w, h)), c = old || document.createElement('canvas'), x = Math.round(w * k), y = Math.round(h * k);
    if (c.width !== x || c.height !== y) { c.width = x; c.height = y; }
    c.getContext('2d').drawImage(src, 0, 0, x, y);
    return c;
  }
  // くっきり度。まん中を等倍で見て、となりの点との明るさの差が大きいほどくっきり。同じ物を続けて撮ったコマどうしを比べるためのもの
  function crisp(c) {
    var w = Math.min(1200, c.width), h = Math.min(1200, c.height), s = document.createElement('canvas'), sum = 0, x, y, i;
    s.width = w; s.height = h;
    var g = s.getContext('2d', { willReadFrequently: true });
    g.drawImage(c, (c.width - w) >> 1, (c.height - h) >> 1, w, h, 0, 0, w, h);
    var d = g.getImageData(0, 0, w, h).data, row = w * 8;
    drop(s);
    for (y = 0; y < h - 2; y++) for (x = 0, i = y * w * 4 + 1; x < w - 2; x++, i += 4) {
      var p = d[i + 8] - d[i], q = d[i + row] - d[i];
      sum += p * p + q * q;
    }
    return sum;
  }
  function wait(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  // 続けて何コマか見て、一番くっきりした1コマを返す。大きなcanvasは同時に2枚まで
  function burst(v) {
    var best = null, spare = null, top = -1, n = 0;
    function step() {
      if (S.view !== 'shoot' || !live() || !v.videoWidth) throw new Error('カメラ');
      spare = toCanvas(v, v.videoWidth, v.videoHeight, spare);
      var score = crisp(spare);
      n++;
      if (score > top) { var t = best; best = spare; spare = t; top = score; S.frame = n; }
      return n < SHOTS ? wait(SHOT_GAP).then(step) : null;
    }
    function end() { if (spare) drop(spare); spare = null; }
    return wait(SHOT_WAIT).then(step).then(function () { end(); return best; }, function (e) {
      end();
      if (best && S.view === 'shoot') return best;   // 途中でカメラが止まっても、撮れた分で進む
      if (best) drop(best);
      throw e;
    });
  }
  function toJpeg(c) {
    return new Promise(function (ok, ng) { c.toBlob(function (b) { b ? ok(b) : ng(new Error('写真')); }, 'image/jpeg', 0.85); });
  }
  function drop(c) { c.width = c.height = 0; }   // iPadのメモリをすぐ空ける

  // 紙を探す。四隅を 0〜1 の割合で返す。見つからなければ null
  function findPaper(c) {
    var s = c, w = c.width, h = c.height;
    while (Math.max(w, h) > 700) {
      w = Math.round(w / 2); h = Math.round(h / 2);
      var n = document.createElement('canvas');
      n.width = w; n.height = h;
      n.getContext('2d').drawImage(s, 0, 0, w, h);
      if (s !== c) drop(s);
      s = n;
    }
    var d = s.getContext('2d').getImageData(0, 0, w, h).data;
    if (s !== c) drop(s);
    var r = Crop.find(d, w, h);
    return r && r.quad;
  }
  // 四隅で切り抜いた写真を作る
  function cutOut(c, quad) {
    var q = quad.map(function (p) { return [p[0] * c.width, p[1] * c.height]; }), z = Crop.sizeOf(q, 3264);
    var src = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, o = document.createElement('canvas');
    o.width = z[0]; o.height = z[1];
    var g = o.getContext('2d'), out = g.createImageData(z[0], z[1]);
    Crop.warp(src, c.width, c.height, q, out.data, z[0], z[1]);
    g.putImageData(out, 0, 0);
    return toJpeg(o).then(function (b) { drop(o); return b; }, function (e) { drop(o); throw e; });
  }

  // 撮った写真を受け取り、切り抜いて確認画面へ。切り抜きでつまずいても、元の写真で先へ進む
  function take(get, text) {
    if (S.busy) return;
    S.busy = true; $('finish').disabled = true;
    var at = Date.now(), t0 = at, c = null, quad = null;
    function free() { S.busy = false; $('finish').disabled = false; if (c) drop(c); }
    note(text);
    return new Promise(function (ok) { ok(get()); }).then(function (got) {
      c = got; t0 = Date.now();
      note('写真を整えています');
      return toJpeg(c);
    }).then(function (orig) {
      return new Promise(function (ok) { setTimeout(ok, 30); }).then(function () {   // 「整えています」を画面に出してから重い処理をする
        quad = findPaper(c);
        return quad ? cutOut(c, quad) : orig;
      }).catch(function () { quad = null; return orig; }).then(function (b) {
        S.cropSec = ((Date.now() - t0) / 1000).toFixed(1);
        free();
        if (S.view === 'shoot') { S.photo = { blob: b, orig: orig, quad: quad, at: at }; check(); }
      });
    }).catch(function () { free(); if (S.view === 'shoot') shoot(); });
  }

  $('shot').addEventListener('click', function () {
    var v = $('video');
    if (!v.videoWidth || $('shot').disabled) return;
    if (!live()) { stopCamera(); return startCamera(); }
    $('shot').disabled = true;
    take(function () { return burst(v); }, 'うごかさないで');
  });

  $('native').addEventListener('change', function () {
    var f = this.files && this.files[0], im = new Image();
    this.value = '';
    if (!f) return;
    im.onload = function () { take(function () { S.frame = 0; return toCanvas(im, im.naturalWidth, im.naturalHeight); }, '写真を整えています'); URL.revokeObjectURL(im.src); };
    im.onerror = shoot;
    im.src = URL.createObjectURL(f);
  });

  function picture(im, blob) {
    if (im.src) URL.revokeObjectURL(im.src);
    im.src = URL.createObjectURL(blob);
  }
  function check() {
    note('');
    picture($('preview'), S.photo.blob);
    $('crop-note').hidden = !!S.photo.quad || S.photo.byHand;
    $('save').disabled = $('retake').disabled = true;
    show('check');
    setTimeout(function () { $('save').disabled = $('retake').disabled = false; }, 600);   // 続けて2回押しても、そのまま保存されないように
  }

  /* ---------- 切り抜きを手で直す ---------- */

  var grips = Array.prototype.slice.call(document.querySelectorAll('.grip')), F = { q: null, box: null };

  $('fix').addEventListener('click', function () {
    if (!S.photo || $('save').disabled) return;
    F.q = (S.photo.quad || [[0.15, 0.15], [0.85, 0.15], [0.85, 0.85], [0.15, 0.85]]).map(function (p) { return p.slice(); });
    var im = $('fix-img');
    $('fix-ok').disabled = true; $('fix-title').textContent = '丸を紙の角に合わせてください';
    im.onload = function () { $('fix-ok').disabled = false; layout(); };
    picture(im, S.photo.orig);
    show('fix');
  });
  // 写真が画面のどこに映っているか（まわりの余白をのぞく）
  function layout() {
    var st = $('fix-stage'), im = $('fix-img');
    if (S.view !== 'fix' || !im.naturalWidth) return;
    var k = Math.min(st.clientWidth / im.naturalWidth, st.clientHeight / im.naturalHeight), w = im.naturalWidth * k, h = im.naturalHeight * k;
    F.box = { x: (st.clientWidth - w) / 2, y: (st.clientHeight - h) / 2, w: w, h: h };
    draw();
  }
  function draw() {
    var b = F.box, p = F.q.map(function (c) { return [b.x + c[0] * b.w, b.y + c[1] * b.h]; });
    grips.forEach(function (g, i) { g.style.transform = 'translate(' + p[i][0] + 'px,' + p[i][1] + 'px)'; });
    $('fix-line').setAttribute('points', p.map(function (c) { return c.join(','); }).join(' '));
  }
  // 指でかくれる角を、上のすみに拡大して見せる
  function zoom(i) {
    var z = $('fix-zoom'), g = z.getContext('2d'), im = $('fix-img'), c = F.q[i], n = im.naturalWidth * 0.12;
    z.hidden = false;
    z.style.left = c[0] < 0.5 ? 'auto' : '12px';
    z.style.right = c[0] < 0.5 ? '12px' : 'auto';
    g.fillStyle = '#10151a'; g.fillRect(0, 0, 440, 440);
    g.drawImage(im, c[0] * im.naturalWidth - n / 2, c[1] * im.naturalHeight - n / 2, n, n, 0, 0, 440, 440);
    g.strokeStyle = '#e0301e'; g.lineWidth = 4;
    g.beginPath(); g.moveTo(220, 170); g.lineTo(220, 270); g.moveTo(170, 220); g.lineTo(270, 220); g.stroke();
  }
  grips.forEach(function (g, i) {
    var from = null;
    g.addEventListener('pointerdown', function (e) {
      if (!F.box || $('fix-none').disabled) return;
      e.preventDefault();
      g.setPointerCapture(e.pointerId); g.classList.add('on');
      from = { x: e.clientX, y: e.clientY, q: F.q[i].slice() };
      zoom(i);
    });
    g.addEventListener('pointermove', function (e) {
      if (!from) return;
      F.q[i] = [Math.max(0, Math.min(1, from.q[0] + (e.clientX - from.x) / F.box.w)), Math.max(0, Math.min(1, from.q[1] + (e.clientY - from.y) / F.box.h))];
      draw(); zoom(i);
    });
    function end() { from = null; g.classList.remove('on'); $('fix-zoom').hidden = true; }
    g.addEventListener('pointerup', end);
    g.addEventListener('pointercancel', end);
  });
  window.addEventListener('resize', function () { setTimeout(layout, 50); });

  function fixing(on) { ['fix-ok', 'fix-none', 'fix-back'].forEach(function (id) { $(id).disabled = on; }); }
  $('fix-back').addEventListener('click', check);
  $('fix-none').addEventListener('click', function () {
    S.photo.blob = S.photo.orig; S.photo.quad = null; S.photo.byHand = true;
    check();
  });
  $('fix-ok').addEventListener('click', function () {
    var im = $('fix-img'), p = S.photo, px = F.q.map(function (c) { return [c[0] * im.naturalWidth, c[1] * im.naturalHeight]; });
    if ($('fix-ok').disabled) return;
    if (!Crop.square(px, 0.75)) { $('fix-title').textContent = '丸の場所がおかしいです。紙の角に合わせてください'; return; }
    // 終わるまでほかのボタンも押せなくする。途中で画面が変わっていたら結果は使わない
    var c = null;
    fixing(true);
    $('fix-title').textContent = '写真を整えています';
    new Promise(function (ok) { setTimeout(ok, 30); }).then(function () {
      c = toCanvas(im, im.naturalWidth, im.naturalHeight);
      return cutOut(c, F.q);
    }).then(function (b) {
      if (S.view !== 'fix' || S.photo !== p) return;
      p.blob = b; p.quad = F.q; p.byHand = true;
      check();
    }).catch(function () { $('fix-title').textContent = 'うまくいきませんでした。もう一度押してください'; }).then(function () { fixing(false); if (c) drop(c); });
  });

  $('retake').addEventListener('click', shoot);
  $('finish').addEventListener('click', function () {
    stopCamera();
    message('おつかれさまでした', 'きょうは ' + S.today + ' 枚できました。', '作業をはじめる', boot);
  });

  /* ---------- 保存 ---------- */

  $('save').addEventListener('click', function () {
    var p = S.photo;
    if (!p || $('save').disabled) return;
    $('save').disabled = $('retake').disabled = true;
    show('saving');
    p.blob.arrayBuffer().then(function (buf) {
      return crypto.subtle.digest('SHA-256', buf).then(function (h) {
        return pending('put', { scanId: crypto.randomUUID(), worker: S.worker.id, company: S.company.id, takenAt: p.at, sha: hex(h), jpeg: buf });
      });
    }).then(function () { S.photo = null; S.tries = 0; send(); }).catch(function () {
      // 端末に控えを残せなかった。写真はまだ画面にあるので確認画面へもどす
      $('fail-text').textContent = words('full');
      S.failBack = true;
      show('fail');
    });
  });

  function hex(b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
  function base64(buf) {
    return new Promise(function (ok, ng) {
      var r = new FileReader();
      r.onload = function () { ok(String(r.result).split(',')[1]); };
      r.onerror = ng;
      r.readAsDataURL(new Blob([buf]));
    });
  }

  function send() {
    if (S.sending) return;
    S.sending = true;
    clearTimeout(S.timer);
    show('saving');
    var t0 = Date.now();
    pending('get').then(function (p) {
      if (!p) return null;
      return base64(p.jpeg).then(function (j) {
        return api({ a: 'save', k: load('key'), scanId: p.scanId, worker: p.worker, company: p.company, takenAt: p.takenAt, sha: p.sha, jpeg: j });
      }).then(function (j) { return pending('delete').then(function () { return j; }); });
    }).then(function (j) {
      S.sending = false; S.tries = 0;
      S.lastSec = ((Date.now() - t0) / 1000).toFixed(1);
      if (!j) return pickWorker();
      S.today = j.today;
      S.workers.forEach(function (w) { if (w.id === S.worker.id) w.today = j.today; });
      show('done');
      setTimeout(function () { if (S.view === 'done') { known() ? shoot() : pickWorker(); } }, 1500);
      api({ a: 'look', k: load('key') }).catch(function () { });   // 同じ領収書がないかを裏で調べてもらう。結果は職員のシートに出るだけで、失敗しても作業には関係ない
    }).catch(function (e) {
      S.sending = false;
      var code = (e && e.code) || 'server', again = !e || e.retry !== false;
      $('fail-text').textContent = words(code);
      $('discard').hidden = !(code === 'image' || code === 'worker' || code === 'company' || code === 'clock' || code === 'conflict');
      show('fail');
      if (again && S.tries < RETRY_MS.length) S.timer = setTimeout(function () { if (S.view === 'fail') send(); }, RETRY_MS[S.tries++]);
    });
  }
  function known() {
    return S.workers.some(function (w) { return w.id === S.worker.id; }) && S.companies.some(function (c) { return c.id === S.company.id; });
  }

  $('resend').addEventListener('click', function () {
    if (S.failBack) { S.failBack = false; $('save').disabled = $('retake').disabled = false; return show('check'); }
    send();
  });
  $('discard').addEventListener('click', function () {
    if (!window.confirm('この写真はまだ保存されていません。すてて撮り直しますか？')) return;
    clearTimeout(S.timer);
    pending('delete').then(function () { known() ? shoot() : boot(); });
  });
  window.addEventListener('online', function () { if (S.view === 'fail' && !S.failBack) send(); });

  /* ---------- 放置・画面を閉じた時 ---------- */

  document.addEventListener('pointerdown', function () { S.touched = Date.now(); }, true);
  function idle() {
    if (!S.worker || S.sending || (S.view !== 'shoot' && S.view !== 'check' && S.view !== 'fix' && S.view !== 'pick')) return;
    if (Date.now() - S.touched > IDLE_MS || new Date().toDateString() !== S.day) boot();
  }
  setInterval(idle, 30000);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { if (S.view === 'shoot') stopCamera(); return; }
    idle();
    if (S.view === 'shoot') startCamera();
  });

  start();
})();
