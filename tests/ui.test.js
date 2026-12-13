// Opens every page in a real browser, signed in, at desktop and phone width.
const test=require('node:test'),assert=require('node:assert');
const {chromium}=require('playwright');
const {startServer,OWNER}=require('./helpers');

const PAGES=['index.html','inbox.html','pipeline.html','opportunity.html?id=2','calendar.html','docs.html','settings.html'];
const SIZES={desktop:{width:1366,height:800},phone:{width:390,height:844}};
let server,browser,base,signedIn;

test.before(async()=>{
 server=await startServer();base=server.base;
 browser=await chromium.launch();
 const ctx=await browser.newContext();
 assert.ok((await ctx.request.post(base+'api/login',{data:OWNER})).ok());
 signedIn=await ctx.storageState();await ctx.close();
});
test.after(async()=>{await browser?.close();server?.stop()});

async function open(url,size='desktop',state,cookies=signedIn){
 const ctx=await browser.newContext({viewport:SIZES[size],timezoneId:'Africa/Dar_es_Salaam',storageState:cookies});
 // The typeface comes from Google Fonts. Answer it locally so the test needs no internet.
 await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({contentType:'text/css',body:''}));
 if(state)await ctx.addInitScript(s=>localStorage.setItem('fursa.v3',s),JSON.stringify(state));
 const page=await ctx.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>m.type()==='error'&&errors.push(m.text()));
 page.on('response',r=>r.status()>=400&&errors.push(`${r.status()} ${r.url()}`));
 await page.goto(base+url);await page.waitForLoadState('networkidle');
 return {page,errors,ctx};
}

for(const size of Object.keys(SIZES))for(const url of PAGES)test(`${url} on ${size}: no errors, no sideways scroll`,async()=>{
 const {page,errors,ctx}=await open(url,size);
 assert.deepStrictEqual(errors,[]);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'page is wider than the screen');
 await ctx.close();
});

test('empty data shows empty states without errors',async()=>{
 for(const url of PAGES){
  const {page,errors,ctx}=await open(url,'desktop',{items:[],inbox:[]});
  assert.deepStrictEqual(errors,[],url);
  if(!url.startsWith('opportunity'))assert.ok(await page.locator('.fd-empty:visible,.bd-empty:visible').count(),url);
  await ctx.close();
 }
});

test('days left is correct in Tanzania time, and every opportunity is labelled Sample',async()=>{
 const {page,ctx}=await open('opportunity.html?id=1');
 assert.strictEqual(await page.locator('#due-badge').innerText(),'7 days left');
 const names=await page.evaluate(()=>{const s=JSON.parse(localStorage.getItem('fursa.v3'))||{items:[],inbox:[]};return[...s.items,...s.inbox].map(i=>i.name)});
 await page.goto(base+'pipeline.html');
 for(const t of await page.locator('.task-box h5').allInnerTexts())assert.match(t,/^Sample: /);
 assert.ok(names.every(n=>n.startsWith('Sample: ')));
 await ctx.close();
});

test('a card can change stage with the keyboard, and the change is kept',async()=>{
 const {page,errors,ctx}=await open('pipeline.html');
 await page.locator('.task-box[data-id="2"] .fd-move').focus();
 await page.keyboard.press('Enter');
 await page.locator('[data-move="2"][data-to="Submitted"]').focus();
 await page.keyboard.press('Enter');
 assert.strictEqual(await page.locator('.fd-stack[data-stage="Submitted"] [data-id="2"]').count(),1);
 await page.reload();
 assert.strictEqual(await page.locator('.fd-stack[data-stage="Submitted"] [data-id="2"]').count(),1);
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

test('a card can be dragged to another stage',async()=>{
 const {page,ctx}=await open('pipeline.html');
 const from=await page.locator('.task-box[data-id="2"] p').boundingBox();
 const to=await page.locator('.fd-stack[data-stage="Won"]').boundingBox();
 await page.mouse.move(from.x+5,from.y+5);await page.mouse.down();
 await page.mouse.move(to.x+to.width/2,to.y+40,{steps:10});await page.mouse.up();
 assert.strictEqual(await page.locator('.fd-stack[data-stage="Won"] [data-id="2"]').count(),1);
 await ctx.close();
});

test('calendar shows deadlines and dashboard shows what needs attention',async()=>{
 for(const size of Object.keys(SIZES)){
  const cal=await open('calendar.html',size);
  assert.ok(await cal.page.locator('#calendar a[href^="opportunity.html"]').count(),size);
  await cal.ctx.close();
 }
 const dash=await open('index.html');
 assert.ok(await dash.page.locator('.dx-bar span').count());
 assert.match(await dash.page.locator('.page-title-box p').innerText(),/1 deadline is close/);
 assert.strictEqual(await dash.page.locator('.dx-row').count(),1);
 await dash.ctx.close();
});

test('opportunity: deadline picker updates the page, chosen files are listed',async()=>{
 const {page,errors,ctx}=await open('opportunity.html?id=2');
 await page.getByLabel('Deadline').fill('2000-01-01');
 await page.getByLabel('Deadline').press('Enter');
 await page.getByLabel('Deadline').blur();
 assert.strictEqual(await page.locator('#due-badge').innerText(),'Closed');
 const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:'Choose files'}).press('Enter')]);
 await chooser.setFiles({name:'pitch.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4')});
 await page.locator('.dz-filename',{hasText:'pitch.pdf'}).waitFor();
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

test('board filters by deadline and by text',async()=>{
 const {page,errors,ctx}=await open('pipeline.html');
 await page.getByRole('button',{name:'Closing soon'}).click();
 assert.strictEqual(await page.locator('.bd-card').count(),1);
 await page.getByRole('button',{name:'Overdue'}).click();
 assert.strictEqual(await page.locator('.bd-card').count(),0);
 await page.getByRole('button',{name:'All',exact:true}).click();
 await page.getByLabel('Search the board').fill('agritech');
 assert.strictEqual(await page.locator('.bd-card').count(),1);
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

test('dismiss asks first, and Cancel keeps the opportunity',async()=>{
 const {page,errors,ctx}=await open('inbox.html');
 await page.locator('[data-dismiss="101"]').click();
 await page.locator('.modal.show').getByRole('button',{name:'Cancel'}).click();
 await page.locator('.modal').waitFor({state:'detached'});
 assert.strictEqual(await page.locator('[data-dismiss]').count(),2);
 await page.locator('[data-dismiss="101"]').click();
 await page.locator('.modal.show').getByRole('button',{name:'Dismiss',exact:true}).click();
 await page.locator('.btoast',{hasText:'Dismissed'}).waitFor();
 assert.strictEqual(await page.locator('[data-dismiss]').count(),1);
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

test('a new opportunity needs its details, and typed text is never run as HTML',async()=>{
 const {page,errors,ctx}=await open('pipeline.html','phone');
 await page.getByRole('button',{name:'New opportunity'}).click();
 const box=page.locator('.modal.show');
 await box.getByRole('button',{name:'Add to pipeline'}).click();
 assert.strictEqual(await box.locator('[data-err]').innerText(),'Enter the name.');
 const name='Sample: <img src=x onerror=alert(1)> Prize';
 await box.getByLabel('Name').fill(name);
 await box.getByLabel('Organisation').fill('Sample Org');
 await box.getByLabel('Deadline').fill('2099-01-31');
 await box.getByRole('button',{name:'Add to pipeline'}).click();
 await page.locator('.fd-stack[data-stage="Reviewing"] .bd-name',{hasText:name}).waitFor();
 assert.strictEqual(await page.locator('.bd-card img').count(),0);
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

const signedOut={cookies:[],origins:[]};

test('sign in: a page sends you to the form, a wrong password says why',async()=>{
 const {page,ctx}=await open('pipeline.html','phone',null,signedOut);
 assert.match(page.url(),/login\.html$/);
 await page.getByLabel('Email').fill(OWNER.email);
 await page.getByLabel('Password',{exact:true}).fill('not-the-password');
 await page.getByRole('button',{name:'Sign in'}).click();
 await page.getByRole('alert').filter({hasText:'Wrong email or password'}).waitFor();
 await page.getByLabel('Password',{exact:true}).fill(OWNER.password);
 await page.getByLabel('Password',{exact:true}).press('Enter');
 await page.waitForURL('**/index.html');
 await page.locator('#me-name',{hasText:'Davy'}).waitFor({state:'attached'});
 await ctx.close();
});

test('lock screen needs the password, and sign out ends the session',async()=>{
 const {page,ctx}=await open('login.html','desktop',null,signedOut);
 await page.getByLabel('Email').fill(OWNER.email);await page.getByLabel('Password',{exact:true}).fill(OWNER.password);
 await page.getByRole('button',{name:'Sign in'}).click();
 await page.locator('#me-name',{hasText:'Davy'}).waitFor();
 await page.getByRole('button',{name:'Account menu'}).click();
 await page.getByRole('link',{name:'Lock screen'}).click();
 await page.waitForURL('**/lock.html');
 await page.goto(base+'index.html');
 assert.match(page.url(),/login\.html$/,'locked means the server has no session');
 await page.goto(base+'lock.html');
 await page.getByLabel('Password',{exact:true}).fill(OWNER.password);
 await page.getByRole('button',{name:'Unlock'}).click();
 await page.waitForURL('**/index.html');
 await page.getByRole('button',{name:'Account menu'}).click();
 await page.getByRole('link',{name:'Sign out'}).click();
 await page.waitForURL('**/login.html');
 await page.goto(base+'index.html');
 assert.match(page.url(),/login\.html$/);
 await ctx.close();
});

test('15 idle minutes lock the screen',async()=>{
 const ctx=await browser.newContext();
 await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({contentType:'text/css',body:''}));
 await ctx.request.post(base+'api/login',{data:OWNER});
 const page=await ctx.newPage();
 await page.clock.install();
 await page.goto(base+'index.html');
 await page.locator('#me-name',{hasText:'Davy'}).waitFor();
 await page.clock.fastForward('16:00');
 await page.waitForURL('**/lock.html');
 await ctx.close();
});

test('a temporary password must be replaced before anything opens',async()=>{
 const admin=await browser.newContext({storageState:signedIn});
 const person={name:'New Person',email:'new@example.com',role:'member',password:'Temporary-5521!'};
 assert.ok((await admin.request.post(base+'api/users',{data:person})).ok());
 await admin.close();
 const {page,ctx}=await open('login.html','desktop',null,signedOut);
 await page.getByLabel('Email').fill(person.email);await page.getByLabel('Password',{exact:true}).fill(person.password);
 await page.getByRole('button',{name:'Sign in'}).click();
 await page.getByLabel(/New password/).fill('Serengeti-7714!');
 await page.getByRole('button',{name:'Set new password'}).click();
 await page.waitForURL('**/index.html');
 await ctx.close();
});

test('locking or signing out in one tab closes the others',async()=>{
 for(const [link,where] of [['Lock screen','**/lock.html'],['Sign out','**/login.html']]){
  const ctx=await browser.newContext();
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({contentType:'text/css',body:''}));
  await ctx.request.post(base+'api/login',{data:OWNER});
  const one=await ctx.newPage(),two=await ctx.newPage();
  for(const p of [one,two]){await p.goto(base+'pipeline.html');await p.locator('#me-name',{hasText:'Davy'}).waitFor()}
  await one.getByRole('button',{name:'Account menu'}).click();
  await one.getByRole('link',{name:link}).click();
  await two.waitForURL(where);
  await ctx.close();
 }
});
