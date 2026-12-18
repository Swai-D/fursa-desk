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
 // WhatsApp costs per message: a workspace has its own daily number, and the whole app has one too
 let used=+(await run("SELECT count(*) AS n FROM message_log WHERE organization_id=$1 AND created_at>=now()-interval '24 hours'",[org]))[0].n;
 let usedAll=+(await run("SELECT count(*) AS n FROM message_log /* global: the WhatsApp total counts every workspace together */ WHERE created_at>=now()-interval '24 hours'"))[0].n;
 const waRoom=()=>used<(plan.whatsappPerDay??Infinity)&&usedAll<whatsapp.dailyMax();
 let sent=0,reached=false;
 for(const p of people){
  const mine=take.filter(i=>i.kind==='fit'?p.alerts_fit:p.alerts_deadlines);
  if(!mine.length)continue;
  const first=p.name.split(' ')[0];
  let told=false;
  // WhatsApp first, unless the person chose email only
  if(p.alert_channel!=='email'&&p.whatsapp_number&&whatsapp.ready()&&waRoom()){
   try{
    await whatsapp.sendAlert(p.whatsapp_number,{name:whatsapp.oneLine(first,40),summary:whatsapp.summary(mine),link:base()||'Fursa Desk'});
    await run("INSERT INTO message_log(organization_id,user_id,channel,kind) VALUES($1,$2,'whatsapp','alert')",[org,p.id]);
    used++;usedAll++;sent++;told=true;
   }catch(e){console.error('WhatsApp alert failed:',e.message)}
  }
  // email is the second channel: it is used when WhatsApp was not possible, or when the person chose email or both
  if((p.alert_channel!=='whatsapp'||!told)&&mail.ready()){
   try{await mail.send({to:p.email,...compose(name,mine,first)});sent++;told=true}
   catch(e){console.error('Alert email failed:',e.message)}
  }
  if(told)reached=true;
 }
 // announced once at least one person was told; if nobody could be reached (service down) the next round tries again.
 // A person who switched everything off counts as "nothing to tell", so their workspace does not repeat itself forever.
 const nobodyWants=!people.some(p=>take.some(i=>i.kind==='fit'?p.alerts_fit:p.alerts_deadlines));
 if(reached||nobodyWants){
  for(const i of take){
   await run("INSERT INTO alert_log(organization_id,opportunity_id,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[org,i.id,i.kind]);
   if(i.kind==='d1')await run("INSERT INTO alert_log(organization_id,opportunity_id,kind) VALUES($1,$2,'d7') ON CONFLICT DO NOTHING",[org,i.id]);
  }
 }
 return sent;
}
// One round for every workspace that may work. Only one copy of the app runs it at a time (also during a deploy).
async function tick(){
 if(!mail.ready()&&!whatsapp.ready())return {sent:0,off:true};
 return tx(async run=>{
  if(!(await run('SELECT pg_try_advisory_xact_lock($1,$2) AS ok',LOCK))[0].ok)return {sent:0,busy:true};
  const today=budget.today();let sent=0;
  const orgs=await run("SELECT id,name,status,trial_ends_at,paid_until FROM organizations /* global: every workspace gets its own alerts */ WHERE NOT is_platform ORDER BY id");
  for(const o of orgs){
   if(!works(accessState(o).state))continue;
   try{sent+=await one(run,o.id,o.name,today)}catch(e){console.error('Alerts for one workspace:',e.message)}
  }
  return {sent};
 });
}
let timer;
function schedule(){
 const every=Number(process.env.ALERTS_EVERY_MS)||15*60*1000;
 timer=setInterval(()=>tick().catch(e=>console.error('Alerts:',e.message)),every);timer.unref();
}
const stop=()=>clearInterval(timer);
module.exports={tick,schedule,stop,compose};
