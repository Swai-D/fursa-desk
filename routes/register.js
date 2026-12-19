// Anyone can open a workspace with a free trial (14 days). The page that does it is public, so this file is careful:
// every field is checked, each address and the whole app have a daily limit, and the trial gets the same plan limits as any customer.
const bcrypt=require('bcryptjs'),{ipKeyGenerator}=require('express-rate-limit'),express=require('express');
const {q,one,tx}=require('../db'),{fail,wrap,text}=require('../http'),auth=require('../auth'),SEC=require('../security'),audit=require('../audit'),limits=require('../limits');

const open=()=>process.env.SIGNUP_ENABLED!=='false';
const int=(name,fallback,min,max)=>{const n=Number(process.env[name]);return Number.isInteger(n)&&n>=min&&n<=max?n:fallback};
const trialDays=()=>int('SIGNUP_TRIAL_DAYS',14,1,60);
const perAddress=()=>int('SIGNUP_PER_IP_PER_HOUR',5,1,1000);
const perDay=()=>int('SIGNUP_MAX_PER_DAY',30,1,100000);
const tries=new Map(),HOUR=36e5;
setInterval(()=>{for(const [k,t] of tries)if(Date.now()-t.at>HOUR)tries.delete(k)},HOUR).unref();

module.exports=app=>{
 // what the public pages need to know: is sign-up open, how long is the trial, whom to contact
 // It also says whether this visitor is already signed in, so the public pages need no call that answers 401.
 app.get('/api/signup-info',wrap(async(req,res)=>{
  const me=await auth.currentUser(req);
  res.json({open:open(),trialDays:trialDays(),contact:process.env.SUPPORT_CONTACT||'',signedIn:!!me&&!me.must_change_password,platformAdmin:!!me?.is_platform_admin});
 }));

 app.post('/api/register',express.json({limit:'10kb'}),wrap(async(req,res)=>{
  if(!open())fail(403,'Sign-up is closed for now. Contact Odessa Lab to get a workspace.');
  const b=req.body&&typeof req.body==='object'?req.body:{};
  // a hidden field that people never see; only a script fills it
  if(b.website)fail(400,'Sign-up could not be completed');
  const workspace=text(b.workspaceName,'Company or project name',{required:true,max:100}),name=text(b.name,'Your name',{required:true,max:100});
  if(workspace.length<2)fail(400,'Company or project name needs at least 2 characters');
  if(name.length<2)fail(400,'Your name needs at least 2 characters');
  const mail=text(b.email,'Email',{required:true,max:200}).toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail))fail(400,'Enter a valid email address');
  const bad=SEC.passwordProblem(b.password,mail);if(bad)fail(400,bad);
  if(b.password!==b.passwordAgain)fail(400,'The two passwords are not the same');
  if(b.terms!==true)fail(400,'Accept the terms and the privacy notice to continue');

  // counted once the form is valid, so typing mistakes do not use up the allowance
  const key=ipKeyGenerator(req.ip,56);let t=tries.get(key);
  if(!t||Date.now()-t.at>HOUR){t={n:0,at:Date.now()};tries.set(key,t)}
  if(t.n>=perAddress())fail(429,'Too many workspaces were opened from this connection. Try again in an hour.');
  const today=+(await one("SELECT count(*) AS n FROM organizations /* global: the daily sign-up limit counts every workspace */ WHERE signup='self' AND created_at>=date_trunc('day',now() AT TIME ZONE 'Africa/Dar_es_Salaam') AT TIME ZONE 'Africa/Dar_es_Salaam'")).n;
  if(today>=perDay())fail(429,'New sign-ups are paused for today. Try again tomorrow.');
  t.n++;

  const hash=await bcrypt.hash(b.password,12),days=trialDays();
  const user=await tx(async run=>{
   const [g]=await run("INSERT INTO organizations(name,trial_ends_at,limits,signup) VALUES($1,now()+make_interval(days=>$2),$3,'self') RETURNING id",[workspace,days,JSON.stringify(limits.PLAN)]);
   // an empty profile of its own: a new customer never inherits another company's text
   await run("INSERT INTO settings(organization_id,key,value) VALUES($1,'ingest',$2)",[g.id,JSON.stringify({profile:''})]);
   const [u]=await run("INSERT INTO users(organization_id,name,email,role,password_hash,must_change_password,terms_accepted_at) VALUES($1,$2,$3,'owner',$4,FALSE,now()) ON CONFLICT DO NOTHING RETURNING id,organization_id,name,email,role",[g.id,name,mail,hash]);
   if(!u)fail(409,'That email is already used. Sign in instead.');
   await audit(u,'self_signup','workspace',g.id,{trialDays:days},run);
   return u;
  });
  await auth.startSession(res,user.id);
  res.status(201).json({ok:true,trialDays:days});
 }));
};
