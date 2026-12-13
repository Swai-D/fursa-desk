const fs=require('fs'),path=require('path');
const {Pool,types}=require('pg');
types.setTypeParser(1082,v=>v);      // DATE stays "YYYY-MM-DD"; no time zone shifts
types.setTypeParser(1700,v=>+v);     // NUMERIC as a number
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.PGSSL==='true'?{rejectUnauthorized:false}:false});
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
const migrate=()=>pool.query(fs.readFileSync(path.join(__dirname,'schema.sql'),'utf8'));
module.exports={pool,q,one,tx,logged,migrate};
