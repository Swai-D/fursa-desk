// Odessa Lab's own pages: create workspaces, see who is on a plan, record payments, switch workspaces on and off.
// Platform admins see counts and dates, never a customer's opportunities, files, profile or drafts,
// and there is no "sign in as the customer". Every action is written to the customer's own log and to the platform log.
const crypto=require('crypto'),bcrypt=require('bcryptjs');
const {q,one,tx}=require('../db'),{fail,wrap,id,text,date}=require('../http'),{platformOnly}=require('../auth'),audit=require('../audit');
const {accessState}=require('../workspace'),limits=require('../limits'),budget=require('../budget'),secrets=require('../secrets'),settings=require('../settings'),llm=require('../ingest/llm');

const email=v=>{const s=text(v,'Owner email',{required:true,max:200}).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))fail(400,'Enter a valid email address');return s};
// 14 characters, no look-alikes (0/O, 1/l/I). Shown once; the owner must change it at first sign-in.
const ALPHABET='abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const tempPassword=()=>Array.from(crypto.randomBytes(14),b=>ALPHABET[b%ALPHABET.length]).join('');
const days=(v,label,max=90)=>{if(!Number.isInteger(v)||v<1||v>max)fail(400,`${label} must be a whole number from 1 to ${max}`);return v};

const LIST=`/* global: a platform admin sees counts and dates for each workspace, never its rows */
 SELECT g.id,g.name,g.status,g.signup,g.trial_ends_at,g.paid_until,g.created_at,g.limits,
  (SELECT coalesce(sum(a.cost_usd),0)::float FROM ai_usage a WHERE a.organization_id=g.id AND (a.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date=(now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date) AS spent_today_usd,
  (SELECT coalesce(sum(a.cost_usd),0)::float FROM ai_usage a WHERE a.organization_id=g.id AND date_trunc('month',a.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')=date_trunc('month',now() AT TIME ZONE 'Africa/Dar_es_Salaam')) AS spent_month_usd,
  (SELECT count(*)::int FROM users u WHERE u.organization_id=g.id AND u.active) AS people,
  (SELECT count(*)::int FROM opportunities o WHERE o.organization_id=g.id) AS opportunities,
  (SELECT max(s.last_activity) FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE u.organization_id=g.id) AS last_active,
  (SELECT coalesce(json_agg(json_build_object('name',u.name,'email',u.email) ORDER BY u.id),'[]'::json) FROM users u WHERE u.organization_id=g.id AND u.role='owner' AND u.active) AS owners
 FROM organizations g WHERE NOT g.is_platform`;
const num=p=>({...p,amount_tzs:Number(p.amount_tzs)});
const shape=r=>({...r,...accessState(r)});

// The workspace must exist and must not be the platform one.
const target=async(oid,run=q)=>(await run('SELECT * FROM organizations WHERE id=$1 AND NOT is_platform',[oid]))[0]||fail(404,'Workspace not found');
// one action, written in two places: the customer sees it in their own log
const record=(run,req,oid,action,details)=>Promise.all([
 audit({organization_id:oid,id:req.user.id},'platform.'+action,'workspace',oid,{...details,by:'Odessa Lab'},run),
 audit(req.user,'platform.'+action,'workspace',oid,details,run)]);

// the technical settings of one workspace: never its profile
const tech=async oid=>{const s=await settings.read(oid);return Object.fromEntries(settings.TECH.map(k=>[k,s[k]]))};

module.exports=app=>{
 // Keys and sender settings for the whole app. They are saved encrypted and never returned: only "set" and where it comes from.
 app.get('/api/platform/keys',platformOnly,wrap(async(req,res)=>res.json({canStore:secrets.canStore(),keys:secrets.status()})));
 app.put('/api/platform/keys/:name',platformOnly,wrap(async(req,res)=>{
  const name=String(req.params.name);if(!secrets.NAMES[name])fail(404,'Unknown key');
  if(!secrets.canStore())fail(400,'Set ENCRYPTION_KEY on the server first (32 characters or more). Keys cannot be saved on this page without it.');
  const why=secrets.check(name,req.body?.value);if(why)fail(400,why);
  await secrets.set(name,req.body.value,req.user.id);
  await audit(req.user,'platform.set_key','key',null,{name}); // the value is never written to a log
  res.json({keys:secrets.status()});
 }));
 app.delete('/api/platform/keys/:name',platformOnly,wrap(async(req,res)=>{
  const name=String(req.params.name);if(!secrets.NAMES[name])fail(404,'Unknown key');
  await secrets.clear(name);
  await audit(req.user,'platform.clear_key','key',null,{name});
  res.json({keys:secrets.status()});
 }));

 // the technical settings of a workspace: AI models, schedule, how much it reads. Owners cannot change these.
 app.get('/api/platform/workspaces/:id/settings',platformOnly,wrap(async(req,res)=>{
  const oid=id(req.params.id);await target(oid);
  res.json({settings:await tech(oid),plan:await limits.of(oid),models:Object.entries(llm.MODELS).map(([k,m])=>({id:k,label:m.label,provider:llm.PROVIDERS[m.provider].name}))});
 }));
 app.put('/api/platform/workspaces/:id/settings',platformOnly,wrap(async(req,res)=>{
  const oid=id(req.params.id);
  const fields=await tx(async run=>{
   await target(oid,run);
   const f=await settings.write(oid,req.body,run,'platform');
   await record(run,req,oid,'set_settings',{fields:f});
   return f;
  });
  res.json({fields,settings:await tech(oid)});
 }));

 app.get('/api/platform/workspaces',platformOnly,wrap(async(req,res)=>{
  res.json((await q(LIST+' ORDER BY g.id DESC')).map(shape));
 }));

 app.post('/api/platform/workspaces',platformOnly,wrap(async(req,res)=>{
  const name=text(req.body.name,'Workspace name',{required:true,max:100}),ownerName=text(req.body.ownerName,'Owner name',{required:true,max:100}),
   mail=email(req.body.ownerEmail),trial=days(req.body.trialDays??30,'Trial days');
  const password=tempPassword(),hash=await bcrypt.hash(password,12);
  const made=await tx(async run=>{
   const [g]=await run("INSERT INTO organizations(name,trial_ends_at,limits) VALUES($1,now()+make_interval(days=>$2),$3) RETURNING id,name,trial_ends_at,limits",[name,trial,JSON.stringify(limits.PLAN)]);
   // an empty profile of its own: a new customer never inherits another company's text
   await run("INSERT INTO settings(organization_id,key,value) VALUES($1,'ingest',$2)",[g.id,JSON.stringify({profile:''})]);
   const [u]=await run("INSERT INTO users(organization_id,name,email,role,password_hash,must_change_password) VALUES($1,$2,$3,'owner',$4,TRUE) ON CONFLICT DO NOTHING RETURNING id",[g.id,ownerName,mail,hash]);
   if(!u)fail(409,'That email is already used');
   await record(run,req,g.id,'create',{name,owner:mail,trialDays:trial});
   return g;
  });
  res.status(201).json({workspace:made,ownerEmail:mail,temporaryPassword:password});
 }));

 // what a workspace may use. Only Odessa Lab sets this; owners can only go lower.
 app.post('/api/platform/workspaces/:id/limits',platformOnly,wrap(async(req,res)=>{
  const oid=id(req.params.id),{set,unset}=limits.clean(req.body),change={...set,...(unset.length?{removed:unset}:{})};
  const row=await tx(async run=>{
   await target(oid,run);
   const [r]=await run("UPDATE organizations SET limits=(limits-$3::text[])||$2::jsonb WHERE id=$1 AND NOT is_platform RETURNING limits",[oid,JSON.stringify(set),unset]);
   await record(run,req,oid,'set_limits',change);
   return r;
  });
  res.json(row);
 }));
 // money spent on AI today by everyone together, against the total limit
 app.get('/api/platform/usage',platformOnly,wrap(async(req,res)=>res.json({todayUsd:await budget.spentAll(),ceilingUsd:limits.ceiling()})));

 // a lost temporary password: a new one, shown once. The old one and all sessions stop working.
 app.post('/api/platform/workspaces/:id/reset-owner',platformOnly,wrap(async(req,res)=>{
  const oid=id(req.params.id),mail=email(req.body.ownerEmail),password=tempPassword(),hash=await bcrypt.hash(password,12);
  await tx(async run=>{
   await target(oid,run);
   const [u]=await run("UPDATE users SET password_hash=$3,must_change_password=TRUE WHERE organization_id=$1 AND lower(email)=lower($2) AND role='owner' RETURNING id",[oid,mail,hash]);
   if(!u)fail(404,'No owner with that email in this workspace');
   await run('DELETE FROM auth_sessions WHERE user_id=$1',[u.id]);
   await record(run,req,oid,'reset_owner_password',{owner:mail});
  });
  res.json({ownerEmail:mail,temporaryPassword:password});
 }));

 app.post('/api/platform/workspaces/:id/suspend',platformOnly,wrap(async(req,res)=>{
  const oid=id(req.params.id);
  await tx(async run=>{
   await target(oid,run);
   await run("UPDATE organizations SET status='suspended' WHERE id=$1 AND NOT is_platform",[oid]);
   // their sessions are deleted now, not only refused later
   await run('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE organization_id=$1)',[oid]);
   await record(run,req,oid,'suspend',{});
  });
  res.json({ok:true});
 }));
 app.post('/api/platform/workspaces/:id/reactivate',platformOnly,wrap(async(req,res)=>{
  const oid=id(req.params.id);
  await tx(async run=>{await target(oid,run);await run("UPDATE organizations SET status='active' WHERE id=$1 AND NOT is_platform",[oid]);await record(run,req,oid,'reactivate',{})});
  res.json({ok:true});
 }));

 // more trial days, counted from today or from the end of the trial, whichever is later
 app.post('/api/platform/workspaces/:id/trial',platformOnly,wrap(async(req,res)=>{
  const oid=id(req.params.id),extra=days(req.body.days,'Days');
  const row=await tx(async run=>{
   const g=await target(oid,run);
   if(g.paid_until)fail(400,'This workspace is on a paid plan. Record a payment instead.');
   const [r]=await run('UPDATE organizations SET trial_ends_at=greatest(now(),coalesce(trial_ends_at,now()))+make_interval(days=>$2) WHERE id=$1 AND NOT is_platform RETURNING trial_ends_at',[oid,extra]);
   await record(run,req,oid,'extend_trial',{days:extra,trialEndsAt:r.trial_ends_at});
   return r;
  });
  res.json(row);
 }));

 app.get('/api/platform/workspaces/:id/payments',platformOnly,wrap(async(req,res)=>{
  const oid=id(req.params.id);await target(oid);
  res.json((await q('SELECT id,amount_tzs,method,reference,paid_until,note,created_at FROM workspace_payments WHERE organization_id=$1 ORDER BY id DESC LIMIT 200',[oid])).map(num)); // the amount is at most 10 billion, safe as a number
 }));
 app.post('/api/platform/workspaces/:id/payments',platformOnly,wrap(async(req,res)=>{
  const oid=id(req.params.id),amount=req.body.amountTzs;
  if(!Number.isInteger(amount)||amount<1||amount>1e10)fail(400,'Amount must be a whole number of TZS');
  const method=text(req.body.method,'Method',{required:true,max:40}),reference=text(req.body.reference,'Reference',{required:true,max:100}),
   until=date(req.body.paidUntil,'Paid until')||fail(400,'Paid until is required'),note=text(req.body.note,'Note',{max:500});
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'Africa/Dar_es_Salaam'});
  if(until<=today)fail(400,'Paid until must be a future date');
  if(until>new Date(Date.now()+3*366*864e5).toLocaleDateString('en-CA',{timeZone:'Africa/Dar_es_Salaam'}))fail(400,'Paid until is more than 3 years away. Check the date.');
  const pay=await tx(async run=>{
   await target(oid,run);
   // to the end of that day, Tanzania time
   const [p]=await run("INSERT INTO workspace_payments(organization_id,amount_tzs,method,reference,paid_until,note,recorded_by) VALUES($1,$2,$3,$4,($5||' 23:59:59+03')::timestamptz,$6,$7) ON CONFLICT DO NOTHING RETURNING id,amount_tzs,method,reference,paid_until",[oid,amount,method,reference,until,note,req.user.id]);
   if(!p)fail(409,'This receipt is already recorded');
   // a payment can only move the end date later, never earlier (late receipts, two admins at once)
   await run('UPDATE organizations SET paid_until=greatest($2::timestamptz,coalesce(paid_until,$2::timestamptz),coalesce(trial_ends_at,$2::timestamptz)) WHERE id=$1 AND NOT is_platform',[oid,p.paid_until]);
   await record(run,req,oid,'payment',{amountTzs:amount,method,reference,paidUntil:until});
   return p;
  });
  res.status(201).json(num(pay));
 }));
};
