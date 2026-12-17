// Lets Claude, or a script, put an opportunity in the Inbox. Two doors with the same key:
// POST /api/external/opportunities and an MCP server at /mcp. Neither can read or change anything else.
const crypto=require('crypto');
const express=require('express'),rateLimit=require('express-rate-limit'),{z}=require('zod');
const {McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js');
const {StreamableHTTPServerTransport}=require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const {one}=require('../db'),{accessState,works}=require('../workspace'),{fail,wrap,text,date,webUrl}=require('../http'),{addToInbox}=require('../inbox'),{checked}=require('../ingest/analyse');

const enabled=()=>String(process.env.INGEST_API_TOKEN||'').length>=32;
const digest=s=>crypto.createHash('sha256').update(s).digest();
// One key for the whole system, so it writes into one named workspace (INGEST_API_ORG_ID, default 1).
// Per-workspace keys replace this later.
const withKey=wrap(async(req,res,next)=>{
 if(!enabled())return res.status(404).json({error:'This address is switched off. Set INGEST_API_TOKEN to use it.'});
 const given=String(req.get('authorization')||'').replace(/^Bearer /i,'');
 if(!crypto.timingSafeEqual(digest(given),digest(process.env.INGEST_API_TOKEN)))return res.status(401).json({error:'Wrong or missing key'});
 const org=await one("SELECT id,status,trial_ends_at,paid_until FROM organizations WHERE id=$1 AND NOT is_platform",[Number(process.env.INGEST_API_ORG_ID||1)]);
 if(!org||!works(accessState(org).state))return res.status(404).json({error:'The workspace named by INGEST_API_ORG_ID does not exist, is switched off or is not on an active plan.'});
 req.org=org.id;next();
});

async function add(org,body,via){
 // strict where a silent fix would hide a mistake, then cleaned like Claude's answers
 text(body.title,'Title',{required:true});text(body.organisation,'Organisation',{required:true});
 date(body.deadline,'Deadline');webUrl(body.application_url,'Application link');
 const clean=checked({...body,is_opportunity:true,application_link:body.application_url});
 const row=await addToInbox(org,{...clean,description:text(body.description,'Description',{max:20000})},via);
 return row||fail(409,'This opportunity is already in Fursa Desk');
}

const FIELDS={
 title:z.string().min(1).max(200),organisation:z.string().min(1).max(200),
 description:z.string().max(20000).optional(),summary:z.string().max(5000).optional(),
 deadline:z.string().optional().describe('Last day to apply, YYYY-MM-DD'),
 amount:z.number().optional(),currency:z.string().max(3).optional(),amount_note:z.string().max(200).optional(),
 application_url:z.string().optional(),eligibility:z.array(z.string()).max(50).optional(),
 fit_score:z.number().min(0).max(100).optional(),fit_reason:z.string().max(2000).optional()};
function mcpServer(org){
 const server=new McpServer({name:'fursa-desk',version:'1.0.0'});
 server.registerTool('add_opportunity',{description:'Add a funding, grant or competition opportunity to the Fursa Desk Inbox. The founder reviews it there. Use only facts you have seen; never invent any.',inputSchema:FIELDS},
  async args=>{
   try{const row=await add(org,args,'mcp');return {content:[{type:'text',text:`Added to the Inbox (id ${row.id}): ${row.title}`}]}}
   catch(e){if(!e.status)console.error('MCP:',e);return {isError:true,content:[{type:'text',text:e.status?e.message:'The server could not add it'}]}}
  });
 return server;
}

// Must be registered before the session check.
module.exports=app=>{
 app.post('/api/external/opportunities',withKey,express.json({limit:'100kb'}),wrap(async(req,res)=>res.status(201).json(await add(req.org,req.body||{},'api'))));
 app.use('/mcp',rateLimit({windowMs:60000,max:60,standardHeaders:true,legacyHeaders:false}));
 app.post('/mcp',withKey,express.json({limit:'100kb'}),wrap(async(req,res)=>{
  const server=mcpServer(req.org),transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  res.on('close',()=>{transport.close();server.close()});
  await server.connect(transport);
  await transport.handleRequest(req,res,req.body);
 }));
 app.all('/mcp',(req,res)=>res.status(405).json({error:'Use POST'}));
};
module.exports.enabled=enabled;
