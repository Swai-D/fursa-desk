// The getting-started checklist and the first-sign-in welcome. What is done is read from the real data,
// so nobody ticks anything by hand and the list cannot be wrong.
const {q,one}=require('../db'),{wrap}=require('../http'),{allow}=require('../auth');
const settings=require('../settings'),runner=require('../ingest/run'),setup=require('./setup');

const PLACEHOLDER=/\[[^\]\n]{1,80}\]/; // "[fill in]" left over from the template
const count=async(sql,org)=>(await one(sql,[org])).n;

async function steps(org){
 const s=await settings.read(org);
 const [sources,docs,runs,pipeline]=await Promise.all([
  count("SELECT count(*)::int AS n FROM sources WHERE organization_id=$1",org),count("SELECT count(*)::int AS n FROM documents WHERE organization_id=$1",org),
  count("SELECT count(*)::int AS n FROM ingest_runs WHERE organization_id=$1 AND finished_at IS NOT NULL",org),
  count("SELECT count(*)::int AS n FROM opportunities WHERE organization_id=$1 AND stage NOT IN ('Inbox','Dismissed')",org)]);
 const profile=s.profile.trim();
 return [
  {key:'profile',title:'Write your profile',hint:'The AI judges fit from it. A short or vague profile gives vague scores.',href:'settings.html#profile',
   done:profile!==settings.DEFAULTS.profile&&profile.length>=150&&!PLACEHOLDER.test(profile),owner:true},
  {key:'keys',title:'Add the server keys',hint:'APIFY_TOKEN and the key of the AI model you chose (Settings). They are set in Railway, never on this page.',href:'settings.html',
   done:!runner.problem(s),owner:true},
  {key:'source',title:'Add an Instagram account or hashtag to watch',hint:'Start with two or three accounts that announce grants and competitions.',href:'settings.html#sources',done:sources>0,owner:true},
  {key:'documents',title:'Upload your documents',hint:'Company profile, pitch deck, registration papers. Draft writing can use them.',href:'docs.html',done:docs>0},
  {key:'run',title:'Collect posts once',hint:'Press Run now in Settings and check what lands in the Inbox.',href:'settings.html#run',done:runs>0,owner:true},
  {key:'approve',title:'Move your first opportunity into the pipeline',hint:'Open the Inbox and press Add to pipeline.',href:'inbox.html',done:pipeline>0}];
}

module.exports=app=>{
 app.get('/api/onboarding',allow('data.read'),wrap(async(req,res)=>{
  const list=await steps(req.org);
  res.json({steps:list,setupNeeded:await setup.needed(req.org),hidden:(await one('SELECT onboarding_hidden AS h FROM users WHERE id=$1 AND organization_id=$2',[req.user.id,req.org])).h});
 }));
 // personal: which emails this person gets
 app.get('/api/me/alerts',wrap(async(req,res)=>{
  const u=await one('SELECT alerts_fit AS fit,alerts_deadlines AS deadlines FROM users WHERE id=$1 AND organization_id=$2',[req.user.id,req.org]);
  res.json({...u,emailOn:require('../mail').ready()});
 }));
 app.put('/api/me/alerts',wrap(async(req,res)=>{
  const {fit,deadlines}=req.body||{};
  if(typeof fit!=='boolean'||typeof deadlines!=='boolean')return res.status(400).json({error:'fit and deadlines must each be true or false'});
  await q('UPDATE users SET alerts_fit=$3,alerts_deadlines=$4 WHERE id=$1 AND organization_id=$2',[req.user.id,req.org,fit,deadlines]);
  res.json({fit,deadlines});
 }));
 // personal: what this person has seen, and whether they hid the checklist
 app.post('/api/me/guide',wrap(async(req,res)=>{
  const {welcomeSeen,hidden}=req.body||{};
  if(welcomeSeen===undefined&&hidden===undefined)return res.status(400).json({error:'Send welcomeSeen or hidden'});
  if(welcomeSeen!==undefined&&welcomeSeen!==true||hidden!==undefined&&typeof hidden!=='boolean')return res.status(400).json({error:'welcomeSeen must be true and hidden must be true or false'});
  await q('UPDATE users SET seen_welcome=seen_welcome OR $2,onboarding_hidden=COALESCE($3,onboarding_hidden) WHERE id=$1 AND organization_id=$4',[req.user.id,welcomeSeen===true,hidden??null,req.org]);
  res.json({ok:true});
 }));
};
