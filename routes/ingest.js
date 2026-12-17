// Settings and the Instagram collection. Keys stay on the server: the page only learns whether they are set.
const {q,one,tx}=require('../db'),{fail,wrap}=require('../http'),{allow}=require('../auth'),audit=require('../audit');
const settings=require('../settings'),runner=require('../ingest/run'),source=require('../ingest/apify'),llm=require('../ingest/llm');
const external=require('./external'),limits=require('../limits');

module.exports=app=>{
 app.get('/api/settings',allow('data.read'),wrap(async(req,res)=>res.json({...await settings.read(req.org),
  plan:await limits.of(req.org),
  models:Object.entries(llm.MODELS).map(([id,m])=>({id,label:m.label,provider:llm.PROVIDERS[m.provider].name}))})));
 app.put('/api/settings',allow('sources.manage'),wrap(async(req,res)=>{
  await tx(async run=>{const fields=await settings.write(req.org,req.body,run);await audit(req.user,'update','settings',null,{fields},run)});
  res.json(await settings.read(req.org));
 }));

 app.get('/api/ingest',allow('data.read'),wrap(async(req,res)=>{
  await runner.tidy(req.org);
  const counts=await one("SELECT count(*) FILTER (WHERE status='new')::int AS waiting,count(*) FILTER (WHERE status='failed')::int AS failed FROM raw_posts WHERE organization_id=$1",[req.org]);
  const s=await settings.read(req.org);
  res.json({apify:source.ready(),anthropic:llm.keySet('anthropic'),google:llm.keySet('google'),canRead:!runner.problem(s),externalApi:external.enabled(),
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
