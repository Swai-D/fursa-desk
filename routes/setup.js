// Guided setup of the profile. Only an owner changes it; the answers belong to the workspace.
const {q}=require('../db'),{wrap}=require('../http'),{allow}=require('../auth'),audit=require('../audit');
const {tx}=require('../db'),settings=require('../settings'),setup=require('../setup');

const row=async(org,run)=>((await (run||q)("SELECT value FROM settings WHERE organization_id=$1 AND key='setup'",[org]))[0]||{}).value||{};
// Is the guided setup still worth showing? Not when it was done or put away, or when the profile is already written.
async function needed(org){
 const [saved,s]=[await row(org),await settings.read(org)];
 return !saved.answers&&!saved.dismissed&&s.profile.trim().length<150;
}
const keep=(run,org,value)=>run("INSERT INTO settings(organization_id,key,value) VALUES($1,'setup',$2) ON CONFLICT(organization_id,key) DO UPDATE SET value=settings.value||excluded.value",[org,JSON.stringify(value)]);

module.exports=app=>{
 app.get('/api/setup',allow('data.read'),wrap(async(req,res)=>{
  const saved=await row(req.org);
  res.json({answers:saved.answers||null,dismissed:!!saved.dismissed,needed:await needed(req.org),options:setup.OPTIONS});
 }));
 app.put('/api/setup',allow('sources.manage'),wrap(async(req,res)=>{
  const answers=setup.check(req.body),profile=setup.compose(answers);
  await tx(async run=>{
   await keep(run,req.org,{answers,dismissed:false});
   await settings.write(req.org,{profile},run); // the same rules as the Settings page
   await audit(req.user,'update','setup',null,{fields:['profile']},run);
  });
  res.json({profile});
 }));
 // "Not now": the reminder goes away; the setup stays available in Settings
 app.post('/api/setup/dismiss',allow('sources.manage'),wrap(async(req,res)=>{
  await tx(async run=>{await keep(run,req.org,{dismissed:true});await audit(req.user,'update','setup',null,{dismissed:true},run)});
  res.json({ok:true});
 }));
};
module.exports.needed=needed;
