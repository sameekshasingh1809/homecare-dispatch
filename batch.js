// Simulation: first-come nearest-nurse (greedy) vs assigning a whole batch together
const { AREAS, eta } = require('./logic');

function greedy(requests, nurses) {
  const used = new Set(); let served = 0, travel = 0;
  for (const r of requests) {
    let best = -1;
    nurses.forEach((n, i) => { if (!used.has(i) && (best < 0 || eta(n, r) < eta(nurses[best], r))) best = i; });
    if (best >= 0) { used.add(best); served++; travel += eta(nurses[best], r); }
  }
  return { served, travel };
}

// Bitmask DP: serve as many as possible, then minimise travel. cost() returns null if not allowed
function optimal(requests, nurses, cost = (n, r) => eta(n, r)) {
  const better = (a, b) => !b || a.served > b.served || (a.served === b.served && a.travel < b.travel);
  let dp = new Map([[0, { served: 0, travel: 0, picks: [] }]]);
  for (const r of requests) {
    const next = new Map([...dp].map(([m, v]) => [m, { ...v, picks: [...v.picks, -1] }]));
    for (const [mask, v] of dp) nurses.forEach((n, i) => {
      const t = cost(n, r);
      if (mask & (1 << i) || t === null) return;
      const m = mask | (1 << i), c = { served: v.served + 1, travel: v.travel + t, picks: [...v.picks, i] };
      if (better(c, next.get(m))) next.set(m, c);
    });
    dp = next;
  }
  return [...dp.values()].reduce((a, b) => better(b, a) ? b : a);
}
module.exports = { greedy, optimal };

if (require.main === module) {
  let seed = 42;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const names = Object.keys(AREAS), pick = () => names[Math.floor(random() * names.length)];
  let g = 0, o = 0;
  for (let t = 0; t < 1000; t++) {
    const nurses = Array.from({ length: 6 }, pick), requests = Array.from({ length: 6 }, pick);
    g += greedy(requests, nurses).travel; o += optimal(requests, nurses).travel;
  }
  console.log(`1000 batches of 6. Greedy: ${g} min, batch: ${o} min, saved ${(100 * (g - o) / g).toFixed(1)}%`);
}
