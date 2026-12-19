// Two workspaces share one database. Nothing in one may be seen, changed, spent or counted by the other.
const test=require('node:test'),assert=require('node:assert'),bcrypt=require('bcryptjs');
const {startServer,client,sql,OWNER,PLATFORM}=require('./helpers');

const PASSWORD='Temporary-7781!';
let server,a,b,ids,bOrg;

async function seed(){
 // workspace A: one of everything
 ids={};
 ids.opp=(await a.post('api/opportunities',{title:'Sample: A grant',organisation:'Sample Org A',stage:'Reviewing',checklist:['A step']})).data.id;
 const full=(await a.get('api/opportunities/'+ids.opp)).data;
 ids.check=full.checklist[0].id;
 ids.note=(await a.post(`api/opportunities/${ids.opp}/notes`,{body:'A private note'})).data.id;
 const f=new FormData();f.append('file',new Blob(['secret of A'],{type:'text/plain'}),'a-secret.txt');f.append('opportunityId',String(ids.opp));
 ids.doc=(await a.post('api/documents',f)).data.id;
 ids.draft=(await a.post(`api/opportunities/${ids.opp}/drafts`,{body:'A draft',latest:0})).data.id;
 ids.source=(await a.post('api/sources',{kind:'account',value:'sample_grants'})).data.id;
 await a.post('api/users',{name:'Sample A member',email:'a-member@example.com',role:'member',password:PASSWORD});
 ids.user=(await sql("SELECT id FROM users WHERE email='a-member@example.com'"))[0].id;
 await sql('INSERT INTO ai_usage(organization_id,model,input_tokens,output_tokens,cost_usd) VALUES(1,\'claude-haiku-5-5\',1,1,0.4)');
 await a.call('PUT','api/settings',{profile:'Workspace A profile, which only A may see.'});
}
test.before(async()=>{
 server=await startServer();
 a=client(server.base);await a.signIn(OWNER.email,OWNER.password);
 // workspace B, made by hand (the admin pages come in a later phase)
 bOrg=(await sql("INSERT INTO organizations(name) VALUES('Sample: Workspace B') RETURNING id"))[0].id;
 await sql("INSERT INTO users(organization_id,name,email,role,password_hash) VALUES($1,'Sample B owner','b-owner@example.com','owner',$2)",[bOrg,bcrypt.hashSync(PASSWORD,4)]);
 b=client(server.base);assert.strictEqual((await b.signIn('b-owner@example.com',PASSWORD)).status,200);
 await seed();
});
test.after(()=>server?.stop());

test('workspace B sees none of workspace A in any list',async()=>{
 assert.strictEqual((await b.get('api/opportunities')).data.total,0);
 assert.deepStrictEqual((await b.get('api/opportunities?q=Sample')).data.items,[]);
 assert.deepStrictEqual((await b.get('api/sources')).data,[]);
 assert.deepStrictEqual((await b.get('api/documents')).data,[]);
 assert.deepStrictEqual((await b.get('api/users')).data.map(u=>u.email),['b-owner@example.com']);
 const audit=(await b.get('api/audit')).data;
 assert.ok(audit.every(r=>!JSON.stringify(r).includes('Sample: A grant')),'B reads A\'s history');
 const costs=(await b.get('api/usage')).data;
 assert.deepStrictEqual([costs.todayUsd,costs.monthUsd,costs.days.length,costs.models.length,costs.postsThisMonth],[0,0,0,0,0],"A's costs show in B's Costs card");
 const ingest=(await b.get('api/ingest')).data;
 assert.strictEqual(ingest.spentTodayUsd,0,"A's spending counts against B");
 assert.deepStrictEqual([ingest.waiting,ingest.failed,ingest.runs.length],[0,0,0]);
 assert.ok((await b.get('api/onboarding')).data.steps.every(s=>!s.done),"B's checklist reads A's data");
 // and A still has everything
 assert.strictEqual((await a.get('api/opportunities')).data.total,1);
 assert.strictEqual((await a.get('api/ingest')).data.spentTodayUsd,0.4);
 assert.strictEqual((await a.get('api/usage')).data.todayUsd,0.4);
});

test('workspace B gets "not found" on every id of workspace A, and changes nothing',async()=>{
 const own=ids,attacks=[
  ['GET',`api/opportunities/${own.opp}`],['PATCH',`api/opportunities/${own.opp}`,{title:'Hijacked',stage:'Dismissed'}],['DELETE',`api/opportunities/${own.opp}`],
  ['POST',`api/opportunities/${own.opp}/checklist`,{label:'Planted'}],['PATCH',`api/checklist/${own.check}`,{label:'Hijacked',done:true}],['DELETE',`api/checklist/${own.check}`],
  ['POST',`api/opportunities/${own.opp}/notes`,{body:'Planted'}],['PATCH',`api/notes/${own.note}`,{body:'Hijacked'}],['DELETE',`api/notes/${own.note}`],
  ['GET',`api/opportunities/${own.opp}/drafts`],['POST',`api/opportunities/${own.opp}/drafts`,{body:'Planted',latest:1}],['POST',`api/opportunities/${own.opp}/drafts/generate`,{}],
  ['GET',`api/documents/${own.doc}`],['DELETE',`api/documents/${own.doc}`],
  ['PATCH',`api/sources/${own.source}`,{active:false}],['DELETE',`api/sources/${own.source}`],
  ['PATCH',`api/users/${own.user}`,{role:'viewer',active:false,name:'Hijacked'}]];
 for(const [method,url,body] of attacks){
  const r=await b.call(method,url,body);
  assert.strictEqual(r.status,404,`${method} ${url} gave ${r.status}`);
 }
 // a file cannot be attached to someone else's opportunity either
 const f=new FormData();f.append('file',new Blob(['x']),'x.txt');f.append('opportunityId',String(own.opp));
 assert.strictEqual((await b.post('api/documents',f)).status,404);
 // nothing of A changed
 const now=(await a.get('api/opportunities/'+own.opp)).data;
 assert.deepStrictEqual([now.title,now.stage,now.checklist.length,now.checklist[0].label,now.checklist[0].done,now.notes.length,now.notes[0].body,now.documents.length],
  ['Sample: A grant','Reviewing',1,'A step',false,1,'A private note',1]);
 assert.strictEqual((await a.get('api/opportunities/'+own.opp+'/drafts')).data.versions.length,1);
 assert.strictEqual((await a.get('api/sources')).data.length,1);
 assert.deepStrictEqual((await sql('SELECT role,active,name FROM users WHERE id=$1',[own.user]))[0],{role:'member',active:true,name:'Sample A member'});
});

test('settings, limits and sources are separate; the same Instagram account works in both',async()=>{
 const profileB='Workspace B profile.';
 assert.strictEqual((await b.call('PUT','api/settings',{profile:profileB,dailyCapUsd:7})).status,400,'an owner cannot change technical settings');
 assert.strictEqual((await b.call('PUT','api/settings',{profile:profileB})).status,200);
 const plat=client(server.base);await plat.signIn(PLATFORM.email,PLATFORM.password);
 assert.strictEqual((await plat.call('PUT',`api/platform/workspaces/${(await sql("SELECT organization_id AS o FROM users WHERE email='b-owner@example.com'"))[0].o}/settings`,{dailyCapUsd:7})).status,200);
 assert.strictEqual((await b.get('api/settings')).data.profile,profileB);
 const saved=await b.call('PUT','api/settings',{profile:profileB});
 assert.deepStrictEqual([saved.data.profile,saved.data.dailyCapUsd],[profileB,7],'saving returns what was saved');
 const A=(await a.get('api/settings')).data;
 assert.strictEqual(A.profile,'Workspace A profile, which only A may see.');
 assert.strictEqual(A.dailyCapUsd,1);
 // B starts with the defaults, not with A's values
 const fresh=(await sql("SELECT count(*)::int AS n FROM settings WHERE organization_id=1"))[0].n;
 assert.strictEqual(fresh,1);
 assert.strictEqual((await b.post('api/sources',{kind:'account',value:'sample_grants'})).status,201,'the same account in two workspaces');
 assert.strictEqual((await b.post('api/sources',{kind:'account',value:'sample_grants'})).status,409,'but not twice in one');
 assert.strictEqual((await a.get('api/sources')).data.length,1);
});

test('a person cannot be added to, or read across, workspaces; an email is used once everywhere',async()=>{
 const r=await a.post('api/users',{name:'Sample',email:'b-owner@example.com',role:'member',password:PASSWORD});
 assert.strictEqual(r.status,409);
 assert.deepStrictEqual((await a.get('api/users')).data.map(u=>u.email).sort(),['a-member@example.com',OWNER.email]);
});

test('the database itself refuses rows that point into another workspace',async()=>{
 const refused=async(text,params)=>{try{await sql(text,params);return false}catch(e){return e.code==='23503'}};
 assert.ok(await refused("INSERT INTO notes(organization_id,opportunity_id,body) VALUES($1,$2,'x')",[bOrg,ids.opp]),'note in B about A\'s opportunity');
 assert.ok(await refused("INSERT INTO checklist_items(organization_id,opportunity_id,label) VALUES($1,$2,'x')",[bOrg,ids.opp]),'checklist');
 assert.ok(await refused("INSERT INTO documents(organization_id,opportunity_id,name,mime,size,data) VALUES($1,$2,'x','text/plain',1,'x')",[bOrg,ids.opp]),'document');
 assert.ok(await refused("INSERT INTO drafts(organization_id,opportunity_id,version,body) VALUES($1,$2,9,'x')",[bOrg,ids.opp]),'draft');
 assert.ok(await refused("INSERT INTO raw_posts(organization_id,url,content_hash,source_id) VALUES($1,'u','h',$2)",[bOrg,ids.source]),'post from A\'s source');
 const post=(await sql("INSERT INTO raw_posts(organization_id,url,content_hash) VALUES(1,'https://example.com/p','h1') RETURNING id"))[0].id;
 assert.ok(await refused("INSERT INTO opportunities(organization_id,title,organisation,source_post_id) VALUES($1,'t','o',$2)",[bOrg,post]),'opportunity from A\'s post');
 // a row without a workspace is refused too
 assert.ok(await sql("INSERT INTO sources(kind,value) VALUES('account','nobody')").then(()=>false,e=>e.code==='23502'));
});

test('switching a workspace off ends its sessions and blocks sign-in, and leaves the others alone',async()=>{
 await sql("UPDATE organizations SET status='suspended' WHERE id=$1",[bOrg]);
 assert.strictEqual((await b.get('api/opportunities')).status,401);
 const off=await client(server.base).signIn('b-owner@example.com',PASSWORD);
 assert.strictEqual(off.status,403);assert.match(off.data.error,/switched off/);
 // a wrong password still says nothing about the workspace
 assert.strictEqual((await client(server.base).signIn('b-owner@example.com','Wrong-password-1!')).status,401);
 assert.strictEqual((await a.get('api/opportunities')).status,200);
 await sql("UPDATE organizations SET status='active' WHERE id=$1",[bOrg]);
 assert.strictEqual((await client(server.base).signIn('b-owner@example.com',PASSWORD)).status,200,'back on');
});

test('the first workspace is the one the old data was moved into',async()=>{
 assert.strictEqual((await sql("SELECT name FROM organizations WHERE id=1"))[0].name,'Odessa Lab Technologies');
 assert.ok((await sql("SELECT name FROM schema_migrations")).some(r=>r.name==='001_workspaces.sql'));
});

test('the guided setup answers and the profile written from them stay in their own workspace',async()=>{
 const body={applicant:'Sample applicant of A',organisation:'Sample: A Co',about:'We build something for farmers in Tanzania, and this text is long enough.',location:'Arusha',
  registration:'registered',stage:'revenue',wants:['grants'],regions:['Tanzania']};
 assert.strictEqual((await a.call('PUT','api/setup',body)).status,200);
 const seen=(await b.get('api/setup')).data;
 assert.deepStrictEqual([seen.answers,seen.needed],[null,true],'B sees nothing of A');
 assert.ok(!(await b.get('api/settings')).data.profile.includes('Sample: A Co'));
 assert.strictEqual((await b.post('api/setup/dismiss',{})).status,200);
 assert.strictEqual((await a.get('api/setup')).data.dismissed,false,"B's Not now does not reach A");
 assert.strictEqual((await a.get('api/setup')).data.answers.organisation,'Sample: A Co');
});

test('WhatsApp numbers and codes stay with their own person in their own workspace',async()=>{
 const aOwner=(await sql("SELECT id FROM users WHERE email=$1",[OWNER.email]))[0].id;
 await sql("UPDATE users SET whatsapp_number='255712345678',whatsapp_verified_at=now() WHERE id=$1",[aOwner]);
 await sql("INSERT INTO whatsapp_codes(organization_id,user_id,number,code_hash,expires_at) VALUES(1,$1,'255712345678','x',now()+interval '10 minutes')",[aOwner]);
 const seen=(await b.get('api/me/alerts')).data.whatsapp;assert.deepStrictEqual([seen.verified,seen.number,seen.codeWaiting],[false,null,false],'B sees nothing of A');
 assert.strictEqual((await b.post('api/me/whatsapp/verify',{code:'123456'})).status,400,"B cannot use A's waiting code");
 assert.strictEqual((await b.call('DELETE','api/me/whatsapp')).status,200);
 assert.strictEqual((await sql('SELECT whatsapp_number AS n FROM users WHERE id=$1',[aOwner]))[0].n,'255712345678',"B's removal does not reach A");
 assert.strictEqual((await sql('SELECT count(*)::int AS n FROM whatsapp_codes WHERE user_id=$1',[aOwner]))[0].n,1);
});
