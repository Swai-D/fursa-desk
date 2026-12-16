// The one way a new opportunity enters the Inbox without a person typing it on a page:
// used by the Instagram run, the external API and the MCP tool.
const {tx}=require('./db'),audit=require('./audit');
const COLUMNS=['title','organisation','description','amount','currency','amount_note','deadline','application_url','eligibility','fit_score','fit_reason','summary','source_post_id'];
// org is the workspace the opportunity goes into. Returns the new row, or null when the same opportunity is already there.
// also(run) is saved in the same transaction as the new row.
const addToInbox=(org,data,via,also)=>tx(async run=>{
 await run('SELECT pg_advisory_xact_lock(2,$1)',[org]); // two posts about one call must not both get in
 const same=await run(`SELECT 1 FROM opportunities WHERE organization_id=$4 AND lower(title)=lower($1) AND lower(organisation)=lower($2)
   AND (deadline=$3::date
    -- with a date missing, only a live or recent entry counts, so next year's edition still gets in
    OR ((deadline IS NULL OR $3::date IS NULL) AND (stage IN ('Inbox','Reviewing','Applying','Submitted') OR created_at>now()-interval '90 days')))`,[data.title,data.organisation,data.deadline||null,org]);
 if(same.length)return null;
 const cols=COLUMNS.filter(c=>data[c]!==undefined&&data[c]!==null);
 const values=cols.map(c=>c==='eligibility'?JSON.stringify(data[c]):data[c]);
 const [row]=await run(`INSERT INTO opportunities(organization_id,${[...cols,'stage']}) VALUES($${cols.length+1},${[...cols.map((c,i)=>'$'+(i+1)),"'Inbox'"]}) RETURNING *`,[...values,org]);
 await audit({organization_id:org},'create','opportunity',row.id,{title:row.title,stage:'Inbox',via},run);
 if(also)await also(run);
 return row;
});
module.exports={addToInbox};
