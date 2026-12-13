// Small helpers shared by the routes: errors and input checks.
const fail=(status,message)=>{const e=new Error(message);e.status=status;throw e};
const wrap=f=>(req,res,next)=>Promise.resolve(f(req,res,next)).catch(next);
const id=value=>{if(!/^[1-9]\d{0,8}$/.test(String(value)))fail(400,'Bad id');return +value};
function text(value,label,{max=200,required=false}={}){
 if(value===undefined||value===null||value===''){if(required)fail(400,label+' is required');return null}
 if(typeof value!=='string')fail(400,label+' must be text');
 const s=value.replace(/\0/g,'').trim();
 if(!s){if(required)fail(400,label+' is required');return null}
 if(s.length>max)fail(400,`${label} must be at most ${max} characters`);
 return s;
}
function date(value,label){
 if(value===undefined||value===null||value==='')return null;
 const ok=typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&value>='1900-01-01'&&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().startsWith(value);
 if(!ok)fail(400,label+' must be a real date (YYYY-MM-DD)');
 return value;
}
// Links are shown to people as clickable, so only web addresses are accepted.
function webUrl(value,label){
 const s=text(value,label,{max:2000});if(!s)return null;
 let u;try{u=new URL(s)}catch{fail(400,label+' must be a full web address starting with http:// or https://')}
 if(!['http:','https:'].includes(u.protocol))fail(400,label+' must start with http:// or https://');
 return u.href;
}
const flag=(value,label)=>{if(typeof value!=='boolean')fail(400,label+' must be true or false');return value};
module.exports={fail,wrap,id,text,date,webUrl,flag};
