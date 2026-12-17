// The guided setup: answers become the profile the AI reads. Only an owner changes it; each workspace has its own.
const test=require('node:test'),assert=require('node:assert');
const {startServer,client,sql,OWNER}=require('./helpers');

let server,owner;
const GOOD={applicant:'Founder, Tanzanian citizen, 27',organisation:'Sample: Kijani Labs',about:'We build a mobile tool that helps smallholder farmers sell crops to buyers without middlemen.',
 location:'Dar es Salaam, Tanzania',started:'2024',registration:'registered',registrationNote:'BRELA 2024, has a TIN',stage:'first customers',traction:'120 farmers, 3 buyers, team of 3',
 wants:['grants','competitions'],sectors:'agriculture, fintech',amount:'USD 5,000 to 50,000',regions:['Tanzania','Africa'],avoid:'Only for students'};
test.before(async()=>{server=await startServer();owner=client(server.base);await owner.signIn(OWNER.email,OWNER.password)});
test.after(()=>server?.stop());

test('a new workspace is asked to do the setup, and the options come from the server',async()=>{
 const r=(await owner.get('api/setup')).data;
 assert.deepStrictEqual([r.answers,r.dismissed,r.needed],[null,false,true]);
 assert.ok(r.options.wants.some(([k])=>k==='grants')&&r.options.regions.length===4);
 assert.strictEqual((await owner.get('api/onboarding')).data.setupNeeded,true);
});

test('bad answers are refused with a clear reason, and nothing is saved',async()=>{
 const bad=[[{},/required/],[{...GOOD,about:'too short'},/at least 40/],[{...GOOD,wants:[]},/choose at least one/],[{...GOOD,regions:['Mars']},/choose from the list/],
  [{...GOOD,registration:'maybe'},/choose from the list/],[{...GOOD,stage:undefined},/choose from the list/],[{...GOOD,avoid:'x'.repeat(501)},/at most 500/],
  [{...GOOD,organisation:42},/must be text/],[[],/object/]];
 for(const [body,why] of bad){const r=await owner.call('PUT','api/setup',body);assert.strictEqual(r.status,400,JSON.stringify(body).slice(0,60));assert.match(r.data.error,why)}
 assert.strictEqual((await sql("SELECT count(*)::int AS n FROM settings WHERE key='setup'"))[0].n,0);
});

test('the answers are written into the profile by the server, kept, and audited',async()=>{
 const r=await owner.call('PUT','api/setup',{...GOOD,profile:'I try to write the profile myself',extra:1});
 assert.strictEqual(r.status,200);
 for(const line of ['Applicant: Founder, Tanzanian citizen, 27','Organisation: Sample: Kijani Labs. We build','Registration: Registered, BRELA 2024, has a TIN','Stage: First customers',
  'Looking for: grants, competitions and challenges','Can apply in: Tanzania, All of Africa','Not interested in, or cannot apply to: Only for students'])assert.ok(r.data.profile.includes(line),line);
 assert.ok(!r.data.profile.includes('myself'));
 assert.strictEqual((await owner.get('api/settings')).data.profile,r.data.profile);
 const again=(await owner.get('api/setup')).data;
 assert.deepStrictEqual([again.needed,again.answers.organisation,again.answers.wants,'profile' in again.answers],[false,'Sample: Kijani Labs',['grants','competitions'],false]);
 assert.strictEqual((await owner.get('api/onboarding')).data.steps.find(s=>s.key==='profile').done,true,'the checklist sees the real profile');
 const log=(await owner.get('api/audit')).data;
 assert.ok((Array.isArray(log)?log:log.items).some(x=>x.entity==='setup'&&x.action==='update'));
 // saved again with fewer answers: blank optional answers drop out of the profile
 const slim=await owner.call('PUT','api/setup',{...GOOD,avoid:'',amount:'',traction:''});
 assert.ok(!slim.data.profile.includes('Not interested')&&!slim.data.profile.includes('Traction'));
});

test('"Not now" puts the reminder away without touching the profile; people below owner cannot use it',async()=>{
 const made=await owner.post('api/users',{name:'Sample Member',email:'member@setup.example.com',role:'member',password:'Temporary-7781!'});assert.strictEqual(made.status,201);
 await sql("UPDATE users SET must_change_password=FALSE WHERE email='member@setup.example.com'");
 const member=client(server.base);await member.signIn('member@setup.example.com','Temporary-7781!');
 assert.strictEqual((await member.call('PUT','api/setup',GOOD)).status,403);
 assert.strictEqual((await member.post('api/setup/dismiss',{})).status,403);
 assert.strictEqual((await member.get('api/setup')).status,200,'anyone can read what the profile says');
 await sql("DELETE FROM settings WHERE key='setup'");await sql("UPDATE settings SET value=value-'profile' WHERE key='ingest'");
 assert.strictEqual((await owner.get('api/setup')).data.needed,true);
 assert.strictEqual((await owner.post('api/setup/dismiss',{})).status,200);
 const r=(await owner.get('api/setup')).data;assert.deepStrictEqual([r.needed,r.dismissed,r.answers],[false,true,null]);
 assert.strictEqual((await owner.call('PUT','api/setup',GOOD)).status,200,'it can still be done later');
 assert.strictEqual((await owner.get('api/setup')).data.dismissed,false);
});
