const test=require('node:test'), assert=require('node:assert'), L=require('./logic');
test('same area has only prep time',()=>assert.strictEqual(L.eta('Sector 29','Sector 29'),5));
test('nearest nurse ranks first',()=>assert.strictEqual(
  L.rank([{id:1,locality:'Palam Vihar'},{id:2,locality:'Sector 56'}],'Sector 56')[0].id,2));
test('service hours use IST',()=>{const now=new Date('2027-01-01T00:00:00Z');
  assert.ok(L.validTime(new Date('2027-01-02T06:00:00Z'),now));
  assert.ok(!L.validTime(new Date('2027-01-02T20:00:00Z'),now));});
test('nurse needs travel time between visits',()=>{
  const at=h=>new Date(Date.UTC(2027,0,2,h)), o=[{locality:'Sector 29',starts_at:at(5),ends_at:at(6)}];
  assert.ok(!L.fits(o,at(6),at(7),'Sector 56'));
  assert.ok(L.fits(o,at(7),at(8),'Sector 56'));});
test('batch is never worse than greedy',()=>{const B=require('./batch');
  const req=['Sector 29','Sector 56'], n=['Sector 56','Palam Vihar'];
  assert.ok(B.optimal(req,n).travel<=B.greedy(req,n).travel);});
