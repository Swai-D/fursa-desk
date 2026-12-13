// Opens every page of the prototype in a real browser, at desktop and phone width.
const test=require('node:test'),assert=require('node:assert');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');

const PUB=path.join(__dirname,'..','public');
const TYPES={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
const PAGES=['index.html','inbox.html','pipeline.html','opportunity.html?id=2','calendar.html','docs.html','settings.html'];
const SIZES={desktop:{width:1366,height:800},phone:{width:390,height:844}};
let server,browser,base;

test.before(async()=>{
 server=http.createServer((req,res)=>{
  // Exact, case-sensitive file names, as on Linux.
  const file=path.join(PUB,decodeURIComponent(req.url.split('?')[0]));
  if(!file.startsWith(PUB+path.sep)||!fs.existsSync(file)||fs.statSync(file).isDirectory()){res.writeHead(404);return res.end()}
  res.writeHead(200,{'Content-Type':TYPES[path.extname(file)]||'application/octet-stream'});fs.createReadStream(file).pipe(res);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 base=`http://127.0.0.1:${server.address().port}/`;
 browser=await chromium.launch();
});
test.after(async()=>{await browser?.close();server?.close()});

async function open(url,size='desktop',state){
 const ctx=await browser.newContext({viewport:SIZES[size],timezoneId:'Africa/Dar_es_Salaam'});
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
