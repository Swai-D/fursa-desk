// M7: keys and technical settings belong to Odessa Lab (platform page); users keep their profile, sources, costs view and alerts.
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
const test=require('node:test'),assert=require('node:assert');
const {startServer,client,sql,OWNER,PLATFORM}=require('./helpers');
const KEY='sk-ant-page-key-0123456789',MASTER='a-long-master-key-for-tests-0123456789';
let server,owner,admin;
const login=async()=>{owner=client(server.base);await owner.signIn(OWNER.email,OWNER.password);admin=client(server.base);assert.strictEqual((await admin.signIn(PLATFORM.email,PLATFORM.password)).status,200)};
delete process.env.ENCRYPTION_KEY;
test.before(async()=>{server=await startServer();await login()});
test.after(()=>{server?.stop();require('../db').pool.end()});

test('without ENCRYPTION_KEY keys cannot be saved on the page, and the page says so',async()=>{
 const r=(await admin.get('api/platform/keys')).data;
 assert.strictEqual(r.canStore,false);
 const put=await admin.call('PUT','api/platform/keys/ANTHROPIC_API_KEY',{value:KEY});
 assert.strictEqual(put.status,400);assert.match(put.data.error,/ENCRYPTION_KEY/);assert.ok(!JSON.stringify(put.data).includes(KEY));
 assert.deepStrictEqual(await sql('SELECT * FROM platform_secrets'),[]);
});

test('keys: saved encrypted, never returned, checked, audited, and the page value wins over the server variable',async()=>{
 server.stop();process.env.ENCRYPTION_KEY=MASTER;process.env.ANTHROPIC_API_KEY='env-anthropic-value';
 server=await startServer();await login();
 const secrets=require('../secrets');
 assert.strictEqual((await admin.get('api/platform/keys')).data.canStore,true);
 const status=name=>admin.get('api/platform/keys').then(r=>r.data.keys.find(k=>k.name===name));
 assert.deepStrictEqual([(await status('ANTHROPIC_API_KEY')).set,(await status('ANTHROPIC_API_KEY')).source],[true,'server']);
 // bad values are refused with a clear reason, and the value is never repeated
 for(const [name,value] of [['ANTHROPIC_API_KEY',''],['ANTHROPIC_API_KEY','short'],['ANTHROPIC_API_KEY','has a space in the middle'],['ANTHROPIC_API_KEY','x'.repeat(401)],['ANTHROPIC_API_KEY',123],['WHATSAPP_PHONE_ID','abc-not-digits'],['EMAIL_FROM','no-at-sign-here']]){
  const r=await admin.call('PUT','api/platform/keys/'+name,{value});
  assert.strictEqual(r.status,400,name+' '+value);assert.ok(!JSON.stringify(r.data).includes(String(value).slice(0,20))||typeof value!=='string'||value.length<9,'the value is not repeated');
 }
 assert.strictEqual((await admin.call('PUT','api/platform/keys/NOT_A_KEY',{value:KEY})).status,404);
 const put=await admin.call('PUT','api/platform/keys/ANTHROPIC_API_KEY',{value:' '+KEY+' '});
 assert.strictEqual(put.status,200);
 assert.ok(!JSON.stringify(put.data).includes(KEY),'the key is not in the answer');
 assert.ok(!JSON.stringify((await admin.get('api/platform/keys')).data).includes(KEY),'nor in the list');
 const row=(await sql("SELECT value_enc FROM platform_secrets WHERE name='ANTHROPIC_API_KEY'"))[0];
 assert.ok(!row.value_enc.includes(KEY)&&!Buffer.from(row.value_enc.split(':')[3],'base64').includes(KEY),'saved encrypted');
 assert.strictEqual((await status('ANTHROPIC_API_KEY')).source,'page');
 // a plain sender address is shown (it is not a secret); a token never is
 assert.strictEqual((await admin.call('PUT','api/platform/keys/EMAIL_FROM',{value:'Fursa Desk <alerts@example.com>'})).status,200);
 assert.strictEqual((await status('EMAIL_FROM')).value,'Fursa Desk <alerts@example.com>');assert.strictEqual('value' in await status('ANTHROPIC_API_KEY'),false);
 // nothing secret in the logs; the audit says who and which key
 const log=await sql("SELECT action,details FROM audit_log WHERE action LIKE 'platform.%key'");
 assert.ok(log.length>=2&&!JSON.stringify(log).includes(KEY)&&log.some(l=>l.details.name==='ANTHROPIC_API_KEY'));
 // another copy of the app reads it back, and it wins over the variable
 await secrets.load();assert.strictEqual(secrets.get('ANTHROPIC_API_KEY'),KEY);
 // a value moved to another key does not open, and neither does one saved with another master key
 const said=console.error;console.error=()=>{};
 try{
  await sql("INSERT INTO platform_secrets(name,value_enc) VALUES('GEMINI_API_KEY',$1)",[row.value_enc]);
  await secrets.load();assert.notStrictEqual(secrets.get('GEMINI_API_KEY'),KEY,'sealed to its own name');
  process.env.ENCRYPTION_KEY='another-master-key-that-is-long-enough-99';await secrets.load();
  assert.strictEqual(secrets.get('ANTHROPIC_API_KEY'),'env-anthropic-value','a value that cannot be opened falls back to the server variable');
 }finally{console.error=said;process.env.ENCRYPTION_KEY=MASTER}
 await sql("DELETE FROM platform_secrets WHERE name='GEMINI_API_KEY'");await secrets.load();
 // removing the page value goes back to the variable
 assert.strictEqual((await admin.call('DELETE','api/platform/keys/ANTHROPIC_API_KEY')).status,200);
 assert.strictEqual((await status('ANTHROPIC_API_KEY')).source,'server');await secrets.load();assert.strictEqual(secrets.get('ANTHROPIC_API_KEY'),'env-anthropic-value');
 delete process.env.ANTHROPIC_API_KEY;
 // customers never reach any of it
 assert.strictEqual((await owner.get('api/platform/keys')).status,403);
 assert.strictEqual((await owner.call('PUT','api/platform/keys/APIFY_TOKEN',{value:KEY})).status,403);
});

test('technical settings are set per workspace by Odessa Lab, and never show the profile',async()=>{
 const made=(await admin.post('api/platform/workspaces',{name:'Sample Co',ownerName:'Sample Owner',ownerEmail:'sample-owner@example.com',trialDays:30})).data;
 const wid=made.workspace.id,pass=made.temporaryPassword;
 await sql("UPDATE users SET must_change_password=FALSE WHERE email='sample-owner@example.com'");
 await sql("UPDATE settings SET value=value||'{\"profile\":\"Private profile of Sample Co.\"}' WHERE organization_id=$1 AND key='ingest'",[wid]);
 const cust=client(server.base);assert.strictEqual((await cust.signIn('sample-owner@example.com',pass)).status,200);
 const got=await admin.get(`api/platform/workspaces/${wid}/settings`);
 assert.strictEqual(got.status,200);assert.ok(!JSON.stringify(got.data).includes('Private profile'),'the platform admin never sees the profile');
 assert.deepStrictEqual(Object.keys(got.data.settings).sort(),['backupDraftModel','backupModel','dailyCapUsd','draftModel','intervalHours','maxAgeDays','model','postsPerSource','runsPerDay']);
 assert.ok(got.data.models.length>=6);
 // what the plan allows stays the ceiling; a profile cannot be written from here
 const over=await admin.call('PUT',`api/platform/workspaces/${wid}/settings`,{runsPerDay:3});assert.strictEqual(over.status,400);assert.match(over.data.error,/plan allows at most 2 runs a day/);
 assert.strictEqual((await admin.call('PUT',`api/platform/workspaces/${wid}/settings`,{profile:'Hacked'})).status,400);
 assert.strictEqual((await admin.call('PUT',`api/platform/workspaces/${wid}/settings`,{alertMinFit:5})).status,400,'the alert score is the owner\'s');
 assert.strictEqual((await admin.call('PUT',`api/platform/workspaces/${wid}/settings`,{model:'claude-sonnet-5-5',runsPerDay:1,intervalHours:12})).status,200);
 assert.strictEqual((await admin.call('PUT','api/platform/workspaces/999999/settings',{runsPerDay:1})).status,404);
 const mine=(await cust.get('api/settings')).data;
 assert.deepStrictEqual([mine.model,mine.runsPerDay,mine.intervalHours,mine.profile],['claude-sonnet-5-5',1,12,'Private profile of Sample Co.'],'the owner sees the values, and the profile is untouched');
 // the owner can change the profile and the alert score only
 assert.strictEqual((await cust.call('PUT','api/settings',{model:'claude-opus-5-5'})).status,400);
 assert.strictEqual((await cust.call('PUT','api/settings',{profile:'New words.',alertMinFit:80})).status,200);
 // the customer reads the change in their own log, and Odessa Lab in the platform log
 assert.ok((await cust.get('api/audit')).data.some(r=>r.action==='platform.set_settings'));
 assert.ok((await sql("SELECT 1 FROM audit_log WHERE action='platform.set_settings' AND organization_id=(SELECT id FROM organizations WHERE is_platform)")).length);
 // a platform admin has no way to read the customer's settings page API
 assert.strictEqual((await admin.get('api/settings')).status,403);
});

test('Costs: what this workspace spent, by day and by model, against its limits',async()=>{
 await sql('DELETE FROM ai_usage');await sql('DELETE FROM ingest_runs');
 await sql("INSERT INTO ai_usage(organization_id,model,input_tokens,output_tokens,cost_usd,created_at) VALUES(1,'claude-haiku-5-5',100,50,0.25,now()),(1,'claude-haiku-5-5',100,50,0.10,now()-interval '1 day'),(1,'gemini-3.1-flash-lite',100,50,0.005,now())");
 await sql("INSERT INTO ingest_runs(organization_id,status,new_posts,added,finished_at) VALUES(1,'done',7,2,now()),(1,'done',3,1,now())");
 const c=(await owner.get('api/usage')).data;
 assert.ok(Math.abs(c.todayUsd-0.255)<1e-9);assert.ok(c.monthUsd>=0.255);
 assert.strictEqual(c.dailyCapUsd,1);assert.strictEqual(c.monthlyCapUsd,null,'no monthly limit on the first workspace');
 assert.strictEqual(c.postsThisMonth,10);
 assert.deepStrictEqual(c.models.map(m=>m.model).sort(),['Claude Haiku 5.5 (cheapest)','Gemini 3.1 Flash-Lite (cheapest)']);
 assert.ok(c.days.length>=1&&c.days.every(d=>/^\d{4}-\d\d-\d\d$/.test(d.day)));
 assert.ok(Number.isInteger(c.mostPostsPerDay));
});

test('the pages: owners see profile, sources, costs and alerts only; Odessa Lab sees keys',async()=>{
 const {chromium}=require('playwright');
 const browser=await chromium.launch();
 try{
  for(const width of [1366,390]){
   const make=async creds=>{
    const ctx=await browser.newContext({viewport:{width,height:900}}),errors=[];
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({contentType:'text/css',body:''}));
    assert.ok((await ctx.request.post(server.base+'api/login',{data:creds})).ok());
    const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>m.type()==='error'&&errors.push(m.text()));
    return {ctx,page,errors};
   };
   const o=await make(OWNER);
   await o.page.goto(server.base+'settings.html');
   for(const h of ['Watched on Instagram','About you and your ventures','Costs','My alerts'])await o.page.getByRole('heading',{name:h,exact:true}).waitFor();
   const text=await o.page.locator('#page').innerText();
   for(const gone of ['AI models','APIFY_TOKEN','ANTHROPIC_API_KEY','Model that reads posts','Daily AI limit','Look back']){assert.ok(!text.includes(gone),`owner page still shows: ${gone}`)}
   await o.page.getByText('AI today').waitFor();await o.page.getByText('By model this month').waitFor();
   await o.page.getByLabel('New-match alerts: fit score of at least').fill('85');
   await o.page.getByRole('button',{name:'Save my alerts'}).click();await o.page.locator('.btoast',{hasText:'Alerts saved'}).waitFor();
   assert.strictEqual((await sql("SELECT (value->>'alertMinFit')::int AS n FROM settings WHERE organization_id=1 AND key='ingest'"))[0].n,85);
   await o.page.getByRole('button',{name:'Save profile'}).waitFor();
   assert.ok(await o.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'sideways scroll on Settings');
   if(process.env.SHOTS)await o.page.screenshot({path:`${process.env.SHOTS}/settings-${width}.png`,fullPage:true});
   assert.deepStrictEqual(o.errors,[]);await o.ctx.close();

   const p=await make({email:PLATFORM.email,password:PLATFORM.password});
   await p.page.goto(server.base+'platform.html');
   await p.page.getByRole('heading',{name:'Keys and server settings'}).waitFor();
   const row=p.page.locator('tr',{hasText:'Apify token'});
   await row.getByRole('button',{name:'Add'}).click();
   await p.page.getByLabel('New value').fill('apify_api_page_value_12345');
   assert.strictEqual(await p.page.getByLabel('New value').getAttribute('type'),'password','a secret is typed hidden');
   await p.page.getByRole('button',{name:'Save',exact:true}).click();
   await p.page.locator('.btoast',{hasText:'Saved'}).waitFor();
   await p.page.locator('tr',{hasText:'Apify token'}).getByText('Set on this page').waitFor();
   assert.ok(!(await p.page.content()).includes('apify_api_page_value_12345'),'the value is not shown again');
   await p.page.locator('tr',{hasText:'Apify token'}).getByRole('button',{name:'Remove'}).click();
   await p.page.locator('.modal.show').getByRole('button',{name:'Remove',exact:true}).click();
   await p.page.locator('tr',{hasText:'Apify token'}).getByText('Missing').waitFor();
   assert.ok(await p.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'sideways scroll on Platform');
   if(process.env.SHOTS)await p.page.screenshot({path:`${process.env.SHOTS}/platform-keys-${width}.png`,fullPage:true});
   assert.deepStrictEqual(p.errors,[]);await p.ctx.close();
  }
 }finally{await browser.close()}
});
