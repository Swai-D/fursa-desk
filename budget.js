// Every paid Claude call sets its worst-case price aside first, so calls running at the same time
// cannot pass the daily limit together. Afterwards the real price replaces it.
const {q,one,tx}=require('./db');
// days are counted in the founder's time zone
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Dar_es_Salaam'}).format(new Date());
const SPENT="SELECT coalesce(sum(cost_usd),0) AS usd FROM ai_usage WHERE organization_id=$2 AND (created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date=$1";
const spentToday=async org=>+(await one(SPENT,[today(),org])).usd;

// Counts the tries that timed out. Anthropic may still bill them.
function watch(){
 const w={lost:0,fetch:async(...args)=>{try{return await fetch(...args)}catch(e){if(e.name==='AbortError')w.lost++;throw e}}};
 return w;
}
// Returns null when the limit does not leave room.
async function reserve({org,model,estimate,cap,rawPostId=null}){
 const rowId=await tx(async run=>{
  await run('SELECT pg_advisory_xact_lock(4,$1)',[org]); // one workspace at a time; others do not wait
  if(+(await run(SPENT,[today(),org]))[0].usd+estimate>cap)return null;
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
module.exports={today,spentToday,reserve,watch};
