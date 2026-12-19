// Sign in, sessions that lock after 15 idle minutes, and the permission check.
const crypto=require('crypto'),bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken'),{ipKeyGenerator}=require('express-rate-limit');
const {accessState}=require('./workspace'),{q,one,tx}=require('./db'),{fail,wrap}=require('./http'),{can}=require('./permissions'),SEC=require('./security'),audit=require('./audit');
// secure cookies and HSTS unless this is clearly a local or test run
const PROD=!['development','test'].includes(process.env.NODE_ENV);
const SECRET=process.env.JWT_SECRET;
const IDLE_MS=15*60*1000;
const COOKIE='fursa_session';
const cookieOptions={httpOnly:true,sameSite:'lax',secure:PROD,path:'/'};
const DUMMY=bcrypt.hashSync('not-a-real-password',12);

// Failed sign-ins are counted per address (8) and per account (40) over 10 minutes.
// Checking a password is slow on purpose, so only a few are checked at once; the rest wait in a short line.
const CHECKS=2,LINE=20,waiting=[];let checking=0;
async function inTurn(work){
 if(checking<CHECKS)checking++;else await new Promise(go=>waiting.push(go));
 try{return await work()}finally{const next=waiting.shift();if(next)next();else checking--}
}
const tries=new Map(),WINDOW=6e5;
const counter=key=>{let t=tries.get(key);if(!t||Date.now()-t.at>WINDOW){t={n:0,at:Date.now()};tries.set(key,t)}return t};
setInterval(()=>{for(const [k,t] of tries)if(Date.now()-t.at>WINDOW)tries.delete(k)},WINDOW).unref();

// The signed-in person for this request, or null. Read from the database every time,
// so deactivating someone or changing a role works at once.
async function currentUser(req){
 let token;try{token=jwt.verify(req.cookies[COOKIE],SECRET,{algorithms:['HS256']})}catch{return null}
 // the workspace is checked every time too: a switched-off or locked workspace ends every session in it at once
 const u=await one('/* global: the session names the person; their workspace is read here, once, for the whole request */ SELECT u.id,u.organization_id,u.name,u.email,u.role,u.must_change_password,u.seen_welcome,u.is_platform_admin,s.id AS session_id,s.last_activity,g.name AS workspace_name,g.status AS workspace_status,g.is_platform,g.trial_ends_at,g.paid_until FROM users u JOIN auth_sessions s ON s.user_id=u.id JOIN organizations g ON g.id=u.organization_id WHERE u.id=$1 AND s.id=$2 AND u.active',[token.id,token.jti]);
 if(!u)return null;
 u.access=accessState({status:u.workspace_status,trial_ends_at:u.trial_ends_at,paid_until:u.paid_until});
 if(['off','locked'].includes(u.access.state))return null;
 if(Date.now()-new Date(u.last_activity).getTime()>=IDLE_MS){await q('DELETE FROM auth_sessions WHERE id=$1',[u.session_id]);return null}
 return u;
}
const publicUser=u=>({id:u.id,name:u.name,email:u.email,role:u.role,mustChangePassword:u.must_change_password,seenWelcome:u.seen_welcome,platformAdmin:!!u.is_platform_admin,
 workspace:u.access?{name:u.workspace_name,...u.access,contact:process.env.SUPPORT_CONTACT||''}:undefined});

// Even in a read-only workspace people can leave, lock the screen and change their own password.
const READ_ONLY_OK=['/api/logout','/api/session/lock','/api/session/activity','/api/me/password','/api/me/guide'];
const signedIn=wrap(async(req,res,next)=>{
 const u=await currentUser(req);
 if(!u)return res.status(401).json({error:'Please sign in',code:'SESSION_EXPIRED'});
 const url=req.originalUrl.split('?')[0];
 // Odessa Lab admins run the platform. They never see or touch customer data, so they get no other API.
 if(u.is_platform&&!(url.startsWith('/api/platform')||url==='/api/me'||READ_ONLY_OK.includes(url)))return res.status(403).json({error:'Platform admins use the Workspaces page only'});
 if(u.access.state==='readonly'&&!['GET','HEAD'].includes(req.method)&&!READ_ONLY_OK.includes(url))
  return res.status(403).json({error:`This workspace is read-only until payment is confirmed. You can still read and download.${process.env.SUPPORT_CONTACT?' Contact: '+process.env.SUPPORT_CONTACT:' Contact Odessa Lab.'}`,code:'READ_ONLY'});
 req.user=u;req.org=u.organization_id;next(); // the workspace comes from the session, never from the request
});
// Only for /api/platform: a platform admin in the platform workspace.
const platformOnly=(req,res,next)=>req.user.is_platform_admin&&req.user.is_platform?next():res.status(403).json({error:'Only Odessa Lab platform admins can do this'});
const allow=perm=>(req,res,next)=>can(req.user,perm)?next():res.status(403).json({error:'Your role does not allow this'});

// A signed cookie and a session row; used after a sign-in and after a new person opens a workspace.
async function startSession(res,userId){
 await q("DELETE FROM auth_sessions WHERE last_activity<now()-interval '1 day'");
 const session=crypto.randomUUID();
 await q('INSERT INTO auth_sessions(id,user_id) VALUES($1,$2)',[session,userId]);
 res.cookie(COOKIE,jwt.sign({id:userId},SECRET,{jwtid:session,expiresIn:'7d'}),{...cookieOptions,maxAge:6048e5});
}
function routes(app){
 app.post('/api/login',wrap(async(req,res)=>{
  // cleaned once, so the limit counter and the lookup always mean the same account
  const email=String(req.body.email||'').replace(/\0/g,'').trim().toLowerCase().slice(0,200);
  // one IPv6 network holds countless addresses, so the network is counted, not the address
  const byIp=counter('ip:'+ipKeyGenerator(req.ip,56)),byAccount=counter('account:'+email);
  if(byIp.n>=8||byAccount.n>=40)fail(429,'Too many attempts. Try again in 10 minutes.');
  if(waiting.length>=LINE)fail(429,'Too many sign-ins at once. Try again in a moment.');
  // counted before any waiting, so parallel requests cannot slip past the limit
  byIp.n++;byAccount.n++;
  const [u,good]=await inTurn(async()=>{
   const found=await one('/* global: sign-in finds the person by email, which is unique in the whole system */ SELECT u.*,g.status AS workspace_status,g.trial_ends_at,g.paid_until FROM users u JOIN organizations g ON g.id=u.organization_id WHERE lower(u.email)=$1 AND u.active',[email]);
   // same work whether or not the account exists, so timing does not reveal which emails are registered
   return [found,await bcrypt.compare(String(req.body.password||''),found?found.password_hash:DUMMY)];
  });
  if(!u||!good)fail(401,'Wrong email or password');
  // said only after the password is right, so nobody can learn which workspaces exist
  const {state}=accessState({status:u.workspace_status,trial_ends_at:u.trial_ends_at,paid_until:u.paid_until});
  const contact=process.env.SUPPORT_CONTACT?' Contact: '+process.env.SUPPORT_CONTACT:' Contact Odessa Lab.';
  if(state==='off')fail(403,'This workspace is switched off.'+contact);
  if(state==='locked')fail(403,'This workspace is locked because its plan ended. Nothing was deleted.'+contact);
  // this attempt is given back, but earlier failures from this address still count
  byIp.n--;tries.delete('account:'+email);
  await startSession(res,u.id);
  await audit(u,'sign_in','user',u.id);
  res.json(publicUser(u));
 }));
}
// Routes that need a session. Registered after the public ones.
function sessionRoutes(app){
 const end=async(req,res)=>{await q('DELETE FROM auth_sessions WHERE id=$1',[req.user.session_id]);res.clearCookie(COOKIE,cookieOptions);res.json({ok:true})};
 app.post('/api/logout',wrap(end));
 app.post('/api/session/lock',wrap(end));
 app.post('/api/session/activity',wrap(async(req,res)=>{await q('UPDATE auth_sessions SET last_activity=now() WHERE id=$1',[req.user.session_id]);res.json({ok:true})}));
 app.get('/api/me',(req,res)=>res.json(publicUser(req.user)));
 app.post('/api/me/password',wrap(async(req,res)=>{
  // 5 wrong current passwords, then a 10 minute pause
  const wrong=counter('password:'+req.user.id);
  if(wrong.n>=5)fail(429,'Too many attempts. Try again in 10 minutes.');
  wrong.n++;
  const next=String(req.body.password||''),row=await one('SELECT password_hash FROM users WHERE id=$1 AND organization_id=$2',[req.user.id,req.user.organization_id]);
  if(!await bcrypt.compare(String(req.body.currentPassword||''),row.password_hash))fail(400,'Current password is incorrect');
  tries.delete('password:'+req.user.id);
  const problem=SEC.passwordProblem(next,req.user.email);if(problem)fail(400,problem);
  if(await bcrypt.compare(next,row.password_hash))fail(400,'Choose a password different from the current one');
  const hash=await bcrypt.hash(next,12);
  await tx(async run=>{
   await run('UPDATE users SET password_hash=$1,must_change_password=FALSE WHERE id=$2 AND organization_id=$3',[hash,req.user.id,req.user.organization_id]);
   await run('DELETE FROM auth_sessions WHERE user_id=$1 AND id<>$2',[req.user.id,req.user.session_id]); // signs out other devices
   await audit(req.user,'password_change','user',req.user.id,{},run);
  });
  res.json({ok:true});
 }));
 // With a temporary password, nothing else works until it is replaced.
 app.use('/api',(req,res,next)=>req.user.must_change_password?res.status(403).json({error:'Set a new password first',code:'PASSWORD_CHANGE_REQUIRED'}):next());
}
module.exports={routes,sessionRoutes,signedIn,allow,platformOnly,currentUser,startSession};
