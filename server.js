const express = require('express'), { Pool } = require('pg'), crypto = require('crypto'), fs = require('fs');
const { AREAS, SERVICES, FLOW, validTime, rank, fits, eta, loadRoad, liveEtas } = require('./logic');
const { optimal } = require('./batch');
const db = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/homecare' });
const SECRET = process.env.SECRET || crypto.randomBytes(32).toString('hex');
const app = express(); app.use(express.json()); app.use(express.static('public'));

const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
const same = (a,b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const sign = id => id + '.' + crypto.createHmac('sha256', SECRET).update(String(id)).digest('hex');
const fail = (res, code, error) => res.status(code).json({ error });
const setCookie = (res, id) => res.cookie('s', sign(id), { httpOnly:true, sameSite:'strict', maxAge:864e5 });

const auth = (...roles) => async (req, res, next) => {
  const token = /(?:^|; )s=([^;]+)/.exec(req.headers.cookie || '')?.[1] || '';
  const id = Number(token.split('.')[0]);
  if (!id || !same(token, sign(id))) return fail(res, 401, 'Please log in');
  req.user = (await db.query('SELECT id,name,role FROM users WHERE id=$1', [id])).rows[0];
  if (!req.user || (roles.length && !roles.includes(req.user.role))) return fail(res, 403, 'Not allowed');
  next();
};

// Live updates: tell open pages to reload their data
const clients = new Set();
const broadcast = () => clients.forEach(c => c.write('data: changed\n\n'));
app.get('/api/events', auth(), (req, res) => {
  res.writeHead(200, { 'Content-Type':'text/event-stream', 'Cache-Control':'no-cache' });
  res.write('\n'); clients.add(res); req.on('close', () => clients.delete(res));
});

app.get('/api/options', (req, res) => res.json({ areas: Object.keys(AREAS), services: SERVICES }));
app.post('/api/register', async (req, res) => {
  const { name, phone, password } = req.body;
  if (!name?.trim() || !/^\d{10}$/.test(phone) || !(password?.length >= 8))
    return fail(res, 400, 'Enter a name, 10-digit phone and password of 8+ characters');
  const { rows } = await db.query("INSERT INTO users(name,phone,password,role) VALUES($1,$2,$3,'patient') RETURNING id",
    [name.trim(), phone, hash(password)]);
  setCookie(res, rows[0].id); res.json({ ok:true });
});
// 5 wrong passwords blocks that phone from that address for 15 minutes (kept in memory)
const failures = new Map();
app.post('/api/login', async (req, res) => {
  const { phone, password } = req.body;
  const key = req.ip + ':' + phone, seen = failures.get(key);
  if (seen && seen.until < Date.now()) failures.delete(key);
  if (failures.get(key)?.count >= 5) return fail(res, 429, 'Too many attempts. Try again in 15 minutes');
  const u = (await db.query('SELECT * FROM users WHERE phone=$1', [phone])).rows[0];
  if (!u || !password || !same(hash(password, u.password.split(':')[0]), u.password)) {
    const old = failures.get(key);
    failures.set(key, { count: (old?.count || 0) + 1, until: old?.until || Date.now() + 9e5 });
    return fail(res, 401, 'Wrong phone or password');
  }
  failures.delete(key);
  setCookie(res, u.id); res.json({ ok:true });
});
app.post('/api/logout', (req, res) => res.clearCookie('s').json({ ok:true }));
app.get('/api/me', auth(), (req, res) => res.json(req.user));

app.post('/api/visits', auth('patient'), async (req, res) => {
  const { service, locality, startsAt, femaleOnly } = req.body;
  const start = startsAt ? new Date(startsAt) : new Date();
  if (!SERVICES.includes(service) || !Object.hasOwn(AREAS, locality)) return fail(res, 400, 'Choose a service and locality');
  if (!validTime(start)) return fail(res, 400, 'Pick a future time between 7 AM and midnight');
  const { rows } = await db.query(
    "SELECT id,locality FROM users WHERE role='nurse' AND $1=ANY(skills) AND (NOT $2 OR gender='F')", [service, !!femaleOnly]);
  const end = new Date(+start + 36e5);
  // Current traffic only matters for visits starting within the hour
  let ranked = rank(rows, locality);
  if (+start - Date.now() < 36e5) ranked = await liveEtas(ranked, locality);
  for (const n of ranked) {
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      // Lock this nurse so two requests cannot both pass the travel check
      await c.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [n.id]);
      const near = await c.query(`SELECT locality, starts_at, ends_at FROM visits WHERE nurse_id=$1 AND status<>'CANCELLED'
        AND starts_at < $3::timestamptz + interval '2 hours' AND ends_at > $2::timestamptz - interval '2 hours'`, [n.id, start, end]);
      if (!fits(near.rows, start, end, locality)) { await c.query('ROLLBACK'); continue; }
      const v = await c.query(`INSERT INTO visits(patient_id,nurse_id,service,locality,starts_at,ends_at,eta_min,female_only)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,eta_min`, [req.user.id, n.id, service, locality, start, end, n.eta, !!femaleOnly]);
      await c.query('COMMIT');
      broadcast(); return res.status(201).json(v.rows[0]);
    } catch (e) {
      await c.query('ROLLBACK');
      if (e.code !== '23P01') throw e;
    } finally { c.release(); }
  }
  fail(res, 409, 'No nurse is free at that time. Try another slot');
});

app.get('/api/visits', auth(), async (req, res) => {
  const where = { patient:'v.patient_id=$1', nurse:'v.nurse_id=$1', admin:'$1::int IS NOT NULL' }[req.user.role];
  const { rows } = await db.query(`SELECT v.*, p.name patient, p.phone patient_phone, n.name nurse FROM visits v
    JOIN users p ON p.id=v.patient_id JOIN users n ON n.id=v.nurse_id WHERE ${where} ORDER BY starts_at DESC LIMIT 100`, [req.user.id]);
  res.json(rows.map(v => ({ ...v, next: (FLOW[v.status] || []).filter(s =>
    req.user.role === 'patient' ? s === 'CANCELLED' : true) })));
});

app.patch('/api/visits/:id', auth(), async (req, res) => {
  const { status } = req.body, { id: uid, role } = req.user;
  const v = (await db.query('SELECT * FROM visits WHERE id=$1', [Number(req.params.id) || 0])).rows[0];
  if (!v || (role === 'nurse' && v.nurse_id !== uid) || (role === 'patient' && (v.patient_id !== uid || status !== 'CANCELLED')))
    return fail(res, 404, 'Visit not found');
  if (!FLOW[v.status]?.includes(status)) return fail(res, 400, 'That status change is not allowed');
  const r = await db.query(`UPDATE visits SET status=$1, arrived_at=CASE WHEN $1='ARRIVED' THEN now() ELSE arrived_at END
    WHERE id=$2 AND status=$3`, [status, v.id, v.status]);
  if (!r.rowCount) return fail(res, 409, 'Visit already changed. Refresh and retry');
  broadcast(); res.json({ ok:true });
});

app.post('/api/visits/:id/rating', auth('patient'), async (req, res) => {
  const rating = Number(req.body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return fail(res, 400, 'Rating must be 1 to 5');
  const r = await db.query(`UPDATE visits SET rating=$1, rating_comment=$4 WHERE id=$2 AND patient_id=$3
    AND status IN ('COMPLETED','PAID') AND rating IS NULL`, [rating, Number(req.params.id) || 0, req.user.id, String(req.body.comment || '').trim().slice(0, 300) || null]);
  if (!r.rowCount) return fail(res, 400, 'This visit cannot be rated');
  broadcast(); res.json({ ok:true });
});

app.get('/api/nurses', auth('admin'), async (req, res) => {
  const { rows } = await db.query(`SELECT u.name, u.phone, u.locality, u.skills,
    count(v.id) FILTER (WHERE v.status IN ('ASSIGNED','ON_THE_WAY','ARRIVED'))::int active, round(avg(v.rating),1) rating
    FROM users u LEFT JOIN visits v ON v.nurse_id=u.id WHERE u.role='nurse' GROUP BY u.id ORDER BY u.name`);
  res.json(rows);
});
app.post('/api/nurses', auth('admin'), async (req, res) => {
  const { name, phone, password, gender, locality, skills } = req.body;
  if (!name?.trim() || !/^\d{10}$/.test(phone) || !(password?.length >= 8) || !['F','M'].includes(gender) ||
      !Object.hasOwn(AREAS, locality) || !Array.isArray(skills) || !skills.length || !skills.every(s => SERVICES.includes(s)))
    return fail(res, 400, 'Fill every field, pick a skill and use a password of 8+ characters');
  await db.query("INSERT INTO users(name,phone,password,role,gender,locality,skills) VALUES($1,$2,$3,'nurse',$4,$5,$6)",
    [name.trim(), phone, hash(password), gender, locality, skills]);
  broadcast(); res.status(201).json({ ok:true });
});

app.get('/api/stats', auth('admin'), async (req, res) => {
  const q = async s => (await db.query(s)).rows;
  const [summary] = await q(`SELECT count(*) total, round(avg(rating),1) rating, count(*) FILTER (WHERE status='CANCELLED') cancelled,
    round(100.0*count(*) FILTER (WHERE arrived_at BETWEEN starts_at - interval '2 hours' AND starts_at + interval '30 min')
      / NULLIF(count(*) FILTER (WHERE arrived_at >= starts_at - interval '2 hours'),0)) on_time,
    round(avg(greatest(0, extract(epoch FROM arrived_at-starts_at)/60)) FILTER (WHERE arrived_at >= starts_at - interval '2 hours')) avg_arrival FROM visits`);
  res.json({ summary,
    areas: await q('SELECT locality label, count(*)::int n FROM visits GROUP BY 1 ORDER BY 2 DESC'),
    hours: await q("SELECT extract(hour FROM starts_at AT TIME ZONE 'Asia/Kolkata')::int label, count(*)::int n FROM visits GROUP BY 1 ORDER BY 1") });
});

// Reassign all waiting visits of the next shared time slot together
app.post('/api/optimise', auth('admin'), async (req, res) => {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const nurses = (await c.query("SELECT id,locality,gender,skills FROM users WHERE role='nurse' ORDER BY id FOR UPDATE")).rows;
    const visits = (await c.query(`SELECT * FROM visits WHERE status='ASSIGNED' AND starts_at = (
      SELECT starts_at FROM visits WHERE status='ASSIGNED' AND starts_at > now()
      GROUP BY starts_at HAVING count(*) > 1 ORDER BY starts_at LIMIT 1) FOR UPDATE`)).rows;
    let message = 'No future time slot has two or more waiting visits';
    if (visits.length) {
      const ids = visits.map(v => v.id);
      const others = (await c.query("SELECT * FROM visits WHERE status<>'CANCELLED' AND NOT id = ANY($1)", [ids])).rows;
      const best = optimal(visits, nurses, (n, v) =>
        n.skills.includes(v.service) && (!v.female_only || n.gender === 'F') &&
        fits(others.filter(o => o.nurse_id === n.id), v.starts_at, v.ends_at, v.locality) ? eta(n.locality, v.locality) : null);
      const before = visits.reduce((t, v) => t + eta(nurses.find(n => n.id === v.nurse_id).locality, v.locality), 0);
      message = `Already optimal: ${before} min total travel`;
      if (best.served === visits.length && best.travel < before) {
        // Step out of the overlap constraint while nurses are swapped
        await c.query("UPDATE visits SET status='CANCELLED' WHERE id = ANY($1)", [ids]);
        for (const [i, v] of visits.entries()) {
          const n = nurses[best.picks[i]];
          await c.query("UPDATE visits SET nurse_id=$1, eta_min=$2, status='ASSIGNED' WHERE id=$3", [n.id, eta(n.locality, v.locality), v.id]);
        }
        message = `Reassigned ${visits.length} visits: ${before} to ${best.travel} min total travel`;
      }
    }
    await c.query('COMMIT'); broadcast(); res.json({ message });
  } catch (e) { await c.query('ROLLBACK'); throw e; }
  finally { c.release(); }
});

app.use((err, req, res, next) => {
  if (err.code === '23505') return fail(res, 409, 'That phone number is already registered');
  console.error(err); fail(res, err.status || 500, 'Something went wrong');
});

async function init() {
  await db.query(fs.readFileSync('schema.sql', 'utf8'));
  if ((await db.query('SELECT 1 FROM users LIMIT 1')).rowCount) return;
  const pw = process.env.DEMO_PASSWORD || 'demo1234', all = SERVICES;
  const people = [['Admin','9000000000','admin',null,null,[]],
    ['Asha','9000000001','nurse','F','DLF Phase 3',all], ['Neha','9000000002','nurse','F','Sector 56',all],
    ['Ravi','9000000003','nurse','M','Sector 29',all], ['Pooja','9000000004','nurse','F','Palam Vihar',['Injection','Dressing']]];
  for (const [n,p,r,g,l,s] of people)
    await db.query('INSERT INTO users(name,phone,password,role,gender,locality,skills) VALUES($1,$2,$3,$4,$5,$6,$7)', [n,p,hash(pw),r,g,l,s]);
}
init().then(loadRoad).then(() => app.listen(process.env.PORT || 3000, () => console.log('Running on http://localhost:3000')))
  .catch(e => { console.error(e); process.exit(1); });
