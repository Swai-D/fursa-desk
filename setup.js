// The guided setup: a few questions that become the profile the AI judges fit from.
// The answers are kept (so they can be edited later) and the profile is written from them here, never by the browser.
const {fail,text}=require('./http');
const WANTS=[['grants','Grants'],['competitions','Competitions and challenges'],['accelerators','Accelerators and incubators'],['fellowships','Fellowships'],['awards','Awards'],['loans','Loans and investment']];
const REGIONS=[['Tanzania','Tanzania'],['East Africa','East Africa'],['Africa','All of Africa'],['Global','Anywhere in the world']];
const REGISTRATION=[['not registered','Not registered yet'],['in progress','Registration in progress'],['registered','Registered']];
const STAGES=[['idea','Idea'],['prototype','Prototype'],['first customers','First customers'],['revenue','Earning revenue'],['scaling','Growing fast']];
const OPTIONS={wants:WANTS,regions:REGIONS,registration:REGISTRATION,stages:STAGES};
const pick=(value,list,label,{min=0}={})=>{
 if(value===undefined||value===null)value=[];
 if(!Array.isArray(value)||value.some(v=>!list.some(([k])=>k===v)))fail(400,`${label}: choose from the list`);
 const out=[...new Set(value)];
 if(out.length<min)fail(400,`${label}: choose at least one`);
 return out;
};
const one=(value,list,label)=>{if(!list.some(([k])=>k===value))fail(400,label+': choose from the list');return value};
function check(b){
 if(!b||typeof b!=='object'||Array.isArray(b))fail(400,'Send the answers as an object');
 const t=(k,label,max,required=false)=>text(b[k],label,{max,required})||'';
 const a={
  applicant:t('applicant','Who is applying',200,true),organisation:t('organisation','Organisation',120,true),about:t('about','What you do',600,true),
  location:t('location','Where you are based',120,true),started:t('started','Started',40),
  registration:one(b.registration,REGISTRATION,'Registration'),registrationNote:t('registrationNote','Registration details',150),
  stage:one(b.stage,STAGES,'Stage'),traction:t('traction','Traction',600),
  wants:pick(b.wants,WANTS,'What you want',{min:1}),sectors:t('sectors','Sectors',200),amount:t('amount','Useful size',120),
  regions:pick(b.regions,REGIONS,'Where you can apply',{min:1}),avoid:t('avoid','What to leave out',500)};
 if(a.about.length<40)fail(400,'What you do must be at least 40 characters, so the AI has something to judge');
 return a;
}
const label=(list,v)=>list.find(([k])=>k===v)[1];
function compose(a){
 const lines=[
  ['Applicant',a.applicant],['Organisation',`${a.organisation}. ${a.about}`],['Based in',a.location],['Started',a.started],
  ['Registration',[label(REGISTRATION,a.registration),a.registrationNote].filter(Boolean).join(', ')],['Stage',label(STAGES,a.stage)],['Traction',a.traction],
  ['Looking for',a.wants.map(v=>label(WANTS,v).toLowerCase()).join(', ')],['Sectors',a.sectors],['Useful size of funding',a.amount],
  ['Can apply in',a.regions.map(v=>label(REGIONS,v)).join(', ')],['Not interested in, or cannot apply to',a.avoid]];
 return lines.filter(([,v])=>v).map(([k,v])=>`${k}: ${v}`).join('\n');
}
module.exports={OPTIONS,check,compose};
