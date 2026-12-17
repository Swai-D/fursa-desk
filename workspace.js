// What a workspace may do right now, from its dates. Pure: no database here, so it is easy to test.
// active   : no end date (internal), or paid up
// trial    : free trial, before its end date
// grace    : the end date passed less than 7 days ago. Full access, with a warning.
// readonly : 7 to 14 days after. People can read, search and download. Nothing changes, nothing runs.
// locked   : after 14 days. Nobody can sign in. Nothing is deleted.
// off      : switched off by Odessa Lab (suspended or closed). Same as locked.
const DAY=864e5,GRACE_DAYS=7,READONLY_DAYS=7;
function accessState(org,now=Date.now()){
 if(org.status!=='active')return {state:'off',endsAt:null};
 const paid=org.paid_until?new Date(org.paid_until).getTime():null;
 const trial=org.trial_ends_at?new Date(org.trial_ends_at).getTime():null;
 const end=paid??trial; // a payment replaces the trial date
 if(end===null)return {state:'active',endsAt:null};
 const kind=paid!==null?'active':'trial';
 if(now<=end)return {state:kind,endsAt:new Date(end).toISOString(),daysLeft:Math.ceil((end-now)/DAY)};
 const late=(now-end)/DAY;
 const state=late<=GRACE_DAYS?'grace':late<=GRACE_DAYS+READONLY_DAYS?'readonly':'locked';
 return {state,endsAt:new Date(end).toISOString(),readOnlyFrom:new Date(end+GRACE_DAYS*DAY).toISOString(),lockedFrom:new Date(end+(GRACE_DAYS+READONLY_DAYS)*DAY).toISOString()};
}
// the states in which collection runs, drafts and the intake key may work
const works=s=>['active','trial','grace'].includes(s);
module.exports={accessState,works,GRACE_DAYS,READONLY_DAYS};
