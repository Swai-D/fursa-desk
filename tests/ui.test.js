// Opens every page in a real browser, signed in, at desktop and phone width.
const test=require('node:test'),assert=require('node:assert');
const {chromium}=require('playwright');
const {startServer,client,sql,OWNER}=require('./helpers');
const NEW_UI_PASSWORD='Pw-'+require('node:crypto').randomBytes(9).toString('base64url')+'-cC3!';

const PAGES=['index.html','inbox.html','pipeline.html','opportunity.html?id=2','calendar.html','docs.html','search.html?q=sample','settings.html'];
const SIZES={desktop:{width:1366,height:800},phone:{width:390,height:844}};
let server,browser,base,signedIn,api;
const day=n=>new Date(Date.now()+3*36e5+n*864e5).toISOString().slice(0,10); // today in Tanzania, plus n days
// Every row is made up and says so. Ids are 1 to 6, in this order.
const SEED=[
 {title:'Sample: Submitted challenge',organisation:'Sample Org',deadline:day(7),stage:'Submitted',amount_note:'Exhibition slot',fit_score:92},
 {title:'Sample: Youth tech grant',organisation:'Sample Foundation',deadline:day(34),stage:'Applying',amount:25000,currency:'USD',checklist:['Registered company','Pitch video']},
 {title:'Sample: Agritech accelerator',organisation:'Sample Accelerator',deadline:day(52),stage:'Reviewing'},
 {title:'Sample: Green business award',organisation:'Sample Climate Fund',deadline:day(9),stage:'Reviewing'},
 {title:'Sample: Innovation challenge',organisation:'Sample Telco',deadline:day(60),stage:'Inbox',eligibility:['Based in Tanzania','Has a demo'],summary:'Sample summary.',application_url:'https://example.com/apply'},
 {title:'Sample: Pitch day',organisation:'Sample Youth Council',stage:'Inbox'}];
// puts the database back to the seed, so tests do not depend on each other
async function reseed(){
 await sql('TRUNCATE opportunities,documents RESTART IDENTITY CASCADE');
 // the setup reminder is put away, so it does not appear in tests about other things
 await sql("INSERT INTO settings(organization_id,key,value) VALUES(1,'setup','{\"dismissed\":true}') ON CONFLICT(organization_id,key) DO UPDATE SET value=excluded.value");
 for(const item of SEED)assert.strictEqual((await api.post('api/opportunities',item)).status,201);
}

test.before(async()=>{
 server=await startServer();base=server.base;
 browser=await chromium.launch();
 const ctx=await browser.newContext();
 assert.ok((await ctx.request.post(base+'api/login',{data:OWNER})).ok());
 signedIn=await ctx.storageState();await ctx.close();
 api=client(base);await api.signIn(OWNER.email,OWNER.password);
});
test.beforeEach(()=>reseed());
test.after(async()=>{await browser?.close();server?.stop()});

async function open(url,size='desktop',{empty,cookies=signedIn}={}){
 const ctx=await browser.newContext({viewport:SIZES[size],timezoneId:'Africa/Dar_es_Salaam',storageState:cookies});
 // The typeface comes from Google Fonts. Answer it locally so the test needs no internet.
 await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({contentType:'text/css',body:''}));
 if(empty)await ctx.route(/\/api\/(opportunities|documents)(\?|$)/,r=>r.fulfill({json:r.request().url().includes('documents')?[]:{total:0,items:[]}}));
 const page=await ctx.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>m.type()==='error'&&errors.push(m.text()));
 page.on('response',r=>r.status()>=400&&errors.push(`${r.status()} ${r.url()}`));
 await page.goto(base+url);await page.waitForLoadState('networkidle');
 return {page,errors,ctx};
}
const stageOf=async id=>(await sql('SELECT stage FROM opportunities WHERE id=$1',[id]))[0].stage;
const toast=(page,text)=>page.locator('.btoast',{hasText:text}).waitFor();

for(const size of Object.keys(SIZES))for(const url of PAGES)test(`${url} on ${size}: no errors, no sideways scroll`,async()=>{
 const {page,errors,ctx}=await open(url,size);
 assert.deepStrictEqual(errors,[]);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'page is wider than the screen');
 await ctx.close();
});

test('empty data shows empty states without errors',async()=>{
 for(const url of PAGES.filter(u=>!u.startsWith('opportunity'))){
  const {page,errors,ctx}=await open(url,'desktop',{empty:true});
  assert.deepStrictEqual(errors,[],url);
  assert.ok(await page.locator('.fd-empty:visible,.bd-empty:visible').count(),url);
  await ctx.close();
 }
});

test('pages show what is in the database',async()=>{
 const dash=await open('index.html');
 assert.match(await dash.page.locator('.page-title-box p').innerText(),/1 deadline is close|no deadlines|close/);
 assert.strictEqual(await dash.page.locator('#inbox-count').innerText(),'2');
 await dash.ctx.close();
 const one=await open('opportunity.html?id=1');
 assert.strictEqual(await one.page.locator('#due-badge').innerText(),'7 days left');
 await one.ctx.close();
 const cal=await open('calendar.html','phone');
 assert.ok(await cal.page.locator('#calendar a[href^="opportunity.html"]').count());
 await cal.ctx.close();
});

test('an unknown opportunity says so',async()=>{
 for(const id of ['999','abc']){
  const {page,ctx}=await open('opportunity.html?id='+id);
  await page.getByRole('heading',{name:'Not found'}).waitFor();
  await ctx.close();
 }
});

test('a card can change stage with the keyboard, and the database keeps it',async()=>{
 const {page,errors,ctx}=await open('pipeline.html');
 await page.locator('.task-box[data-id="2"] .fd-move').focus();
 await page.keyboard.press('Enter');
 await page.locator('[data-move="2"][data-to="Submitted"]').focus();
 await page.keyboard.press('Enter');
 await toast(page,'moved to Submitted');
 assert.strictEqual(await stageOf(2),'Submitted');
 await page.reload();
 await page.locator('.fd-stack[data-stage="Submitted"] [data-id="2"]').waitFor();
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

test('a card can be dragged to another stage and is saved',async()=>{
 const {page,ctx}=await open('pipeline.html');
 const from=await page.locator('.task-box[data-id="2"] p').boundingBox();
 const to=await page.locator('.fd-stack[data-stage="Won"]').boundingBox();
 await page.mouse.move(from.x+5,from.y+5);await page.mouse.down();
 await page.mouse.move(to.x+to.width/2,to.y+40,{steps:10});await page.mouse.up();
 await toast(page,'moved to Won');
 assert.strictEqual(await stageOf(2),'Won');
 await ctx.close();
});

test('a change the server refuses is reported, and the card goes back',async()=>{
 const {page,ctx}=await open('pipeline.html');
 await page.route('**/api/opportunities/2',r=>r.fulfill({status:500,json:{error:'The server could not complete the request. Try again.'}}));
 await page.locator('.task-box[data-id="2"] .fd-move').click();
 await page.locator('[data-move="2"][data-to="Won"]').click();
 await toast(page,'could not complete');
 await page.locator('.fd-stack[data-stage="Applying"] [data-id="2"]').waitFor();
 await ctx.close();
});

test('inbox: approve, dismiss after asking, restore',async()=>{
 const {page,errors,ctx}=await open('inbox.html');
 await page.locator('[data-add="5"]').click();
 await toast(page,'Added to Reviewing');
 assert.strictEqual(await stageOf(5),'Reviewing');
 await page.locator('[data-dismiss="6"]').click();
 await page.locator('.modal.show').getByRole('button',{name:'Cancel'}).click();
 await page.locator('.modal').waitFor({state:'detached'});
 assert.strictEqual(await stageOf(6),'Inbox');
 await page.locator('[data-dismiss="6"]').click();
 await page.locator('.modal.show').getByRole('button',{name:'Dismiss',exact:true}).click();
 await toast(page,'Dismissed');
 assert.strictEqual(await stageOf(6),'Dismissed');
 await page.getByText('Dismissed (1)').click();
 await page.getByRole('button',{name:'Restore'}).click();
 await toast(page,'Restored');
 assert.strictEqual(await stageOf(6),'Inbox');
 await page.goto(base+'opportunity.html?id=5');
 await page.getByLabel('Has a demo',{exact:true}).waitFor();
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

test('opportunity: checklist, notes, deadline and stage are saved',async()=>{
 const {page,errors,ctx}=await open('opportunity.html?id=2');
 await page.getByLabel('Registered company',{exact:true}).check();
 await page.locator('[data-unchk="2"]').click();
 await toast(page,'Requirement removed');
 await page.getByLabel('New note').fill('Sample note, not yet added');
 await page.getByLabel('New requirement').fill('Sample requirement');
 await page.getByLabel('New requirement').press('Enter');
 await toast(page,'Requirement added');
 assert.strictEqual(await page.getByLabel('New note').inputValue(),'Sample note, not yet added','typed text survives a redraw');
 await page.getByRole('button',{name:'Add note'}).click();
 await toast(page,'Note added');
 await page.getByRole('button',{name:'Edit',exact:true}).click();
 await page.locator('.modal.show textarea').fill('Sample edited note');
 await page.locator('.modal.show').getByRole('button',{name:'Save'}).click();
 await toast(page,'Note saved');
 await page.getByLabel('Stage').selectOption('Submitted');
 await toast(page,'Stage changed');
 await page.getByLabel('Deadline').fill('2000-01-01');
 await page.getByLabel('Deadline').press('Enter');
 await page.getByLabel('Deadline').blur();
 await toast(page,'Deadline saved');
 await page.reload();
 await page.getByText('Sample edited note').waitFor();
 assert.strictEqual(await page.locator('#due-badge').innerText(),'Closed');
 assert.strictEqual(await page.getByLabel('Stage').inputValue(),'Submitted');
 assert.deepStrictEqual(await sql('SELECT label,done FROM checklist_items WHERE opportunity_id=2 ORDER BY position,id'),[{label:'Registered company',done:true},{label:'Sample requirement',done:false}]);
 await page.getByRole('button',{name:'Delete',exact:true}).click();
 await page.locator('.modal.show').getByRole('button',{name:'Delete'}).click();
 await toast(page,'Deleted');
 assert.strictEqual((await sql('SELECT 1 FROM notes')).length,0);
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

test('documents: upload, download and delete, on an opportunity and in the library',async()=>{
 for(const [url,where] of [['opportunity.html?id=2',2],['docs.html',null]]){
  const {page,errors,ctx}=await open(url);
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:'Choose files'}).press('Enter')]);
  await chooser.setFiles({name:'pitch.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4')});
  await toast(page,'Uploaded pitch.pdf');
  const rows=await sql("SELECT opportunity_id FROM documents WHERE name='pitch.pdf' ORDER BY id DESC");
  assert.strictEqual(rows[0].opportunity_id,where);
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('link',{name:'pitch.pdf'}).click()]);
  assert.strictEqual(download.suggestedFilename(),'pitch.pdf');
  await page.getByRole('button',{name:'Delete pitch.pdf'}).click();
  await page.locator('.modal.show').getByRole('button',{name:'Delete'}).click();
  await page.getByText('No files yet.').waitFor();
  assert.deepStrictEqual(errors,[],url);
  await ctx.close();
 }
});

test('search finds any stage, from the top bar and on a phone',async()=>{
 const {page,errors,ctx}=await open('index.html');
 const input=page.getByLabel('Search opportunities'),box=await page.locator('#uniSearch').boundingBox();
 assert.ok(box.width>=500,'the search bar is large');
 assert.ok(Math.abs(box.x+box.width/2-1366/2)<120,'the search bar is near the middle');
 await input.fill('pitch');
 await page.getByRole('option',{name:/Pitch day/}).waitFor();
 await input.press('ArrowDown');await input.press('Enter');
 await page.waitForURL('**/opportunity.html?id=6');
 await input.fill('sample');
 await page.locator('#us-box .us-item').first().waitFor();
 assert.strictEqual(await page.locator('#us-box .us-item').count(),6);
 await input.press('Escape');
 assert.strictEqual(await page.locator('#us-box .us-item').count(),0);
 await input.press('Enter');
 await page.waitForURL('**/search.html?q=sample');
 await page.locator('.dx-row').nth(5).waitFor();
 await input.fill('nothing-like-this');
 await page.locator('.us-empty').waitFor();
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
 const phone=await open('index.html','phone');
 await phone.page.getByRole('link',{name:'Search',exact:true}).click();
 await phone.page.getByLabel('Search all opportunities').fill('climate');
 await phone.page.getByLabel('Search all opportunities').press('Enter');
 await phone.page.locator('.dx-row',{hasText:'Sample: Green business award'}).waitFor();
 await phone.ctx.close();
});

test('board filters by deadline and by text',async()=>{
 const {page,errors,ctx}=await open('pipeline.html');
 await page.getByRole('button',{name:'Closing soon'}).click();
 assert.strictEqual(await page.locator('.bd-card').count(),1);
 await page.getByRole('button',{name:'Overdue'}).click();
 assert.strictEqual(await page.locator('.bd-card').count(),0);
 await page.getByRole('button',{name:'All',exact:true}).click();
 await page.getByLabel('Filter the board').fill('agritech');
 assert.strictEqual(await page.locator('.bd-card').count(),1);
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

test('a new opportunity needs its details, and typed text is never run as HTML',async()=>{
 const {page,errors,ctx}=await open('pipeline.html','phone');
 await page.getByRole('button',{name:'New opportunity'}).click();
 const box=page.locator('.modal.show'),add=box.getByRole('button',{name:'Add to pipeline'});
 await add.click();
 assert.strictEqual(await box.locator('[data-err]').innerText(),'Enter the name.');
 const name='Sample: <img src=x onerror=alert(1)> Prize';
 await box.getByLabel('Name').fill(name);
 await box.getByLabel('Organisation').fill('Sample Org');
 await add.click();
 await page.locator('.fd-stack[data-stage="Reviewing"] .bd-name',{hasText:name}).waitFor();
 assert.strictEqual(await page.locator('.bd-card img').count(),0);
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

test('an opportunity can be edited and deleted, and a member cannot delete',async()=>{
 const made=(await api.post('api/opportunities',{title:'Sample: To change',organisation:'Sample Org',eligibility:['Old rule'],stage:'Reviewing'})).data.id;
 for(const size of Object.keys(SIZES)){
  const {page,errors,ctx}=await open('opportunity.html?id='+made,size);
  await page.getByRole('button',{name:'Edit details'}).click();
  const box=page.locator('.modal.show');
  await box.getByLabel('Name').fill('');
  await box.getByRole('button',{name:'Save changes'}).click();
  assert.strictEqual(await box.locator('[data-err]').innerText(),'Enter the name.');
  await box.getByLabel('Name').fill('Sample: Changed <b>name</b>');
  await box.getByLabel('Deadline').fill(day(20));
  await box.getByLabel('Amount (optional)').fill('1500');
  await box.getByLabel('Currency').fill('usd');
  await box.getByLabel('Application link').fill('not a link');
  await box.getByRole('button',{name:'Save changes'}).click();
  await box.locator('[data-err]',{hasText:/link/i}).waitFor(); // the server's message, the box stays open
  await box.getByLabel('Application link').fill('https://example.com/apply');
  await box.getByLabel('Eligibility').fill('First rule\n\n  Second rule  ');
  await box.getByRole('button',{name:'Save changes'}).click();
  await toast(page,'Details saved');
  await page.getByRole('heading',{name:'Sample: Changed <b>name</b>'}).waitFor();
  assert.strictEqual(await page.locator('h4 b,.page-title b').count(),0,'typed text is not HTML');
  assert.deepStrictEqual(await sql('SELECT title,deadline::text,amount::float,currency,application_url,eligibility FROM opportunities WHERE id=$1',[made]),
   [{title:'Sample: Changed <b>name</b>',deadline:day(20),amount:1500,currency:'USD',application_url:'https://example.com/apply',eligibility:['First rule','Second rule']}]);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'sideways scroll');
  if(size==='phone'){
   // the delete question names what goes, and Cancel keeps it
   await page.getByRole('button',{name:'Delete opportunity'}).click();
   await page.locator('.modal.show').getByText('cannot be undone').waitFor();
   await page.locator('.modal.show').getByRole('button',{name:'Cancel'}).click();
   await page.locator('.modal').waitFor({state:'detached'});
   assert.strictEqual((await sql('SELECT 1 FROM opportunities WHERE id=$1',[made])).length,1);
   await page.getByRole('button',{name:'Delete opportunity'}).click();
   await page.locator('.modal.show').getByRole('button',{name:'Delete'}).click();
   await page.waitForURL(/pipeline\.html/);
   assert.strictEqual((await sql('SELECT 1 FROM opportunities WHERE id=$1',[made])).length,0);
  }
  // the one expected message: the browser logs the server's 400 for the bad link
  assert.deepStrictEqual(errors.filter(e=>!/status of 400|opportunities\/\d+$/.test(e)),[]);
  await ctx.close();
 }
 // a member can edit but is not offered Delete
 const password='Temporary-7781!';
 await api.post('api/users',{name:'Mem',email:'mem@example.com',role:'member',password});
 await sql("UPDATE users SET must_change_password=FALSE WHERE email='mem@example.com'");
 const ctx0=await browser.newContext();
 await ctx0.request.post(base+'api/login',{data:{email:'mem@example.com',password}});
 const cookies=await ctx0.storageState();await ctx0.close();
 const {page,errors,ctx}=await open('opportunity.html?id=2','desktop',{cookies});
 await page.getByRole('button',{name:'Edit details'}).waitFor();
 assert.strictEqual(await page.getByRole('button',{name:'Delete opportunity'}).count(),0);
 await page.getByText('Only an owner can delete').waitFor();
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

test('a viewer can read but sees no way to change anything',async()=>{
 const password='Temporary-7781!';
 await api.post('api/users',{name:'Vee',email:'vee@example.com',role:'viewer',password});
 await sql("UPDATE users SET must_change_password=FALSE WHERE email='vee@example.com'");
 const ctx0=await browser.newContext();
 await ctx0.request.post(base+'api/login',{data:{email:'vee@example.com',password}});
 const cookies=await ctx0.storageState();await ctx0.close();
 for(const url of ['pipeline.html','inbox.html','opportunity.html?id=2','docs.html']){
  const {page,errors,ctx}=await open(url,'desktop',{cookies});
  assert.strictEqual(await page.locator('[data-new],[data-add],[data-dismiss],[data-move],.dropzone,#note-form,#check-form,#edit-opp,#delete-opp').count(),0,url);
  assert.deepStrictEqual(errors,[],url);
  await ctx.close();
 }
});

test('messages can be closed, and a delete question is a centred box with an icon',async()=>{
 const {page,errors,ctx}=await open('inbox.html');
 await page.locator('[data-dismiss="6"]').click();
 await page.locator('.modal.show .confirm-box.danger .confirm-ico').waitFor();
 await page.locator('.modal.show').getByRole('button',{name:'Dismiss',exact:true}).click();
 await page.getByRole('button',{name:'Close message'}).click();
 await page.locator('.btoast').waitFor({state:'detached'});
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

const signedOut={cookies:[],origins:[]};

test('sign in: a page sends you to the form, a wrong password says why',async()=>{
 const {page,ctx}=await open('pipeline.html','phone',{cookies:signedOut});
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
 const {page,ctx}=await open('login.html','desktop',{cookies:signedOut});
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
 const {page,ctx}=await open('login.html','desktop',{cookies:signedOut});
 await page.getByLabel('Email').fill(person.email);await page.getByLabel('Password',{exact:true}).fill(person.password);
 await page.getByRole('button',{name:'Sign in'}).click();
 await page.getByLabel(/New password/).fill(NEW_UI_PASSWORD);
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

test('the bell lists what is closing, and a calendar file can be downloaded',async()=>{
 await api.post('api/opportunities',{title:'Sample: Missed; grant, one',organisation:'Sample Org',deadline:day(-2),stage:'Applying'});
 await api.post('api/opportunities',{title:'Sample: Unseen inbox call with a long name that must be folded in the calendar file',organisation:'Sample Org',deadline:day(3),stage:'Inbox'});
 for(const size of Object.keys(SIZES)){
  const {page,errors,ctx}=await open('index.html',size);
  await page.getByRole('button',{name:'3 reminders'}).click();
  const items=page.locator('#bell-list a');
  assert.deepStrictEqual((await items.locator('.fw-semibold').allInnerTexts()).map(t=>t.slice(0,14)),['Sample: Missed','Sample: Unseen','Sample: Green ']);
  const box=await page.locator('.fd-bell-menu').boundingBox();
  assert.ok(box.x>=0&&box.x+box.width<=SIZES[size].width&&box.y>=0&&box.y+box.height<=SIZES[size].height,'the menu fits the screen');
  if(process.env.SHOTS)await page.screenshot({path:`${process.env.SHOTS}/bell-${size}.png`});
  await items.nth(1).click();await page.waitForLoadState('networkidle');
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Add to my calendar'}).click()]);
  assert.match(download.suggestedFilename(),/\.ics$/);
  const file=require('node:fs').readFileSync(await download.path(),'utf8');
  for(const part of ['BEGIN:VCALENDAR\r\n','DTSTART;VALUE=DATE:'+day(3).replace(/-/g,''),'TRIGGER:-P6DT15H','END:VCALENDAR\r\n'])assert.ok(file.includes(part),part);
  assert.ok(file.split('\r\n').every(line=>Buffer.byteLength(line)<=75),'calendar lines are short enough');
  assert.deepStrictEqual(errors,[]);
  await ctx.close();
 }
});

// ---- Getting started ----
const stepsOf=async()=>Object.fromEntries((await api.get('api/onboarding')).data.steps.map(x=>[x.key,x.done]));

test('the checklist reads real data, and each step turns done when its work is done',async()=>{
 await sql("DELETE FROM settings WHERE key='ingest' AND organization_id=1");await sql('TRUNCATE sources,ingest_runs RESTART IDENTITY CASCADE');
 await sql('TRUNCATE opportunities,documents RESTART IDENTITY CASCADE');
 let s=await stepsOf();
 assert.deepStrictEqual([s.profile,s.source,s.documents,s.run,s.approve],[false,false,false,false,false]);
 // too short, still the template, or still holding [brackets]: not done
 const long='Founder: Asha, 29, Tanzanian. Company: Odessa Lab builds software for small shops in Dar es Salaam since 2022. Registered with BRELA and has a TIN. Stage: first customers. Team: four people. Sector: fintech and retail. Looking for grants and competitions up to USD 50,000.';
 assert.strictEqual((await api.call('PUT','api/settings',{profile:'Short text'})).status,200);
 assert.strictEqual((await stepsOf()).profile,false);
 await api.call('PUT','api/settings',{profile:long+' [fill in]'});
 assert.strictEqual((await stepsOf()).profile,false,'brackets mean it is unfinished');
 await api.call('PUT','api/settings',{profile:long});
 assert.strictEqual((await stepsOf()).profile,true);
 assert.strictEqual((await api.post('api/sources',{kind:'account',value:'sample_grants'})).status,201);
 await sql("INSERT INTO ingest_runs(organization_id,finished_at,status) VALUES(1,now(),'done')");
 await sql("INSERT INTO documents(organization_id,name,mime,size,data) VALUES(1,'Sample: profile.txt','text/plain',1,'x')");
 await api.post('api/opportunities',SEED[1]);
 s=await stepsOf();
 assert.ok(s.profile&&s.source&&s.documents&&s.run&&s.approve);
});

test('the guide call rejects a bad body',async()=>{
 for(const body of [{},{hidden:'yes'},{welcomeSeen:false},{hidden:1}])assert.strictEqual((await api.post('api/me/guide',body)).status,400,JSON.stringify(body));
 assert.strictEqual((await api.post('api/me/guide',{hidden:false})).status,200);
});

test('the welcome shows once, on the dashboard only, and the checklist can be hidden and brought back',async()=>{
 await sql("UPDATE users SET seen_welcome=FALSE,onboarding_hidden=FALSE");
 let {page,errors,ctx}=await open('settings.html');
 assert.strictEqual(await page.locator('.modal.show').count(),0,'no pop-up away from the dashboard');
 await page.goto(base+'index.html');await page.waitForLoadState('networkidle');
 const dlg=page.locator('.modal.show');await dlg.waitFor();
 assert.match(await dlg.innerText(),/Welcome, Davy/);
 await dlg.getByRole('button',{name:'Got it'}).click();await dlg.waitFor({state:'hidden'});
 assert.strictEqual((await sql("SELECT seen_welcome FROM users WHERE email=$1",[OWNER.email]))[0].seen_welcome,true);
 await page.reload();await page.waitForLoadState('networkidle');
 assert.strictEqual(await page.locator('.modal.show').count(),0,'not again after a reload');
 const box=page.locator('.card',{hasText:'Getting started'});
 await box.waitFor();assert.match(await box.innerText(),/\d of 6 done/);
 assert.ok(await box.getByRole('link',{name:/Write your profile/}).getAttribute('href').then(h=>h==='settings.html#profile'));
 await page.getByRole('button',{name:'Hide'}).click();await toast(page,'Hidden');
 assert.strictEqual(await box.count(),0);
 await page.reload();await page.waitForLoadState('networkidle');
 assert.strictEqual(await page.locator('.card',{hasText:'Getting started'}).count(),0,'stays hidden');
 await page.getByRole('button',{name:'Show the getting-started checklist'}).click();
 await page.locator('.card',{hasText:'Getting started'}).waitFor();
 assert.deepStrictEqual(errors,[]);
 await ctx.close();
});

test('a member sees the welcome but no checklist, and the checklist fits a phone',async()=>{
 const password='Temporary-7781!';
 await api.post('api/users',{name:'Mia Member',email:'mia@example.com',role:'member',password});
 await sql("UPDATE users SET must_change_password=FALSE,seen_welcome=FALSE WHERE email='mia@example.com'");
 const c0=await browser.newContext();await c0.request.post(base+'api/login',{data:{email:'mia@example.com',password}});
 const cookies=await c0.storageState();await c0.close();
 const {page,errors,ctx}=await open('index.html','desktop',{cookies});
 const dlg=page.locator('.modal.show');await dlg.waitFor();
 assert.match(await dlg.innerText(),/a member/);
 await dlg.getByRole('button',{name:'Got it'}).click();
 assert.strictEqual(await page.getByText('Getting started').count(),0);
 assert.deepStrictEqual(errors,[]);await ctx.close();
 await sql('UPDATE users SET onboarding_hidden=FALSE');
 const p=await open('index.html','phone');
 await p.page.locator('.card',{hasText:'Getting started'}).waitFor();
 assert.ok(await p.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'checklist is wider than the phone');
 assert.deepStrictEqual(p.errors,[]);await p.ctx.close();
});

test('the profile template is added below what is already written, and the checklist link lands on the card',async()=>{
 await api.call('PUT','api/settings',{profile:'My own words.'});
 const {page,errors,ctx}=await open('settings.html#profile');
 await page.getByRole('button',{name:'Use a template'}).click();
 const v=await page.locator('#s-profile').inputValue();
 assert.ok(v.startsWith('My own words.'),'existing text is kept');
 assert.match(v,/Founder: \[name, age, gender if relevant, citizenship\]/);
 assert.match(v,/Looking for: \[/);
 assert.ok(await page.locator('#profile').evaluate(el=>el.getBoundingClientRect().top<innerHeight),'profile card is in view');
 assert.deepStrictEqual(errors,[]);await ctx.close();
});

// ---- Odessa Lab's page, the plan banner, the legal pages ----
const {PLATFORM}=require('./helpers');
async function adminCookies(){
 const c=await browser.newContext();assert.ok((await c.request.post(base+'api/login',{data:PLATFORM})).ok());
 const state=await c.storageState();await c.close();return state;
}

test('Odessa Lab: make a workspace, record a payment, switch it off, on desktop and phone',async()=>{
 const cookies=await adminCookies();
 for(const size of ['desktop','phone']){
  const {page,errors,ctx}=await open('index.html',size,{cookies});
  assert.match(page.url(),/platform\.html$/,'an admin lands on Workspaces');
  await page.getByRole('heading',{name:'Workspaces'}).waitFor();
  assert.strictEqual(await page.locator('#bell').isVisible(),false,'no reminders bell on this page');
  if(size==='desktop'){
   await page.getByRole('button',{name:'New workspace'}).click();
   const dlg=page.locator('.modal.show');await dlg.waitFor();
   await dlg.getByRole('button',{name:'Create'}).click();
   assert.match(await dlg.innerText(),/Fill in the name/);
   await dlg.getByLabel('Workspace name').fill('Sample: Browser Co');await dlg.getByLabel('Owner name').fill('Sample Browser');await dlg.getByLabel('Owner email').fill('browser@example.com');
   await dlg.getByRole('button',{name:'Create'}).click();
   const shown=page.locator('.modal.show',{hasText:'Workspace created'});await shown.waitFor();
   assert.match(await shown.locator('#w-pass').inputValue(),/^[A-Za-z2-9]{14}$/);
   await shown.getByRole('button',{name:'Done'}).click();await shown.waitFor({state:'hidden'});
   const row=page.locator('tr',{hasText:'Sample: Browser Co'});
   assert.match(await row.innerText(),/Trial[\s\S]*browser@example\.com|browser@example\.com[\s\S]*Trial/);
   // payment
   await row.getByRole('button',{name:'Payment'}).click();
   const pay=page.locator('.modal.show');await pay.waitFor();
   await pay.getByLabel('Amount (TZS)').fill('50000');await pay.getByLabel('Method').fill('M-Pesa');await pay.getByLabel('Receipt or reference').fill('SAMPLEUI001');
   await pay.getByLabel('Paid until').fill(new Date(Date.now()+30*864e5).toISOString().slice(0,10));
   await pay.getByRole('button',{name:'Record payment'}).click();await toast(page,'Payment recorded');
   assert.match(await page.locator('tr',{hasText:'Sample: Browser Co'}).innerText(),/Active[\s\S]*paid until/);
   assert.strictEqual(await page.locator('tr',{hasText:'Sample: Browser Co'}).getByRole('button',{name:'Extend trial'}).count(),0);
   // limits start at the plan and can be changed
   await page.locator('tr',{hasText:'Sample: Browser Co'}).getByRole('button',{name:'Limits'}).click();
   const lim=page.locator('.modal.show');await lim.waitFor();
   assert.strictEqual(await lim.getByLabel('Sources').inputValue(),'5');
   await lim.getByLabel('Sources').fill('8');await lim.getByLabel('AI limit per day (US$)').fill('0.75');
   await lim.getByRole('button',{name:'Save limits'}).click();await toast(page,'Limits saved');
   assert.deepStrictEqual((await sql("SELECT limits->>'maxSources' AS s,limits->>'dailyUsd' AS d FROM organizations WHERE name='Sample: Browser Co'"))[0],{s:'8',d:'0.75'});
   assert.match(await page.locator('.page-subtitle,p').filter({hasText:'AI spend today'}).first().innerText(),/of US\$ \d+\.\d\d/);
   // switch off
   await page.locator('tr',{hasText:'Sample: Browser Co'}).getByRole('button',{name:'Switch off'}).click();
   await page.locator('.modal.show').getByRole('button',{name:'Switch off'}).click();await toast(page,'switched off');
   assert.match(await page.locator('tr',{hasText:'Sample: Browser Co'}).innerText(),/Switched off/);
   await page.locator('tr',{hasText:'Sample: Browser Co'}).getByRole('button',{name:'Switch on'}).click();await toast(page,'switched on');
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),size+': sideways scroll');
  assert.deepStrictEqual(errors,[]);await ctx.close();
 }
});

test('the plan banner: silent when all is well, then trial, grace, read-only',async()=>{
 const banner=async()=>{const {page,errors,ctx}=await open('index.html');const t=await page.locator('#page .alert').allInnerTexts();assert.deepStrictEqual(errors.filter(e=>!/403/.test(e)),[]);await ctx.close();return t.join(' ')};
 try{
  assert.strictEqual(await banner(),'','no end date, no banner');
  await sql("UPDATE organizations SET trial_ends_at=now()+interval '20 days' WHERE id=1");
  assert.strictEqual(await banner(),'','a long trial is not nagged about');
  await sql("UPDATE organizations SET trial_ends_at=now()+interval '3 days' WHERE id=1");
  assert.match(await banner(),/Free trial: 3 days left/);
  await sql("UPDATE organizations SET trial_ends_at=now()-interval '2 days' WHERE id=1");
  assert.match(await banner(),/plan ended[\s\S]*read-only/);
  await sql("UPDATE organizations SET trial_ends_at=now()-interval '9 days' WHERE id=1");
  assert.match(await banner(),/read-only[\s\S]*Nothing is deleted/);
  // in read-only a change shows the reason instead of failing silently
  const {page,ctx}=await open('index.html');
  await page.getByRole('button',{name:/New opportunity/}).first().click();
  const dlg=page.locator('.modal.show');await dlg.getByLabel('Name').fill('Sample: blocked');await dlg.getByLabel('Organisation').fill('Sample Org');
  await dlg.getByRole('button',{name:'Add'}).click();
  await page.locator('[data-err]').filter({hasText:/read-only until payment/}).waitFor();
  await ctx.close();
 }finally{await sql('UPDATE organizations SET trial_ends_at=NULL,paid_until=NULL WHERE id=1')}
});

test('the privacy and terms pages are open, say they are drafts, and link from sign-in',async()=>{
 const ctx=await browser.newContext({viewport:SIZES.desktop});await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({contentType:'text/css',body:''}));
 const page=await ctx.newPage();const errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>m.type()==='error'&&!/401/.test(m.text())&&errors.push(m.text())); // the sign-in page asks who is signed in and is told no
 await page.goto(base+'login.html');await page.getByRole('link',{name:'Privacy'}).click();
 await page.getByRole('heading',{name:'Privacy'}).waitFor();
 assert.match(await page.locator('#draft').innerText(),/lawyer has not reviewed/);
 const text=await page.locator('main').innerText();
 for(const name of ['Apify','Anthropic','Google'])assert.ok(text.includes(name),name+' is named');
 await page.getByRole('link',{name:'Terms'}).click();
 await page.getByRole('heading',{name:'Terms of use'}).waitFor();
 assert.match(await page.locator('main').innerText(),/never submits an application/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.deepStrictEqual(errors,[]);await ctx.close();
});

test('the guided setup: a fresh owner is asked, answers a few questions, and the profile is written (desktop and phone)',async()=>{
 for(const size of ['desktop','phone']){
  await sql("DELETE FROM settings WHERE key='setup'");await sql("UPDATE settings SET value=value-'profile' WHERE key='ingest'");
  const {page,errors,ctx}=await open('index.html',size);
  await page.locator('#setup-open').click();
  const dlg=page.locator('.modal.show');await dlg.waitFor();
  await dlg.getByRole('button',{name:'Save my profile'}).click();
  assert.match(await dlg.innerText(),/Fill in the first questions/);
  await dlg.getByLabel('Who is applying?').fill('Founder, Tanzanian citizen');await dlg.getByLabel('Organisation or project name').fill('Sample: Browser Labs');
  await dlg.getByLabel('What you build or do').fill('Short');await dlg.getByLabel('Where you are based').fill('Mwanza, Tanzania');
  await dlg.getByRole('button',{name:'Save my profile'}).click();
  assert.match(await dlg.innerText(),/at least 40 characters/);
  await dlg.getByLabel('What you build or do').fill('We make a booking tool for small guesthouses around Lake Victoria.');
  await dlg.getByRole('button',{name:'Save my profile'}).click();
  assert.match(await dlg.innerText(),/at least one kind/);
  await dlg.getByLabel('Grants').check();await dlg.getByLabel('Tanzania',{exact:true}).check();
  await dlg.getByRole('button',{name:'Save my profile'}).click();await toast(page,'Profile saved');
  const saved=(await sql("SELECT value->>'profile' AS p FROM settings WHERE key='ingest' AND organization_id=1"))[0].p;
  assert.match(saved,/Organisation: Sample: Browser Labs\. We make a booking tool/);
  assert.strictEqual(await page.locator('#setup-open').count(),0,'the reminder is gone');
  assert.deepStrictEqual(errors,[]);
  await ctx.close();
 }
 // "Not now" hides it, and Settings still offers the questions
 await sql("DELETE FROM settings WHERE key='setup'");await sql("UPDATE settings SET value=value-'profile' WHERE key='ingest'");
 const {page,ctx}=await open('index.html','desktop');
 await page.locator('#setup-later').click();await toast(page,'later');
 assert.strictEqual(await page.locator('#setup-later').count(),0);
 await page.goto(base+'settings.html');await page.locator('#setup-open').waitFor();
 await ctx.close();
});

test('My alerts: a person switches their own emails off and the choice is kept (desktop and phone)',async()=>{
 for(const size of ['desktop','phone']){
  await sql("UPDATE users SET alerts_fit=TRUE,alerts_deadlines=TRUE,alert_channel='whatsapp'");
  const {page,errors,ctx}=await open('settings.html',size);
  const card=page.locator('#alerts');await card.waitFor();
  assert.match(await card.innerText(),/Email is not set up on this server yet/);
  assert.match(await card.innerText(),/WhatsApp is not set up on this server yet/);
  assert.strictEqual(await card.getByLabel('How to reach me').inputValue(),'whatsapp','WhatsApp is the default');
  await card.getByLabel('How to reach me').selectOption('both');
  await card.getByLabel('New opportunities that fit me well').uncheck();
  await card.getByRole('button',{name:'Save my alerts'}).click();await toast(page,'Alerts saved');
  assert.deepStrictEqual((await sql('SELECT alerts_fit AS f,alerts_deadlines AS d FROM users WHERE email=$1',[OWNER.email]))[0],{f:false,d:true});
  assert.strictEqual((await sql('SELECT alert_channel AS c FROM users WHERE email=$1',[OWNER.email]))[0].c,'both');
  await page.reload();assert.strictEqual(await page.getByLabel('New opportunities that fit me well').isChecked(),false);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'sideways scroll');
  assert.deepStrictEqual(errors,[]);await ctx.close();
 }
 await sql('UPDATE users SET alerts_fit=TRUE,alerts_deadlines=TRUE');
});
