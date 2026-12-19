const fs=require('fs'),path=require('path');
const express=require('express'),cookieParser=require('cookie-parser'),rateLimit=require('express-rate-limit'),bcrypt=require('bcryptjs');

const env=process.env;
for(const name of ['DATABASE_URL','JWT_SECRET'])if(!env[name]){console.error(`Set ${name} in the environment (see .env.example).`);process.exit(1)}
if(env.JWT_SECRET.length<32){console.error('JWT_SECRET must be at least 32 characters.');process.exit(1)}

const {q,one,tx,pool,migrate}=require('./db'),SEC=require('./security'),auth=require('./auth'),{wrap}=require('./http');

const app=express();
app.set('trust proxy',1);        // Railway runs the app behind one proxy
app.disable('x-powered-by');
app.use(SEC.headers);

app.get('/health',wrap(async(req,res)=>{await q('SELECT 1');res.json({ok:true})}));

// ---- API
if(env.NODE_ENV!=='test')app.use('/api',rateLimit({windowMs:60000,max:600,standardHeaders:true,legacyHeaders:false,message:{error:'Too many requests. Wait a minute and try again.'}}));
app.use('/api',SEC.sameOrigin,cookieParser());
require('./routes/external')(app);   // has its own key instead of a session
require('./routes/register')(app);   // public: opens a workspace with a free trial
app.post('/api/login',express.json({limit:'10kb'}),(req,res,next)=>{req.body=req.body||{};next()});
auth.routes(app);
app.use('/api',auth.signedIn);   // everything below needs a session; bodies are only read after it
app.use('/api',express.json({limit:'256kb'}),(req,res,next)=>{req.body=req.body||{};next()});
auth.sessionRoutes(app);
require('./routes/opportunities')(app);
require('./routes/documents')(app);
require('./routes/admin')(app);
require('./routes/ingest')(app);
require('./routes/drafts')(app);
require('./routes/onboarding')(app);
require('./routes/setup')(app);
require('./routes/whatsapp')(app);
require('./routes/platform')(app);
app.use('/api',(req,res)=>res.status(404).json({error:'No such API address'}));

// ---- pages and static files
// HTML is never cached and its CSS/JS links carry the build id, so a deploy can never pair new pages with old files.
const PUB=path.join(__dirname,'public'),VER=String(env.RAILWAY_GIT_COMMIT_SHA||Date.now().toString(36)).slice(0,12);
const stamp=html=>html.replace(/((?:href|src)=")(assets\/[^"?]+\.(?:css|js))(")/g,`$1$2?v=${VER}$3`);
const OPEN_PAGES=['login','lock','privacy','terms','welcome','register','help'];
// the draft legal pages say so until a lawyer has read them
app.get('/legal-status',(req,res)=>res.json({reviewed:env.LEGAL_REVIEWED==='true'}));
app.get('/version',(req,res)=>res.json({version:VER}));
app.get(/^\/(?:([\w-]+)\.html)?$/,cookieParser(),wrap(async(req,res,next)=>{
 const name=req.params[0]||'index',file=path.join(PUB,name+'.html');
 if(!fs.existsSync(file))return next();
 if(!OPEN_PAGES.includes(name)){
  const user=await auth.currentUser(req);
  // a visitor who opens the bare address meets the welcome page; any other page asks for a sign-in
  if(!user&&!req.params[0])return res.redirect(302,'welcome.html');
  if(!user||user.must_change_password)return res.redirect(302,'login.html');
  // platform admins have one page; nobody else has it
  if(user.is_platform_admin&&name!=='platform')return res.redirect(302,'platform.html');
  if(!user.is_platform_admin&&name==='platform')return res.redirect(302,'index.html');
 }
 res.set({'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}).send(stamp(fs.readFileSync(file,'utf8')));
}));
// only the assets folder is served as files, so a page cannot be fetched around the sign-in check
app.use('/assets',express.static(path.join(PUB,'assets'),{cacheControl:false,index:false,setHeaders:(res,file)=>{
 const versioned=res.req.query.v&&/\.(css|js)$/.test(file);
 res.setHeader('Cache-Control',versioned?'public, max-age=31536000, immutable':/\.(css|js)$/.test(file)?'no-cache':'public, max-age=604800');
}}));
app.use((req,res)=>res.status(404).type('text/plain').send('Not found'));

// ---- errors: clear message for the caller, details only in the server log
app.use((err,req,res,next)=>{
 if(res.headersSent)return next(err);
 let status=err.status||err.statusCode||500,message=err.message;
 if(err.code==='LIMIT_FILE_SIZE'){status=400;message='File is larger than 15 MB'}
 else if(err.name==='MulterError'){status=400;message='Upload one file in the "file" field'}
 else if(err.type==='entity.parse.failed')message='The request body is not valid JSON';
 else if(err.type==='entity.too.large')message='The request is too large';
 if(status>=500){console.error(err);message='The server could not complete the request. Try again.'}
 res.status(status).json({error:message});
});

// The first owner is created from the environment, only while there are no users.
async function firstOwner(){
 if(await one('/* global: first start only, before any workspace has people */ SELECT 1 FROM users LIMIT 1'))return;
 const email=String(env.ADMIN_EMAIL||'').trim().toLowerCase(),password=env.ADMIN_PASSWORD;
 if(!email||!password)throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD for the first sign-in.');
 const problem=SEC.passwordProblem(password,email);
 if(problem)throw new Error('ADMIN_PASSWORD: '+problem);
 const {id:org}=await one('SELECT id FROM organizations WHERE NOT is_platform ORDER BY id LIMIT 1'); // the first workspace, made by the migration
 await q("INSERT INTO users(organization_id,name,email,role,password_hash) VALUES($1,$2,$3,'owner',$4)",[org,env.ADMIN_NAME||'Owner',email,await bcrypt.hash(password,12)]);
}
// The Odessa Lab platform workspace and its first admin, made from the environment while no platform workspace exists.
// Without these two variables the platform pages simply do not exist yet.
async function platformAdmin(){
 if(await one('SELECT 1 FROM organizations WHERE is_platform'))return;
 const email=String(env.PLATFORM_ADMIN_EMAIL||'').trim().toLowerCase(),password=env.PLATFORM_ADMIN_PASSWORD;
 if(!email||!password){console.warn('PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD are not set: no platform admin was created.');return}
 const problem=SEC.passwordProblem(password,email);
 if(problem)throw new Error('PLATFORM_ADMIN_PASSWORD: '+problem);
 const hash=await bcrypt.hash(password,12);
 const taken=await one('SELECT 1 /* global: sign-in emails are unique across all workspaces */ FROM users WHERE lower(email)=$1',[email]);
 if(taken)throw new Error('PLATFORM_ADMIN_EMAIL is already used by a customer account. Use another email.');
 await tx(async run=>{
  const [g]=await run("INSERT INTO organizations(name,is_platform) VALUES('Odessa Lab platform',TRUE) RETURNING id");
  await run("INSERT INTO users(organization_id,name,email,role,password_hash,is_platform_admin) VALUES($1,$2,$3,'owner',$4,TRUE)",[g.id,env.PLATFORM_ADMIN_NAME||'Platform admin',email,hash]);
 });
}
async function start(){
 await migrate();
 const secrets=require('./secrets');await secrets.load();secrets.watch(); // keys typed on the platform page
 await firstOwner();
 await platformAdmin();
 const server=app.listen(env.PORT||3000,()=>console.log('Fursa Desk running on port '+server.address().port));
 const runner=require('./ingest/run');runner.schedule();
 const alerts=require('./alerts');alerts.schedule();
 process.on('SIGTERM',async()=>{
  const closed=new Promise(r=>server.close(r));
  alerts.stop();
  await runner.stop(); // a Claude reply that is on its way is saved first
  await closed;await pool.end();process.exit(0);
 });
}
start().catch(e=>{console.error('Fursa Desk could not start:',e.message);process.exit(1)});
