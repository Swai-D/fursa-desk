// One collection run: fetch new posts, drop repeats, let Claude read them, fill the Inbox.
const crypto=require('crypto');
const {pool,q,one,tx}=require('../db'),settings=require('../settings'),{addToInbox}=require('../inbox');
const source=require('./apify'),claude=require('./analyse');
const LOCK=3,MAX_ATTEMPTS=3,PER_RUN=100,GIVE_UP_AFTER=2;
// days are counted in the founder's time zone
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Dar_es_Salaam'}).format(new Date());
const spentToday=async()=>+(await one("SELECT coalesce(sum(cost_usd),0) AS usd FROM ai_usage WHERE (created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date=$1",[today()])).usd;
const ready=()=>source.ready()&&claude.ready();

// Apify charges for every run, so the number of runs in a day is limited too.
const runsToday=async()=>+(await one("SELECT count(*) AS n FROM ingest_runs WHERE (started_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date=$1",[today()])).n;
// Why no more posts can be read today, or null.
async function noRoom(s){
 const next=claude.nextCallCost(s.model);
 if(next>s.dailyCapUsd)return `The daily limit is too low to read even one post with this model. It needs at least US$ ${(Math.ceil(next*100)/100).toFixed(2)}.`;
 return await spentToday()+next>s.dailyCapUsd?'Daily cost limit reached. Waiting posts are read tomorrow.':null;
}

// Captions are often reused ("Applications are open, link in bio"), so the picture's file name counts too.
// Picture addresses change on every visit; the file name in them does not.
const fileName=address=>{try{return new URL(address).pathname.split('/').pop()}catch{return ''}};
const contentHash=post=>{
 const words=post.caption.toLowerCase().replace(/\s+/g,' ').trim(),picture=fileName(post.imageUrls?.[0]);
 return crypto.createHash('sha256').update(picture?words+'|'+picture:words.length>=40?words:post.url).digest('hex');
};
const clean=text=>text.replace(/\0/g,'').toWellFormed();

async function collect(s,sources,report,halted){
 for(const src of sources){
  if(halted())return;
  try{
   for(const post of await source.fetchPosts(src,{limit:s.postsPerSource,maxAgeDays:s.maxAgeDays})){
    if(post.postedAt&&Date.now()-Date.parse(post.postedAt)>s.maxAgeDays*864e5)continue;
    const added=await q(`INSERT INTO raw_posts(url,caption,image_urls,posted_at,source_id,content_hash,author)
     VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
     [post.url,clean(post.caption),JSON.stringify(post.imageUrls),post.postedAt,src.id,contentHash(post),post.author]);
    report.newPosts+=added.length;
   }
  }catch(e){report.problems.push(`${src.kind==='hashtag'?'#':'@'}${src.value}: ${e.message}`)}
 }
}

const mark=(post,status,note,run=q)=>run('UPDATE raw_posts SET status=$2,note=$3 WHERE id=$1',[post.id,status,note]);
async function read(s,report,halted){
 const waiting=await q(`SELECT * FROM raw_posts WHERE status='new' ORDER BY attempts,posted_at DESC NULLS LAST,id LIMIT ${PER_RUN}`);
 let troubles=0;
 for(const post of waiting){
  if(halted())return;
  const full=await noRoom(s);
  if(full){report.problems.push(full);return}
  const spend=(input,output,usd)=>q('INSERT INTO ai_usage(raw_post_id,model,input_tokens,output_tokens,cost_usd) VALUES($1,$2,$3,$4,$5)',[post.id,s.model,input,output,usd]);
  try{
   const found=await claude.analyse(post,{model:s.model,profile:s.profile,today:today()},u=>spend(u.input,u.output,u.cost));
   troubles=0;
   if(!found.is_opportunity||!found.title){await mark(post,'skipped','Not an opportunity');continue}
   if(found.deadline&&found.deadline<today()){await mark(post,'skipped','Deadline already passed');continue}
   // the opportunity and the post's mark are saved together, so a crash cannot make it be read again
   const row=await addToInbox({...found,organisation:found.organisation||(post.author?'@'+post.author:'Not stated'),
    description:clean(String(post.caption||'').slice(0,20000))||null,source_post_id:post.id},'instagram',run=>mark(post,'added',null,run));
   if(row)report.added++;else await mark(post,'skipped','Already in Fursa Desk');
  }catch(e){
   const kind=claude.failure(e);
   if(kind==='refused'){report.problems.push(`Claude API: error ${e.status}. Check the key and your credit.`);console.error('Claude API:',e.message);return}
   console.error(`Post ${post.id}:`,e.message);
   // no answer came back, but it may still be billed: count the worst case against the daily limit
   if(claude.timedOut(e))await spend(0,0,claude.nextCallCost(s.model)*(claude.RETRIES+1));
   await q(`UPDATE raw_posts SET attempts=attempts+1,note=$2,status=CASE WHEN attempts+1>=${MAX_ATTEMPTS} THEN 'failed' ELSE 'new' END WHERE id=$1`,[post.id,String(e.message).slice(0,300).toWellFormed()]);
   report.problems.push('A post could not be analysed. It will be tried again.');
   // two server or network errors in a row mean the service is in trouble, not the posts
   if(kind==='unavailable'&&++troubles>=GIVE_UP_AFTER){report.problems.push('The Claude API is not answering. Trying again next run.');return}
  }
 }
}

// The run holds a database lock on its own connection. It also holds when two copies of the app overlap during a deploy.
async function takeLock(){
 const client=await pool.connect();
 const lock={lost:false};
 client.on('error',e=>{lock.lost=true;console.error('Run connection lost:',e.message)}); // without this the app would crash
 let ok=false;
 try{ok=(await client.query('SELECT pg_try_advisory_lock($1) AS ok',[LOCK])).rows[0].ok}
 finally{if(!ok){client.removeAllListeners('error');client.release()}}
 if(!ok)return null;
 lock.free=async()=>{
  let broken=lock.lost;
  if(!broken)await client.query('SELECT pg_advisory_unlock($1)',[LOCK]).catch(()=>{broken=true});
  if(!broken)client.removeAllListeners('error');
  client.release(broken); // a broken connection is thrown away, never reused
 };
 return lock;
}
const STOPPED="UPDATE ingest_runs SET status='stopped',finished_at=now() WHERE status='running'";
// A run cut off by a restart still says "running". If nobody holds the lock, it is over.
async function tidy(){
 if(!await one("SELECT 1 FROM ingest_runs WHERE status='running' LIMIT 1"))return;
 const lock=await takeLock();if(!lock)return;
 try{await q(STOPPED)}finally{await lock.free()}
}

let stopping=false,current=null;
// Starts a run. Returns {done} (a promise), {busy} or {limit}.
// onStart(run) is saved in the same transaction as the new run.
async function start(onStart){
 if(stopping)return {busy:true};
 const lock=await takeLock();
 if(!lock)return {busy:true};
 let id,s;
 try{
  await q(STOPPED);
  s=await settings.read();
  if(await runsToday()>=s.runsPerDay){await lock.free();return {limit:s.runsPerDay}}
  id=await tx(async run=>{if(onStart)await onStart(run);return (await run('INSERT INTO ingest_runs DEFAULT VALUES RETURNING id'))[0].id});
 }catch(e){await lock.free();throw e}
 const done=(async()=>{
  const report={newPosts:0,added:0,problems:[]},halted=()=>stopping||lock.lost;
  let status='done';
  try{
   const full=await noRoom(s);
   // nothing is collected (and paid for) when nothing more can be read today
   if(full)report.problems.push(full);
   else{
    await collect(s,await q('SELECT id,kind,value FROM sources WHERE active ORDER BY id'),report,halted);
    await read(s,report,halted);
   }
   if(report.problems.length)status='problems';
   if(halted())status='stopped';
  }catch(e){status='failed';report.problems.push('The run stopped unexpectedly.');console.error('Ingestion run:',e)}
  try{await q('UPDATE ingest_runs SET status=$2,new_posts=$3,added=$4,message=$5,finished_at=now() WHERE id=$1',
   [id,status,report.newPosts,report.added,[...new Set(report.problems)].join(' ').slice(0,1000)||null])}
  finally{await lock.free()}
 })().catch(e=>console.error('Ingestion run:',e.message));
 current=done;
 return {done};
}
// Before the app closes: start nothing new and give the post being read time to be saved.
async function stop(wait=25000){
 stopping=true;
 if(current)await Promise.race([current,new Promise(r=>setTimeout(r,wait).unref())]);
}

// Runs by itself when due. Checking often and comparing with the last run survives restarts.
async function tick(){
 await tidy();
 const s=await settings.read();
 if(!s.intervalHours||!ready())return;
 if(!await one('SELECT 1 FROM sources WHERE active LIMIT 1'))return;
 const last=await one('SELECT started_at FROM ingest_runs ORDER BY id DESC LIMIT 1');
 if(last&&Date.now()-last.started_at.getTime()<s.intervalHours*36e5)return;
 await start();
}
function schedule(){
 const every=+process.env.INGEST_TICK_MS||(process.env.NODE_ENV==='test'?0:5*60000);
 if(every)setInterval(()=>tick().catch(e=>console.error('Scheduler:',e.message)),every).unref();
}
module.exports={start,stop,tidy,schedule,ready,spentToday,contentHash};
