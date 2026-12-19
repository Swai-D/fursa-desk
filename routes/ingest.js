// Settings and the Instagram collection. Keys stay on the server: the page only learns whether they are set.
const {q,one,tx}=require('../db'),{fail,wrap}=require('../http'),{allow}=require('../auth'),audit=require('../audit');
const settings=require('../settings'),runner=require('../ingest/run'),source=require('../ingest/apify'),llm=require('../ingest/llm');
const external=require('./external'),limits=require('../limits'),budget=require('../budget');

module.exports=app=>{
 app.get('/api/settings',allow('data.read'),wrap(async(req,res)=>res.json({...await settings.read(req.org),
  plan:await limits.of(req.org),
  models:Object.entries(llm.MODELS).map(([id,m])=>({id,label:m.label,provider:llm.PROVIDERS[m.provider].name}))})));
 app.put('/api/settings',allow('sources.manage'),wrap(async(req,res)=>{
  await tx(async run=>{const fields=await settings.write(req.org,req.body,run,'owner');await audit(req.user,'update','settings',null,{fields},run)});
  res.json(await settings.read(req.org));
 }));

 // What this workspace has spent, for the Costs card on Settings (AI cost in US dollars, and how many posts were collected).
 app.get('/api/usage',allow('data.read'),wrap(async(req,res)=>{
  const org=req.org,s=await settings.read(org),sources=+(await one('SELECT count(*) AS n FROM sources WHERE organization_id=$1 AND active',[org])).n;
  const [days,models,posts]=await Promise.all([
   q("SELECT (created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date::text AS day,sum(cost_usd)::float AS usd FROM ai_usage WHERE organization_id=$1 AND created_at>=now()-interval '14 days' GROUP BY 1 ORDER BY 1",[org]),
   q("SELECT model,sum(cost_usd)::float AS usd FROM ai_usage WHERE organization_id=$1 AND created_at>=date_trunc('month',now() AT TIME ZONE 'Africa/Dar_es_Salaam') AT TIME ZONE 'Africa/Dar_es_Salaam' GROUP BY 1 ORDER BY 2 DESC",[org]),
   one("SELECT coalesce(sum(new_posts),0)::int AS n FROM ingest_runs WHERE organization_id=$1 AND started_at>=date_trunc('month',now() AT TIME ZONE 'Africa/Dar_es_Salaam') AT TIME ZONE 'Africa/Dar_es_Salaam'",[org])]);
  res.json({todayUsd:await budget.spentToday(org),dailyCapUsd:s.dailyCapUsd,monthUsd:await budget.spentMonth(org),monthlyCapUsd:Number.isFinite(s.monthlyCapUsd)?s.monthlyCapUsd:null,days,models:models.map(m=>({model:llm.MODELS[m.model]?.label||m.model,usd:m.usd})),
   postsThisMonth:posts.n,mostPostsPerDay:s.runsPerDay*sources*s.postsPerSource,runsPerDay:s.runsPerDay});
 }));

 app.get('/api/ingest',allow('data.read'),wrap(async(req,res)=>{
  await runner.tidy(req.org);
  const counts=await one("SELECT count(*) FILTER (WHERE status='new')::int AS waiting,count(*) FILTER (WHERE status='failed')::int AS failed FROM raw_posts WHERE organization_id=$1",[req.org]);
  const s=await settings.read(req.org);
  res.json({canRun:!runner.problem(s),problem:runner.problem(s),externalApi:external.enabled(),
   spentTodayUsd:await runner.spentToday(req.org),...counts,
   runs:await q('SELECT id,started_at,finished_at,status,new_posts,added,message FROM ingest_runs WHERE organization_id=$1 ORDER BY id DESC LIMIT 5',[req.org])});
 }));
 app.post('/api/ingest/run',allow('sources.manage'),wrap(async(req,res)=>{
  const missing=runner.problem(await settings.read(req.org));
  if(missing)fail(400,missing);
  if(!await one('SELECT 1 FROM sources WHERE organization_id=$1 AND active LIMIT 1',[req.org]))fail(400,'Add an Instagram account or hashtag first');
  const retryFailed=req.body.retryFailed===true;
  const started=await runner.start(req.org,async run=>{
   if(retryFailed)await run("UPDATE raw_posts SET status='new',attempts=0 WHERE organization_id=$1 AND status='failed'",[req.org]);
   await audit(req.user,'run','ingestion',null,{retryFailed},run);
  });
  if(started.busy)fail(409,'A run is already going');
  if(started.limit)fail(400,`Today's limit of ${started.limit} runs is reached. You can raise it in Settings.`);
  res.status(202).json({ok:true});
 }));
};
