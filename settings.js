// The few things the owner can change on the Settings page.
const {q,one}=require('./db'),{fail,text}=require('./http'),{MODELS}=require('./ingest/analyse');
const DEFAULTS={
 profile:'Odessa Lab Technologies: a software company in Tanzania.',
 model:'claude-haiku-5-5',
 draftModel:'claude-sonnet-5-5', // writing needs a stronger model than sorting posts
 dailyCapUsd:1,
 intervalHours:24,    // 0 turns the automatic run off
 runsPerDay:4,        // limits what Apify can charge
 postsPerSource:10,
 maxAgeDays:14};
const number=(label,min,max,whole=true)=>v=>{if(typeof v!=='number'||!(v>=min&&v<=max)||(whole&&!Number.isInteger(v)))fail(400,`${label} must be a ${whole?'whole ':''}number from ${min} to ${max}`);return v};
function known(v){if(!Object.hasOwn(MODELS,v))fail(400,'Choose a model from the list');return v}
const RULES={
 profile:v=>text(v,'Profile',{max:5000,required:true}),
 model:known,
 draftModel:known,
 dailyCapUsd:number('Daily limit',0,100,false),
 intervalHours:number('Hours between runs',0,720),
 runsPerDay:number('Runs per day',1,24),
 postsPerSource:number('Posts per source',1,50),
 maxAgeDays:number('Days to look back',1,90)};
async function read(){
 const row=await one("SELECT value FROM settings WHERE key='ingest'");
 return {...DEFAULTS,...row?.value};
}
async function write(body,run=q){
 const changes=Object.fromEntries(Object.keys(RULES).filter(k=>body[k]!==undefined).map(k=>[k,RULES[k](body[k])]));
 if(!Object.keys(changes).length)fail(400,'Nothing to change');
 await run("INSERT INTO settings(key,value) VALUES('ingest',$1) ON CONFLICT(key) DO UPDATE SET value=settings.value||excluded.value",[JSON.stringify(changes)]);
 return Object.keys(changes);
}
module.exports={read,write,DEFAULTS};
