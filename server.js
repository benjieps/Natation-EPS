// Natation EPS — serveur Railway (Node + PostgreSQL)
// Variables : DATABASE_URL, ADMIN_CODE, ACCESS_CODE (facultatif : crée le 1er établissement), PORT
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const PORT = process.env.PORT || 8080;
const ADMIN = (process.env.ADMIN_CODE || '').trim();
const FIRST = (process.env.ACCESS_CODE || '').trim();
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: /railway\.internal|localhost|\/tmp/.test(process.env.DATABASE_URL || '') ? false : (process.env.DATABASE_URL ? { rejectUnauthorized: false } : false),
});
const q = (text, params = []) => pool.query(text, params).then(r => r.rows);
const hash = c => crypto.createHash('sha256').update('natation-eps|' + String(c).trim()).digest('hex');
const ms = x => Number(x) || 0;

async function init() {
  await q(`CREATE TABLE IF NOT EXISTS nat_etabs (id TEXT PRIMARY KEY, nom TEXT NOT NULL, code_hash TEXT UNIQUE NOT NULL, calendrier TEXT NOT NULL DEFAULT 'nc', created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await q(`CREATE TABLE IF NOT EXISTS nat_eleves (id TEXT PRIMARY KEY, etab TEXT NOT NULL, annee TEXT NOT NULL, classe TEXT NOT NULL, nom TEXT NOT NULL, prenom TEXT NOT NULL DEFAULT '', sexe TEXT NOT NULL DEFAULT '', data JSONB NOT NULL DEFAULT '{}'::jsonb, deleted BOOLEAN NOT NULL DEFAULT false, updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), updated_by TEXT NOT NULL DEFAULT '')`);
  await q(`CREATE INDEX IF NOT EXISTS nat_eleves_etab_upd ON nat_eleves (etab, updated_at)`);
  await q(`CREATE TABLE IF NOT EXISTS nat_settings (etab TEXT PRIMARY KEY, data JSONB NOT NULL DEFAULT '{}'::jsonb, updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp())`);
  await q(`CREATE OR REPLACE FUNCTION nat_deep_set(d jsonb, p text[], v jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
BEGIN
  IF d IS NULL OR jsonb_typeof(d) <> 'object' THEN d := '{}'::jsonb; END IF;
  IF array_length(p, 1) = 1 THEN RETURN d || jsonb_build_object(p[1], v); END IF;
  RETURN d || jsonb_build_object(p[1], nat_deep_set(d -> p[1], p[2:], v));
END $f$`);
  const n = ms((await q(`SELECT count(*) AS n FROM nat_etabs`))[0].n);
  if (!n && FIRST) {
    await q(`INSERT INTO nat_etabs (id, nom, code_hash, calendrier) VALUES ($1, $2, $3, 'nc')`, [uid(), 'Collège Gabriel Païta', hash(FIRST)]);
    console.log('Établissement « Collège Gabriel Païta » créé avec ACCESS_CODE');
  }
  const m = ms((await q(`SELECT count(*) AS n FROM nat_etabs`))[0].n);
  console.log(`Natation EPS prête : ${m} établissement(s) · code administrateur ${ADMIN ? 'défini' : 'ABSENT (ajoute ADMIN_CODE)'}`);
}
const uid = () => crypto.randomBytes(8).toString('hex');

// ─── Anti force brute : 20 essais ratés par IP et par 10 minutes ───
const fails = new Map();
const ip = req => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
function blocked(req) { const f = fails.get(ip(req)); return f && f.n >= 20 && Date.now() - f.t < 600000; }
function fail(req) { const k = ip(req), f = fails.get(k); if (!f || Date.now() - f.t > 600000) fails.set(k, { n: 1, t: Date.now() }); else f.n++; }

// Résout le code envoyé : { admin, etab }
async function who(req) {
  const code = String(req.headers['x-code'] || '').trim();
  if (!code) return null;
  if (ADMIN && code === ADMIN) {
    const id = String(req.headers['x-etab'] || '');
    const e = id ? (await q(`SELECT id, nom, calendrier FROM nat_etabs WHERE id = $1`, [id]))[0] : null;
    return { admin: true, etab: e || null };
  }
  const e = (await q(`SELECT id, nom, calendrier FROM nat_etabs WHERE code_hash = $1`, [hash(code)]))[0];
  return e ? { admin: false, etab: e } : null;
}

const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const readBody = req => new Promise((ok, ko) => {
  let s = ''; req.on('data', c => { s += c; if (s.length > 2e6) { ko(new Error('trop gros')); req.destroy(); } });
  req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { ko(e); } });
});

const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const okId = v => typeof v === 'string' && /^[A-Za-z0-9_-]{4,40}$/.test(v);
const okPath = p => Array.isArray(p) && p.length >= 1 && p.length <= 6 && p.every(x => typeof x === 'string' && /^[A-Za-z0-9_+-]{1,40}$/.test(x));

async function applyOps(etab, ops, prof) {
  let applied = 0;
  for (const o of ops.slice(0, 2000)) {
    try {
      if (o.k === 'up' && o.e && okId(o.e.id)) {
        const e = o.e;
        await q(`INSERT INTO nat_eleves (id, etab, annee, classe, nom, prenom, sexe, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
          ON CONFLICT (id) DO UPDATE SET annee = EXCLUDED.annee, classe = EXCLUDED.classe, nom = EXCLUDED.nom, prenom = EXCLUDED.prenom, sexe = EXCLUDED.sexe, deleted = false, updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by
          WHERE nat_eleves.etab = EXCLUDED.etab`,
          [e.id, etab, txt(e.annee, 12), txt(e.classe, 20), txt(e.nom, 60), txt(e.prenom, 60), ['F', 'G'].includes(e.sexe) ? e.sexe : '', prof]);
        applied++;
      } else if (o.k === 'del' && okId(o.id)) {
        await q(`UPDATE nat_eleves SET deleted = true, updated_at = clock_timestamp(), updated_by = $3 WHERE id = $1 AND etab = $2`, [o.id, etab, prof]);
        applied++;
      } else if ((o.k === 'set' && okId(o.id) || o.k === 'cfg') && okPath(o.p)) {
        const v = o.v === undefined || o.v === null ? null : JSON.stringify(o.v);
        if (v && v.length > 20000) continue;
        if (o.k === 'set') {
          await q(`UPDATE nat_eleves SET data = CASE WHEN $4::jsonb IS NULL THEN data #- $3::text[] ELSE nat_deep_set(data, $3::text[], $4::jsonb) END,
            updated_at = clock_timestamp(), updated_by = $5 WHERE id = $1 AND etab = $2`, [o.id, etab, o.p, v, prof]);
        } else {
          await q(`INSERT INTO nat_settings (etab, data) VALUES ($1, '{}'::jsonb) ON CONFLICT (etab) DO NOTHING`, [etab]);
          await q(`UPDATE nat_settings SET data = CASE WHEN $3::jsonb IS NULL THEN data #- $2::text[] ELSE nat_deep_set(data, $2::text[], $3::jsonb) END,
            updated_at = clock_timestamp() WHERE etab = $1`, [etab, o.p, v]);
        }
        applied++;
      }
    } catch (e) { console.error('op refusée', o && o.k, e.message); }
  }
  return applied;
}

async function api(req, res, url) {
  const p = url.pathname;
  if (p === '/api/sante') {
    let db = false, n = 0;
    try { n = ms((await q(`SELECT count(*) AS n FROM nat_etabs`))[0].n); db = true; } catch (e) {}
    return send(res, 200, { ok: db && dbReady, app: 'natation-eps', etablissements: n, admin: !!ADMIN, accessCode: !!FIRST, base: dbReady ? 'prête' : dbErr });
  }
  if (!dbReady) return send(res, 503, { erreur: 'Base de données pas prête (' + dbErr + '). Regarde View logs sur Railway.' });
  if (blocked(req)) return send(res, 429, { erreur: 'Trop d\'essais. Réessaie dans 10 minutes.' });
  const w = await who(req);
  if (!w) { if (req.headers['x-code']) fail(req); return send(res, 401, { erreur: 'Code inconnu' }); }

  if (p === '/api/moi') return send(res, 200, { admin: w.admin, etab: w.etab });

  // ─── Administration ───
  if (p.startsWith('/api/admin/')) {
    if (!w.admin) return send(res, 403, { erreur: 'Réservé à l\'administrateur' });
    if (p === '/api/admin/etabs' && req.method === 'GET') {
      const rows = await q(`SELECT e.id, e.nom, e.calendrier, (SELECT count(*) FROM nat_eleves x WHERE x.etab = e.id AND NOT x.deleted) AS eleves FROM nat_etabs e ORDER BY e.nom`);
      return send(res, 200, rows.map(r => ({ ...r, eleves: ms(r.eleves) })));
    }
    const b = await readBody(req);
    const code = txt(b.code, 80);
    const codeOk = async (exceptId) => {
      if (code.length < 8) return 'Le code doit faire au moins 8 caractères.';
      if (code === ADMIN) return 'Ce code est celui de l\'administrateur.';
      const d = await q(`SELECT id FROM nat_etabs WHERE code_hash = $1`, [hash(code)]);
      if (d.length && d[0].id !== exceptId) return 'Ce code est déjà utilisé par un autre établissement.';
      return '';
    };
    if (p === '/api/admin/creer') {
      const nom = txt(b.nom, 80); if (!nom) return send(res, 400, { erreur: 'Nom manquant' });
      const err = await codeOk(); if (err) return send(res, 400, { erreur: err });
      const id = uid();
      await q(`INSERT INTO nat_etabs (id, nom, code_hash, calendrier) VALUES ($1,$2,$3,$4)`, [id, nom, hash(code), b.calendrier === 'metro' ? 'metro' : 'nc']);
      return send(res, 200, { ok: true, id });
    }
    if (p === '/api/admin/code' && okId(b.id)) {
      const err = await codeOk(b.id); if (err) return send(res, 400, { erreur: err });
      await q(`UPDATE nat_etabs SET code_hash = $2 WHERE id = $1`, [b.id, hash(code)]);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/modifier' && okId(b.id)) {
      await q(`UPDATE nat_etabs SET nom = COALESCE(NULLIF($2,''), nom), calendrier = $3 WHERE id = $1`, [b.id, txt(b.nom, 80), b.calendrier === 'metro' ? 'metro' : 'nc']);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/supprimer' && okId(b.id)) {
      const e = (await q(`SELECT nom FROM nat_etabs WHERE id = $1`, [b.id]))[0];
      if (!e || txt(b.confirmation, 80) !== e.nom) return send(res, 400, { erreur: 'Retape exactement le nom de l\'établissement.' });
      await q(`DELETE FROM nat_eleves WHERE etab = $1`, [b.id]);
      await q(`DELETE FROM nat_settings WHERE etab = $1`, [b.id]);
      await q(`DELETE FROM nat_etabs WHERE id = $1`, [b.id]);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { erreur: 'Inconnu' });
  }

  if (!w.etab) return send(res, 409, { erreur: 'Choisis un établissement' });
  const etab = w.etab.id;

  if (p === '/api/etat' && req.method === 'GET') {
    const since = Math.max(0, ms(url.searchParams.get('since')) - 5000); // 5 s de recouvrement
    const now = ms((await q(`SELECT (extract(epoch from clock_timestamp())*1000)::bigint AS t`))[0].t);
    const eleves = await q(`SELECT id, annee, classe, nom, prenom, sexe, data, deleted, updated_by AS par, (extract(epoch from updated_at)*1000)::bigint AS ts
      FROM nat_eleves WHERE etab = $1 AND updated_at > to_timestamp($2::double precision / 1000) ${since ? '' : 'AND NOT deleted'} ORDER BY classe, nom, prenom`, [etab, since]);
    const s = (await q(`SELECT data, (extract(epoch from updated_at)*1000)::bigint AS ts FROM nat_settings WHERE etab = $1`, [etab]))[0];
    return send(res, 200, {
      now, etab: w.etab, admin: w.admin,
      eleves: eleves.map(e => ({ ...e, ts: ms(e.ts), data: typeof e.data === 'string' ? JSON.parse(e.data) : e.data })),
      settings: s && ms(s.ts) > since ? (typeof s.data === 'string' ? JSON.parse(s.data) : s.data) : null,
    });
  }
  if (p === '/api/ops' && req.method === 'POST') {
    const b = await readBody(req);
    if (!Array.isArray(b.ops)) return send(res, 400, { erreur: 'ops manquantes' });
    const applied = await applyOps(etab, b.ops, txt(b.prof, 30));
    return send(res, 200, { ok: true, applied });
  }
  return send(res, 404, { erreur: 'Inconnu' });
}

// ─── Fichiers : public/ ou racine (dépôt « à plat » toléré) ───
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png' };
const PUBLIC = ['index.html', 'manifest.webmanifest', 'icon.svg', 'apple-touch-icon.png', 'apple-touch-icon-precomposed.png', 'icon-192.png', 'icon-512.png'];
function file(res, name) {
  for (const dir of [path.join(__dirname, 'public'), __dirname]) {
    const f = path.join(dir, name);
    if (fs.existsSync(f)) {
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': name === 'index.html' ? 'no-cache' : 'max-age=3600' });
      return fs.createReadStream(f).pipe(res);
    }
  }
  send(res, 404, 'Introuvable', 'text/plain; charset=utf-8');
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (name === 'apple-touch-icon-precomposed.png') return file(res, 'apple-touch-icon.png');
    if (name === 'favicon.ico') return file(res, 'icon-192.png');
    return file(res, PUBLIC.includes(name) ? name : 'index.html');
  } catch (e) {
    console.error(e);
    send(res, 500, { erreur: 'Erreur serveur : ' + e.message });
  }
}).listen(PORT, () => console.log('Écoute sur le port ' + PORT));

// Démarrage : si la base n'est pas encore joignable (fréquent au lancement sur Railway), on réessaie toutes les 5 s
let dbReady = false, dbErr = 'démarrage en cours';
async function boot() {
  if (!process.env.DATABASE_URL) { dbErr = 'variable DATABASE_URL absente'; console.error('DATABASE_URL absente : ajoute-la dans Variables.'); return; }
  try { await init(); dbReady = true; dbErr = ''; }
  catch (e) { dbErr = e.message; console.error('Base de données injoignable, nouvel essai dans 5 s :', e.message); setTimeout(boot, 5000); }
}
boot();
