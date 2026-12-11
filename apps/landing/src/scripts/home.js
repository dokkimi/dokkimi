/* Home page animations and controls (loaded by src/pages/index.astro). */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

(function () {
  /* tiny YAML / JSON / path highlighter */
  var esc = function (s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  };
  var RE =
    /(\/\/[^\n]*|(?:^|\s)#[^\n]*)|("(?:[^"\\\n]|\\.)*")(\s*:)?|(\${1,2})(?=[.\w])|(-?\b\d+(?:\.\d+)?\b)|([A-Za-z_][\w-]*)(?=\s*:(?:\s|$))|([{}[\],:])/gm;
  function highlight(src) {
    var out = '',
      last = 0,
      m;
    RE.lastIndex = 0;
    while ((m = RE.exec(src))) {
      out += esc(src.slice(last, m.index));
      last = RE.lastIndex;
      if (m[1]) {
        out += '<span class="tk-c">' + esc(m[1]) + '</span>';
      } else if (m[2]) {
        if (m[3]) {
          out +=
            '<span class="tk-k">' +
            esc(m[2]) +
            '</span><span class="tk-p">' +
            esc(m[3]) +
            '</span>';
        } else {
          var d = m[2].match(/^"(\${1,2})(.*)$/);
          out += d
            ? '<span class="tk-s">"</span><span class="tk-d">' +
              d[1] +
              '</span><span class="tk-s">' +
              esc(d[2]) +
              '</span>'
            : '<span class="tk-s">' + esc(m[2]) + '</span>';
        }
      } else if (m[4]) {
        out += '<span class="tk-d">' + m[4] + '</span>';
      } else if (m[5]) {
        out += '<span class="tk-n">' + m[5] + '</span>';
      } else if (m[6]) {
        out += '<span class="tk-k">' + m[6] + '</span>';
      } else if (m[7]) {
        out += '<span class="tk-p">' + esc(m[7]) + '</span>';
      }
    }
    return out + esc(src.slice(last));
  }
  window.dkHighlight = highlight;
  document.querySelectorAll('pre[data-hl] code').forEach(function (c) {
    c.innerHTML = highlight(c.textContent);
  });

  /* copy buttons: clipboard API inside the click handler, select-text fallback */
  var isMac = /Mac|iPhone|iPad/.test(
    navigator.platform || navigator.userAgent || '',
  );
  var KEY = isMac ? 'Press ⌘C' : 'Press Ctrl+C';
  function selectText(el) {
    try {
      var r = document.createRange();
      r.selectNodeContents(el);
      var s = window.getSelection();
      s.removeAllRanges();
      s.addRange(r);
    } catch {
      /* selection isn't available; the label still changes */
    }
  }
  var copyLive = document.createElement('span');
  copyLive.className = 'sr';
  copyLive.setAttribute('aria-live', 'polite');
  document.body.appendChild(copyLive);
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-copy]');
    if (!b) {
      return;
    }
    var root = b.closest('[data-copy-root]') || b.parentElement;
    var el =
      root.querySelector('[data-copy-src]:not([hidden])') ||
      root.querySelector('code');
    if (!el) {
      return;
    }
    var lns = el.querySelectorAll('.ln');
    var text = lns.length
      ? Array.prototype.map
          .call(lns, function (l) {
            return l.textContent;
          })
          .join('\n')
      : el.textContent.replace(/^\$\s*/, '');
    var label = b.getAttribute('data-label') || b.textContent;
    b.setAttribute('data-label', label);
    var done = function (t) {
      b.textContent = t;
      copyLive.textContent = t;
      setTimeout(function () {
        b.textContent = label;
      }, 1600);
    };
    if (/^(npm|brew) install/.test(text)) {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({
        event: 'install_copy',
        install_method: text.indexOf('brew') === 0 ? 'brew' : 'npm',
        install_command: text,
        form_location: root.id === 'install' ? 'hero' : 'final_cta',
      });
    }
    try {
      if (!navigator.clipboard || !navigator.clipboard.writeText) {
        throw new Error('no clipboard');
      }
      navigator.clipboard.writeText(text).then(
        function () {
          done('Copied');
        },
        function () {
          selectText(el);
          done(KEY);
        },
      );
    } catch {
      selectText(el);
      done(KEY);
    }
  });
})();

/* shared: characters with moods, and the pen layer */
(function () {
  var INK = '#17233B',
    CARD = '#FFFDF8',
    BRAND = '#2AA4E8',
    PENR = '#C8372D',
    PENG = '#1F7A50';
  var NS = 'http://www.w3.org/2000/svg';
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var G = typeof gsap !== 'undefined' && !reduce ? gsap : null;
  var $$ = function (s, r) {
    return Array.prototype.slice.call((r || document).querySelectorAll(s));
  };

  /* ---------- face system ---------- */
  var PARTS = [
    'brows',
    'eyes',
    'eyes-wide',
    'eyes-happy',
    'm-smile',
    'm-talk',
    'm-o',
    'm-wobble',
    'm-grin',
    'blush',
    'sweat',
    'alert',
    'spark',
  ];
  var MOOD = {
    idle: ['eyes', 'm-smile'],
    talk: ['eyes', 'm-talk'],
    worried: ['brows', 'eyes', 'm-wobble', 'sweat'],
    shocked: ['brows', 'eyes-wide', 'm-o', 'alert'],
    happy: ['eyes-happy', 'm-grin', 'blush'],
    proud: ['eyes-happy', 'm-smile', 'spark'],
  };
  var STAR = 'M0 -6 L1.5 -1.5 L6 0 L1.5 1.5 L0 6 L-1.5 1.5 L-6 0 L-1.5 -1.5Z';
  function faceSVG(o) {
    var on = MOOD[o.mood || 'idle'],
      op = function (p) {
        return ' opacity="' + (on.indexOf(p) >= 0 ? 1 : 0) + '"';
      };
    var mini = !!o.mini,
      sw = mini ? 4.6 : 2,
      er = mini ? 5.8 : 3.5,
      wr = mini ? 9.5 : 5.5,
      pr = mini ? 4.4 : 2.4,
      hw = mini ? 5.4 : 2.4;
    var s =
      '<g class="face"' +
      (o.tf ? ' transform="' + o.tf + '"' : '') +
      '><g class="look"' +
      (o.look
        ? ' transform="translate(' + o.look[0] + ' ' + o.look[1] + ')"'
        : '') +
      '>';
    s +=
      '<g class="brows"' +
      op('brows') +
      ' fill="none" stroke="' +
      INK +
      '" stroke-width="' +
      sw +
      '" stroke-linecap="round"><path d="M27 22 L38 18"/><path d="M58 18 L69 22"/></g>';
    s +=
      '<g class="eyes"' +
      op('eyes') +
      '><circle cx="34" cy="30" r="' +
      er +
      '" fill="' +
      INK +
      '"/><circle cx="62" cy="30" r="' +
      er +
      '" fill="' +
      INK +
      '"/></g>';
    s +=
      '<g class="eyes-wide"' +
      op('eyes-wide') +
      '><circle cx="34" cy="30" r="' +
      wr +
      '" fill="#fff" stroke="' +
      INK +
      '" stroke-width="' +
      sw +
      '"/><circle cx="34" cy="31" r="' +
      pr +
      '" fill="' +
      INK +
      '"/><circle cx="62" cy="30" r="' +
      wr +
      '" fill="#fff" stroke="' +
      INK +
      '" stroke-width="' +
      sw +
      '"/><circle cx="62" cy="31" r="' +
      pr +
      '" fill="' +
      INK +
      '"/></g>';
    s +=
      '<g class="eyes-happy"' +
      op('eyes-happy') +
      ' fill="none" stroke="' +
      INK +
      '" stroke-width="' +
      hw +
      '" stroke-linecap="round"><path d="M29 32 Q34 25 39 32"/><path d="M57 32 Q62 25 67 32"/></g>';
    s += '</g>';
    if (o.mouth !== false) {
      s +=
        '<path class="m-smile"' +
        op('m-smile') +
        ' d="M40 46 Q48 52 56 46" fill="none" stroke="' +
        INK +
        '" stroke-width="' +
        sw +
        '" stroke-linecap="round"/>';
      s +=
        '<ellipse class="m-talk"' +
        op('m-talk') +
        ' cx="48" cy="48" rx="6" ry="4" fill="' +
        INK +
        '"/>';
      s +=
        '<circle class="m-o"' +
        op('m-o') +
        ' cx="48" cy="49" r="4.5" fill="' +
        INK +
        '"/>';
      s +=
        '<path class="m-wobble"' +
        op('m-wobble') +
        ' d="M38 49 Q42 45.5 46 49 T54 49 T58 49" fill="none" stroke="' +
        INK +
        '" stroke-width="' +
        sw +
        '" stroke-linecap="round"/>';
      s +=
        '<path class="m-grin"' +
        op('m-grin') +
        ' d="M38 44 Q48 57 58 44 Z" fill="' +
        INK +
        '" stroke="' +
        INK +
        '" stroke-width="' +
        (mini ? 2 : 1) +
        '" stroke-linejoin="round"/>';
    }
    s +=
      '<g class="blush"' +
      op('blush') +
      ' fill="#F08C74" fill-opacity=".7"><ellipse cx="22" cy="42" rx="5" ry="3"/><ellipse cx="74" cy="42" rx="5" ry="3"/></g>';
    s +=
      '<g transform="translate(84 16)"><path class="sweat"' +
      op('sweat') +
      ' d="M0 0 C-4 6 -4 10 0 10 C4 10 4 6 0 0Z" fill="#BFE3F8" stroke="' +
      INK +
      '" stroke-width="' +
      (mini ? 3 : 1.5) +
      '"/></g>';
    s +=
      '<g transform="translate(48 -16)"><g class="alert"' +
      op('alert') +
      '><circle r="11" fill="#D9443B" stroke="' +
      INK +
      '" stroke-width="' +
      sw +
      '"/><text y="5" text-anchor="middle" style="font:700 15px \'Instrument Sans\',sans-serif" fill="#fff">!</text></g></g>';
    s +=
      '<g class="spark"' +
      op('spark') +
      '><g transform="translate(-6 4) scale(.8)"><path class="st" d="' +
      STAR +
      '" fill="#FFE27A" stroke="' +
      INK +
      '" stroke-width="1.2"/></g><g transform="translate(100 -2)"><path class="st" d="' +
      STAR +
      '" fill="#FFE27A" stroke="' +
      INK +
      '" stroke-width="1.2"/></g></g>';
    return s + '</g>';
  }
  var SIZE = { svc: [96, 72], db: [72, 64], queue: [64, 50], out: [96, 72] };
  function pinSVG(x, y) {
    return (
      '<g class="pin" transform="translate(' +
      x +
      ' ' +
      y +
      ')"><circle class="ring" r="8" fill="none" stroke="' +
      BRAND +
      '" stroke-width="2" opacity="0"/><circle r="8" fill="' +
      CARD +
      '" stroke="' +
      INK +
      '" stroke-width="2"/><circle class="dot" r="3.5" fill="' +
      BRAND +
      '"/></g>'
    );
  }
  function tagSVG(name, x, y, end) {
    var w = name.length * 7.25 + 20,
      rx = end ? x - w : x - w / 2;
    return (
      '<g class="ntag"><rect x="' +
      rx +
      '" y="' +
      y +
      '" width="' +
      w +
      '" height="22" rx="11" fill="#fff" stroke="' +
      INK +
      '" stroke-width="1.5"/><text x="' +
      (rx + w / 2) +
      '" y="' +
      (y + 15) +
      '" text-anchor="middle" font-size="12" font-weight="500" fill="' +
      INK +
      '">' +
      name +
      '</text></g>'
    );
  }
  function character(n) {
    var w = SIZE[n.kind][0],
      h = SIZE[n.kind][1],
      mood = n.mood || 'idle',
      s = '';
    s +=
      '<g class="ch" data-id="' +
      n.id +
      '" data-kind="' +
      n.kind +
      '" transform="translate(' +
      n.x +
      ' ' +
      n.y +
      ')' +
      (n.s && n.s !== 1 ? ' scale(' + n.s + ')' : '') +
      '"><g class="bod"><g class="act">';
    if (n.kind === 'svc') {
      s +=
        '<rect x="3" y="3" width="96" height="72" rx="18" fill="' +
        INK +
        '"/><rect class="skin" width="96" height="72" rx="18" fill="' +
        n.color +
        '" stroke="' +
        INK +
        '" stroke-width="2"/>' +
        faceSVG({ mood: mood, look: n.look }) +
        pinSVG(90, 6);
    } else if (n.kind === 'db') {
      var body = 'M0 8 V56 A36 8 0 0 0 72 56 V8 A36 8 0 0 0 0 8 Z';
      s +=
        '<path d="' +
        body +
        '" transform="translate(3 3)" fill="' +
        INK +
        '"/><path d="' +
        body +
        '" fill="' +
        n.color +
        '" stroke="' +
        INK +
        '" stroke-width="2" stroke-linejoin="round"/><ellipse cx="36" cy="8" rx="36" ry="8" fill="' +
        n.color +
        '" stroke="' +
        INK +
        '" stroke-width="2"/>' +
        faceSVG({
          mood: mood,
          look: n.look,
          tf: 'translate(1.7 12.6) scale(.714)',
        }) +
        pinSVG(66, 8);
    } else if (n.kind === 'queue') {
      [36, 18, 0].forEach(function (y) {
        s +=
          '<rect x="3" y="' +
          (y + 3) +
          '" width="64" height="14" rx="7" fill="' +
          INK +
          '"/><rect y="' +
          y +
          '" width="64" height="14" rx="7" fill="' +
          n.color +
          '" stroke="' +
          INK +
          '" stroke-width="2"/>';
      });
      s +=
        faceSVG({
          mood: mood,
          look: n.look,
          mouth: false,
          tf: 'translate(11.4 -6.4) scale(.43)',
        }) + pinSVG(62, 0);
    } else {
      s +=
        '<rect x="1" y="1" width="94" height="70" rx="17" fill="#fff" stroke="' +
        INK +
        '" stroke-width="2" stroke-dasharray="5 4"/>' +
        '<g class="globe" fill="none" stroke="' +
        INK +
        '" stroke-width="1.5"><circle cx="48" cy="36" r="14"/><ellipse cx="48" cy="36" rx="6" ry="14"/><path d="M34 36h28"/></g>';
      if (n.mock) {
        s +=
          '<rect x="29" y="-12" width="38" height="18" rx="9" fill="#F6D27A" stroke="' +
          INK +
          '" stroke-width="1.5"/><text x="48" y="1" text-anchor="middle" font-size="10" font-weight="600" fill="' +
          INK +
          '">mock</text>';
      }
      s += pinSVG(90, 6);
    }
    s += '</g></g>';
    if (n.name && !n.noTag) {
      s += tagSVG(
        n.name,
        n.tagEnd != null ? n.tagEnd : w / 2,
        h + 10,
        n.tagEnd != null,
      );
    }
    return s + '</g>';
  }
  /* mini tiles for the rooms: 30x22 (svc, out) or 24x22 (db, queue) */
  var MSIZE = { svc: [30, 22], db: [24, 22], queue: [24, 22], out: [30, 22] };
  function miniNode(n) {
    var w = MSIZE[n.kind][0],
      h = MSIZE[n.kind][1],
      s =
        '<g class="ch mini" data-id="' +
        n.id +
        '" transform="translate(' +
        n.x.toFixed(1) +
        ' ' +
        n.y.toFixed(1) +
        ')"><g class="bod"><g class="act">';
    if (n.kind === 'svc') {
      s +=
        '<rect x="2" y="2" width="30" height="22" rx="7" fill="' +
        INK +
        '"/><rect width="30" height="22" rx="7" fill="' +
        n.color +
        '" stroke="' +
        INK +
        '" stroke-width="1.5"/>' +
        faceSVG({
          mini: true,
          mood: n.mood,
          mouth: n.mouth,
          tf: 'translate(0 .5) scale(.3125)',
        });
    } else if (n.kind === 'db') {
      var b = 'M0 4 V18 A12 4 0 0 0 24 18 V4 A12 4 0 0 0 0 4Z';
      s +=
        '<path d="' +
        b +
        '" transform="translate(2 2)" fill="' +
        INK +
        '"/><path d="' +
        b +
        '" fill="#E9DCC4" stroke="' +
        INK +
        '" stroke-width="1.5"/><ellipse cx="12" cy="4" rx="12" ry="4" fill="#E9DCC4" stroke="' +
        INK +
        '" stroke-width="1.5"/>' +
        faceSVG({
          mini: true,
          mood: n.mood,
          mouth: n.mouth,
          tf: 'translate(.5 4.5) scale(.24)',
        });
    } else if (n.kind === 'queue') {
      [16, 8, 0].forEach(function (y) {
        s +=
          '<rect x="1.5" y="' +
          (y + 1.5) +
          '" width="24" height="6" rx="3" fill="' +
          INK +
          '"/><rect y="' +
          y +
          '" width="24" height="6" rx="3" fill="#E9DCC4" stroke="' +
          INK +
          '" stroke-width="1.3"/>';
      });
      s += faceSVG({
        mini: true,
        mood: n.mood,
        mouth: false,
        tf: 'translate(.5 -4) scale(.24)',
      });
    } else {
      s +=
        '<rect x=".75" y=".75" width="28.5" height="20.5" rx="7" fill="#fff" stroke="' +
        INK +
        '" stroke-width="1.3" stroke-dasharray="3 2.5"/><g class="globe" fill="none" stroke="' +
        INK +
        '" stroke-width="1"><circle cx="15" cy="11" r="6"/><ellipse cx="15" cy="11" rx="2.6" ry="6"/><path d="M9 11h12"/></g>';
    }
    s +=
      '<g class="pin"><circle cx="' +
      (w - 2) +
      '" cy="1" r="2.6" fill="' +
      CARD +
      '" stroke="' +
      INK +
      '" stroke-width="1"/><circle class="dot" cx="' +
      (w - 2) +
      '" cy="1" r="1.1" fill="' +
      BRAND +
      '"/></g>';
    s += '</g></g>';
    if (n.tag) {
      s +=
        '<text class="ntag" x="' +
        w / 2 +
        '" y="' +
        (h + 11) +
        '" text-anchor="middle" font-size="9.5" fill="#4A5568">' +
        n.id +
        '</text>';
    }
    return s + '</g>';
  }
  function setMood(ch, mood, anim) {
    if (!ch) {
      return;
    }
    var on = MOOD[mood];
    ch.setAttribute('data-mood', mood);
    PARTS.forEach(function (p) {
      var el = ch.querySelector('.' + p);
      if (!el) {
        return;
      }
      var v = on.indexOf(p) >= 0 ? 1 : 0;
      if (G) {
        if (anim) {
          G.to(el, { opacity: v, duration: 0.14, overwrite: 'auto' });
        } else {
          G.set(el, { opacity: v });
        }
      } else {
        el.setAttribute('opacity', v);
      }
    });
    if (!G || !anim) {
      return;
    }
    var act = ch.querySelector('.act');
    if (mood === 'shocked') {
      G.timeline()
        .to(act, { y: -8, duration: 0.12, ease: 'power2.out' })
        .to(act, { y: 0, duration: 0.3, ease: 'bounce.out' });
      var al = ch.querySelector('.alert');
      if (al) {
        G.fromTo(
          al,
          { scale: 0 },
          {
            scale: 1,
            duration: 0.3,
            ease: 'back.out(2)',
            transformOrigin: '50% 50%',
          },
        );
      }
    } else if (mood === 'happy') {
      G.timeline()
        .to(act, {
          scaleY: 0.9,
          scaleX: 1.06,
          duration: 0.1,
          transformOrigin: '50% 100%',
        })
        .to(act, { scaleY: 1.06, scaleX: 0.97, duration: 0.14 })
        .to(act, { scaleY: 1, scaleX: 1, duration: 0.18 });
    } else if (mood === 'worried') {
      drip(ch);
    } else if (mood === 'proud') {
      $$('.spark .st', ch).forEach(function (st) {
        G.fromTo(
          st,
          { rotation: 0, scale: 0.6 },
          { rotation: 45, scale: 1, duration: 0.5, transformOrigin: '50% 50%' },
        );
      });
    } else if (mood === 'talk') {
      var mt = ch.querySelector('.m-talk');
      if (mt) {
        G.fromTo(
          mt,
          { attr: { ry: 4 } },
          { attr: { ry: 2 }, duration: 0.1, yoyo: true, repeat: 3 },
        );
      }
    }
  }
  function drip(ch) {
    var sw = ch.querySelector('.sweat');
    if (!sw || !G) {
      return;
    }
    G.fromTo(
      sw,
      { y: 0, opacity: 1 },
      {
        y: 6,
        opacity: 0,
        duration: 0.9,
        repeat: 2,
        onComplete: function () {
          G.set(sw, {
            y: 0,
            opacity: ch.getAttribute('data-mood') === 'worried' ? 1 : 0,
          });
        },
      },
    );
  }

  /* ---------- idle life: blinks, breathing (paused off-screen) ---------- */
  var idleStarted = false;
  function startIdle(opts) {
    if (!G || idleStarted) {
      return;
    }
    idleStarted = true;
    opts = opts || {};
    var seen = new Set();
    if ('IntersectionObserver' in window) {
      var eio = new IntersectionObserver(function (es) {
        es.forEach(function (e) {
          if (e.isIntersecting) {
            seen.add(e.target);
          } else {
            seen.delete(e.target);
          }
        });
      });
      $$('.eyes').forEach(function (e) {
        eio.observe(e);
      });
    } else {
      $$('.eyes').forEach(function (e) {
        seen.add(e);
      });
    }
    (function blink() {
      var eyes = Array.from(seen);
      if (eyes.length) {
        var e = eyes[Math.floor(Math.random() * eyes.length)],
          twice = Math.random() < 0.2;
        G.to(e, {
          scaleY: 0.1,
          duration: 0.07,
          yoyo: true,
          repeat: twice ? 3 : 1,
          transformOrigin: '50% 50%',
        });
      }
      G.delayedCall(0.5 + Math.random() * 1, blink);
    })();
    if (opts.breathe === false) {
      return;
    }
    var groups = new Map();
    $$('.ch:not(.mini) .bod').forEach(function (b) {
      var t = G.to(b, {
        scale: 1.015,
        transformOrigin: '50% 100%',
        duration: 2.6,
        ease: 'sine.inOut',
        yoyo: true,
        repeat: -1,
        paused: true,
      });
      t.progress(Math.random());
      var sec = b.closest('section,.docs') || document.body;
      if (!groups.has(sec)) {
        groups.set(sec, []);
      }
      groups.get(sec).push(t);
    });
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) {
          (groups.get(e.target) || []).forEach(function (t) {
            if (e.isIntersecting) {
              t.resume();
            } else {
              t.pause();
            }
          });
        });
      });
      groups.forEach(function (v, k) {
        io.observe(k);
      });
    } else {
      groups.forEach(function (v) {
        v.forEach(function (t) {
          t.resume();
        });
      });
    }
  }

  /* ---------- pen layer ---------- */
  function loopD(cx, cy, rx, ry) {
    var p = [],
      a0 = (-20 * Math.PI) / 180;
    for (var d = 0; d <= 414; d += 12) {
      var th = a0 + (d * Math.PI) / 180,
        k = (1 + 0.04 * Math.sin(3 * th)) * (1 + (d / 414) * 0.07);
      p.push(
        (cx + Math.cos(th) * rx * k).toFixed(1) +
          ' ' +
          (cy + Math.sin(th) * ry * k).toFixed(1),
      );
    }
    return 'M' + p.join(' L');
  }
  function penPath(svg, d, col, w) {
    var p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('stroke', col);
    p.setAttribute('stroke-width', w);
    svg.appendChild(p);
    return p;
  }
  var clamp = function (v, a, b) {
    return Math.max(a, Math.min(b, v));
  };
  function layoutPen(stage) {
    var svg = stage._svg;
    if (!svg) {
      svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('class', 'pen');
      svg.setAttribute('aria-hidden', 'true');
      stage.appendChild(svg);
      stage._svg = svg;
    }
    while (svg.firstChild) {
      svg.removeChild(svg.firstChild);
    }
    var R = stage.getBoundingClientRect(),
      P = {};
    stage._pen = P;
    if (!R.width) {
      return P;
    }
    var rel = function (el) {
      var r = el.getBoundingClientRect();
      return {
        l: r.left - R.left,
        t: r.top - R.top,
        r: r.right - R.left,
        b: r.bottom - R.top,
        w: r.width,
        h: r.height,
      };
    };
    $$('[data-circle]', stage).forEach(function (t) {
      var b = rel(t);
      if (!b.w) {
        return;
      }
      var small = t.hasAttribute('data-small'),
        hid = t.getAttribute('data-hidden') === '1';
      var rx = b.w / 2 + (small ? 6 : 10),
        ry = b.h / 2 + (small ? 3 : 6),
        cx = b.l + b.w / 2,
        cy = b.t + b.h / 2;
      var col = t.getAttribute('data-circle') === 'green' ? PENG : PENR;
      P[t.id] = {
        el: penPath(svg, loopD(cx, cy, rx, ry), col, small ? 2 : 2.5),
        cx: cx,
        cy: cy,
        rx: rx,
        ry: ry,
        col: col,
        hidden: hid,
      };
      if (t.hasAttribute('data-strike')) {
        var y = cy + 1;
        P[t.id + ':s'] = {
          el: penPath(
            svg,
            'M' +
              (b.l - 5).toFixed(1) +
              ' ' +
              (y + 2).toFixed(1) +
              ' Q' +
              (cx - 4).toFixed(1) +
              ' ' +
              (y - 3).toFixed(1) +
              ' ' +
              (cx + 3).toFixed(1) +
              ' ' +
              (y + 1).toFixed(1) +
              ' T' +
              (b.r + 5).toFixed(1) +
              ' ' +
              (y - 2).toFixed(1),
            PENR,
            2.5,
          ),
          hidden: hid,
        };
      }
    });
    $$('[data-tick]', stage).forEach(function (t) {
      var b = rel(t);
      if (!b.w) {
        return;
      }
      var x = b.l + 2,
        y = b.t + b.h / 2 - 8;
      P[t.id] = {
        el: penPath(
          svg,
          'M' +
            x +
            ' ' +
            (y + 8) +
            ' L' +
            (x + 6) +
            ' ' +
            (y + 14) +
            ' L' +
            (x + 18) +
            ' ' +
            y,
          PENG,
          3,
        ),
      };
    });
    $$('[data-to]', stage).forEach(function (n) {
      var min = +n.getAttribute('data-min') || 0;
      if (window.innerWidth < min) {
        return;
      }
      var c = P[n.getAttribute('data-to')];
      if (!c) {
        return;
      }
      var b = rel(n);
      if (!b.w) {
        return;
      }
      var sx = clamp(c.cx, b.l, b.r),
        sy = clamp(c.cy, b.t, b.b);
      var ang =
          n.getAttribute('data-end') === 'top'
            ? -Math.PI / 2
            : Math.atan2(sy - c.cy, sx - c.cx),
        ex = c.cx + Math.cos(ang) * (c.rx + 6),
        ey = c.cy + Math.sin(ang) * (c.ry + 6);
      var dx = ex - sx,
        dy = ey - sy,
        L = Math.hypot(dx, dy) || 1;
      sx += (dx / L) * 6;
      sy += (dy / L) * 6;
      var bend = n.classList.contains('pnote') ? 0.22 : -0.25;
      var qx = (sx + ex) / 2 - dy * bend,
        qy = (sy + ey) / 2 + dx * bend;
      var ta = Math.atan2(ey - qy, ex - qx),
        h = 10;
      var d =
        'M' +
        sx.toFixed(1) +
        ' ' +
        sy.toFixed(1) +
        ' Q' +
        qx.toFixed(1) +
        ' ' +
        qy.toFixed(1) +
        ' ' +
        ex.toFixed(1) +
        ' ' +
        ey.toFixed(1) +
        ' M' +
        (ex - h * Math.cos(ta - 0.5)).toFixed(1) +
        ' ' +
        (ey - h * Math.sin(ta - 0.5)).toFixed(1) +
        ' L' +
        ex.toFixed(1) +
        ' ' +
        ey.toFixed(1) +
        ' L' +
        (ex - h * Math.cos(ta + 0.5)).toFixed(1) +
        ' ' +
        (ey - h * Math.sin(ta + 0.5)).toFixed(1);
      P[(n.id || 'n') + ':a'] = {
        el: penPath(svg, d, c.col, 2.2),
        hidden: c.hidden,
      };
    });
    Object.keys(P).forEach(function (k) {
      if (P[k].hidden) {
        P[k].el.style.opacity = 0;
      }
    });
    if (stage._pre) {
      penHide(stage);
    }
    return P;
  }
  function penHide(stage) {
    var P = stage._pen || {};
    Object.keys(P).forEach(function (k) {
      var el = P[k].el,
        L = el.getTotalLength();
      el.style.strokeDasharray = L;
      el.style.strokeDashoffset = L;
    });
    $$('.pnote', stage).forEach(function (n) {
      n.style.opacity = 0;
    });
  }
  function penDraw(stage, key, dur) {
    var p = (stage._pen || {})[key];
    if (!p) {
      return;
    }
    var el = p.el,
      L = el.getTotalLength();
    el.style.opacity = 1;
    el.style.strokeDasharray = L;
    if (G) {
      G.fromTo(
        el,
        { strokeDashoffset: L },
        { strokeDashoffset: 0, duration: dur || 0.6, ease: 'power1.inOut' },
      );
    } else {
      el.style.strokeDashoffset = 0;
    }
  }
  function penFade(stage, key, dur) {
    var p = (stage._pen || {})[key];
    if (p && G) {
      G.to(p.el, { opacity: 0, duration: dur || 0.2 });
    }
  }
  function noteIn(n) {
    if (!n) {
      return;
    }
    if (G) {
      G.fromTo(
        n,
        { opacity: 0, y: 6 },
        { opacity: 1, y: 0, duration: 0.25, ease: 'power2.out' },
      );
    } else {
      n.style.opacity = 1;
    }
  }
  var stages = [];
  function registerPen(stage) {
    if (stage && stages.indexOf(stage) < 0) {
      stages.push(stage);
      layoutPen(stage);
    }
  }
  function relayoutAll() {
    stages.forEach(layoutPen);
  }
  var rt = null;
  window.addEventListener('resize', function () {
    clearTimeout(rt);
    rt = setTimeout(relayoutAll, 150);
  });
  window.addEventListener('load', relayoutAll);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(relayoutAll);
  }

  window.DK = {
    G: G,
    INK: INK,
    CARD: CARD,
    BRAND: BRAND,
    SIZE: SIZE,
    MSIZE: MSIZE,
    character: character,
    miniNode: miniNode,
    faceSVG: faceSVG,
    setMood: setMood,
    drip: drip,
    startIdle: startIdle,
    layoutPen: layoutPen,
    penHide: penHide,
    penDraw: penDraw,
    penFade: penFade,
    noteIn: noteIn,
    registerPen: registerPen,
    relayoutAll: relayoutAll,
  };
})();

(function () {
  var D = window.DK,
    G = D.G,
    INK = D.INK,
    CARD = D.CARD;
  var ST = G && typeof ScrollTrigger !== 'undefined' ? ScrollTrigger : null;
  if (ST) {
    G.registerPlugin(ST);
  }
  var $ = function (s, r) {
    return (r || document).querySelector(s);
  };
  var $$ = function (s, r) {
    return Array.prototype.slice.call((r || document).querySelectorAll(s));
  };
  var PEN_RED = '#C8372D';

  /* ---------- install toggles (synced) ---------- */
  function setPM(pm) {
    $$('.install').forEach(function (box) {
      $$('[data-pm]', box).forEach(function (b) {
        b.setAttribute('aria-pressed', b.dataset.pm === pm ? 'true' : 'false');
      });
      $$('[data-pm-cmd]', box).forEach(function (c) {
        c.hidden = c.dataset.pmCmd !== pm;
      });
    });
  }
  $$('.seg [data-pm]').forEach(function (b) {
    b.addEventListener('click', function () {
      setPM(b.dataset.pm);
    });
  });

  /* ---------- faq: record which questions get opened ---------- */
  $$('.faq details').forEach(function (d) {
    d.addEventListener('toggle', function () {
      if (d.open) {
        window.dataLayer = window.dataLayer || [];
        window.dataLayer.push({
          event: 'faq_open',
          faq_question: d.querySelector('summary').textContent.trim(),
        });
      }
    });
  });

  /* ---------- email list: posts to the Loops form, success only on r.ok ---------- */
  var form = $('#notify');
  if (form) {
    var msg = $('#notifyMsg'),
      btn = form.querySelector('button'),
      input = form.querySelector('input');
    var FAIL =
      "That didn't go through. Please try again later, or watch the repo on GitHub for news.";
    var fail = function () {
      btn.disabled = false;
      btn.textContent = 'Keep me posted';
      msg.className = 'fmsg err';
      msg.textContent = FAIL;
    };
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = (input.value || '').trim();
      if (!v || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
        msg.className = 'fmsg err';
        msg.textContent = 'Please enter a valid email address.';
        input.focus();
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Sending…';
      msg.className = 'fmsg';
      msg.textContent = '';
      try {
        fetch(form.action, {
          method: 'POST',
          body: 'userGroup=&mailingLists=&email=' + encodeURIComponent(v),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        })
          .then(function (r) {
            if (!r.ok) {
              throw new Error(String(r.status));
            }
            window.dataLayer = window.dataLayer || [];
            window.dataLayer.push({
              event: 'newsletter_subscribe',
              form_location: 'cloud_card',
            });
            btn.disabled = false;
            btn.textContent = 'Keep me posted';
            msg.className = 'fmsg ok';
            msg.textContent = "Thanks. We'll write when Cloud opens.";
            form.reset();
          })
          .catch(fail);
      } catch {
        fail();
      }
    });
  }

  /* ---------- highlight the check, line by line ---------- */
  if (window.dkHighlight) {
    $$('#check-code .ln').forEach(function (l) {
      l.innerHTML = window.dkHighlight(l.textContent);
    });
  }

  /* ================= HERO ================= */
  var HDEF = [
    { id: 'web', kind: 'svc', color: '#F4A08A', name: 'web' },
    { id: 'orders', kind: 'svc', color: '#F6D27A', name: 'orders' },
    { id: 'db', kind: 'db', color: '#E9DCC4', name: 'orders-db' },
    { id: 'payments', kind: 'svc', color: '#9ED9C0', name: 'payments' },
    { id: 'events', kind: 'queue', color: '#E9DCC4', name: 'events' },
    { id: 'api', kind: 'out', name: 'api.processor.example', mock: true },
  ];
  var HPATHS = [
    ['web', 'orders'],
    ['orders', 'db'],
    ['orders', 'payments'],
    ['payments', 'api'],
    ['payments', 'events'],
  ];
  var HMSG = [
    { f: 'web', t: 'orders', p: 0, a: 'POST /orders', b: 'total: 6540' },
    { f: 'orders', t: 'db', p: 1, a: 'INSERT INTO orders', b: 'total = 6540' },
    { f: 'orders', t: 'payments', p: 2, a: 'POST /charge', b: 'amount: 6540' },
    {
      f: 'payments',
      t: 'api',
      p: 3,
      a: 'POST /v1/charges',
      b: 'amount: ',
      bw: '654000',
    },
    {
      f: 'payments',
      t: 'events',
      p: 4,
      a: 'payment.completed',
      b: 'order: 1042',
    },
  ];
  var HLAY = {
    wide: {
      vb: '0 0 720 500',
      s: 1.2,
      fs: 13,
      cw: 7.82,
      nodes: {
        web: [20, 60],
        orders: [230, 30],
        db: [250, 300],
        payments: [430, 170],
        events: [370, 400],
        api: [580, 330],
      },
      apiTagEnd: 110,
      rest: [624, 212],
      bend: [-24, 26, -22, -18, 22],
      place: [
        [84, 24, 'web'],
        [288, 222, 'orders'],
        [420, 70, 'orders'],
        [624, 212, 'payments'],
        [487, 330, 'payments'],
      ],
    },
    narrow: {
      vb: '0 0 400 540',
      s: 1,
      fs: 12,
      cw: 7.22,
      nodes: {
        web: [16, 24],
        orders: [220, 24],
        db: [24, 206],
        payments: [220, 200],
        events: [28, 400],
        api: [220, 392],
      },
      apiTagEnd: 172,
      rest: [268, 335],
      bend: [-18, 18, -16, 0, 18],
      /* web's bubble travels on phones, so the INSERT bubble crossing that corner never lands on it */
      place: [null, null, [268, 163, 'orders'], [268, 335, 'payments'], null],
    },
  };
  function ctrl(a, b, bend) {
    var dx = b.cx - a.cx,
      dy = b.cy - a.cy,
      L = Math.hypot(dx, dy) || 1;
    return {
      x: (a.cx + b.cx) / 2 - (dy / L) * bend,
      y: (a.cy + b.cy) / 2 + (dx / L) * bend,
    };
  }
  function quad(a, c, b, t) {
    var u = 1 - t;
    return {
      x: u * u * a.cx + 2 * u * t * c.x + t * t * b.cx,
      y: u * u * a.cy + 2 * u * t * c.y + t * t * b.cy,
    };
  }
  function bubble(m, i, x, y, sp, L) {
    var w = Math.round(
        Math.max(m.a.length, (m.b + (m.bw || '')).length) * L.cw + 24,
      ),
      h = 46;
    var dx = sp.cx - x,
      dy = sp.cy - y,
      ang,
      d;
    if (Math.abs(dx) / w > Math.abs(dy) / h) {
      ang = dx < 0 ? 90 : 270;
      d = w / 2;
    } else {
      ang = dy > 0 ? 0 : 180;
      d = h / 2;
    }
    var tail =
      '<g transform="rotate(' +
      ang +
      ')"><polygon points="-8,' +
      (d - 2) +
      ' 8,' +
      (d - 2) +
      ' 0,' +
      (d + 10) +
      '" fill="' +
      CARD +
      '"/><polyline points="-8,' +
      (d - 0.5) +
      ' 0,' +
      (d + 10) +
      ' 8,' +
      (d - 0.5) +
      '" fill="none" stroke="' +
      INK +
      '" stroke-width="2" stroke-linejoin="round"/></g>';
    var b2 =
      m.b +
      (m.bw
        ? '<tspan fill="' + PEN_RED + '" font-weight="600">' + m.bw + '</tspan>'
        : '');
    return (
      '<g class="bubble" data-i="' +
      i +
      '" transform="translate(' +
      x +
      ' ' +
      y +
      ')" opacity="0">' +
      '<rect x="' +
      (3 - w / 2) +
      '" y="' +
      (3 - h / 2) +
      '" width="' +
      w +
      '" height="' +
      h +
      '" rx="12" fill="' +
      INK +
      '"/>' +
      '<rect class="bframe" x="' +
      -w / 2 +
      '" y="' +
      -h / 2 +
      '" width="' +
      w +
      '" height="' +
      h +
      '" rx="12" fill="' +
      CARD +
      '" stroke="' +
      INK +
      '" stroke-width="2"/>' +
      tail +
      '<text x="' +
      (-w / 2 + 12) +
      '" y="-3" font-size="' +
      L.fs +
      '" font-weight="500" fill="' +
      INK +
      '">' +
      m.a +
      '</text>' +
      '<text x="' +
      (-w / 2 + 12) +
      '" y="15" font-size="' +
      L.fs +
      '" fill="#4A5568">' +
      b2 +
      '</text></g>'
    );
  }
  var heroSvg = $('#hero-svg'),
    mqNarrow = window.matchMedia('(max-width: 759px)'),
    heroTL = null,
    hero = null;
  function buildHero() {
    var L = mqNarrow.matches ? HLAY.narrow : HLAY.wide,
      nodes = {},
      paths = '',
      chars = '',
      bubs = '';
    heroSvg.setAttribute('viewBox', L.vb);
    HDEF.forEach(function (d) {
      var p = L.nodes[d.id],
        sz = D.SIZE[d.kind];
      nodes[d.id] = Object.assign({}, d, {
        x: p[0],
        y: p[1],
        s: L.s,
        cx: p[0] + (sz[0] * L.s) / 2,
        cy: p[1] + (sz[1] * L.s) / 2,
        mood: d.id === 'orders' ? 'worried' : 'idle',
      });
      if (d.id === 'api') {
        nodes[d.id].tagEnd = L.apiTagEnd;
      }
    });
    var geo = HPATHS.map(function (pp, i) {
      var a = nodes[pp[0]],
        b = nodes[pp[1]],
        c = ctrl(a, b, L.bend[i]);
      paths +=
        '<path class="hpath" d="M' +
        a.cx +
        ' ' +
        a.cy +
        ' Q' +
        c.x.toFixed(1) +
        ' ' +
        c.y.toFixed(1) +
        ' ' +
        b.cx +
        ' ' +
        b.cy +
        '" fill="none" stroke="' +
        INK +
        '" stroke-opacity=".2" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round"/>';
      return { a: a, b: b, c: c };
    });
    HDEF.forEach(function (d) {
      chars += D.character(nodes[d.id]);
    });
    HMSG.forEach(function (m, i) {
      var g = geo[m.p],
        pl = L.place[i],
        P = pl ? { x: pl[0], y: pl[1] } : quad(g.a, g.c, g.b, 0.5);
      bubs += bubble(m, i, P.x, P.y, nodes[pl ? pl[2] : m.f], L);
    });
    heroSvg.innerHTML =
      '<g>' + paths + '</g><g>' + chars + '</g><g>' + bubs + '</g>';
    /* at rest the conversation is on screen: every bubble that has a place beside its speaker */
    HMSG.forEach(function (m, i) {
      if (L.place[i]) {
        $('.bubble[data-i="' + i + '"]', heroSvg).setAttribute('opacity', '1');
      }
    });
    hero = { L: L, nodes: nodes, geo: geo };
  }
  var chOf = function (svg, id) {
    return svg.querySelector('.ch[data-id="' + id + '"]');
  };
  function pulse(svg, id) {
    if (!G) {
      return;
    }
    var g = svg.querySelector('.ch[data-id="' + id + '"] .pin');
    if (!g) {
      return;
    }
    G.fromTo(
      g.querySelector('.dot'),
      { scale: 1 },
      {
        scale: 1.8,
        duration: 0.15,
        yoyo: true,
        repeat: 1,
        transformOrigin: '50% 50%',
      },
    );
    var ring = g.querySelector('.ring');
    if (ring) {
      G.fromTo(
        ring,
        { attr: { r: 8 }, opacity: 1 },
        { attr: { r: 16 }, opacity: 0, duration: 0.5, ease: 'power2.out' },
      );
    }
  }
  function glance(svg, nodes, except, P) {
    Object.keys(nodes).forEach(function (id) {
      if (id === except) {
        return;
      }
      var n = nodes[id],
        ch = chOf(svg, id);
      if (!ch) {
        return;
      }
      var lk = ch.querySelector('.look');
      if (!lk) {
        return;
      }
      var dx = P.x - n.cx,
        dy = P.y - n.cy,
        L = Math.hypot(dx, dy) || 1,
        k = Math.min(2.5, L) / L;
      G.set(lk, { x: dx * k, y: dy * k });
    });
  }
  function unglance(svg) {
    $$('.look', svg).forEach(function (l) {
      G.to(l, { x: 0, y: 0, duration: 0.3 });
    });
  }

  var heroFeed = $('#hero-feed');
  function playHero() {
    var rows = $$('#hero-tape .row'),
      bubs = $$('.bubble', heroSvg),
      hpaths = $$('.hpath', heroSvg),
      cnt = $('#hero-count'),
      pdot = $('#hero-pdot'),
      hl = $('#h-wrong'),
      note = $('#hero-note'),
      pill = $('.room-pill');
    var nodes = hero.nodes,
      geo = hero.geo,
      L = hero.L,
      orders = chOf(heroSvg, 'orders');
    /* the empty room each run starts from; applied now too, so the finished
       conversation in the markup never shows before the first run */
    var start = function () {
      heroFeed._pre = true;
      D.penHide(heroFeed);
      G.set(rows, { clipPath: 'inset(0% 100% 0% 0%)' });
      G.set(bubs, { opacity: 0 });
      G.set(hl, { backgroundSize: '0% 100%', color: INK });
      G.set(pill, { opacity: 0 });
      cnt.textContent = '0';
      D.setMood(orders, 'idle', false);
    };
    start();
    var tl = G.timeline({ repeat: -1, repeatDelay: 2.2, delay: 0.3 });
    tl.add(start, 0);
    var t = 0.35;
    HMSG.forEach(function (m, i) {
      var g = geo[m.p],
        b = bubs[i],
        fw = m.f === HPATHS[m.p][0],
        p = { t: 0.3, s: 0.6 },
        pl = L.place[i];
      var draw = function () {
        var P = pl
          ? { x: pl[0], y: pl[1] }
          : fw
            ? quad(g.a, g.c, g.b, p.t)
            : quad(g.b, g.c, g.a, p.t);
        b.setAttribute(
          'transform',
          'translate(' +
            P.x.toFixed(1) +
            ' ' +
            P.y.toFixed(1) +
            ') scale(' +
            p.s.toFixed(3) +
            ')',
        );
        glance(heroSvg, nodes, m.f, P);
      };
      tl.add(function () {
        draw();
        G.set(b, { opacity: 1 });
        D.setMood(chOf(heroSvg, m.f), 'talk', true);
        var dir = nodes[m.t].cx > nodes[m.f].cx ? 2 : -2;
        G.fromTo(
          chOf(heroSvg, m.f).querySelector('.act'),
          { x: 0 },
          { x: dir, duration: 0.15, yoyo: true, repeat: 1 },
        );
        pulse(heroSvg, m.f);
        G.fromTo(
          hpaths[m.p],
          { strokeDashoffset: 0 },
          { strokeDashoffset: fw ? -32 : 32, duration: 0.8, ease: 'none' },
        );
      }, t);
      tl.fromTo(
        p,
        { s: 0.6 },
        { s: 1, duration: 0.15, onUpdate: draw, immediateRender: false },
        t,
      );
      if (!pl) {
        tl.fromTo(
          p,
          { t: 0.3 },
          {
            t: 0.88,
            duration: 0.65,
            ease: 'power2.inOut',
            onUpdate: draw,
            immediateRender: false,
          },
          t + 0.05,
        );
      }
      tl.add(function () {
        pulse(heroSvg, m.t);
        G.fromTo(
          rows[i],
          { clipPath: 'inset(0% 100% 0% 0%)' },
          { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.3, ease: 'steps(24)' },
        );
        cnt.textContent = String(i + 1);
        G.fromTo(
          pdot,
          { scale: 1 },
          { scale: 1.6, duration: 0.12, yoyo: true, repeat: 1 },
        );
        D.setMood(chOf(heroSvg, m.f), 'idle', true);
        if (m.bw) {
          G.fromTo(
            $('.bframe', b),
            { attr: { stroke: '#D9443B' } },
            { attr: { stroke: INK }, duration: 0.2, delay: 0.6 },
          );
        }
        if (m.t === 'api') {
          G.fromTo(
            chOf(heroSvg, 'api').querySelector('.globe'),
            { rotation: 0 },
            { rotation: 360, duration: 0.6, svgOrigin: '48 36' },
          );
        }
        unglance(heroSvg);
      }, t + 0.72);
      if (!pl) {
        tl.fromTo(
          p,
          { s: 1 },
          { s: 0.6, duration: 0.18, onUpdate: draw, immediateRender: false },
          t + 0.9,
        );
        tl.to(b, { opacity: 0, duration: 0.18 }, t + 0.9);
      }
      t += 1.05;
    });
    /* the reveal */
    tl.add(function () {
      var b = bubs[3];
      if (!L.place[3]) {
        b.setAttribute(
          'transform',
          'translate(' + L.rest[0] + ' ' + L.rest[1] + ')',
        );
        G.fromTo(b, { opacity: 0 }, { opacity: 1, duration: 0.2 });
      } else {
        G.fromTo(
          b,
          { scale: 1 },
          {
            scale: 1.08,
            duration: 0.18,
            yoyo: true,
            repeat: 1,
            svgOrigin: L.place[3][0] + ' ' + L.place[3][1],
          },
        );
      }
      G.fromTo(
        hl,
        { backgroundSize: '0% 100%' },
        { backgroundSize: '100% 100%', duration: 0.4, ease: 'power2.out' },
      );
      G.to(hl, { color: PEN_RED, duration: 0.2, delay: 0.2 });
    }, t + 0.1);
    tl.add(function () {
      D.layoutPen(heroFeed);
      D.penHide(heroFeed);
      D.penDraw(heroFeed, 'h-wrong', 0.6);
    }, t + 0.45);
    tl.add(function () {
      D.setMood(orders, 'shocked', true);
    }, t + 0.6);
    tl.add(function () {
      D.penDraw(heroFeed, 'hero-note:a', 0.4);
      D.noteIn(note);
    }, t + 1.05);
    tl.add(function () {
      D.setMood(orders, 'worried', true);
      G.to(pill, { opacity: 1, duration: 0.3 });
      heroFeed._pre = false;
    }, t + 1.3);
    tl.to({}, { duration: 0.3 }, t + 1.4);
    return tl;
  }
  if (heroSvg) {
    buildHero();
    D.registerPen(heroFeed);
    /* the loop runs forever, but only while the hero is on screen */
    var heroOn = true;
    var heroArt = $('.hero-art');
    var startHero = function () {
      heroTL = playHero();
      if (!heroOn) {
        heroTL.pause();
      }
    };
    if (G) {
      startHero();
      if ('IntersectionObserver' in window && heroArt) {
        new IntersectionObserver(function (es) {
          heroOn = es[es.length - 1].isIntersecting;
          if (heroTL) {
            if (heroOn) {
              heroTL.resume();
            } else {
              heroTL.pause();
            }
          }
        }).observe(heroArt);
      }
    }
    /* crossing the phone breakpoint redraws the room, then starts the loop again */
    var onMQ = function () {
      if (heroTL) {
        heroTL.kill();
        heroTL = null;
      }
      if (G) {
        buildHero();
        D.layoutPen(heroFeed);
        startHero();
        return;
      }
      $$('#hero-tape .row').forEach(function (r) {
        r.style.clipPath = 'none';
      });
      var hl = $('#h-wrong');
      hl.style.backgroundSize = '';
      hl.style.color = '';
      $('#hero-count').textContent = '5';
      $('.room-pill').style.opacity = '1';
      heroFeed._pre = false;
      buildHero();
      D.layoutPen(heroFeed);
      $$('.pnote', heroFeed).forEach(function (n) {
        n.style.opacity = '';
      });
    };
    if (mqNarrow.addEventListener) {
      mqNarrow.addEventListener('change', onMQ);
    } else if (mqNarrow.addListener) {
      mqNarrow.addListener(onMQ);
    }
  }

  /* ================= THE BUG ================= */
  $$('.who-svg').forEach(function (s) {
    var look = +s.dataset.look;
    s.innerHTML = D.character({
      id: s.dataset.name,
      kind: 'svc',
      x: 0,
      y: 0,
      color: s.dataset.color,
      name: s.dataset.name,
      mood: 'worried',
      look: [look * 2.5, 0],
    });
  });
  var bugStage = $('#bug-stage');
  D.registerPen(bugStage);

  /* ================= HOW ================= */
  var howStage = $('#how-stage');
  D.registerPen(howStage);

  /* ================= SCALE: the rooms ================= */
  var KD = {
    c: ['svc', '#F4A08A'],
    b: ['svc', '#F6D27A'],
    m: ['svc', '#9ED9C0'],
    l: ['svc', '#C7B8F2'],
    db: ['db', '#E9DCC4'],
    q: ['queue', '#E9DCC4'],
    out: ['out', ''],
  };
  function N(spec) {
    return spec.split(',').map(function (x) {
      var p = x.trim().split(':');
      return { id: p[0], k: p[1] };
    });
  }
  function Ms(list) {
    return list.map(function (s) {
      var p = s.split('|'),
        ft = p[0].split('>');
      return {
        f: ft[0].trim(),
        t: ft[1].trim(),
        w: p[1].trim(),
        d: p[2].trim(),
      };
    });
  }
  var ROOMS = [
    {
      a: 'plat',
      file: 'platform.yaml',
      shape: 'mesh',
      box: [440, 330],
      tags: true,
      mouth: true,
      hop: 0.45,
      lanes: 2,
      settle: 5.6,
      nodes: N(
        'gateway:c,auth:l,sessions:db,users:m,users-db:db,orders:b,orders-db:db,cart:c,cart-cache:db,pricing:l,payments:m,api.processor.example:out,events:q,notifications:l,api.mailer.example:out,inventory:b',
      ),
      msgs: Ms([
        'gateway>auth|GET /session|200',
        'gateway>orders|POST /orders|total: 8900',
        'orders>pricing|GET /quote|sku: 31',
        'orders>orders-db|INSERT INTO orders|total = 8900',
        'cart>cart-cache|GET cart:88|hit',
        'payments>api.processor.example|POST /v1/charges|amount: 8900',
        'payments>events|payment.completed|order: 2203',
        'events>notifications|payment.completed|order: 2203',
        'notifications>api.mailer.example|POST /send|to: buyer',
      ]),
      extra: [
        ['users', 'users-db'],
        ['auth', 'sessions'],
        ['orders', 'payments'],
        ['cart', 'orders'],
        ['events', 'inventory'],
        ['gateway', 'cart'],
      ],
    },
    {
      a: 'sign',
      file: 'signup.yaml',
      shape: 'chain',
      box: [180, 90],
      hop: 0.7,
      settle: 2.6,
      nodes: N('web:c,users:m,users-db:db,api.mailer.example:out'),
      msgs: Ms([
        'web>users|POST /users|email: ada@…',
        'users>users-db|INSERT INTO users|1 row',
        'users>api.mailer.example|POST /send|template: welcome',
      ]),
    },
    {
      a: 'refu',
      file: 'refunds.yaml',
      shape: 'hub',
      box: [180, 90],
      hop: 0.9,
      settle: 4.4,
      nodes: N(
        'payments:m,api.processor.example:out,ledger-db:db,events:q,support:l',
      ),
      msgs: Ms([
        'support>payments|POST /refunds|amount: 1200',
        'payments>api.processor.example|POST /v1/refunds|amount: 1200',
        'payments>ledger-db|INSERT INTO refunds|1 row',
        'payments>events|refund.issued|order: 981',
      ]),
    },
    {
      a: 'chk',
      file: 'checkout.yaml',
      shape: 'fixed',
      box: [440, 100],
      tags: true,
      mouth: true,
      hop: 0.8,
      fail: true,
      pos: {
        web: [36, 30],
        orders: [116, 30],
        'orders-db': [176, 68],
        payments: [236, 30],
        'api.processor.example': [356, 30],
        events: [296, 68],
      },
      nodes: N(
        'web:c,orders:b,orders-db:db,payments:m,api.processor.example:out,events:q',
      ),
      msgs: Ms([
        'web>orders|POST /orders|total: 6540',
        'orders>orders-db|INSERT INTO orders|total = 6540',
        'orders>payments|POST /charge|amount: 6540',
        'payments>api.processor.example|POST /v1/charges|amount: 654000',
      ]),
      extra: [['payments', 'events']],
    },
    {
      a: 'pass',
      file: 'password-reset.yaml',
      shape: 'pairfan',
      box: [180, 90],
      hop: 1.1,
      settle: 3.1,
      nodes: N('auth:l,sessions:db,api.mailer.example:out'),
      msgs: Ms([
        'auth>sessions|SET reset:51|ttl: 900',
        'auth>api.mailer.example|POST /send|template: reset',
      ]),
    },
    {
      a: 'invo',
      file: 'invoice-email.yaml',
      shape: 'chain',
      box: [180, 90],
      hop: 0.75,
      settle: 4.9,
      nodes: N('billing:b,events:q,mailer:c,api.mailer.example:out'),
      msgs: Ms([
        'billing>events|invoice.created|id: inv_88',
        'events>mailer|invoice.created|id: inv_88',
        'mailer>api.mailer.example|POST /send|template: invoice',
      ]),
    },
    {
      a: 'cart',
      file: 'cart-merge.yaml',
      shape: 'hub',
      box: [180, 90],
      hop: 0.6,
      settle: 2.9,
      nodes: N('cart:c,users:m,cart-cache:db'),
      msgs: Ms([
        'cart>users|GET /users/77|200',
        'cart>cart-cache|GET cart:anon-3|hit',
        'cart>cart-cache|SET cart:77|items: 4',
      ]),
    },
    {
      a: 'coup',
      file: 'coupon-apply.yaml',
      shape: 'tree',
      box: [180, 90],
      hop: 0.85,
      settle: 5.2,
      lv: [0, 1, 2, 2, 2, 3],
      nodes: N('web:c,orders:b,pricing:l,coupons:m,events:q,coupons-db:db'),
      msgs: Ms([
        'orders>coupons|GET /coupons/SPRING|valid',
        'coupons>coupons-db|SELECT * FROM coupons|1 row',
        'orders>pricing|POST /quote|discount: 10%',
      ]),
      extra: [
        ['web', 'orders'],
        ['orders', 'events'],
      ],
    },
    {
      a: 'canc',
      file: 'order-cancel.yaml',
      shape: 'pairfan',
      box: [180, 90],
      hop: 0.7,
      settle: 3.6,
      nodes: N('orders:b,orders-db:db,payments:m,events:q,inventory:l'),
      msgs: Ms([
        'orders>orders-db|UPDATE orders|status = cancelled',
        'orders>payments|POST /refund|order: 77',
        'orders>events|order.cancelled|order: 77',
      ]),
      extra: [['events', 'inventory']],
    },
    {
      a: 'hook',
      file: 'webhook-retry.yaml',
      shape: 'chain',
      box: [180, 90],
      hop: 1.3,
      settle: 5.8,
      nodes: N('webhooks:l,orders:b,webhooks-db:db'),
      msgs: Ms([
        'webhooks>orders|POST /orders/1042/paid|503',
        'webhooks>webhooks-db|UPDATE deliveries|attempt = 2',
        'webhooks>orders|POST /orders/1042/paid|200',
      ]),
    },
    {
      a: 'inve',
      file: 'inventory-sync.yaml',
      shape: 'ring',
      box: [180, 90],
      hop: 0.55,
      settle: 4.1,
      nodes: N(
        'inventory:b,inventory-db:db,api.warehouse.example:out,events:q,search:l,catalog:m,catalog-db:db,pricing:c',
      ),
      msgs: Ms([
        'inventory>api.warehouse.example|GET /stock|sku: 31',
        'inventory>inventory-db|UPDATE stock|qty = 12',
        'inventory>events|stock.changed|sku: 31',
        'events>search|stock.changed|sku: 31',
      ]),
      extra: [
        ['catalog', 'catalog-db'],
        ['pricing', 'catalog'],
      ],
    },
    {
      a: 'gift',
      file: 'gift-card.yaml',
      shape: 'hub',
      box: [180, 90],
      hop: 0.95,
      settle: 3.3,
      nodes: N('giftcards:m,payments:b,giftcards-db:db,events:q'),
      msgs: Ms([
        'payments>giftcards|POST /redeem|amount: 2500',
        'giftcards>giftcards-db|updateOne giftcards|1 doc',
        'giftcards>events|giftcard.redeemed|card: g_19',
      ]),
    },
  ];
  function rng(seed) {
    return function () {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function seedOf(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) {
      h = (h * 31 + s.charCodeAt(i)) | 0;
    }
    return h;
  }
  function layoutRoom(r) {
    var W = r.box[0],
      H = r.box[1],
      n = r.nodes.length,
      R = rng(seedOf(r.file)),
      pad = 14,
      pts = [],
      i;
    var D2R = Math.PI / 180;
    if (r.shape === 'chain') {
      for (i = 0; i < n; i++) {
        pts.push([
          pad + 15 + (i * (W - 2 * pad - 30)) / (n - 1),
          H / 2 + 12 * Math.sin(i * 1.9 + 0.6),
        ]);
      }
    } else if (r.shape === 'hub') {
      pts.push([W / 2, H / 2]);
      for (i = 1; i < n; i++) {
        var a = (-150 + ((i - 1) * 360) / (n - 1)) * D2R;
        pts.push([
          W / 2 + Math.cos(a) * (W / 2 - 22),
          H / 2 + Math.sin(a) * (H / 2 - 14),
        ]);
      }
    } else if (r.shape === 'ring') {
      for (i = 0; i < n; i++) {
        var b = (-90 + (i * 360) / n) * D2R;
        pts.push([
          W / 2 + Math.cos(b) * (W / 2 - 20),
          H / 2 + Math.sin(b) * (H / 2 - 13),
        ]);
      }
    } else if (r.shape === 'pairfan') {
      for (i = 0; i < n; i++) {
        if (i < 2) {
          pts.push([W * 0.2, H * (i ? 0.72 : 0.28)]);
        } else {
          var m = n - 2,
            k = i - 2;
          pts.push([W * 0.76, m === 1 ? H / 2 : 12 + (k * (H - 24)) / (m - 1)]);
        }
      }
    } else if (r.shape === 'tree') {
      var maxlv = Math.max.apply(null, r.lv),
        cnt = {},
        idx = {};
      r.lv.forEach(function (l) {
        cnt[l] = (cnt[l] || 0) + 1;
      });
      r.lv.forEach(function (l) {
        idx[l] = idx[l] || 0;
        var m = cnt[l],
          k = idx[l]++;
        pts.push([
          pad +
            15 +
            (l * (W - 2 * pad - 30)) / maxlv +
            (m > 2 ? (k % 2 ? 10 : -6) : 0),
          m === 1 ? H / 2 : 12 + (k * (H - 24)) / (m - 1),
        ]);
      });
    } else if (r.shape === 'mesh') {
      var rows = Math.ceil(n / 4),
        cw = (W - 2 * pad) / 4.35,
        chh = (H - 2 * pad) / rows;
      for (i = 0; i < n; i++) {
        var c = i % 4,
          ro = Math.floor(i / 4);
        pts.push([
          pad + cw * (c + 0.5 + (ro % 2 ? 0.35 : 0)),
          pad + chh * (ro + 0.38),
        ]);
      }
    } else if (r.shape === 'fixed') {
      r.nodes.forEach(function (nd) {
        pts.push(r.pos[nd.id]);
      });
    }
    var jit =
      r.shape === 'fixed'
        ? 0
        : r.tags
          ? 3
          : r.shape === 'pairfan' || r.shape === 'tree'
            ? 1
            : 3;
    return pts.map(function (p) {
      return [p[0] + (R() - 0.5) * 2 * jit, p[1] + (R() - 0.5) * 2 * jit];
    });
  }
  function mrowHTML(m, wrongId) {
    var d = m.d;
    if (wrongId && /654000/.test(d)) {
      d = d.replace(
        '654000',
        '<span class="hl hl-wrong" id="' +
          wrongId +
          '" data-circle="red" data-small>654000</span>',
      );
    }
    return (
      '<div class="mr"><b>' +
      m.f +
      ' → ' +
      m.t +
      '</b><span class="mw">&nbsp; ' +
      m.w +
      '</span><span class="md">&nbsp; ' +
      d +
      '</span></div>'
    );
  }
  var bento = $('#bento'),
    rooms = [];
  if (bento) {
    bento.innerHTML = ROOMS.map(function (r) {
      var pts = layoutRoom(r),
        byId = {},
        svg = '',
        edges = [],
        seen = {};
      r.nodes.forEach(function (nd, i) {
        var kd = KD[nd.k],
          sz = D.MSIZE[kd[0]];
        var node = {
          id: nd.id,
          kind: kd[0],
          color: kd[1],
          x: pts[i][0] - sz[0] / 2,
          y: pts[i][1] - sz[1] / 2,
          cx: pts[i][0],
          cy: pts[i][1],
          tag: r.tags,
          mouth: !!r.mouth,
          mood: r.fail
            ? nd.id === 'orders' || nd.id === 'payments'
              ? 'worried'
              : 'idle'
            : 'happy',
        };
        byId[nd.id] = node;
      });
      var addE = function (a, b) {
        var k = [a, b].sort().join('|');
        if (seen[k] || !byId[a] || !byId[b]) {
          return;
        }
        seen[k] = 1;
        edges.push([byId[a], byId[b]]);
      };
      r.msgs.forEach(function (m) {
        addE(m.f, m.t);
      });
      (r.extra || []).forEach(function (e) {
        addE(e[0], e[1]);
      });
      if (r.shape === 'chain' || r.shape === 'ring') {
        for (var i = 1; i < r.nodes.length; i++) {
          addE(r.nodes[i - 1].id, r.nodes[i].id);
        }
      }
      if (r.shape === 'hub') {
        for (var j = 1; j < r.nodes.length; j++) {
          addE(r.nodes[0].id, r.nodes[j].id);
        }
      }
      edges.forEach(function (e) {
        svg +=
          '<line x1="' +
          e[0].cx.toFixed(1) +
          '" y1="' +
          e[0].cy.toFixed(1) +
          '" x2="' +
          e[1].cx.toFixed(1) +
          '" y2="' +
          e[1].cy.toFixed(1) +
          '" stroke="' +
          INK +
          '" stroke-opacity=".22" stroke-width="1" stroke-dasharray="2 4" stroke-linecap="round"/>';
      });
      r.nodes.forEach(function (nd) {
        svg += D.miniNode(byId[nd.id]);
      });
      for (var l = 0; l < (r.lanes || 1); l++) {
        svg +=
          '<circle class="hopdot" cx="0" cy="0" r="' +
          (r.box[0] > 300 ? 4 : 3) +
          '" fill="' +
          INK +
          '" opacity="0"/>';
      }
      r.byId = byId;
      var last,
        ms = r.msgs,
        start = Math.max(0, ms.length - 3);
      if (ms.length >= 3) {
        last = ms.slice(start);
      } else {
        last = ms.slice();
      }
      var tape = last
        .map(function (m) {
          return mrowHTML(m, r.fail ? 'chk-wrong' : null);
        })
        .join('');
      var st = r.fail
        ? '<span class="st no">✕ failed</span>'
        : '<span class="st ok">✓ passed</span>';
      var W = r.box[0],
        H = r.box[1] + (r.tags && r.shape !== 'fixed' ? 0 : 0);
      return (
        '<div class="room' +
        (r.fail ? ' failed pen-stage' : '') +
        '" data-a="' +
        r.a +
        '" style="grid-area:' +
        r.a +
        '"><div class="room-top"><span class="room-name">' +
        r.file +
        '</span>' +
        (r.fail ? '<a class="fixlink" href="#ai">See the fix ↓</a>' : '') +
        st +
        '</div>' +
        '<svg class="sys" viewBox="0 0 ' +
        W +
        ' ' +
        H +
        '" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' +
        svg +
        '</svg>' +
        '<div class="mtape" aria-hidden="true"><div class="mrows">' +
        tape +
        '</div></div>' +
        (r.fail
          ? '<span class="ctab">expected amount 6540, got 654000</span>'
          : '') +
        '</div>'
      );
    }).join('');
    $$('.room', bento).forEach(function (el, i) {
      var r = ROOMS[i];
      r.el = el;
      r.svg = el.querySelector('svg.sys');
      r.dots = $$('.hopdot', el);
      r.rowsEl = el.querySelector('.mrows');
      r.st = el.querySelector('.st');
      r.state = r.fail ? 'fail' : 'done';
      rooms.push(r);
    });
    var chkRoom = $('.room[data-a="chk"]', bento);
    D.registerPen(chkRoom);
  }

  /* ================= AI: perched payments ================= */
  var perch = $('#ai-perch');
  if (perch) {
    perch.innerHTML = D.character({
      id: 'payments',
      kind: 'svc',
      x: 0,
      y: 0,
      color: '#9ED9C0',
      mood: 'proud',
      look: [-2, 1.5],
    });
  }
  var aiArt = $('#ai-art');
  D.registerPen(aiArt);

  /* ================= source card drawing ================= */
  var src = $('#src-svg');
  if (src) {
    var bars = '';
    [
      [134, 16, 70],
      [134, 28, 52],
      [146, 40, 58],
      [146, 52, 40],
      [134, 64, 64],
    ].forEach(function (b, i) {
      bars +=
        '<rect x="' +
        b[0] +
        '" y="' +
        b[1] +
        '" width="' +
        b[2] +
        '" height="6" rx="3" fill="' +
        (i === 2 ? '#2AA4E8' : '#CDBFA8') +
        '"/>';
    });
    src.innerHTML =
      D.character({
        id: 'svc',
        kind: 'svc',
        x: 8,
        y: 12,
        s: 0.75,
        color: '#9ED9C0',
      }) +
      '<g><circle cx="76" cy="17" r="16" fill="#EEF7FD" fill-opacity=".55" stroke="' +
      INK +
      '" stroke-width="2"/><path d="M88 29 L104 45" stroke="' +
      INK +
      '" stroke-width="5" stroke-linecap="round"/></g>' +
      bars;
  }

  /* ================= close: cast on the last strip ================= */
  var cast = $('#end-cast');
  if (cast) {
    cast.innerHTML =
      D.character({
        id: 'payments',
        kind: 'svc',
        x: 24,
        y: 38,
        s: 0.8,
        color: '#9ED9C0',
        mood: 'proud',
      }) +
      D.character({
        id: 'api',
        kind: 'out',
        x: 419,
        y: 38,
        s: 0.8,
        mock: true,
      }) +
      '<g transform="translate(262 46)"><rect x="-61" y="-20" width="122" height="44" rx="12" fill="' +
      INK +
      '"/><rect x="-64" y="-23" width="122" height="44" rx="12" fill="' +
      CARD +
      '" stroke="' +
      INK +
      '" stroke-width="2"/>' +
      '<g transform="translate(58 -1) rotate(270)"><polygon points="-7,-2 7,-2 0,10" fill="' +
      CARD +
      '"/><polyline points="-7,-.5 0,10 7,-.5" fill="none" stroke="' +
      INK +
      '" stroke-width="2" stroke-linejoin="round"/></g>' +
      '<text x="-52" y="-4" font-size="12" font-weight="500" fill="' +
      INK +
      '">200</text><text x="-52" y="13" font-size="12" fill="#4A5568">id: ch_7Q3</text></g>';
  }

  D.relayoutAll();
  if (!G) {
    /* without motion, show how-it-works in its finished state: every line of
       the test marked and only the matching message left bright */
    $$('#check-code .ln[data-step]').forEach(function (l) {
      l.classList.add('mk');
    });
    $$('#printout .row').forEach(function (r) {
      if (r.dataset.to !== 'api.processor.example') {
        r.classList.add('dim');
      }
    });
    return;
  }
  D.startIdle();

  /* ---------- helpers ---------- */
  /* prep sets a scene's starting state as soon as the script runs, so a
     visitor never sees the finished scene reset itself; fn plays it on enter */
  function onView(el, prep, fn, trigger) {
    if (!el) {
      return;
    }
    if (prep) {
      prep();
    }
    if (!ST) {
      fn();
      return;
    }
    ST.create({
      trigger: trigger || el,
      start: 'top 70%',
      once: true,
      onEnter: fn,
    });
  }
  function sweep(tl, el, at, dur) {
    tl.fromTo(
      el,
      { backgroundSize: '0% 100%' },
      {
        backgroundSize: '100% 100%',
        duration: dur || 0.4,
        ease: 'power2.out',
        immediateRender: false,
      },
      at,
    );
  }

  /* ---------- bug ---------- */
  var bugBadges = $$('.badge', bugStage),
    bugTear = $('.bug-tear', bugStage),
    bugHl = $('#b-wrong'),
    bugWhos = $$('.who-svg .ch', bugStage),
    ticket = $('#ticket');
  onView(
    bugStage,
    function () {
      bugStage._pre = true;
      D.penHide(bugStage);
      bugWhos.forEach(function (c) {
        D.setMood(c, 'proud', false);
        G.set(c.querySelector('.look'), { x: 0, y: 0 });
      });
      G.set(bugHl, { color: INK, backgroundSize: '0% 100%' });
      G.set([ticket, bugTear], { opacity: 0 });
      G.set(bugBadges, { scale: 0 });
    },
    function () {
      var badges = bugBadges,
        tear = bugTear,
        hl = bugHl,
        whos = bugWhos,
        note = $('#bug-note');
      var phone = window.matchMedia('(max-width: 860px)').matches;
      var tl = G.timeline();
      tl.fromTo(
        badges,
        { scale: 0 },
        { scale: 1, duration: 0.4, ease: 'back.out(1.6)', stagger: 0.12 },
        0,
      );
      tl.fromTo(
        tear,
        { y: -24, opacity: 0, rotation: phone ? 0 : -7 },
        {
          y: 0,
          opacity: 1,
          rotation: phone ? 0 : -2,
          duration: 0.5,
          ease: 'back.out(1.4)',
          clearProps: 'transform',
        },
        0.35,
      );
      sweep(tl, hl, 1.0);
      tl.to(hl, { color: PEN_RED, duration: 0.2 }, 1.2);
      tl.add(function () {
        D.layoutPen(bugStage);
        D.penHide(bugStage);
        D.penDraw(bugStage, 'b-wrong', 0.6);
      }, 1.2);
      tl.add(function () {
        D.penDraw(bugStage, 'bug-note:a', 0.4);
        D.noteIn(note);
      }, 1.8);
      tl.fromTo(
        ticket,
        { x: 40, opacity: 0, rotation: phone ? 1 : 6 },
        {
          x: 0,
          opacity: 1,
          rotation: phone ? 1 : 2,
          duration: 0.45,
          ease: 'power2.out',
          clearProps: 'transform',
        },
        2.2,
      );
      tl.add(function () {
        whos.forEach(function (c) {
          D.setMood(c, 'shocked', true);
        });
      }, 2.7);
      tl.add(function () {
        whos.forEach(function (c, i) {
          D.setMood(c, 'worried', true);
          G.to(c.querySelector('.look'), {
            x: i ? -2.5 : 2.5,
            y: 0,
            duration: 0.3,
          });
        });
        bugStage._pre = false;
      }, 3.4);
    },
    window.matchMedia('(max-width: 999px)').matches ? ticket : bugStage,
  );

  /* ---------- how it works ---------- */
  onView(
    howStage,
    function () {
      howStage._pre = true;
      D.penHide(howStage);
      G.set('#how-hl', { color: INK, backgroundSize: '0% 100%' });
      G.set('#count-badge', { scale: 0 });
      G.set('#result', { opacity: 0, scale: 0.7 });
      G.set('#printout .row', { clipPath: 'inset(0% 100% 0% 0%)' });
      G.set('#check', { x: 40, opacity: 0 });
      $('#how-count').textContent = '0';
    },
    function () {
      var rows = $$('#printout .row'),
        check = $('#check'),
        lines = $$('#check-code .ln[data-step]'),
        hl = $('#how-hl'),
        badge = $('#count-badge'),
        res = $('#result'),
        cnt = $('#how-count'),
        pdot = $('#how-pdot');
      var byStep = {};
      lines.forEach(function (l) {
        byStep[l.dataset.step] = l;
      });
      var tl = G.timeline();
      tl.fromTo(
        rows,
        { clipPath: 'inset(0% 100% 0% 0%)' },
        {
          clipPath: 'inset(0% 0% 0% 0%)',
          duration: 0.25,
          ease: 'steps(20)',
          stagger: { each: 0.07, onStart: function () {} },
        },
        0,
      );
      rows.forEach(function (r, i) {
        tl.add(
          function () {
            cnt.textContent = String(i + 1);
            G.fromTo(
              pdot,
              { scale: 1 },
              { scale: 1.6, duration: 0.1, yoyo: true, repeat: 1 },
            );
          },
          0.07 * i + 0.2,
        );
      });
      tl.fromTo(
        check,
        { x: 40, opacity: 0 },
        { x: 0, opacity: 1, duration: 0.5, ease: 'power2.out' },
        0.8,
      );
      var at = 1.5;
      function mark(step, after) {
        var l = byStep[step];
        tl.add(function () {
          l.classList.add('mk');
        }, at);
        sweep(tl, l, at, 0.35);
        if (after) {
          tl.add(after, at + 0.4);
        }
        at += 0.6;
      }
      mark('origin', function () {
        rows.forEach(function (r) {
          if (r.dataset.o !== 'payments') {
            r.classList.add('dim');
          }
        });
      });
      mark('to', function () {
        rows.forEach(function (r) {
          if (r.dataset.to !== 'api.processor.example') {
            r.classList.add('dim');
          }
        });
      });
      mark('count');
      tl.to(
        badge,
        { scale: 1, duration: 0.35, ease: 'back.out(1.6)' },
        at - 0.2,
      );
      mark('value');
      tl.add(function () {
        D.layoutPen(howStage);
        D.penHide(howStage);
        D.penDraw(howStage, 'how-value:a', 0.5);
      }, at - 0.1);
      tl.add(function () {
        D.penDraw(howStage, 'how-hl', 0.6);
      }, at + 0.4);
      sweep(tl, hl, at + 0.4, 0.4);
      tl.to(hl, { color: PEN_RED, duration: 0.2 }, at + 0.6);
      tl.to(
        res,
        { opacity: 1, scale: 1, duration: 0.35, ease: 'back.out(1.6)' },
        at + 0.9,
      );
      tl.add(function () {
        howStage._pre = false;
      }, at + 1.1);
    },
  );

  /* ---------- scale: the rooms run ---------- */
  if (rooms.length) {
    var counter = $('#counter'),
      active = false;
    var updCounter = function () {
      var p = 0,
        f = 0,
        run = 0;
      rooms.forEach(function (r) {
        if (r.state === 'done') {
          p++;
        } else if (r.state === 'fail') {
          f++;
        } else {
          run++;
        }
      });
      counter.innerHTML =
        '12 definitions' +
        (p ? ' &middot; ' + p + ' passed' : '') +
        (f ? ' &middot; <span class="f">' + f + ' failed</span>' : '') +
        (run ? ' &middot; ' + run + ' running' : '');
    };
    var setSt = function (r, s) {
      if (s === 'run') {
        r.st.className = 'st run';
        r.st.innerHTML = 'running <i></i><i></i><i></i>';
      } else if (s === 'ok') {
        r.st.className = 'st ok';
        r.st.textContent = '✓ passed';
        G.fromTo(
          r.st,
          { scale: 0.8 },
          { scale: 1, duration: 0.35, ease: 'back.out(1.6)' },
        );
      } else {
        r.st.className = 'st no';
        r.st.textContent = '✕ failed';
        G.fromTo(
          r.st,
          { scale: 0.8 },
          { scale: 1, duration: 0.35, ease: 'back.out(1.6)' },
        );
      }
    };
    var chOfR = function (r, id) {
      return r.svg.querySelector('.ch[data-id="' + id + '"]');
    };
    var pushRow = function (r, m) {
      var div = document.createElement('div');
      div.innerHTML = mrowHTML(m, r.fail ? 'chk-wrong' : null);
      var row = div.firstChild;
      r.rowsEl.appendChild(row);
      var rh = row.offsetHeight || 20,
        n = r.rowsEl.children.length;
      G.fromTo(
        row,
        { clipPath: 'inset(0% 100% 0% 0%)' },
        { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.25, ease: 'steps(16)' },
      );
      if (n > 3) {
        G.fromTo(
          r.rowsEl,
          { y: 0 },
          {
            y: -rh,
            duration: 0.25,
            ease: 'power2.out',
            onComplete: function () {
              if (r.rowsEl.firstChild) {
                r.rowsEl.removeChild(r.rowsEl.firstChild);
              }
              G.set(r.rowsEl, { y: 0 });
            },
          },
        );
      }
    };
    var hop = function (r, lane) {
      if (r.state === 'fail') {
        return;
      }
      if (!active) {
        r.waiting = r.waiting || [];
        if (r.waiting.indexOf(lane) < 0) {
          r.waiting.push(lane);
        }
        return;
      }
      var m = r.msgs[r.i % r.msgs.length];
      r.i++;
      var A = r.byId[m.f],
        B = r.byId[m.t],
        dot = r.dots[lane],
        running = r.state === 'run';
      var dur = running ? r.hop * 0.5 : 0.7;
      var sa = chOfR(r, m.f);
      if (sa) {
        G.fromTo(sa.querySelector('.act'), { y: -2 }, { y: 0, duration: 0.2 });
        var pd = sa.querySelector('.pin .dot');
        if (pd) {
          G.fromTo(
            pd,
            { scale: 1 },
            {
              scale: 2,
              duration: 0.12,
              yoyo: true,
              repeat: 1,
              transformOrigin: '50% 50%',
            },
          );
        }
      }
      G.fromTo(
        dot,
        { attr: { cx: A.cx, cy: A.cy }, opacity: 1 },
        {
          attr: { cx: B.cx, cy: B.cy },
          duration: dur,
          ease: 'power1.inOut',
          onComplete: function () {
            G.set(dot, { opacity: 0 });
            pushRow(r, m);
            if (m.t.indexOf('.example') > 0 && running) {
              var g = chOfR(r, m.t);
              if (g) {
                G.fromTo(
                  g.querySelector('.globe'),
                  { rotation: 0 },
                  { rotation: 360, duration: 0.6, transformOrigin: '50% 50%' },
                );
              }
            }
            if (r.fail && r.i >= r.msgs.length) {
              failRoom(r);
              return;
            }
            G.delayedCall(
              r.state === 'run' ? r.hop * 0.5 : 2.5 + Math.random() * 1.5,
              function () {
                hop(r, lane);
              },
            );
          },
        },
      );
    };
    var passRoom = function (r) {
      r.state = 'done';
      setSt(r, 'ok');
      updCounter();
      r.nodes
        .map(function (nd) {
          return r.byId[nd.id];
        })
        .sort(function (a, b) {
          return a.cx - b.cx;
        })
        .forEach(function (n, i) {
          G.delayedCall(i * 0.06, function () {
            D.setMood(
              chOfR(r, n.id),
              n.kind === 'out' ? 'idle' : 'happy',
              true,
            );
          });
        });
      G.fromTo(
        r.el,
        { borderColor: '#23865A' },
        {
          borderColor: INK,
          duration: 0.4,
          delay: 0.4,
          clearProps: 'borderColor',
        },
      );
    };
    var failRoom = function (r) {
      r.state = 'fail';
      r.el.classList.add('failed');
      setSt(r, 'no');
      updCounter();
      ['orders', 'payments'].forEach(function (id) {
        var c = chOfR(r, id);
        D.setMood(c, 'shocked', true);
        G.delayedCall(0.7, function () {
          D.setMood(c, 'worried', true);
        });
      });
      var g = chOfR(r, 'api.processor.example');
      if (g) {
        G.fromTo(
          g.querySelector('.globe'),
          { rotation: 0 },
          { rotation: 360, duration: 0.6, transformOrigin: '50% 50%' },
        );
      }
      G.fromTo(
        $('.ctab', r.el),
        { scale: 0 },
        {
          scale: 1,
          duration: 0.35,
          ease: 'back.out(1.8)',
          transformOrigin: '20% 50%',
        },
      );
      G.delayedCall(0.3, function () {
        r.el._pre = false;
        D.layoutPen(r.el);
        D.penHide(r.el);
        D.penDraw(r.el, 'chk-wrong', 0.5);
      });
      (function sweatLoop() {
        G.delayedCall(4, function () {
          if (active) {
            ['orders', 'payments'].forEach(function (id) {
              D.drip(chOfR(r, id));
            });
          }
          sweatLoop();
        });
      })();
    };
    onView(
      bento,
      function () {
        rooms.forEach(function (r) {
          r.state = 'run';
          r.i = 0;
          r.waiting = null;
          r.el.classList.remove('failed');
          setSt(r, 'run');
          r.rowsEl.innerHTML = '';
          G.set(r.rowsEl, { y: 0 });
          $$('.ch', r.svg).forEach(function (c) {
            D.setMood(c, 'idle', false);
          });
          if (r.fail) {
            r.el._pre = true;
            D.penHide(r.el);
          }
        });
        updCounter();
      },
      function () {
        rooms.forEach(function (r) {
          for (var l = 0; l < (r.lanes || 1); l++) {
            (function (l) {
              G.delayedCall(0.2 + l * 0.22 + Math.random() * 0.3, function () {
                hop(r, l);
              });
            })(l);
          }
          if (!r.fail) {
            G.delayedCall(r.settle, function () {
              passRoom(r);
            });
          }
        });
      },
    );
    if (ST) {
      ST.create({
        trigger: bento,
        start: 'top bottom',
        end: 'bottom top',
        onToggle: function (self) {
          active = self.isActive;
          if (active) {
            rooms.forEach(function (r) {
              var w = r.waiting;
              r.waiting = null;
              if (w) {
                w.forEach(function (l) {
                  hop(r, l);
                });
              }
            });
          }
        },
      });
    } else {
      active = true;
    }
  }

  /* ---------- AI ---------- */
  onView(
    aiArt,
    function () {
      var hl = $('#ai-hl'),
        pay = $('#ai-perch .ch');
      aiArt._pre = true;
      hl.setAttribute('data-hidden', '0');
      /* show the extra zeros before the circle is measured around them */
      G.set('#ai-zz', { width: 'auto', opacity: 1 });
      D.layoutPen(aiArt);
      D.penHide(aiArt);
      hl.classList.remove('hl-right');
      D.setMood(pay, 'idle', false);
      G.set(pay.querySelector('.look'), { x: 0, y: 0 });
      G.set('#ai-steps li', { opacity: 0, y: 8 });
      G.set(hl, { backgroundSize: '0% 100%' });
      G.set('#ai-steps .diff div', { opacity: 0, x: -10 });
      G.set('#ai-reader', { opacity: 0 });
    },
    function () {
      var li = $$('#ai-steps li'),
        hl = $('#ai-hl'),
        zz = $('#ai-zz'),
        fin = $('#ai-final'),
        reader = $('#ai-reader'),
        note = $('#ai-note');
      var rows = $$('#ai-strip .row'),
        pay = $('#ai-perch .ch'),
        look = pay.querySelector('.look'),
        diff = $$('.diff div', li[3]);
      var tl = G.timeline();
      tl.to(
        li[0],
        { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out' },
        0.2,
      );
      tl.add(function () {
        G.to(look, { x: -2.5, y: 2, duration: 0.3 });
      }, 0.3);
      tl.set(
        reader,
        { opacity: 0.7, y: rows[0].offsetTop + rows[0].offsetHeight / 2 - 11 },
        0.45,
      );
      tl.to(
        reader,
        {
          y: rows[1].offsetTop + rows[1].offsetHeight / 2 - 11,
          duration: 0.25,
          ease: 'power1.inOut',
        },
        0.75,
      );
      tl.to(
        li[1],
        { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out' },
        1.1,
      );
      tl.to(
        li[2],
        { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out' },
        1.6,
      );
      tl.add(function () {
        hl.classList.add('hl-wrong');
      }, 1.7);
      sweep(tl, hl, 1.7);
      tl.add(function () {
        D.penDraw(aiArt, 'ai-hl', 0.6);
        D.setMood(pay, 'shocked', true);
      }, 1.9);
      tl.add(function () {
        D.setMood(pay, 'worried', true);
      }, 2.6);
      tl.to(
        li[3],
        { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out' },
        2.9,
      );
      tl.to(diff[0], { opacity: 1, x: 0, duration: 0.3 }, 3.1).to(
        diff[1],
        { opacity: 1, x: 0, duration: 0.3 },
        3.35,
      );
      tl.add(function () {
        D.penDraw(aiArt, 'ai-hl:s', 0.3);
      }, 3.6);
      tl.add(function () {
        hl.classList.remove('hl-wrong');
        hl.classList.add('hl-right');
      }, 4.0);
      tl.to(
        zz,
        { width: 0, opacity: 0, duration: 0.4, ease: 'power2.inOut' },
        4.0,
      );
      tl.add(function () {
        D.penFade(aiArt, 'ai-hl', 0.2);
        D.penFade(aiArt, 'ai-hl:s', 0.2);
        G.to(reader, { opacity: 0, duration: 0.3 });
      }, 4.25);
      /* the amount got shorter, so place the tick against its new width */
      tl.add(function () {
        hl.setAttribute('data-hidden', '1');
        D.layoutPen(aiArt);
      }, 4.45);
      tl.add(function () {
        D.penDraw(aiArt, 'ai-tick', 0.4);
        D.noteIn(note);
      }, 4.5);
      tl.to(
        li[4],
        { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out' },
        4.9,
      );
      tl.fromTo(
        fin,
        { scale: 0 },
        {
          scale: 1,
          duration: 0.35,
          ease: 'back.out(1.6)',
          immediateRender: false,
        },
        5.0,
      );
      tl.add(function () {
        D.setMood(pay, 'happy', true);
        G.to(look, { x: 0, y: 0, duration: 0.3 });
      }, 5.1);
      tl.add(function () {
        D.setMood(pay, 'proud', true);
        hl.setAttribute('data-hidden', '1');
        aiArt._pre = false;
      }, 5.8);
    },
  );

  /* ---------- PR thread ---------- */
  onView(
    $('#thread'),
    function () {
      G.set(['#pr-1', '#pr-3'], { y: 16, opacity: 0 });
      G.set('#pr-2', { opacity: 0 });
      G.set('#pr-hl', { backgroundSize: '0% 100%' });
    },
    function () {
      var tl = G.timeline();
      tl.fromTo(
        '#pr-1',
        { y: 16, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.45, ease: 'power2.out' },
        0,
      );
      sweep(tl, $('#pr-hl'), 0.5);
      tl.fromTo('#pr-2', { opacity: 0 }, { opacity: 1, duration: 0.35 }, 1.4);
      tl.fromTo(
        '#pr-3',
        { y: 16, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.45, ease: 'power2.out' },
        1.8,
      );
    },
  );

  /* ---------- source card pin ---------- */
  var sdot = $('#src-svg .pin .dot');
  if (sdot) {
    (function p() {
      G.fromTo(
        sdot,
        { scale: 1 },
        {
          scale: 1.7,
          duration: 0.18,
          yoyo: true,
          repeat: 1,
          transformOrigin: '50% 50%',
        },
      );
      G.delayedCall(3, p);
    })();
  }

  /* ---------- close ---------- */
  onView(
    $('#end'),
    function () {
      G.set('#end-tape .row', { clipPath: 'inset(0% 100% 0% 0%)' });
    },
    function () {
      var rows = $$('#end-tape .row'),
        sc = $('#scissors'),
        stub = $('#stub'),
        pay = $('#end-cast .ch[data-id="payments"]'),
        perf = sc.parentNode;
      var tl = G.timeline();
      tl.set(stub, { y: 0, rotation: 0 }, 0);
      tl.fromTo(
        rows,
        { clipPath: 'inset(0% 100% 0% 0%)' },
        {
          clipPath: 'inset(0% 0% 0% 0%)',
          duration: 0.3,
          ease: 'steps(24)',
          stagger: 0.22,
        },
        0,
      );
      tl.fromTo(
        sc,
        { x: 0 },
        {
          x: function () {
            return perf.offsetWidth - 20;
          },
          duration: 0.6,
          ease: 'power1.inOut',
        },
        1.1,
      );
      tl.to(
        stub,
        { y: 4, rotation: 2, duration: 0.35, ease: 'power2.out' },
        1.7,
      );
      tl.to(sc, { x: 0, duration: 0.01 }, 2.3);
      tl.add(function () {
        D.setMood(pay, 'happy', true);
      }, 1.8);
      tl.add(function () {
        D.setMood(pay, 'proud', true);
      }, 2.5);
    },
  );
})();
