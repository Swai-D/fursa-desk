// Email alerts: who gets what, never twice, never across workspaces, never from a workspace that may not work.
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
const test=require('node:test'),assert=require('node:assert'),http=require('node:http');
const {startServer,client,sql,OWNER}=require('./helpers');

// a stand-in for the email service
const mails=[];let mode='ok',mailServer;
const KEYS={RESEND_API_KEY:'re_test_key',EMAIL_FROM:'Fursa Desk <alerts@example.com>',APP_URL:'https://fursa.example.com/'};
let server,owner,alerts,budget;
const day=n=>{const d=new Date(budget.today()+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const opp=async(org,title,{stage='Inbox',fit=null,deadline=null}={})=>(await sql('INSERT INTO opportunities(organization_id,title,organisation,stage,fit_score,deadline) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[org,title,'Sample Org',stage,fit,deadline]))[0].id;
const to=addr=>mails.filter(m=>m.to[0]===addr);
const reset=async()=>{mails.length=0;mode='ok';await sql('UPDATE users SET alerts_fit=TRUE,alerts_deadlines=TRUE');await sql('DELETE FROM alert_log');await sql('DELETE FROM opportunities')};

test.before(async()=>{
 mailServer=http.createServer((req,res)=>{let b='';req.on('data',c=>b+=c);req.on('end',()=>{
  if(mode==='fail'){res.writeHead(500);return res.end('{"message":"to: member@alerts.example.com is invalid"}')}
  mails.push({...JSON.parse(b),auth:req.headers.authorization});res.writeHead(200,{'content-type':'application/json'});res.end('{"id":"x"}')})});
 await new Promise(r=>mailServer.listen(0,r));
 process.env.MAIL_API_URL=`http://127.0.0.1:${mailServer.address().port}/emails`;
 server=await startServer();owner=client(server.base);await owner.signIn(OWNER.email,OWNER.password);
 alerts=require('../alerts');budget=require('../budget');
 assert.strictEqual((await owner.post('api/users',{name:'Sample Member',email:'member@alerts.example.com',role:'member',password:'Temporary-7781!'})).status,201);
});
test.after(()=>{server?.stop();mailServer?.close();require('../db').pool.end()});
const on=()=>Object.assign(process.env,KEYS),off=()=>{for(const k of Object.keys(KEYS))delete process.env[k]};

test('without an email key or sender address nothing is sent and nothing is marked as sent',async()=>{
 off();await reset();const id=await opp(1,'Sample: fits well',{fit:90});
 const r=await alerts.tick();assert.deepStrictEqual([r.sent,r.off],[0,true]);
 assert.strictEqual((await sql('SELECT count(*)::int AS n FROM alert_log'))[0].n,0);assert.strictEqual(mails.length,0);
 on();assert.ok(id);
});

test('a new match and two deadlines become one email per person, with what each person asked for',async()=>{
 on();await reset();
 await sql("UPDATE users SET alerts_fit=FALSE WHERE email='member@alerts.example.com'");
 const fit=await opp(1,'Sample: <b>Great</b> grant',{fit:85}),weak=await opp(1,'Sample: weak match',{fit:40});
 const week=await opp(1,'Sample: in five days',{stage:'Reviewing',deadline:day(5)}),tomorrow=await opp(1,'Sample: tomorrow',{stage:'Applying',deadline:day(1)});
 const far=await opp(1,'Sample: far away',{stage:'Reviewing',deadline:day(30)}),done=await opp(1,'Sample: submitted',{stage:'Submitted',deadline:day(2)});
 const r=await alerts.tick();assert.strictEqual(r.sent,2);
 const [o]=to(OWNER.email),[m]=to('member@alerts.example.com');
 assert.ok(o&&m);assert.strictEqual(o.auth,'Bearer re_test_key');assert.strictEqual(o.from,KEYS.EMAIL_FROM);
 assert.strictEqual(o.subject,'Fursa Desk: 1 new and 2 deadlines');
 for(const need of ['Sample: <b>Great</b> grant','Sample: in five days','Sample: tomorrow',`https://fursa.example.com/opportunity.html?id=${fit}`,'Settings > My alerts'])assert.ok(o.text.includes(need),need);
 for(const never of ['weak match','far away','submitted'])assert.ok(!o.text.includes(never)&&!o.html.includes(never),never);
 assert.ok(o.html.includes('&lt;b&gt;Great&lt;/b&gt;')&&!o.html.includes('<b>Great</b>'),'titles are escaped in the html');
 assert.ok(o.html.includes(`href="https://fursa.example.com/opportunity.html?id=${fit}"`));
 assert.ok(!m.text.includes('Great')&&m.text.includes('in five days')&&m.text.includes('tomorrow'),'a person who turned off match alerts only gets deadlines');
 assert.deepStrictEqual((await sql('SELECT opportunity_id AS id,kind FROM alert_log ORDER BY kind,opportunity_id')).map(x=>`${x.kind}:${x.id}`),
  [`d1:${tomorrow}`,`d7:${week}`,`d7:${tomorrow}`,`fit:${fit}`]);
 // the same things are not announced again
 mails.length=0;assert.strictEqual((await alerts.tick()).sent,0);assert.strictEqual(mails.length,0);
 // the five-day item reaches one day: now it is announced again, once, as a deadline for tomorrow
 await sql('UPDATE opportunities SET deadline=$2 WHERE id=$1',[week,day(1)]);
 assert.strictEqual((await alerts.tick()).sent,2);assert.match(to(OWNER.email)[0].subject,/1 deadline$/);
 mails.length=0;assert.strictEqual((await alerts.tick()).sent,0);
 assert.ok(weak&&far&&done);
});

test('if the email service is down nothing is marked as sent, and the next round delivers',async()=>{
 on();await reset();const id=await opp(1,'Sample: retry me',{fit:95});
 mode='fail';const spy=console.error;let said='';console.error=(...a)=>{said+=a.join(' ')};
 try{assert.strictEqual((await alerts.tick()).sent,0)}finally{console.error=spy}
 assert.strictEqual((await sql('SELECT count(*)::int AS n FROM alert_log'))[0].n,0);
 assert.ok(said.includes('answered 500')&&!said.includes('member@alerts'),'the failure is reported without copying the address');
 mode='ok';assert.strictEqual((await alerts.tick()).sent,2);assert.ok(to(OWNER.email)[0].text.includes('retry me'));assert.ok(id);
});

test('the fit score for an alert is each workspace\'s own setting',async()=>{
 on();await reset();
 assert.strictEqual((await owner.call('PUT','api/settings',{alertMinFit:90})).status,200);
 assert.strictEqual((await owner.call('PUT','api/settings',{alertMinFit:101})).status,400);
 await opp(1,'Sample: 85 is below 90',{fit:85});assert.strictEqual((await alerts.tick()).sent,0);
 await opp(1,'Sample: 92 is enough',{fit:92});assert.strictEqual((await alerts.tick()).sent,2);
 await owner.call('PUT','api/settings',{alertMinFit:70});
});

test('each workspace only tells its own people about its own items, and a workspace that may not work is skipped',async()=>{
 on();await reset();
 const B=(await sql("INSERT INTO organizations(name) VALUES('Sample: Workspace B') RETURNING id"))[0].id;
 await sql("INSERT INTO users(organization_id,name,email,role,password_hash) VALUES($1,'Sample B','b@alerts.example.com','owner','x')",[B]);
 const L=(await sql("INSERT INTO organizations(name,trial_ends_at) VALUES('Sample: Locked',now()-interval '30 days') RETURNING id"))[0].id;
 await sql("INSERT INTO users(organization_id,name,email,role,password_hash) VALUES($1,'Sample Locked','locked@alerts.example.com','owner','x')",[L]);
 await opp(1,'Sample: only for A',{fit:88});await opp(B,'Sample: only for B',{fit:88});await opp(L,'Sample: locked workspace',{fit:88});
 assert.strictEqual((await alerts.tick()).sent,3);
 assert.ok(to('b@alerts.example.com')[0].text.includes('only for B')&&!to('b@alerts.example.com')[0].text.includes('only for A'));
 assert.ok(to(OWNER.email)[0].text.includes('only for A')&&!to(OWNER.email)[0].text.includes('only for B'));
 assert.strictEqual(to('locked@alerts.example.com').length,0,'a locked workspace is not emailed');
 assert.strictEqual((await sql('SELECT count(*)::int AS n FROM alert_log WHERE organization_id=$1',[L]))[0].n,0);
 await sql('DELETE FROM users WHERE organization_id IN ($1,$2)',[B,L]);await sql('DELETE FROM opportunities WHERE organization_id IN ($1,$2)',[B,L]);await sql('DELETE FROM organizations WHERE id IN ($1,$2)',[B,L]);
});

test('each person can switch their own alerts, and everyone else is not affected',async()=>{
 on();await reset();
 const get=(await owner.get('api/me/alerts')).data;assert.deepStrictEqual([get.fit,get.deadlines,get.emailOn],[true,true,false],'the web server was started without an email key');
 for(const bad of [{},{fit:true},{fit:'yes',deadlines:true}])assert.strictEqual((await owner.call('PUT','api/me/alerts',bad)).status,400);
 assert.strictEqual((await owner.call('PUT','api/me/alerts',{fit:false,deadlines:false})).status,200);
 await sql("UPDATE users SET alerts_fit=TRUE,alerts_deadlines=TRUE WHERE email='member@alerts.example.com'");
 await opp(1,'Sample: for the member only',{fit:99});
 assert.strictEqual((await alerts.tick()).sent,1);assert.strictEqual(to(OWNER.email).length,0);assert.strictEqual(to('member@alerts.example.com').length,1);
 await owner.call('PUT','api/me/alerts',{fit:true,deadlines:true});
});

test('the alert list is cleared with its opportunity, and starting the feature does not announce the old Inbox',async()=>{
 await reset();const id=await opp(1,'Sample: gone soon',{fit:90});await sql("INSERT INTO alert_log(organization_id,opportunity_id,kind) VALUES(1,$1,'fit')",[id]);
 await sql('DELETE FROM opportunities WHERE id=$1',[id]);assert.strictEqual((await sql('SELECT count(*)::int AS n FROM alert_log'))[0].n,0);
 const text=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','migrations','004_alerts.sql'),'utf8');
 const old=await opp(1,'Sample: was already here',{fit:99});
 await sql(text.slice(text.indexOf('INSERT INTO alert_log'),text.lastIndexOf(';')+1));
 assert.strictEqual((await sql("SELECT count(*)::int AS n FROM alert_log WHERE opportunity_id=$1 AND kind='fit'",[old]))[0].n,1);
 mails.length=0;on();assert.strictEqual((await alerts.tick()).sent,0);
});
