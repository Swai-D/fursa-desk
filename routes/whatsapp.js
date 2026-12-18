// A person adds their own WhatsApp number. It counts only after they type back a code we sent to it,
// so nobody can make Fursa Desk message someone else's phone.
const crypto=require('node:crypto');
const {one,q,tx}=require('../db'),{wrap,fail}=require('../http'),audit=require('../audit'),limits=require('../limits'),whatsapp=require('../whatsapp');
const CODES_PER_HOUR=3,CODES_PER_DAY=10,CODES_PER_NUMBER=2,TRIES=5,MINUTES=10;
const hash=(code,userId)=>crypto.createHash('sha256').update(`${code}:${userId}:${process.env.JWT_SECRET}`).digest('hex');

// what the settings page needs, never the full number
async function state(org,userId){
 const u=await one('SELECT alerts_fit AS fit,alerts_deadlines AS deadlines,alert_channel AS channel,whatsapp_number AS number FROM users WHERE id=$1 AND organization_id=$2',[userId,org]);
 const waiting=await one('SELECT 1 AS yes FROM whatsapp_codes WHERE organization_id=$1 AND user_id=$2 AND expires_at>now() AND tries<$3',[org,userId,TRIES]);
 return {fit:u.fit,deadlines:u.deadlines,channel:u.channel,emailOn:require('../mail').ready(),
  whatsapp:{configured:whatsapp.ready(),number:whatsapp.mask(u.number),verified:!!u.number,codeWaiting:!!waiting}};
}
module.exports=app=>{
 app.get('/api/me/alerts',wrap(async(req,res)=>res.json(await state(req.org,req.user.id))));
 app.put('/api/me/alerts',wrap(async(req,res)=>{
  const {fit,deadlines,channel}=req.body||{};
  if(typeof fit!=='boolean'||typeof deadlines!=='boolean')fail(400,'fit and deadlines must each be true or false');
  if(channel!==undefined&&!['whatsapp','email','both'].includes(channel))fail(400,'channel must be whatsapp, email or both');
  await q('UPDATE users SET alerts_fit=$3,alerts_deadlines=$4,alert_channel=COALESCE($5,alert_channel) WHERE id=$1 AND organization_id=$2',[req.user.id,req.org,fit,deadlines,channel??null]);
  res.json(await state(req.org,req.user.id));
 }));

 // step 1: send a code to the number
 app.post('/api/me/whatsapp',wrap(async(req,res)=>{
  if(!whatsapp.ready())fail(503,'WhatsApp is not set up on this server yet. Alerts come by email.');
  const number=whatsapp.normalise(req.body?.number),plan=await limits.of(req.org),code=String(crypto.randomInt(100000,1000000)),fingerprint=whatsapp.fingerprint(number);
  const {id}=await tx(async run=>{
   await run('SELECT pg_advisory_xact_lock(6,1)'); // counted and logged one at a time
   const n=async(sql,args)=>+((await run(sql,args))[0].n);
   if(await n("SELECT count(*) AS n FROM message_log WHERE organization_id=$1 AND user_id=$2 AND kind='code' AND created_at>=now()-interval '1 hour'",[req.org,req.user.id])>=CODES_PER_HOUR)fail(429,'Too many codes. Try again in an hour.');
   if(await n("SELECT count(*) AS n FROM message_log WHERE organization_id=$1 AND user_id=$2 AND kind='code' AND created_at>=now()-interval '24 hours'",[req.org,req.user.id])>=CODES_PER_DAY)fail(429,'Too many codes today. Try again tomorrow.');
   // one number cannot be flooded with codes, whoever asks (the same number in any workspace)
   if(await n("SELECT count(*) AS n FROM message_log /* global: codes to one number are limited across every workspace */ WHERE kind='code' AND number_hash=$1 AND created_at>=now()-interval '24 hours'",[fingerprint])>=CODES_PER_NUMBER)fail(429,'Too many codes were sent to that number today. Try again tomorrow.');
   const claimed=await whatsapp.claim(run,{org:req.org,userId:req.user.id,kind:'code',cap:plan.whatsappPerDay??Infinity,numberHash:fingerprint});
   if(!claimed)fail(429,'WhatsApp is at its limit for today. Alerts come by email, try again tomorrow.');
   await run('DELETE FROM whatsapp_codes WHERE organization_id=$1 AND user_id=$2',[req.org,req.user.id]);
   const [row]=await run("INSERT INTO whatsapp_codes(organization_id,user_id,number,code_hash,expires_at) VALUES($1,$2,$3,$4,now()+make_interval(mins=>$5)) RETURNING id",[req.org,req.user.id,number,hash(code,req.user.id),MINUTES]);
   return {id:row.id};
  });
  try{await whatsapp.sendCode(number,code)}
  catch(e){
   console.error('WhatsApp code failed:',e.message);
   // no answer in time: it may still arrive, so the code and its count stay. A refusal frees both.
   if(whatsapp.timedOut(e))return res.json({sent:true,minutes:MINUTES,slow:true});
   await q('DELETE FROM whatsapp_codes WHERE id=$1 AND organization_id=$2',[id,req.org]);
   // the count stays, so a person cannot keep asking with numbers that fail
   fail(502,'WhatsApp could not send the code. Check the number, and that it uses WhatsApp, then try again.');
  }
  res.json({sent:true,minutes:MINUTES});
 }));

 // step 2: type the code back
 app.post('/api/me/whatsapp/verify',wrap(async(req,res)=>{
  const typed=String(req.body?.code??'').replace(/\s/g,'');
  if(!/^\d{6}$/.test(typed))fail(400,'The code has 6 digits');
  await tx(async run=>{
   const [row]=await run('SELECT id,number,code_hash,tries FROM whatsapp_codes WHERE organization_id=$1 AND user_id=$2 AND expires_at>now() ORDER BY id DESC LIMIT 1 FOR UPDATE',[req.org,req.user.id]);
   if(!row)fail(400,'No code is waiting. Ask for a new one.');
   if(row.tries>=TRIES)fail(400,'Too many wrong codes. Ask for a new one.');
   const ok=crypto.timingSafeEqual(Buffer.from(hash(typed,req.user.id)),Buffer.from(row.code_hash));
   if(!ok){await run('UPDATE whatsapp_codes SET tries=tries+1 WHERE id=$1 AND organization_id=$2',[row.id,req.org]);return {wrong:true}}
   await run('UPDATE users SET whatsapp_number=$3,whatsapp_verified_at=now() WHERE id=$1 AND organization_id=$2',[req.user.id,req.org,row.number]);
   await run('DELETE FROM whatsapp_codes WHERE organization_id=$1 AND user_id=$2',[req.org,req.user.id]);
   await audit(req.user,'update','whatsapp',req.user.id,{verified:true},run);
   return {};
  }).then(r=>{if(r.wrong)fail(400,'That code is not right.')});
  res.json(await state(req.org,req.user.id));
 }));

 // remove the number: alerts come by email again
 app.delete('/api/me/whatsapp',wrap(async(req,res)=>{
  await tx(async run=>{
   await run('UPDATE users SET whatsapp_number=NULL,whatsapp_verified_at=NULL WHERE id=$1 AND organization_id=$2',[req.user.id,req.org]);
   await run('DELETE FROM whatsapp_codes WHERE organization_id=$1 AND user_id=$2',[req.org,req.user.id]);
   await audit(req.user,'update','whatsapp',req.user.id,{removed:true},run);
  });
  res.json(await state(req.org,req.user.id));
 }));
};
