/* Müşteri Operasyon Paneli — bulut sürümü (plan v3.1, F1/F2'nin sunucu gerektirmeyen kısmı).
   Müşteriler, varlıklar (cihaz, program, lisans, alan adı, SSL), işler ve bitiş takibi.
   Personel oturumu gerekir; silme yalnız yöneticide. Tarama/EDR/RMM sunucu kurulunca bağlanır. */
import { q } from './db.js';

export const DURUM_MUSTERI = ['aday', 'aktif', 'pasif'];
export const TUR_VARLIK = ['firewall', 'switch', 'ap', 'sunucu', 'bilgisayar', 'yazici', 'ups', 'program', 'lisans', 'alan_adi', 'ssl', 'diger'];
export const DURUM_IS = ['acik', 'devam', 'bekliyor', 'kapandi'];
export const ONCELIK = ['dusuk', 'orta', 'yuksek', 'kritik'];

export async function migrateOperasyon() {
  await q(`
    CREATE TABLE IF NOT EXISTS op_musteri (
      id          bigserial PRIMARY KEY,
      ad          text NOT NULL,
      durum       text NOT NULL DEFAULT 'aktif',
      sektor      text NOT NULL DEFAULT '',
      yetkili     text NOT NULL DEFAULT '',
      telefon     text NOT NULL DEFAULT '',
      email       text NOT NULL DEFAULT '',
      adres       text NOT NULL DEFAULT '',
      alan_adi    text NOT NULL DEFAULT '',
      paket       text NOT NULL DEFAULT '',
      notlar      text NOT NULL DEFAULT '',
      kaynak      text NOT NULL DEFAULT '',
      olusturuldu timestamptz NOT NULL DEFAULT now(),
      guncellendi timestamptz NOT NULL DEFAULT now()
    )`);
  await q(`
    CREATE TABLE IF NOT EXISTS op_varlik (
      id          bigserial PRIMARY KEY,
      musteri_id  bigint NOT NULL REFERENCES op_musteri(id) ON DELETE CASCADE,
      tur         text NOT NULL,
      ad          text NOT NULL,
      marka_model text NOT NULL DEFAULT '',
      adres       text NOT NULL DEFAULT '',   -- IP, alan adı ya da URL
      bitis       date,                        -- lisans, garanti, SSL, alan adı bitişi
      notlar      text NOT NULL DEFAULT '',
      olusturuldu timestamptz NOT NULL DEFAULT now()
    )`);
  await q(`
    CREATE TABLE IF NOT EXISTS op_is (
      id           bigserial PRIMARY KEY,
      musteri_id   bigint REFERENCES op_musteri(id) ON DELETE CASCADE,
      baslik       text NOT NULL,
      aciklama     text NOT NULL DEFAULT '',
      durum        text NOT NULL DEFAULT 'acik',
      oncelik      text NOT NULL DEFAULT 'orta',
      son_tarih    date,
      sure_dk      integer NOT NULL DEFAULT 0,
      faturalanacak boolean NOT NULL DEFAULT false,
      sorumlu      text NOT NULL DEFAULT '',
      olusturuldu  timestamptz NOT NULL DEFAULT now(),
      kapandi      timestamptz
    )`);
  await q(`CREATE INDEX IF NOT EXISTS op_varlik_m ON op_varlik (musteri_id)`);
  await q(`CREATE INDEX IF NOT EXISTS op_varlik_bitis ON op_varlik (bitis)`);
  await q(`CREATE INDEX IF NOT EXISTS op_is_m ON op_is (musteri_id)`);
  await q(`CREATE INDEX IF NOT EXISTS op_is_durum ON op_is (durum)`);
}

const metin = (v, n = 500) => String(v ?? '').trim().slice(0, n);
const tarih = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const secim = (v, liste, vars) => (liste.includes(v) ? v : vars);

function musteriAl(b, eski = {}) {
  const m = {
    ad: b.ad !== undefined ? metin(b.ad, 200) : eski.ad,
    durum: b.durum !== undefined ? secim(b.durum, DURUM_MUSTERI, 'aktif') : (eski.durum || 'aktif'),
  };
  for (const k of ['sektor', 'yetkili', 'telefon', 'email', 'adres', 'alan_adi', 'paket', 'kaynak']) m[k] = b[k] !== undefined ? metin(b[k], 300) : (eski[k] ?? '');
  m.notlar = b.notlar !== undefined ? metin(b.notlar, 5000) : (eski.notlar ?? '');
  return m;
}

export function mountOperasyon(app, { requireAuth, requireAdmin, audit, actorOf }) {
  const r = (yol) => '/api/op' + yol;
  const kaydet = (req, action, detail) => audit({ ...actorOf(req), action, detail, ok: true });

  /* kokpit: müşteriler + sayılar + yaklaşan bitişler + bugünün işleri */
  app.get(r('/kokpit'), requireAuth, async (req, res) => {
    const { rows: musteriler } = await q(`
      SELECT m.*,
        (SELECT count(*)::int FROM op_is i WHERE i.musteri_id=m.id AND i.durum<>'kapandi') AS acik_is,
        (SELECT count(*)::int FROM op_is i WHERE i.musteri_id=m.id AND i.durum<>'kapandi' AND i.son_tarih < current_date) AS geciken_is,
        (SELECT count(*)::int FROM op_is i WHERE i.musteri_id=m.id AND i.durum<>'kapandi' AND i.oncelik IN ('yuksek','kritik')) AS onemli_is,
        (SELECT count(*)::int FROM op_varlik v WHERE v.musteri_id=m.id) AS varlik,
        (SELECT count(*)::int FROM op_varlik v WHERE v.musteri_id=m.id AND v.bitis < current_date) AS biten,
        (SELECT count(*)::int FROM op_varlik v WHERE v.musteri_id=m.id AND v.bitis BETWEEN current_date AND current_date + 30) AS yaklasan,
        (SELECT min(v.bitis) FROM op_varlik v WHERE v.musteri_id=m.id AND v.bitis >= current_date) AS ilk_bitis
      FROM op_musteri m ORDER BY (m.durum='pasif'), m.ad`);
    const { rows: bitisler } = await q(`
      SELECT v.*, m.ad AS musteri FROM op_varlik v JOIN op_musteri m ON m.id=v.musteri_id
       WHERE v.bitis IS NOT NULL AND v.bitis <= current_date + 30 ORDER BY v.bitis LIMIT 50`);
    const { rows: bugun } = await q(`
      SELECT i.*, m.ad AS musteri FROM op_is i LEFT JOIN op_musteri m ON m.id=i.musteri_id
       WHERE i.durum<>'kapandi' AND (i.son_tarih <= current_date OR i.oncelik='kritik')
       ORDER BY i.son_tarih NULLS LAST, i.id LIMIT 50`);
    let kampanya = { yeni: 0, cikar: 0, geri: 0, bagli: false };
    try {
      const { rows } = await q(`SELECT
          count(*) FILTER (WHERE tur='yanit' AND NOT cikar AND NOT islendi)::int yeni,
          count(*) FILTER (WHERE tur='yanit' AND cikar AND NOT islendi)::int cikar,
          count(*) FILTER (WHERE tur='geri_donen' AND NOT islendi)::int geri FROM kampanya_posta`);
      const { rows: a } = await q(`SELECT 1 FROM ayarlar WHERE anahtar='imap_pass'`);
      kampanya = { ...rows[0], bagli: !!a[0] || !!process.env.IMAP_PASS };
    } catch {}
    res.json({ musteriler, bitisler, bugun, kampanya });
  });

  /* müşteriler */
  app.get(r('/musteri/:id'), requireAuth, async (req, res) => {
    const { rows } = await q('SELECT * FROM op_musteri WHERE id=$1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Müşteri bulunamadı.' });
    const { rows: varliklar } = await q('SELECT * FROM op_varlik WHERE musteri_id=$1 ORDER BY tur, ad', [req.params.id]);
    const { rows: isler } = await q(
      `SELECT * FROM op_is WHERE musteri_id=$1 ORDER BY (durum='kapandi'), son_tarih NULLS LAST, id DESC LIMIT 300`, [req.params.id]);
    let posta = [];
    const m = rows[0];
    const alan = (m.alan_adi || (m.email.split('@')[1] || '')).toLowerCase();
    if (m.email || alan) {
      try {
        ({ rows: posta } = await q(
          `SELECT id, tarih, kimden, konu, tur, ozet, cikar FROM kampanya_posta
            WHERE lower(kimden)=lower($1) OR lower(ilgili)=lower($1) OR ($2<>'' AND (kimden LIKE '%@'||$2 OR ilgili LIKE '%@'||$2))
            ORDER BY tarih DESC LIMIT 20`, [m.email, alan]));
      } catch {}
    }
    res.json({ musteri: m, varliklar, isler, posta });
  });

  app.post(r('/musteri'), requireAuth, async (req, res) => {
    const m = musteriAl(req.body || {});
    if (!m.ad) return res.status(400).json({ error: 'Firma adı gerekli.' });
    const { rows } = await q(
      `INSERT INTO op_musteri (ad,durum,sektor,yetkili,telefon,email,adres,alan_adi,paket,notlar,kaynak)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [m.ad, m.durum, m.sektor, m.yetkili, m.telefon, m.email, m.adres, m.alan_adi, m.paket, m.notlar, m.kaynak]);
    await kaydet(req, 'op.musteri.ekle', m.ad);
    res.json({ musteri: rows[0] });
  });

  app.patch(r('/musteri/:id'), requireAuth, async (req, res) => {
    const { rows: e } = await q('SELECT * FROM op_musteri WHERE id=$1', [req.params.id]);
    if (!e[0]) return res.status(404).json({ error: 'Müşteri bulunamadı.' });
    const m = musteriAl(req.body || {}, e[0]);
    if (!m.ad) return res.status(400).json({ error: 'Firma adı gerekli.' });
    const { rows } = await q(
      `UPDATE op_musteri SET ad=$1,durum=$2,sektor=$3,yetkili=$4,telefon=$5,email=$6,adres=$7,alan_adi=$8,paket=$9,notlar=$10,kaynak=$11,guncellendi=now()
        WHERE id=$12 RETURNING *`,
      [m.ad, m.durum, m.sektor, m.yetkili, m.telefon, m.email, m.adres, m.alan_adi, m.paket, m.notlar, m.kaynak, req.params.id]);
    await kaydet(req, 'op.musteri.guncelle', m.ad);
    res.json({ musteri: rows[0] });
  });

  app.delete(r('/musteri/:id'), requireAuth, requireAdmin, async (req, res) => {
    const { rows } = await q('DELETE FROM op_musteri WHERE id=$1 RETURNING ad', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Müşteri bulunamadı.' });
    await kaydet(req, 'op.musteri.sil', rows[0].ad);
    res.json({ ok: true });
  });

  /* varlıklar */
  app.post(r('/varlik'), requireAuth, async (req, res) => {
    const b = req.body || {};
    const ad = metin(b.ad, 200);
    if (!ad || !b.musteri_id) return res.status(400).json({ error: 'Müşteri ve ad gerekli.' });
    const { rows } = await q(
      `INSERT INTO op_varlik (musteri_id,tur,ad,marka_model,adres,bitis,notlar) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [b.musteri_id, secim(b.tur, TUR_VARLIK, 'diger'), ad, metin(b.marka_model, 200), metin(b.adres, 300), tarih(b.bitis), metin(b.notlar, 2000)]);
    await kaydet(req, 'op.varlik.ekle', ad);
    res.json({ varlik: rows[0] });
  });

  app.patch(r('/varlik/:id'), requireAuth, async (req, res) => {
    const { rows: e } = await q('SELECT * FROM op_varlik WHERE id=$1', [req.params.id]);
    if (!e[0]) return res.status(404).json({ error: 'Kayıt bulunamadı.' });
    const b = req.body || {}, v = e[0];
    const { rows } = await q(
      `UPDATE op_varlik SET tur=$1,ad=$2,marka_model=$3,adres=$4,bitis=$5,notlar=$6 WHERE id=$7 RETURNING *`,
      [b.tur !== undefined ? secim(b.tur, TUR_VARLIK, 'diger') : v.tur, b.ad !== undefined ? (metin(b.ad, 200) || v.ad) : v.ad,
       b.marka_model !== undefined ? metin(b.marka_model, 200) : v.marka_model, b.adres !== undefined ? metin(b.adres, 300) : v.adres,
       b.bitis !== undefined ? tarih(b.bitis) : v.bitis, b.notlar !== undefined ? metin(b.notlar, 2000) : v.notlar, v.id]);
    res.json({ varlik: rows[0] });
  });

  app.delete(r('/varlik/:id'), requireAuth, async (req, res) => {
    const { rows } = await q('DELETE FROM op_varlik WHERE id=$1 RETURNING ad', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Kayıt bulunamadı.' });
    await kaydet(req, 'op.varlik.sil', rows[0].ad);
    res.json({ ok: true });
  });

  /* işler */
  app.get(r('/isler'), requireAuth, async (req, res) => {
    const hepsi = req.query.hepsi === '1', benim = req.query.benim === '1';
    const kosul = [];
    if (!hepsi) kosul.push("i.durum<>'kapandi'");
    if (benim) kosul.push('i.sorumlu = $1');
    const { rows } = await q(
      `SELECT i.*, m.ad AS musteri FROM op_is i LEFT JOIN op_musteri m ON m.id=i.musteri_id
        ${kosul.length ? 'WHERE ' + kosul.join(' AND ') : ''}
        ORDER BY (i.durum='kapandi'), CASE i.oncelik WHEN 'kritik' THEN 0 WHEN 'yuksek' THEN 1 WHEN 'orta' THEN 2 ELSE 3 END,
                 i.son_tarih NULLS LAST, i.id DESC LIMIT 500`, benim ? [req.user.username] : []);
    res.json({ isler: rows });
  });

  app.post(r('/is'), requireAuth, async (req, res) => {
    const b = req.body || {};
    const baslik = metin(b.baslik, 300);
    if (!baslik) return res.status(400).json({ error: 'İş başlığı gerekli.' });
    const { rows } = await q(
      `INSERT INTO op_is (musteri_id,baslik,aciklama,durum,oncelik,son_tarih,sure_dk,faturalanacak,sorumlu)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [b.musteri_id || null, baslik, metin(b.aciklama, 5000), secim(b.durum, DURUM_IS, 'acik'), secim(b.oncelik, ONCELIK, 'orta'),
       tarih(b.son_tarih), Math.max(0, Math.min(100000, Number(b.sure_dk) || 0)), !!b.faturalanacak, metin(b.sorumlu || req.user.username, 100)]);
    await kaydet(req, 'op.is.ekle', baslik);
    res.json({ is: rows[0] });
  });

  app.patch(r('/is/:id'), requireAuth, async (req, res) => {
    const { rows: e } = await q('SELECT * FROM op_is WHERE id=$1', [req.params.id]);
    if (!e[0]) return res.status(404).json({ error: 'İş bulunamadı.' });
    const b = req.body || {}, i = e[0];
    const durum = b.durum !== undefined ? secim(b.durum, DURUM_IS, i.durum) : i.durum;
    const { rows } = await q(
      `UPDATE op_is SET baslik=$1,aciklama=$2,durum=$3,oncelik=$4,son_tarih=$5,sure_dk=$6,faturalanacak=$7,sorumlu=$8,
              kapandi = CASE WHEN $3='kapandi' AND kapandi IS NULL THEN now() WHEN $3<>'kapandi' THEN NULL ELSE kapandi END
        WHERE id=$9 RETURNING *`,
      [b.baslik !== undefined ? (metin(b.baslik, 300) || i.baslik) : i.baslik, b.aciklama !== undefined ? metin(b.aciklama, 5000) : i.aciklama,
       durum, b.oncelik !== undefined ? secim(b.oncelik, ONCELIK, i.oncelik) : i.oncelik,
       b.son_tarih !== undefined ? tarih(b.son_tarih) : i.son_tarih,
       b.sure_dk !== undefined ? Math.max(0, Math.min(100000, Number(b.sure_dk) || 0)) : i.sure_dk,
       b.faturalanacak !== undefined ? !!b.faturalanacak : i.faturalanacak, b.sorumlu !== undefined ? metin(b.sorumlu, 100) : i.sorumlu, i.id]);
    if (durum !== i.durum) await kaydet(req, 'op.is.durum', `${i.baslik} → ${durum}`);
    res.json({ is: rows[0] });
  });

  app.delete(r('/is/:id'), requireAuth, requireAdmin, async (req, res) => {
    const { rows } = await q('DELETE FROM op_is WHERE id=$1 RETURNING baslik', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'İş bulunamadı.' });
    await kaydet(req, 'op.is.sil', rows[0].baslik);
    res.json({ ok: true });
  });

  /* personel: işe atanabilecek kullanıcılar (yalnız ad ve kullanıcı adı) */
  app.get(r('/personel'), requireAuth, async (req, res) => {
    const { rows } = await q(`SELECT username, display_name FROM users WHERE disabled=false ORDER BY display_name, username`);
    res.json({ personel: rows, ben: req.user.username, yonetici: req.user.role === 'admin' });
  });

  /* OVERWATCH adresi (VPN içindeki iç adres); düğme bunu açar */
  app.get(r('/ayar'), requireAuth, async (req, res) => {
    const { rows } = await q(`SELECT deger FROM ayarlar WHERE anahtar='overwatch_url'`);
    res.json({ overwatch_url: rows[0]?.deger || '' });
  });
  app.post(r('/ayar'), requireAuth, requireAdmin, async (req, res) => {
    const url = metin(req.body?.overwatch_url, 300);
    if (url && !/^https?:\/\/[^\s"'<>]+$/i.test(url)) return res.status(400).json({ error: 'Adres http:// ya da https:// ile başlamalı.' });
    await q(`INSERT INTO ayarlar (anahtar, deger) VALUES ('overwatch_url',$1)
             ON CONFLICT (anahtar) DO UPDATE SET deger=EXCLUDED.deger, guncellendi=now()`, [url]);
    await kaydet(req, 'op.ayar', 'overwatch_url');
    res.json({ overwatch_url: url });
  });

  /* kampanya yanıtları (Gokhan AI kutu takibinden) → aday müşteri */
  app.get(r('/kampanya'), requireAuth, async (req, res) => {
    try {
      const { rows } = await q(`SELECT id, tarih, kimden, kimden_ad, konu, tur, ilgili, neden, cikar, ozet, islendi
        FROM kampanya_posta WHERE tur IN ('yanit','geri_donen') ORDER BY coalesce(tarih, eklendi) DESC LIMIT 300`);
      res.json({ posta: rows });
    } catch { res.json({ posta: [] }); }
  });

  app.post(r('/kampanya/:id/aday'), requireAuth, async (req, res) => {
    const { rows: p } = await q('SELECT * FROM kampanya_posta WHERE id=$1', [req.params.id]);
    if (!p[0]) return res.status(404).json({ error: 'İleti bulunamadı.' });
    const e = p[0];
    const alan = (e.kimden.split('@')[1] || '').toLowerCase();
    const { rows: var_ } = await q('SELECT * FROM op_musteri WHERE lower(email)=lower($1) LIMIT 1', [e.kimden]);
    let m = var_[0];
    if (!m) {
      const ad = metin(String(e.konu || '').replace(/^\s*((re|ynt|aw|fw|fwd)\s*:\s*|\[external\]\s*)+/i, '').split(':')[0], 200) || e.kimden_ad || e.kimden;
      ({ rows: [m] } = await q(
        `INSERT INTO op_musteri (ad,durum,yetkili,email,alan_adi,notlar,kaynak) VALUES ($1,'aday',$2,$3,$4,$5,'kampanya') RETURNING *`,
        [ad, metin(e.kimden_ad, 200), e.kimden, /gmail|hotmail|outlook|yandex|icloud|yahoo/.test(alan) ? '' : alan,
         `Kampanya yanıtı (${e.tarih ? new Date(e.tarih).toLocaleDateString('tr-TR') : ''}):\n${metin(e.ozet, 1500)}`]));
      await kaydet(req, 'op.musteri.aday', ad);
    }
    await q('UPDATE kampanya_posta SET islendi=true WHERE id=$1', [e.id]);
    res.json({ musteri: m });
  });
}
