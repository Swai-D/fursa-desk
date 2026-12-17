// Watched sources, team members and the audit log.
const bcrypt=require('bcryptjs');
const {q,one,tx,logged}=require('../db'),{fail,wrap,id,text,flag}=require('../http'),{allow}=require('../auth'),{ROLES}=require('../permissions'),SEC=require('../security'),audit=require('../audit'),limits=require('../limits');

// "@Name", "#Tag" or a plain name; stored without the sign, in lower case.
function source(kind,value){
 if(!['account','hashtag'].includes(kind))fail(400,'Kind must be account or hashtag');
 const v=text(value,'Name',{max:101,required:true}).replace(/^[@#]/,'').toLowerCase();
 const ok=kind==='account'?/^[a-z0-9._]{1,30}$/.test(v):/^[\p{L}\p{N}_]{1,100}$/u.test(v);
 if(!ok)fail(400,kind==='account'?'An Instagram account name has up to 30 letters, numbers, dots or underscores':'A hashtag has only letters, numbers and underscores');
 return v;
}
const role=v=>{if(!ROLES.includes(v))fail(400,'Role must be one of: '+ROLES.join(', '));return v};
const email=v=>{const s=text(v,'Email',{required:true}).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))fail(400,'Enter a valid email address');return s};
const password=(v,mail)=>{const problem=SEC.passwordProblem(v,mail);if(problem)fail(400,problem);return bcrypt.hash(v,12)};
const USER='id,name,email,role,active,must_change_password';

module.exports=app=>{
 app.get('/api/sources',allow('data.read'),wrap(async(req,res)=>res.json(await q('SELECT id,kind,value,active FROM sources WHERE organization_id=$1 ORDER BY kind,value',[req.org]))));
 app.post('/api/sources',allow('sources.manage'),wrap(async(req,res)=>{
  const value=source(req.body.kind,req.body.value);
  const most=(await limits.of(req.org)).maxSources;
  // counted and added under one lock, so two requests at once cannot both pass the limit
  const row=await tx(async run=>{
   await run('SELECT pg_advisory_xact_lock(5,$1)',[req.org]);
   if(most!==undefined&&+(await run('SELECT count(*) AS n FROM sources WHERE organization_id=$1',[req.org]))[0].n>=most)fail(400,`Your plan allows ${most} sources. Remove one, or ask Odessa Lab for more.`);
   const [r]=await run('INSERT INTO sources(organization_id,kind,value) VALUES($3,$1,$2) ON CONFLICT DO NOTHING RETURNING id,kind,value,active',[req.body.kind,value,req.org]);
   if(r)await audit(req.user,'create','source',r.id,{kind:r.kind,value},run);
   return r;
  })||fail(409,'This source is already in the list');
  res.status(201).json(row);
 }));
 app.patch('/api/sources/:id',allow('sources.manage'),wrap(async(req,res)=>{
  const row=await logged('UPDATE sources SET active=$2 WHERE id=$1 AND organization_id=$3 RETURNING id,kind,value,active',[id(req.params.id),flag(req.body.active,'Active'),req.org],
   (r,run)=>audit(req.user,'update','source',r.id,{active:r.active},run))||fail(404,'Source not found');
  res.json(row);
 }));
 app.delete('/api/sources/:id',allow('sources.manage'),wrap(async(req,res)=>{
  await logged('DELETE FROM sources WHERE id=$1 AND organization_id=$2 RETURNING id,kind,value',[id(req.params.id),req.org],
   (r,run)=>audit(req.user,'delete','source',r.id,{kind:r.kind,value:r.value},run))||fail(404,'Source not found');
  res.json({ok:true});
 }));

 app.get('/api/users',allow('users.manage'),wrap(async(req,res)=>res.json(await q(`SELECT ${USER} FROM users WHERE organization_id=$1 ORDER BY id`,[req.org]))));
 // A new person gets a temporary password and must replace it at first sign-in.
 app.post('/api/users',allow('users.manage'),wrap(async(req,res)=>{
  const name=text(req.body.name,'Name',{required:true}),mail=email(req.body.email),r=role(req.body.role),hash=await password(req.body.password,mail);
  const row=await logged(`INSERT INTO users(organization_id,name,email,role,password_hash,must_change_password) VALUES($5,$1,$2,$3,$4,TRUE) ON CONFLICT DO NOTHING RETURNING ${USER}`,[name,mail,r,hash,req.org],
   (u,run)=>audit(req.user,'create','user',u.id,{email:mail,role:r},run))||fail(409,'That email is already used');
  res.status(201).json(row);
 }));
 app.patch('/api/users/:id',allow('users.manage'),wrap(async(req,res)=>{
  const uid=id(req.params.id),known=await one('SELECT email FROM users WHERE id=$1 AND organization_id=$2',[uid,req.org])||fail(404,'Person not found');
  const given=k=>req.body[k]!==undefined;
  const name=given('name')?text(req.body.name,'Name',{required:true}):null;
  const r=given('role')?role(req.body.role):null;
  const active=given('active')?flag(req.body.active,'Active'):null;
  const reset=given('password');
  if(reset&&uid===req.user.id)fail(400,'Change your own password from the sign-in page');
  const hash=reset?await password(req.body.password,known.email):null;
  const row=await tx(async run=>{
   // one change to people at a time, so two requests cannot both remove the last owner
   await run('SELECT pg_advisory_xact_lock(1,$1)',[req.org]);
   // only the values that were sent are written, so an older copy never overwrites a newer change
   const [updated]=await run(`UPDATE users SET name=coalesce($2,name),role=coalesce($3,role),active=coalesce($4,active),
     password_hash=coalesce($5,password_hash),must_change_password=must_change_password OR $6 WHERE id=$1 AND organization_id=$7 RETURNING ${USER}`,[uid,name,r,active,hash,reset,req.org]);
   const [{owners}]=await run("SELECT count(*)::int AS owners FROM users WHERE role='owner' AND active AND organization_id=$1",[req.org]);
   if(!owners)fail(400,'There must always be at least one active owner');
   if(reset||!updated.active)await run('DELETE FROM auth_sessions WHERE user_id=$1',[uid]); // the person was found in this workspace above
   await audit(req.user,'update','user',uid,{role:updated.role,active:updated.active,passwordReset:reset},run);
   return updated;
  });
  res.json(row);
 }));

 app.get('/api/audit',allow('audit.read'),wrap(async(req,res)=>{
  const limit=Math.min(Math.max(parseInt(req.query.limit,10)||100,1),200),offset=Math.min(Math.max(parseInt(req.query.offset,10)||0,0),1e6);
  res.json(await q(`SELECT a.id,CASE WHEN u.id IS NULL THEN NULL ELSE a.user_id END AS user_id,u.name AS user_name,a.action,a.entity,a.entity_id,a.details,a.created_at FROM audit_log a LEFT JOIN users u ON u.id=a.user_id AND u.organization_id=a.organization_id WHERE a.organization_id=$1 ORDER BY a.id DESC LIMIT ${limit} OFFSET ${offset}`,[req.org]));
 }));
};
