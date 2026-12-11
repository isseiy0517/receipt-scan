// 領収書スキャン：撮影画面。写真はGoogle側の受け取り役へ直接送る。この置き場所には何も送られない。
(function () {
  'use strict';

  var VERSION = 'お試し1';
  var IDLE_MS = 30 * 60 * 1000;      // 30分さわらなければ、作業者の選択にもどす
  var SEND_LIMIT_MS = 90 * 1000;
  var RETRY_MS = [5000, 15000, 30000];
  var $ = function (id) { return document.getElementById(id); };
  var VIEWS = ['message', 'home', 'pick', 'shoot', 'check', 'saving', 'done', 'fail'];
  var S = { view: '', workers: [], companies: [], worker: null, company: null, today: 0, photo: null, stream: null, sending: false, tries: 0, timer: 0, touched: Date.now(), day: new Date().toDateString(), lastSec: '' };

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

  function live() { return S.stream && S.stream.getVideoTracks().some(function (t) { return t.readyState === 'live'; }); }

  function startCamera() {
    var v = $('video');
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
    $('diag').textContent = VERSION + '　映像 ' + v.videoWidth + '×' + v.videoHeight + (S.lastSec ? '　前回の保存 ' + S.lastSec + '秒' : '');
  }

  // 大きすぎる写真は長い辺3264までに縮める
  function toPhoto(src, w, h) {
    var k = Math.min(1, 3264 / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return new Promise(function (ok, ng) {
      c.toBlob(function (b) { c.width = c.height = 0; b ? ok(b) : ng(new Error('写真')); }, 'image/jpeg', 0.85);
    });
  }

  $('shot').addEventListener('click', function () {
    var v = $('video');
    if (!v.videoWidth || $('shot').disabled) return;
    $('shot').disabled = true;
    toPhoto(v, v.videoWidth, v.videoHeight).then(check).catch(function () { shoot(); });
  });

  $('native').addEventListener('change', function () {
    var f = this.files && this.files[0], im = new Image();
    this.value = '';
    if (!f) return;
    im.onload = function () { toPhoto(im, im.naturalWidth, im.naturalHeight).then(check).catch(shoot).then(function () { URL.revokeObjectURL(im.src); }); };
    im.onerror = shoot;
    im.src = URL.createObjectURL(f);
  });

  function check(blob) {
    if (S.view !== 'shoot') return;
    S.photo = { blob: blob, at: Date.now() };
    var im = $('preview');
    if (im.src) URL.revokeObjectURL(im.src);
    im.src = URL.createObjectURL(blob);
    $('save').disabled = $('retake').disabled = true;
    show('check');
    setTimeout(function () { $('save').disabled = $('retake').disabled = false; }, 600);   // 続けて2回押しても、そのまま保存されないように
  }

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
    if (!S.worker || S.sending || (S.view !== 'shoot' && S.view !== 'check' && S.view !== 'pick')) return;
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
