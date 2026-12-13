// What each role may do. Checked on the server on every request.
const ROLES=['owner','member','viewer'];
const PERMS={
 'data.read':['owner','member','viewer'],   // see opportunities, notes, documents, sources
 'data.write':['owner','member'],           // add and edit opportunities, checklist, notes, documents
 'data.delete':['owner'],                   // delete opportunities, other people's notes and documents
 'sources.manage':['owner'],                // choose which Instagram accounts and hashtags are watched
 'users.manage':['owner'],
 'audit.read':['owner']};
const can=(user,perm)=>!!user&&(PERMS[perm]||[]).includes(user.role);
module.exports={ROLES,PERMS,can};
