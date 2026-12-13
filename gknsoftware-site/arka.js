/* gknsoftware.com — hareketli arka plan ve kaydırma canlanması.
   Görünmeyen bölümlerde çizim durur; hareket azaltma tercihi varsa tek kare çizilir. */
(function () {
  var azalt = window.matchMedia &&
              window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ═══ 1) Hareketli arka planlar ═══ */
  var CESIT = {
    hero:      { n: 34, hiz: 0.16, mesafe: 190, nokta: 1.9, cizgi: 0.26, isik: 0.16, kare: 46 },
    projeler:  { n: 26, hiz: 0.13, mesafe: 210, nokta: 1.7, cizgi: 0.22, isik: 0.13, kare: 56 },
    magaza:    { n: 22, hiz: 0.11, mesafe: 230, nokta: 2.0, cizgi: 0.18, isik: 0.12, kare: 64 },
    hizmetler: { n: 28, hiz: 0.14, mesafe: 200, nokta: 1.7, cizgi: 0.20, isik: 0.13, kare: 52 },
    medya:     { n: 31, hiz: 0.19, mesafe: 175, nokta: 2.2, cizgi: 0.24, isik: 0.15, kare: 48 }
  };

  var sahneler = [];

  function kur(el) {
    var cv = el.querySelector('canvas.arka');
    if (!cv) return;
    var ayar = CESIT[el.dataset.arka] || CESIT.hero;
    var s = { el: el, cv: cv, ctx: cv.getContext('2d'), a: ayar,
              p: [], w: 0, h: 0, dpr: 1, gorunur: false, t: Math.random() * 1000,
              paket: (el.dataset.arka || 'hero') === 'hero' ? [] : null };
    olc(s);
    sahneler.push(s);

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (girisler) {
        girisler.forEach(function (g) { s.gorunur = g.isIntersecting; });
      }, { rootMargin: '120px' }).observe(el);
    } else { s.gorunur = true; }
  }

  function olc(s) {
    var r = s.el.getBoundingClientRect();
    s.w = Math.max(1, Math.round(r.width));
    s.h = Math.max(1, Math.round(r.height));
    s.dpr = Math.min(window.devicePixelRatio || 1, 2);
    s.cv.width = s.w * s.dpr;
    s.cv.height = s.h * s.dpr;
    s.cv.style.width = s.w + 'px';
    s.cv.style.height = s.h + 'px';
    s.ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);

    var n = Math.round(s.a.n * Math.min(1.35, Math.max(0.55, s.w / 1200)));
    s.p = [];
    for (var i = 0; i < n; i++) {
      s.p.push({
        x: Math.random() * s.w,
        y: Math.random() * s.h,
        vx: (Math.random() - 0.5) * s.a.hiz,
        vy: (Math.random() - 0.5) * s.a.hiz,
        r: s.a.nokta * (0.7 + Math.random() * 0.9),
        f: Math.random() * Math.PI * 2               // parıltı fazı
      });
    }
  }

  function ciz(s, dt) {
    var c = s.ctx, a = s.a, w = s.w, h = s.h, p = s.p, i, j;
    c.clearRect(0, 0, w, h);

    /* üstten inen sıcak ışık */
    var g = c.createRadialGradient(w * 0.5, h * 0.06, 0, w * 0.5, h * 0.06, Math.max(w, h) * 0.78);
    g.addColorStop(0, 'rgba(217,119,87,' + a.isik + ')');
    g.addColorStop(1, 'rgba(217,119,87,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);

    /* ince ızgara — çok sönük */
    c.strokeStyle = 'rgba(244,241,234,0.030)';
    c.lineWidth = 1;
    c.beginPath();
    for (var x = (s.t * 0.006 % a.kare); x < w; x += a.kare) {
      c.moveTo(Math.round(x) + 0.5, 0); c.lineTo(Math.round(x) + 0.5, h);
    }
    for (var y = 0; y < h; y += a.kare) {
      c.moveTo(0, Math.round(y) + 0.5); c.lineTo(w, Math.round(y) + 0.5);
    }
    c.stroke();

    /* düğümler arası bağlantılar */
    for (i = 0; i < p.length; i++) {
      for (j = i + 1; j < p.length; j++) {
        var dx = p[i].x - p[j].x, dy = p[i].y - p[j].y;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d < a.mesafe) {
          if (s.paket && d > 60 && Math.random() < 0.0009 * (dt || 0) && s.paket.length < 7)
            s.paket.push({ i: i, j: j, t: 0, sure: 900 + d * 6 });
          c.strokeStyle = 'rgba(217,119,87,' + (a.cizgi * (1 - d / a.mesafe)).toFixed(3) + ')';
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(p[i].x, p[i].y); c.lineTo(p[j].x, p[j].y);
          c.stroke();
        }
      }
    }

    /* hero: bağlantılar üzerinde akan veri paketleri */
    if (s.paket) {
      for (i = s.paket.length - 1; i >= 0; i--) {
        var k = s.paket[i], A = p[k.i], B = p[k.j];
        k.t += (dt || 0) * 16.7;
        var u = k.t / k.sure;
        if (u >= 1 || !A || !B) { s.paket.splice(i, 1); continue; }
        var e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
        var px = A.x + (B.x - A.x) * e, py = A.y + (B.y - A.y) * e;
        var tx = A.x + (B.x - A.x) * Math.max(0, e - 0.16), ty = A.y + (B.y - A.y) * Math.max(0, e - 0.16);
        var iz = c.createLinearGradient(tx, ty, px, py);
        iz.addColorStop(0, 'rgba(240,165,126,0)'); iz.addColorStop(1, 'rgba(240,165,126,.85)');
        c.strokeStyle = iz; c.lineWidth = 2;
        c.beginPath(); c.moveTo(tx, ty); c.lineTo(px, py); c.stroke();
        c.beginPath(); c.arc(px, py, 2.6, 0, Math.PI * 2);
        c.fillStyle = 'rgba(255,214,190,.95)'; c.fill();
        c.beginPath(); c.arc(px, py, 7, 0, Math.PI * 2);
        c.fillStyle = 'rgba(240,165,126,.18)'; c.fill();
      }
    }

    /* düğümler */
    for (i = 0; i < p.length; i++) {
      var o = p[i];
      var par = 0.5 + 0.5 * Math.sin(s.t * 0.0012 + o.f);
      c.beginPath();
      c.arc(o.x, o.y, o.r, 0, Math.PI * 2);
      c.fillStyle = 'rgba(239,152,115,' + (0.32 + par * 0.42).toFixed(3) + ')';
      c.fill();
      if (o.r > 2.2) {
        c.beginPath();
        c.arc(o.x, o.y, o.r * 4.2, 0, Math.PI * 2);
        c.strokeStyle = 'rgba(217,119,87,' + (0.05 + par * 0.07).toFixed(3) + ')';
        c.lineWidth = 1;
        c.stroke();
      }
      if (dt) {
        o.x += o.vx * dt; o.y += o.vy * dt;
        if (o.x < -30) o.x = w + 30; else if (o.x > w + 30) o.x = -30;
        if (o.y < -30) o.y = h + 30; else if (o.y > h + 30) o.y = -30;
      }
    }
  }

  var son = 0;
  function dongu(ts) {
    requestAnimationFrame(dongu);
    var gecen = ts - son;
    if (gecen < 38) return;                    // ~26 fps yeter, pil dostu
    son = ts;
    var dt = Math.min(gecen / 16.7, 3);
    for (var i = 0; i < sahneler.length; i++) {
      var s = sahneler[i];
      if (!s.gorunur) continue;
      s.t += gecen;
      ciz(s, dt);
    }
  }

  function baslat() {
    var hedef = document.querySelectorAll('[data-arka]');
    for (var i = 0; i < hedef.length; i++) kur(hedef[i]);
    if (!sahneler.length) return;

    if (azalt) { sahneler.forEach(function (s) { s.gorunur = true; ciz(s, 0); }); return; }
    requestAnimationFrame(dongu);

    var zam;
    window.addEventListener('resize', function () {
      clearTimeout(zam);
      zam = setTimeout(function () { sahneler.forEach(olc); }, 180);
    });
  }

  /* ═══ 2) Kaydırınca içeriğin belirmesi ═══ */
  function canlandir() {
    var sec = '.sec-head, .card, .proje, .urun, .adim, .bt-grup, .ga-serit,' +
              ' .iletisim, .sayfa-bas > .wrap, .serit, .ic-menu, .sss-grup';
    var ogeler = document.querySelectorAll(sec);
    if (!ogeler.length) return;

    if (azalt || !('IntersectionObserver' in window)) {
      for (var i = 0; i < ogeler.length; i++) ogeler[i].classList.add('gor', 'acik');
      return;
    }
    var goz = new IntersectionObserver(function (girisler) {
      girisler.forEach(function (g) {
        if (!g.isIntersecting) return;
        g.target.classList.add('acik');
        goz.unobserve(g.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.06 });

    for (var j = 0; j < ogeler.length; j++) {
      ogeler[j].classList.add('gor');
      // gecikmeyi grup içinde kademelendir
      var k = ogeler[j].parentNode ? Array.prototype.indexOf.call(ogeler[j].parentNode.children, ogeler[j]) : 0;
      ogeler[j].style.transitionDelay = Math.min(k, 5) * 55 + 'ms';
      goz.observe(ogeler[j]);
    }
  }


  /* ═══ 3) Hero'daki kod paneli — kendi kendine yazılıyor ═══ */
  function editor() {
    var el = document.getElementById('edKod');
    if (!el) return;
    var dil = (document.documentElement.lang || 'tr').slice(0, 2);

    /* Her dil kendi kod bloğunu taşır: yorumlar, değişken adları ve örnek
       veriler o dilde. Bilinmeyen dil Türkçe'ye düşer. Her parça [sınıf, metin]. */
    var KOD = {
      tr: [
        [['y', '// rücu dosyası açılıyor\n'],
         ['k', 'const '], ['', 'dosya = '], ['k', 'await '], ['f', 'ac'], ['', '({\n'],
         ['', '  borclu: '], ['s', "'Yılmaz Nakliyat Ltd.'"], ['', ',\n'],
         ['', '  alacak: '], ['n', '462000'], ['', ',\n'],
         ['', '  taksit:  '], ['n', '12'], ['', ',\n'],
         ['', '});\n\n'],
         ['f', 'takipBaslat'], ['', '(dosya);']],
        [['y', '// taksitler hesaplanıyor\n'],
         ['k', 'for '], ['', '(const t '], ['k', 'of '], ['', 'dosya.taksitler) {\n'],
         ['', '  t.faiz = '], ['f', 'hesapla'], ['', '(t, '], ['s', "'yasal'"], ['', ');\n'],
         ['', '  '], ['k', 'if '], ['', '(t.gecikti) '], ['f', 'uyar'], ['', '(t);\n'],
         ['', '}\n\n'],
         ['f', 'kaydet'], ['', '(dosya); '], ['y', '// tek ekranda']],
        [['y', '// eski kayıtlar taşınıyor\n'],
         ['k', 'const '], ['', 'eski = '], ['k', 'await '], ['f', 'oku'], ['', '('], ['s', "'legacy.sql'"], ['', ');\n'],
         ['k', 'const '], ['', 'sonuc = '], ['k', 'await '], ['f', 'tasi'], ['', '(eski, {\n'],
         ['', '  dogrula: '], ['k', 'true'], ['', ',\n'],
         ['', '  kayip:   '], ['n', '0'], ['', ',\n'],
         ['', '});\n\n'],
         ['y', '// 1.284 dosya, tek satır kayıp yok']]
      ],
      en: [
        [['y', '// opening a recourse file\n'],
         ['k', 'const '], ['', 'file = '], ['k', 'await '], ['f', 'open'], ['', '({\n'],
         ['', '  debtor: '], ['s', "'Northwind Logistics Ltd.'"], ['', ',\n'],
         ['', '  claim:  '], ['n', '462000'], ['', ',\n'],
         ['', '  instalments: '], ['n', '12'], ['', ',\n'],
         ['', '});\n\n'],
         ['f', 'startCollection'], ['', '(file);']],
        [['y', '// calculating instalments\n'],
         ['k', 'for '], ['', '(const i '], ['k', 'of '], ['', 'file.instalments) {\n'],
         ['', '  i.interest = '], ['f', 'calculate'], ['', '(i, '], ['s', "'statutory'"], ['', ');\n'],
         ['', '  '], ['k', 'if '], ['', '(i.overdue) '], ['f', 'notify'], ['', '(i);\n'],
         ['', '}\n\n'],
         ['f', 'save'], ['', '(file); '], ['y', '// one screen']],
        [['y', '// migrating legacy records\n'],
         ['k', 'const '], ['', 'legacy = '], ['k', 'await '], ['f', 'read'], ['', '('], ['s', "'legacy.sql'"], ['', ');\n'],
         ['k', 'const '], ['', 'result = '], ['k', 'await '], ['f', 'migrate'], ['', '(legacy, {\n'],
         ['', '  verify: '], ['k', 'true'], ['', ',\n'],
         ['', '  lost:   '], ['n', '0'], ['', ',\n'],
         ['', '});\n\n'],
         ['y', '// 1,284 files, not a single row lost']]
      ],
      de: [
        [['y', '// Regressakte wird angelegt\n'],
         ['k', 'const '], ['', 'akte = '], ['k', 'await '], ['f', 'anlegen'], ['', '({\n'],
         ['', '  schuldner: '], ['s', "'Nordwind Spedition GmbH'"], ['', ',\n'],
         ['', '  forderung: '], ['n', '462000'], ['', ',\n'],
         ['', '  raten:     '], ['n', '12'], ['', ',\n'],
         ['', '});\n\n'],
         ['f', 'einzugStarten'], ['', '(akte);']],
        [['y', '// Raten werden berechnet\n'],
         ['k', 'for '], ['', '(const r '], ['k', 'of '], ['', 'akte.raten) {\n'],
         ['', '  r.zinsen = '], ['f', 'berechne'], ['', '(r, '], ['s', "'gesetzlich'"], ['', ');\n'],
         ['', '  '], ['k', 'if '], ['', '(r.ueberfaellig) '], ['f', 'warne'], ['', '(r);\n'],
         ['', '}\n\n'],
         ['f', 'speichern'], ['', '(akte); '], ['y', '// auf einem Bildschirm']],
        [['y', '// Altdaten werden übernommen\n'],
         ['k', 'const '], ['', 'alt = '], ['k', 'await '], ['f', 'lesen'], ['', '('], ['s', "'legacy.sql'"], ['', ');\n'],
         ['k', 'const '], ['', 'ergebnis = '], ['k', 'await '], ['f', 'uebernehmen'], ['', '(alt, {\n'],
         ['', '  pruefen: '], ['k', 'true'], ['', ',\n'],
         ['', '  verlust: '], ['n', '0'], ['', ',\n'],
         ['', '});\n\n'],
         ['y', '// 1.284 Akten, keine einzige Zeile verloren']]
      ]
    };
    var bloklar = KOD[dil] || KOD.tr;

    var azaltVar = azalt;
    var b = 0;

    function yaz(blok, bitti) {
      var parcalar = blok.slice(), i = 0, j = 0, html = '';
      function adim() {
        if (i >= parcalar.length) { el.innerHTML = html; setTimeout(bitti, 2600); return; }
        var sinif = parcalar[i][0], metin = parcalar[i][1];
        j++;
        if (j > metin.length) { i++; j = 0; adim(); return; }
        var tam = '';
        for (var k = 0; k < i; k++) {
          tam += sar(parcalar[k][0], parcalar[k][1]);
        }
        tam += sar(sinif, metin.slice(0, j));
        el.innerHTML = tam + '<span class="im"></span>';
        html = tam;
        setTimeout(adim, metin[j - 1] === '\n' ? 90 : 16 + Math.random() * 22);
      }
      adim();
    }
    function sar(sinif, metin) {
      var g = metin.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return sinif ? '<span class="' + sinif + '">' + g + '</span>' : g;
    }
    function tumu(blok) {
      return blok.map(function (x) { return sar(x[0], x[1]); }).join('');
    }

    if (azaltVar) { el.innerHTML = tumu(bloklar[0]); return; }
    (function sonraki() {
      yaz(bloklar[b], function () { b = (b + 1) % bloklar.length; sonraki(); });
    })();
  }

  /* ═══ 4) Akan kod şeridi ═══ */
  function serit() {
    var kutular = document.querySelectorAll('.serit-kod .kayan');
    if (!kutular.length) return;
    var dil = (document.documentElement.lang || 'tr').slice(0, 2);
    var SERIT = {
      tr: [
        'const gelecek = <b>await</b> kur({ fikir: <b>&#39;daha iyi bir i&#351;&#39;</b>, ozen: true });',
        '<b>git</b> commit -m &quot;m&uuml;&#351;teri anlatt&#305;, biz yazd&#305;k&quot;',
        'yedek.dogrula() &rarr; <b>tamam</b> &nbsp;&middot;&nbsp; 1.284 dosya &nbsp;&middot;&nbsp; 0 kay&#305;p',
        'firewall.kural(<b>&#39;engelle&#39;</b>, kaynak: <b>&#39;*&#39;</b>, hedef: <b>&#39;musteri_verisi&#39;</b>);',
        'yayinla(<b>&#39;gokhansoftware&#39;</b>) &nbsp;&middot;&nbsp; <b>canl&#305;</b>'
      ],
      en: [
        'const future = <b>await</b> build({ idea: <b>&#39;a better business&#39;</b>, care: true });',
        '<b>git</b> commit -m &quot;the client explained, we built it&quot;',
        'backup.verify() &rarr; <b>ok</b> &nbsp;&middot;&nbsp; 1,284 files &nbsp;&middot;&nbsp; 0 lost',
        'firewall.rule(<b>&#39;deny&#39;</b>, from: <b>&#39;*&#39;</b>, to: <b>&#39;customer_data&#39;</b>);',
        'deploy(<b>&#39;gokhansoftware&#39;</b>) &nbsp;&middot;&nbsp; <b>live</b>'
      ],
      de: [
        'const zukunft = <b>await</b> bauen({ idee: <b>&#39;ein besseres Gesch&auml;ft&#39;</b>, sorgfalt: true });',
        '<b>git</b> commit -m &quot;Kunde hat erkl&auml;rt, wir haben gebaut&quot;',
        'backup.pruefen() &rarr; <b>ok</b> &nbsp;&middot;&nbsp; 1.284 Dateien &nbsp;&middot;&nbsp; 0 verloren',
        'firewall.regel(<b>&#39;sperren&#39;</b>, von: <b>&#39;*&#39;</b>, nach: <b>&#39;kundendaten&#39;</b>);',
        'deploy(<b>&#39;gokhansoftware&#39;</b>) &nbsp;&middot;&nbsp; <b>live</b>'
      ]
    };
    var parca = SERIT[dil] || SERIT.tr;
    var tek = parca.map(function (p) { return '<span>' + p + '</span>'; }).join('');
    for (var i = 0; i < kutular.length; i++) kutular[i].innerHTML = tek + tek;
  }

  function hazir() { baslat(); canlandir(); editor(); serit(); }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', hazir);
  else hazir();
})();
