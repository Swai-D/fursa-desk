// Application drafts. Every save is a new version; old ones are never overwritten.
const {q,one,tx}=require('../db'),{fail,wrap,id,text}=require('../http'),{allow}=require('../auth'),audit=require('../audit');
const settings=require('../settings'),claude=require('../ingest/analyse'),drafts=require('../drafts');
const AT_ONCE=2,MAX_FILES=10,MAX_BYTES=15*1024*1024,MAX_BODY=100000;

const find=async oid=>await one('SELECT * FROM opportunities WHERE id=$1',[id(oid)])||fail(404,'Opportunity not found');
// latest: the newest version the person had seen, so a newer one is not buried without them knowing
const save=(user,oid,body,how,latest)=>tx(async run=>{
 if(!(await run('SELECT 1 FROM opportunities WHERE id=$1 FOR UPDATE',[oid])).length)fail(404,'Opportunity not found');
 const [{v}]=await run('SELECT coalesce(max(version),0) AS v FROM drafts WHERE opportunity_id=$1',[oid]);
 if(latest!==undefined&&latest!==v)fail(409,'A newer version was saved meanwhile. Copy your text, reload the page and try again.');
 const [row]=await run('INSERT INTO drafts(opportunity_id,version,body,created_by) VALUES($1,$2,$3,$4) RETURNING id,version,body,created_at',[oid,v+1,body,user.id]);
 await audit(user,how,'draft',row.id,{opportunity:oid,version:row.version},run);
 return row;
});

const writing=new Set();
module.exports=app=>{
 app.get('/api/opportunities/:id/drafts',allow('data.read'),wrap(async(req,res)=>{
  const o=await find(req.params.id);
  const files=await q('SELECT id,name,size,opportunity_id FROM documents WHERE opportunity_id=$1 OR opportunity_id IS NULL ORDER BY opportunity_id NULLS LAST,id DESC',[o.id]);
  res.json({ready:claude.ready(),writing:writing.has(o.id),
   files:files.map(f=>({id:f.id,name:f.name,size:f.size,library:!f.opportunity_id,readable:!!drafts.kind(f.name)})),
   versions:await q(`SELECT d.id,d.version,d.body,d.created_at,u.name AS author FROM drafts d LEFT JOIN users u ON u.id=d.created_by WHERE d.opportunity_id=$1 ORDER BY d.version DESC LIMIT 50`,[o.id])});
 }));
 app.post('/api/opportunities/:id/drafts',allow('data.write'),wrap(async(req,res)=>{
  const o=await find(req.params.id),body=text(req.body.body,'Draft',{max:MAX_BODY,required:true});
  if(!Number.isInteger(req.body.latest))fail(400,'latest must be the newest version number you have seen');
  res.status(201).json(await save(req.user,o.id,body,'update',req.body.latest));
 }));
 app.post('/api/opportunities/:id/drafts/generate',allow('data.write'),wrap(async(req,res)=>{
  if(!claude.ready())fail(400,'Set ANTHROPIC_API_KEY on the server first');
  const o=await find(req.params.id);
  const questions=text(req.body.questions,'Questions',{max:10000}),instructions=text(req.body.instructions,'Instructions',{max:2000});
  const wanted=req.body.documentIds??[];
  if(!Array.isArray(wanted)||wanted.length>MAX_FILES)fail(400,`Tick at most ${MAX_FILES} files`);
  const ids=[...new Set(wanted.map(id))];
  // only this opportunity's files and the library can be sent
  const found=await q('SELECT id,name,size FROM documents WHERE id=ANY($1) AND (opportunity_id=$2 OR opportunity_id IS NULL)',[ids,o.id]);
  if(found.length!==ids.length)fail(400,'One of the ticked files is not available. Reload the page.');
  const unreadable=found.find(f=>!drafts.kind(f.name));
  if(unreadable)fail(400,`Claude cannot read ${unreadable.name}. Save it as PDF or text and upload that.`);
  if(found.reduce((n,f)=>n+f.size,0)>MAX_BYTES)fail(400,'The ticked files are larger than 15 MB together. Tick fewer.');
  if(writing.has(o.id))fail(409,'Claude is already writing a draft for this opportunity');
  if(writing.size>=AT_ONCE)fail(409,'Claude is busy with other drafts. Try again in a minute.');
  writing.add(o.id);
  try{
   const s=await settings.read();
   const body=await drafts.write({model:s.draftModel,cap:s.dailyCapUsd,profile:s.profile,opportunity:o,questions,instructions,
    checklist:await q('SELECT label,done FROM checklist_items WHERE opportunity_id=$1 ORDER BY position,id',[o.id]),
    notes:await q('SELECT body FROM notes WHERE opportunity_id=$1 ORDER BY id',[o.id]),
    files:ids.length?await q('SELECT name,data FROM documents WHERE id=ANY($1) ORDER BY id',[ids]):[]});
   res.status(201).json(await save(req.user,o.id,body.slice(0,MAX_BODY).toWellFormed(),'generate'));
  }finally{writing.delete(o.id)}
 }));
};
