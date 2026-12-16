// Who did what and when. Never put passwords or file contents in details.
// who: a signed-in user, or {organization_id} for something the system did on its own.
const {q}=require('./db');
module.exports=(who,action,entity,entityId=null,details={},run=q)=>
 run('INSERT INTO audit_log(organization_id,user_id,action,entity,entity_id,details) VALUES($1,$2,$3,$4,$5,$6)',[who.organization_id,who.id??null,action,entity,entityId,JSON.stringify(details)]);
