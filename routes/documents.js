// Uploaded files, kept inside PostgreSQL so one database backup covers everything.
const multer=require('multer');
const {q,one,logged}=require('../db'),{fail,wrap,id,text}=require('../http'),{allow}=require('../auth'),{can}=require('../permissions'),audit=require('../audit');
const MAX=15*1024*1024;
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX,files:1,fields:5,fieldSize:1000}});
const COLUMNS='id,opportunity_id,name,mime,size,uploaded_by,created_at';
// each download is held in memory, so one person gets a few at a time
const AT_ONCE=4,downloading=new Map();

module.exports=app=>{
 // ?library=1 lists only the reusable files that belong to no opportunity
 app.get('/api/documents',allow('data.read'),wrap(async(req,res)=>
  res.json(await q(`SELECT ${COLUMNS} FROM documents WHERE organization_id=$1 ${req.query.library?'AND opportunity_id IS NULL':''} ORDER BY id DESC LIMIT 500`,[req.org]))));
 app.post('/api/documents',allow('data.write'),upload.single('file'),wrap(async(req,res)=>{
  if(!req.file)fail(400,'Choose a file');
  if(!req.file.size)fail(400,'The file is empty');
  const opportunity=req.body.opportunityId?id(req.body.opportunityId):null;
  if(opportunity&&!await one('SELECT 1 FROM opportunities WHERE id=$1 AND organization_id=$2',[opportunity,req.org]))fail(404,'Opportunity not found');
  // multer reads file names as latin1; browsers send UTF-8
  // shortened by whole characters: cutting an emoji in half would break the audit row
  const short=s=>{const c=Array.from(s).slice(-200);while(c.join('').length>200)c.shift();return c.join('')};
  const name=text(short(Buffer.from(req.file.originalname,'latin1').toString('utf8').replace(/[\\/\x00-\x1f]+/g,'_'),),'File name',{required:true});
  const row=await logged(`INSERT INTO documents(organization_id,opportunity_id,name,mime,size,data,uploaded_by) VALUES($7,$1,$2,$3,$4,$5,$6) RETURNING ${COLUMNS}`,
   [opportunity,name,String(req.file.mimetype).slice(0,100),req.file.size,req.file.buffer,req.user.id,req.org],
   (r,run)=>audit(req.user,'upload','document',r.id,{name,size:r.size,opportunity},run));
  res.status(201).json(row);
 }));
 // Always sent as a download: an uploaded file is never opened as part of this site.
 app.get('/api/documents/:id',allow('data.read'),wrap(async(req,res)=>{
  const who=req.user.id,busy=downloading.get(who)||0;
  if(busy>=AT_ONCE)fail(429,'Too many downloads at once. Wait for one to finish.');
  downloading.set(who,busy+1);
  res.on('close',()=>downloading.set(who,downloading.get(who)-1));
  const doc=await one('SELECT name,data FROM documents WHERE id=$1 AND organization_id=$2',[id(req.params.id),req.org])||fail(404,'Document not found');
  res.attachment(doc.name).type('application/octet-stream').send(doc.data);
 }));
 app.delete('/api/documents/:id',allow('data.write'),wrap(async(req,res)=>{
  const doc=await one('SELECT id,name,uploaded_by FROM documents WHERE id=$1 AND organization_id=$2',[id(req.params.id),req.org])||fail(404,'Document not found');
  if(doc.uploaded_by!==req.user.id&&!can(req.user,'data.delete'))fail(403,'Only the person who uploaded it or an owner can delete this file');
  await logged('DELETE FROM documents WHERE id=$1 AND organization_id=$2 RETURNING id',[doc.id,req.org],(r,run)=>audit(req.user,'delete','document',doc.id,{name:doc.name},run));
  res.json({ok:true});
 }));
};
