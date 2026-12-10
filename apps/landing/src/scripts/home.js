/* Home page animations and controls (loaded by src/pages/index.astro). */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

(function () {
  'use strict';
  var C = {
    paper: '#F6F2EA',
    card: '#FFFDF8',
    ink: '#23222B',
    ink2: '#5E5A63',
    ink3: '#9A948C',
    line: '#DDD4C5',
    gt: '#E4DCCB',
    gs: '#CFC3AC',
    road: '#F3EEE4',
    water: '#DCE6E4',
    accent: '#3C5BD8',
    ok: '#2E8A57',
    bad: '#D0412F',
    badbg: '#FBE7E2',
    okbg: '#E3F2E8',
  };
  var F = {
    sage: ['#9DB59A', '#B9CDB6', '#7E9A7B'],
    slate: ['#8FA3BF', '#B0C0D6', '#7186A4'],
    ochre: ['#D9B26F', '#E8CB95', '#BD9553'],
    plum: ['#A895B0', '#C3B4C9', '#8C7996'],
    kraft: ['#CDB58E', '#DECAA7', '#B39A72'],
  };
  var MONO = "'JetBrains Mono', ui-monospace, Menlo, monospace",
    SANS = 'Figtree, system-ui, sans-serif';
  var NS = 'http://www.w3.org/2000/svg';
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var G = gsap,
    hasGsap = !reduce;
  G.registerPlugin(ScrollTrigger);
  var ST = ScrollTrigger;

  function el(t, a, p) {
    var e = document.createElementNS(NS, t);
    if (a) {
      for (var k in a) {
        if (a[k] != null) {
          e.setAttribute(k, a[k]);
        }
      }
    }
    if (p) {
      p.appendChild(e);
    }
    return e;
  }
  function txt(s, a, p) {
    var e = el('text', a, p);
    e.textContent = s;
    return e;
  }
  function P(a) {
    return a
      .map(function (p) {
        return p[0].toFixed(1) + ',' + p[1].toFixed(1);
      })
      .join(' ');
  }
  function scene(svg, s, o) {
    o = o || {};
    var sc = {
      svg: svg,
      s: s,
      sw: o.sw || 1.25,
      k: o.k || 1,
      fs: o.fs || 12.5,
    };
    sc.iso = function (gx, gy, gz) {
      return [(gx - gy) * 32 * s, (gx + gy) * 16 * s - (gz || 0) * 32 * s];
    };
    sc.uv = function (u, v, z) {
      return [u * 32 * s, v * 16 * s - (z || 0) * 32 * s];
    };
    return sc;
  }
  function stroke(sc, extra) {
    var o = {
      stroke: C.ink,
      'stroke-width': sc.sw,
      'stroke-linejoin': 'round',
    };
    if (extra) {
      for (var k in extra) {
        o[k] = extra[k];
      }
    }
    return o;
  }
  function poly(sc, p, pts, fill, extra) {
    var a = stroke(sc, extra);
    a.points = P(pts);
    a.fill = fill;
    return el('polygon', a, p);
  }

  /* ---------- primitives ---------- */
  function plate(sc, p, gx, gy, W, D, t) {
    var I = sc.iso,
      g = el('g', null, p);
    poly(
      sc,
      g,
      [
        I(gx, gy + D, 0),
        I(gx + W, gy + D, 0),
        I(gx + W, gy + D, -t),
        I(gx, gy + D, -t),
      ],
      C.gs,
    );
    poly(
      sc,
      g,
      [
        I(gx + W, gy, 0),
        I(gx + W, gy + D, 0),
        I(gx + W, gy + D, -t),
        I(gx + W, gy, -t),
      ],
      C.gs,
    );
    poly(
      sc,
      g,
      [
        I(gx + W, gy, 0),
        I(gx + W, gy + D, 0),
        I(gx + W, gy + D, -t),
        I(gx + W, gy, -t),
      ],
      'rgba(35,34,43,.07)',
      { stroke: 'none' },
    );
    poly(
      sc,
      g,
      [I(gx, gy, 0), I(gx + W, gy, 0), I(gx + W, gy + D, 0), I(gx, gy + D, 0)],
      C.gt,
    );
    return g;
  }
  function roadSeg(sc, p, a, b, w, fill) {
    var dx = b[0] - a[0],
      dy = b[1] - a[1],
      L = Math.hypot(dx, dy) || 1,
      px = ((-dy / L) * w) / 2,
      py = ((dx / L) * w) / 2,
      I = sc.iso;
    return el(
      'polygon',
      {
        points: P([
          I(a[0] + px, a[1] + py),
          I(b[0] + px, b[1] + py),
          I(b[0] - px, b[1] - py),
          I(a[0] - px, a[1] - py),
        ]),
        fill: fill || C.road,
      },
      p,
    );
  }
  function boxFaces(sc, g, gx, gy, w, d, h, f, z0) {
    var I = sc.iso;
    z0 = z0 || 0;
    var z1 = z0 + h;
    poly(
      sc,
      g,
      [
        I(gx, gy + d, z0),
        I(gx + w, gy + d, z0),
        I(gx + w, gy + d, z1),
        I(gx, gy + d, z1),
      ],
      f[0],
    );
    poly(
      sc,
      g,
      [
        I(gx + w, gy, z0),
        I(gx + w, gy + d, z0),
        I(gx + w, gy + d, z1),
        I(gx + w, gy, z1),
      ],
      f[2],
    );
    return poly(
      sc,
      g,
      [
        I(gx, gy, z1),
        I(gx + w, gy, z1),
        I(gx + w, gy + d, z1),
        I(gx, gy + d, z1),
      ],
      f[1],
    );
  }
  function windows(sc, g, b, door) {
    var I = sc.iso,
      n = Math.max(1, Math.floor(b.h / 0.5)),
      wins = [],
      zstep = (b.h - 0.22) / n,
      wh = Math.min(0.24, zstep * 0.5);
    for (var i = 0; i < n; i++) {
      var z = 0.16 + i * zstep + (zstep - wh) / 2;
      [0.2, 0.6].forEach(function (f) {
        var a = b.w * f,
          ww = b.w * 0.2;
        if (!(door && i === 0)) {
          wins.push(
            el(
              'polygon',
              {
                points: P([
                  I(b.gx + a, b.gy + b.d, z),
                  I(b.gx + a + ww, b.gy + b.d, z),
                  I(b.gx + a + ww, b.gy + b.d, z + wh),
                  I(b.gx + a, b.gy + b.d, z + wh),
                ]),
                fill: C.card,
                'fill-opacity': 0.85,
              },
              g,
            ),
          );
        }
        var a2 = b.d * f,
          ww2 = b.d * 0.2;
        wins.push(
          el(
            'polygon',
            {
              points: P([
                I(b.gx + b.w, b.gy + a2, z),
                I(b.gx + b.w, b.gy + a2 + ww2, z),
                I(b.gx + b.w, b.gy + a2 + ww2, z + wh),
                I(b.gx + b.w, b.gy + a2, z + wh),
              ]),
              fill: C.card,
              'fill-opacity': 0.85,
            },
            g,
          ),
        );
      });
    }
    return wins;
  }
  function door(sc, g, b, f, hgt) {
    var I = sc.iso,
      a = b.w * 0.4,
      dw = b.w * 0.2,
      dh = hgt || Math.min(0.5, b.h * 0.42);
    return el(
      'polygon',
      {
        points: P([
          I(b.gx + a, b.gy + b.d, 0),
          I(b.gx + a + dw, b.gy + b.d, 0),
          I(b.gx + a + dw, b.gy + b.d, dh),
          I(b.gx + a, b.gy + b.d, dh),
        ]),
        fill: f[2],
        stroke: C.ink,
        'stroke-width': sc.sw * 0.8,
        'stroke-linejoin': 'round',
      },
      g,
    );
  }
  function recorder(sc, p, gx, gy) {
    var I = sc.iso,
      a = I(gx, gy, 0),
      b = I(gx, gy, 0.6),
      k = sc.k,
      g = el('g', { class: 'rec' }, p);
    el(
      'ellipse',
      {
        cx: a[0],
        cy: a[1],
        rx: 4.5 * k,
        ry: 2 * k,
        fill: 'rgba(35,34,43,.12)',
      },
      g,
    );
    el(
      'line',
      {
        x1: a[0],
        y1: a[1],
        x2: b[0],
        y2: b[1],
        stroke: C.ink,
        'stroke-width': sc.sw,
      },
      g,
    );
    el(
      'rect',
      {
        x: b[0] - 6 * k,
        y: b[1] - 9 * k,
        width: 12 * k,
        height: 9 * k,
        rx: 2.5 * k,
        fill: C.card,
        stroke: C.ink,
        'stroke-width': sc.sw,
      },
      g,
    );
    var lamp = el(
      'circle',
      {
        cx: b[0],
        cy: b[1] - 4.5 * k,
        r: 2.2 * k,
        fill: C.accent,
        opacity: 0.6,
      },
      g,
    );
    return { g: g, lamp: lamp, x: b[0], y: b[1] - 9 * k };
  }
  function sign(sc, p, cx, bottomY, name, role, side) {
    var fs = sc.fs,
      rf = fs * 0.8,
      w = Math.max(name.length * fs * 0.56, role.length * rf * 0.61) + 16,
      h = role ? fs * 2.65 : fs * 1.8,
      g = el('g', { class: 'sign' }, p),
      x,
      y;
    if (side === 'left') {
      x = cx - w;
      y = bottomY - h / 2;
    } else if (side === 'right') {
      x = cx;
      y = bottomY - h / 2;
    } else if (side === 'below') {
      x = cx - w / 2;
      y = bottomY + 8 * sc.k;
      el(
        'line',
        {
          x1: cx,
          y1: bottomY - 2,
          x2: cx,
          y2: y,
          stroke: C.ink,
          'stroke-width': sc.sw,
        },
        g,
      );
    } else {
      x = cx - w / 2;
      y = bottomY - h - 7 * sc.k;
      el(
        'line',
        {
          x1: cx,
          y1: y + h,
          x2: cx,
          y2: bottomY,
          stroke: C.ink,
          'stroke-width': sc.sw,
        },
        g,
      );
    }
    el(
      'rect',
      {
        x: x,
        y: y,
        width: w,
        height: h,
        rx: 3,
        fill: C.card,
        stroke: C.ink,
        'stroke-width': sc.sw,
      },
      g,
    );
    txt(
      name,
      {
        x: x + w / 2,
        y: y + (role ? fs * 1.15 : fs * 1.23),
        'text-anchor': 'middle',
        'font-family': SANS,
        'font-weight': 600,
        'font-size': fs,
        fill: C.ink,
      },
      g,
    );
    if (role) {
      txt(
        role,
        {
          x: x + w / 2,
          y: y + fs * 1.15 + rf * 1.25,
          'text-anchor': 'middle',
          'font-family': MONO,
          'font-size': rf,
          fill: C.ink3,
        },
        g,
      );
    }
    return g;
  }
  function minY(pts) {
    return Math.min.apply(
      null,
      pts.map(function (p) {
        return p[1];
      }),
    );
  }

  function drawUnit(sc, p, u, opt) {
    var I = sc.iso,
      g = el('g', { class: 'unit' }, p),
      f = F[u.fam],
      out = { g: g, wins: [], u: u },
      roofTop;
    if (u.shape === 'silo') {
      var r = u.r,
        rx = r * 32 * sc.s * Math.SQRT2,
        ry = r * 16 * sc.s * Math.SQRT2,
        lh = u.lh || 0.42,
        gap = 0.07,
        c0 = I(u.cx, u.cy, 0);
      el(
        'ellipse',
        {
          cx: c0[0] + 3,
          cy: c0[1] + 2,
          rx: rx * 1.05,
          ry: ry * 1.05,
          fill: 'rgba(35,34,43,.08)',
        },
        g,
      );
      for (var i = 0; i < 3; i++) {
        var z0 = i * (lh + gap),
          z1 = z0 + lh,
          b = I(u.cx, u.cy, z0),
          t = I(u.cx, u.cy, z1),
          x = b[0];
        el(
          'path',
          {
            d:
              'M' +
              (x - rx) +
              ' ' +
              t[1] +
              ' L' +
              (x - rx) +
              ' ' +
              b[1] +
              ' A' +
              rx +
              ' ' +
              ry +
              ' 0 0 0 ' +
              (x + rx) +
              ' ' +
              b[1] +
              ' L' +
              (x + rx) +
              ' ' +
              t[1] +
              ' Z',
            fill: f[0],
          },
          g,
        );
        el(
          'path',
          {
            d:
              'M' +
              x +
              ' ' +
              (b[1] + ry) +
              ' L' +
              x +
              ' ' +
              (t[1] + ry) +
              ' A' +
              rx +
              ' ' +
              ry +
              ' 0 0 0 ' +
              (x + rx) +
              ' ' +
              t[1] +
              ' L' +
              (x + rx) +
              ' ' +
              b[1] +
              ' A' +
              rx +
              ' ' +
              ry +
              ' 0 0 1 ' +
              x +
              ' ' +
              (b[1] + ry) +
              ' Z',
            fill: f[2],
          },
          g,
        );
        el(
          'path',
          {
            d:
              'M' +
              (x - rx) +
              ' ' +
              t[1] +
              ' L' +
              (x - rx) +
              ' ' +
              b[1] +
              ' A' +
              rx +
              ' ' +
              ry +
              ' 0 0 0 ' +
              (x + rx) +
              ' ' +
              b[1] +
              ' L' +
              (x + rx) +
              ' ' +
              t[1],
            fill: 'none',
            stroke: C.ink,
            'stroke-width': sc.sw,
            'stroke-linejoin': 'round',
          },
          g,
        );
        out.top = el(
          'ellipse',
          {
            cx: x,
            cy: t[1],
            rx: rx,
            ry: ry,
            fill: f[1],
            stroke: C.ink,
            'stroke-width': sc.sw,
          },
          g,
        );
        roofTop = t[1] - ry;
      }
      out.base = I(u.cx, u.cy, 0);
      out.base[1] += ry;
      out.cx = c0[0];
      if (opt.posts) {
        out.post = u.post
          ? recorder(sc, p, u.cx + u.post[0], u.cy + u.post[1])
          : recorder(sc, p, u.cx - r - 0.15, u.cy + r * 0.75);
      }
    } else {
      var bx = { gx: u.gx, gy: u.gy, w: u.w, d: u.d, h: u.h };
      poly(
        sc,
        g,
        [
          I(u.gx + 0.15, u.gy + u.d + 0.15),
          I(u.gx + u.w + 0.25, u.gy + u.d + 0.15),
          I(u.gx + u.w + 0.25, u.gy + 0.1),
          I(u.gx + u.w, u.gy),
          I(u.gx, u.gy + u.d),
        ],
        'rgba(35,34,43,.08)',
        { stroke: 'none' },
      );
      if (u.shape === 'queue') {
        var cv = u.conv || 0.65,
          cy0 = u.gy + u.d * 0.25,
          cd = u.d * 0.45;
        boxFaces(sc, g, u.gx + u.w, cy0, cv, cd, 0.16, [
          '#5E5A63',
          '#77737B',
          '#4A4750',
        ]);
      }
      boxFaces(sc, g, u.gx, u.gy, u.w, u.d, u.h, f);
      out.wins = windows(sc, g, bx, true);
      var hasDoor = u.shape !== 'queue';
      if (hasDoor) {
        door(
          sc,
          g,
          bx,
          f,
          u.shape === 'gate' ? Math.min(0.55, u.h * 0.5) : null,
        );
      }
      roofTop = I(u.gx, u.gy, u.h)[1];
      if (u.shape === 'gate') {
        var rh = 0.5,
          m = u.gy + u.d / 2;
        poly(
          sc,
          g,
          [
            I(u.gx, u.gy + u.d, u.h),
            I(u.gx + u.w, u.gy + u.d, u.h),
            I(u.gx + u.w, m, u.h + rh),
            I(u.gx, m, u.h + rh),
          ],
          f[1],
        );
        poly(
          sc,
          g,
          [
            I(u.gx + u.w, u.gy, u.h),
            I(u.gx + u.w, u.gy + u.d, u.h),
            I(u.gx + u.w, m, u.h + rh),
          ],
          f[2],
        );
        roofTop = I(u.gx, m, u.h + rh)[1];
      } else if (u.shape === 'awning') {
        boxFaces(
          sc,
          g,
          u.gx + u.w * 0.32,
          u.gy + u.d,
          u.w * 0.36,
          0.28,
          0.06,
          [f[2], f[2], f[2]],
          0.55,
        );
        boxFaces(
          sc,
          g,
          u.gx + u.w * 0.62,
          u.gy + u.d * 0.25,
          u.w * 0.22,
          u.d * 0.22,
          0.25,
          f,
          u.h,
        );
        roofTop = Math.min(
          roofTop,
          I(u.gx + u.w * 0.62, u.gy + u.d * 0.25, u.h + 0.25)[1],
        );
      } else if (u.shape === 'vault') {
        var vc = u.gx + u.w * 0.5,
          vz = u.h * 0.24,
          vr = Math.min(0.26, u.w * 0.14),
          pts = [];
        for (var a = 0; a < 24; a++) {
          var th = (a / 24) * Math.PI * 2;
          pts.push(
            I(vc + Math.cos(th) * vr, u.gy + u.d, vz + Math.sin(th) * vr),
          );
        }
        el(
          'polygon',
          {
            points: P(pts),
            fill: f[2],
            stroke: C.ink,
            'stroke-width': sc.sw * 0.8,
          },
          g,
        );
        var vcp = I(vc, u.gy + u.d, vz);
        el('circle', { cx: vcp[0], cy: vcp[1], r: 1.6 * sc.k, fill: C.ink }, g);
        boxFaces(
          sc,
          g,
          u.gx + u.w * 0.15,
          u.gy + u.d * 0.15,
          u.w * 0.3,
          u.d * 0.3,
          0.18,
          f,
          u.h,
        );
      } else if (u.shape === 'queue') {
        boxFaces(
          sc,
          g,
          u.gx + 0.06,
          u.gy + 0.06,
          u.w - 0.12,
          u.d - 0.12,
          0.1,
          F.ochre,
          u.h,
        );
        roofTop = I(u.gx + 0.06, u.gy + 0.06, u.h + 0.1)[1];
        var pg = el('g', { class: 'parcels' }, g);
        out.parcels = pg;
        var slot = (u.conv || 0.65) / 3.2;
        for (var j = 0; j < 3; j++) {
          boxFaces(
            sc,
            pg,
            u.gx + u.w + 0.05 + j * slot,
            cy0 + cd * 0.2,
            slot * 0.7,
            cd * 0.6,
            0.16,
            F.ochre,
            0.16,
          );
        }
        var s0 = I(0, 0, 0),
          s1 = I(slot, 0, 0);
        out.slot = [s1[0] - s0[0], s1[1] - s0[1]];
      }
      out.base = I(u.gx + u.w, u.gy + u.d, 0);
      out.cx = I(u.gx + u.w / 2, u.gy + u.d / 2, 0)[0];
      if (opt.posts) {
        out.post =
          u.signSide === 'left'
            ? recorder(sc, p, u.gx + u.w + 0.25, u.gy + 0.15)
            : recorder(sc, p, u.gx - 0.22, u.gy + u.d + 0.22);
      }
    }
    out.roofTop = roofTop;
    if (opt.signs) {
      if (u.signSide === 'left') {
        var lc =
          u.shape === 'silo'
            ? I(u.cx - u.r, u.cy + u.r, 0)
            : I(u.gx, u.gy + u.d, u.h * 0.6);
        out.sign = sign(
          sc,
          g,
          lc[0] - 8 * sc.k - (u.shape === 'silo' ? u.r * 45 * sc.s : 0),
          lc[1],
          u.name,
          opt.roles === false ? '' : u.role,
          'left',
        );
      } else if (u.signSide === 'right') {
        var rc =
          u.shape === 'silo'
            ? I(u.cx + u.r, u.cy - u.r, 0.7)
            : I(u.gx + u.w, u.gy, u.h * 0.6);
        out.sign = sign(
          sc,
          g,
          rc[0] + 8 * sc.k + (u.shape === 'silo' ? u.r * 12 * sc.s : 0),
          rc[1],
          u.name,
          opt.roles === false ? '' : u.role,
          'right',
        );
      } else {
        out.sign = sign(
          sc,
          g,
          out.cx,
          roofTop - 3,
          u.name,
          opt.roles === false ? '' : u.role,
        );
      }
    }
    return out;
  }

  function cutout(sc, p, c, opt) {
    var I = sc.iso,
      g = el('g', { class: 'cutout' }, p),
      f = F.kraft,
      L = c.gx1 - c.gx0,
      H = c.H,
      gy = c.gy;
    var sh = [
      I(c.gx0, gy, 0),
      I(c.gx1, gy, 0),
      I(c.gx1 + 0.5, gy - 0.9, 0),
      I(c.gx0 + 0.2, gy - 0.4, 0),
    ];
    el('polygon', { points: P(sh), fill: 'rgba(35,34,43,.07)' }, g);
    var s1 = I(c.gx1 - 0.3, gy, H * 0.55),
      s2 = I(c.gx1 + 0.35, gy - 0.95, 0);
    var stick = el(
      'line',
      {
        x1: s1[0],
        y1: s1[1],
        x2: s2[0],
        y2: s2[1],
        stroke: f[2],
        'stroke-width': 2.4 * sc.k,
        'stroke-linecap': 'round',
      },
      g,
    );
    var fac = el('g', null, g);
    var prof = [
      I(c.gx0, gy, 0),
      I(c.gx0, gy, H * 0.78),
      I(c.gx0 + L * 0.16, gy, H * 0.78),
      I(c.gx0 + L * 0.16, gy, H),
      I(c.gx1 - L * 0.16, gy, H),
      I(c.gx1 - L * 0.16, gy, H * 0.78),
      I(c.gx1, gy, H * 0.78),
      I(c.gx1, gy, 0),
    ];
    el('polygon', { points: P(prof), fill: f[0] }, fac);
    [
      [0.12, 0.42],
      [0.56, 0.42],
      [0.12, 0.08],
      [0.7, 0.08],
    ].forEach(function (q, i) {
      var a = c.gx0 + L * q[0],
        ww = L * 0.2,
        z = H * q[1],
        wh = H * 0.2;
      if (i === 2) {
        ww = L * 0.18;
        wh = H * 0.26;
      }
      el(
        'polygon',
        {
          points: P([
            I(a, gy, z),
            I(a + ww, gy, z),
            I(a + ww, gy, z + wh),
            I(a, gy, z + wh),
          ]),
          fill: f[2],
        },
        fac,
      );
    });
    var dpa = c.gx0 + L * 0.42;
    el(
      'polygon',
      {
        points: P([
          I(dpa, gy, 0),
          I(dpa + L * 0.16, gy, 0),
          I(dpa + L * 0.16, gy, H * 0.34),
          I(dpa, gy, H * 0.34),
        ]),
        fill: f[2],
      },
      fac,
    );
    el(
      'polygon',
      {
        points: P(prof),
        fill: 'none',
        stroke: C.ink,
        'stroke-width': sc.sw,
        'stroke-dasharray': '4 3',
        'stroke-linejoin': 'round',
      },
      fac,
    );
    var tp = I(c.gx0 + L * 0.16, gy, H * 0.78);
    var tg = el('g', null, fac),
      tw = 36 * sc.k * 0.85,
      th = 14 * sc.k * 0.85;
    el(
      'rect',
      {
        x: tp[0] - tw - 4,
        y: tp[1] - th / 2 + 2,
        width: tw,
        height: th,
        rx: th / 2,
        fill: C.card,
        stroke: C.ink3,
        'stroke-width': 1,
      },
      tg,
    );
    txt(
      'mock',
      {
        x: tp[0] - tw / 2 - 4,
        y: tp[1] + 2 + th * 0.28,
        'text-anchor': 'middle',
        'font-family': MONO,
        'font-size': 10 * sc.k * 0.85 + 0.5,
        fill: C.ink2,
      },
      tg,
    );
    var top = minY(prof),
      mid = I(c.gx0 + L / 2, gy, 0);
    var out = { g: g, fac: fac, stick: stick, base: mid, top: top };
    if (opt.signs && !c.signBelow) {
      out.sign = sign(
        sc,
        g,
        I(c.gx0 + L / 2, gy, H)[0],
        top - 3,
        'payment processor',
        'api.processor.example',
      );
    }
    return out;
  }

  /* postcards */
  function postcard(p, l1, l2, fam, fs, o) {
    o = o || {};
    var cw = fs * 0.6,
      padX = 10,
      padY = Math.round(fs * 0.62),
      lh = fs * 1.35,
      n = l2 ? 2 : 1;
    var len = Math.max(l1.length, (l2 || '').length, (o.l2b || '').length);
    var w = Math.round(len * cw + padX * 2 + 5),
      h = Math.round(padY * 2 + lh * n);
    var g = el('g', { class: 'pc' }, p),
      inner = el('g', null, g);
    el(
      'rect',
      {
        x: -w / 2 + 1,
        y: -h + 3,
        width: w,
        height: h,
        rx: 6,
        fill: 'rgba(35,34,43,.08)',
      },
      inner,
    );
    var r = el(
      'rect',
      {
        x: -w / 2,
        y: -h,
        width: w,
        height: h,
        rx: 6,
        fill: C.card,
        stroke: C.line,
        'stroke-width': 1,
      },
      inner,
    );
    var stripe = el(
      'rect',
      {
        x: -w / 2 + 2,
        y: -h + 5,
        width: 3,
        height: h - 10,
        rx: 1.5,
        fill: F[fam][2],
      },
      inner,
    );
    var x0 = -w / 2 + padX + 5,
      y1 = -h + padY + fs * 0.98;
    var t1 = txt(
      l1,
      {
        x: x0,
        y: y1,
        'font-family': MONO,
        'font-size': fs,
        'font-weight': 500,
        fill: C.ink,
      },
      inner,
    );
    var out = {
      g: g,
      inner: inner,
      r: r,
      stripe: stripe,
      t1: t1,
      w: w,
      h: h,
      x0: x0,
      cw: cw,
      fs: fs,
      lh: lh,
      fam: fam,
    };
    if (l2) {
      var y2 = y1 + lh;
      out.y2 = y2;
      if (o.l2b) {
        /* odometer: characters that differ between l2 and l2b sit in clipped columns that roll up */
        var id = 'clp' + Math.random().toString(36).slice(2, 8);
        var cp = el('clipPath', { id: id }, inner);
        el(
          'rect',
          { x: -w / 2, y: y2 - fs * 1.02, width: w, height: fs * 1.36 },
          cp,
        );
        var cg = el('g', { 'clip-path': 'url(#' + id + ')' }, inner);
        out.cols = [];
        out.olds = [];
        out.news = [];
        for (var i = 0; i < l2.length; i++) {
          var ch = l2.charAt(i),
            nx = o.l2b.charAt(i),
            cx = x0 + i * cw;
          if (ch === ' ') {
            continue;
          }
          if (ch === nx) {
            txt(
              ch,
              {
                x: cx,
                y: y2,
                'font-family': MONO,
                'font-size': fs,
                'font-weight': 500,
                fill: C.ink,
              },
              cg,
            );
            continue;
          }
          var col = el('g', null, cg);
          out.olds.push(
            txt(
              ch,
              {
                x: cx,
                y: y2,
                'font-family': MONO,
                'font-size': fs,
                'font-weight': 600,
                fill: C.ink,
              },
              col,
            ),
          );
          out.news.push(
            txt(
              nx,
              {
                x: cx,
                y: y2 + lh,
                'font-family': MONO,
                'font-size': fs,
                'font-weight': 600,
                fill: C.ok,
              },
              col,
            ),
          );
          out.cols.push(col);
        }
      } else {
        out.t2 = txt(
          l2,
          { x: x0, y: y2, 'font-family': MONO, 'font-size': fs, fill: C.ink2 },
          inner,
        );
      }
    }
    return out;
  }
  function placeCard(c, pt, rot) {
    c.g.setAttribute(
      'transform',
      'translate(' +
        (pt[0] + (c.dx || 0)).toFixed(1) +
        ',' +
        (pt[1] - 8).toFixed(1) +
        ')',
    );
    c.inner.setAttribute('transform', 'rotate(' + (rot || 0).toFixed(2) + ')');
  }
  function along(pts, t) {
    var segs = [],
      tot = 0;
    for (var i = 1; i < pts.length; i++) {
      var l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      segs.push(l);
      tot += l;
    }
    var d = t * tot;
    for (var j = 0; j < segs.length; j++) {
      if (d <= segs[j] || j === segs.length - 1) {
        var f = segs[j] ? Math.min(1, d / segs[j]) : 0;
        return [
          pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f,
          pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f,
        ];
      }
      d -= segs[j];
    }
    return pts[pts.length - 1];
  }

  /* ---------- town data ---------- */
  /* Wide town: one street. Front row (gateway, orders, payments) faces it from the front,
   postgres and rabbitmq sit behind it in the gaps, so every roof sign has clear sky. */
  var LAND = {
    island: [-1.6, 0, 12.0, 7],
    out: [12.2, 2.5, 2.5, 2.6],
    slab: {
      pts: [
        [-1.6, -1.6],
        [10.4, 10.4],
        [3.4, 17.4],
        [-6.8, 7.2],
        [-6.8, 3.6],
      ],
      sides: [
        [2, 3],
        [1, 2, 1],
      ],
    },
    water: [
      [10.2, 1.5],
      [12.5, 1.5],
      [12.5, 5.9],
      [10.2, 5.9],
    ],
    trees: [
      [-1.1, 0.5],
      [-0.5, 0.35],
      [5.6, 0.6],
      [6.3, 0.45],
      [9.9, 6.5],
    ],
    roads: [
      [[-0.9, 3.75], [10.4, 3.75], 0.8],
      [[-0.3, 3.75], [-0.3, 2.3], 0.6],
      [[3.8, 3.75], [3.8, 2.75], 0.6],
    ],
    bridge: [[10.4, 3.75], [12.2, 3.75], 0.55],
    units: [
      {
        id: 'gateway',
        name: 'gateway',
        role: 'service',
        shape: 'gate',
        fam: 'slate',
        gx: 0,
        gy: 4.4,
        w: 2,
        d: 1.8,
        h: 1.15,
      },
      {
        id: 'postgres',
        name: 'postgres',
        role: 'database',
        shape: 'silo',
        fam: 'plum',
        cx: -0.3,
        cy: 1.55,
        r: 0.7,
        post: [0.75, 0.6],
      },
      {
        id: 'rabbitmq',
        name: 'rabbitmq',
        role: 'queue',
        shape: 'queue',
        fam: 'slate',
        gx: 2.9,
        gy: 1.45,
        w: 1.8,
        d: 1.3,
        h: 0.95,
        conv: 0.55,
      },
      {
        id: 'orders',
        name: 'orders',
        role: 'service',
        shape: 'awning',
        fam: 'ochre',
        gx: 4,
        gy: 4.4,
        w: 2,
        d: 1.8,
        h: 1.6,
      },
      {
        id: 'payments',
        name: 'payments',
        role: 'service',
        shape: 'vault',
        fam: 'sage',
        gx: 8,
        gy: 4.4,
        w: 2,
        d: 1.8,
        h: 2,
      },
    ],
    cut: { gx0: 12.6, gx1: 14.2, gy: 4.35, H: 1.4, signBelow: true },
    dOff: 0.36,
    pts: {
      gateway: [1, 3.75],
      orders: [5, 3.75],
      postgres: [-0.3, 2.3],
      payments: [9, 3.75],
      rabbitmq: [3.8, 2.8],
      edge: [10.4, 3.75],
      mid: [10.9, 3.75],
      landing: [12.2, 3.75],
      processor: [13.4, 4.5],
    },
  };
  /* Phone town: one street running down the page, buildings alternate sides,
   each sign hangs on the outside so nothing stacks. */
  var PORT = {
    slab: {
      pts: [
        [0, -1.8],
        [3.9, 2.1],
        [3.9, 15.4],
        [0, 19.3],
        [-3.9, 15.4],
        [-3.9, 2.1],
      ],
      sides: [
        [3, 4],
        [2, 3, 1],
      ],
    },
    out: [12.1, 12.1, 2, 2],
    water: [
      [9.4, 10.6],
      [10.6, 9.4],
      [12.4, 11.2],
      [11.2, 12.4],
    ],
    trees: [
      [1.95, 0.05],
      [2.6, 0.4],
    ],
    roads: [[[0.1, 0.1], [9.6, 9.6], 0.5]],
    bridge: [[9.55, 9.55], [12.1, 12.1], 0.45],
    units: [
      {
        id: 'gateway',
        name: 'gateway',
        role: 'service',
        shape: 'gate',
        fam: 'slate',
        gx: -0.5,
        gy: 1.4,
        w: 1.5,
        d: 1.5,
        h: 0.9,
        signSide: 'left',
      },
      {
        id: 'orders',
        name: 'orders',
        role: 'service',
        shape: 'awning',
        fam: 'ochre',
        gx: 3.0,
        gy: 1.1,
        w: 1.5,
        d: 1.5,
        h: 1.25,
        signSide: 'right',
      },
      {
        id: 'postgres',
        name: 'postgres',
        role: 'database',
        shape: 'silo',
        fam: 'plum',
        cx: 3.45,
        cy: 5.35,
        r: 0.62,
        lh: 0.32,
        signSide: 'left',
        post: [0.8, -0.45],
      },
      {
        id: 'payments',
        name: 'payments',
        role: 'service',
        shape: 'vault',
        fam: 'sage',
        gx: 6.2,
        gy: 4.3,
        w: 1.5,
        d: 1.5,
        h: 1.55,
        signSide: 'right',
      },
      {
        id: 'rabbitmq',
        name: 'rabbitmq',
        role: 'queue',
        shape: 'queue',
        fam: 'slate',
        gx: 5.9,
        gy: 7.8,
        w: 1.4,
        d: 1.3,
        h: 0.8,
        conv: 0.35,
        signSide: 'left',
      },
    ],
    cut: { gx0: 12.35, gx1: 13.75, gy: 13.6, H: 1.15, signBelow: true },
    pts: {
      gateway: [1.2, 1.2],
      orders: [2.8, 2.8],
      postgres: [4.4, 4.4],
      payments: [6.0, 6.0],
      rabbitmq: [7.6, 7.6],
      edge: [9.55, 9.55],
      mid: [10.75, 10.75],
      landing: [12.1, 12.1],
      processor: [13.0, 13.4],
    },
  };
  function depth(u) {
    return u.shape === 'silo' ? u.cx + u.cy - u.r : u.gx + u.gy;
  }

  function buildTown(svg, L, opt) {
    while (svg.firstChild) {
      svg.removeChild(svg.firstChild);
    }
    var sc = scene(svg, opt.s, { sw: opt.sw, k: opt.k, fs: opt.fs }),
      I = sc.iso;
    var root = el('g', null, svg),
      base = el('g', null, root),
      objs = el('g', null, root),
      top = el('g', null, root),
      ui = el('g', null, root);
    poly(
      sc,
      base,
      L.water.map(function (p) {
        return I(p[0], p[1], -0.3);
      }),
      C.water,
      { stroke: 'none' },
    );
    if (L.slab) {
      slab(sc, base, L.slab.pts, L.slab.sides, 0.35);
    } else {
      plate(sc, base, L.island[0], L.island[1], L.island[2], L.island[3], 0.35);
    }
    var outPlate = plate(
      sc,
      base,
      L.out[0],
      L.out[1],
      L.out[2],
      L.out[3],
      0.35,
    );
    L.roads.forEach(function (r) {
      roadSeg(sc, base, r[0], r[1], r[2]);
    });
    var br = L.bridge,
      bg = el('g', { class: 'bridge' }, base);
    roadSeg(sc, bg, br[0], br[1], br[2]);
    var dx = br[1][0] - br[0][0],
      dy = br[1][1] - br[0][1],
      bl = Math.hypot(dx, dy),
      px = ((-dy / bl) * br[2]) / 2,
      py = ((dx / bl) * br[2]) / 2;
    [1, -1].forEach(function (sg) {
      var a = I(br[0][0] + px * sg, br[0][1] + py * sg),
        b = I(br[1][0] + px * sg, br[1][1] + py * sg);
      el(
        'line',
        {
          x1: a[0],
          y1: a[1],
          x2: b[0],
          y2: b[1],
          stroke: C.ink,
          'stroke-width': sc.sw,
        },
        bg,
      );
    });
    L.trees.forEach(function (t) {
      var a = I(t[0], t[1], 0),
        b = I(t[0], t[1], 0.42),
        k = sc.k;
      el(
        'ellipse',
        { cx: a[0], cy: a[1], rx: 4 * k, ry: 2 * k, fill: 'rgba(35,34,43,.1)' },
        base,
      );
      el(
        'line',
        {
          x1: a[0],
          y1: a[1],
          x2: b[0],
          y2: b[1],
          stroke: C.ink,
          'stroke-width': sc.sw,
        },
        base,
      );
      el(
        'circle',
        {
          cx: b[0],
          cy: b[1] - 3.5 * k,
          r: 5 * k,
          fill: F.sage[2],
          stroke: C.ink,
          'stroke-width': sc.sw,
        },
        base,
      );
    });
    var units = {};
    L.units
      .slice()
      .sort(function (a, b) {
        return depth(a) - depth(b);
      })
      .forEach(function (u) {
        units[u.id] = drawUnit(sc, objs, u, opt);
      });
    var cut = cutout(sc, objs, L.cut, opt);
    if (opt.signs && L.cut.signBelow) {
      var o = L.out,
        cx = I(L.cut.gx0 + (L.cut.gx1 - L.cut.gx0) / 2, L.cut.gy, 0)[0],
        by = I(o[0] + o[2], o[1] + o[3], -0.35)[1];
      cut.sign = sign(
        sc,
        base,
        cx,
        by,
        'payment processor',
        'api.processor.example',
        'below',
      );
    }
    var pts = {};
    for (var k in L.pts) {
      pts[k] = I(L.pts[k][0], L.pts[k][1], 0);
    }
    return {
      sc: sc,
      root: root,
      base: base,
      objs: objs,
      top: top,
      ui: ui,
      units: units,
      cut: cut,
      pts: pts,
      outPlate: outPlate,
      L: L,
    };
  }
  function fitView(svg, g, pad) {
    try {
      var b = g.getBBox();
      svg.setAttribute(
        'viewBox',
        [
          b.x - pad[3],
          b.y - pad[0],
          b.width + pad[1] + pad[3],
          b.height + pad[0] + pad[2],
        ]
          .map(function (n) {
            return n.toFixed(1);
          })
          .join(' '),
      );
    } catch {
      /* nothing to do */
    }
  }

  /* ---------- HERO ---------- */
  var heroSvg = document.getElementById('heroSvg'),
    ledger = document.getElementById('ledger'),
    rows = [].slice.call(ledger.querySelectorAll('.lrow'));
  var mqPhone = window.matchMedia('(max-width: 640px)');
  var hero = null,
    heroTl = null,
    heroVisible = true;
  function setRow(i, s) {
    rows[i].classList.remove('ok', 'bad');
    if (s) {
      rows[i].classList.add(s);
    }
  }
  function buildHero() {
    var port = mqPhone.matches,
      L = port ? PORT : LAND;
    var T = buildTown(
      heroSvg,
      L,
      port
        ? {
            s: 0.8,
            fs: 12,
            k: 0.95,
            sw: 1.1,
            signs: true,
            posts: true,
            roles: false,
          }
        : {
            s: 1.0,
            fs: 13,
            k: 1.05,
            sw: 1.2,
            signs: true,
            posts: true,
            roles: false,
          },
    );
    var fs = port ? 11.5 : 13.5,
      fsD = port ? 13.5 : 17,
      p = T.pts,
      cards = {};
    T.paths = {
      A: [p.gateway, p.orders],
      B: [p.orders, p.postgres],
      C: [p.orders, p.payments],
      D1: [p.payments, p.edge, p.mid],
      D2: [p.mid, p.landing],
      E: [p.payments, p.rabbitmq],
    };
    cards.A = postcard(T.top, 'POST /orders', 'ord_1001 · 6540', 'slate', fs);
    cards.B = postcard(
      T.top,
      'INSERT INTO orders',
      "('ord_1001', 6540)",
      'ochre',
      fs,
    );
    cards.C = postcard(T.top, 'POST /charge', 'amount: 6540', 'ochre', fs);
    cards.E = postcard(
      T.top,
      'payment.completed',
      'ord_1001 · 6540',
      'sage',
      fs,
    );
    cards.D = postcard(T.top, 'POST /v1/charges', 'amount: 6450', 'sage', fsD, {
      l2b: 'amount: 6540',
    });
    ['A', 'B', 'C', 'E'].forEach(function (k) {
      placeCard(cards[k], T.paths[k][0], 0);
      cards[k].g.setAttribute('opacity', 0);
    });
    /* final state: D delivered, digits rolled to 6540 */
    var D = cards.D;
    D.dx = D.w * (L.dOff || 0);
    placeCard(D, p.mid, 0);
    D.cols.forEach(function (c) {
      c.setAttribute('transform', 'translate(0,' + -D.lh + ')');
    });
    D.r.setAttribute('stroke', C.ok);
    D.r.setAttribute('stroke-width', 1.5);
    D.stripe.setAttribute('fill', C.ok);
    /* expected tag */
    var tg = el('g', { opacity: 0 }, D.inner),
      tfs = fsD * 0.82,
      tw = tfs * 0.6 * 13 + 18,
      th = tfs * 1.8;
    el(
      'rect',
      {
        x: -tw / 2,
        y: -D.h - th - 6,
        width: tw,
        height: th,
        rx: th / 2,
        fill: C.bad,
      },
      tg,
    );
    txt(
      'expected 6540',
      {
        x: 0,
        y: -D.h - 6 - th * 0.31,
        'text-anchor': 'middle',
        'font-family': MONO,
        'font-size': tfs,
        'font-weight': 500,
        fill: '#fff',
      },
      tg,
    );
    D.tag = tg;
    /* AI pill */
    var pay = T.units.payments,
      pfs = port ? 12 : 13,
      pw1 = pfs * 0.55 * 21 + 52,
      pw2 = pfs * 0.55 * 5 + 40,
      ph = pfs * 2.3;
    var py = (port ? pay.roofTop : pay.sign.getBBox().y) - ph - 10;
    var pcx = pay.cx;
    var pill = el('g', { opacity: 0 }, T.ui),
      pin = el('g', null, pill),
      pox = port ? 0 : pw1 / 2 - 22;
    pcx += pox;
    var prect = el(
      'rect',
      { x: -pw1 / 2, y: 0, width: pw1, height: ph, rx: ph / 2, fill: C.accent },
      pin,
    );
    el(
      'path',
      {
        d: 'M' + (-5 - pox) + ' ' + (ph - 0.5) + ' l5 6.5 l5 -6.5 Z',
        fill: C.accent,
      },
      pin,
    );
    var ptext = txt(
      'AI is fixing payments',
      {
        x: -pw1 / 2 + 16,
        y: ph * 0.64,
        'font-family': SANS,
        'font-weight': 600,
        'font-size': pfs,
        fill: '#fff',
      },
      pin,
    );
    var dots = el('g', { class: 'typing' }, pin);
    for (var i = 0; i < 3; i++) {
      el(
        'circle',
        { cx: pw1 / 2 - 28 + i * 7, cy: ph / 2, r: 2, fill: '#fff' },
        dots,
      );
    }
    T.pill = {
      g: pill,
      rect: prect,
      text: ptext,
      dots: dots,
      w1: pw1,
      w2: pw2,
      x: pcx,
      y: py,
      x2: pox ? -pw1 / 2 : -pw2 / 2,
    };
    T.cards = cards;
    /* fit to the town plus the space the stopped card needs above the bridge */
    var ghost = postcard(
      T.top,
      'POST /v1/charges',
      'amount: 6450',
      'sage',
      fsD,
    );
    ghost.dx = D.dx;
    placeCard(ghost, p.mid, 0);
    /* reserve room for the expected tag when sizing the view */
    el(
      'rect',
      { x: -tw / 2, y: -ghost.h - th - 6, width: tw, height: th },
      ghost.inner,
    );
    fitView(heroSvg, T.root, port ? [14, 10, 8, 10] : [16, 20, 10, 16]);
    T.top.removeChild(ghost.g);
    /* clamp pill into view */
    var vb = heroSvg.getAttribute('viewBox').split(' ').map(Number);
    var minx = vb[0] + pw1 / 2 + 4,
      maxx = vb[0] + vb[2] - pw1 / 2 - 4;
    T.pill.x = Math.max(minx, Math.min(maxx, pcx));
    T.pill.y = Math.max(vb[1] + 4, py);
    pill.setAttribute(
      'transform',
      'translate(' + T.pill.x.toFixed(1) + ',' + T.pill.y.toFixed(1) + ')',
    );
    rows.forEach(function (r) {
      r.classList.remove('bad');
      r.classList.add('ok');
    });
    ledger.classList.add('passed');
    return T;
  }
  function heroTimeline(T) {
    var tl = G.timeline({ repeat: -1, paused: true }),
      c = T.cards,
      u = T.units,
      D = c.D,
      pill = T.pill,
      lamps = [];
    for (var k in u) {
      if (u[k].post) {
        lamps.push(u[k].post.lamp);
      }
    }
    function reset() {
      ['A', 'B', 'C', 'D', 'E'].forEach(function (k) {
        G.set(c[k].g, { opacity: 0 });
      });
      placeCard(D, T.paths.D1[0], 0);
      D.r.setAttribute('fill', C.card);
      D.r.setAttribute('stroke', C.line);
      D.r.setAttribute('stroke-width', 1);
      D.stripe.setAttribute('fill', F.sage[2]);
      G.set(D.cols, { y: 0 });
      D.olds.forEach(function (t) {
        t.setAttribute('fill', C.ink);
      });
      G.set(D.tag, { opacity: 0 });
      lamps.forEach(function (l) {
        l.setAttribute('fill', C.accent);
        G.set(l, { opacity: 0.6, scale: 1 });
      });
      G.set(pill.g, { opacity: 0 });
      pill.text.textContent = 'AI is fixing payments';
      pill.rect.setAttribute('width', pill.w1);
      pill.rect.setAttribute('x', -pill.w1 / 2);
      pill.text.setAttribute('x', -pill.w1 / 2 + 16);
      pill.dots.setAttribute('opacity', 1);
      if (u.rabbitmq.parcels) {
        G.set(u.rabbitmq.parcels, { x: 0, y: 0 });
      }
      G.set(T.cut.fac, { rotation: 0 });
      rows.forEach(function (r) {
        r.classList.remove('ok', 'bad');
      });
      ledger.classList.remove('passed');
    }
    function show(card, pt, at) {
      tl.call(
        function () {
          placeCard(card, pt, 0);
        },
        null,
        at,
      );
      tl.fromTo(
        card.g,
        { opacity: 0 },
        { opacity: 1, duration: 0.2, immediateRender: false },
        at,
      );
    }
    function move(card, pts, at, dur, ease) {
      var o = { t: 0 };
      tl.fromTo(
        o,
        { t: 0 },
        {
          t: 1,
          duration: dur,
          ease: ease || 'power2.inOut',
          immediateRender: false,
          onUpdate: function () {
            placeCard(
              card,
              along(pts, o.t),
              Math.sin(o.t * Math.PI) *
                2 *
                (pts[pts.length - 1][0] >= pts[0][0] ? 1 : -1),
            );
          },
        },
        at,
      );
    }
    function pulse(unit, at) {
      var l = u[unit] && u[unit].post && u[unit].post.lamp;
      if (!l) {
        return;
      }
      tl.fromTo(
        l,
        { scale: 1, opacity: 0.6 },
        {
          scale: 1.6,
          opacity: 1,
          duration: 0.2,
          yoyo: true,
          repeat: 1,
          transformOrigin: '50% 50%',
          immediateRender: false,
        },
        at,
      );
    }
    tl.call(reset, null, 0.01);
    /* A */
    show(c.A, T.paths.A[0], 0.4);
    pulse('gateway', 0.5);
    move(c.A, T.paths.A, 0.6, 1.0);
    pulse('orders', 1.55);
    tl.call(setRow, [0, 'ok'], 1.6);
    tl.to(c.A.g, { opacity: 0, duration: 0.2 }, 1.6);
    /* B */
    show(c.B, T.paths.B[0], 1.8);
    move(c.B, T.paths.B, 2.0, 1.0);
    pulse('postgres', 2.95);
    tl.to(
      u.postgres.top,
      { attr: { fill: C.okbg }, duration: 0.15, yoyo: true, repeat: 1 },
      3.0,
    );
    tl.call(setRow, [1, 'ok'], 3.0);
    tl.to(c.B.g, { opacity: 0, duration: 0.2 }, 3.0);
    /* C */
    show(c.C, T.paths.C[0], 3.2);
    pulse('orders', 3.3);
    move(c.C, T.paths.C, 3.4, 1.0);
    pulse('payments', 4.35);
    tl.call(setRow, [2, 'ok'], 4.4);
    tl.to(c.C.g, { opacity: 0, duration: 0.2 }, 4.4);
    /* D: payments sends 6450 and the card is stopped on the bridge */
    show(D, T.paths.D1[0], 4.6);
    pulse('payments', 4.7);
    move(D, T.paths.D1, 4.8, 1.0, 'power2.out');
    tl.to(
      D.r,
      {
        attr: { fill: C.badbg, stroke: C.bad, 'stroke-width': 1.5 },
        duration: 0.3,
      },
      5.85,
    );
    tl.to(D.stripe, { attr: { fill: C.bad }, duration: 0.3 }, 5.85);
    tl.to(D.olds, { attr: { fill: C.bad }, duration: 0.25 }, 5.9);
    tl.fromTo(
      D.inner,
      { x: 0 },
      {
        keyframes: [
          { x: -4, duration: 0.06 },
          { x: 4, duration: 0.08 },
          { x: -2, duration: 0.08 },
          { x: 0, duration: 0.08 },
        ],
        immediateRender: false,
      },
      5.85,
    );
    tl.fromTo(
      D.tag,
      { opacity: 0, y: 6 },
      {
        opacity: 1,
        y: 0,
        duration: 0.3,
        ease: 'back.out(2)',
        immediateRender: false,
      },
      6.0,
    );
    tl.to(
      u.payments.post.lamp,
      { attr: { fill: C.bad }, opacity: 1, duration: 0.2 },
      5.85,
    );
    tl.call(setRow, [3, 'bad'], 5.95);
    /* AI fixes payments, the digits roll to 6540 */
    tl.fromTo(
      pill.g,
      { opacity: 0, y: 12 },
      {
        opacity: 1,
        y: 0,
        duration: 0.4,
        ease: 'back.out(1.6)',
        immediateRender: false,
      },
      7.4,
    );
    tl.to(
      u.payments.wins,
      { opacity: 0.3, duration: 0.12, stagger: 0.06, yoyo: true, repeat: 1 },
      7.8,
    );
    tl.call(
      function () {
        pill.text.textContent = 'Fixed';
        pill.rect.setAttribute('width', pill.w2);
        pill.rect.setAttribute('x', pill.x2);
        pill.text.setAttribute('x', pill.x2 + 16);
        pill.dots.setAttribute('opacity', 0);
      },
      null,
      9.3,
    );
    tl.to(pill.g, { opacity: 0, duration: 0.3 }, 9.9);
    tl.to(D.tag, { opacity: 0, duration: 0.2 }, 9.3);
    D.cols.forEach(function (col, i) {
      tl.fromTo(
        col,
        { y: 0 },
        {
          y: -D.lh,
          duration: 0.55,
          ease: 'power3.inOut',
          immediateRender: false,
        },
        9.35 + i * 0.14,
      );
    });
    tl.to(D.r, { attr: { fill: C.okbg, stroke: C.ok }, duration: 0.3 }, 9.9);
    tl.to(D.stripe, { attr: { fill: C.ok }, duration: 0.3 }, 9.9);
    tl.to(
      u.payments.post.lamp,
      { attr: { fill: C.accent }, opacity: 0.6, duration: 0.3 },
      9.9,
    );
    tl.call(setRow, [3, 'ok'], 9.95);
    tl.to(D.r, { attr: { fill: C.card }, duration: 0.4 }, 10.6);
    move(D, T.paths.D2, 10.6, 0.8);
    tl.to(
      T.cut.fac,
      {
        keyframes: [
          { rotation: -2, duration: 0.14 },
          { rotation: 1, duration: 0.14 },
          { rotation: 0, duration: 0.2 },
        ],
        svgOrigin: T.cut.base[0] + ' ' + T.cut.base[1],
      },
      11.4,
    );
    /* E */
    show(c.E, T.paths.E[0], 11.6);
    pulse('payments', 11.7);
    move(c.E, T.paths.E, 11.8, 1.0);
    pulse('rabbitmq', 12.75);
    if (u.rabbitmq.parcels) {
      tl.fromTo(
        u.rabbitmq.parcels,
        { x: 0, y: 0 },
        {
          x: u.rabbitmq.slot[0],
          y: u.rabbitmq.slot[1],
          duration: 0.4,
          immediateRender: false,
        },
        12.8,
      );
    }
    tl.call(setRow, [4, 'ok'], 12.8);
    tl.to(c.E.g, { opacity: 0, duration: 0.2 }, 12.9);
    tl.call(
      function () {
        ledger.classList.add('passed');
      },
      null,
      13.0,
    );
    tl.to(D.g, { opacity: 0, duration: 0.6 }, 15.5);
    tl.to({}, { duration: 0.01 }, 16.1);
    return tl;
  }
  function startHero() {
    hero = buildHero();
    if (!hasGsap) {
      return;
    }
    if (heroTl) {
      heroTl.kill();
    }
    heroTl = heroTimeline(hero);
    if (heroVisible && !document.hidden) {
      heroTl.play(0);
    }
  }
  startHero();
  if (hasGsap) {
    if (ST) {
      ST.create({
        trigger: '#heroStage',
        start: 'top bottom',
        end: 'bottom top',
        onToggle: function (s) {
          heroVisible = s.isActive;
          if (!heroTl) {
            return;
          }
          if (s.isActive && !document.hidden) {
            heroTl.play();
          } else {
            heroTl.pause();
          }
        },
      });
    }
    document.addEventListener('visibilitychange', function () {
      if (!heroTl) {
        return;
      }
      if (document.hidden) {
        heroTl.pause();
      } else if (heroVisible) {
        heroTl.play();
      }
    });
  }
  var rebuildTimer;
  function onMq() {
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(function () {
      startHero();
      buildIsland(true);
    }, 60);
  }
  if (mqPhone.addEventListener) {
    mqPhone.addEventListener('change', onMq);
  } else if (mqPhone.addListener) {
    mqPhone.addListener(onMq);
  }

  /* ---------- PROBLEM ---------- */
  function slab(sc, p, pts, sides, t) {
    var g = el('g', null, p),
      U = sc.uv;
    sides.forEach(function (s) {
      var a = pts[s[0]],
        b = pts[s[1]];
      poly(
        sc,
        g,
        [U(a[0], a[1]), U(b[0], b[1]), U(b[0], b[1], -t), U(a[0], a[1], -t)],
        C.gs,
      );
      if (s[2]) {
        poly(
          sc,
          g,
          [U(a[0], a[1]), U(b[0], b[1]), U(b[0], b[1], -t), U(a[0], a[1], -t)],
          'rgba(35,34,43,.07)',
          { stroke: 'none' },
        );
      }
    });
    poly(
      sc,
      g,
      pts.map(function (q) {
        return U(q[0], q[1]);
      }),
      C.gt,
    );
    return g;
  }
  function doorTag(sc, p, hx, hy, dir, lines, fs, drop) {
    var g = el('g', null, p),
      cw = fs * 0.6,
      len = Math.max.apply(
        null,
        lines.map(function (s) {
          return s.length;
        }),
      ),
      w = len * cw + 44,
      lh = fs * 1.4,
      h = lines.length * lh + 14;
    var tx = dir > 0 ? hx + 10 : hx - 10 - w,
      ty = hy + drop;
    el('circle', { cx: hx, cy: hy, r: 2, fill: C.ink }, g);
    el(
      'path',
      {
        d:
          'M' +
          hx +
          ' ' +
          hy +
          ' L' +
          (tx + (dir > 0 ? 18 : w - 18)) +
          ' ' +
          ty,
        stroke: C.ink3,
        'stroke-width': 1,
        fill: 'none',
      },
      g,
    );
    el(
      'rect',
      {
        x: tx + 1,
        y: ty + 3,
        width: w,
        height: h,
        rx: 5,
        fill: 'rgba(35,34,43,.08)',
      },
      g,
    );
    el(
      'rect',
      {
        x: tx,
        y: ty,
        width: w,
        height: h,
        rx: 5,
        fill: C.card,
        stroke: C.line,
      },
      g,
    );
    el(
      'circle',
      {
        cx: tx + (dir > 0 ? 18 : w - 18),
        cy: ty + 5,
        r: 2.2,
        fill: 'none',
        stroke: C.ink3,
        'stroke-width': 1,
      },
      g,
    );
    var cy = ty + 7 + (lh * lines.length) / 2;
    el('circle', { cx: tx + 17, cy: cy, r: 7, fill: C.ok }, g);
    var tick = el(
      'path',
      {
        d: 'M' + (tx + 13.5) + ' ' + cy + ' l2.4 2.4 l4.4 -4.8',
        fill: 'none',
        stroke: '#fff',
        'stroke-width': 1.8,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'stroke-dasharray': 12,
        'stroke-dashoffset': 0,
      },
      g,
    );
    lines.forEach(function (s, i) {
      txt(
        s,
        {
          x: tx + 32,
          y: ty + 7 + lh * (i + 0.72),
          'font-family': MONO,
          'font-size': fs,
          fill: i === 0 ? C.ink : C.ink2,
        },
        g,
      );
    });
    return { g: g, tick: tick, hx: hx, hy: hy };
  }
  var probParts = {};
  var DISPLAY = "'Bricolage Grotesque', Figtree, system-ui, sans-serif";
  /* the message itself, drawn large: 6450 with the swapped digits in red */
  function bigCard(p, cx, bottomY, o) {
    var g = el('g', { class: 'big' }, p),
      pad = o.pad,
      hs = o.hs,
      bs = o.bs,
      ns = o.ns;
    var inner = el('g', null, g);
    var shadow = el('rect', { rx: 10, fill: 'rgba(35,34,43,.08)' }, inner);
    var box = el(
      'rect',
      { rx: 10, fill: C.card, stroke: C.line, 'stroke-width': 1.2 },
      inner,
    );
    var stripe = el('rect', { rx: 2, width: 4, fill: C.bad }, inner);
    var head = txt(
      'payments → payment processor',
      { x: 0, y: 0, 'font-family': MONO, 'font-size': hs, fill: C.ink3 },
      inner,
    );
    var line = txt(
      'POST /v1/charges',
      {
        x: 0,
        y: 0,
        'font-family': MONO,
        'font-size': hs * 1.12,
        'font-weight': 500,
        fill: C.ink,
      },
      inner,
    );
    var lab = txt(
      'amount',
      { x: 0, y: 0, 'font-family': MONO, 'font-size': hs, fill: C.ink2 },
      inner,
    );
    var num = el(
      'text',
      {
        x: 0,
        y: 0,
        'font-family': DISPLAY,
        'font-weight': 700,
        'font-size': bs,
        'letter-spacing': -bs * 0.02,
        fill: C.ink,
      },
      inner,
    );
    [
      ['6', C.ink],
      ['45', C.bad],
      ['0', C.ink],
    ].forEach(function (a) {
      var t = el('tspan', { fill: a[1] }, num);
      t.textContent = a[0];
    });
    var n1 = txt(
      'what the order said:',
      { x: 0, y: 0, 'font-family': MONO, 'font-size': ns, fill: C.ink2 },
      inner,
    );
    var n2 = txt(
      '6540',
      {
        x: 0,
        y: 0,
        'font-family': MONO,
        'font-size': ns * 1.25,
        'font-weight': 600,
        fill: C.ink,
      },
      inner,
    );
    var nw = num.getComputedTextLength() || bs * 2.4,
      n1w = n1.getComputedTextLength() || ns * 12;
    var x0 = pad + 8,
      yy = pad + hs;
    head.setAttribute('x', x0);
    head.setAttribute('y', yy);
    yy += hs * 1.75;
    line.setAttribute('x', x0);
    line.setAttribute('y', yy);
    yy += hs * 1.9;
    lab.setAttribute('x', x0);
    lab.setAttribute('y', yy);
    var base = yy + bs * 0.78;
    num.setAttribute('x', x0 - bs * 0.04);
    num.setAttribute('y', base);
    var W, H;
    if (o.noteBelow) {
      n1.setAttribute('x', x0);
      n1.setAttribute('y', base + ns * 1.9);
      n2.setAttribute('x', x0 + n1w + ns * 0.5);
      n2.setAttribute('y', base + ns * 1.9);
      W = Math.max(nw, n1w + ns * 4) + x0 + pad;
      H = base + ns * 1.9 + pad;
    } else {
      var nx = x0 + nw + bs * 0.14;
      n1.setAttribute('x', nx);
      n1.setAttribute('y', base - ns * 1.6);
      n2.setAttribute('x', nx);
      n2.setAttribute('y', base);
      W = nx + n1w + pad;
      H = base + pad * 0.9;
    }
    W = Math.max(
      W,
      x0 + (line.getComputedTextLength() || 0) + pad,
      x0 + (head.getComputedTextLength() || 0) + pad,
    );
    box.setAttribute('width', W);
    box.setAttribute('height', H);
    shadow.setAttribute('x', 2);
    shadow.setAttribute('y', 4);
    shadow.setAttribute('width', W);
    shadow.setAttribute('height', H);
    stripe.setAttribute('x', 4);
    stripe.setAttribute('y', 8);
    stripe.setAttribute('height', H - 16);
    inner.setAttribute(
      'transform',
      'translate(' +
        (cx - W / 2).toFixed(1) +
        ',' +
        (bottomY - H).toFixed(1) +
        ')',
    );
    return { g: g, inner: inner, w: W, h: H };
  }
  function buildProblem(svg, port) {
    while (svg.firstChild) {
      svg.removeChild(svg.firstChild);
    }
    var s = port ? 1.15 : 1.6,
      sc = scene(svg, s, {
        sw: port ? 1.2 : 1.35,
        k: port ? 1 : 1.35,
        fs: port ? 12 : 14,
      }),
      U = sc.uv,
      I = sc.iso;
    var root = el('g', null, svg),
      parts = {},
      objs;
    var proc = {
      name: 'payment processor',
      role: 'outside API',
      fam: 'slate',
      w: 2,
      d: 2,
      h: 1.8,
    };
    if (!port) {
      slab(
        sc,
        root,
        [
          [-12.4, 4.6],
          [-9.2, 1.4],
          [9.2, 1.4],
          [12.4, 4.6],
          [9.2, 7.8],
          [-9.2, 7.8],
        ],
        [
          [5, 0],
          [4, 5],
          [3, 4, 1],
        ],
        0.35,
      );
      el(
        'polygon',
        {
          points: P([U(-10.9, 6.1), U(10.9, 6.1), U(9.7, 7.3), U(-9.7, 7.3)]),
          fill: C.road,
        },
        root,
      );
      objs = el('g', null, root);
      drawUnit(
        sc,
        objs,
        {
          name: 'payments',
          role: 'service',
          shape: 'vault',
          fam: 'sage',
          gx: -3.45,
          gy: 5.45,
          w: 2,
          d: 2,
          h: 2,
        },
        { signs: true },
      );
      proc.gx = 5.45;
      proc.gy = -3.45;
      drawUnit(sc, objs, proc, { signs: true, posts: false });
      var h1 = I(-1.45, 5.45, 0.75),
        h2 = I(5.45, -1.45, 0.75);
      parts.tags = [
        doorTag(
          sc,
          root,
          h1[0],
          h1[1],
          1,
          ['payments tests · 63 passed'],
          13,
          92,
        ),
        doorTag(
          sc,
          root,
          h2[0],
          h2[1],
          -1,
          ['the processor accepted it'],
          13,
          92,
        ),
      ];
      var rp = U(0, 6.7);
      parts.card = bigCard(root, rp[0], rp[1] - 30, {
        pad: 24,
        hs: 15,
        bs: 160,
        ns: 16,
        noteBelow: true,
      });
      fitView(svg, root, [12, 16, 16, 16]);
    } else {
      slab(
        sc,
        root,
        [
          [0, -2],
          [3.6, 1.6],
          [3.6, 25.6],
          [0, 29.2],
          [-3.6, 25.6],
          [-3.6, 1.6],
        ],
        [
          [3, 4],
          [2, 3, 1],
        ],
        0.35,
      );
      el(
        'polygon',
        {
          points: P([U(-0.6, 3.6), U(0.6, 3.6), U(0.6, 23.6), U(-0.6, 23.6)]),
          fill: C.road,
        },
        root,
      );
      objs = el('g', null, root);
      drawUnit(
        sc,
        objs,
        {
          name: 'payments',
          role: 'service',
          shape: 'vault',
          fam: 'sage',
          gx: 0,
          gy: 0,
          w: 2,
          d: 2,
          h: 1.6,
        },
        { signs: true },
      );
      proc.gx = 11.5;
      proc.gy = 11.5;
      proc.h = 1.5;
      drawUnit(sc, objs, proc, { signs: true, posts: false });
      var a1 = I(2, 0.3, 1.0),
        a2 = I(11.5, 13.2, 0.9);
      parts.tags = [
        doorTag(
          sc,
          root,
          a1[0],
          a1[1],
          1,
          ['payments tests', '63 passed'],
          12,
          -4,
        ),
        doorTag(
          sc,
          root,
          a2[0],
          a2[1],
          -1,
          ['the processor', 'accepted it'],
          12,
          -6,
        ),
      ];
      var mid = U(0, 12.1);
      parts.card = bigCard(root, mid[0], 318, {
        pad: 18,
        hs: 12.5,
        bs: 96,
        ns: 13,
        noteBelow: true,
      });
      fitView(svg, root, [10, 8, 10, 8]);
    }
    return parts;
  }
  var probLand = document.getElementById('probLand'),
    probPort = document.getElementById('probPort');
  function buildProblems() {
    probParts.land = buildProblem(probLand, false);
    probParts.port = buildProblem(probPort, true);
  }
  buildProblems();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      if (!probParts.played) {
        buildProblems();
      }
    });
  }

  function problemTimeline() {
    probParts.played = true;
    var parts = mqPhone.matches ? probParts.port : probParts.land,
      tl = G.timeline({ paused: true });
    parts.tags.forEach(function (t, i) {
      tl.fromTo(
        t.g,
        { rotation: i ? 18 : -18, opacity: 0 },
        {
          rotation: 0,
          opacity: 1,
          duration: 0.7,
          ease: 'back.out(2)',
          svgOrigin: t.hx + ' ' + t.hy,
        },
        0.1 + i * 0.25,
      );
      tl.fromTo(
        t.tick,
        { attr: { 'stroke-dashoffset': 12 } },
        { attr: { 'stroke-dashoffset': 0 }, duration: 0.3 },
        0.6 + i * 0.25,
      );
    });
    tl.fromTo(
      parts.card.g,
      { opacity: 0, y: -14 },
      { opacity: 1, y: 0, duration: 0.6, ease: 'power2.out' },
      1.0,
    );
    tl.fromTo(
      '#ticket',
      { y: -12, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.35, ease: 'back.out(2)' },
      2.0,
    );
    return tl;
  }
  /* ---------- HOW ---------- */
  var islandSvg = document.getElementById('islandSvg'),
    howT = null;
  function buildIsland() {
    var port = mqPhone.matches;
    var T = buildTown(
      islandSvg,
      port ? PORT : LAND,
      port
        ? {
            s: 0.8,
            fs: 12,
            k: 0.95,
            sw: 1.1,
            signs: true,
            posts: true,
            roles: false,
          }
        : {
            s: 0.98,
            fs: 12.5,
            k: 1,
            sw: 1.2,
            signs: true,
            posts: true,
            roles: false,
          },
    );
    var U = T.sc.uv,
      L = T.L;
    /* dashed line around the island: the slab outline pushed outwards a little */
    var sp = L.slab.pts,
      cu = 0,
      cv = 0;
    sp.forEach(function (q) {
      cu += q[0] / sp.length;
      cv += q[1] / sp.length;
    });
    var b = sp.map(function (q) {
      var du = q[0] - cu,
        dv = (q[1] - cv) / 2,
        l = Math.hypot(du, dv) || 1;
      return U(q[0] + (du / l) * 0.45, q[1] + (dv / l) * 0.9, -0.2);
    });
    T.boundary = el(
      'polygon',
      {
        points: P(b),
        fill: 'none',
        stroke: C.ink3,
        'stroke-width': 1.2,
        'stroke-dasharray': '4 4',
      },
      T.base,
    );
    T.base.insertBefore(T.boundary, T.base.children[1]);
    var e1 = b[port ? 4 : 2],
      e2 = b[port ? 5 : 3],
      lp = [(e1[0] + e2[0]) / 2, (e1[1] + e2[1]) / 2 + 30],
      lg = el('g', null, T.ui),
      lw = 112 * (port ? 0.9 : 1),
      lh = 20;
    el(
      'rect',
      {
        x: lp[0] - lw / 2,
        y: lp[1] - lh / 2,
        width: lw,
        height: lh,
        rx: lh / 2,
        fill: C.paper,
        stroke: C.ink3,
        'stroke-width': 1,
      },
      lg,
    );
    txt(
      'isolated network',
      {
        x: lp[0],
        y: lp[1] + 4,
        'text-anchor': 'middle',
        'font-family': MONO,
        'font-size': port ? 10 : 11,
        fill: C.ink2,
      },
      lg,
    );
    T.netLabel = lg;
    /* numbered markers */
    function marker(n, x, y) {
      var g = el('g', { class: 'mk' }, T.ui);
      el(
        'circle',
        {
          cx: x,
          cy: y,
          r: 11,
          fill: C.card,
          stroke: C.ink,
          'stroke-width': 1.25,
        },
        g,
      );
      txt(
        String(n),
        {
          x: x,
          y: y + 4,
          'text-anchor': 'middle',
          'font-family': SANS,
          'font-weight': 600,
          'font-size': 12,
          fill: C.ink,
        },
        g,
      );
      return g;
    }
    var pay = T.units.payments,
      pb = pay.sign.getBBox(),
      rec = T.units.orders.post,
      cs = T.cut.sign.getBBox();
    T.markers = [
      marker(1, pb.x + pb.width + 16, pb.y + pb.height / 2),
      marker(2, rec.x - 16, rec.y - 4),
      marker(3, cs.x + cs.width + 16, cs.y + cs.height / 2),
    ];
    fitView(islandSvg, T.root, [10, 16, 10, 16]);
    howT = T;
    return T;
  }
  buildIsland();
  var yLines = [].slice.call(document.querySelectorAll('#yamlPre .ln'));
  function hl(b) {
    yLines.forEach(function (l) {
      l.classList.toggle('hl', +l.getAttribute('data-b') === b);
    });
  }
  function howTimeline() {
    var T = howT,
      tl = G.timeline({ paused: true }),
      order = ['gateway', 'orders', 'payments', 'postgres', 'rabbitmq'];
    order.forEach(function (id) {
      var u = T.units[id];
      G.set(u.g, { scaleY: 0, svgOrigin: u.base[0] + ' ' + u.base[1] });
      if (u.post) {
        G.set(u.post.g, {
          scale: 0,
          svgOrigin: u.post.x + ' ' + (u.post.y + 20),
        });
      }
    });
    G.set(T.cut.fac, {
      scaleY: 0,
      svgOrigin: T.cut.base[0] + ' ' + T.cut.base[1],
    });
    G.set([T.cut.stick, T.cut.sign], { opacity: 0 });
    G.set([T.boundary, T.netLabel].concat(T.markers), { opacity: 0 });
    tl.call(
      function () {
        hl(-1);
      },
      null,
      0,
    );
    order.forEach(function (id, i) {
      var u = T.units[id],
        at = 0.3 + i * 0.75;
      tl.call(hl, [i], at);
      tl.fromTo(
        u.g,
        { scaleY: 0 },
        {
          scaleY: 1,
          duration: 0.5,
          ease: 'back.out(1.6)',
          svgOrigin: u.base[0] + ' ' + u.base[1],
          immediateRender: false,
        },
        at + 0.1,
      );
      if (u.post) {
        tl.fromTo(
          u.post.g,
          { scale: 0 },
          {
            scale: 1,
            duration: 0.3,
            ease: 'back.out(2)',
            svgOrigin: u.post.x + ' ' + (u.post.y + 20),
            immediateRender: false,
          },
          at + 0.3,
        );
      }
    });
    var at = 0.3 + 5 * 0.75;
    tl.call(hl, [5], at);
    tl.fromTo(
      T.cut.fac,
      { scaleY: 0 },
      {
        scaleY: 1,
        duration: 0.6,
        ease: 'back.out(1.4)',
        svgOrigin: T.cut.base[0] + ' ' + T.cut.base[1],
        immediateRender: false,
      },
      at + 0.1,
    );
    tl.to([T.cut.stick, T.cut.sign], { opacity: 1, duration: 0.3 }, at + 0.55);
    tl.call(
      function () {
        hl(-1);
      },
      null,
      at + 1.1,
    );
    tl.to(
      T.boundary,
      { opacity: 1, duration: 0.6, ease: 'power1.out' },
      at + 0.9,
    );
    tl.to(T.netLabel, { opacity: 1, duration: 0.4 }, at + 1.3);
    tl.to(T.markers, { opacity: 1, duration: 0.3, stagger: 0.15 }, at + 1.6);
    return tl;
  }

  /* ---------- AI desk ---------- */
  var deskSvg = document.getElementById('deskSvg'),
    desk = {};
  (function buildDesk() {
    var sc = scene(deskSvg, 1, { sw: 1.2, k: 1, fs: 11 }),
      U = sc.uv,
      I = sc.iso,
      root = el('g', { transform: 'translate(580,118)' }, deskSvg);
    var plank = [
      [-17.6, 1.2],
      [-16.4, 0],
      [16.4, 0],
      [17.6, 1.2],
      [16.4, 2.4],
      [-16.4, 2.4],
    ];
    var g = el('g', null, root),
      t = 0.22;
    [
      [5, 0],
      [4, 5],
      [3, 4],
    ].forEach(function (s, i) {
      var a = plank[s[0]],
        b = plank[s[1]];
      poly(
        sc,
        g,
        [U(a[0], a[1]), U(b[0], b[1]), U(b[0], b[1], -t), U(a[0], a[1], -t)],
        i === 2 ? F.ochre[2] : F.ochre[0],
      );
    });
    poly(
      sc,
      g,
      plank.map(function (q) {
        return U(q[0], q[1]);
      }),
      F.ochre[1],
    );
    var bld = el('g', { class: 'desk-bld' }, root);
    var u = drawUnit(
      sc,
      bld,
      {
        name: 'payments',
        role: 'service',
        shape: 'vault',
        fam: 'sage',
        gx: 8.35,
        gy: -8.05,
        w: 1.5,
        d: 1.5,
        h: 1.7,
      },
      { signs: false, posts: true },
    );
    desk.lamp = u.post.lamp;
    desk.card = postcard(bld, 'POST /v1/charges', 'amount: 6540', 'sage', 11);
    desk.card.r.setAttribute('stroke', C.ok);
    desk.card.stripe.setAttribute('fill', C.ok);
    var s0 = I(9.85, -7.3, 0);
    desk.from = [s0[0] + 70, s0[1] + 18];
    desk.to = [600, desk.from[1]];
    placeCard(desk.card, desk.from, 0);
    desk.card.g.setAttribute('opacity', 0);
  })();
  function aiTimeline() {
    var tl = G.timeline({ paused: true }),
      steps = [].slice.call(document.querySelectorAll('#desk .step')),
      cls = [].slice.call(document.querySelectorAll('#desk .code .al')),
      leads = [].slice.call(document.querySelectorAll('#desk .lead-l')),
      notes = [].slice.call(document.querySelectorAll('#desk .al .note'));
    var s2 = steps[1];
    G.set(steps.slice(1), { autoAlpha: 0, y: 6 });
    G.set(cls, { autoAlpha: 0 });
    G.set(desk.lamp, { attr: { fill: C.accent } });
    G.set(desk.card.g, { opacity: 0 });
    tl.to(s2, { autoAlpha: 1, y: 0, duration: 0.35, ease: 'power1.out' }, 0.6);
    G.set(leads, { scaleX: 0 });
    G.set(notes, { autoAlpha: 0 });
    tl.to(cls, { autoAlpha: 1, duration: 0.05, stagger: 0.12 }, 1.1);
    tl.to(
      leads,
      { scaleX: 1, duration: 0.3, ease: 'power1.out', stagger: 0.25 },
      2.1,
    );
    tl.to(notes, { autoAlpha: 1, duration: 0.25, stagger: 0.25 }, 2.3);
    tl.to(
      steps[2],
      { autoAlpha: 1, y: 0, duration: 0.35, ease: 'power1.out' },
      3.6,
    );
    tl.fromTo(
      steps[2].querySelector('.r-bad'),
      { autoAlpha: 0 },
      { autoAlpha: 1, duration: 0.2 },
      4.3,
    );
    tl.to(desk.lamp, { attr: { fill: C.bad }, opacity: 1, duration: 0.2 }, 4.3);
    tl.to(
      steps[3],
      { autoAlpha: 1, y: 0, duration: 0.35, ease: 'power1.out' },
      5.5,
    );
    tl.to(
      steps[4],
      { autoAlpha: 1, y: 0, duration: 0.35, ease: 'power1.out' },
      7.1,
    );
    tl.fromTo(
      steps[4].querySelector('.r-ok'),
      { autoAlpha: 0 },
      { autoAlpha: 1, duration: 0.2 },
      7.8,
    );
    tl.to(
      desk.lamp,
      { attr: { fill: C.accent }, opacity: 0.6, duration: 0.3 },
      7.8,
    );
    var o = { t: 0 };
    tl.fromTo(desk.card.g, { opacity: 0 }, { opacity: 1, duration: 0.2 }, 8.0);
    tl.fromTo(
      o,
      { t: 0 },
      {
        t: 1,
        duration: 1.4,
        ease: 'power2.in',
        onUpdate: function () {
          placeCard(
            desk.card,
            along([desk.from, desk.to], o.t),
            Math.sin(o.t * Math.PI) * 2,
          );
        },
      },
      8.1,
    );
    tl.to(desk.card.g, { opacity: 0, duration: 0.3 }, 9.2);
    return tl;
  }

  /* ---------- CI ---------- */
  function ciTimeline() {
    var tl = G.timeline({ paused: true }),
      lis = [].slice.call(document.querySelectorAll('#prRows li'));
    lis.forEach(function (li) {
      li.classList.remove('ok', 'bad');
      li.querySelector('.dur').textContent = '0.0s';
    });
    lis.forEach(function (li, i) {
      var d = li.querySelector('.dur'),
        v = +d.getAttribute('data-v'),
        o = { n: 0 },
        at = 0.3 + i * 0.45,
        res = li.getAttribute('data-r') || 'ok';
      tl.fromTo(
        o,
        { n: 0 },
        {
          n: v,
          duration: 0.4,
          ease: 'power1.out',
          onUpdate: function () {
            d.textContent = o.n.toFixed(1) + 's';
          },
        },
        at,
      );
      tl.call(
        function () {
          li.classList.add(res);
        },
        null,
        at + 0.38,
      );
    });
    var f = document.querySelector('#prRows .pr-fail');
    tl.fromTo(f, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.35 }, 0.75);
    return tl;
  }
  /* ---------- legend glyphs ---------- */
  (function () {
    var db = document.getElementById('glDb'),
      sc = scene(db, 0.42, { sw: 0.9, k: 0.5 });
    var g = el('g', { transform: 'translate(14,19)' }, db);
    drawUnit(
      sc,
      g,
      { shape: 'silo', fam: 'plum', cx: 0, cy: 0, r: 0.62, lh: 0.36 },
      {},
    );
    var q = document.getElementById('glQ'),
      sq = scene(q, 0.36, { sw: 0.9, k: 0.5 });
    var g2 = el('g', { transform: 'translate(14,13)' }, q);
    drawUnit(
      sq,
      g2,
      {
        shape: 'queue',
        fam: 'slate',
        gx: -0.6,
        gy: -0.4,
        w: 1.6,
        d: 1.1,
        h: 0.8,
        conv: 0.5,
      },
      {},
    );
    var r = document.getElementById('glRun'),
      sr = scene(r, 0.3, { sw: 0.9, k: 0.5 });
    var g3 = el('g', { transform: 'translate(14,6)' }, r);
    plate(sr, g3, 0, 0, 2.4, 2.4, 0.35);
    boxFaces(sr, g3, 0.7, 0.7, 1, 1, 1, F.sage);
  })();

  /* ---------- closing mini town ---------- */
  var mini = null;
  (function () {
    var svg = document.getElementById('miniSvg');
    var T = buildTown(svg, LAND, {
      s: 0.42,
      fs: 8,
      k: 0.5,
      sw: 0.8,
      signs: false,
      posts: true,
    });
    var p = T.pts,
      routes = [
        [p.gateway, p.orders],
        [p.orders, p.postgres],
        [p.orders, p.payments],
        [p.payments, p.edge, p.landing, p.processor],
        [p.payments, p.rabbitmq],
      ];
    var fams = ['slate', 'ochre', 'ochre', 'sage', 'sage'];
    T.minis = routes.map(function (r, i) {
      var g = el('g', { opacity: 0 }, T.top),
        inner = el('g', null, g);
      el(
        'rect',
        {
          x: -8,
          y: -11,
          width: 16,
          height: 10,
          rx: 2,
          fill: C.card,
          stroke: C.ok,
          'stroke-width': 0.8,
        },
        inner,
      );
      el(
        'rect',
        { x: -7, y: -9.5, width: 1.6, height: 7, rx: 0.8, fill: F[fams[i]][2] },
        inner,
      );
      el(
        'line',
        {
          x1: -3.5,
          y1: -7.5,
          x2: 5,
          y2: -7.5,
          stroke: C.ink3,
          'stroke-width': 0.9,
        },
        inner,
      );
      el(
        'line',
        {
          x1: -3.5,
          y1: -4.5,
          x2: 2,
          y2: -4.5,
          stroke: C.ink3,
          'stroke-width': 0.9,
        },
        inner,
      );
      var c = { g: g, inner: inner, route: r };
      placeCard(c, r[0], 0);
      return c;
    });
    fitView(svg, T.root, [8, 8, 6, 8]);
    /* at rest: one card visible mid-route */
    T.minis[3].g.setAttribute('opacity', 1);
    placeCard(T.minis[3], along(routes[3], 0.5), 0);
    mini = T;
  })();
  function miniTimeline() {
    var tl = G.timeline({ repeat: -1, paused: true });
    mini.minis.forEach(function (c, i) {
      var at = i * 1.15,
        o = { t: 0 };
      tl.fromTo(
        c.g,
        { opacity: 0 },
        { opacity: 1, duration: 0.2, immediateRender: false },
        at,
      );
      tl.fromTo(
        o,
        { t: 0 },
        {
          t: 1,
          duration: 1.0,
          ease: 'power1.inOut',
          immediateRender: false,
          onUpdate: function () {
            placeCard(c, along(c.route, o.t), 0);
          },
        },
        at,
      );
      tl.to(c.g, { opacity: 0, duration: 0.2 }, at + 1.0);
    });
    tl.to({}, { duration: 0.01 }, 6);
    return tl;
  }

  /* ---------- scroll wiring ---------- */
  function once(trigger, build, replayBtn) {
    var tl = null;
    function make() {
      if (!tl) {
        tl = build();
      }
      return tl;
    }
    ST.create({
      trigger: trigger,
      start: 'top bottom',
      once: true,
      onEnter: function () {
        make().pause(0);
      },
    });
    ST.create({
      trigger: trigger,
      start: 'top 70%',
      once: true,
      onEnter: function () {
        make().play(0);
      },
    });
    if (replayBtn) {
      replayBtn.addEventListener('click', function () {
        make().restart();
      });
    }
  }
  if (hasGsap && ST) {
    once('#probFig', problemTimeline);
    once(
      '#islandFig',
      function () {
        var t = howTimeline();
        window.__howTl = t;
        return t;
      },
      document.getElementById('howReplay'),
    );
    once('#desk', aiTimeline, document.getElementById('aiReplay'));
    once('#prWrap', ciTimeline);
    var mtl = null;
    ST.create({
      trigger: '#miniSvg',
      start: 'top bottom',
      end: 'bottom top',
      onToggle: function (s) {
        if (!mtl) {
          mtl = miniTimeline();
        }
        if (s.isActive) {
          mtl.play();
        } else {
          mtl.pause();
        }
      },
    });
  } else {
    ['howReplay', 'aiReplay'].forEach(function (id) {
      var b = document.getElementById(id);
      if (b) {
        b.style.display = 'none';
      }
    });
  }

  /* ---------- nav, copy, tabs ---------- */
  var nav = document.getElementById('nav');
  function onScroll() {
    nav.classList.toggle('scrolled', window.scrollY > 8);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  var isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  [].slice.call(document.querySelectorAll('.cmd')).forEach(function (box) {
    var btn = box.querySelector('.copy'),
      ct = box.querySelector('.ct'),
      timer;
    function flash(s) {
      btn.textContent = s;
      clearTimeout(timer);
      timer = setTimeout(function () {
        btn.textContent = 'Copy';
      }, 1500);
    }
    function fallback() {
      try {
        var r = document.createRange();
        r.selectNodeContents(ct);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
      } catch {
        /* nothing to do */
      }
      flash(isMac ? 'Press ⌘C' : 'Press Ctrl+C');
    }
    btn.addEventListener('click', function () {
      var t = box.getAttribute('data-cmd');
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({
        event: 'install_copy',
        install_method: t.indexOf('brew') === 0 ? 'brew' : 'npm',
        install_command: t,
        form_location: box.getAttribute('data-location') || 'hero',
      });
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(t).then(function () {
          flash('Copied');
        }, fallback);
      } else {
        fallback();
      }
    });
  });
  var tabs = [].slice.call(document.querySelectorAll('.tab')),
    closeCmd = document.getElementById('closeCmd');
  tabs.forEach(function (t) {
    t.addEventListener('click', function () {
      tabs.forEach(function (x) {
        x.setAttribute('aria-selected', x === t ? 'true' : 'false');
      });
      var c = t.getAttribute('data-cmd');
      closeCmd.setAttribute('data-cmd', c);
      closeCmd.querySelector('.ct').textContent = c;
    });
  });
})();
