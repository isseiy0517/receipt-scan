// 写真の中から紙を探して、まっすぐな長方形に切り抜く。自信がなければ null を返す（その時は写真をそのまま使う）。
(function (root) {
  'use strict';

  // 明るさのならし（窓の大きさ 2r+1 の最大・最小）。文字のような細い黒と、コードのような細い白を消す
  function slide(a, w, h, r, max) {
    var t = new Uint8Array(a.length), o = new Uint8Array(a.length), x, y, k, v, p, i, lo, hi;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      p = y * w; lo = p + Math.max(0, x - r); hi = p + Math.min(w - 1, x + r); v = a[lo];
      for (i = lo + 1; i <= hi; i++) { k = a[i]; if (max ? k > v : k < v) v = k; }
      t[p + x] = v;
    }
    for (y = 0; y < h; y++) {
      lo = Math.max(0, y - r) * w; hi = Math.min(h - 1, y + r) * w;
      for (x = 0; x < w; x++) {
        v = t[lo + x];
        for (i = lo + w + x; i <= hi + x; i += w) { k = t[i]; if (max ? k > v : k < v) v = k; }
        o[y * w + x] = v;
      }
    }
    return o;
  }

  function area(q) {
    var s = 0, n = q.length;
    for (var i = 0; i < n; i++) { var a = q[i], b = q[(i + 1) % n]; s += a[0] * b[1] - a[1] * b[0]; }
    return s / 2;
  }
  function hull(pts) {
    pts.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    function half(list) {
      var o = [];
      list.forEach(function (p) {
        while (o.length > 1) {
          var a = o[o.length - 2], b = o[o.length - 1];
          if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
          o.pop();
        }
        o.push(p);
      });
      o.pop();
      return o;
    }
    return half(pts).concat(half(pts.slice().reverse()));
  }
  function cross(p1, p2, p3, p4) {
    var ax = p2[0] - p1[0], ay = p2[1] - p1[1], bx = p4[0] - p3[0], by = p4[1] - p3[1], d = ax * by - ay * bx;
    if (Math.abs(d) < 1e-9) return null;
    var t = ((p3[0] - p1[0]) * by - (p3[1] - p1[1]) * bx) / d;
    return [p1[0] + ax * t, p1[1] + ay * t, t];
  }
  // 紙の外がわを囲む四角形。辺を1本ずつ、ふくらみが一番少ないものから無くしていく（紙の中身は欠けない）
  function toQuad(p) {
    p = p.slice();
    while (p.length > 4) {
      var n = p.length, best = null;
      for (var i = 0; i < n; i++) {
        var a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n], d = p[(i + 2) % n], m = cross(a, b, d, c);
        if (!m || m[2] < 1) continue;
        var add = Math.abs(area([b, m, c]));
        if (!best || add < best.add) best = { add: add, i: i, m: [m[0], m[1]] };
      }
      if (!best) return null;
      p[best.i] = best.m;
      p.splice((best.i + 1) % n, 1);
    }
    return p.length === 4 ? p : null;
  }
  function len(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
  // 左上から時計まわりにそろえる
  function order(q) {
    if (area(q) < 0) q = q.slice().reverse();
    var s = 0;
    for (var i = 1; i < 4; i++) if (q[i][0] + q[i][1] < q[s][0] + q[s][1]) s = i;
    return [0, 1, 2, 3].map(function (k) { return q[(s + k) % 4]; });
  }

  // 四角形の4辺で、内がわが外がわの何倍明るいか。一番弱い辺の値を返す。
  // 差ではなく倍率で見るのは、影で暗くなった所でも紙のふちと折り目を見分けるため（折り目は1.2倍に届かない）
  function contrast(a, w, h, q) {
    var worst = 99, edges = 0, cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    for (var i = 0; i < 4; i++) {
      var p = q[i], r = q[(i + 1) % 4], L = len(p, r), nx = (r[1] - p[1]) / L, ny = -(r[0] - p[0]) / L;
      if ((cx - p[0]) * nx + (cy - p[1]) * ny > 0) { nx = -nx; ny = -ny; }
      var d = [], out = 0, N = 40;
      for (var k = 0; k < N; k++) {
        var t = 0.06 + 0.88 * k / (N - 1), x = p[0] + (r[0] - p[0]) * t, y = p[1] + (r[1] - p[1]) * t;
        var ox = Math.round(x + nx * 4), oy = Math.round(y + ny * 4), ix = Math.round(x - nx * 5), iy = Math.round(y - ny * 5);
        if (ox < 0 || oy < 0 || ox >= w || oy >= h) { out++; continue; }
        if (ix < 0 || iy < 0 || ix >= w || iy >= h) continue;
        d.push((a[iy * w + ix] + 4) / (a[oy * w + ox] + 4));
      }
      if (out > N / 2) { edges++; continue; }
      d.sort(function (u, v) { return u - v; });
      worst = Math.min(worst, d.length ? d[Math.floor(d.length * 0.3)] : 0);
    }
    return edges > 1 ? 0 : worst;
  }

  // data: 縮小した写真（RGBA・長い辺400〜800くらい）。返す四隅は 0〜1 の割合
  function find(data, w, h) {
    var N = w * h, a = new Uint8Array(N), i, x, y, hist = new Uint32Array(256);
    for (i = 0; i < N; i++) a[i] = Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    var r = Math.max(2, Math.round(Math.max(w, h) / 136));
    a = slide(slide(a, w, h, r, true), w, h, r, false);
    a = slide(slide(a, w, h, r, false), w, h, r, true);
    for (i = 0; i < N; i++) hist[a[i]]++;
    var lo = 0, hi = 255, acc = 0;
    while (lo < 255 && (acc += hist[lo]) < N * 0.02) lo++;
    acc = 0;
    while (hi > 0 && (acc += hist[hi]) < N * 0.02) hi--;
    var seen = new Uint8Array(N), stack = new Int32Array(N), list = [], best = null, steps = 40;
    var x0 = new Int32Array(h), x1 = new Int32Array(h), y0 = new Int32Array(w), y1 = new Int32Array(w);
    for (var s = 1; s < steps; s++) {
      var th = lo + (hi - lo) * s / steps;
      seen.fill(0);
      for (var st = 0; st < N; st++) {
        if (seen[st] || a[st] < th) continue;
        x0.fill(w); x1.fill(-1); y0.fill(h); y1.fill(-1);
        var top = 0, size = 0;
        stack[top++] = st; seen[st] = 1;
        while (top) {
          var c = stack[--top]; x = c % w; y = (c / w) | 0; size++;
          if (x < x0[y]) x0[y] = x; if (x > x1[y]) x1[y] = x;
          if (y < y0[x]) y0[x] = y; if (y > y1[x]) y1[x] = y;
          if (x > 0 && !seen[c - 1] && a[c - 1] >= th) { seen[c - 1] = 1; stack[top++] = c - 1; }
          if (x < w - 1 && !seen[c + 1] && a[c + 1] >= th) { seen[c + 1] = 1; stack[top++] = c + 1; }
          if (y > 0 && !seen[c - w] && a[c - w] >= th) { seen[c - w] = 1; stack[top++] = c - w; }
          if (y < h - 1 && !seen[c + w] && a[c + w] >= th) { seen[c + w] = 1; stack[top++] = c + w; }
        }
        if (size < N * 0.03) continue;
        var pts = [], rows = 0, cols = 0;
        for (y = 0; y < h; y++) if (x1[y] >= 0) { rows += x1[y] - x0[y] + 1; pts.push([x0[y], y], [x1[y] + 1, y], [x0[y], y + 1], [x1[y] + 1, y + 1]); }
        for (x = 0; x < w; x++) if (y1[x] >= 0) cols += y1[x] - y0[x] + 1;
        var q = toQuad(hull(pts));
        if (!q) continue;
        q = order(q);
        var A = area(q), solid = Math.min(rows, cols) / A;
        if (A > N * 0.97 || solid < 0.88 || !square(q)) continue;
        var con = contrast(a, w, h, q);
        if (con < 1.06) continue;
        var mx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4 / w - 0.5, my = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4 / h - 0.5;
        var score = (solid - 0.6) * Math.min(1, (con - 1) / 0.6) * Math.sqrt(A / N) * (1 - Math.min(0.7, Math.hypot(mx, my)));
        var one = { score: score, quad: q, solid: solid, contrast: con, size: A / N };
        list.push(one);
        if (con >= 1.25 && (!best || score > best.score)) best = one;
      }
    }
    if (!best) return null;
    // それを含む、もっと大きい紙らしい形がほかにもある＝影や折り目で一部だけ拾ったおそれ。欠けるくらいなら切り抜かない
    if (list.some(function (o) { return o.size > best.size * 1.12 && best.quad.every(function (p) { return inside(o.quad, p, 4); }); })) return null;
    if (cutByShadow(a, w, h, best.quad)) return null;
    best.quad = grow(best.quad, 1 + Math.max(w, h) / 400).map(function (p) { return [p[0] / w, p[1] / h]; });
    return best;
  }
  // 辺 p→r を、r の先へ延ばした所でも、紙のがわが外がわより明るいか。倍率の中央値（調べられなければ 1）
  function beyond(a, w, h, p, r, cx, cy) {
    var L = len(p, r), ux = (r[0] - p[0]) / L, uy = (r[1] - p[1]) / L, nx = uy, ny = -ux, d = [];
    if ((cx - p[0]) * nx + (cy - p[1]) * ny > 0) { nx = -nx; ny = -ny; }
    var far = Math.min(40, Math.max(14, L * 0.2));
    for (var t = 5; t <= far; t++) {
      var x = r[0] + ux * t, y = r[1] + uy * t, ox = Math.round(x + nx * 5), oy = Math.round(y + ny * 5), ix = Math.round(x - nx * 5), iy = Math.round(y - ny * 5);
      if (ox < 0 || oy < 0 || ox >= w || oy >= h || ix < 0 || iy < 0 || ix >= w || iy >= h) break;
      d.push((a[iy * w + ix] + 4) / (a[oy * w + ox] + 4));
    }
    if (d.length < 6) return 1;
    d.sort(function (u, v) { return u - v; });
    return d[d.length >> 1];
  }
  // 影の境目を紙のふちと取り違えていないか。影の線は紙の外の机にも続き、本当の紙のふちは影の中へ続く
  function cutByShadow(a, w, h, q) {
    var cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4, T = 1.12;
    for (var i = 0; i < 4; i++) {
      var A = q[i], B = q[(i + 1) % 4], C = q[(i + 2) % 4], D = q[(i + 3) % 4];
      if (beyond(a, w, h, A, B, cx, cy) > T && beyond(a, w, h, B, A, cx, cy) > T) return true;   // 辺ABが両がわへ続く
      if (beyond(a, w, h, D, A, cx, cy) > T && beyond(a, w, h, C, B, cx, cy) > T) return true;   // となりの2辺がABの先へ続く
    }
    return false;
  }
  function inside(q, p, slack) {
    return q.every(function (a, i) { var b = q[(i + 1) % 4]; return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / len(a, b) > -slack; });
  }
  // 角がおかしな四角形（つぶれた形）をはじく
  function square(q, limit) {
    for (var i = 0; i < 4; i++) {
      var a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4], u = len(a, b), v = len(b, c);
      if (!(u >= 12 && v >= 12)) return false;
      if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) <= 0) return false;   // へこみ・ねじれ・裏返し
      if (Math.abs(((a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1])) / (u * v)) > (limit || 0.42)) return false;   // 何も言われなければ65〜115度
    }
    return true;
  }
  // 辺を外へ d だけ広げる
  function grow(q, d) {
    var l = q.map(function (p, i) {
      var r = q[(i + 1) % 4], L = len(p, r), nx = (r[1] - p[1]) / L * d, ny = -(r[0] - p[0]) / L * d;
      return [[p[0] + nx, p[1] + ny], [r[0] + nx, r[1] + ny]];
    });
    return q.map(function (p, i) { var e = l[(i + 3) % 4], f = l[i], m = cross(e[0], e[1], f[0], f[1]); return m ? [m[0], m[1]] : p; });
  }

  // 切り抜いたあとの大きさ
  function sizeOf(q, limit) {
    var w = Math.max(len(q[0], q[1]), len(q[3], q[2])), h = Math.max(len(q[0], q[3]), len(q[1], q[2])), k = Math.min(1, limit / Math.max(w, h));
    return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  }
  // src（RGBA・sw×sh）の四角形 q を、dst（RGBA・w×h）いっぱいに引きのばす
  function warp(src, sw, sh, q, dst, w, h) {
    var dx1 = q[1][0] - q[2][0], dx2 = q[3][0] - q[2][0], dx3 = q[0][0] - q[1][0] + q[2][0] - q[3][0];
    var dy1 = q[1][1] - q[2][1], dy2 = q[3][1] - q[2][1], dy3 = q[0][1] - q[1][1] + q[2][1] - q[3][1];
    var D = dx1 * dy2 - dx2 * dy1, g = (dx3 * dy2 - dx2 * dy3) / D, k = (dx1 * dy3 - dx3 * dy1) / D;
    var A = q[1][0] - q[0][0] + g * q[1][0], B = q[3][0] - q[0][0] + k * q[3][0], C = q[0][0];
    var E = q[1][1] - q[0][1] + g * q[1][1], F = q[3][1] - q[0][1] + k * q[3][1], G = q[0][1], o = 0;
    for (var y = 0; y < h; y++) {
      var v = (y + 0.5) / h;
      for (var x = 0; x < w; x++, o += 4) {
        var u = (x + 0.5) / w, z = g * u + k * v + 1, px = (A * u + B * v + C) / z - 0.5, py = (E * u + F * v + G) / z - 0.5;
        var ix = Math.floor(px), iy = Math.floor(py);
        if (!(px > -1 && py > -1 && px < sw && py < sh)) { dst[o] = dst[o + 1] = dst[o + 2] = dst[o + 3] = 255; continue; }
        if (ix < 0) { ix = 0; px = 0; } else if (ix > sw - 2) { ix = sw - 2; px = sw - 1; }
        if (iy < 0) { iy = 0; py = 0; } else if (iy > sh - 2) { iy = sh - 2; py = sh - 1; }
        var fx = px - ix, fy = py - iy, w11 = fx * fy, w10 = fx - w11, w01 = fy - w11, w00 = 1 - fx - fy + w11, i = (iy * sw + ix) * 4, j = i + sw * 4;
        dst[o] = src[i] * w00 + src[i + 4] * w10 + src[j] * w01 + src[j + 4] * w11 + 0.5;
        dst[o + 1] = src[i + 1] * w00 + src[i + 5] * w10 + src[j + 1] * w01 + src[j + 5] * w11 + 0.5;
        dst[o + 2] = src[i + 2] * w00 + src[i + 6] * w10 + src[j + 2] * w01 + src[j + 6] * w11 + 0.5;
        dst[o + 3] = 255;
      }
    }
  }

  var api = { find: find, warp: warp, sizeOf: sizeOf, square: square };
  if (typeof module !== 'undefined') module.exports = api; else root.Crop = api;
})(this);
