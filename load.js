// Run while the server is up: 500 bookings, 50 at a time
const base = 'http://localhost:3000/api/', TOTAL = 500, PARALLEL = 50;
const { AREAS } = require('./logic');
const post = (u, b, cookie = '') => fetch(base + u, { method: 'POST',
  headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(b) });
(async () => {
  const r = await post('register', { name: 'Load Test', phone: String(Date.now()).slice(-10), password: 'password123' });
  const cookie = r.headers.get('set-cookie').split(';')[0], areas = Object.keys(AREAS);
  const any = n => Math.floor(Math.random() * n), times = [], codes = {};
  let sent = 0; const began = Date.now();
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (sent < TOTAL) {
      sent++;
      const d = new Date(Date.now() + (1000 + any(30)) * 864e5); d.setUTCHours(3 + any(10), 0, 0, 0);
      const t = Date.now();
      const res = await post('visits', { service: 'Injection', locality: areas[any(areas.length)], startsAt: d }, cookie);
      await res.text(); times.push(Date.now() - t); codes[res.status] = (codes[res.status] || 0) + 1;
    }
  }));
  times.sort((a, b) => a - b);
  const p = q => times[Math.floor(q * (times.length - 1))];
  console.log('status counts:', codes, '(201 booked, 409 no nurse free, 500 is a bug)');
  console.log(`p50 ${p(0.5)} ms, p95 ${p(0.95)} ms, ${Math.round(TOTAL * 1000 / (Date.now() - began))} requests/s`);
})();
