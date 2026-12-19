// Gemini as a model of its own and as the backup for Claude, against stand-ins for Apify, Claude and Gemini.
const test=require('node:test'),assert=require('node:assert'),http=require('node:http');
const {startServer,client,sql,OWNER,PLATFORM,techSetter}=require('./helpers');
let setTech;

const future=new Date(Date.now()+40*864e5).toISOString().slice(0,10);
const seen={claude:[],gemini:[],count:[]};
let server,fake,owner,oid,posts=[],claudeStatus=200,geminiStatus=200,geminiFinish='STOP',geminiSilent=0,geminiText;
const answer=(title='Sample: Gemini grant')=>JSON.stringify({is_opportunity:true,title,organisation:'Sample Org',amount:null,currency:'',amount_note:'',deadline:future,
 eligibility:['Based in Tanzania'],application_link:'https://example.com/apply',summary:'Sample summary.',fit_score:70,fit_reason:'Sample reason.'});

test.before(async()=>{
 fake=http.createServer((req,res)=>{
  let body='';req.on('data',d=>body+=d);req.on('end',()=>{
   const send=(status,data)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data))};
   const sent=JSON.parse(body||'{}');
   if(req.url.startsWith('/v2/actors/'))return send(201,posts);
   if(req.url.startsWith('/v1beta/models/')){
    const [,model,action]=req.url.match(/models\/([^:]+):(\w+)/);
    const record={model,key:req.headers['x-goog-api-key'],body:sent};
    if(action==='countTokens'){seen.count.push(record);return geminiStatus===200?send(200,{totalTokens:2000}):send(geminiStatus,{error:{code:geminiStatus,message:geminiStatus===400?'API key not valid. Please pass a valid API key.':'quota',status:'ERROR'}})}
    seen.gemini.push(record);
    if(geminiSilent&&geminiSilent--)return;
    if(geminiStatus!==200)return send(geminiStatus,{error:{code:geminiStatus,message:geminiStatus===400?'API key not valid. Please pass a valid API key.':'quota',status:'ERROR'}});
    const asksJson=sent.generationConfig?.responseMimeType==='application/json';
    return send(200,{candidates:[{content:{role:'model',parts:[{text:asksJson?answer('Sample: '+(JSON.stringify(sent.contents).match(/Sample (\w+) post/)?.[1]||'Gemini grant')):geminiText||'Sample Gemini draft.\n[NEEDED: team size]'}]},finishReason:geminiFinish}],
     usageMetadata:{promptTokenCount:1000,candidatesTokenCount:200,thoughtsTokenCount:300,totalTokenCount:1500}});
   }
   seen.claude.push({url:req.url,sent});
   if(claudeStatus!==200)return send(claudeStatus,{type:'error',error:{type:'authentication_error',message:'invalid x-api-key'}});
   if(req.url.startsWith('/v1/messages/count_tokens'))return send(200,{input_tokens:2000});
   send(200,{id:'msg_1',type:'message',role:'assistant',model:sent.model,stop_reason:'end_turn',usage:{input_tokens:1000,output_tokens:200},content:[{type:'text',text:answer()}]});
  });
 });
 await new Promise(r=>fake.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+fake.address().port;
 Object.assign(process.env,{AI_TIMEOUT_MS:'2500',APIFY_TOKEN:'apify-test',APIFY_BASE_URL:url,ANTHROPIC_API_KEY:'sk-test',ANTHROPIC_BASE_URL:url,GEMINI_API_KEY:'g-test',GEMINI_BASE_URL:url});
 server=await startServer();owner=client(server.base);await owner.signIn(OWNER.email,OWNER.password);setTech=await techSetter(server.base);
 await owner.post('api/sources',{kind:'hashtag',value:'#SampleGrants'});
 oid=(await owner.post('api/opportunities',{title:'Sample: Draft me',organisation:'Sample Foundation'})).data.id;
});
test.after(()=>{server?.stop();fake?.close()});

const settings=body=>setTech(body);
async function run(){
 const r=await owner.post('api/ingest/run',{});
 assert.strictEqual(r.status,202,JSON.stringify(r.data));
 for(let i=0;i<200;i++){const last=(await owner.get('api/ingest')).data.runs[0];if(last.status!=='running')return last;await new Promise(x=>setTimeout(x,50))}
 assert.fail('the run did not finish');
}
const post=(code,caption)=>({shortCode:code,caption,timestamp:new Date().toISOString(),ownerUsername:'sample_account'});
const ledger=()=>sql('SELECT model,input_tokens,output_tokens,cost_usd::float AS usd FROM ai_usage ORDER BY id');
const generate=(body={})=>owner.post(`api/opportunities/${oid}/drafts/generate`,body);
const near=(a,b)=>Math.abs(a-b)<1e-9;

test('settings know both providers, and a backup is optional',async()=>{
 const s=(await owner.get('api/settings')).data;
 assert.deepStrictEqual([s.backupModel,s.backupDraftModel],['','']);
 assert.deepStrictEqual([...new Set(s.models.map(m=>m.provider))],['Claude','Gemini']);
 assert.strictEqual((await settings({backupModel:'gemini-3.1-flash-lite'})).status,200);
 assert.strictEqual((await settings({backupModel:'gemini-9-ultra'})).status,400);
 assert.strictEqual((await settings({backupModel:''})).status,200);
 const info=(await owner.get('api/ingest')).data;
 assert.deepStrictEqual([info.canRun,info.problem],[true,null]);
});

test('Gemini reads a post, and what it costs is counted with its thinking',async()=>{
 await settings({model:'gemini-3.1-flash-lite'});
 posts=[post('AAA','Sample post about a grant for young founders in Tanzania, applications are open.')];
 const last=await run();
 assert.strictEqual(last.added,1,last.message);
 assert.strictEqual(seen.claude.length,0);
 const g=seen.gemini[0];
 assert.deepStrictEqual([g.model,g.key],['gemini-3.1-flash-lite','g-test']);
 assert.match(g.body.systemInstruction.parts[0].text,/Never invent/);
 assert.strictEqual(g.body.generationConfig.responseMimeType,'application/json');
 assert.ok(g.body.generationConfig.responseJsonSchema.properties.title);
 assert.match(JSON.stringify(g.body.contents),/young founders/);
 // 1000 in, 200 answer + 300 thinking out
 const [row]=await ledger();
 assert.ok(near(row.usd,(1000*0.25+500*1.5)/1e6),String(row.usd));
 assert.deepStrictEqual([row.model,row.input_tokens,row.output_tokens],['gemini-3.1-flash-lite',1000,500]);
 assert.deepStrictEqual(await sql("SELECT title FROM opportunities WHERE title LIKE '%Gemini%'"),[{title:'Sample: Gemini grant'}]);
});

test('when Claude is refused, the backup reads on and Claude is left alone for the rest of the run',async()=>{
 await settings({model:'claude-haiku-5-5',backupModel:'gemini-3.1-flash-lite'});
 claudeStatus=401;
 const before={claude:seen.claude.length,gemini:seen.gemini.length};
 posts=[post('BBB','Sample first post about a fellowship, applications are open now.'),post('CCC','Sample second post about an accelerator, applications are open now.')];
 const last=await run();
 claudeStatus=200;
 assert.strictEqual(last.added,2,last.message);
 assert.match(last.message,/Claude API: error 401/);
 assert.match(last.message,/Gemini read some posts/);
 assert.strictEqual(seen.claude.length-before.claude,1,'Claude was tried once');
 assert.strictEqual(seen.gemini.length-before.gemini,2);
 // the failed Claude call left no charge
 assert.deepStrictEqual((await ledger()).slice(1).map(r=>r.model),['gemini-3.1-flash-lite','gemini-3.1-flash-lite']);
});

test('without a backup, a refused key still stops the run',async()=>{
 await settings({backupModel:''});claudeStatus=401;
 posts=[post('DDD','Sample post about a competition, applications are open now.')];
 const last=await run();claudeStatus=200;
 assert.match(last.message,/Claude API: error 401/);assert.strictEqual(last.added,0);
 assert.deepStrictEqual(await sql("SELECT status,attempts FROM raw_posts WHERE url LIKE '%DDD%'"),[{status:'new',attempts:0}]);
});

test('Gemini only counts as available when its key is set',()=>{
 const llm=require('../ingest/llm'),key=process.env.GEMINI_API_KEY;
 assert.deepStrictEqual(llm.lineup('claude-haiku-5-5','gemini-3.1-flash-lite','claude-haiku-5-5'),['claude-haiku-5-5','gemini-3.1-flash-lite']);
 delete process.env.GEMINI_API_KEY;
 assert.deepStrictEqual(llm.lineup('claude-haiku-5-5','gemini-3.1-flash-lite'),['claude-haiku-5-5']);
 process.env.GEMINI_API_KEY=key;
});

test('a draft can be written by Gemini, with the files inside the request',async()=>{
 await settings({draftModel:'gemini-3-flash-preview',backupDraftModel:''});
 const form=new FormData();form.append('file',new Blob(['%PDF-1.4 sample']),'profile.pdf');
 const doc=(await owner.post('api/documents',form)).data.id;
 const start=(await owner.get(`api/opportunities/${oid}/drafts`)).data;
 assert.deepStrictEqual([start.ready,start.writer,start.senders,start.backup],[true,'Gemini',['Gemini (Google)'],null]);
 const rows=(await ledger()).length,r=await generate({questions:'Why you?',documentIds:[doc]});
 assert.strictEqual(r.status,201,JSON.stringify(r.data));
 assert.deepStrictEqual([r.data.writer,r.data.backupUsed,r.data.body],['Gemini',undefined,'Sample Gemini draft.\n[NEEDED: team size]']);
 assert.strictEqual(seen.count.at(-1).model,'gemini-3-flash-preview');
 const sent=seen.gemini.at(-1).body;
 const parts=sent.contents[0].parts;
 assert.ok(parts.some(p=>p.inlineData?.mimeType==='application/pdf'),'the PDF is sent');
 assert.match(parts.at(-1).text,/Why you\?/);
 assert.strictEqual(sent.generationConfig.maxOutputTokens,20000);
 const last=(await ledger()).at(-1);
 assert.strictEqual((await ledger()).length,rows+1);
 assert.ok(near(last.usd,(1000*0.5+500*3)/1e6),String(last.usd));
 const audit=(await sql("SELECT details FROM audit_log WHERE entity='draft' ORDER BY id DESC LIMIT 1"))[0];
 assert.strictEqual(audit.details.model,'gemini-3-flash-preview');
});

test('when Claude cannot write the draft, the backup does, and the person is told',async()=>{
 await settings({draftModel:'claude-sonnet-5-5',backupDraftModel:'gemini-3-flash-preview'});
 const info=(await owner.get(`api/opportunities/${oid}/drafts`)).data;
 assert.deepStrictEqual([info.writer,info.senders,info.backup],['Claude',['Claude (Anthropic)','Gemini (Google)'],'Gemini']);
 claudeStatus=401;const rows=(await ledger()).length;
 const r=await generate();claudeStatus=200;
 assert.strictEqual(r.status,201,JSON.stringify(r.data));
 assert.deepStrictEqual([r.data.backupUsed,r.data.writer,r.data.firstWriter],[true,'Gemini','Claude']);
 assert.match(r.data.firstFailure,/Claude API: error 401/);
 assert.strictEqual((await ledger()).length,rows+1,'only the draft that was written is charged');
});

test('a problem with the person’s own request does not go to the backup',async()=>{
 const calls=seen.gemini.length;
 const form=new FormData();form.append('file',new Blob(['x']),'deck.docx');
 const doc=(await owner.post('api/documents',form)).data.id;
 const r=await generate({documentIds:[doc]});
 assert.strictEqual(r.status,400);assert.match(r.data.error,/Save it as PDF/);
 assert.strictEqual(seen.gemini.length,calls);
});

test('both models failing gives one message with both reasons',async()=>{
 claudeStatus=401;geminiStatus=429;
 const r=await generate();claudeStatus=200;geminiStatus=200;
 assert.strictEqual(r.status,424);
 assert.match(r.data.error,/Claude API: error 401.*backup, Gemini, also failed: Gemini API: error 429/);
});

test('Gemini errors read clearly: a bad key, blocked content and a try that timed out',async()=>{
 await settings({draftModel:'gemini-3-flash-preview',backupDraftModel:''});
 geminiStatus=400;
 assert.match((await generate()).data.error,/Gemini API: error 400. Check the key and your credit/);
 geminiStatus=200;
 const rows=(await ledger()).length;
 geminiFinish='SAFETY';
 const blocked=await generate();geminiFinish='STOP';
 assert.strictEqual(blocked.status,424);assert.match(blocked.data.error,/Gemini did not write a draft/);
 assert.strictEqual((await ledger()).length,rows+1,'the blocked reply was billed, so it is counted');
 // the first try gets no answer, the second works: both are counted
 geminiSilent=1;
 const before=(await ledger()).length,ok=await generate();
 assert.strictEqual(ok.status,201,JSON.stringify(ok.data));
 const last=(await ledger()).at(-1),estimate=(Math.ceil(2000*1.05)*0.5+20000*3)/1e6;
 assert.strictEqual((await ledger()).length,before+1);
 assert.ok(near(last.usd,(1000*0.5+500*3)/1e6+estimate),String(last.usd));
});

test('on the page: Odessa Lab chooses a backup for a workspace, and the draft form names who gets the data',async()=>{
 const {chromium}=require('playwright');
 const browser=await chromium.launch();
 try{
  for(const width of [1366,390]){
   await settings({draftModel:'claude-sonnet-5-5',backupDraftModel:'',backupModel:'',model:'claude-haiku-5-5'});
   const errors=[],open=async()=>{
    const ctx=await browser.newContext({viewport:{width,height:844}});
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({contentType:'text/css',body:''}));
    const page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>m.type()==='error'&&errors.push(m.text()));
    return {ctx,page};
   };
   // the platform admin sets the models for this workspace
   const admin=await open();
   assert.ok((await admin.ctx.request.post(server.base+'api/login',{data:{email:PLATFORM.email,password:PLATFORM.password}})).ok());
   await admin.page.goto(server.base+'platform.html');
   for(const name of ['Anthropic API key','Gemini API key'])await admin.page.locator('tr',{hasText:name}).getByText('Set on the server',{exact:true}).waitFor();
   const openSettings=async()=>{await admin.page.locator('tr',{hasText:OWNER.email}).getByRole('button',{name:'Settings',exact:true}).click()};
   await openSettings();
   await admin.page.getByLabel('Backup for drafts').selectOption('gemini-3-flash-preview');
   await admin.page.getByLabel('Backup for reading posts').selectOption('gemini-3.1-flash-lite');
   await admin.page.getByRole('button',{name:'Save settings'}).click();
   await admin.page.locator('.btoast',{hasText:'Settings saved'}).waitFor();
   await admin.page.reload();await openSettings();
   assert.strictEqual(await admin.page.getByLabel('Backup for drafts').inputValue(),'gemini-3-flash-preview');
   assert.ok(await admin.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'sideways scroll');
   if(process.env.SHOTS)await admin.page.screenshot({path:`${process.env.SHOTS}/platform-settings-${width}.png`,fullPage:true});
   await admin.ctx.close();
   // the owner sees who gets the data, and cannot change the models
   const own=await open();
   assert.ok((await own.ctx.request.post(server.base+'api/login',{data:OWNER})).ok());
   await own.page.goto(server.base+'settings.html');
   assert.strictEqual(await own.page.getByLabel('Backup for drafts').count(),0,'models are not on the owner page');
   await own.page.goto(`${server.base}opportunity.html?id=${oid}`);
   const notice=await own.page.locator('p',{hasText:'Your profile, this opportunity'}).textContent();
   assert.match(notice,/sent to Claude \(Anthropic\)\. If that fails, they are sent to Gemini \(Google\) instead\./);
   assert.deepStrictEqual(errors,[]);
   await own.ctx.close();
  }
 }finally{await browser.close()}
});
