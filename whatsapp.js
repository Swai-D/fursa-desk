// WhatsApp through Meta's Cloud API. Only approved message templates are used, so a message can reach a person at any time.
// The token stays on the server. Without a token and a phone number id nothing is sent.
// Nothing here ever puts a phone number into an error or a log line.
const crypto=require('node:crypto');
const {fail}=require('./http');
const secrets=require('./secrets');
const ready=()=>!!(secrets.get('WHATSAPP_TOKEN')&&secrets.get('WHATSAPP_PHONE_ID'));
const base=()=>(process.env.WHATSAPP_API_URL||'https://graph.facebook.com/v21.0').replace(/\/+$/,'');
const names={alert:()=>process.env.WHATSAPP_TEMPLATE_ALERT||'fursa_alert',code:()=>process.env.WHATSAPP_TEMPLATE_CODE||'fursa_code'};
const lang=()=>process.env.WHATSAPP_LANG||'en';
// the most WhatsApp messages the whole app sends in 24 hours (they are charged per message)
const dailyMax=()=>{const v=Number(process.env.PLATFORM_WHATSAPP_DAILY_MAX);return v>=0&&process.env.PLATFORM_WHATSAPP_DAILY_MAX!==undefined&&process.env.PLATFORM_WHATSAPP_DAILY_MAX!==''?v:300};

// "+255 712 345 678" -> "255712345678". The country code is required: a number without it could reach a stranger.
function normalise(input){
 const raw=String(input??'').trim();
 if(!/^\+[\d\s().-]{8,24}$/.test(raw))fail(400,'Write the number with the country code, for example +255 712 345 678');
 const digits=raw.replace(/\D/g,'');
 if(!/^[1-9]\d{7,14}$/.test(digits))fail(400,'That does not look like a phone number. Write it with the country code, for example +255 712 345 678');
 return digits;
}
// a short number shows less of itself
const mask=d=>!d?null:d.length>=11?'+'+d.slice(0,3)+'••••'+d.slice(-3):'+••••'+d.slice(-2);
const fingerprint=d=>crypto.createHash('sha256').update(`${d}:${process.env.JWT_SECRET}`).digest('hex');

async function post(to,template){
 const res=await fetch(`${base()}/${encodeURIComponent(secrets.get('WHATSAPP_PHONE_ID'))}/messages`,{method:'POST',signal:AbortSignal.timeout(15000),
  headers:{authorization:'Bearer '+secrets.get('WHATSAPP_TOKEN'),'content-type':'application/json'},
  body:JSON.stringify({messaging_product:'whatsapp',to,type:'template',template:{...template,language:{code:lang()}}})});
 if(!res.ok)throw new Error(`WhatsApp answered ${res.status}`); // the answer is not copied: it can repeat the number
}
// a send that got no answer in time may still have been delivered: it is not counted as a failure
const timedOut=e=>e?.name==='TimeoutError'||e?.name==='AbortError';
const text=v=>({type:'text',text:v});
// {{1}} name, {{2}} what is new (one line), {{3}} link
const sendAlert=(to,{name,summary,link})=>post(to,{name:names.alert(),components:[{type:'body',parameters:[text(name),text(summary),text(link)]}]});
// an authentication template: the code in the text and on its copy-code button
const sendCode=(to,code)=>post(to,{name:names.code(),components:[{type:'body',parameters:[text(code)]},{type:'button',sub_type:'url',index:'0',parameters:[text(code)]}]});

// Template variables may not hold line breaks, tabs or long runs of spaces.
// Titles come from other people's posts: no links, no hidden direction or format characters, cut by whole characters.
const oneLine=(s,max)=>{
 const t=String(s??'').replace(/https?:\/\/\S+|www\.\S+/gi,'[link]').replace(/[\p{Cc}\p{Cf}\s]+/gu,' ').trim();
 const chars=Array.from(t);return chars.length>max?chars.slice(0,max-1).join('').trimEnd()+'…':t;
};
function summary(items){
 const titles=(list,show=3)=>list.slice(0,show).map(i=>`"${oneLine(i.title,50)}"${i.fit_score!=null&&i.kind==='fit'?` (fit ${i.fit_score})`:''}`).join(', ')+(list.length>show?` and ${list.length-show} more`:'');
 const g=k=>items.filter(i=>i.kind===k);
 return [g('fit').length&&`New: ${titles(g('fit'))}`,g('d1').length&&`Deadline tomorrow or today: ${titles(g('d1'))}`,g('d7').length&&`Deadline within 7 days: ${titles(g('d7'))}`].filter(Boolean).join(' | ');
}

// Counting every message BEFORE it is sent, so no two senders can pass the same limit.
// The caller holds advisory lock (6,1). A code may use only three quarters of what is left, so codes cannot use up the alerts.
const roomFor=(kind,cap)=>kind==='code'?Math.ceil(cap*0.75):cap;
async function claim(run,{org,userId,kind,cap=Infinity,numberHash=null}){
 const n=async sql=>+((await run(sql,[org]))[0].n);
 const mine=await n("SELECT count(*) AS n FROM message_log WHERE organization_id=$1 AND created_at>=now()-interval '24 hours'");
 const all=+((await run("SELECT count(*) AS n FROM message_log /* global: the WhatsApp total counts every workspace together */ WHERE created_at>=now()-interval '24 hours'"))[0].n);
 if(mine>=roomFor(kind,cap)||all>=roomFor(kind,dailyMax()))return null;
 const [row]=await run("INSERT INTO message_log(organization_id,user_id,channel,kind,number_hash) VALUES($1,$2,'whatsapp',$3,$4) RETURNING id",[org,userId,kind,numberHash]);
 return row.id;
}
module.exports={ready,normalise,mask,fingerprint,timedOut,sendAlert,sendCode,summary,oneLine,dailyMax,claim};
