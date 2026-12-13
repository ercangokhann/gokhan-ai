/* gokhansoftware.com — animasyonlar: başlık, sayaçlar, akan marka bandı, kart ikonları.
   "Hareketi azalt" tercihi açıksa hiçbir şey yapılmaz; sayfa olduğu gibi görünür. */
(function () {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  /* ═══ 1) Hero başlığı kelime kelime ═══ */
  function baslik() {
    var sol = document.querySelector('.hero-sol');
    var h1 = sol && sol.querySelector('h1');
    if (!h1 || h1.dataset.gs) return;
    h1.dataset.gs = '1';
    var i = 0;
    (function bol(el) {
      Array.prototype.slice.call(el.childNodes).forEach(function (n) {
        if (n.nodeType === 3) {
          var parca = n.textContent.split(/(\s+)/);
          var frag = document.createDocumentFragment();
          parca.forEach(function (p) {
            if (!p) return;
            if (/^\s+$/.test(p)) { frag.appendChild(document.createTextNode(p)); return; }
            var s = document.createElement('span');
            s.className = 'gs-kelime'; s.style.setProperty('--i', i++); s.textContent = p;
            frag.appendChild(s);
          });
          el.replaceChild(frag, n);
        } else if (n.nodeType === 1) { bol(n); }
      });
    })(h1);
    var sonra = 0.12 + i * 0.07 + 0.35, k = 0;
    Array.prototype.forEach.call(sol.children, function (c) {
      if (c === h1) return;
      var once = c.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING;
      c.classList.add('gs-h1-sonra');
      c.style.setProperty('--d', (once ? 0 : sonra + (k++) * 0.12).toFixed(2) + 's');
    });
    var sag = document.querySelector('.hero-sag');
    if (sag) { sag.classList.add('gs-h1-sonra'); sag.style.setProperty('--d', '.35s'); }
  }

  /* ═══ 2) Sayaçlar ═══ */
  function sayaclar() {
    var kutular = document.querySelectorAll('.rakam');
    if (!kutular.length || !('IntersectionObserver' in window)) return;
    var goz = new IntersectionObserver(function (g) {
      g.forEach(function (e) {
        if (!e.isIntersecting) return;
        goz.unobserve(e.target);
        e.target.classList.remove('gs-bekle');
        e.target.querySelectorAll('b').forEach(say);
      });
    }, { threshold: 0.35 });
    kutular.forEach(function (k) {
      k.classList.add('gs-bekle');
      k.querySelectorAll('b').forEach(function (b) {
        var m = b.textContent.match(/^(\D*?)(\d+)(.*)$/);
        if (!m) return;
        b.dataset.gsOn = m[1]; b.dataset.gsSon = m[3]; b.dataset.gsHedef = m[2];
        b.style.minWidth = b.offsetWidth ? b.offsetWidth + 'px' : '';
        b.textContent = m[1] + '0' + m[3];
      });
      goz.observe(k);
    });
  }
  function say(b) {
    if (!b.dataset.gsHedef) return;
    var hedef = +b.dataset.gsHedef, sure = hedef > 20 ? 1600 : 1100, bas = performance.now();
    (function adim(t) {
      var x = Math.min(1, (t - bas) / sure), e = 1 - Math.pow(1 - x, 3);
      b.textContent = b.dataset.gsOn + Math.round(hedef * e) + b.dataset.gsSon;
      if (x < 1) requestAnimationFrame(adim);
    })(bas);
  }

  /* ═══ 3) Akan marka bandı ═══ */
  function serit() {
    document.querySelectorAll('.p-serit').forEach(function (s) {
      if (s.classList.contains('gs-kayar')) return;
      var ogeler = Array.prototype.slice.call(s.children);
      if (ogeler.length < 3) return;
      var ic = document.createElement('div'); ic.className = 'gs-kayan';
      ogeler.forEach(function (o) { ic.appendChild(o); });
      s.appendChild(ic); s.classList.add('gs-kayar');
      // bir set, bandın genişliğini doldurana kadar tekrarlanır; sonra tamamı ikiye katlanır
      var setW = ic.scrollWidth, genis = s.clientWidth || 1000, tekrar = Math.max(1, Math.ceil(genis / Math.max(setW, 1)));
      for (var r = 1; r < tekrar; r++) ogeler.forEach(function (o) { ic.appendChild(kopya(o)); });
      Array.prototype.slice.call(ic.children).forEach(function (o) { ic.appendChild(kopya(o)); });
      ic.style.setProperty('--sure', Math.round(ic.scrollWidth / 2 / 38) + 's');
    });
  }
  function kopya(o) { var c = o.cloneNode(true); c.setAttribute('aria-hidden', 'true'); return c; }

  /* ═══ 4) Kart ikonları üzerine gelince kendini çizer ═══ */
  function ikonlar() {
    document.querySelectorAll('.card .ic svg').forEach(function (svg) {
      svg.querySelectorAll('path, circle, rect, ellipse, line, polyline, polygon').forEach(function (p) {
        if (p.getAttribute('stroke') === 'none') return;
        p.setAttribute('pathLength', '1');
        p.classList.add('gs-cizgi');
      });
    });
  }

  function basla() { baslik(); sayaclar(); serit(); ikonlar(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', basla);
  else basla();
})();
