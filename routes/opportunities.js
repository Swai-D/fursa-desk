// Opportunities with their checklist and notes.
const {q,one,tx,logged}=require('../db'),{fail,wrap,id,text,date,webUrl,flag}=require('../http'),{allow}=require('../auth'),{can}=require('../permissions'),audit=require('../audit');
const STAGES=['Inbox','Reviewing','Applying','Submitted','Won','Rejected','Dismissed'];
const stage=v=>{if(!STAGES.includes(v))fail(400,'Stage must be one of: '+STAGES.join(', '));return v};
const number=(v,label,{min=0,max,whole=false})=>{
 if(v===undefined||v===null||v==='')return null;
 if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||(whole&&!Number.isInteger(v)))fail(400,`${label} must be a ${whole?'whole ':''}number from ${min} to ${max}`);
 return v;
};
const list=(v,label)=>{
 if(v===undefined||v===null)return [];
 if(!Array.isArray(v)||v.length>50)fail(400,label+' must be a list of at most 50 items');
 return v.map(x=>text(x,label+' item',{max:300,required:true}));
};
// Every editable column and how its value is checked.
const FIELDS={
 title:v=>text(v,'Title',{required:true}),
 organisation:v=>text(v,'Organisation',{required:true}),
 description:v=>text(v,'Description',{max:20000}),
 amount:v=>number(v,'Amount',{max:1e13}),
 currency:v=>{const s=text(v,'Currency',{max:3});if(s&&!/^[A-Za-z]{3}$/.test(s))fail(400,'Currency must be a 3-letter code such as TZS or USD');return s&&s.toUpperCase()},
 amount_note:v=>text(v,'Amount note'),
 deadline:v=>date(v,'Deadline'),
 application_url:v=>webUrl(v,'Application link'),
 eligibility:v=>JSON.stringify(list(v,'Eligibility')),
 fit_score:v=>number(v,'Fit score',{max:100,whole:true}),
 fit_reason:v=>text(v,'Fit reason',{max:2000}),
 summary:v=>text(v,'Summary',{max:5000})};
const read=body=>Object.fromEntries(Object.keys(FIELDS).filter(k=>body[k]!==undefined).map(k=>[k,FIELDS[k](body[k])]));
// where an opportunity came from, when it came from Instagram
const SOURCE='(SELECT url FROM raw_posts p WHERE p.id=o.source_post_id AND p.organization_id=o.organization_id) AS source_url,(SELECT author FROM raw_posts p WHERE p.id=o.source_post_id AND p.organization_id=o.organization_id) AS source_author';
const get=async(org,oid)=>(await one(`SELECT o.*,${SOURCE} FROM opportunities o WHERE o.id=$1 AND o.organization_id=$2`,[oid,org]))||fail(404,'Opportunity not found');
const LIKE=s=>'%'+s.replace(/[\\%_]/g,'\\$&')+'%';

module.exports=app=>{
 app.get('/api/opportunities',allow('data.read'),wrap(async(req,res)=>{
  const where=[],params=[req.org];
  if(req.query.stage){const wanted=String(req.query.stage).split(',').map(stage);params.push(wanted);where.push(`o.stage=ANY($${params.length})`)}
  const search=text(req.query.q,'Search',{max:100});
  if(search){params.push(LIKE(search));where.push(`(o.title ILIKE $${params.length} OR o.organisation ILIKE $${params.length})`)}
  const limit=Math.min(Math.max(parseInt(req.query.limit,10)||100,1),200),offset=Math.min(Math.max(parseInt(req.query.offset,10)||0,0),1e6);
  const extra=where.map(w=>' AND '+w).join('');
  const {total}=await one(`SELECT count(*)::int AS total FROM opportunities o WHERE o.organization_id=$1${extra}`,params);
  const items=await q(`SELECT o.*,${SOURCE},
    (SELECT count(*)::int FROM checklist_items c WHERE c.opportunity_id=o.id AND c.organization_id=o.organization_id) AS checklist_total,
    (SELECT count(*)::int FROM checklist_items c WHERE c.opportunity_id=o.id AND c.organization_id=o.organization_id AND c.done) AS checklist_done
    FROM opportunities o WHERE o.organization_id=$1${extra} ORDER BY deadline NULLS LAST,id LIMIT ${limit} OFFSET ${offset}`,params);
  res.json({total,items});
 }));
 app.post('/api/opportunities',allow('data.write'),wrap(async(req,res)=>{
  const data=read({title:'',organisation:'',...req.body});
  data.stage=stage(req.body.stage||'Reviewing');
  data.created_by=req.user.id;
  const checklist=list(req.body.checklist,'Checklist'),cols=Object.keys(data);
  const created=await tx(async run=>{
   const [row]=await run(`INSERT INTO opportunities(organization_id,${cols.join(',')}) VALUES($${cols.length+1},${cols.map((c,i)=>'$'+(i+1))}) RETURNING *`,[...Object.values(data),req.org]);
   for(const [position,label] of checklist.entries())await run('INSERT INTO checklist_items(organization_id,opportunity_id,label,position) VALUES($1,$2,$3,$4)',[req.org,row.id,label,position]);
   await audit(req.user,'create','opportunity',row.id,{title:row.title,stage:row.stage},run);
   return row;
  });
  res.status(201).json(created);
 }));
 app.get('/api/opportunities/:id',allow('data.read'),wrap(async(req,res)=>{
  const o=await get(req.org,id(req.params.id));
  res.json({...o,
   checklist:await q('SELECT id,label,done,position FROM checklist_items WHERE opportunity_id=$1 AND organization_id=$2 ORDER BY position,id',[o.id,req.org]),
   notes:await q('SELECT n.id,n.body,n.user_id,u.name AS author,n.created_at,n.updated_at FROM notes n LEFT JOIN users u ON u.id=n.user_id AND u.organization_id=n.organization_id WHERE n.opportunity_id=$1 AND n.organization_id=$2 ORDER BY n.id',[o.id,req.org]),
   documents:await q('SELECT id,name,mime,size,uploaded_by,created_at FROM documents WHERE opportunity_id=$1 AND organization_id=$2 ORDER BY id',[o.id,req.org])});
 }));
 // Changes fields and/or the stage. Only the columns named in FIELDS can be written.
 app.patch('/api/opportunities/:id',allow('data.write'),wrap(async(req,res)=>{
  const before=await get(req.org,id(req.params.id)),data=read(req.body);
  if(req.body.stage!==undefined)data.stage=stage(req.body.stage);
  const cols=Object.keys(data);
  if(!cols.length)fail(400,'Nothing to change');
  const sets=cols.map((c,i)=>c+'=$'+(i+3)).join(',');
  const row=await tx(async run=>{
   const [updated]=await run(`UPDATE opportunities SET ${sets},updated_at=now() WHERE id=$1 AND organization_id=$2 RETURNING *`,[before.id,req.org,...Object.values(data)]);
   if(!updated)fail(404,'Opportunity not found');
   // leaving the Inbox: the eligibility points become the checklist, unless there already is one
   if(before.stage==='Inbox'&&data.stage&&!['Inbox','Dismissed'].includes(data.stage))
    await run(`INSERT INTO checklist_items(organization_id,opportunity_id,label,position)
     SELECT o.organization_id,o.id,e.label,e.n-1 FROM opportunities o, jsonb_array_elements_text(o.eligibility) WITH ORDINALITY AS e(label,n)
     WHERE o.id=$1 AND o.organization_id=$2 AND NOT EXISTS(SELECT 1 FROM checklist_items c WHERE c.opportunity_id=o.id AND c.organization_id=o.organization_id)`,[before.id,req.org]);
   const moved=data.stage&&data.stage!==before.stage;
   await audit(req.user,moved?'stage_change':'update','opportunity',before.id,moved?{from:before.stage,to:data.stage,fields:cols}:{fields:cols},run);
   return updated;
  });
  res.json(row);
 }));
 app.delete('/api/opportunities/:id',allow('data.delete'),wrap(async(req,res)=>{
  const o=await get(req.org,id(req.params.id));
  await logged('DELETE FROM opportunities WHERE id=$1 AND organization_id=$2 RETURNING id',[o.id,req.org],(r,run)=>audit(req.user,'delete','opportunity',o.id,{title:o.title},run));
  res.json({ok:true});
 }));

 app.post('/api/opportunities/:id/checklist',allow('data.write'),wrap(async(req,res)=>{
  const o=await get(req.org,id(req.params.id)),label=text(req.body.label,'Label',{max:300,required:true});
  const row=await logged('INSERT INTO checklist_items(organization_id,opportunity_id,label,position) VALUES($3,$1,$2,(SELECT coalesce(max(position)+1,0) FROM checklist_items WHERE opportunity_id=$1 AND organization_id=$3)) RETURNING id,label,done,position',[o.id,label,req.org],
   (r,run)=>audit(req.user,'create','checklist_item',r.id,{opportunity:o.id},run));
  res.status(201).json(row);
 }));
 app.patch('/api/checklist/:id',allow('data.write'),wrap(async(req,res)=>{
  const label=req.body.label===undefined?null:text(req.body.label,'Label',{max:300,required:true});
  const done=req.body.done===undefined?null:flag(req.body.done,'Done');
  if(label===null&&done===null)fail(400,'Nothing to change');
  const row=await logged('UPDATE checklist_items SET label=coalesce($2,label),done=coalesce($3,done) WHERE id=$1 AND organization_id=$4 RETURNING id,label,done,position,opportunity_id',[id(req.params.id),label,done,req.org],
   (r,run)=>audit(req.user,'update','checklist_item',r.id,{opportunity:r.opportunity_id,done:r.done},run))||fail(404,'Checklist item not found');
  res.json(row);
 }));
 app.delete('/api/checklist/:id',allow('data.write'),wrap(async(req,res)=>{
  await logged('DELETE FROM checklist_items WHERE id=$1 AND organization_id=$2 RETURNING id,label,opportunity_id',[id(req.params.id),req.org],
   (r,run)=>audit(req.user,'delete','checklist_item',r.id,{opportunity:r.opportunity_id,label:r.label},run))||fail(404,'Checklist item not found');
  res.json({ok:true});
 }));

 app.post('/api/opportunities/:id/notes',allow('data.write'),wrap(async(req,res)=>{
  const o=await get(req.org,id(req.params.id)),body=text(req.body.body,'Note',{max:10000,required:true});
  const row=await logged('INSERT INTO notes(organization_id,opportunity_id,user_id,body) VALUES($4,$1,$2,$3) RETURNING id,body,user_id,created_at,updated_at',[o.id,req.user.id,body,req.org],
   (r,run)=>audit(req.user,'create','note',r.id,{opportunity:o.id},run));
  res.status(201).json(row);
 }));
 // The author, or someone allowed to delete, may change a note.
 const ownNote=async req=>{
  const note=await one('SELECT * FROM notes WHERE id=$1 AND organization_id=$2',[id(req.params.id),req.org])||fail(404,'Note not found');
  if(note.user_id!==req.user.id&&!can(req.user,'data.delete'))fail(403,'Only the author or an owner can change this note');
  return note;
 };
 app.patch('/api/notes/:id',allow('data.write'),wrap(async(req,res)=>{
  const note=await ownNote(req),body=text(req.body.body,'Note',{max:10000,required:true});
  const row=await logged('UPDATE notes SET body=$2,updated_at=now() WHERE id=$1 AND organization_id=$3 RETURNING id,body,user_id,created_at,updated_at',[note.id,body,req.org],
   (r,run)=>audit(req.user,'update','note',note.id,{opportunity:note.opportunity_id},run))||fail(404,'Note not found');
  res.json(row);
 }));
 app.delete('/api/notes/:id',allow('data.write'),wrap(async(req,res)=>{
  const note=await ownNote(req);
  await logged('DELETE FROM notes WHERE id=$1 AND organization_id=$2 RETURNING id',[note.id,req.org],(r,run)=>audit(req.user,'delete','note',note.id,{opportunity:note.opportunity_id},run));
  res.json({ok:true});
 }));
};
