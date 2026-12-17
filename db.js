const fs=require('fs'),path=require('path');
const {Pool,types}=require('pg');
types.setTypeParser(1082,v=>v);      // DATE stays "YYYY-MM-DD"; no time zone shifts
types.setTypeParser(1700,v=>+v);     // NUMERIC as a number
// room for the runs allowed at once (ingest/run.js) plus the pages; a wait that is too long fails instead of freezing everything
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:20,connectionTimeoutMillis:20000,ssl:process.env.PGSSL==='true'?{rejectUnauthorized:false}:false});
pool.on('error',e=>console.error('Database connection error:',e.message));
const q=(text,params)=>pool.query(text,params).then(r=>r.rows);
const one=async(text,params)=>(await q(text,params))[0];
// Several statements that must all happen or none: tx(async run=>{...})
async function tx(work){
 const client=await pool.connect();
 try{await client.query('BEGIN');const result=await work((t,p)=>client.query(t,p).then(r=>r.rows));await client.query('COMMIT');return result}
 catch(e){await client.query('ROLLBACK').catch(()=>{});throw e}
 finally{client.release()}
}
// One change and its audit row, saved together: change(sql, params, fn that writes the audit row)
const logged=(text,params,record)=>tx(async run=>{const [row]=await run(text,params);if(row)await record(row,run);return row});
// schema.sql creates what is missing and runs on every start. Numbered files in migrations/ change what exists:
// each runs once, in a transaction, and is recorded. The lock stops two copies of the app (during a deploy) from racing.
async function migrate(){
 await pool.query(fs.readFileSync(path.join(__dirname,'schema.sql'),'utf8'));
 const client=await pool.connect();
 try{
  if(+(await client.query('SHOW server_version_num')).rows[0].server_version_num<150000)throw new Error('PostgreSQL 15 or newer is needed.');
  await client.query('SELECT pg_advisory_lock(99)');
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY,applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const dir=path.join(__dirname,'migrations');
  for(const file of fs.readdirSync(dir).filter(f=>f.endsWith('.sql')).sort()){
   if((await client.query('SELECT 1 FROM schema_migrations WHERE name=$1',[file])).rows.length)continue;
   try{await client.query('BEGIN');await client.query(fs.readFileSync(path.join(dir,file),'utf8'));await client.query('INSERT INTO schema_migrations(name) VALUES($1)',[file]);await client.query('COMMIT')}
   catch(e){await client.query('ROLLBACK').catch(()=>{});throw new Error(`Migration ${file} failed: ${e.message}`)}
  }
 }finally{await client.query('SELECT pg_advisory_unlock(99)').catch(()=>{});client.release()}
}
module.exports={pool,q,one,tx,logged,migrate};
