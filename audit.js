// Who did what and when. Never put passwords or file contents in details.
const {q}=require('./db');
module.exports=(user,action,entity,entityId=null,details={},run=q)=>
 run('INSERT INTO audit_log(user_id,action,entity,entity_id,details) VALUES($1,$2,$3,$4,$5)',[user?user.id:null,action,entity,entityId,JSON.stringify(details)]);
