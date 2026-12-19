// The few things the owner can change on the Settings page.
const {q,one}=require('./db'),limits=require('./limits'),{fail,text}=require('./http'),{MODELS}=require('./ingest/llm');
const DEFAULTS={
 profile:'Odessa Lab Technologies: a software company in Tanzania.',
 model:'claude-haiku-5-5',
 draftModel:'claude-sonnet-5-5', // writing needs a stronger model than sorting posts
 // used only when the first model fails (no key, no credit, not answering). Empty means no backup.
 backupModel:'',
 backupDraftModel:'',
 dailyCapUsd:1,
 intervalHours:24,    // 0 turns the automatic run off
 runsPerDay:4,        // limits what Apify can charge
 postsPerSource:10,
 maxAgeDays:14,
 alertMinFit:70};       // a new Inbox item with at least this fit score is announced by email
const number=(label,min,max,whole=true)=>v=>{if(typeof v!=='number'||!(v>=min&&v<=max)||(whole&&!Number.isInteger(v)))fail(400,`${label} must be a ${whole?'whole ':''}number from ${min} to ${max}`);return v};
function known(v){if(!Object.hasOwn(MODELS,v))fail(400,'Choose a model from the list');return v}
function optional(v){return v===''?v:known(v)}
const RULES={
 profile:v=>text(v,'Profile',{max:5000,required:true}),
 model:known,
 draftModel:known,
 backupModel:optional,
 backupDraftModel:optional,
 dailyCapUsd:number('Daily limit',0,100,false),
 intervalHours:number('Hours between runs',0,720),
 runsPerDay:number('Runs per day',1,24),
 postsPerSource:number('Posts per source',1,50),
 maxAgeDays:number('Days to look back',1,90),
 alertMinFit:number('Fit score for an alert',0,100)};
async function read(org){
 if(!Number.isInteger(org))throw new Error('Settings are read for one workspace.'); // a missing workspace must fail, not return defaults
 const row=await one("SELECT value FROM settings WHERE organization_id=$1 AND key='ingest'",[org]);
 // what the plan allows always wins over what the owner chose
 return limits.clamp({...DEFAULTS,...row?.value},await limits.of(org));
}
// Two scopes. The owner of a workspace writes about the company and the alerts. Only Odessa Lab (platform page) writes the technical settings.
const OWNER=['profile','alertMinFit'],TECH=['model','draftModel','backupModel','backupDraftModel','dailyCapUsd','intervalHours','runsPerDay','postsPerSource','maxAgeDays'];
const SCOPES={owner:OWNER,platform:TECH};
async function write(org,body,run=q,scope='owner'){
 const allowed=SCOPES[scope]||fail(500,'Unknown settings scope');
 const strange=Object.keys(body||{}).filter(k=>!allowed.includes(k));
 if(strange.length)fail(400,scope==='owner'&&strange.every(k=>TECH.includes(k))?'Only Odessa Lab can change that setting. Ask them.':`Cannot change: ${strange.join(', ')}`);
 const plan=await limits.of(org),over=[['runsPerDay','runsPerDay','runs a day'],['postsPerSource','postsPerSource','posts per source'],['dailyCapUsd','dailyUsd','US$ a day']]
  .find(([k,l])=>body[k]!==undefined&&plan[l]!==undefined&&body[k]>plan[l]);
 if(over)fail(400,`The plan allows at most ${plan[over[1]]} ${over[2]}. Raise the limit first.`);
 const changes=Object.fromEntries(allowed.filter(k=>body[k]!==undefined).map(k=>[k,RULES[k](body[k])]));
 if(!Object.keys(changes).length)fail(400,'Nothing to change');
 await run("INSERT INTO settings(organization_id,key,value) VALUES($1,'ingest',$2) ON CONFLICT(organization_id,key) DO UPDATE SET value=settings.value||excluded.value",[org,JSON.stringify(changes)]);
 return Object.keys(changes);
}
module.exports={read,write,DEFAULTS,OWNER,TECH};
