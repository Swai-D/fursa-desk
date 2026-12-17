// Odessa Lab's pages: making workspaces, dates and states, payments, switching on and off.
const test=require('node:test'),assert=require('node:assert');
const {startServer,client,sql,OWNER,PLATFORM}=require('./helpers');
const {accessState,works}=require('../workspace');

const DAY=864e5,NEW_PASSWORD='Pw-'+require('node:crypto').randomBytes(9).toString('base64url')+'-bB2!';
let server,admin,customer,workspaceId,owner;

test.before(async()=>{
 server=await startServer();
 admin=client(server.base);assert.strictEqual((await admin.signIn(PLATFORM.email,PLATFORM.password)).status,200);
 customer=client(server.base);await customer.signIn(OWNER.email,OWNER.password);
 await customer.post('api/opportunities',{title:'Sample: secret grant of workspace 1',organisation:'Sample Org',stage:'Reviewing'});
});
test.after(()=>server?.stop());

const ago=days=>`now()-interval '${days} days'`;
const setTrial=(id,days)=>sql(`UPDATE organizations SET trial_ends_at=now()+interval '${days} days',paid_until=NULL WHERE id=$1`,[id]);
const rows=d=>Array.isArray(d)?d:d.items;
const me=async who=>(await who.get('api/me')).data;

test('the states follow the dates',()=>{
 const at=(o,now)=>accessState({status:'active',...o},now).state;
 const now=Date.UTC(2027,0,15,12),end=new Date(now);
 assert.strictEqual(at({},now),'active','no end date: internal workspace');
 assert.strictEqual(at({trial_ends_at:new Date(now+DAY)},now),'trial');
 assert.strictEqual(at({trial_ends_at:end},now),'trial','on the last moment');
 assert.strictEqual(at({trial_ends_at:new Date(now-DAY)},now),'grace');
 assert.strictEqual(at({trial_ends_at:new Date(now-7*DAY)},now),'grace','day 7 is still grace');
 assert.strictEqual(at({trial_ends_at:new Date(now-7*DAY-1)},now),'readonly');
 assert.strictEqual(at({trial_ends_at:new Date(now-14*DAY)},now),'readonly');
 assert.strictEqual(at({trial_ends_at:new Date(now-14*DAY-1)},now),'locked');
 assert.strictEqual(at({trial_ends_at:new Date(now-30*DAY),paid_until:new Date(now+DAY)},now),'active','a payment replaces the trial');
 assert.strictEqual(accessState({status:'suspended'},now).state,'off');
 assert.strictEqual(accessState({status:'closed'},now).state,'off');
 assert.deepStrictEqual(['active','trial','grace','readonly','locked','off'].map(works),[true,true,true,false,false,false]);
});

test('a platform admin makes a workspace with its first owner and a 30 day trial',async()=>{
 const before=+(await sql('SELECT count(*) FROM organizations'))[0].count;
 for(const bad of [{ownerName:'A',ownerEmail:'a@example.com'},{name:'Sample: Co',ownerName:'A',ownerEmail:'not-an-email'},{name:'Sample: Co',ownerName:'A',ownerEmail:'a@example.com',trialDays:0},{name:'Sample: Co',ownerName:'A',ownerEmail:'a@example.com',trialDays:91}])
  assert.strictEqual((await admin.post('api/platform/workspaces',bad)).status,400,JSON.stringify(bad));
 // an email already used anywhere: refused, and no half-made workspace is left
 assert.strictEqual((await admin.post('api/platform/workspaces',{name:'Sample: Co',ownerName:'Dup',ownerEmail:OWNER.email})).status,409);
 assert.strictEqual(+(await sql('SELECT count(*) FROM organizations'))[0].count,before);
 const made=await admin.post('api/platform/workspaces',{name:'Sample: Acme Labs',ownerName:'Sample Owner',ownerEmail:'Owner@Acme.example.com'});
 assert.strictEqual(made.status,201);
 workspaceId=made.data.workspace.id;
 assert.match(made.data.temporaryPassword,/^[A-Za-z2-9]{14}$/);
 assert.strictEqual(made.data.ownerEmail,'owner@acme.example.com');
 const left=(new Date(made.data.workspace.trial_ends_at)-Date.now())/DAY;
 assert.ok(left>29.9&&left<30.1,`trial is ${left} days`);
 // the owner signs in, must choose a new password, and starts with an empty profile of their own
 owner=client(server.base);assert.strictEqual((await owner.signIn('owner@acme.example.com',made.data.temporaryPassword)).status,200);
 assert.strictEqual((await owner.get('api/settings')).data.code,'PASSWORD_CHANGE_REQUIRED');
 assert.strictEqual((await owner.post('api/me/password',{currentPassword:made.data.temporaryPassword,password:NEW_PASSWORD})).status,200);
 assert.strictEqual((await owner.get('api/settings')).data.profile,'');
 const w=(await me(owner)).workspace;
 assert.deepStrictEqual([w.name,w.state,w.daysLeft],['Sample: Acme Labs','trial',30]);
});

test('the platform list shows counts and dates, never a customer\'s rows',async()=>{
 const list=(await admin.get('api/platform/workspaces')).data;
 assert.deepStrictEqual(list.map(w=>w.name).sort(),['Odessa Lab Technologies','Sample: Acme Labs']);
 const first=list.find(w=>w.name==='Odessa Lab Technologies');
 assert.deepStrictEqual([first.opportunities,first.people,first.state],[1,1,'active']);
 assert.ok(!JSON.stringify(list).includes('secret grant'),'a title reached the platform');
 const acme=list.find(w=>w.id===workspaceId);
 assert.deepStrictEqual([acme.people,acme.opportunities,acme.state,acme.owners],[1,0,'trial',[{name:'Sample Owner',email:'owner@acme.example.com'}]]);
 assert.ok(acme.last_active,'last activity is shown');
 assert.ok(!list.some(w=>/platform/i.test(w.name)),'the platform workspace is not listed');
 // the platform workspace cannot be acted on either
 const platformId=(await sql('SELECT id FROM organizations WHERE is_platform'))[0].id;
 assert.strictEqual((await admin.post(`api/platform/workspaces/${platformId}/suspend`,{})).status,404);
 assert.strictEqual((await admin.post('api/platform/workspaces/999999/suspend',{})).status,404);
});

test('the customer sees what Odessa Lab did in their own log',async()=>{
 const row=rows((await owner.get('api/audit')).data).find(r=>r.action==='platform.create');
 assert.ok(row,'the creation is in the customer log');
 assert.strictEqual(row.details.by,'Odessa Lab');
 const mine=(await sql("SELECT count(*)::int AS n FROM audit_log a JOIN organizations g ON g.id=a.organization_id WHERE g.is_platform AND a.action='platform.create'"))[0].n;
 assert.strictEqual(mine,1,'and in the platform log');
});

test('trial, grace, read-only and locked: what people can do in each',async()=>{
 const state=async()=>(await me(owner)).workspace?.state;
 await setTrial(workspaceId,3);assert.strictEqual(await state(),'trial');
 // grace: ended 2 days ago. Full access, with a warning.
 await sql(`UPDATE organizations SET trial_ends_at=${ago(2)} WHERE id=$1`,[workspaceId]);
 assert.strictEqual(await state(),'grace');
 assert.strictEqual((await owner.post('api/opportunities',{title:'Sample: made in grace',organisation:'Sample Org',stage:'Reviewing'})).status,201);
 // read-only: ended 9 days ago. Reading works, changing does not, leaving and the password still do.
 await sql(`UPDATE organizations SET trial_ends_at=${ago(9)} WHERE id=$1`,[workspaceId]);
 assert.strictEqual(await state(),'readonly');
 assert.strictEqual((await owner.get('api/opportunities')).data.total,1);
 const blocked=await owner.post('api/opportunities',{title:'Sample: not allowed',organisation:'x',stage:'Reviewing'});
 assert.deepStrictEqual([blocked.status,blocked.data.code],[403,'READ_ONLY']);
 for(const [m,u,b] of [['PUT','api/settings',{profile:'x'}],['POST','api/sources',{kind:'account',value:'sample_x'}],['POST','api/ingest/run',{}],['POST','api/users',{name:'a',email:'a@b.example',role:'member',password:'Zanzibar-9981!'}]])
  assert.strictEqual((await owner.call(m,u,b)).data.code,'READ_ONLY',m+' '+u);
 assert.strictEqual((await owner.post('api/session/activity',{})).status,200);
 // locked: ended 20 days ago. Sessions stop, sign-in is refused after the right password, nothing is deleted.
 await sql(`UPDATE organizations SET trial_ends_at=${ago(20)} WHERE id=$1`,[workspaceId]);
 assert.strictEqual((await owner.get('api/opportunities')).status,401);
 const locked=await client(server.base).signIn('owner@acme.example.com',NEW_PASSWORD);
 assert.strictEqual(locked.status,403);assert.match(locked.data.error,/locked.*Nothing was deleted/);
 assert.strictEqual((await client(server.base).signIn('owner@acme.example.com','Wrong-password-1!')).status,401);
 assert.strictEqual(+(await sql('SELECT count(*) FROM opportunities WHERE organization_id=$1',[workspaceId]))[0].count,1);
 // other workspaces are not affected
 assert.strictEqual((await customer.get('api/opportunities')).status,200);
});

test('a recorded payment opens the workspace again',async()=>{
 const url=`api/platform/workspaces/${workspaceId}/payments`,until=new Date(Date.now()+30*DAY).toISOString().slice(0,10);
 const good={amountTzs:50000,method:'M-Pesa',reference:'SAMPLE123ABC',paidUntil:until,note:'Sample: first month'};
 for(const bad of [{...good,amountTzs:0},{...good,amountTzs:1.5},{...good,reference:''},{...good,method:undefined},{...good,paidUntil:'2020-01-01'},{...good,paidUntil:'soon'},{...good,paidUntil:undefined}])
  assert.strictEqual((await admin.post(url,bad)).status,400,JSON.stringify(bad));
 assert.strictEqual((await admin.post(url,good)).status,201);
 assert.strictEqual((await admin.post(url,{...good,reference:'sample123abc'})).status,409,'the same receipt twice');
 const list=(await admin.get(url)).data;assert.deepStrictEqual([list.length,list[0].amount_tzs,list[0].reference],[1,50000,'SAMPLE123ABC']);
 const back=client(server.base);assert.strictEqual((await back.signIn('owner@acme.example.com',NEW_PASSWORD)).status,200);
 const w=(await me(back)).workspace;assert.deepStrictEqual([w.state,w.daysLeft>=29],['active',true]);
 assert.strictEqual((await back.post('api/opportunities',{title:'Sample: after paying',organisation:'x',stage:'Reviewing'})).status,201);
 // a trial cannot be extended on a paid plan
 assert.strictEqual((await admin.post(`api/platform/workspaces/${workspaceId}/trial`,{days:7})).status,400);
 owner=back;
 assert.ok(rows((await owner.get('api/audit')).data).some(r=>r.action==='platform.payment'),'the payment is in the customer log');
});

test('a late receipt never shortens access, and a far-away date is refused',async()=>{
 const url=`api/platform/workspaces/${workspaceId}/payments`,day=n=>new Date(Date.now()+n*DAY).toISOString().slice(0,10);
 const before=(await sql('SELECT paid_until FROM organizations WHERE id=$1',[workspaceId]))[0].paid_until;
 assert.strictEqual((await admin.post(url,{amountTzs:1000,method:'Bank',reference:'SAMPLE-LATE',paidUntil:day(2)})).status,201);
 assert.strictEqual(+(await sql('SELECT paid_until FROM organizations WHERE id=$1',[workspaceId]))[0].paid_until,+before);
 assert.strictEqual((await admin.post(url,{amountTzs:1000,method:'Bank',reference:'SAMPLE-FAR',paidUntil:day(365*5)})).status,400);
});

test('a lost temporary password can be replaced, and only for an owner of that workspace',async()=>{
 const url=`api/platform/workspaces/${workspaceId}/reset-owner`;
 assert.strictEqual((await admin.post(url,{ownerEmail:'nobody@acme.example.com'})).status,404);
 assert.strictEqual((await admin.post(url,{ownerEmail:OWNER.email})).status,404,'an owner of another workspace');
 const r=await admin.post(url,{ownerEmail:'owner@acme.example.com'});
 assert.strictEqual(r.status,200);assert.match(r.data.temporaryPassword,/^[A-Za-z2-9]{14}$/);
 assert.strictEqual((await owner.get('api/me')).status,401,'old sessions stop');
 const again=client(server.base);
 assert.strictEqual((await again.signIn('owner@acme.example.com',NEW_PASSWORD)).status,401,'the old password stops');
 assert.strictEqual((await again.signIn('owner@acme.example.com',r.data.temporaryPassword)).status,200);
 assert.strictEqual((await again.get('api/settings')).data.code,'PASSWORD_CHANGE_REQUIRED');
 assert.strictEqual((await again.post('api/me/password',{currentPassword:r.data.temporaryPassword,password:NEW_PASSWORD})).status,200);
 owner=again;
});

test('extending a trial counts from today or from its end, whichever is later',async()=>{
 await sql('UPDATE organizations SET paid_until=NULL,trial_ends_at=now()-interval \'3 days\' WHERE id=$1',[workspaceId]);
 const r=await admin.post(`api/platform/workspaces/${workspaceId}/trial`,{days:14});
 assert.strictEqual(r.status,200);
 const left=(new Date(r.data.trial_ends_at)-Date.now())/DAY;assert.ok(left>13.9&&left<14.1,left);
 assert.strictEqual((await admin.post(`api/platform/workspaces/${workspaceId}/trial`,{days:0})).status,400);
});

test('switching a workspace off deletes its sessions at once, and on again lets people sign in',async()=>{
 const s=client(server.base);await s.signIn('owner@acme.example.com',NEW_PASSWORD);
 assert.ok(+(await sql('SELECT count(*) FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE u.organization_id=$1',[workspaceId]))[0].count>0);
 assert.strictEqual((await admin.post(`api/platform/workspaces/${workspaceId}/suspend`,{})).status,200);
 assert.strictEqual(+(await sql('SELECT count(*) FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE u.organization_id=$1',[workspaceId]))[0].count,0);
 assert.strictEqual((await s.get('api/opportunities')).status,401);
 const off=await client(server.base).signIn('owner@acme.example.com',NEW_PASSWORD);assert.strictEqual(off.status,403);
 assert.strictEqual((await admin.get('api/platform/workspaces')).data.find(w=>w.id===workspaceId).state,'off');
 assert.strictEqual((await admin.post(`api/platform/workspaces/${workspaceId}/reactivate`,{})).status,200);
 assert.strictEqual((await client(server.base).signIn('owner@acme.example.com',NEW_PASSWORD)).status,200);
});

test('pages: platform admins get the Workspaces page and customers do not',async()=>{
 const page=async(who,name)=>{const r=await fetch(server.base+name,{redirect:'manual',headers:{cookie:who.cookie()}});return [r.status,r.headers.get('location')]};
 assert.ok(typeof admin.cookie==='function');
 assert.deepStrictEqual(await page(admin,'index.html'),[302,'platform.html']);
 assert.strictEqual((await page(admin,'platform.html'))[0],200);
 assert.deepStrictEqual(await page(customer,'platform.html'),[302,'index.html']);
 assert.strictEqual((await page(customer,'index.html'))[0],200);
 for(const name of ['privacy.html','terms.html'])assert.strictEqual((await fetch(server.base+name)).status,200,name+' is open to everyone');
 assert.deepStrictEqual(await (await fetch(server.base+'legal-status')).json(),{reviewed:false});
});
