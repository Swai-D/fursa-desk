// Sends email through Resend's HTTP API. The key stays on the server. Without a key and a sender address nothing is sent.
const secrets=require('./secrets');
const KEY=()=>secrets.get('RESEND_API_KEY'),FROM=()=>secrets.get('EMAIL_FROM');
const ready=()=>!!(KEY()&&FROM());
async function send({to,subject,text,html}){
 const res=await fetch(process.env.MAIL_API_URL||'https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(15000),
  headers:{authorization:'Bearer '+KEY(),'content-type':'application/json'},body:JSON.stringify({from:FROM(),to:[to],subject,text,html})});
 // the answer is not copied into the error: it can repeat the address
 if(!res.ok)throw new Error(`The email service answered ${res.status}`);
}
module.exports={ready,send};
