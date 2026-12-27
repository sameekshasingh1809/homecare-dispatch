// Run while the server is up: 10 bookings for one slot; only 4 nurses give injections
const base='http://localhost:3000/api/';
const post=(u,b,c='')=>fetch(base+u,{method:'POST',headers:{'Content-Type':'application/json',cookie:c},body:JSON.stringify(b)});
(async()=>{
  const r=await post('register',{name:'Race Test',phone:String(Date.now()).slice(-10),password:'password123'});
  const cookie=r.headers.get('set-cookie').split(';')[0];
  const d=new Date(Date.now()+(30+Math.floor(Math.random()*900))*864e5); d.setUTCHours(6,0,0,0);
  const all=await Promise.all(Array.from({length:10},()=>post('visits',{service:'Injection',locality:'Sector 29',startsAt:d},cookie)));
  console.log('booked:',all.filter(x=>x.status===201).length,'refused:',all.filter(x=>x.status===409).length,'(expected 4 and 6)');
})();
