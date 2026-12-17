// One collection run: fetch new posts, drop repeats, let the AI read them, fill the Inbox.
const crypto=require('crypto');
const {pool,q,one,tx}=require('../db'),settings=require('../settings'),{addToInbox}=require('../inbox'),budget=require('../budget'),{today,spentToday}=budget;
const source=require('./apify'),claude=require('./analyse'),llm=require('./llm'),{accessState,works}=require('../workspace'),limits=require('../limits');
const LOCK=3,MAX_ATTEMPTS=3,PER_RUN=100,GIVE_UP_AFTER=2;
// What is missing before a run can start, or null.
const problem=s=>!source.ready()?'Set APIFY_TOKEN on the server first'
 :llm.lineup(s.model,s.backupModel).length?null:`Set ${llm.provider(s.model).key} on the server first`;
const name=model=>llm.provider(model).name;

// Apify charges for every run, so the number of runs in a day is limited too.
const runsToday=async org=>+(await one("SELECT count(*) AS n FROM ingest_runs WHERE organization_id=$2 AND (started_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date=$1",[today(),org])).n;
// Why no more posts can be read today, or null. models: the ones that can still be tried.
async function noRoom(org,s,models){
 if(!models.length)return null;
 const next=Math.min(...models.map(llm.nextCallCost));
 if(next>s.dailyCapUsd)return `The daily limit is too low to read even one post with this model. It needs at least US$ ${(Math.ceil(next*100)/100).toFixed(2)}.`;
 return budget.say(await budget.blocked(org,{estimate:next,cap:s.dailyCapUsd,monthlyCap:s.monthlyCapUsd}),s.monthlyCapUsd);
}

// Captions are often reused ("Applications are open, link in bio"), so the picture's file name counts too.
// Picture addresses change on every visit; the file name in them does not.
const fileName=address=>{try{return new URL(address).pathname.split('/').pop()}catch{return ''}};
const contentHash=post=>{
 const words=post.caption.toLowerCase().replace(/\s+/g,' ').trim(),picture=fileName(post.imageUrls?.[0]);
 return crypto.createHash('sha256').update(picture?words+'|'+picture:words.length>=40?words:post.url).digest('hex');
};
const clean=text=>text.replace(/\0/g,'').toWellFormed();

async function collect(org,s,sources,report,halted){
 for(const src of sources){
  if(halted())return;
  try{
   for(const post of await source.fetchPosts(src,{limit:s.postsPerSource,maxAgeDays:s.maxAgeDays})){
    if(post.postedAt&&Date.now()-Date.parse(post.postedAt)>s.maxAgeDays*864e5)continue;
    const added=await q(`INSERT INTO raw_posts(organization_id,url,caption,image_urls,posted_at,source_id,content_hash,author)
     VALUES($8,$1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
     [post.url,clean(post.caption),JSON.stringify(post.imageUrls),post.postedAt,src.id,contentHash(post),post.author,org]);
    report.newPosts+=added.length;
   }
  }catch(e){report.problems.push(`${src.kind==='hashtag'?'#':'@'}${src.value}: ${e.message}`)}
 }
}

const mark=(post,status,note,run=q)=>run('UPDATE raw_posts SET status=$2,note=$3 WHERE id=$1 AND organization_id=$4',[post.id,status,note,post.organization_id]);
// What the model found: skip it, or put it in the Inbox.
async function keep(org,post,found,report){
 if(!found.is_opportunity||!found.title)return mark(post,'skipped','Not an opportunity');
 if(found.deadline&&found.deadline<today())return mark(post,'skipped','Deadline already passed');
 // the opportunity and the post's mark are saved together, so a crash cannot make it be read again
 const row=await addToInbox(org,{...found,organisation:found.organisation||(post.author?'@'+post.author:'Not stated'),
  description:clean(String(post.caption||'').slice(0,20000))||null,source_post_id:post.id},'instagram',run=>mark(post,'added',null,run));
 if(row)report.added++;else await mark(post,'skipped','Already in Fursa Desk');
}
async function failPost(post,e,report){
 console.error(`Post ${post.id}:`,e.message);
 await q(`UPDATE raw_posts SET attempts=attempts+1,note=$2,status=CASE WHEN attempts+1>=${MAX_ATTEMPTS} THEN 'failed' ELSE 'new' END WHERE id=$1 AND organization_id=$3`,[post.id,String(e.message).slice(0,300).toWellFormed(),post.organization_id]);
 report.problems.push('A post could not be analysed. It will be tried again.');
}
// Reads the waiting posts. The first model is used; the backup (if set) takes over when the first one
// has no key or credit, or is not answering. A model that fails twice is left alone for the rest of the run.
async function read(org,s,report,halted){
 const waiting=await q(`SELECT * FROM raw_posts WHERE organization_id=$1 AND status='new' ORDER BY attempts,posted_at DESC NULLS LAST,id LIMIT ${PER_RUN}`,[org]);
 const models=llm.lineup(s.model,s.backupModel),down=new Set(),troubles=new Map();
 const up=()=>models.filter(m=>!down.has(m));
 for(const post of waiting){
  if(halted()||!up().length)return;
  const full=await noRoom(org,s,up());
  if(full){report.problems.push(full);return}
  let handled=false;
  for(const model of up()){
   if(down.has(model))continue;
   // the price is set aside first: a draft being written at the same time counts it too
   const money=await budget.reserve({org,model,estimate:llm.nextCallCost(model),cap:s.dailyCapUsd,monthlyCap:s.monthlyCapUsd,rawPostId:post.id});
   if(!money)continue;
   const tries=budget.watch(),lost=()=>tries.lost*llm.nextCallCost(model);
   try{
    const found=await claude.analyse(post,{model,profile:s.profile,today:today(),fetch:tries.fetch},u=>money.settle(u.input,u.output,u.cost+lost()));
    troubles.set(model,0);
    if(model!==models[0])report.problems.push(`${name(models[0])} did not work, so ${name(model)} read some posts.`);
    await keep(org,post,found,report);
    handled=true;break;
   }catch(e){
    const kind=llm.failure(e);
    await money.cancel(lost()); // only tries that timed out can still be billed
    if(kind==='post'){await failPost(post,e,report);handled=true;break}
    console.error(`${name(model)} API:`,e.message);
    const others=up().some(m=>m!==model);
    if(kind==='refused'){down.add(model);report.problems.push(`${name(model)} API: error ${e.status}. Check the key and your credit.`)}
    else{
     // server or network trouble: with no other model the post takes the blame (it may be the cause)
     const n=(troubles.get(model)||0)+1;troubles.set(model,n);
     if(!others){await failPost(post,e,report);handled=true}
     // two in a row mean the service is in trouble, not the posts
     if(n>=GIVE_UP_AFTER){down.add(model);report.problems.push(`The ${name(model)} API is not answering. Trying again next run.`)}
     if(handled)break;
    }
   }
  }
  if(!handled){
   if(!up().length)return; // every model is down, and that has been reported
   report.problems.push(await noRoom(org,s,up())||'Daily cost limit reached. Waiting posts are read tomorrow.');return;
  }
 }
}

// A run holds a database lock on its own connection, one lock per workspace. It also holds when two copies of the app overlap during a deploy.
async function takeLock(org){
 const client=await pool.connect();
 const lock={lost:false};
 client.on('error',e=>{lock.lost=true;console.error('Run connection lost:',e.message)}); // without this the app would crash
 let ok=false;
 try{ok=(await client.query('SELECT pg_try_advisory_lock($1,$2) AS ok',[LOCK,org])).rows[0].ok}
 finally{if(!ok){client.removeAllListeners('error');client.release()}}
 if(!ok)return null;
 lock.free=async()=>{
  let broken=lock.lost;
  if(!broken)await client.query('SELECT pg_advisory_unlock($1,$2)',[LOCK,org]).catch(()=>{broken=true});
  if(!broken)client.removeAllListeners('error');
  client.release(broken); // a broken connection is thrown away, never reused
 };
 return lock;
}
const STOPPED="UPDATE ingest_runs SET status='stopped',finished_at=now() WHERE organization_id=$1 AND status='running'";
// A run cut off by a restart still says "running". If nobody holds the lock, it is over.
async function tidy(org){
 if(!await one("SELECT 1 FROM ingest_runs WHERE organization_id=$1 AND status='running' LIMIT 1",[org]))return;
 const lock=await takeLock(org);if(!lock)return;
 try{await q(STOPPED,[org])}finally{await lock.free()}
}

let stopping=false;
const current=new Map(); // workspace id -> the run in progress
// Starts a run for a workspace. Returns {done} (a promise), {busy} or {limit}.
// onStart(run) is saved in the same transaction as the new run.
// At most MAX_RUNS collections at the same time in the whole app. Each one keeps a database connection for its whole run.
const MAX_RUNS=4;let active=0;
async function start(org,onStart){
 if(active>=MAX_RUNS)return {busy:true};
 active++;
 let r;
 try{r=await startRun(org,onStart)}catch(e){active--;throw e}
 if(r.done)r.done.finally(()=>{active--});else active--;
 return r;
}
async function startRun(org,onStart){
 if(stopping)return {busy:true};
 const lock=await takeLock(org);
 if(!lock)return {busy:true};
 let id,s;
 try{
  await q(STOPPED,[org]);
  s=await settings.read(org);
  if(await runsToday(org)>=s.runsPerDay){await lock.free();return {limit:s.runsPerDay}}
  id=await tx(async run=>{if(onStart)await onStart(run);return (await run('INSERT INTO ingest_runs(organization_id) VALUES($1) RETURNING id',[org]))[0].id});
 }catch(e){await lock.free();throw e}
 const done=(async()=>{
  const report={newPosts:0,added:0,problems:[]},halted=()=>stopping||lock.lost;
  let status='done';
  try{
   const full=problem(s)||await noRoom(org,s,llm.lineup(s.model,s.backupModel));
   // nothing is collected (and paid for) when nothing more can be read today
   if(full)report.problems.push(full);
   else{
    const most=(await limits.of(org)).maxSources??Infinity; // a plan lowered later holds even for sources already added
    await collect(org,s,(await q('SELECT id,kind,value FROM sources WHERE organization_id=$1 AND active ORDER BY id',[org])).slice(0,most),report,halted);
    await read(org,s,report,halted);
   }
   if(report.problems.length)status='problems';
   if(halted())status='stopped';
  }catch(e){status='failed';report.problems.push('The run stopped unexpectedly.');console.error('Ingestion run:',e)}
  try{await q('UPDATE ingest_runs SET status=$2,new_posts=$3,added=$4,message=$5,finished_at=now() WHERE id=$1 AND organization_id=$6',
   [id,status,report.newPosts,report.added,[...new Set(report.problems)].join(' ').slice(0,1000)||null,org])}
  finally{await lock.free()}
 })().catch(e=>console.error('Ingestion run:',e.message)).finally(()=>{if(current.get(org)===done)current.delete(org)});
 current.set(org,done);
 return {done};
}
// Before the app closes: start nothing new and give the posts being read time to be saved.
async function stop(wait=25000){
 stopping=true;
 if(current.size)await Promise.race([Promise.all(current.values()),new Promise(r=>setTimeout(r,wait).unref())]);
}

// Runs by itself when due. Checking often and comparing with the last run survives restarts.
// Workspaces are handled one after another, so Apify and the AI see one workspace at a time.
async function tickOne(org){
 await tidy(org);
 const s=await settings.read(org);
 if(!s.intervalHours||problem(s))return;
 if(!await one('SELECT 1 FROM sources WHERE organization_id=$1 AND active LIMIT 1',[org]))return;
 const last=await one('SELECT started_at FROM ingest_runs WHERE organization_id=$1 ORDER BY id DESC LIMIT 1',[org]);
 if(last&&Date.now()-last.started_at.getTime()<s.intervalHours*36e5)return;
 const started=await start(org);
 if(started.done)await started.done; // the next workspace waits for this run to finish
}
async function tick(){
 // only workspaces that may work: not the platform one, not read-only, locked or switched off
 for(const g of await q('SELECT id,status,trial_ends_at,paid_until FROM organizations WHERE NOT is_platform ORDER BY id')){
  if(!works(accessState(g).state))continue;
  const id=g.id;
  try{await tickOne(id)}catch(e){console.error(`Scheduler (workspace ${id}):`,e.message)}
 }
}
function schedule(){
 const every=+process.env.INGEST_TICK_MS||(process.env.NODE_ENV==='test'?0:5*60000);
 let busy=false; // a slow round is never started twice
 if(every)setInterval(async()=>{if(busy)return;busy=true;try{await tick()}catch(e){console.error('Scheduler:',e.message)}finally{busy=false}},every).unref();
}
module.exports={start,stop,tidy,schedule,tick,problem,spentToday,contentHash};
