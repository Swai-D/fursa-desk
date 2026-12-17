// Every paid Claude call sets its worst-case price aside first, so calls running at the same time
// cannot pass the daily limit together. Afterwards the real price replaces it.
const {q,one,tx}=require('./db');
// days are counted in the founder's time zone
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Dar_es_Salaam'}).format(new Date());
// ranges on created_at, so the index is used
const TZ="'Africa/Dar_es_Salaam'",DAY="created_at>=($1::date)::timestamp AT TIME ZONE "+TZ+" AND created_at<(($1::date)+1)::timestamp AT TIME ZONE "+TZ;
const SPENT=`SELECT coalesce(sum(cost_usd),0) AS usd FROM ai_usage WHERE organization_id=$2 AND ${DAY}`;
const spentToday=async org=>+(await one(SPENT,[today(),org])).usd;
const MONTH=`created_at>=date_trunc('month',now() AT TIME ZONE ${TZ}) AT TIME ZONE ${TZ} AND created_at<(date_trunc('month',now() AT TIME ZONE ${TZ})+interval '1 month') AT TIME ZONE ${TZ}`;
const SPENT_MONTH=`SELECT coalesce(sum(cost_usd),0) AS usd FROM ai_usage WHERE organization_id=$1 AND ${MONTH}`;
const SPENT_ALL=`SELECT coalesce(sum(cost_usd),0) AS usd FROM ai_usage /* global: the total limit counts every workspace together */ WHERE ${DAY}`;
const spentMonth=async org=>+(await one(SPENT_MONTH,[org])).usd;
const spentAll=async()=>+(await one(SPENT_ALL,[today()])).usd;
const usd=n=>'US$ '+(Math.round(n*100)/100).toFixed(2);
// Which limit stops a call of this price: 'day', 'month' or 'all', or null when there is room. Checked in this order:
// the workspace's day, its month, then everyone together.
async function blocked(org,{estimate,cap,monthlyCap=Infinity},run=q){
 const first=async(sql,args)=>+(((await run(sql,args))[0]||{}).usd||0);
 if(await first(SPENT,[today(),org])+estimate>cap)return 'day';
 if(monthlyCap<Infinity&&await first(SPENT_MONTH,[org])+estimate>monthlyCap)return 'month';
 // the first workspace (no plan limits) is Odessa Lab's own and is not held back by customers using up the total
 if(Object.keys((await run('SELECT limits FROM organizations WHERE id=$1',[org]))[0]?.limits||{}).length
  &&await first(SPENT_ALL,[today()])+estimate>require('./limits').ceiling())return 'all';
 return null;
}
// the same, as a sentence for a person
const say=(why,monthlyCap)=>({
 day:'Daily cost limit reached. Waiting posts are read tomorrow.',
 month:`This month's AI limit of ${usd(monthlyCap)} is reached. It starts again on the 1st.`,
 all:'Fursa Desk has reached its total AI limit for today. Try again tomorrow.'}[why]||null);

// Counts the tries that timed out. Anthropic may still bill them.
function watch(){
 const w={lost:0,fetch:async(...args)=>{try{return await fetch(...args)}catch(e){if(e.name==='AbortError')w.lost++;throw e}}};
 return w;
}
// Returns null when the limit does not leave room.
async function reserve({org,model,estimate,cap,monthlyCap=Infinity,rawPostId=null}){
 const rowId=await tx(async run=>{
  await run('SELECT pg_advisory_xact_lock(4,0)'); // one price at a time, because the total limit covers every workspace
  if(await blocked(org,{estimate,cap,monthlyCap},run))return null;
  return (await run('INSERT INTO ai_usage(organization_id,raw_post_id,model,input_tokens,output_tokens,cost_usd) VALUES($1,$2,$3,0,0,$4) RETURNING id',[org,rawPostId,model,estimate]))[0].id;
 });
 if(!rowId)return null;
 let open=true;
 return {
  // the reply arrived, or (with more than one try lost) the worst case is kept
  async settle(input,output,usd){open=false;await q('UPDATE ai_usage SET input_tokens=$3,output_tokens=$4,cost_usd=$5 WHERE id=$1 AND organization_id=$2',[rowId,org,input,output,usd])},
  // no answer: keep the price of the tries that timed out, if any; does nothing after settle
  async cancel(lostUsd=0){
   if(!open)return;
   if(lostUsd)return this.settle(0,0,lostUsd);
   open=false;await q('DELETE FROM ai_usage WHERE id=$1 AND organization_id=$2',[rowId,org]);
  }};
}
module.exports={today,spentToday,spentMonth,spentAll,blocked,say,reserve,watch};
