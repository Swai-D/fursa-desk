// One workspace must never read or change another's data. This test reads the source code and fails when a
// query on workspace data does not name the workspace. A query that is truly global says so in a comment
// inside the SQL: /* global: the reason */ (at least 20 characters).
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path');
const {startServer,sql}=require('./helpers');

// every table that holds workspace data
const TABLES=['users','sources','raw_posts','opportunities','checklist_items','notes','documents','drafts','audit_log','settings','ai_usage','ingest_runs','workspace_payments','alert_log','whatsapp_codes','message_log'];
const ROOT=path.join(__dirname,'..'),DIRS=['.','routes','ingest'];

// a quoted string that uses one of the tables after FROM, JOIN, UPDATE, INTO or DELETE FROM
const USES=new RegExp(`\\b(?:FROM|JOIN|UPDATE|INTO)\\s+(${TABLES.join('|')})\\b`,'gi');
const STRING=/`(?:\\[\s\S]|[^`\\])*`|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g;
function scan(source){
 const bad=[];
 for(const m of source.matchAll(STRING)){
  const text=m[0],tables=[...text.matchAll(USES)].map(x=>x[1].toLowerCase());
  if(!tables.length)continue;
  const reason=text.match(/\/\*\s*global:([^*]*)\*\//);
  if(reason){if(reason[1].trim().length<20)bad.push({text,why:'a global reason must be at least 20 characters'});continue}
  if(!/organization_id/.test(text))bad.push({text,why:`uses ${[...new Set(tables)].join(', ')} without organization_id`});
 }
 return bad;
}
const files=()=>DIRS.flatMap(d=>fs.readdirSync(path.join(ROOT,d)).filter(f=>f.endsWith('.js')).map(f=>path.join(ROOT,d,f)));

test('every query on workspace data names the workspace',()=>{
 const loose=files().flatMap(f=>scan(fs.readFileSync(f,'utf8')).map(b=>`${path.relative(ROOT,f)}: ${b.why}: ${b.text.replace(/\s+/g,' ').slice(0,90)}`));
 assert.deepStrictEqual(loose,[],'Add organization_id to the query, or mark it /* global: reason */');
});

test('the scanner catches a forgotten filter and accepts scoped or marked queries',()=>{
 assert.strictEqual(scan("q('SELECT * FROM opportunities WHERE id=$1',[x])").length,1);
 assert.strictEqual(scan("q(`UPDATE notes SET body=$1 WHERE id=$2`,[a,b])").length,1);
 assert.strictEqual(scan("q('DELETE FROM sources WHERE id=$1',[x])").length,1);
 assert.strictEqual(scan("q('SELECT 1 FROM documents d JOIN users u ON u.id=d.uploaded_by WHERE d.organization_id=$1',[x])").length,0);
 assert.strictEqual(scan("q('/* global: sign-in finds a person by email, unique everywhere */ SELECT * FROM users WHERE email=$1',[x])").length,0);
 assert.strictEqual(scan("q('/* global: short */ SELECT * FROM users',[x])").length,1);
 assert.strictEqual(scan("q('SELECT * FROM organizations WHERE id=$1',[x])").length,0);
 assert.strictEqual(scan("q('SELECT * FROM auth_sessions WHERE id=$1',[x])").length,0);
});

test('every table that holds workspace data has a workspace column, and none is missing from the list',async()=>{
 const server=await startServer();
 try{
  const tables=(await sql("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'")).map(r=>r.table_name);
  const withOrg=new Set((await sql("SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='organization_id' AND is_nullable='NO'")).map(r=>r.table_name));
  // tables that are not workspace data, each for a reason: the workspaces themselves, sessions (belong to a person), the migration record
  const NOT_OWNED=['organizations','auth_sessions','schema_migrations','platform_secrets']; // platform_secrets: the keys of the whole app, not a workspace's data;
  assert.deepStrictEqual(tables.filter(t=>!NOT_OWNED.includes(t)&&!withOrg.has(t)),[],'a table without a required organization_id: add it, or list it in NOT_OWNED with a reason');
  assert.deepStrictEqual([...withOrg].filter(t=>!TABLES.includes(t)).sort(),[],'a table with organization_id that this test does not scan: add it to TABLES');
 }finally{server.stop()}
});
