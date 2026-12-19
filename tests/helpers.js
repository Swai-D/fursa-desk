// Starts the real server against a throwaway database, which is wiped first.
const {spawn}=require('node:child_process'),path=require('node:path'),{Client}=require('pg');
const DB=process.env.TEST_DATABASE_URL;
const OWNER={email:'owner@example.com',password:'Kilimanjaro-4821!'};
const PLATFORM={email:'platform@example.com',password:'Pw-'+require('node:crypto').randomBytes(9).toString('base64url')+'-aA1!'};

async function sql(text,params){
 const c=new Client({connectionString:DB});await c.connect();
 try{return (await c.query(text,params)).rows}finally{await c.end()}
}
async function startServer(){
 // a separate variable on purpose: DATABASE_URL is never touched by tests
 if(!DB)throw new Error('Set TEST_DATABASE_URL to an empty PostgreSQL database. The tests delete everything in it.');
 await sql('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
 const child=spawn(process.execPath,['server.js'],{cwd:path.join(__dirname,'..'),stdio:['ignore','pipe','pipe'],
  env:{...process.env,DATABASE_URL:DB,JWT_SECRET:'test-secret-that-is-long-enough-000000',ADMIN_NAME:'Davy',ADMIN_EMAIL:OWNER.email,ADMIN_PASSWORD:OWNER.password,PLATFORM_ADMIN_EMAIL:PLATFORM.email,PLATFORM_ADMIN_PASSWORD:PLATFORM.password,NODE_ENV:'test',PORT:'0'}});
 let log='';
 const port=await new Promise((resolve,reject)=>{
  const read=d=>{log+=d;const m=log.match(/running on port (\d+)/);if(m)resolve(m[1])};
  child.stdout.on('data',read);child.stderr.on('data',read);
  child.on('exit',code=>reject(new Error(`Server stopped (${code}):\n${log}`)));
  setTimeout(()=>reject(new Error('Server did not start:\n'+log)),20000).unref();
 });
 // tests that are not about the welcome pop-up should not be blocked by it
 await sql('UPDATE users SET seen_welcome=TRUE');
 return {base:`http://127.0.0.1:${port}/`,stop:()=>child.kill(),exited:new Promise(r=>child.on('exit',r)),log:()=>log};
}
// A small API client that keeps its own cookie, like one browser.
function client(base){
 let cookie='';
 const call=async(method,url,body,headers={})=>{
  const form=body instanceof FormData,raw=typeof body==='string';
  const res=await fetch(base+url,{method,redirect:'manual',headers:{...(cookie?{cookie}:{}),...(body&&!form?{'content-type':'application/json'}:{}),...headers},body:body&&!form&&!raw?JSON.stringify(body):body});
  const set=res.headers.get('set-cookie');if(set)cookie=set.split(';')[0];
  const text=await res.text();let data=text;try{data=JSON.parse(text)}catch{}
  return {status:res.status,data,headers:res.headers};
 };
 return {cookie:()=>cookie,call,get:u=>call('GET',u),post:(u,b,h)=>call('POST',u,b,h),patch:(u,b)=>call('PATCH',u,b),del:u=>call('DELETE',u),
  signIn:(email,password)=>call('POST','api/login',{email,password})};
}
// Technical settings are now set by the platform admin. This returns a function that does it for one workspace (default: the first).
async function techSetter(base,org=1){
 const p=client(base);await p.signIn(PLATFORM.email,PLATFORM.password);
 return body=>p.call('PUT',`api/platform/workspaces/${org}/settings`,body);
}
module.exports={startServer,client,sql,OWNER,PLATFORM,techSetter};
