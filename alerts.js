// Email alerts: new opportunities that fit well, and deadlines in 7 days and 1 day.
// One email per person per round, only for work that has not been announced before (alert_log).
const {pool,tx,q}=require('./db'),mail=require('./mail'),whatsapp=require('./whatsapp'),limits=require('./limits'),settings=require('./settings'),{accessState,works}=require('./workspace'),budget=require('./budget');
const LOCK=[6,0];
const PER_WORKSPACE_PER_DAY=100;          // alerts one workspace can cause in a day
const SHOW=10;                            // items listed in one email; the rest are counted
const esc=t=>String(t??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const base=()=>(process.env.APP_URL||'').replace(/\/+$/,'');
const link=id=>base()?`${base()}/opportunity.html?id=${id}`:'';
const date=d=>new Date(d+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});

// What is new for one workspace: [{id,title,organisation,deadline,fit_score,kind}]
async function news(run,org,minFit,today){
 const fit=await run(`SELECT o.id,o.title,o.organisation,o.deadline,o.fit_score,'fit' AS kind FROM opportunities o
   WHERE o.organization_id=$1 AND o.stage='Inbox' AND o.fit_score>=$2
   AND NOT EXISTS (SELECT 1 FROM alert_log a WHERE a.organization_id=o.organization_id AND a.opportunity_id=o.id AND a.kind='fit')
   ORDER BY o.fit_score DESC,o.id LIMIT 50`,[org,minFit]);
 const due=await run(`SELECT o.id,o.title,o.organisation,o.deadline::text AS deadline,o.fit_score,(o.deadline-$2::date) AS days FROM opportunities o
   WHERE o.organization_id=$1 AND o.stage IN ('Reviewing','Applying') AND o.deadline BETWEEN $2::date AND $2::date+7
   AND NOT EXISTS (SELECT 1 FROM alert_log a WHERE a.organization_id=o.organization_id AND a.opportunity_id=o.id AND a.kind='d1')
   AND NOT (o.deadline-$2::date>1 AND EXISTS (SELECT 1 FROM alert_log a WHERE a.organization_id=o.organization_id AND a.opportunity_id=o.id AND a.kind='d7'))
   ORDER BY o.deadline,o.id LIMIT 50`,[org,today]);
 return [...fit.map(r=>({...r,deadline:r.deadline&&String(r.deadline).slice(0,10)})),...due.map(r=>({...r,kind:r.days<=1?'d1':'d7'}))];
}
function compose(name,items,who){
 const part=(kind,heading)=>{const list=items.filter(i=>i.kind===kind);return list.length?{heading,list}:null};
 const groups=[part('fit','New in your Inbox that fit you well'),part('d1','Deadline tomorrow or today'),part('d7','Deadline within 7 days')].filter(Boolean);
 const line=i=>`${i.title} (${i.organisation})${i.deadline?`, deadline ${date(i.deadline)}`:''}${i.fit_score!=null?`, fit ${i.fit_score}`:''}${link(i.id)?`\n  ${link(i.id)}`:''}`;
 const text=[`Hello ${who},`,'',...groups.flatMap(g=>[g.heading+':',...g.list.slice(0,SHOW).map(i=>'- '+line(i)),...(g.list.length>SHOW?[`  and ${g.list.length-SHOW} more`]:[]),'']),
  `This is the ${name} workspace in Fursa Desk.`,`To stop these emails: Settings > My alerts${base()?` (${base()}/settings.html)`:''}.`].join('\n');
 const html=`<p>Hello ${esc(who)},</p>`+groups.map(g=>`<h3 style="margin:16px 0 6px">${esc(g.heading)}</h3><ul>${g.list.slice(0,SHOW).map(i=>{
   const t=link(i.id)?`<a href="${esc(link(i.id))}">${esc(i.title)}</a>`:esc(i.title);
   return `<li>${t} <span style="color:#666">(${esc(i.organisation)}${i.deadline?`, deadline ${esc(date(i.deadline))}`:''}${i.fit_score!=null?`, fit ${i.fit_score}`:''})</span></li>`}).join('')}${g.list.length>SHOW?`<li>and ${g.list.length-SHOW} more</li>`:''}</ul>`).join('')
  +`<p style="color:#666">This is the ${esc(name)} workspace in Fursa Desk. To stop these emails: Settings &gt; My alerts.</p>`;
 const n=k=>items.filter(i=>i.kind===k).length,bits=[n('fit')&&`${n('fit')} new`,(n('d1')+n('d7'))&&`${n('d1')+n('d7')} deadline${n('d1')+n('d7')>1?'s':''}`].filter(Boolean);
 return {subject:`Fursa Desk: ${bits.join(' and ')}`,text,html};
}

// One workspace. Returns how many emails went out.
async function one(run,org,name,today){
 const s=await settings.read(org);
 const items=await news(run,org,s.alertMinFit,today);
 if(!items.length)return 0;
 const sentToday=+(await run("SELECT count(*) AS n FROM alert_log WHERE organization_id=$1 AND sent_at>=now()-interval '24 hours'",[org]))[0].n;
 const room=Math.max(0,PER_WORKSPACE_PER_DAY-sentToday),take=items.slice(0,room);
 if(!take.length)return 0;
 const people=await run("SELECT id,name,email,alerts_fit,alerts_deadlines,alert_channel,whatsapp_number FROM users WHERE organization_id=$1 AND active ORDER BY id",[org]);
 const plan=await limits.of(org);
 // The items are marked as announced BEFORE anything is sent. If the app stops half way, an alert can be missed but never repeated
 // (repeating costs money). If nobody could be reached, the marks are taken back so the next round tries again.
 // A person who switched everything off counts as "nothing to tell", so their workspace does not repeat itself forever.
 const wanted=p=>take.filter(i=>i.kind==='fit'?p.alerts_fit:p.alerts_deadlines);
 const nobodyWants=!people.some(p=>wanted(p).length);
 const marks=[];
 for(const i of take){
  marks.push([i.id,i.kind]);
  if(i.kind==='d1')marks.push([i.id,'d7']);
 }
 const claimed=[];
 for(const [id,kind] of marks){
  const r=await run("INSERT INTO alert_log(organization_id,opportunity_id,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id",[org,id,kind]);
  if(r.length)claimed.push(r[0].id);
 }
 if(nobodyWants)return 0;
 let sent=0,reached=false;
 for(const p of people){
  const mine=wanted(p);
  if(!mine.length)continue;
  const first=whatsapp.oneLine(p.name.split(' ')[0],40)||'there';
  let told=false;
  // WhatsApp first, unless the person chose email only
  if(p.alert_channel!=='email'&&p.whatsapp_number&&whatsapp.ready()&&Date.now()>waPause){
   const id=await tx(async r=>{await r('SELECT pg_advisory_xact_lock(6,1)');return whatsapp.claim(r,{org,userId:p.id,kind:'alert',cap:plan.whatsappPerDay??Infinity})});
   if(id)try{
    await whatsapp.sendAlert(p.whatsapp_number,{name:first,summary:whatsapp.summary(mine),link:base()||'Fursa Desk'});
    sent++;told=true;
   }catch(e){
    console.error('WhatsApp alert failed:',e.message);
    // no answer in time: it may have been delivered, so it counts and email does not repeat it. A refusal frees the count.
    if(whatsapp.timedOut(e)){sent++;told=true}
    else{await q('DELETE FROM message_log WHERE id=$1 AND organization_id=$2',[id,org]);waPause=Date.now()+30*60*1000}
   }
  }
  // email is the second channel: it is used when WhatsApp was not possible, or when the person chose email or both
  if((p.alert_channel!=='whatsapp'||!told)&&mail.ready()){
   try{await mail.send({to:p.email,...compose(name,mine,p.name.split(' ')[0])});sent++;told=true}
   catch(e){console.error('Alert email failed:',e.message)}
  }
  if(told)reached=true;
 }
 if(!reached&&claimed.length)await run("DELETE FROM alert_log WHERE organization_id=$1 AND id=ANY($2::bigint[])",[org,claimed]);
 return sent;
}

// One round for every workspace that may work. Only one copy of the app runs it at a time (also during a deploy):
// the lock sits on its own connection, so it goes away by itself if the app stops. Each step saves at once and does not wait for the others.
let waPause=0; // after WhatsApp refuses a message, it is not tried again for 30 minutes
async function tick(){
 if(!mail.ready()&&!whatsapp.ready())return {sent:0,off:true};
 const hold=await pool.connect();
 try{
  if(!(await hold.query('SELECT pg_try_advisory_lock($1,$2) AS ok',LOCK)).rows[0].ok)return {sent:0,busy:true};
  try{
   const today=budget.today();let sent=0;
   const orgs=await q("SELECT id,name,status,trial_ends_at,paid_until FROM organizations /* global: every workspace gets its own alerts */ WHERE NOT is_platform ORDER BY id");
   for(const o of orgs){
    if(!works(accessState(o).state))continue;
    try{sent+=await one(q,o.id,o.name,today)}catch(e){console.error('Alerts for one workspace:',e.message)}
   }
   // old records are not kept for ever
   await q("DELETE FROM whatsapp_codes /* global: expired codes of every workspace */ WHERE expires_at<now()-interval '1 day'");
   await q("DELETE FROM message_log /* global: old counts of every workspace */ WHERE created_at<now()-interval '60 days'");
   return {sent};
  }finally{await hold.query('SELECT pg_advisory_unlock($1,$2)',LOCK).catch(()=>{})}
 }finally{hold.release()}
}
let timer;
function schedule(){
 const every=Number(process.env.ALERTS_EVERY_MS)||15*60*1000;
 timer=setInterval(()=>tick().catch(e=>console.error('Alerts:',e.message)),every);timer.unref();
}
const stop=()=>clearInterval(timer);
const resume=()=>{waPause=0}; // for tests and for a restart by hand
module.exports={tick,schedule,stop,compose,resume};
