// M8: the public welcome page, self-registration with a 14-day trial, and the Help page.
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
const test=require('node:test'),assert=require('node:assert'),crypto=require('crypto');
const {startServer,client,sql,OWNER,PLATFORM}=require('./helpers');
// passwords are made at run time so no password sits in the source
const pw=()=>'Pw-'+crypto.randomBytes(9).toString('hex');
const form=(n,over={})=>{const p=pw();return {workspaceName:`Sample Company ${n}`,name:`Sample Person ${n}`,email:`person${n}@example.org`,password:p,passwordAgain:p,terms:true,...over}};
let server;
const restart=async env=>{server?.stop();Object.assign(process.env,env);server=await startServer()};
const ENV={SIGNUP_PER_IP_PER_HOUR:'50',SIGNUP_MAX_PER_DAY:'500'};
test.before(()=>restart(ENV));
test.after(()=>{server?.stop();for(const k of Object.keys(ENV).concat(['SIGNUP_ENABLED']))delete process.env[k];require('../db').pool.end()});
const page=(path,cookie='')=>fetch(server.base+path,{redirect:'manual',headers:cookie?{cookie}:{}});

test('public pages: the bare address welcomes a visitor, other pages still ask for a sign-in',async()=>{
 const root=await page('');assert.strictEqual(root.status,302);assert.strictEqual(root.headers.get('location'),'welcome.html');
 assert.strictEqual((await page('index.html')).headers.get('location'),'login.html');
 for(const p of ['inbox.html','settings.html','platform.html','opportunity.html'])assert.strictEqual((await page(p)).headers.get('location'),'login.html',p);
 for(const [p,text] of [['welcome.html','Start 14 days free'],['register.html','Create my workspace'],['help.html','Fursa Desk never submits an application']]){
  const r=await page(p);assert.strictEqual(r.status,200,p);assert.match(await r.text(),new RegExp(text),p);
 }
 // links in the pages point at files that exist, with the right capitals
 for(const p of ['welcome.html','register.html','help.html','login.html']){
  const html=await (await page(p)).text();
  for(const [,href] of html.matchAll(/(?:href|src)="((?:assets\/|[\w-]+\.html)[^"#?]*)/g)){
   const r=await fetch(server.base+href.replace(/\?.*/,''),{redirect:'manual'});
   assert.ok(r.status===200||r.status===302,`${p} links to ${href}: ${r.status}`);
  }
 }
 const info=(await client(server.base).get('api/signup-info')).data;
 assert.deepStrictEqual([info.open,info.trialDays],[true,14]);
});

test('registering opens a private workspace with a 14-day trial and signs the person in',async()=>{
 const a=client(server.base);await a.signIn(OWNER.email,OWNER.password);
 const before=(await a.get('api/opportunities')).data.total;
 await sql("INSERT INTO opportunities(organization_id,title,organisation,stage) VALUES(1,'Sample: A only','Sample Org','Inbox')");
 const f=form(1),c=client(server.base);
 const r=await c.post('api/register',f);
 assert.strictEqual(r.status,201,JSON.stringify(r.data));assert.strictEqual(r.data.trialDays,14);
 const me=(await c.get('api/me')).data;
 assert.deepStrictEqual([me.role,me.email,me.name,me.mustChangePassword,me.workspace.state,me.workspace.daysLeft],['owner','person1@example.org','Sample Person 1',false,'trial',14]);
 assert.strictEqual(me.workspace.name,'Sample Company 1');
 const row=(await sql("SELECT g.id,g.signup,g.limits,g.trial_ends_at,u.terms_accepted_at,u.password_hash,u.seen_welcome FROM organizations g JOIN users u ON u.organization_id=g.id WHERE u.email='person1@example.org'"))[0];
 assert.strictEqual(row.signup,'self');assert.ok(row.terms_accepted_at);assert.strictEqual(row.seen_welcome,false);
 assert.ok(!row.password_hash.includes(f.password)&&row.password_hash.startsWith('$2'),'the password is stored hashed');
 assert.ok(Math.abs(new Date(row.trial_ends_at)-Date.now()-14*864e5)<36e5,'14 days');
 assert.strictEqual(row.limits.maxSources,5,'the trial has the plan limits of any customer');
 assert.deepStrictEqual((await sql("SELECT value->>'profile' AS p FROM settings WHERE organization_id=$1 AND key='ingest'",[row.id]))[0].p,'','an empty profile of its own');
 assert.strictEqual((await sql("SELECT count(*)::int AS n FROM audit_log WHERE organization_id=$1 AND action='self_signup'",[row.id]))[0].n,1);
 // private: nothing of the first workspace is visible, and the new workspace is not the first one
 assert.deepStrictEqual((await c.get('api/opportunities')).data,{items:[],total:0});
 assert.strictEqual((await c.get('api/settings')).data.profile,'');
 assert.strictEqual((await c.get('api/users')).data.length,1);
 assert.strictEqual((await a.get('api/opportunities')).data.total,before+1,'the first workspace is untouched');
 // the new owner can use the app normally
 assert.strictEqual((await c.post('api/opportunities',{title:'Sample: first one',organisation:'Sample Org'})).status,201);
 assert.ok(!(await a.get('api/opportunities')).data.items.some(o=>o.title==='Sample: first one'));
 // and signs in later with the same details
 const again=client(server.base);assert.strictEqual((await again.signIn('person1@example.org',f.password)).status,200);
 // Odessa Lab sees that it began as a self sign-up
 const p=client(server.base);await p.signIn(PLATFORM.email,PLATFORM.password);
 const w=(await p.get('api/platform/workspaces')).data.find(x=>x.id===row.id);
 assert.deepStrictEqual([w.signup,w.state,w.owners[0].email],['self','trial','person1@example.org']);
});

test('registering checks every field, refuses a used email, and never says anything it should not',async()=>{
 const post=body=>client(server.base).call('POST','api/register',body);
 const ok=form(2);
 for(const [why,over,match] of [
  ['no company name',{workspaceName:''},/Company or project name/],['one letter name',{name:'A'},/at least 2/],['bad email',{email:'not-an-email'},/valid email/],
  ['short password',{password:pw().slice(0,8),passwordAgain:pw().slice(0,8)},/at least 10/],['common password',(()=>{const w='welcome'+crypto.randomBytes(6).toString('hex');return {password:w,passwordAgain:w}})(),/common/],
  ['passwords differ',{passwordAgain:pw()},/not the same/],['terms not accepted',{terms:false},/terms/],['terms as text',{terms:'true'},/terms/],
  ['the hidden field is filled',{website:'https://spam.example'},/could not be completed/],['name not text',{name:{a:1}},/./],['long company name',{workspaceName:'x'.repeat(101)},/./]]){
  const r=await post({...ok,...over});assert.strictEqual(r.status,400,why+' '+JSON.stringify(r.data));assert.match(r.data.error,match,why);
 }
 assert.strictEqual((await post(null)).status,400);
 assert.strictEqual((await sql("SELECT count(*)::int AS n FROM users WHERE email='person2@example.org'"))[0].n,0,'nothing was created');
 // the same email, in any case, in any workspace
 for(const email of [OWNER.email,OWNER.email.toUpperCase(),' person1@example.org '])assert.strictEqual((await post({...ok,email})).status,409,email);
 const dup=await post({...ok,email:OWNER.email});assert.match(dup.data.error,/already used\. Sign in instead/);
 assert.ok(!JSON.stringify(dup.data).includes(ok.password));
 // two people with the same company name are two workspaces
 assert.strictEqual((await post(form(3,{workspaceName:'Sample Company 1'}))).status,201);
});

test('limits: per connection each hour, for the whole app each day, and a closed door',async()=>{
 await restart({SIGNUP_PER_IP_PER_HOUR:'2',SIGNUP_MAX_PER_DAY:'3'});
 const post=(n,ip)=>client(server.base).call('POST','api/register',form(n),ip?{'x-forwarded-for':ip}:{});
 assert.strictEqual((await post(10)).status,201);
 // a form with a mistake does not use the allowance
 assert.strictEqual((await client(server.base).call('POST','api/register',form(11,{terms:false}))).status,400);
 assert.strictEqual((await post(12)).status,201);
 const third=await post(13);assert.strictEqual(third.status,429);assert.match(third.data.error,/this connection/);
 // another connection can still open one, until the whole app has reached today's limit
 assert.strictEqual((await post(14,'203.0.113.7')).status,201);
 const full=await post(15,'203.0.113.8');assert.strictEqual(full.status,429);assert.match(full.data.error,/paused for today/);
 assert.strictEqual((await sql("SELECT count(*)::int AS n FROM organizations WHERE signup='self'"))[0].n,3);
 await restart({SIGNUP_ENABLED:'false',SIGNUP_PER_IP_PER_HOUR:'50',SIGNUP_MAX_PER_DAY:'500'});
 const closed=await client(server.base).call('POST','api/register',form(20));
 assert.strictEqual(closed.status,403);assert.match(closed.data.error,/closed/);
 assert.strictEqual((await client(server.base).get('api/signup-info')).data.open,false);
 delete process.env.SIGNUP_ENABLED;await restart(ENV);
});

test('the pages in a browser: welcome, register, the dashboard, Help',async()=>{
 const {chromium}=require('playwright');
 const browser=await chromium.launch();
 try{
  let n=100;
  for(const width of [1366,390]){
   const errors=[],ctx=await browser.newContext({viewport:{width,height:900}});
   await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({contentType:'text/css',body:''}));
   const p=await ctx.newPage();
   p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>m.type()==='error'&&errors.push(m.text()));
   const noSideways=async where=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'sideways scroll on '+where);
   // the bare address
   await p.goto(server.base);await p.waitForURL(/welcome\.html/);
   await p.getByRole('heading',{level:1}).waitFor();
   assert.match(await p.locator('h1').innerText(),/Funding is announced on Instagram/);
   assert.ok(await p.getByText('Sample: Youth Innovation Grant').count(),'the example item is marked Sample:');
   for(const h of ['From a post to a submitted application','What you get','You stay in charge','Try it free for 14 days. Then pick a package.'])await p.getByRole('heading',{name:h}).waitFor();
   await noSideways('welcome');
   if(process.env.SHOTS)await p.screenshot({path:`${process.env.SHOTS}/welcome-${width}.png`,fullPage:true});
   await p.getByRole('link',{name:'Start 14 days free'}).first().click();
   await p.waitForURL(/register\.html/);
   // mistakes get an answer at once
   await p.getByRole('button',{name:'Create my workspace'}).click();
   await p.locator('#error',{hasText:'Enter the name of your company or project'}).waitFor();
   const f=form(n++);
   await p.getByLabel('Company or project name').fill(f.workspaceName);await p.getByLabel('Your name').fill(f.name);await p.getByLabel('Email').fill(f.email);
   await p.getByLabel('Password',{exact:true}).fill(f.password);await p.getByLabel('Repeat the password').fill(f.password);
   await p.getByRole('button',{name:'Create my workspace'}).click();
   await p.locator('#error',{hasText:'Accept the terms and the privacy notice'}).waitFor();
   await noSideways('register');
   if(process.env.SHOTS)await p.screenshot({path:`${process.env.SHOTS}/register-${width}.png`,fullPage:true});
   await p.getByLabel(/I accept the/).check();
   await p.getByRole('button',{name:'Create my workspace'}).click();
   await p.waitForURL(/index\.html/);
   // in the dashboard: the welcome box, the Help link, and the checklist
   await p.getByRole('dialog').getByText(`Welcome, Sample`).waitFor();
   assert.ok(await p.getByRole('dialog').getByRole('link',{name:'Help'}).count());
   await p.getByRole('button',{name:'Got it'}).click();
   await p.getByRole('link',{name:'Help'}).first().waitFor({state:'attached'});
   assert.strictEqual(await p.locator('a[aria-label="Help"]').getAttribute('href'),'help.html');
   // Help, signed in: search narrows the topics, and the way back leads to the app
   await p.goto(server.base+'help.html');
   await p.getByRole('heading',{name:'Help',exact:true}).waitFor();
   const all=await p.locator('.wl-article[data-keywords]:visible').count();assert.ok(all>=10);
   await p.getByLabel('Search the help').fill('whatsapp');
   assert.ok(await p.locator('.wl-article[data-keywords]:visible').count()<all);
   await p.getByRole('heading',{name:'Alerts on WhatsApp and email'}).waitFor();
   await p.getByLabel('Search the help').fill('zzzzqqq');await p.getByRole('heading',{name:'Nothing found'}).waitFor();
   await p.getByLabel('Search the help').fill('');assert.strictEqual(await p.locator('.wl-article[data-keywords]:visible').count(),all);
   await p.getByRole('link',{name:'Back to the app'}).waitFor();
   await noSideways('help');
   if(process.env.SHOTS)await p.screenshot({path:`${process.env.SHOTS}/help-${width}.png`,fullPage:true});
   // someone signed in sees the dashboard button on the welcome page
   await p.goto(server.base+'welcome.html');await p.getByRole('link',{name:'Open your dashboard'}).first().waitFor();
   assert.strictEqual(await p.getByRole('link',{name:'Start 14 days free'}).first().isVisible(),false);
   assert.deepStrictEqual(errors,[]);await ctx.close();
  }
  // a platform admin's workspaces list marks the self sign-ups
  const ctx=await browser.newContext({viewport:{width:1366,height:900}});
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({contentType:'text/css',body:''}));
  assert.ok((await ctx.request.post(server.base+'api/login',{data:{email:PLATFORM.email,password:PLATFORM.password}})).ok());
  const p=await ctx.newPage();await p.goto(server.base+'platform.html');
  await p.locator('tr',{hasText:'person100@example.org'}).getByText('Self sign-up').waitFor();
  await ctx.close();
 }finally{await browser.close()}
});
