const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path');
const {startServer,client,sql,OWNER,PLATFORM}=require('./helpers');
let server,owner,member,viewer,oppId;
const MEMBER={name:'Member',email:'member@example.com',role:'member',password:'Temporary-9917!'};
const VIEWER={name:'Viewer',email:'viewer@example.com',role:'viewer',password:'Temporary-3358!'};

async function join(person){
 assert.strictEqual((await owner.post('api/users',person)).status,201);
 const c=client(server.base);
 assert.strictEqual((await c.signIn(person.email,person.password)).data.mustChangePassword,true);
 assert.strictEqual((await c.get('api/opportunities')).status,403,'temporary password opens nothing else');
 assert.strictEqual((await c.post('api/me/password',{currentPassword:person.password,password:person.password+'-new'})).status,200);
 return c;
}
test.before(async()=>{
 server=await startServer();
 owner=client(server.base);
 assert.strictEqual((await owner.signIn(OWNER.email,OWNER.password)).status,200);
 member=await join(MEMBER);viewer=await join(VIEWER);
});
test.after(()=>server?.stop());

test('nothing is readable without signing in',async()=>{
 const anon=client(server.base);
 for(const url of ['api/opportunities','api/opportunities/1','api/documents','api/documents/1','api/sources','api/users','api/audit','api/me'])assert.strictEqual((await anon.get(url)).status,401,url);
 assert.strictEqual((await anon.post('api/opportunities',{title:'x',organisation:'y'})).status,401);
 for(const url of ['','index.html','pipeline.html','opportunity.html?id=1','settings.html','%69ndex.html','/index.html','INDEX.HTML']){
  const r=await anon.get(url);assert.ok([302,404].includes(r.status),`${url} gave ${r.status}`);
 }
 for(const url of ['login.html','lock.html','health'])assert.strictEqual((await anon.get(url)).status,200,url);
 for(const url of ['server.js','package.json','schema.sql','.env','assets/../server.js','assets/%2e%2e/%2e%2e/server.js'])assert.strictEqual((await anon.get(url)).status,404,url);
});

test('sign in: wrong password and unknown email look the same',async()=>{
 const a=await client(server.base).signIn(OWNER.email,'wrong-password-1');
 const b=await client(server.base).signIn('nobody@example.com','wrong-password-1');
 assert.deepStrictEqual([a.status,a.data],[b.status,b.data]);
 assert.strictEqual(a.status,401);
});

test('repeated wrong passwords are blocked for a while',async()=>{
 const c=client(server.base),from={'x-forwarded-for':'203.0.113.7'};
 let last;for(let i=0;i<9;i++)last=await c.post('api/login',{email:'target@example.com',password:'wrong'},from);
 assert.strictEqual(last.status,429);
});

test('the login limit holds against NUL bytes, parallel tries and a successful login in between',async()=>{
 const c=client(server.base),guess=(email,ip)=>c.post('api/login',{email,password:'wrong'},{'x-forwarded-for':ip});
 const burst=await Promise.all(Array.from({length:30},()=>guess('burst@example.com','203.0.113.20')));
 assert.strictEqual(burst.filter(r=>r.status===401).length,8);
 const statuses=[];
 for(let i=0;i<41;i++)statuses.push((await guess('nul@example.com'+'\u0000'.repeat(i),'198.51.100.'+i)).status);
 assert.strictEqual(statuses[40],429);
 const from={'x-forwarded-for':'203.0.113.30'};
 for(let i=0;i<7;i++)await guess('other@example.com','203.0.113.30');
 assert.strictEqual((await c.post('api/login',{email:OWNER.email,password:OWNER.password},from)).status,200);
 await guess('other@example.com','203.0.113.30');
 assert.strictEqual((await guess('other@example.com','203.0.113.30')).status,429);
});

test('the session cookie is hidden from scripts, and passwords are stored hashed',async()=>{
 const r=await client(server.base).signIn(OWNER.email,OWNER.password);
 assert.match(r.headers.get('set-cookie'),/HttpOnly.*SameSite=Lax/i);
 assert.ok(!('password_hash' in r.data));
 for(const u of await sql('SELECT password_hash FROM users'))assert.match(u.password_hash,/^\$2[aby]\$12\$/);
});

test('a session ends after 15 idle minutes, on lock and on sign out',async()=>{
 const idle=client(server.base);await idle.signIn(OWNER.email,OWNER.password);
 await sql("UPDATE auth_sessions SET last_activity=now()-interval '16 minutes'");
 assert.strictEqual((await idle.get('api/me')).status,401);
 owner=client(server.base);await owner.signIn(OWNER.email,OWNER.password);
 member=client(server.base);await member.signIn(MEMBER.email,MEMBER.password+'-new');
 viewer=client(server.base);await viewer.signIn(VIEWER.email,VIEWER.password+'-new');
 for(const url of ['api/session/lock','api/logout']){
  const c=client(server.base);await c.signIn(OWNER.email,OWNER.password);
  const old=(await c.signIn(OWNER.email,OWNER.password)).headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await c.post(url)).status,200);
  assert.strictEqual((await client(server.base).call('GET','api/me',undefined,{cookie:old})).status,401,url+' must end the session on the server');
 }
});

test('a request from another website is blocked',async()=>{
 const r=await owner.post('api/opportunities',{title:'x',organisation:'y'},{origin:'https://evil.example'});
 assert.strictEqual(r.status,403);
});

test('opportunity: create, read, change, move, search',async()=>{
 const made=await owner.post('api/opportunities',{title:'Sample: Grant 100%',organisation:'Sample Org',deadline:'2027-03-01',amount:25000,currency:'usd',application_url:'https://example.org/apply',eligibility:['Based in Tanzania'],checklist:['Pitch deck','Registration']});
 assert.strictEqual(made.status,201);oppId=made.data.id;
 assert.deepStrictEqual([made.data.stage,made.data.deadline,made.data.amount,made.data.currency],['Reviewing','2027-03-01',25000,'USD']);
 const read=(await owner.get('api/opportunities/'+oppId)).data;
 assert.deepStrictEqual(read.checklist.map(c=>c.label),['Pitch deck','Registration']);
 assert.strictEqual((await member.patch('api/opportunities/'+oppId,{stage:'Applying'})).data.stage,'Applying');
 assert.strictEqual((await owner.get('api/opportunities?stage=Applying&q=100%25')).data.total,1);
 assert.strictEqual((await owner.get('api/opportunities?q=%25zzz')).data.total,0);
 await owner.patch('api/opportunities/'+oppId,{deadline:null,amount:null});
 assert.strictEqual((await owner.get('api/opportunities/'+oppId)).data.deadline,null);
});

test('bad input gets a clear 400, never a server error',async()=>{
 const base={title:'x',organisation:'y'};
 for(const [body,message] of [
  [{organisation:'y'},/Title is required/],[{...base,title:{a:1}},/Title must be text/],[{...base,deadline:'2027-02-30'},/real date/],[{...base,deadline:'soon'},/real date/],
  [{...base,stage:'Sent'},/Stage must be/],[{...base,amount:'10'},/Amount must be/],[{...base,fit_score:101},/Fit score/],
  [{...base,application_url:'javascript:alert(1)'},/http/],[{...base,eligibility:'yes'},/list/],[{...base,title:'a'.repeat(201)},/at most 200/]]){
  const r=await owner.post('api/opportunities',body);
  assert.strictEqual(r.status,400,JSON.stringify(body));assert.match(r.data.error,message);
 }
 assert.strictEqual((await owner.post('api/opportunities','{broken')).status,400);
 assert.strictEqual((await owner.get('api/opportunities/abc')).status,400);
 assert.strictEqual((await owner.get('api/opportunities/999999999')).status,404);
 assert.strictEqual((await owner.patch('api/opportunities/'+oppId,{})).status,400);
 assert.strictEqual((await owner.get('api/opportunities?stage=Nope')).status,400);
 assert.strictEqual((await owner.post('api/opportunities',{...base,title:'nul\u0000byte'})).status,201);
});

test('only listed fields can be written',async()=>{
 const r=await member.patch('api/opportunities/'+oppId,{summary:'ok',created_by:999,id:5,source_post_id:1});
 assert.strictEqual(r.status,200);
 assert.deepStrictEqual([r.data.id,r.data.summary,r.data.source_post_id],[oppId,'ok',null]);
 assert.notStrictEqual(r.data.created_by,999);
});

test('checklist and notes',async()=>{
 const item=(await member.post(`api/opportunities/${oppId}/checklist`,{label:'Video'})).data;
 assert.strictEqual((await member.patch('api/checklist/'+item.id,{done:true})).data.done,true);
 assert.strictEqual((await member.patch('api/checklist/'+item.id,{done:'yes'})).status,400);
 assert.strictEqual((await member.del('api/checklist/'+item.id)).status,200);
 const mine=(await member.post(`api/opportunities/${oppId}/notes`,{body:'From member'})).data;
 const theirs=(await owner.post(`api/opportunities/${oppId}/notes`,{body:'From owner'})).data;
 assert.strictEqual((await member.patch('api/notes/'+theirs.id,{body:'changed'})).status,403);
 assert.strictEqual((await member.del('api/notes/'+theirs.id)).status,403);
 assert.strictEqual((await member.patch('api/notes/'+mine.id,{body:'Updated'})).data.body,'Updated');
 assert.strictEqual((await owner.del('api/notes/'+mine.id)).status,200);
});

const form=(name,bytes,opportunityId,type='text/html')=>{const f=new FormData();f.append('file',new Blob([bytes],{type}),name);if(opportunityId)f.append('opportunityId',String(opportunityId));return f};
test('documents: upload, download as attachment, size limit, delete rights',async()=>{
 const up=await member.post('api/documents',form('Ripoti ya mwaka – é.html','<script>alert(1)</script>',oppId));
 assert.strictEqual(up.status,201);assert.strictEqual(up.data.name,'Ripoti ya mwaka – é.html');
 const down=await viewer.get('api/documents/'+up.data.id);
 assert.match(down.headers.get('content-disposition'),/^attachment/);
 assert.strictEqual(down.headers.get('content-type'),'application/octet-stream');
 assert.strictEqual(down.data,'<script>alert(1)</script>');
 assert.strictEqual((await owner.post('api/documents',form('big.bin',Buffer.alloc(15*1024*1024+1)))).data.error,'File is larger than 15 MB');
 assert.strictEqual((await owner.post('api/documents',form('empty.txt',''))).status,400);
 assert.strictEqual((await owner.post('api/documents',form('a.txt','a',999999))).status,404);
 const library=(await owner.post('api/documents',form('profile.pdf','x'))).data;
 assert.deepStrictEqual((await owner.get('api/documents?library=1')).data.map(d=>d.id),[library.id]);
 assert.strictEqual((await member.del('api/documents/'+library.id)).status,403);
 assert.strictEqual((await member.del('api/documents/'+up.data.id)).status,200);
});

test('sources: owner only, cleaned and not repeated',async()=>{
 const r=await owner.post('api/sources',{kind:'account',value:'@Sample_Hub'});
 assert.deepStrictEqual([r.status,r.data.value],[201,'sample_hub']);
 assert.strictEqual((await owner.post('api/sources',{kind:'account',value:'sample_hub'})).status,409);
 assert.strictEqual((await owner.post('api/sources',{kind:'hashtag',value:'two words'})).status,400);
 assert.strictEqual((await member.post('api/sources',{kind:'hashtag',value:'grants'})).status,403);
 assert.strictEqual((await viewer.get('api/sources')).status,200);
 assert.strictEqual((await owner.patch('api/sources/'+r.data.id,{active:false})).data.active,false);
 assert.strictEqual((await owner.del('api/sources/'+r.data.id)).status,200);
});

test('roles: a viewer changes nothing, a member cannot delete or manage',async()=>{
 assert.strictEqual((await viewer.get('api/opportunities/'+oppId)).status,200);
 for(const r of [await viewer.post('api/opportunities',{title:'x',organisation:'y'}),await viewer.patch('api/opportunities/'+oppId,{stage:'Won'}),
  await viewer.post(`api/opportunities/${oppId}/notes`,{body:'x'}),await viewer.post(`api/opportunities/${oppId}/checklist`,{label:'x'}),
  await viewer.post('api/documents',form('a.txt','a')),await member.del('api/opportunities/'+oppId),await member.get('api/users'),await member.get('api/audit'),
  await member.post('api/users',{...VIEWER,email:'n@example.com'})])assert.strictEqual(r.status,403);
});

test('team: weak passwords refused, deactivation works at once, the last owner stays',async()=>{
 assert.match((await owner.post('api/users',{name:'W',email:'w@example.com',role:'member',password:'password1234'})).data.error,/common/);
 assert.strictEqual((await owner.post('api/users',{...MEMBER})).status,409);
 const users=(await owner.get('api/users')).data,id=e=>users.find(u=>u.email===e).id;
 assert.ok(users.every(u=>!('password_hash' in u)));
 assert.strictEqual((await owner.patch('api/users/'+id(OWNER.email),{role:'member'})).data.error,'There must always be at least one active owner');
 assert.strictEqual((await owner.patch('api/users/'+id(OWNER.email),{active:false})).status,400);
 assert.strictEqual((await owner.patch('api/users/'+id(MEMBER.email),{active:false})).status,200);
 assert.strictEqual((await member.get('api/me')).status,401);
});

test('two changes to one person at the same time both count',async()=>{
 const person=(await owner.post('api/users',{name:'Race',email:'race@example.com',role:'member',password:'Temporary-6620!'})).data;
 for(let i=0;i<8;i++){
  await owner.patch('api/users/'+person.id,{active:true});
  await Promise.all([owner.patch('api/users/'+person.id,{active:false}),owner.patch('api/users/'+person.id,{name:'Race '+i})]);
  assert.strictEqual((await sql('SELECT active FROM users WHERE id=$1',[person.id]))[0].active,false);
 }
});

test('a long emoji file name is saved together with its audit row',async()=>{
 const r=await owner.post('api/documents',form('😀'+'a'.repeat(199),'x'));
 assert.strictEqual(r.status,201);
 assert.strictEqual((await sql("SELECT 1 FROM audit_log WHERE entity='document' AND entity_id=$1",[r.data.id])).length,1);
});

test('leaving the Inbox turns the eligibility list into a checklist, once',async()=>{
 const o=(await owner.post('api/opportunities',{title:'Sample: From inbox',organisation:'Sample Org',stage:'Inbox',eligibility:['First','Second']})).data;
 const labels=async()=>(await owner.get('api/opportunities/'+o.id)).data.checklist.map(c=>c.label);
 await owner.patch('api/opportunities/'+o.id,{stage:'Dismissed'});
 assert.deepStrictEqual(await labels(),[]);
 await owner.patch('api/opportunities/'+o.id,{stage:'Inbox'});
 await owner.patch('api/opportunities/'+o.id,{stage:'Reviewing'});
 assert.deepStrictEqual(await labels(),['First','Second']);
 await owner.patch('api/opportunities/'+o.id,{stage:'Inbox'});
 await owner.patch('api/opportunities/'+o.id,{stage:'Reviewing'});
 assert.deepStrictEqual(await labels(),['First','Second']);
});

test('deleting an opportunity removes its parts, and the audit log tells who did what',async()=>{
 assert.strictEqual((await owner.del('api/opportunities/'+oppId)).status,200);
 assert.strictEqual((await sql('SELECT 1 FROM checklist_items WHERE opportunity_id=$1',[oppId])).length,0);
 const log=(await owner.get('api/audit?limit=200')).data;
 for(const [action,entity] of [['sign_in','user'],['password_change','user'],['create','opportunity'],['stage_change','opportunity'],['delete','opportunity'],['upload','document'],['create','source'],['update','user']])
  assert.ok(log.some(a=>a.action===action&&a.entity===entity&&a.user_name),`${action} ${entity}`);
 assert.ok(!JSON.stringify(log).includes(OWNER.password));
});

test('headers protect the pages, and every file a page asks for is served',async()=>{
 const home=await owner.get('index.html');
 assert.match(home.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 assert.strictEqual(home.headers.get('x-content-type-options'),'nosniff');
 const pages=fs.readdirSync(path.join(__dirname,'..','public')).filter(f=>f.endsWith('.html'));
 const admin=client(server.base);await admin.signIn(PLATFORM.email,PLATFORM.password); // the Workspaces page is only for them
 for(const page of pages){
  const html=(await (page==='platform.html'?admin:owner).get(page)).data,refs=[...html.matchAll(/(?:href|src)="(assets\/[^"]+)"/g)].map(m=>m[1]);
  assert.ok(refs.length,page);
  for(const ref of refs){
   assert.strictEqual((await owner.get(ref)).status,200,`${page} → ${ref}`);
   if(/\.(css|js)(\?|$)/.test(ref))assert.match(ref,/\?v=/,ref);
  }
 }
});

test('the schema can run again on an existing database',async()=>{
 await sql(fs.readFileSync(path.join(__dirname,'..','schema.sql'),'utf8'));
});
