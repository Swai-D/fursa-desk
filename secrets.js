// The keys and sender settings of the whole app (Apify, Anthropic, Gemini, Resend, WhatsApp).
// Odessa Lab types them on the platform page. They are saved encrypted with ENCRYPTION_KEY and never sent back to any browser.
// A value from the page wins; a server variable (Railway) is the fallback. get() is synchronous, from a copy in memory
// that is loaded at start, after every change, and once a minute (so a second copy of the app catches up).
const crypto=require('crypto'),{q}=require('./db');
const NAMES={
 APIFY_TOKEN:{label:'Apify token',use:'Collecting Instagram posts',secret:true},
 ANTHROPIC_API_KEY:{label:'Anthropic API key (Claude)',use:'Reading posts and writing drafts with Claude',secret:true},
 GEMINI_API_KEY:{label:'Gemini API key (Google)',use:'Reading posts and writing drafts with Gemini',secret:true},
 RESEND_API_KEY:{label:'Resend API key',use:'Email alerts',secret:true},
 EMAIL_FROM:{label:'Email sender address',use:'Email alerts, for example: Fursa Desk <alerts@your-domain.example>',secret:false},
 WHATSAPP_TOKEN:{label:'WhatsApp access token (Meta)',use:'WhatsApp alerts',secret:true},
 WHATSAPP_PHONE_ID:{label:'WhatsApp phone number ID (Meta)',use:'WhatsApp alerts',secret:false}};
const cache=new Map();
const master=()=>{const k=process.env.ENCRYPTION_KEY||'';return k.length>=32?crypto.createHash('sha256').update(k).digest():null};
const canStore=()=>!!master();
const lock=(name,value)=>{
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',master(),iv);c.setAAD(Buffer.from(name)); // the name is part of the seal: a value cannot be moved to another key
 const ct=Buffer.concat([c.update(value,'utf8'),c.final()]);
 return ['v1',iv.toString('base64'),c.getAuthTag().toString('base64'),ct.toString('base64')].join(':');
};
const unlock=(name,text)=>{
 const [v,iv,tag,ct]=String(text).split(':');if(v!=='v1')throw new Error('unknown format');
 const d=crypto.createDecipheriv('aes-256-gcm',master(),Buffer.from(iv,'base64'));d.setAAD(Buffer.from(name));d.setAuthTag(Buffer.from(tag,'base64'));
 return Buffer.concat([d.update(Buffer.from(ct,'base64')),d.final()]).toString('utf8');
};
async function load(){
 const rows=await q('SELECT name,value_enc,updated_at FROM platform_secrets /* global: the keys belong to the whole app */');
 const next=new Map();
 for(const r of rows){
  if(!NAMES[r.name]||!master())continue;
  // a value that cannot be opened (the ENCRYPTION_KEY changed) is skipped; the server variable is used instead
  try{next.set(r.name,{value:unlock(r.name,r.value_enc),at:r.updated_at})}catch{console.error(`The saved value of ${r.name} cannot be opened. Check ENCRYPTION_KEY.`)}
 }
 cache.clear();for(const [k,v] of next)cache.set(k,v);
}
const get=name=>cache.get(name)?.value||process.env[name]||'';
function check(name,value){
 const m=NAMES[name];if(!m)return null;
 const v=typeof value==='string'?value.trim():'';
 if(!v)return `Enter the ${m.label}`;
 if(v.length>(m.secret?400:200))return `${m.label} is too long`;
 if(/[\u0000-\u001f\u007f]/.test(v))return `${m.label} has characters that are not allowed`;
 if(m.secret&&(/\s/.test(v)||v.length<8))return `${m.label} looks wrong: it has no spaces and is at least 8 characters`;
 if(name==='WHATSAPP_PHONE_ID'&&!/^\d{5,30}$/.test(v))return 'The phone number ID is digits only';
 if(name==='EMAIL_FROM'&&!/@/.test(v))return 'The sender address needs an @, for example: Fursa Desk <alerts@your-domain.example>';
 return '';
}
async function set(name,value,userId){
 const v=value.trim();
 await q('INSERT INTO platform_secrets(name,value_enc,updated_by) /* global: the keys belong to the whole app */ VALUES($1,$2,$3) ON CONFLICT(name) DO UPDATE SET value_enc=excluded.value_enc,updated_at=now(),updated_by=excluded.updated_by',[name,lock(name,v),userId??null]);
 cache.set(name,{value:v,at:new Date()});
}
async function clear(name){await q('DELETE FROM platform_secrets /* global: the keys belong to the whole app */ WHERE name=$1',[name]);cache.delete(name)}
// For the platform page. Secrets are never included, only whether one is set and where it comes from.
const status=()=>Object.entries(NAMES).map(([name,m])=>{
 const c=cache.get(name),env=!!process.env[name];
 return {name,label:m.label,use:m.use,secret:m.secret,set:!!(c||env),source:c?'page':env?'server':null,updatedAt:c?.at??null,
  ...(!m.secret&&{value:c?.value??process.env[name]??''})};
});
let timer;
const watch=()=>{clearInterval(timer);timer=setInterval(()=>load().catch(e=>console.error('Reloading keys failed:',e.message)),60000);timer.unref()};
module.exports={NAMES,canStore,check,load,get,set,clear,status,watch};
