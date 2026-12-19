// The AI providers behind one small interface: Claude (Anthropic) and Gemini (Google).
// Everything else in the app asks for a model by name and does not care who runs it.
const Anthropic=require('@anthropic-ai/sdk'),{GoogleGenAI,ApiError}=require('@google/genai');

// US dollars per million tokens. Check the provider's pricing page when you change this list:
//   https://platform.claude.com/docs/en/about-claude/pricing
//   https://ai.google.dev/gemini-api/docs/pricing
// "long" is the higher price some models charge for very long prompts.
// posts / drafts: the most tokens a reply may use. Gemini counts its "thinking" as reply tokens, so it gets more room.
const MODELS={
 'claude-haiku-5-5':{provider:'anthropic',label:'Claude Haiku 5.5 (cheapest)',input:0.10,output:0.50,long:{over:100000,input:0.50,output:2.50},posts:4000,drafts:12000},
 'claude-sonnet-5-5':{provider:'anthropic',label:'Claude Sonnet 5.5',input:2,output:10,posts:4000,drafts:12000},
 'claude-opus-5-5':{provider:'anthropic',label:'Claude Opus 5.5 (most expensive)',input:4,output:20,posts:4000,drafts:12000},
 'gemini-3.1-flash-lite':{provider:'google',label:'Gemini 3.1 Flash-Lite (cheapest)',input:0.25,output:1.50,posts:8000,drafts:20000},
 'gemini-3-flash-preview':{provider:'google',label:'Gemini 3 Flash (preview)',input:0.50,output:3,posts:8000,drafts:20000},
 'gemini-3.1-pro-preview':{provider:'google',label:'Gemini 3.1 Pro (preview)',input:2,output:12,long:{over:200000,input:4,output:18},posts:8000,drafts:20000}};
const PROVIDERS={
 anthropic:{name:'Claude',company:'Anthropic',key:'ANTHROPIC_API_KEY'},
 google:{name:'Gemini',company:'Google',key:'GEMINI_API_KEY'}};
const secrets=require('../secrets');
const RETRIES=2;
// tests set a short wait
const wait=fallback=>+process.env.AI_TIMEOUT_MS||+process.env.ANTHROPIC_TIMEOUT_MS||fallback;

// Which of these models can run now, first choice first, without repeats. The backup is used only when it differs.
const lineup=(...models)=>[...new Set(models.filter(Boolean))].filter(m=>MODELS[m]&&ready(m));
const provider=model=>PROVIDERS[MODELS[model].provider];
const keySet=name=>!!secrets.get(PROVIDERS[name].key);
const ready=model=>!!secrets.get(provider(model).key);
const cost=(model,input,output)=>{const m=MODELS[model],p=m.long&&input>m.long.over?m.long:m;return (input*p.input+output*p.output)/1e6};
// a generous guess for one more post, so the daily limit is not passed
const nextCallCost=model=>cost(model,12000,MODELS[model].posts);

// A file for Claude or Gemini to read: {name, kind:'pdf'|'text'|'image', mime, data:Buffer}
// A picture of a post: {mime, data:base64 string}
const b64=buf=>Buffer.isBuffer(buf)?buf.toString('base64'):buf;

// ---- Claude ----
const claude=(fetch,timeout,retries)=>new Anthropic({apiKey:secrets.get('ANTHROPIC_API_KEY'),maxRetries:retries,...(fetch&&{fetch}),timeout});
function claudeFile(f){
 if(f.kind==='pdf')return {type:'document',title:f.name,source:{type:'base64',media_type:'application/pdf',data:b64(f.data)}};
 if(f.kind==='text')return {type:'document',title:f.name,source:{type:'text',media_type:'text/plain',data:f.data.toString('utf8')}};
 return {type:'image',source:{type:'base64',media_type:f.mime,data:b64(f.data)}};
}
function claudeRequest(model,{system,files=[],image,text},extra){
 const pictures=image?[{type:'image',source:{type:'base64',media_type:image.mime,data:image.data}}]:[];
 return {model,system,messages:[{role:'user',content:[...pictures,...files.flatMap(f=>f.kind==='image'?[{type:'text',text:'Picture: '+f.name},claudeFile(f)]:[claudeFile(f)]),{type:'text',text}]}],...extra};
}
const claudeUsage=reply=>{const u=reply.usage||{};return {input:(u.input_tokens||0)+(u.cache_creation_input_tokens||0)+(u.cache_read_input_tokens||0),output:u.output_tokens||0}};
const claudeStop=reply=>reply.stop_reason==='refusal'?'refusal':reply.stop_reason==='max_tokens'?'cut':'end';
const claudeText=reply=>reply.content.filter(b=>b.type==='text').map(b=>b.text).join('');

// ---- Gemini ----
const gemini=(fetch,timeout,retries)=>new GoogleGenAI({apiKey:secrets.get('GEMINI_API_KEY'),
 httpOptions:{apiVersion:'v1beta',timeout,retryOptions:{attempts:retries+1},...(fetch&&{fetch}),...(process.env.GEMINI_BASE_URL&&{baseUrl:process.env.GEMINI_BASE_URL})}});
function geminiParts({files=[],image,text}){
 return [...(image?[{inlineData:{mimeType:image.mime,data:image.data}}]:[]),
  ...files.flatMap(f=>f.kind==='text'?[{text:`File "${f.name}":\n${f.data.toString('utf8')}`}]
   :[{text:`${f.kind==='pdf'?'File':'Picture'}: ${f.name}`},{inlineData:{mimeType:f.kind==='pdf'?'application/pdf':f.mime,data:b64(f.data)}}]),
  {text}];
}
const geminiContents=req=>[{role:'user',parts:geminiParts(req)}];
const BLOCKED=new Set(['SAFETY','PROHIBITED_CONTENT','BLOCKLIST','SPII','IMAGE_SAFETY','IMAGE_PROHIBITED_CONTENT','RECITATION']);
function geminiStop(r){
  const why=r.candidates?.[0]?.finishReason;
  if(r.promptFeedback?.blockReason||BLOCKED.has(why))return 'refusal';
  return why==='MAX_TOKENS'?'cut':'end';
}
const geminiText=r=>(r.candidates?.[0]?.content?.parts||[]).filter(p=>p.text&&!p.thought).map(p=>p.text).join('');
function geminiUsage(r){const u=r.usageMetadata||{};return {input:(u.promptTokenCount||0)+(u.toolUsePromptTokenCount||0),output:(u.candidatesTokenCount||0)+(u.thoughtsTokenCount||0)}}

// ---- the three things the app asks for ----
// Reads one post and answers with JSON that follows `schema`. Returns {text, input, output, stop}; stop is 'end', 'cut' or 'refusal'.
async function json(model,req,{schema,fetch,timeout=wait(90000)}){
 if(MODELS[model].provider==='anthropic'){
  const reply=await claude(fetch,timeout,RETRIES).messages.create(claudeRequest(model,req,{max_tokens:MODELS[model].posts,output_config:{effort:'low',format:{type:'json_schema',schema}}}));
  return {text:claudeText(reply),...claudeUsage(reply),stop:claudeStop(reply)};
 }
 const r=await gemini(fetch,timeout,RETRIES).models.generateContent({model,contents:geminiContents(req),
  config:{systemInstruction:req.system,maxOutputTokens:MODELS[model].posts,responseMimeType:'application/json',responseJsonSchema:schema}});
 return {text:geminiText(r).replace(/^```(?:json)?\s*|\s*```$/g,''),...geminiUsage(r),stop:geminiStop(r)};
}
// How many tokens a draft request will use. Counting is free.
async function count(model,req,{fetch,timeout=wait(240000)}){
 if(MODELS[model].provider==='anthropic')return (await claude(fetch,timeout,1).messages.countTokens(claudeRequest(model,req))).input_tokens;
 // this API does not accept a system instruction when counting, so it is counted as the start of the message
 return (await gemini(fetch,timeout,1).models.countTokens({model,contents:geminiContents({...req,text:`${req.system}\n\n${req.text}`})})).totalTokens;
}
// Writes a draft. Returns {text, input, output, stop}.
async function write(model,req,{fetch,timeout=wait(240000),retries=1}){
 if(MODELS[model].provider==='anthropic'){
  const reply=await claude(fetch,timeout,retries).messages.create(claudeRequest(model,req,{max_tokens:MODELS[model].drafts,output_config:{effort:'medium'}}));
  return {text:claudeText(reply),...claudeUsage(reply),stop:claudeStop(reply)};
 }
 const r=await gemini(fetch,timeout,retries).models.generateContent({model,contents:geminiContents(req),config:{systemInstruction:req.system,maxOutputTokens:MODELS[model].drafts}});
 return {text:geminiText(r),...geminiUsage(r),stop:geminiStop(r)};
}

// What went wrong decides what happens next:
//  'refused'      key, credit or limit: every post would fail, so stop (or use the backup) and do not count it against the post
//  'unavailable'  server or network trouble, which one difficult post can also cause
//  'post'         this post
const NETWORK=/fetch failed|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|socket|aborted/i;
function failure(e){
 if(e instanceof Anthropic.APIError){
  if([401,402,403,404,429].includes(e.status)||/credit balance|billing/i.test(e.message))return 'refused';
  return !e.status||e.status>=500?'unavailable':'post';
 }
 if(e instanceof ApiError){
  // Google answers an invalid key with status 400
  if([401,402,403,404,429].includes(e.status)||/API key|API_KEY|billing|quota/i.test(e.message))return 'refused';
  return e.status>=500?'unavailable':'post';
 }
 return e?.name==='AbortError'||NETWORK.test(`${e?.message} ${e?.cause?.code}`)?'unavailable':'post';
}
const timedOut=e=>e instanceof Anthropic.APIConnectionTimeoutError||e?.name==='AbortError';
const isApiError=e=>e instanceof Anthropic.APIError||e instanceof ApiError;

module.exports={MODELS,PROVIDERS,RETRIES,lineup,provider,keySet,ready,cost,nextCallCost,json,count,write,failure,timedOut,isApiError};
