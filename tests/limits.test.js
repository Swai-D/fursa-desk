// What a workspace may use: set only by Odessa Lab, never raised by the owner, and a total ceiling over everyone.
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
process.env.PLATFORM_DAILY_CAP_USD='2';
const test=require('node:test'),assert=require('node:assert');
const {startServer,client,sql,OWNER,PLATFORM}=require('./helpers');
const budget=require('../budget'),limits=require('../limits');

let server,admin,customer,owner,orgId;
const PASS='Pw-'+require('node:crypto').randomBytes(9).toString('base64url')+'-dD4!';
const rows=d=>Array.isArray(d)?d:d.items;
const use=(org,usd)=>sql("INSERT INTO ai_usage(organization_id,model,input_tokens,output_tokens,cost_usd) VALUES($1,'claude-haiku-5-5',0,0,$2)",[org,usd]);
test.before(async()=>{
 server=await startServer();
 admin=client(server.base);await admin.signIn(PLATFORM.email,PLATFORM.password);
 customer=client(server.base);await customer.signIn(OWNER.email,OWNER.password);
 const made=await admin.post('api/platform/workspaces',{name:'Sample: Limits Co',ownerName:'Sample Owner',ownerEmail:'owner@limits.example.com'});
 orgId=made.data.workspace.id;
 owner=client(server.base);await owner.signIn('owner@limits.example.com',made.data.temporaryPassword);
 await owner.post('api/me/password',{currentPassword:made.data.temporaryPassword,password:PASS});
});
test.after(()=>{server?.stop();require('../db').pool.end()});

test('a new customer workspace starts with the plan limits, the first workspace has none',async()=>{
 assert.deepStrictEqual((await sql('SELECT limits FROM organizations WHERE id=$1',[orgId]))[0].limits,limits.PLAN);
 assert.deepStrictEqual((await customer.get('api/settings')).data.plan,{});
 assert.deepStrictEqual((await owner.get('api/settings')).data.plan,limits.PLAN);
});

test('only Odessa Lab sets limits, and bad values are refused',async()=>{
 const url=`api/platform/workspaces/${orgId}/limits`;
 for(const bad of [{},{maxSources:0},{maxSources:1.5},{dailyUsd:-1},{dailyUsd:'5'},{runsPerDay:99},{draftsAtOnce:9}])assert.strictEqual((await admin.post(url,bad)).status,400,JSON.stringify(bad));
 assert.strictEqual((await owner.post(url,{maxSources:50})).status,403,'the customer cannot raise their own');
 assert.strictEqual((await admin.post('api/platform/workspaces/99999/limits',{maxSources:3})).status,404);
 const r=await admin.post(url,{maxSources:3});assert.strictEqual(r.status,200);assert.strictEqual(r.data.limits.maxSources,3);assert.strictEqual(r.data.limits.dailyUsd,0.5,'other limits stay');
 assert.strictEqual((await admin.post(url,{draftsAtOnce:null})).data.limits.draftsAtOnce,undefined,'an empty field removes that limit');
 assert.strictEqual((await admin.post(url,{draftsAtOnce:1})).data.limits.draftsAtOnce,1);
 assert.ok(rows((await owner.get('api/audit')).data).some(a=>a.action==='platform.set_limits'),'the customer sees the change in their log');
});

test('two sources added at the same moment cannot pass the limit together',async()=>{
 await sql("DELETE FROM sources WHERE organization_id=$1",[orgId]);
 await sql("INSERT INTO sources(organization_id,kind,value) SELECT $1,'account','sample_fill_'||g FROM generate_series(1,2) g",[orgId]);
 const both=await Promise.all(['sample_race_a','sample_race_b'].map(v=>owner.post('api/sources',{kind:'account',value:v})));
 assert.deepStrictEqual(both.map(r=>r.status).sort(),[201,400]);
 await sql("DELETE FROM sources WHERE organization_id=$1",[orgId]);
});

test('the source limit holds',async()=>{
 for(const n of [1,2,3])assert.strictEqual((await owner.post('api/sources',{kind:'account',value:'sample_account_'+n})).status,201);
 const fourth=await owner.post('api/sources',{kind:'account',value:'sample_account_4'});
 assert.strictEqual(fourth.status,400);assert.match(fourth.data.error||fourth.data.message,/plan allows 3 sources/);
 assert.strictEqual((await customer.post('api/sources',{kind:'account',value:'sample_account_x'})).status,201,'the first workspace has no source limit');
});

test('an owner can lower settings but never go above the plan, and the plan wins over old values',async()=>{
 const put=async b=>{const p=client(server.base);await p.signIn(PLATFORM.email,PLATFORM.password);return p.call('PUT',`api/platform/workspaces/${orgId}/settings`,b)};
 assert.strictEqual((await put({dailyCapUsd:0.4,runsPerDay:1,postsPerSource:5})).status,200);
 for(const bad of [{dailyCapUsd:0.6},{runsPerDay:3},{postsPerSource:11}])assert.strictEqual((await put(bad)).status,400,JSON.stringify(bad));
 // a value saved before the plan was lowered is held down when read
 await sql("UPDATE settings SET value=value||'{\"dailyCapUsd\":50,\"runsPerDay\":24}' WHERE organization_id=$1 AND key='ingest'",[orgId]);
 const s=(await owner.get('api/settings')).data;
 assert.deepStrictEqual([s.dailyCapUsd,s.runsPerDay],[0.5,2]);
});

test('the day, month and total limits each stop a paid call, and say which',async()=>{
 await sql('DELETE FROM ai_usage');
 const ask=(org,estimate,o={})=>budget.blocked(org,{estimate,cap:10,monthlyCap:5,...o});
 assert.strictEqual(await ask(orgId,0.5),null);
 assert.strictEqual(await ask(orgId,0.5,{cap:0.4}),'day');
 // 4.80 of 5.00 spent this month (the total limit is raised here so only the month can stop it)
 process.env.PLATFORM_DAILY_CAP_USD='50';
 await use(orgId,4.8);
 assert.strictEqual(await ask(orgId,0.5),'month');assert.match(budget.say('month',5),/month's AI limit of US\$ 5.00/);
 assert.strictEqual(await ask(orgId,0.1),null,'what is left of the month still works');
 process.env.PLATFORM_DAILY_CAP_USD='2';
 await sql('DELETE FROM ai_usage');
 // another workspace uses most of the total, 2.00 a day
 await use(1,1.9);
 assert.strictEqual(await ask(orgId,0.2),'all');assert.match(budget.say('all'),/total AI limit/);
 assert.strictEqual(await ask(orgId,0.05),null);
 assert.strictEqual(await ask(1,0.5),null,'the first workspace is not held back by the total');
 assert.deepStrictEqual([await budget.spentAll(),limits.ceiling()],[1.9,2]);
});

test('workspaces made before the limits existed get the plan, the first one stays free',async()=>{
 const text=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','migrations','003_limits.sql'),'utf8');
 await sql("UPDATE organizations SET limits='{}' WHERE id=$1",[orgId]);
 await sql(text.slice(text.indexOf('UPDATE organizations'),text.indexOf(';',text.indexOf('UPDATE organizations'))+1));
 // migration 005 adds the WhatsApp limit to the workspaces that already have the plan
 const m5=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','migrations','005_whatsapp.sql'),'utf8');
 await sql(m5.slice(m5.indexOf('UPDATE organizations'),m5.lastIndexOf(';')+1));
 assert.deepStrictEqual((await sql('SELECT limits FROM organizations WHERE id=$1',[orgId]))[0].limits,limits.PLAN);
 assert.deepStrictEqual((await sql('SELECT limits FROM organizations WHERE id=1'))[0].limits,{});
 await admin.post(`api/platform/workspaces/${orgId}/limits`,{maxSources:3});
});

test('a price is only set aside when every limit leaves room',async()=>{
 await sql('DELETE FROM ai_usage');
 const money=await budget.reserve({org:orgId,model:'claude-haiku-5-5',estimate:0.3,cap:0.5,monthlyCap:8});
 assert.ok(money);
 assert.strictEqual(await budget.reserve({org:orgId,model:'claude-haiku-5-5',estimate:0.3,cap:0.5,monthlyCap:8}),null,'the day is used up by the first one');
 assert.strictEqual(await budget.reserve({org:orgId,model:'claude-haiku-5-5',estimate:0.1,cap:0.5,monthlyCap:0.2}),null,'the month');
 await money.cancel();
 // two workspaces asking at once cannot pass the total together
 await sql('DELETE FROM ai_usage');
 const both=await Promise.all([1,orgId].map(org=>budget.reserve({org,model:'claude-haiku-5-5',estimate:1.5,cap:10,monthlyCap:10})));
 assert.strictEqual(both.filter(Boolean).length,1);
});

test('the platform page shows spend and the total, never rows',async()=>{
 await sql('DELETE FROM ai_usage');await use(orgId,0.25);
 const list=(await admin.get('api/platform/workspaces')).data.find(w=>w.id===orgId);
 assert.deepStrictEqual([list.spent_today_usd,list.spent_month_usd],[0.25,0.25]);
 assert.deepStrictEqual((await admin.get('api/platform/usage')).data,{todayUsd:0.25,ceilingUsd:2});
 assert.strictEqual((await owner.get('api/platform/usage')).status,403);
});
