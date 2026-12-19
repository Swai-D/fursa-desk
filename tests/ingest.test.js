// The collection run and the external doors, against stand-ins for Apify and the Claude API.
const test=require('node:test'),assert=require('node:assert'),http=require('node:http');
const {startServer,client,sql,OWNER,techSetter}=require('./helpers');

const KEY='test-ingest-key-0123456789abcdefghij';
const future=new Date(Date.now()+40*864e5).toISOString().slice(0,10);
let server,fake,owner;
const seen={apify:[],claude:[]};
let posts=[],answers={},claudeStatus=200,broken={},onClaude=null,slow=0;

const answer=(over={})=>({is_opportunity:true,title:'Sample: Grant',organisation:'Sample Org',amount:5000,currency:'usd',amount_note:'',deadline:future,
 eligibility:['Based in Tanzania'],application_link:'https://example.com/apply',summary:'Sample summary.',fit_score:140,fit_reason:'Sample reason.',...over});
const post=(shortCode,caption,over={})=>({shortCode,caption,timestamp:new Date().toISOString(),ownerUsername:'sample_account',displayUrl:'http://127.0.0.1/secret.jpg',...over});

test.before(async()=>{
 fake=http.createServer((req,res)=>{
  let body='';req.on('data',d=>body+=d);req.on('end',()=>{
   const send=(status,data)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data))};
   const sent=JSON.parse(body||'{}');
   if(req.url.startsWith('/v2/actors/apify~instagram-scraper/run-sync-get-dataset-items?')){seen.apify.push({url:req.url,auth:req.headers.authorization,body:sent});return send(201,posts)}
   seen.claude.push(sent);
   const asked=JSON.stringify(sent.messages[0].content),trouble=Object.entries(broken).find(([word])=>asked.includes(word))?.[1];
   if(trouble==='silent')return;
   if(trouble)return send(trouble,{type:'error',error:{type:'api_error',message:'server trouble'}});
   if(onClaude)onClaude();
   if(claudeStatus!==200)return send(claudeStatus,{type:'error',error:{type:'authentication_error',message:'invalid x-api-key'}});
   const text=JSON.stringify(sent.messages[0].content);
   const found=Object.entries(answers).find(([word])=>text.includes(word));
   const reply=()=>send(200,{id:'msg_1',type:'message',role:'assistant',model:sent.model,stop_reason:'end_turn',usage:{input_tokens:1000,output_tokens:200},
    content:[{type:'text',text:found?found[1]:'not json'}]});
   slow?setTimeout(reply,slow):reply();
  });
 });
 await new Promise(r=>fake.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+fake.address().port;
 Object.assign(process.env,{ANTHROPIC_TIMEOUT_MS:'1500',APIFY_TOKEN:'apify-test',ANTHROPIC_API_KEY:'sk-test',APIFY_BASE_URL:url,ANTHROPIC_BASE_URL:url,INGEST_API_TOKEN:KEY});
 server=await startServer();owner=client(server.base);await owner.signIn(OWNER.email,OWNER.password);setTech=await techSetter(server.base);
});
test.after(()=>{server?.stop();fake?.close()});

// starts a run and waits for it to end
async function run(body={}){
 const r=await owner.post('api/ingest/run',body);
 assert.strictEqual(r.status,202,JSON.stringify(r.data));
 for(let i=0;i<200;i++){
  const last=(await owner.get('api/ingest')).data.runs[0];
  if(last.status!=='running')return last;
  await new Promise(x=>setTimeout(x,50));
 }
 assert.fail('the run did not finish');
}
const titles=async()=>(await sql('SELECT title FROM opportunities ORDER BY id')).map(r=>r.title);

test('a run needs something to watch',async()=>{
 assert.match((await owner.post('api/ingest/run',{})).data.error,/Add an Instagram account/);
 assert.strictEqual((await owner.post('api/sources',{kind:'hashtag',value:'#SampleGrants'})).status,201);
});

test('settings are checked, and only an owner changes them or starts a run',async()=>{
 assert.strictEqual((await owner.get('api/settings')).data.model,'claude-haiku-5-5');
 // the owner can only change the profile and the alert score; the technical settings belong to Odessa Lab
 for(const bad of [{profile:''},{alertMinFit:101},{},{model:'claude-opus-5-5'},{dailyCapUsd:100},{profile:'ok',runsPerDay:24}])
  assert.strictEqual((await owner.call('PUT','api/settings',bad)).status,400,JSON.stringify(bad));
 assert.match((await owner.call('PUT','api/settings',{model:'claude-opus-5-5'})).data.error,/Only Odessa Lab/);
 for(const bad of [{model:'gpt'},{dailyCapUsd:-1},{postsPerSource:999},{maxAgeDays:1.5},{profile:'no'},{}])
  assert.strictEqual((await setTech(bad)).status,400,JSON.stringify(bad));
 assert.strictEqual((await owner.call('PUT','api/settings',{profile:'Sample profile of a software company.'})).status,200);
 assert.strictEqual((await setTech({intervalHours:0,runsPerDay:24})).status,200);
 await owner.post('api/users',{name:'Mem',email:'mem@example.com',role:'member',password:'Temporary-7781!'});
 await sql("UPDATE users SET must_change_password=FALSE WHERE email='mem@example.com'");
 const member=client(server.base);await member.signIn('mem@example.com','Temporary-7781!');
 assert.strictEqual((await member.call('PUT','api/settings',{dailyCapUsd:100})).status,403);
 assert.strictEqual((await member.post('api/ingest/run',{})).status,403);
 const status=JSON.stringify((await member.get('api/ingest')).data);
 assert.ok(!status.includes('apify-test')&&!status.includes('sk-test')&&!status.includes(KEY),'keys never reach the browser');
});

test('a run stores new posts, asks Claude, and fills the Inbox',async()=>{
 const caption='Sample call for applications: a grant for software companies. Apply now.';
 posts=[post('AAA',caption),
  post('BBB',caption.toUpperCase()),                      // the same words again
  post('CCC','Sample advert: buy our phones this weekend, great prices for all.'),
  post('DDD','Sample old call: applications closed a long time ago, sorry everyone.'),
  post('OLD','Sample post from last year about another call for applications.',{timestamp:'2020-01-01T00:00:00Z'}),
  {error:'not_found'}];
 answers={'software companies':JSON.stringify(answer()),'phones':JSON.stringify(answer({is_opportunity:false})),'long time ago':JSON.stringify(answer({title:'Sample: Expired',deadline:'2020-01-01'}))};
 const last=await run();
 assert.deepStrictEqual([last.status,last.new_posts,last.added],['done',3,1],last.message);
 assert.strictEqual(seen.apify[0].auth,'Bearer apify-test');
 assert.deepStrictEqual(seen.apify[0].body.directUrls,['https://www.instagram.com/explore/tags/samplegrants/']);
 const sent=seen.claude[0];
 assert.strictEqual(sent.model,'claude-haiku-5-5');
 assert.strictEqual(sent.output_config.format.type,'json_schema');
 assert.ok(sent.system.includes('Sample profile of a software company.'));
 assert.ok(!sent.messages[0].content.some(c=>c.type==='image'),'a picture address outside Instagram is not fetched');
 const [o]=(await owner.get('api/opportunities?stage=Inbox')).data.items;
 assert.deepStrictEqual([o.title,o.amount,o.currency,o.fit_score,o.deadline,o.source_url,o.source_author],['Sample: Grant',5000,'USD',100,future,'https://www.instagram.com/p/AAA/','sample_account']);
 assert.ok((await owner.get('api/ingest')).data.spentTodayUsd>0);
 assert.deepStrictEqual(await sql('SELECT status,count(*)::int AS n FROM raw_posts GROUP BY status ORDER BY status'),[{status:'added',n:1},{status:'skipped',n:2}]);
 const audit=(await owner.get('api/audit')).data.find(a=>a.action==='create'&&a.entity==='opportunity');
 assert.strictEqual(audit.details.via,'instagram');
});

test('the next run reads nothing twice',async()=>{
 const calls=seen.claude.length,last=await run();
 assert.deepStrictEqual([last.new_posts,last.added,seen.claude.length],[0,0,calls]);
});

test('an answer that cannot be used is tried three times, then set aside until asked',async()=>{
 posts=[post('EEE','Sample unreadable post about a competition for young founders in Africa.')];
 for(let i=0;i<3;i++)assert.strictEqual((await run()).status,'problems');
 assert.strictEqual((await owner.get('api/ingest')).data.failed,1);
 const calls=seen.claude.length;await run();
 assert.strictEqual(seen.claude.length,calls);
 answers['young founders']=JSON.stringify(answer({title:'Sample: Second chance',application_link:'javascript:alert(1)'}));
 assert.strictEqual((await run({retryFailed:true})).added,1);
 assert.strictEqual((await sql("SELECT application_url FROM opportunities WHERE title='Sample: Second chance'"))[0].application_url,null);
});

test('a refused key stops the run and the post keeps all its tries',async()=>{
 posts=[post('FFF','Sample post about a fellowship for builders, applications are open.')];
 claudeStatus=401;
 const last=await run();
 assert.match(last.message,/Claude API: error 401/);
 assert.deepStrictEqual(await sql("SELECT status,attempts FROM raw_posts WHERE url LIKE '%FFF%'"),[{status:'new',attempts:0}]);
 claudeStatus=200;
});

test('the daily limit stops Claude calls',async()=>{
 await setTech({dailyCapUsd:0});
 const calls=seen.claude.length,last=await run();
 assert.match(last.message,/daily limit is too low/i);
 assert.strictEqual(seen.claude.length,calls);
 await setTech({dailyCapUsd:1});
});

test('one post the API chokes on does not block the others, and a silent call is counted',async()=>{
 posts=[post('GGG','Sample chokes-the-server post about a grant, applications are open now.'),
  post('HHH','Sample healthy post about a hackathon, applications are open now.',{timestamp:new Date(Date.now()-3600e3).toISOString()})];
 answers.hackathon=JSON.stringify(answer({title:'Sample: Healthy',organisation:'Sample Hack'}));
 broken={'chokes-the-server':500};
 const first=await run();assert.strictEqual(first.added,1,JSON.stringify(first));
 assert.deepStrictEqual(await sql("SELECT status,attempts FROM raw_posts WHERE url LIKE '%GGG%'"),[{status:'new',attempts:1}]);
 const before=(await owner.get('api/ingest')).data.spentTodayUsd;
 broken={'chokes-the-server':'silent'};posts=[];
 await run();
 assert.ok((await owner.get('api/ingest')).data.spentTodayUsd>before+0.005,'a timeout counts against the limit');
 broken={};
 await sql("UPDATE raw_posts SET status='skipped' WHERE status='new'");
});

test('one caption on two different pictures is two posts',async()=>{
 const caption='Sample: applications are now open, see the link in our bio for details. #grants';
 posts=[post('III',caption,{displayUrl:'https://a.example/v/flyer-one.jpg?x=1'}),post('JJJ',caption,{displayUrl:'https://a.example/v/flyer-two.jpg'}),
  post('KKK',caption,{displayUrl:'https://b.example/other/flyer-one.jpg?x=2'})];
 const second=await run();assert.strictEqual(second.new_posts,2,JSON.stringify(second));
 await sql("UPDATE raw_posts SET status='skipped' WHERE status='new'");
});

test('an old entry without a deadline does not hide this year’s edition',async()=>{
 await owner.post('api/opportunities',{title:'Sample: Annual prize',organisation:'Sample Org',stage:'Rejected'});
 await sql("UPDATE opportunities SET created_at=now()-interval '1 year' WHERE title='Sample: Annual prize'");
 const add=client(server.base);
 const r=await add.post('api/external/opportunities',{title:'Sample: Annual prize',organisation:'Sample Org',deadline:future},{authorization:'Bearer '+KEY});
 assert.strictEqual(r.status,201);
});

test('Apify is limited: a number of runs a day, and none when Claude has no room',async()=>{
 await setTech({dailyCapUsd:0});
 const fetched=seen.apify.length;
 await run();
 assert.strictEqual(seen.apify.length,fetched);
 await setTech({dailyCapUsd:1,runsPerDay:1});
 assert.match((await owner.post('api/ingest/run',{})).data.error,/limit of 1 runs/);
 await setTech({runsPerDay:24});
});

test('a run whose database connection drops stops cleanly and the app stays up',async()=>{
 posts=[post('LLL','Sample post about a residency for founders, applications are open.')];
 let cut;
 onClaude=()=>{onClaude=null;cut=sql("SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype='advisory' AND objid=3 AND database=(SELECT oid FROM pg_database WHERE datname=current_database())")};
 assert.strictEqual((await owner.post('api/ingest/run',{})).status,202);
 for(let i=0;i<100&&!cut;i++)await new Promise(x=>setTimeout(x,50));
 await cut;
 await new Promise(x=>setTimeout(x,800));
 assert.strictEqual((await owner.get('api/ingest')).status,200);
 assert.notStrictEqual((await owner.get('api/ingest')).data.runs[0].status,'running');
 await run();
});

test('a run left running by a crash is closed, so the button works again',async()=>{
 await sql('INSERT INTO ingest_runs(organization_id) VALUES(1)');
 assert.strictEqual((await owner.get('api/ingest')).data.runs[0].status,'stopped');
});

test('a redeploy during a run still saves what was paid for',async()=>{
 posts=[post('MMM','Sample post about a redeploy bursary, applications are open this month.')];
 answers.bursary=JSON.stringify(answer({title:'Sample: Bursary',organisation:'Sample Trust'}));
 slow=800;
 onClaude=()=>{onClaude=null;server.stop()};
 assert.strictEqual((await owner.post('api/ingest/run',{})).status,202);
 assert.strictEqual(await server.exited,0,server.log());
 slow=0;
 assert.deepStrictEqual(await sql("SELECT p.status,(SELECT count(*)::int FROM ai_usage u WHERE u.raw_post_id=p.id) AS paid FROM raw_posts p WHERE url LIKE '%MMM%'"),[{status:'added',paid:1}]);
});

test('the schedule starts a run when one is due',async()=>{
 server.stop();process.env.INGEST_TICK_MS='100';
 server=await startServer();delete process.env.INGEST_TICK_MS;
 owner=client(server.base);await owner.signIn(OWNER.email,OWNER.password);setTech=await techSetter(server.base);
 posts=[];
 await owner.post('api/sources',{kind:'account',value:'sample_account'});
 let runs=[];
 for(let i=0;i<60&&!runs.length;i++){await new Promise(x=>setTimeout(x,50));runs=(await owner.get('api/ingest')).data.runs}
 await new Promise(x=>setTimeout(x,500));
 assert.strictEqual((await owner.get('api/ingest')).data.runs.length,1,'once, not on every check');
});

test('the external address adds to the Inbox only with the right key',async()=>{
 const anon=client(server.base),body={title:'Sample: From a script',organisation:'Sample Org',deadline:future};
 const send=(data,key)=>anon.post('api/external/opportunities',data,key?{authorization:'Bearer '+key}:{});
 assert.strictEqual((await send(body)).status,401);
 assert.strictEqual((await send(body,'wrong'.repeat(8))).status,401);
 const made=await send({...body,stage:'Won'},KEY);
 assert.deepStrictEqual([made.status,made.data.stage],[201,'Inbox']);
 assert.strictEqual((await send(body,KEY)).status,409);
 assert.strictEqual((await send({...body,title:'Sample: Bad date',deadline:'soon'},KEY)).status,400);
 assert.strictEqual((await anon.get('api/opportunities')).status,401);
});

test('Claude can add an opportunity through MCP',async()=>{
 const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
 const {StreamableHTTPClientTransport}=require('@modelcontextprotocol/sdk/client/streamableHttp.js');
 const connect=async key=>{const c=new Client({name:'test',version:'1'});await c.connect(new StreamableHTTPClientTransport(new URL(server.base+'mcp'),{requestInit:{headers:{Authorization:'Bearer '+key}}}));return c};
 await assert.rejects(connect('wrong'.repeat(8)));
 const mcp=await connect(KEY);
 assert.deepStrictEqual((await mcp.listTools()).tools.map(t=>t.name),['add_opportunity']);
 const call=args=>mcp.callTool({name:'add_opportunity',arguments:args});
 assert.ok(!(await call({title:'Sample: From Claude',organisation:'Sample Org'})).isError);
 assert.ok((await call({title:'Sample: From Claude',organisation:'Sample Org'})).isError);
 await mcp.close();
 assert.ok((await titles()).includes('Sample: From Claude'));
});

test('pictures are only downloaded from Instagram’s own servers',()=>{
 const {imageHost}=require('../ingest/analyse');
 assert.ok(imageHost('https://scontent-jnb2-1.cdninstagram.com/v/a.jpg'));
 for(const bad of ['http://x.cdninstagram.com/a.jpg','https://cdninstagram.com.evil.example/a.jpg','https://evilfbcdn.net/a.jpg','https://127.0.0.1/a.jpg','https://x.fbcdn.net@169.254.169.254/','nonsense'])assert.ok(!imageHost(bad),bad);
});
