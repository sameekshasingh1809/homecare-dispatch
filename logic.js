// Pure business rules: easy to unit test
const AREAS = { 'DLF Phase 3':[28.4949,77.0937], 'Sector 29':[28.4673,77.0637], 'Sector 56':[28.4244,77.0986],
  'Sohna Road':[28.4089,77.0421], 'Palam Vihar':[28.5089,77.0360],
  'DLF Phase 1':[28.4751,77.1026], 'MG Road':[28.4796,77.0806], 'Cyber City':[28.4950,77.0890], 'Sector 14':[28.4720,77.0430],
  'Sector 45':[28.4440,77.0650], 'Sector 49':[28.4110,77.0500], 'Golf Course Road':[28.4500,77.1000], 'South City 1':[28.4600,77.0600],
  'Sector 82':[28.3930,76.9600], 'Manesar':[28.3600,76.9400] };
const SERVICES = ['Injection','IV drip','Dressing','ECG','Catheter care'];
const FLOW = { ASSIGNED:['ON_THE_WAY','CANCELLED'], ON_THE_WAY:['ARRIVED','CANCELLED'],
  ARRIVED:['COMPLETED'], COMPLETED:['PAID'] };

function km([a,b],[c,d]) { // Haversine distance
  const r = x => x*Math.PI/180;
  const h = Math.sin(r(c-a)/2)**2 + Math.cos(r(a))*Math.cos(r(c))*Math.sin(r(d-b)/2)**2;
  return 12742*Math.asin(Math.sqrt(h));
}
let road = {}; // road minutes between localities, filled at startup
const eta = (from,to) => Math.round(5 + (road[from]?.[to] ?? km(AREAS[from],AREAS[to])*3)); // 5 min prep
async function loadRoad() {
  const names = Object.keys(AREAS), points = names.map(n => AREAS[n][1] + ',' + AREAS[n][0]).join(';');
  try {
    const r = await fetch(`https://router.project-osrm.org/table/v1/driving/${points}?annotations=duration`, { signal: AbortSignal.timeout(8000) });
    const { code, durations } = await r.json();
    if (code !== 'Ok') throw Error(code);
    road = Object.fromEntries(names.map((a,i) => [a, Object.fromEntries(names.map((b,j) =>
      [b, durations[i][j] == null ? undefined : durations[i][j]/60]))]));
    console.log('Using road travel times from OSRM');
  } catch (e) { console.log('Road times unavailable, using straight-line estimate:', e.message); }
}
function validTime(date, now = new Date()) {
  if (isNaN(date) || date < now - 5*60000) return false;
  return new Date(+date + 330*60000).getUTCHours() >= 7; // 7 AM to midnight IST
}
const rank = (nurses, area) => nurses.map(n => ({...n, eta: eta(n.locality, area)})).sort((a,b)=>a.eta-b.eta);
module.exports = { AREAS, SERVICES, FLOW, km, eta, validTime, rank, loadRoad };

// Traffic-aware minutes from TomTom, only if a key is set. Falls back to the existing estimate
module.exports.liveEtas = async function (nurses, area, key = process.env.TOMTOM_API_KEY) {
  if (!key) return nurses;
  try {
    const out = await Promise.all(nurses.map(async (n, i) => {
      if (i >= 4) return n; // stay within the free plan's rate limit
      const url = `https://api.tomtom.com/routing/1/calculateRoute/${AREAS[n.locality]}:${AREAS[area]}/json?traffic=true&key=${key}`;
      const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) throw Error('HTTP ' + r.status);
      const seconds = (await r.json()).routes[0].summary.travelTimeInSeconds;
      return { ...n, eta: Math.round(5 + seconds / 60) };
    }));
    return out.sort((a, b) => a.eta - b.eta);
  } catch (e) { console.log('Live traffic unavailable:', e.message); return nurses; }
};

// Can a nurse do this visit and still travel to and from her other visits?
module.exports.fits = (others, start, end, area) => others.every(o => {
  const gap = eta(o.locality, area) * 60000;
  return +o.ends_at + gap <= +start || +end + gap <= +o.starts_at;
});
