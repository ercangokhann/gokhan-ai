/* Tanıtım kampanyası posta kutusu takibi.
   info@gokhansoftware.com (Turhost) kutusunu IMAP ile okur; firmalardan gelen
   yanıtları ve geri dönen (iletilemeyen) e-postaları veritabanına yazar.
   - Yönetim paneli  → /api/yonetim/kampanya  (personel, yönetici)
   - Zamanlanmış görev → GET /api/kampanya/posta  (Authorization: Bearer KAMPANYA_TOKEN)
   Kutu şifresi panelden bir kez girilir, AES-256-GCM ile şifrelenip saklanır.
   İletiler okunmuş olarak işaretlenmez, silinmez, taşınmaz (yalnız okuma).        */
import crypto from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { q } from './db.js';

const VARSAYILAN_HOST = process.env.IMAP_HOST || 'srvm05.trwww.com';
const VARSAYILAN_KULLANICI = process.env.IMAP_USER || 'info@gokhansoftware.com';
const ARALIK_DK = Number(process.env.KAMPANYA_ARALIK_DK || 10);
const TUR_BASINA = 400; // bir çalışmada en fazla bu kadar ileti işlenir

export async function migrateKampanya() {
  await q(`
    CREATE TABLE IF NOT EXISTS ayarlar (
      anahtar     text PRIMARY KEY,
      deger       text NOT NULL,
      guncellendi timestamptz NOT NULL DEFAULT now()
    )`);
  await q(`
    CREATE TABLE IF NOT EXISTS kampanya_posta (
      id          bigserial PRIMARY KEY,
      klasor      text NOT NULL,
      uid         bigint NOT NULL,
      message_id  text,
      tarih       timestamptz,
      kimden      text NOT NULL DEFAULT '',
      kimden_ad   text NOT NULL DEFAULT '',
      konu        text NOT NULL DEFAULT '',
      tur         text NOT NULL,           -- yanit | geri_donen | otomatik | diger
      ilgili      text NOT NULL DEFAULT '', -- yanıtta gönderen, geri dönende iletilemeyen adres
      neden       text NOT NULL DEFAULT '', -- geri dönme nedeni (Diagnostic-Code vb.)
      cikar       boolean NOT NULL DEFAULT false, -- "listeden çıkar / ilgilenmiyoruz" geçiyor
      ozet        text NOT NULL DEFAULT '',
      islendi     boolean NOT NULL DEFAULT false,
      eklendi     timestamptz NOT NULL DEFAULT now(),
      UNIQUE (klasor, uid, message_id)
    )`);
  await q(`CREATE INDEX IF NOT EXISTS kampanya_posta_tarih ON kampanya_posta (tarih DESC)`);
  await q(`CREATE INDEX IF NOT EXISTS kampanya_posta_eklendi ON kampanya_posta (eklendi DESC)`);
}

/* ── ayarlar ve şifreleme ── */
const anahtar = () => crypto.createHash('sha256')
  .update(process.env.MAIL_KEY || ('kampanya:' + (process.env.DATABASE_URL || ''))).digest();

function sifrele(metin) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', anahtar(), iv);
  const v = Buffer.concat([c.update(metin, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), v].map((b) => b.toString('base64')).join('.');
}
function coz(paket) {
  const [iv, tag, v] = String(paket).split('.').map((s) => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', anahtar(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(v), d.final()]).toString('utf8');
}

async function ayarOku(k) {
  const { rows } = await q('SELECT deger FROM ayarlar WHERE anahtar=$1', [k]);
  return rows[0]?.deger ?? null;
}
async function ayarYaz(k, v) {
  await q(`INSERT INTO ayarlar (anahtar, deger) VALUES ($1,$2)
           ON CONFLICT (anahtar) DO UPDATE SET deger=EXCLUDED.deger, guncellendi=now()`, [k, String(v)]);
}

async function kimlik() {
  const sifreli = await ayarOku('imap_pass');
  const pass = process.env.IMAP_PASS || (sifreli ? (() => { try { return coz(sifreli); } catch { return null; } })() : null);
  if (!pass) return null;
  return {
    host: (await ayarOku('imap_host')) || VARSAYILAN_HOST,
    user: (await ayarOku('imap_user')) || VARSAYILAN_KULLANICI,
    pass
  };
}

/* ── sınıflandırma ── */
const BIZ = /@gokhansoftware\.com$/i;
const EPOSTA = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** Yanıtın yeni yazılan kısmı: alıntı başlamadan önceki satırlar. */
export function yeniKisim(metin) {
  const satirlar = String(metin || '').replace(/\r/g, '').split('\n');
  const kes = [
    /^\s*>/, /^\s*-{2,}\s*(original message|orijinal ileti|özgün ileti|forwarded message)/i,
    /^\s*(from|gönderen|kimden|von|de)\s*:/i, /^\s*on .+ wrote:\s*$/i, /tarihinde .*yazdı:?\s*$/i,
    /^\s*_{5,}\s*$/, /^\s*sent from my /i
  ];
  const out = [];
  for (const s of satirlar) {
    if (kes.some((r) => r.test(s))) break;
    out.push(s);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const CIKAR = /listeden\s*[çc][ıi]kar|listeden\s*[çc][ıi]kar[ıi]n|ilgilenmiyor|istemiyoruz|g[öo]ndermeyin|unsubscribe|abonelikten/i;

export function siniflandir(m, ham) {
  const from = (m.from?.value?.[0]?.address || '').toLowerCase();
  const fromAd = m.from?.value?.[0]?.name || '';
  const konu = m.subject || '';
  const tip = String(m.headers?.get('content-type')?.value || '').toLowerCase();
  const rapor = /multipart\/report/.test(tip) || /report-type=delivery-status/i.test(ham.slice(0, 4000));
  const geriDonen = rapor
    || /mailer-daemon|postmaster|mail delivery|maildelivery/i.test(from + ' ' + fromAd)
    || /undeliver|delivery status notification|delivery has failed|failure notice|returned mail|could not be delivered|teslim edilemedi|iletilemedi|iletilemeyen|g[öo]nderilemedi|mail delivery failed|delivery failure|nondeliverable/i.test(konu);

  if (geriDonen) {
    let adres = '';
    const r1 = ham.match(/^(?:Final|Original)-Recipient:\s*rfc822;\s*<?([^\s>;]+)>?/im);
    const r2 = ham.match(/^X-Failed-Recipients:\s*([^\s,]+)/im);
    if (r1) adres = r1[1];
    else if (r2) adres = r2[1];
    else {
      const metin = (m.text || '').slice(0, 6000);
      adres = (metin.match(EPOSTA) || []).find((a) => !BIZ.test(a) && !/mailer-daemon|postmaster/i.test(a)) || '';
    }
    const n = ham.match(/^Diagnostic-Code:\s*(.+(?:\n[ \t].+)*)/im) || ham.match(/^Status:\s*(.+)/im);
    let neden = n ? n[1].replace(/\s+/g, ' ').trim() : '';
    if (!neden) neden = (m.text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    return { tur: 'geri_donen', ilgili: adres.toLowerCase().replace(/[.>]+$/, ''), neden: neden.slice(0, 500), cikar: false,
             ozet: (m.text || '').replace(/\s+\n/g, '\n').trim().slice(0, 1200) };
  }

  const yeni = yeniKisim(m.text || '');
  const oto = /auto-replied|auto-generated/i.test(String(m.headers?.get('auto-submitted') || ''))
    || /otomatik yan[ıi]t|out of office|automatic reply|autoreply|auto reply|abwesenheit|izindeyim|ofis d[ıi]ş[ıi]/i.test(konu);
  const yanit = /^\s*(re|ynt|yan[ıi]t|aw|antw|sv|r)\s*:/i.test(konu) || !!m.inReplyTo || /^\s*(\[external\]\s*)?re:/i.test(konu);
  return {
    tur: oto ? 'otomatik' : (yanit ? 'yanit' : 'diger'),
    ilgili: from, neden: '', cikar: !oto && CIKAR.test(yeni), ozet: yeni.slice(0, 1500)
  };
}

/* ── tarama ── */
let calisiyor = false;
export async function tara({ sebep = 'zamanlayıcı' } = {}) {
  if (calisiyor) return { ok: false, hata: 'Zaten çalışıyor.' };
  const k = await kimlik();
  if (!k) return { ok: false, hata: 'Posta kutusu şifresi girilmemiş.' };
  calisiyor = true;
  const istemci = new ImapFlow({
    host: k.host, port: 993, secure: true, auth: { user: k.user, pass: k.pass },
    logger: false, socketTimeout: 60000
  });
  let yeni = 0;
  try {
    await istemci.connect();
    const liste = await istemci.list();
    const klasorler = liste.filter((f) => f.path === 'INBOX' || f.specialUse === '\\Junk'
      || /^(INBOX\.)?(junk|spam|istenmeyen)/i.test(f.path)).map((f) => f.path);
    for (const klasor of klasorler) {
      const kilit = await istemci.getMailboxLock(klasor);
      try {
        const kutu = istemci.mailbox;
        const anahtarUid = `imap_uid:${klasor}`, anahtarGecerli = `imap_uidvalidity:${klasor}`;
        const gecerli = String(kutu.uidValidity);
        let son = Number(await ayarOku(anahtarUid) || 0);
        if ((await ayarOku(anahtarGecerli)) !== gecerli) son = 0;
        if (!kutu.exists) { await ayarYaz(anahtarGecerli, gecerli); continue; }
        let enBuyuk = son, sayac = 0;
        for await (const msg of istemci.fetch(`${son + 1}:*`, { uid: true, source: true, internalDate: true }, { uid: true })) {
          if (msg.uid <= son) continue;
          if (sayac++ >= TUR_BASINA) break;
          try {
            const ham = msg.source.toString('utf8');
            const m = await simpleParser(msg.source, { skipImageLinks: true, skipTextToHtml: true });
            const from = (m.from?.value?.[0]?.address || '').toLowerCase();
            if (!BIZ.test(from) || /mailer-daemon|postmaster/i.test(from)) {
              const s = siniflandir(m, ham);
              const r = await q(
                `INSERT INTO kampanya_posta (klasor, uid, message_id, tarih, kimden, kimden_ad, konu, tur, ilgili, neden, cikar, ozet)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
                [klasor, msg.uid, m.messageId || null, m.date || msg.internalDate || null, from,
                 (m.from?.value?.[0]?.name || '').slice(0, 200), (m.subject || '').slice(0, 500),
                 s.tur, s.ilgili, s.neden, s.cikar, s.ozet]);
              yeni += r.rowCount;
            }
          } catch (e) {
            console.error('[kampanya] ileti çözümlenemedi', klasor, msg.uid, e?.message || e);
          }
          if (msg.uid > enBuyuk) enBuyuk = msg.uid;
        }
        await ayarYaz(anahtarUid, enBuyuk);
        await ayarYaz(anahtarGecerli, gecerli);
      } finally {
        kilit.release();
      }
    }
    await ayarYaz('kampanya_son_kontrol', new Date().toISOString());
    await ayarYaz('kampanya_son_hata', '');
    if (yeni) console.log(`[kampanya] ${yeni} yeni ileti (${sebep})`);
    return { ok: true, yeni };
  } catch (e) {
    const hata = (e?.responseText || e?.message || String(e)).slice(0, 300);
    console.error('[kampanya] tarama hatası:', hata);
    await ayarYaz('kampanya_son_hata', new Date().toISOString() + ' · ' + hata).catch(() => {});
    return { ok: false, hata };
  } finally {
    calisiyor = false;
    try { await istemci.logout(); } catch {}
  }
}

async function durum() {
  const k = await kimlik();
  return {
    host: (await ayarOku('imap_host')) || VARSAYILAN_HOST,
    kullanici: (await ayarOku('imap_user')) || VARSAYILAN_KULLANICI,
    sifreVar: !!k,
    sonKontrol: await ayarOku('kampanya_son_kontrol'),
    sonHata: (await ayarOku('kampanya_son_hata')) || ''
  };
}

const TURLER = ['yanit', 'geri_donen', 'otomatik', 'diger'];

function tokenGecerli(req) {
  const beklenen = process.env.KAMPANYA_TOKEN || '';
  const gelen = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (beklenen.length < 24 || !gelen) return false;
  const a = Buffer.from(gelen), b = Buffer.from(beklenen);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Zamanlanmış görev için salt okunur uç — CSRF korumasından önce bağlanır. */
export function mountKampanyaApi(app) {
  app.get('/api/kampanya/posta', async (req, res) => {
    if (!tokenGecerli(req)) return res.status(401).json({ error: 'Yetkisiz.' });
    let tarama = null;
    if (req.query.yenile === '1') tarama = await tara({ sebep: 'api' });
    const params = [];
    const where = [];
    if (req.query.since) { params.push(new Date(String(req.query.since))); where.push(`coalesce(tarih, eklendi) >= $${params.length}`); }
    if (TURLER.includes(req.query.tur)) { params.push(req.query.tur); where.push(`tur = $${params.length}`); }
    const limit = Math.min(Number(req.query.limit) || 500, 2000);
    const { rows } = await q(
      `SELECT id, tarih, kimden, kimden_ad, konu, tur, ilgili, neden, cikar, ozet, islendi
         FROM kampanya_posta ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY coalesce(tarih, eklendi) DESC LIMIT ${limit}`, params);
    res.json({ durum: await durum(), tarama, posta: rows });
  });
}

export function mountKampanyaPanel(app, { requireAuth, requireAdmin, audit, actorOf }) {
  app.get('/api/yonetim/kampanya', requireAuth, requireAdmin, async (req, res) => {
    const tur = TURLER.includes(req.query.tur) ? req.query.tur : null;
    const { rows } = await q(
      `SELECT * FROM kampanya_posta ${tur ? 'WHERE tur=$1' : ''} ORDER BY coalesce(tarih, eklendi) DESC LIMIT 500`,
      tur ? [tur] : []);
    const { rows: say } = await q(`SELECT tur, count(*)::int n FROM kampanya_posta GROUP BY tur`);
    res.json({ durum: await durum(), posta: rows, sayilar: Object.fromEntries(say.map((r) => [r.tur, r.n])) });
  });

  app.post('/api/yonetim/kampanya/ayar', requireAuth, requireAdmin, async (req, res) => {
    const user = String(req.body?.kullanici || VARSAYILAN_KULLANICI).trim().toLowerCase().slice(0, 200);
    const host = String(req.body?.host || VARSAYILAN_HOST).trim().slice(0, 200);
    const pass = String(req.body?.sifre || '');
    if (!pass) return res.status(400).json({ error: 'Şifre gerekli.' });
    const deneme = new ImapFlow({ host, port: 993, secure: true, auth: { user, pass }, logger: false, socketTimeout: 30000 });
    try {
      await deneme.connect();
      await deneme.logout();
    } catch (e) {
      await audit({ ...actorOf(req), action: 'kampanya.ayar.fail', detail: user, ok: false });
      return res.status(400).json({ error: 'Posta kutusuna bağlanılamadı: ' + (e?.responseText || e?.message || 'bilinmeyen hata') });
    }
    await ayarYaz('imap_user', user);
    await ayarYaz('imap_host', host);
    await ayarYaz('imap_pass', sifrele(pass));
    await audit({ ...actorOf(req), action: 'kampanya.ayar', detail: user + ' @ ' + host, ok: true });
    tara({ sebep: 'ayar' }).catch(() => {});
    res.json({ ok: true });
  });

  app.post('/api/yonetim/kampanya/tara', requireAuth, requireAdmin, async (req, res) => {
    res.json(await tara({ sebep: 'panel' }));
  });

  app.patch('/api/yonetim/kampanya/:id', requireAuth, requireAdmin, async (req, res) => {
    const { rows } = await q('UPDATE kampanya_posta SET islendi=$1 WHERE id=$2 RETURNING id, islendi',
      [!!req.body?.islendi, req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Kayıt bulunamadı.' });
    res.json(rows[0]);
  });
}

/** Açılışta ve her ARALIK_DK dakikada bir tarar (şifre girilmişse). */
export function kampanyaZamanlayici() {
  setTimeout(() => tara({ sebep: 'açılış' }).catch(() => {}), 20000);
  setInterval(() => tara().catch(() => {}), ARALIK_DK * 60 * 1000);
}
