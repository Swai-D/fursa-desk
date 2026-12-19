// Who may call what. Every API route has a line here, so a new route cannot be added without deciding.
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path');
const {startServer,client,sql,OWNER,PLATFORM}=require('./helpers');

// the lowest role that may call it: viewer, member or owner
const ROUTES={
 'GET /api/opportunities':'viewer','POST /api/opportunities':'member','GET /api/opportunities/:id':'viewer',
 'PATCH /api/opportunities/:id':'member','DELETE /api/opportunities/:id':'owner',
 'POST /api/opportunities/:id/checklist':'member','PATCH /api/checklist/:id':'member','DELETE /api/checklist/:id':'member',
 'POST /api/opportunities/:id/notes':'member','PATCH /api/notes/:id':'member','DELETE /api/notes/:id':'member',
 'GET /api/opportunities/:id/drafts':'viewer','POST /api/opportunities/:id/drafts':'member','POST /api/opportunities/:id/drafts/generate':'member',
 'GET /api/documents':'viewer','POST /api/documents':'member','GET /api/documents/:id':'viewer','DELETE /api/documents/:id':'member',
 'GET /api/settings':'viewer','PUT /api/settings':'owner','GET /api/ingest':'viewer','POST /api/ingest/run':'owner',
 'GET /api/usage':'viewer','GET /api/sources':'viewer','POST /api/sources':'owner','PATCH /api/sources/:id':'owner','DELETE /api/sources/:id':'owner',
 'GET /api/onboarding':'viewer','GET /api/setup':'viewer','PUT /api/setup':'owner','POST /api/setup/dismiss':'owner',
 'GET /api/users':'owner','POST /api/users':'owner','PATCH /api/users/:id':'owner','GET /api/audit':'owner'};
// signing in and out, and the two doors that have their own key
const OTHER=['POST /api/login','POST /api/register','GET /api/signup-info','POST /api/logout','POST /api/session/lock','POST /api/session/activity','GET /api/me','POST /api/me/guide','GET /api/me/alerts','PUT /api/me/alerts','POST /api/me/whatsapp','POST /api/me/whatsapp/verify','DELETE /api/me/whatsapp','POST /api/me/password','POST /api/external/opportunities'];
// Odessa Lab's own pages: platform admins only. Customer owners get 403, even the first workspace's.
const PLATFORM_ROUTES=['GET /api/platform/workspaces','POST /api/platform/workspaces','POST /api/platform/workspaces/:id/suspend','POST /api/platform/workspaces/:id/reset-owner','POST /api/platform/workspaces/:id/limits','GET /api/platform/usage','POST /api/platform/workspaces/:id/reactivate','POST /api/platform/workspaces/:id/trial','GET /api/platform/workspaces/:id/payments','POST /api/platform/workspaces/:id/payments','GET /api/platform/keys','PUT /api/platform/keys/:name','DELETE /api/platform/keys/:name','GET /api/platform/workspaces/:id/settings','PUT /api/platform/workspaces/:id/settings'];
const LEVEL={viewer:1,member:2,owner:3},PASSWORD='Temporary-7781!';

let server,people;
test.before(async()=>{
 server=await startServer();
 const owner=client(server.base);await owner.signIn(OWNER.email,OWNER.password);
 people={owner,anonymous:client(server.base)};
 for(const role of ['member','viewer']){
  await owner.post('api/users',{name:'Sample '+role,email:role+'@example.com',role,password:PASSWORD});
  await sql('UPDATE users SET must_change_password=FALSE WHERE email=$1',[role+'@example.com']);
  people[role]=client(server.base);await people[role].signIn(role+'@example.com',PASSWORD);
 }
});
test.after(()=>server?.stop());

test('every route in the code is listed here',()=>{
 const root=path.join(__dirname,'..');
 const files=['auth.js',...fs.readdirSync(path.join(root,'routes')).map(f=>'routes/'+f)];
 const found=files.flatMap(f=>[...fs.readFileSync(path.join(root,f),'utf8').matchAll(/app\.(get|post|put|patch|delete)\('(\/api\/[^']*)'/g)].map(m=>m[1].toUpperCase()+' '+m[2]));
 assert.deepStrictEqual(found.sort(),[...Object.keys(ROUTES),...OTHER,...PLATFORM_ROUTES].sort());
});

for(const [route,needs] of Object.entries(ROUTES))test(`${route} needs ${needs}`,async()=>{
 const [method,address]=route.split(' '),url=address.slice(1).replace(':id','999999');
 const send=who=>people[who].call(method,url,['GET','DELETE'].includes(method)?undefined:{});
 assert.strictEqual((await send('anonymous')).status,401,'without signing in');
 for(const role of Object.keys(LEVEL)){
  const {status}=await send(role);
  if(LEVEL[role]<LEVEL[needs])assert.strictEqual(status,403,role);
  else assert.ok(![401,403].includes(status)&&status<500,`${role} got ${status}`);
 }
});

for(const route of PLATFORM_ROUTES)test(`${route} is for platform admins only`,async()=>{
 const [method,address]=route.split(' '),url=address.slice(1).replace(':id','999999');
 const send=who=>who.call(method,url,['GET','DELETE'].includes(method)?undefined:{});
 assert.strictEqual((await send(people.anonymous)).status,401,'without signing in');
 for(const role of ['owner','member','viewer'])assert.strictEqual((await send(people[role])).status,403,role);
 const admin=client(server.base);assert.strictEqual((await admin.signIn(PLATFORM.email,PLATFORM.password)).status,200);
 const {status}=await send(admin);
 assert.ok(![401,403].includes(status)&&status<500,`platform admin got ${status}`);
});

test('a platform admin has no other API, and a customer cannot become one',async()=>{
 const admin=client(server.base);await admin.signIn(PLATFORM.email,PLATFORM.password);
 for(const url of ['api/opportunities','api/users','api/settings','api/documents','api/audit','api/onboarding'])assert.strictEqual((await admin.get(url)).status,403,url);
 assert.strictEqual((await admin.get('api/me')).data.platformAdmin,true);
 // the people routes cannot set the flag, and the database refuses it in a customer workspace
 await people.owner.post('api/users',{name:'Sneaky',email:'sneaky@example.com',role:'owner',password:PASSWORD,platformAdmin:true,is_platform_admin:true});
 assert.strictEqual((await sql("SELECT is_platform_admin FROM users WHERE email='sneaky@example.com'"))[0].is_platform_admin,false);
 await assert.rejects(sql("UPDATE users SET is_platform_admin=TRUE WHERE email='sneaky@example.com'"),/users_platform_matches_workspace/);
 await assert.rejects(sql("INSERT INTO users(organization_id,name,email,role,password_hash) VALUES((SELECT id FROM organizations WHERE is_platform),'Customer in platform','cp@example.com','owner','x')"),/users_platform_matches_workspace/);
});

test('a temporary password opens nothing',async()=>{
 await people.owner.post('api/users',{name:'New',email:'new@example.com',role:'member',password:PASSWORD});
 const fresh=client(server.base);await fresh.signIn('new@example.com',PASSWORD);
 assert.strictEqual((await fresh.get('api/opportunities')).data.code,'PASSWORD_CHANGE_REQUIRED');
});

test('guessing the current password is limited',async()=>{
 const change=currentPassword=>people.member.post('api/me/password',{currentPassword,password:'Another-Strong-9934!'});
 for(let i=0;i<5;i++)assert.strictEqual((await change('wrong-guess-'+i)).status,400);
 assert.strictEqual((await change(PASSWORD)).status,429);
});

test('a flood of sign-ins is turned away without stopping the server',async()=>{
 const statuses=await Promise.all(Array.from({length:60},(_,i)=>
  client(server.base).call('POST','api/login',{email:`nobody${i}@example.com`,password:'wrong-password'},{'x-forwarded-for':`2001:db8:${i.toString(16)}::1`}).then(r=>r.status)));
 assert.ok(statuses.includes(429)&&statuses.every(s=>s===401||s===429),statuses.join());
 // addresses inside one IPv6 network share one limit
 const near=client(server.base);let last;
 for(let i=0;i<9;i++)last=await near.call('POST','api/login',{email:'x@example.com',password:'wrong-password'},{'x-forwarded-for':`2001:db8:ffff:1::${i+1}`});
 assert.strictEqual(last.status,429);
});

test('pages may only run scripts from this site',async()=>{
 const csp=(await fetch(server.base+'login.html')).headers.get('content-security-policy');
 assert.match(csp,/script-src 'self';/);
});
