// What a workspace may use. Only Odessa Lab sets these (routes/platform.js); an owner can only go lower in Settings.
// A missing key means no limit from the platform. The first workspace has none.
const {one}=require('./db'),{fail}=require('./http');
// the starting plan of a new customer workspace (checked against real Apify and AI prices before real use)
const PLAN={maxSources:5,runsPerDay:2,postsPerSource:10,dailyUsd:0.5,monthlyUsd:8,draftsAtOnce:1,whatsappPerDay:20};
const RANGE={maxSources:[1,50,true],runsPerDay:[1,24,true],postsPerSource:[1,50,true],dailyUsd:[0.05,100,false],monthlyUsd:[0.05,2000,false],draftsAtOnce:[1,5,true],whatsappPerDay:[0,500,true]};
const LABEL={maxSources:'Sources',runsPerDay:'Runs per day',postsPerSource:'Posts per source',dailyUsd:'AI limit per day',monthlyUsd:'AI limit per month',draftsAtOnce:'Drafts at once',whatsappPerDay:'WhatsApp messages per day'};
// the most all workspaces together may spend on AI in one day; set on the server by Odessa Lab
const ceiling=()=>{const v=Number(process.env.PLATFORM_DAILY_CAP_USD);return v>0?v:5};

function clean(body){
 const out={},unset=[];
 for(const [k,[min,max,whole]] of Object.entries(RANGE)){
  if(body[k]===undefined)continue;
  const v=body[k];
  if(v===null){unset.push(k);continue} // empty field: no limit from Odessa Lab any more
  if(typeof v!=='number'||!(v>=min&&v<=max)||(whole&&!Number.isInteger(v)))fail(400,`${LABEL[k]} must be a ${whole?'whole ':''}number from ${min} to ${max}`);
  out[k]=v;
 }
 if(!Object.keys(out).length&&!unset.length)fail(400,'Nothing to change');
 return {set:out,unset};
}
const of=async org=>(await one('SELECT limits FROM organizations WHERE id=$1',[org]))?.limits||{};
// Settings an owner chose, held down to what the plan allows.
const num=(x,fallback)=>typeof x==='number'&&Number.isFinite(x)?x:fallback; // a broken stored value never means "no limit"
const clamp=(s,l)=>({...s,
 runsPerDay:Math.min(num(s.runsPerDay,PLAN.runsPerDay),l.runsPerDay??Infinity),postsPerSource:Math.min(num(s.postsPerSource,PLAN.postsPerSource),l.postsPerSource??Infinity),
 dailyCapUsd:Math.min(num(s.dailyCapUsd,PLAN.dailyUsd),l.dailyUsd??Infinity),monthlyCapUsd:l.monthlyUsd??Infinity});
module.exports={PLAN,RANGE,LABEL,clean,of,clamp,ceiling};
