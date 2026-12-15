// Application drafts. Every save is a new version; old ones are never overwritten.
const {q,one,tx}=require('../db'),{fail,wrap,id,text}=require('../http'),{allow}=require('../auth'),audit=require('../audit');
const settings=require('../settings'),llm=require('../ingest/llm'),drafts=require('../drafts');
const AT_ONCE=2,MAX_FILES=10,MAX_BYTES=15*1024*1024,MAX_BODY=100000;

const find=async oid=>await one('SELECT * FROM opportunities WHERE id=$1',[id(oid)])||fail(404,'Opportunity not found');
// latest: the newest version the person had seen, so a newer one is not buried without them knowing
const save=(user,oid,body,how,latest,meta={})=>tx(async run=>{
 if(!(await run('SELECT 1 FROM opportunities WHERE id=$1 FOR UPDATE',[oid])).length)fail(404,'Opportunity not found');
 const [{v}]=await run('SELECT coalesce(max(version),0) AS v FROM drafts WHERE opportunity_id=$1',[oid]);
 if(latest!==undefined&&latest!==v)fail(409,'A newer version was saved meanwhile. Copy your text, reload the page and try again.');
 const [row]=await run('INSERT INTO drafts(opportunity_id,version,body,created_by) VALUES($1,$2,$3,$4) RETURNING id,version,body,created_at',[oid,v+1,body,user.id]);
 await audit(user,how,'draft',row.id,{opportunity:oid,version:row.version,...meta},run);
 return row;
});

const name=m=>llm.provider(m).name;
const writing=new Set();
module.exports=app=>{
 app.get('/api/opportunities/:id/drafts',allow('data.read'),wrap(async(req,res)=>{
  const o=await find(req.params.id),s=await settings.read(),line=llm.lineup(s.draftModel,s.backupDraftModel);
  const files=await q('SELECT id,name,size,opportunity_id FROM documents WHERE opportunity_id=$1 OR opportunity_id IS NULL ORDER BY opportunity_id NULLS LAST,id DESC',[o.id]);
  // who writes, and who takes over if that fails
  const names=line.map(m=>llm.provider(m)),first=llm.provider(line[0]||s.draftModel);
  res.json({ready:line.length>0,setup:line.length?null:`Set ${first.key} on the server to use this.`,writer:first.name,
   senders:[...new Set(names.map(p=>`${p.name} (${p.company})`))],backup:line[1]?names[1].name:null,writing:writing.has(o.id),
   files:files.map(f=>({id:f.id,name:f.name,size:f.size,library:!f.opportunity_id,readable:!!drafts.kind(f.name)})),
   versions:await q(`SELECT d.id,d.version,d.body,d.created_at,u.name AS author FROM drafts d LEFT JOIN users u ON u.id=d.created_by WHERE d.opportunity_id=$1 ORDER BY d.version DESC LIMIT 50`,[o.id])});
 }));
 app.post('/api/opportunities/:id/drafts',allow('data.write'),wrap(async(req,res)=>{
  const o=await find(req.params.id),body=text(req.body.body,'Draft',{max:MAX_BODY,required:true});
  if(!Number.isInteger(req.body.latest))fail(400,'latest must be the newest version number you have seen');
  res.status(201).json(await save(req.user,o.id,body,'update',req.body.latest));
 }));
 app.post('/api/opportunities/:id/drafts/generate',allow('data.write'),wrap(async(req,res)=>{
  const o=await find(req.params.id),s=await settings.read(),line=llm.lineup(s.draftModel,s.backupDraftModel);
  if(!line.length)fail(400,`Set ${llm.provider(s.draftModel).key} on the server first`);
  const questions=text(req.body.questions,'Questions',{max:10000}),instructions=text(req.body.instructions,'Instructions',{max:2000});
  const wanted=req.body.documentIds??[];
  if(!Array.isArray(wanted)||wanted.length>MAX_FILES)fail(400,`Tick at most ${MAX_FILES} files`);
  const ids=[...new Set(wanted.map(id))];
  // only this opportunity's files and the library can be sent
  const found=await q('SELECT id,name,size FROM documents WHERE id=ANY($1) AND (opportunity_id=$2 OR opportunity_id IS NULL)',[ids,o.id]);
  if(found.length!==ids.length)fail(400,'One of the ticked files is not available. Reload the page.');
  const unreadable=found.find(f=>!drafts.kind(f.name));
  if(unreadable)fail(400,`${name(line[0])} cannot read ${unreadable.name}. Save it as PDF or text and upload that.`);
  if(found.reduce((n,f)=>n+f.size,0)>MAX_BYTES)fail(400,'The ticked files are larger than 15 MB together. Tick fewer.');
  if(writing.has(o.id))fail(409,'A draft is already being written for this opportunity');
  if(writing.size>=AT_ONCE)fail(409,'The AI is busy with other drafts. Try again in a minute.');
  writing.add(o.id);
  try{
   const made=await drafts.write({models:line,cap:s.dailyCapUsd,profile:s.profile,opportunity:o,questions,instructions,
    checklist:await q('SELECT label,done FROM checklist_items WHERE opportunity_id=$1 ORDER BY position,id',[o.id]),
    notes:await q('SELECT body FROM notes WHERE opportunity_id=$1 ORDER BY id',[o.id]),
    files:ids.length?await q('SELECT name,data FROM documents WHERE id=ANY($1) ORDER BY id',[ids]):[]});
   const row=await save(req.user,o.id,made.body.slice(0,MAX_BODY).toWellFormed(),'generate',undefined,{model:made.model});
   // when the first model failed, the person is told which one wrote this and why
   res.status(201).json({...row,model:made.model,writer:name(made.model),...(made.failed.length&&{backupUsed:true,firstFailure:made.failed[0].error.message,firstWriter:name(made.failed[0].model)})});
  }finally{writing.delete(o.id)}
 }));
};
