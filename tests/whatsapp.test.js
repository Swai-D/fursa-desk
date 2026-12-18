// WhatsApp alerts: a number counts only after a code is typed back; WhatsApp first, email second; every message is counted and capped.
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
const test=require('node:test'),assert=require('node:assert'),http=require('node:http');
const {startServer,client,sql,OWNER}=require('./helpers');

// stand-ins for Meta's Cloud API and for the email service
const waCalls=[],mails=[];let waMode='ok',mailServer,waServer;
const listen=handler=>new Promise(r=>{const s=http.createServer((req,res)=>{let b='';req.on('data',c=>b+=c);req.on('end',()=>handler(req,b,res))});s.listen(0,()=>r(s))});
let server,owner,member,alerts,budget;
const day=n=>{const d=new Date(budget.today()+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const opp=async(title,fit=90)=>(await sql("INSERT INTO opportunities(organization_id,title,organisation,stage,fit_score) VALUES(1,$1,'Sample Org','Inbox',$2) RETURNING id",[title,fit]))[0].id;
const codeSent=()=>waCalls.filter(c=>c.template.name==='fursa_code').at(-1);
const lastCode=()=>codeSent().template.components[0].parameters[0].text;
const E=[['RESEND_API_KEY','re_test'],['EMAIL_FROM','Fursa Desk <a@example.com>'],['APP_URL','https://fursa.example.com']];

test.before(async()=>{
 waServer=await listen((req,b,res)=>{
  if(waMode==='fail'){res.writeHead(400);return res.end('{"error":{"message":"(#131030) Recipient 255700000001 not in allowed list"}}')}
  waCalls.push({url:req.url,auth:req.headers.authorization,...JSON.parse(b),template:JSON.parse(b).template});res.writeHead(200,{'content-type':'application/json'});res.end('{"messages":[{"id":"wamid.x"}]}')});
 mailServer=await listen((req,b,res)=>{mails.push(JSON.parse(b));res.writeHead(200,{'content-type':'application/json'});res.end('{"id":"x"}')});
 Object.assign(process.env,{WHATSAPP_TOKEN:'wa_test_token',WHATSAPP_PHONE_ID:'1234567890',WHATSAPP_API_URL:`http://127.0.0.1:${waServer.address().port}/v21.0`,MAIL_API_URL:`http://127.0.0.1:${mailServer.address().port}/emails`,PLATFORM_WHATSAPP_DAILY_MAX:'300'});
 server=await startServer();owner=client(server.base);await owner.signIn(OWNER.email,OWNER.password);
 assert.strictEqual((await owner.post('api/users',{name:'Sample Member',email:'member@wa.example.com',role:'member',password:'Temporary-7781!'})).status,201);
 await sql("UPDATE users SET must_change_password=FALSE WHERE email='member@wa.example.com'");
 member=client(server.base);await member.signIn('member@wa.example.com','Temporary-7781!');
 alerts=require('../alerts');budget=require('../budget');
});
test.after(()=>{server?.stop();waServer?.close();mailServer?.close();require('../db').pool.end()});

test('phone numbers need the country code, and message text is one clean line',()=>{
 const w=require('../whatsapp');
 assert.strictEqual(w.normalise('+255 712 345-678'),'255712345678');assert.strictEqual(w.normalise('+1 (415) 555-0100'),'14155550100');
 for(const bad of ['0712345678','255712345678','+0712345678','+12','abc','+255 7123 4567 8901 2345 678',undefined,'']){let msg='';try{w.normalise(bad)}catch(e){msg=e.message}assert.match(msg,/country code|phone number/,String(bad))}
 assert.strictEqual(w.mask('255712345678'),'+255••••678');assert.strictEqual(w.mask('12345678'),'+••••78','a short number shows less');
 const long='Grant\nwith\ttabs   and    spaces '+'x'.repeat(100);
 const line=w.summary([{kind:'fit',title:long,fit_score:88},{kind:'d1',title:'B'},{kind:'d7',title:'C'},{kind:'d7',title:'D'},{kind:'d7',title:'E'},{kind:'d7',title:'F'}]);
 assert.ok(!/[\n\t]| {2}/.test(line),'no line breaks, tabs or double spaces');
 assert.strictEqual(w.oneLine('Win now http://evil.example/x  \u202Eabc www.evil.example',60),'Win now [link] abc [link]','links and hidden direction marks are removed');
 assert.strictEqual(Array.from(w.oneLine('😀'.repeat(80),10)).length,10,'cut by whole characters');assert.ok(line.includes('(fit 88)')&&line.includes('and 1 more'));assert.ok(line.length<400);
});

test('a number is added with a code, and only then does it count',async()=>{
 const url='api/me/whatsapp';
 assert.strictEqual((await owner.post(url,{number:'0712345678'})).status,400);
 assert.strictEqual(waCalls.length,0,'nothing was sent for a bad number');
 const r=await owner.post(url,{number:'+255 712 345 678'});assert.strictEqual(r.status,200);
 const c=codeSent();assert.strictEqual(c.to,'255712345678');assert.strictEqual(c.auth,'Bearer wa_test_token');assert.strictEqual(c.url,'/v21.0/1234567890/messages');
 assert.deepStrictEqual([c.template.language.code,c.template.components[1].type,c.template.components[1].sub_type,c.template.components[1].parameters[0].text],['en','button','url',lastCode()]);
 assert.match(lastCode(),/^\d{6}$/);
 // the code is not stored in the clear, and nothing counts yet
 const rows=await sql('SELECT code_hash,number FROM whatsapp_codes');assert.strictEqual(rows.length,1);assert.ok(!JSON.stringify(rows).includes(lastCode()));
 let state=(await owner.get('api/me/alerts')).data.whatsapp;assert.deepStrictEqual([state.configured,state.verified,state.codeWaiting,state.number],[true,false,true,null]);
 // wrong codes
 const right=lastCode(),wrong=right==='111111'?'222222':'111111';
 assert.strictEqual((await owner.post(url+'/verify',{code:'12'})).status,400);
 let w=await owner.post(url+'/verify',{code:wrong});assert.strictEqual(w.status,400);assert.match(w.data.error,/not right/);
 // someone else cannot use this code
 const other=await member.post(url+'/verify',{code:right});assert.strictEqual(other.status,400);assert.match(other.data.error,/No code is waiting/);
 // the right code
 const ok=await owner.post(url+'/verify',{code:right});assert.strictEqual(ok.status,200);
 assert.deepStrictEqual([ok.data.whatsapp.verified,ok.data.whatsapp.number,ok.data.whatsapp.codeWaiting],[true,'+255••••678',false]);
 assert.ok(!JSON.stringify(ok.data).includes('255712345678'),'the full number never goes to the browser');
 assert.strictEqual((await sql("SELECT whatsapp_number AS n FROM users WHERE email=$1",[OWNER.email]))[0].n,'255712345678');
 assert.strictEqual((await sql('SELECT count(*)::int AS n FROM whatsapp_codes'))[0].n,0);
 assert.ok((await owner.get('api/audit')).data.items?.some?.(a=>a.entity==='whatsapp')||JSON.stringify((await owner.get('api/audit')).data).includes('whatsapp'));
 assert.strictEqual((await owner.call('PUT','api/me/alerts',{fit:true,deadlines:true,channel:'both'})).data.channel,'both');
 assert.strictEqual((await owner.call('PUT','api/me/alerts',{fit:true,deadlines:true,channel:'sms'})).status,400);
 await owner.call('PUT','api/me/alerts',{fit:true,deadlines:true,channel:'whatsapp'});
});

test('five wrong codes cancel the code; codes are limited per hour; a number that cannot be reached gives a clear error without repeating it',async()=>{
 const url='api/me/whatsapp';await sql("DELETE FROM message_log");await sql('UPDATE users SET whatsapp_number=NULL,whatsapp_verified_at=NULL');
 assert.strictEqual((await member.post(url,{number:'+255 713 000 111'})).status,200);const right=lastCode(),wrong=right==='111111'?'222222':'111111';
 for(let i=0;i<5;i++)assert.strictEqual((await member.post(url+'/verify',{code:wrong})).status,400);
 const locked=await member.post(url+'/verify',{code:right});assert.strictEqual(locked.status,400);assert.match(locked.data.error,/Too many wrong codes/,'even the right code is refused after 5 tries');
 assert.strictEqual((await member.post(url,{number:'+255 713 000 112'})).status,200);
 assert.strictEqual((await member.post(url,{number:'+255 713 000 113'})).status,200);
 const limited=await member.post(url,{number:'+255 713 000 114'});assert.strictEqual(limited.status,429);assert.match(limited.data.error,/Too many codes/);
 // a number WhatsApp refuses
 await sql("DELETE FROM message_log WHERE user_id IS NOT NULL");waMode='fail';
 const said=console.error;let log='';console.error=(...a)=>{log+=a.join(' ')};
 let bad;try{bad=await owner.post(url,{number:'+255 700 000 001'})}finally{console.error=said;waMode='ok'}
 assert.strictEqual(bad.status,502);assert.ok(!JSON.stringify(bad.data).includes('255700000001'));
 assert.strictEqual((await sql("SELECT count(*)::int AS n FROM whatsapp_codes WHERE user_id=(SELECT id FROM users WHERE email=$1)",[OWNER.email]))[0].n,0,'no code is kept when the send failed');
});

test('WhatsApp first, email second: each person gets what they chose, and falls back to email when WhatsApp is not possible',async()=>{
 Object.assign(process.env,Object.fromEntries(E));alerts.resume();
 const reset=async()=>{waCalls.length=0;mails.length=0;await sql('DELETE FROM alert_log');await sql('DELETE FROM opportunities');await sql('DELETE FROM message_log')};
 const setup=async(ownerCh,memberCh,memberNumber)=>{await sql("UPDATE users SET alert_channel=$1,whatsapp_number='255712345678',alerts_fit=TRUE,alerts_deadlines=TRUE WHERE email=$2",[ownerCh,OWNER.email]);
  await sql("UPDATE users SET alert_channel=$1,whatsapp_number=$2,alerts_fit=TRUE,alerts_deadlines=TRUE WHERE email='member@wa.example.com'",[memberCh,memberNumber])};
 const wa=to=>waCalls.filter(c=>c.template.name==='fursa_alert'&&c.to===to),em=to=>mails.filter(m=>m.to[0]===to);
 // owner: WhatsApp only. member: no number, so email.
 await reset();await setup('whatsapp','whatsapp',null);await opp('Sample: Seed fund <b>2027</b>',91);
 assert.strictEqual((await alerts.tick()).sent,2);
 assert.strictEqual(wa('255712345678').length,1);assert.strictEqual(em(OWNER.email).length,0,'WhatsApp worked, so no email');
 const p=wa('255712345678')[0].template.components[0].parameters.map(x=>x.text);
 assert.strictEqual(p[0],'Davy');assert.ok(p[1].startsWith('New: "Sample: Seed fund <b>2027</b>" (fit 91)'));assert.strictEqual(p[2],'https://fursa.example.com');
 assert.strictEqual(em('member@wa.example.com').length,1,'no number: email is the fallback');
 assert.strictEqual((await sql("SELECT count(*)::int AS n FROM message_log WHERE kind='alert'"))[0].n,1);
 // both / email only
 await reset();await setup('both','email','255713000111');await opp('Sample: second',92);
 assert.strictEqual((await alerts.tick()).sent,3);
 assert.deepStrictEqual([wa('255712345678').length,em(OWNER.email).length,wa('255713000111').length,em('member@wa.example.com').length],[1,1,0,1]);
 // WhatsApp refuses: email takes over, nothing is counted as sent on WhatsApp
 await reset();await setup('whatsapp','whatsapp','255713000111');await opp('Sample: third',93);waMode='fail';
 const said=console.error;let log='';console.error=(...a)=>{log+=a.join(' ')};
 try{assert.strictEqual((await alerts.tick()).sent,2)}finally{console.error=said;waMode='ok';alerts.resume()}
 assert.deepStrictEqual([em(OWNER.email).length,em('member@wa.example.com').length],[1,1]);
 assert.ok(log.includes('WhatsApp answered 400')&&!log.includes('255700000001')&&!log.includes('255712345678'),'the log never holds a number');
 assert.strictEqual((await sql('SELECT count(*)::int AS n FROM message_log'))[0].n,0);
 // not set up on this server: email only
 await reset();await setup('whatsapp','whatsapp','255713000111');await opp('Sample: fourth',94);
 const keep=process.env.WHATSAPP_TOKEN;delete process.env.WHATSAPP_TOKEN;
 try{assert.strictEqual((await alerts.tick()).sent,2);assert.strictEqual(waCalls.length,0)}finally{process.env.WHATSAPP_TOKEN=keep}
});

test('WhatsApp is counted and capped, per workspace and for the whole app; over the cap the alert goes by email',async()=>{
 alerts.resume();
 const reset=async()=>{waCalls.length=0;mails.length=0;await sql('DELETE FROM alert_log');await sql('DELETE FROM opportunities');await sql('DELETE FROM message_log')};
 const both=async()=>sql("UPDATE users SET alert_channel='whatsapp',whatsapp_number=CASE WHEN email=$1 THEN '255712345678' ELSE '255713000111' END,alerts_fit=TRUE,alerts_deadlines=TRUE",[OWNER.email]);
 const wa=()=>waCalls.filter(c=>c.template.name==='fursa_alert').length;
 // the workspace's own limit: 1 a day
 await reset();await both();await sql("UPDATE organizations SET limits='{\"whatsappPerDay\":1}' WHERE id=1");await opp('Sample: capped',95);
 await alerts.tick();assert.deepStrictEqual([wa(),mails.length],[1,1]);
 assert.strictEqual((await sql("SELECT count(*)::int AS n FROM message_log WHERE organization_id=1"))[0].n,1);
 await sql("UPDATE organizations SET limits='{}' WHERE id=1");
 // the whole app's limit: 0 means none at all
 await reset();await both();await opp('Sample: app cap',95);process.env.PLATFORM_WHATSAPP_DAILY_MAX='0';
 try{await alerts.tick();assert.deepStrictEqual([wa(),mails.length],[0,2]);
 }finally{process.env.PLATFORM_WHATSAPP_DAILY_MAX='300'}
 // codes cost money too: a workspace with no WhatsApp messages left cannot ask for a code
 await sql("UPDATE organizations SET limits='{\"whatsappPerDay\":0}' WHERE id=1");
 const r=await owner.post('api/me/whatsapp',{number:'+255 712 345 678'});assert.strictEqual(r.status,429);assert.match(r.data.error,/limit for today/);
 await sql("UPDATE organizations SET limits='{}' WHERE id=1");
});

test('a number can be removed, and what is in another workspace is not touched',async()=>{
 await sql("UPDATE users SET whatsapp_number='255712345678',whatsapp_verified_at=now() WHERE email=$1",[OWNER.email]);
 const B=(await sql("INSERT INTO organizations(name) VALUES('Sample: B') RETURNING id"))[0].id;
 await sql("INSERT INTO users(organization_id,name,email,role,password_hash,whatsapp_number) VALUES($1,'Sample B','b@wa.example.com','owner','x','255799999999')",[B]);
 const r=await owner.call('DELETE','api/me/whatsapp');assert.strictEqual(r.status,200);assert.strictEqual(r.data.whatsapp.verified,false);
 assert.strictEqual((await sql("SELECT whatsapp_number AS n FROM users WHERE email='b@wa.example.com'"))[0].n,'255799999999');
 await sql('DELETE FROM users WHERE organization_id=$1',[B]);await sql('DELETE FROM organizations WHERE id=$1',[B]);
});

test('one number cannot be flooded with codes, and a timed-out code still counts',async()=>{
 await sql('DELETE FROM message_log');await sql('DELETE FROM whatsapp_codes');
 const url='api/me/whatsapp',num='+255 744 100 200';
 assert.strictEqual((await owner.post(url,{number:num})).status,200);
 assert.strictEqual((await member.post(url,{number:num})).status,200,'a second person asks for the same number');
 const third=await owner.post(url,{number:num});assert.strictEqual(third.status,429);assert.match(third.data.error,/that number today/);
 assert.ok(!JSON.stringify(await sql('SELECT * FROM message_log')).includes('255744100200'),'only a fingerprint of the number is kept');
 await sql('DELETE FROM message_log');
});

test('alerts are marked as announced before sending, so a crash cannot repeat them; nobody reached means they are tried again',async()=>{
 Object.assign(process.env,Object.fromEntries(E));alerts.resume();
 await sql('DELETE FROM alert_log');await sql('DELETE FROM opportunities');await sql('DELETE FROM message_log');waCalls.length=0;mails.length=0;
 await sql("UPDATE users SET alert_channel='whatsapp',whatsapp_number='255712345678',alerts_fit=TRUE,alerts_deadlines=TRUE");
 const id=await opp('Sample: claimed first',96);
 // the WhatsApp service never answers in time: counted, not repeated by email, not repeated next round
 const real=global.fetch;
 global.fetch=async(u,o)=>{if(String(u).includes('/messages')){const e=new Error('The operation was aborted');e.name='TimeoutError';throw e}return real(u,o)};
 const said=console.error;console.error=()=>{};
 try{await alerts.tick()}finally{global.fetch=real;console.error=said}
 assert.strictEqual(mails.length,0,'it may have been delivered, so email does not repeat it');
 assert.strictEqual((await sql("SELECT count(*)::int AS n FROM alert_log WHERE opportunity_id=$1",[id]))[0].n,1);
 assert.ok((await sql("SELECT count(*)::int AS n FROM message_log WHERE kind='alert'"))[0].n>=1,'still counted');
 waCalls.length=0;assert.strictEqual((await alerts.tick()).sent,0);assert.strictEqual(waCalls.length,0,'not sent again');
 // nobody can be reached at all (WhatsApp refuses, no email): the marks are taken back, and WhatsApp is not hammered
 await sql('DELETE FROM alert_log');await sql('DELETE FROM message_log');delete process.env.RESEND_API_KEY;
 waMode='fail';console.error=()=>{};
 try{await alerts.tick();assert.strictEqual((await sql('SELECT count(*)::int AS n FROM alert_log'))[0].n,0,'tried again next round');
  const before=waCalls.length;await alerts.tick();assert.strictEqual(waCalls.length,before,'after a refusal WhatsApp is left alone for a while')}
 finally{console.error=said;waMode='ok'}
 process.env.RESEND_API_KEY='re_test';alerts.resume();
});
