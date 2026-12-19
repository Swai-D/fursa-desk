// Fursa Desk pages. All data comes from the API; nothing is kept in the browser.
(function(){
const STAGES=['Reviewing','Applying','Submitted','Won','Rejected']; // the board; Inbox and Dismissed live on the Inbox page
const TONE={Inbox:'secondary',Reviewing:'info',Applying:'warning',Submitted:'primary',Won:'success',Rejected:'danger',Dismissed:'secondary'};
const HEX={Inbox:'#74788d',Reviewing:'#50a5f1',Applying:'#f1b44c',Submitted:'#556ee6',Won:'#34c38f',Rejected:'#f46a6a',Dismissed:'#adb5bd'};
const SOON=14; // a deadline this many days away, or closer, needs attention

// Dates are plain "YYYY-MM-DD" strings read as local days, never as UTC.
const pad=n=>String(n).padStart(2,'0');
const iso=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const toDate=s=>{const[y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const left=s=>Math.round((toDate(s)-toDate(iso(new Date())))/864e5);
const fmtDay=d=>d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
const fmt=s=>s?fmtDay(toDate(s)):'no deadline';
const size=n=>n<1024?n+' B':n<1048576?Math.round(n/1024)+' KB':(n/1048576).toFixed(1)+' MB';
const amount=o=>o.amount!=null?`${o.currency||''} ${Number(o.amount).toLocaleString('en-US')}`.trim()+(o.amount_note?' · '+o.amount_note:''):o.amount_note||'Amount not stated';

const $=s=>document.querySelector(s);
const esc=t=>String(t??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const query=name=>new URLSearchParams(location.search).get(name)||'';

// What the current page needs, as last read from the server.
let ALERTS={fit:true,deadlines:true,emailOn:false};
let ME,ALL=[],ONE=null,FILES=[],FOUND=[],SETTINGS,SOURCES=[],COLLECT,DRAFTS,ONBOARD,PLATFORM=[],USAGE=null,KEYS={keys:[],canStore:false},COSTS=null;
const canWrite=()=>ME.role!=='viewer';
const mineOrOwner=userId=>canWrite()&&(ME.role==='owner'||userId===ME.id);

async function api(method,url,body){
 const form=body instanceof FormData;
 let res;
 try{res=await fetch(url,{method,headers:body&&!form?{'Content-Type':'application/json'}:{},body:body&&!form?JSON.stringify(body):body})}
 catch(e){throw new Error('Cannot reach the server. Check your connection and try again.')}
 const data=await res.json().catch(()=>({}));
 if(res.status===401||data.code==='PASSWORD_CHANGE_REQUIRED'){dispatchEvent(new CustomEvent('fursa:leave',{detail:'lock'}));location.href='login.html';return new Promise(()=>{})}
 if(!res.ok)throw Object.assign(new Error(data.error||'The server could not complete the request. Try again.'),{status:res.status});
 return data;
}
async function everything(search=''){
 const list=[];
 for(;;){
  const {total,items}=await api('GET',`api/opportunities?limit=200&offset=${list.length}${search?'&q='+encodeURIComponent(search):''}`);
  list.push(...items);
  if(!items.length||list.length>=total)return list;
 }
}
async function load(){
 const page=$('#page').dataset.page;
 ME=ME||await api('GET','api/me');
 if(page==='platform'){[PLATFORM,USAGE,KEYS]=await Promise.all(['api/platform/workspaces','api/platform/usage','api/platform/keys'].map(u=>api('GET',u)));ALL=[];return}
 ALL=await everything();
 if(page==='opportunity')ONE=await api('GET','api/opportunities/'+encodeURIComponent(query('id'))).catch(e=>{if([400,404].includes(e.status))return null;throw e});
 if(page==='opportunity'&&ONE){DRAFTS=await api('GET',`api/opportunities/${ONE.id}/drafts`);bringBack()}
 if(page==='dash'&&isOwner())ONBOARD=await api('GET','api/onboarding').catch(()=>null);
 if(page==='settings')[SETTINGS,SOURCES,COLLECT,ALERTS,COSTS]=await Promise.all(['api/settings','api/sources','api/ingest','api/me/alerts','api/usage'].map(u=>api('GET',u)));
 if(page==='docs')FILES=await api('GET','api/documents?library=1');
 if(page==='search')FOUND=query('q').trim()?await everything(query('q').trim()):[];
}

const inboxItems=()=>ALL.filter(i=>i.stage==='Inbox');
const boardItems=()=>ALL.filter(i=>STAGES.includes(i.stage));
// soonest first; no deadline goes last
const byDue=list=>[...list].sort((a,b)=>(a.deadline||'9999').localeCompare(b.deadline||'9999')||a.id-b.id);
const badge=(text,tone)=>`<span class="badge bg-${tone}-subtle text-${tone}">${text}</span>`;
const dueBadge=d=>{if(!d)return badge('No deadline','secondary');const n=left(d);return badge(n<0?'Closed':n===0?'Due today':n===1?'1 day left':n+' days left',n<0?'secondary':n<=14?'danger':n<=30?'warning':'success')};
const stageBadge=s=>badge(s,TONE[s]);
// Only opportunities not yet submitted can be closing or overdue.
// Only opportunities not yet submitted can be closing or overdue.
const live=i=>['Reviewing','Applying'].includes(i.stage)&&!!i.deadline;
const closing=i=>live(i)&&left(i.deadline)>=0&&left(i.deadline)<=SOON;
const overdue=i=>live(i)&&left(i.deadline)<0;
// Deadline reminders (the bell): work not yet submitted that is closing or has passed,
// and Inbox items about to close before anyone has looked at them.
const INBOX_SOON=7;
const reminders=()=>byDue(ALL.filter(i=>closing(i)||overdue(i)||(i.stage==='Inbox'&&i.deadline&&left(i.deadline)>=0&&left(i.deadline)<=INBOX_SOON)));
function bell(){
 const list=reminders(),count=$('#bell-count');
 count.hidden=!list.length;count.textContent=list.length>99?'99+':list.length;
 $('#bell').setAttribute('aria-label',list.length?plural(list.length,'reminder'):'Reminders');
 $('#bell-list').innerHTML=list.map(i=>`<a class="dropdown-item text-wrap" href="${link(i)}"><span class="d-block fw-semibold">${esc(i.title)}</span><span class="d-flex justify-content-between gap-2 small"><span class="text-muted">${i.stage==='Inbox'?'Waiting in Inbox':i.stage} · ${fmt(i.deadline)}</span>${dueBadge(i.deadline)}</span></a>`).join('')||'<div class="px-3 py-2 text-muted small">No deadline needs you right now.</div>';
}

// A calendar file, so the phone reminds even when Fursa Desk is closed.
const icsText=s=>String(s??'').replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/([,;])/g,'\\$1');
// calendar files limit a line to 75 bytes; longer ones continue after a space
const icsLine=line=>{let out='',n=0;for(const c of line){const b=new TextEncoder().encode(c).length;if(n+b>74){out+='\r\n ';n=1}out+=c;n+=b}return out};
function calendarFile(i){
 const day=s=>s.replace(/-/g,''),next=toDate(i.deadline);next.setDate(next.getDate()+1);
 const alarm=before=>['BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:'+icsText('Deadline: '+i.title),'TRIGGER:'+before,'END:VALARM'];
 return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Odessa Lab//Fursa Desk//EN','BEGIN:VEVENT',`UID:fursa-${i.id}@${location.hostname}`,
  'DTSTAMP:'+new Date().toISOString().replace(/[-:]|\.\d+/g,''),'DTSTART;VALUE=DATE:'+day(i.deadline),'DTEND;VALUE=DATE:'+day(iso(next)),
  'SUMMARY:'+icsText('Deadline: '+i.title),'DESCRIPTION:'+icsText(i.organisation+'\n'+new URL(link(i),location.href).href),
  ...alarm('-P6DT15H'),...alarm('-PT15H'),   // 09:00, a week before and the day before
  'END:VEVENT','END:VCALENDAR'].map(icsLine).join('\r\n')+'\r\n';
}
function save(name,text,type){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
const fileName=title=>title.replace(/[^\p{L}\p{N} _-]+/gu,'').trim().slice(0,80);
const plural=(n,word,many=word+'s')=>`${n} ${n===1?word:many}`;
const fitBadge=i=>i.fit_score==null?'':badge('Fit '+i.fit_score+'%','primary');
const empty=(text,action='')=>`<div class="fd-empty">${text}${action?`<div class="mt-3">${action}</div>`:''}</div>`;

// Page header: title, one line of context and the page's main action (as in BRELA Desk).
const title=(h,sub,action='')=>`<div class="row"><div class="col-12"><div class="page-title-box d-sm-flex align-items-center justify-content-between gap-3">
 <div><h4 class="mb-1 font-size-18">${h}</h4><p class="text-muted mb-2 mb-sm-0">${sub}</p></div><div class="flex-shrink-0">${action}</div></div></div></div>`;
const newButton=()=>canWrite()?'<button type="button" class="btn btn-primary" data-new><i class="bx bx-plus me-1"></i>New opportunity</button>':'';
const card=(heading,body,cls='')=>`<div class="card ${cls}"><div class="card-body">${heading?`<h5 class="card-title mb-3">${heading}</h5>`:''}${body}</div></div>`;
const link=i=>'opportunity.html?id='+i.id;
// a link taken from a post: show where it really goes before anyone follows it
const outside=(url,label,cls='')=>`<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
const host=url=>{try{return new URL(url).host}catch{return url}};
const from=i=>i.source_url?` · from ${i.source_author?'@'+esc(i.source_author):'Instagram'} (${outside(i.source_url,'view post')})`:'';

const row=i=>`<a class="dx-row" href="${link(i)}"><span class="dx-stripe" style="background:${HEX[i.stage]}"></span>
 <span class="dx-main"><span class="d-block fw-semibold text-body">${esc(i.title)}</span><span class="d-block text-muted small">${esc(i.organisation)} · ${esc(amount(i))}</span></span>
 <span class="dx-end">${stageBadge(i.stage)}<span class="dx-due ${i.deadline&&left(i.deadline)<0?'late':'now'}">${!i.deadline?'No deadline':left(i.deadline)<0?'Deadline passed':left(i.deadline)===0?'Due today':plural(left(i.deadline),'day')+' left'}</span></span></a>`;

// Getting started: every step is read from the real data. Only the owner sees it.
function started(){
 if(!isOwner()||!ONBOARD)return '';
 const ask=ONBOARD.setupNeeded?`<div class="alert alert-primary d-flex flex-wrap gap-2 align-items-center justify-content-between mb-3" role="status"><span><b>Tell Fursa Desk about you.</b> Answer a few questions (about 3 minutes) and it writes your profile. The AI uses it to score every opportunity.</span><span><button type="button" class="btn btn-sm btn-primary" id="setup-open">Start</button> <button type="button" class="btn btn-sm btn-light" id="setup-later">Not now</button></span></div>`:'';
 return ask+startedList();
}
function startedList(){
 const list=ONBOARD.steps,done=list.filter(x=>x.done).length,all=done===list.length;
 if(ONBOARD.hidden)return all?'':'<p class="small mb-3"><button type="button" class="btn btn-link p-0" id="guide-show"><i class="bx bx-rocket me-1"></i>Show the getting-started checklist</button></p>';
 const row=x=>`<li class="list-group-item d-flex gap-3 px-0 align-items-start"><i class="bx ${x.done?'bxs-check-circle text-success':'bx-circle text-muted'} font-size-22 mt-1" aria-hidden="true"></i><div class="flex-grow-1"><a class="fw-semibold ${x.done?'text-muted text-decoration-line-through':''}" href="${x.href}"><span class="visually-hidden">${x.done?'Done: ':'To do: '}</span>${esc(x.title)}</a>${x.done?'':`<div class="small text-muted">${esc(x.hint)}</div>`}</div></li>`;
 return card(`<span class="d-flex justify-content-between align-items-center gap-2"><span><i class="bx bx-rocket me-1"></i>${all?'You are all set':'Getting started'} <span class="text-muted fw-normal small">${done} of ${list.length} done</span></span><button type="button" class="btn btn-sm btn-light" id="guide-hide">Hide</button></span>`,
  `<div class="progress mb-2" style="height:6px" role="progressbar" aria-label="Getting started progress" aria-valuenow="${done}" aria-valuemin="0" aria-valuemax="${list.length}"><div class="progress-bar" style="width:${done/list.length*100}%"></div></div><ul class="list-group list-group-flush">${list.map(row).join('')}</ul>`);
}
const WELCOME={
 owner:['You can do everything: change settings, watch Instagram accounts, manage people, and delete.','Start with the getting-started checklist on this page.'],
 member:['You can add and edit opportunities, checklists, notes, documents and drafts.','Settings and deleting belong to an owner.'],
 viewer:['You can read everything but not change it.','Ask an owner if you need to edit.']};
function welcome(){
 const [what,next]=WELCOME[ME.role]||WELCOME.viewer;
 // shown once: it counts as seen the moment it appears
 api('POST','api/me/guide',{welcomeSeen:true}).catch(e=>console.warn(e.message));ME.seenWelcome=true;
 dialog(`Welcome, ${esc(ME.name.split(' ')[0])}`,`<p>Fursa Desk finds funding and competition announcements, helps you decide which to chase, and keeps every application in one place.</p><p>You are <b>${esc({owner:'an owner',member:'a member',viewer:'a viewer'}[ME.role]||ME.role)}</b>. ${esc(what)}</p><p class="mb-2"><b>How it works</b></p><ol class="mb-3"><li>Posts are collected into your <b>Inbox</b>.</li><li>You add the good ones to the <b>pipeline</b> and work through the stages.</li><li>The AI can draft an application. <b>You</b> read it and submit it yourself.</li></ol><p class="mb-2">${esc(next)}</p><p class="mb-0 text-muted">Need a hand? The <b>?</b> in the top bar opens <a href="help.html">Help</a>.</p>`,'Got it',async()=>{});
}
// The plan, in words: a warning only when something needs doing.
const DAYFMT=d=>d?new Date(d).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Africa/Dar_es_Salaam'}):'-';
function banner(){
 const w=ME?.workspace;if(!w||ME.platformAdmin)return '';
 const contact=w.contact?` Contact: ${esc(w.contact)}.`:' Contact Odessa Lab.';
 const box=(tone,text)=>`<div class="alert alert-${tone} mb-3" role="status"><i class="bx bx-info-circle me-1" aria-hidden="true"></i>${text}</div>`;
 if(w.state==='trial'&&w.daysLeft<=7)return box('info',`Free trial: ${plural(w.daysLeft,'day')} left. It ends on ${DAYFMT(w.endsAt)}.${contact}`);
 if(w.state==='active'&&w.endsAt&&w.daysLeft<=7)return box('info',`Your plan ends on ${DAYFMT(w.endsAt)}.${contact}`);
 if(w.state==='grace')return box('warning',`Your plan ended on ${DAYFMT(w.endsAt)}. Everything works until ${DAYFMT(w.readOnlyFrom)}. After that the workspace is read-only.${contact}`);
 if(w.state==='readonly')return box('danger',`This workspace is read-only. You can read and download, but nothing can change or run until payment is confirmed. It locks on ${DAYFMT(w.lockedFrom)}. Nothing is deleted.${contact}`);
 return '';
}
// Odessa Lab's page: counts and dates for each customer workspace, never their opportunities.
const STATE={active:['Active','success'],trial:['Trial','info'],grace:['Grace period','warning'],readonly:['Read-only','warning'],locked:['Locked','danger'],off:['Switched off','secondary']};
const planNote=s=>{const p=s.plan||{},bits=[p.maxSources!==undefined&&`${p.maxSources} sources`,p.runsPerDay!==undefined&&`${p.runsPerDay} runs a day`,p.dailyUsd!==undefined&&`US$ ${p.dailyUsd} a day for AI`,p.monthlyUsd!==undefined&&`US$ ${p.monthlyUsd} a month for AI`].filter(Boolean);
 return bits.length?`<p class="small text-muted">Your plan allows up to ${bits.join(', ')}. Ask Odessa Lab if you need more.</p>`:''};
// Keys of the whole app. Typed here, saved encrypted, never shown again.
function keysCard(){
 const rows=KEYS.keys.map(k=>`<tr><td><div class="fw-semibold">${esc(k.label)}</div><div class="small text-muted">${esc(k.use)}</div></td>
  <td>${k.set?badge(k.source==='page'?'Set on this page':'Set on the server','success'):badge('Missing','warning')}${!k.secret&&k.value?`<div class="small text-muted text-break">${esc(k.value)}</div>`:''}${k.updatedAt?`<div class="small text-muted">${DAYFMT(k.updatedAt)}</div>`:''}</td>
  <td class="text-end text-nowrap"><button type="button" class="btn btn-sm btn-light" data-key-set="${k.name}" ${KEYS.canStore?'':'disabled'}>${k.set?'Change':'Add'}</button>${k.source==='page'?` <button type="button" class="btn btn-sm btn-light" data-key-clear="${k.name}">Remove</button>`:''}</td></tr>`).join('');
 return card('Keys and server settings',`<p class="text-muted small">${KEYS.canStore?'A key is saved encrypted and never shown again, so write it down somewhere safe first. A value set in Railway is used when none is saved here. Remove deletes only the saved value.':'<b>Saving keys here is off.</b> Set ENCRYPTION_KEY on the server (32 characters or more) and restart. Until then keys are read from the server variables.'}</p><div class="table-responsive"><table class="table align-middle mb-0"><tbody>${rows}</tbody></table></div>`);
}
function platform(){
 const badge=s=>{const [t,c]=STATE[s]||[s,'secondary'];return `<span class="badge bg-${c}-subtle text-${c}">${t}</span>`};
 const row=w=>`<tr><td><div class="fw-semibold">${esc(w.name)}${w.signup==='self'?' <span class="badge bg-info-subtle text-info ms-1">Self sign-up</span>':''}</div><div class="small text-muted">${w.owners.map(o=>esc(o.email)).join(', ')}</div></td>
  <td>${badge(w.state)}</td><td>${DAYFMT(w.paid_until||w.trial_ends_at)}<div class="small text-muted">${w.paid_until?'paid until':w.trial_ends_at?'trial ends':'no end date'}</div></td>
  <td>${w.people}</td><td>${w.opportunities}</td><td>$${w.spent_today_usd.toFixed(2)}<div class="small text-muted">$${w.spent_month_usd.toFixed(2)} this month</div></td><td>${w.last_active?DAYFMT(w.last_active):'Never'}</td>
  <td class="text-end text-nowrap"><button type="button" class="btn btn-sm btn-light" data-ws-pay="${w.id}">Payment</button>
  <button type="button" class="btn btn-sm btn-light" data-ws-limits="${w.id}">Limits</button>
  <button type="button" class="btn btn-sm btn-light" data-ws-settings="${w.id}">Settings</button>
  ${w.paid_until?'':`<button type="button" class="btn btn-sm btn-light" data-ws-trial="${w.id}">Extend trial</button>`}
  <button type="button" class="btn btn-sm btn-light" data-ws-reset="${w.id}">Reset owner password</button>
  ${w.status==='active'?`<button type="button" class="btn btn-sm btn-outline-danger" data-ws-off="${w.id}">Switch off</button>`:`<button type="button" class="btn btn-sm btn-outline-success" data-ws-on="${w.id}">Switch on</button>`}</td></tr>`;
 return title('Workspaces',`Customers of Fursa Desk. You see counts and dates, never their opportunities. AI spend today, everyone together: US$ ${USAGE.todayUsd.toFixed(2)} of US$ ${USAGE.ceilingUsd.toFixed(2)}.`,'<button type="button" class="btn btn-primary" id="ws-new"><i class="bx bx-plus me-1"></i>New workspace</button>')
  +keysCard()+card('',PLATFORM.length?`<div class="table-responsive"><table class="table align-middle mb-0"><thead><tr><th>Workspace</th><th>Plan</th><th>Date</th><th>People</th><th>Opportunities</th><th>AI cost</th><th>Last active</th><th></th></tr></thead><tbody>${PLATFORM.map(row).join('')}</tbody></table></div>`:empty('No customer workspaces yet'));
}
function platformWidgets(){
 const el=$('#page'),named=id=>PLATFORM.find(w=>w.id===+id);
 const field=(name,label,type='text',extra='',value='')=>`<div class="mb-3"><label class="form-label" for="w-${name}">${label}</label><input class="form-control" id="w-${name}" name="${name}" type="${type}" value="${esc(value)}" ${extra}></div>`;
 $('#ws-new').onclick=()=>dialog('New workspace',
  field('name','Workspace name','text','maxlength="100" required')+field('ownerName','Owner name','text','maxlength="100" required')+field('ownerEmail','Owner email','email','maxlength="200" required autocapitalize="off"')+field('trialDays','Free trial (days)','number','min="1" max="90"','30'),'Create',async d=>{
  const v=k=>String(d.get(k)||'').trim();
  if(!v('name')||!v('ownerName')||!v('ownerEmail'))return 'Fill in the name, the owner and the email.';
  const made=await api('POST','api/platform/workspaces',{name:v('name'),ownerName:v('ownerName'),ownerEmail:v('ownerEmail'),trialDays:+v('trialDays')});
  await refresh();
  dialog('Workspace created',`<p>Send these to ${esc(made.ownerEmail)}. The password is shown <b>only once</b>. They must choose a new one at first sign-in.</p><label class="form-label" for="w-pass">Temporary password</label><input class="form-control font-monospace" id="w-pass" readonly value="${esc(made.temporaryPassword)}">`,'Done',async()=>{});
 });
 el.querySelectorAll('[data-ws-pay]').forEach(x=>x.onclick=()=>{const w=named(x.dataset.wsPay);
  dialog(`Payment for ${esc(w.name)}`,field('amountTzs','Amount (TZS)','number','min="1" step="1" required')+field('method','Method','text','maxlength="40" required list="w-methods" autocomplete="off"')+'<datalist id="w-methods"><option value="M-Pesa"><option value="Selcom"><option value="Bank"><option value="Cash"></datalist>'
   +field('reference','Receipt or reference','text','maxlength="100" required autocomplete="off"')+field('paidUntil','Paid until','date','required')+field('note','Note (optional)','text','maxlength="500"'),'Record payment',async d=>{
   const v=k=>String(d.get(k)||'').trim();
   if(!v('amountTzs')||!v('method')||!v('reference')||!v('paidUntil'))return 'Fill in the amount, method, reference and the date.';
   await api('POST',`api/platform/workspaces/${w.id}/payments`,{amountTzs:+v('amountTzs'),method:v('method'),reference:v('reference'),paidUntil:v('paidUntil'),note:v('note')||undefined});
   await refresh();toast('Payment recorded');
  });
 });
 el.querySelectorAll('[data-ws-limits]').forEach(x=>x.onclick=()=>{const w=named(x.dataset.wsLimits),l=w.limits||{};
  dialog(`Limits for ${esc(w.name)}`,'<p class="small text-muted">What this workspace may use. Its owner can only go lower. Empty means no limit from you.</p>'
   +[['maxSources','Sources','1','50','1'],['runsPerDay','Runs per day','1','24','1'],['postsPerSource','Posts per source','1','50','1'],['dailyUsd','AI limit per day (US$)','0.05','100','0.01'],['monthlyUsd','AI limit per month (US$)','0.05','2000','0.01'],['draftsAtOnce','Drafts at once','1','5','1'],['whatsappPerDay','WhatsApp messages per day','0','500','1']]
    .map(([k,t,min,max,step])=>field(k,t,'number',`min="${min}" max="${max}" step="${step}"`,l[k]??'')).join(''),'Save limits',async d=>{
   const body={};for(const k of ['maxSources','runsPerDay','postsPerSource','dailyUsd','monthlyUsd','draftsAtOnce','whatsappPerDay']){const v=String(d.get(k)||'').trim();if(v!=='')body[k]=+v;else if(l[k]!==undefined)body[k]=null}
   await api('POST',`api/platform/workspaces/${w.id}/limits`,body);await refresh();toast('Limits saved');
  });
 });
 el.querySelectorAll('[data-key-set]').forEach(x=>x.onclick=()=>{const k=KEYS.keys.find(y=>y.name===x.dataset.keySet);
  dialog(`${k.set?'Change':'Add'}: ${esc(k.label)}`,`<p class="small text-muted">${esc(k.use)}. ${k.secret?'It is saved encrypted and cannot be shown again.':''}</p>`+field('value',k.secret?'New value':'Value',k.secret?'password':'text','maxlength="400" required autocomplete="off" autocapitalize="off" spellcheck="false"',k.secret?'':k.value||''),'Save',async d=>{
   const v=String(d.get('value')||'').trim();if(!v)return 'Enter the value.';
   await api('PUT','api/platform/keys/'+k.name,{value:v});await refresh();toast('Saved');
  });
 });
 el.querySelectorAll('[data-key-clear]').forEach(x=>x.onclick=()=>{const k=KEYS.keys.find(y=>y.name===x.dataset.keyClear);
  dialog('Remove the saved value?',`<p class="mb-0">${esc(k.label)}: the value saved on this page is deleted. ${k.source==='page'?'The app then uses the server variable if there is one, or stops using it.':''}</p>`,'Remove',async()=>{
   await api('DELETE','api/platform/keys/'+k.name);await refresh();toast('Removed');
  },true);
 });
 el.querySelectorAll('[data-ws-settings]').forEach(x=>x.onclick=async()=>{
  const w=named(x.dataset.wsSettings);let r;
  try{r=await api('GET',`api/platform/workspaces/${w.id}/settings`)}catch(e){return toast(e.message,'error')}
  const s=r.settings,models=r.models.map(m=>[m.id,`${m.label} (${m.provider})`]),none=[['','None (no backup)']];
  const sel=(name,label,opts)=>`<div class="mb-3"><label class="form-label" for="w-${name}">${label}</label><select class="form-select" id="w-${name}" name="${name}">${opts.map(([v,t])=>`<option value="${esc(v)}" ${String(v)===String(s[name])?'selected':''}>${esc(t)}</option>`).join('')}</select></div>`;
  const hours=Object.entries({...HOURS,...(HOURS[s.intervalHours]?{}:{[s.intervalHours]:`Every ${s.intervalHours} hours`})});
  dialog(`Settings for ${esc(w.name)}`,'<p class="small text-muted">The owner cannot change these. Plan limits (Limits button) still apply: a value above them is refused.</p>'
   +sel('model','Model that reads posts',models)+sel('backupModel','Backup for reading posts',[...none,...models])+sel('draftModel','Model that writes drafts',models)+sel('backupDraftModel','Backup for drafts',[...none,...models])
   +sel('intervalHours','Collect automatically',hours)
   +[['runsPerDay','Most runs in a day','1','24','1'],['postsPerSource','Posts per account or hashtag','1','50','1'],['maxAgeDays','Look back (days)','1','90','1'],['dailyCapUsd','Daily AI limit (US$)','0','100','0.1']]
    .map(([k,t,min,max,step])=>field(k,t,'number',`min="${min}" max="${max}" step="${step}" required`,s[k])).join(''),'Save settings',async d=>{
   const body={};for(const k of ['model','backupModel','draftModel','backupDraftModel'])body[k]=String(d.get(k)||'');
   for(const k of ['intervalHours','runsPerDay','postsPerSource','maxAgeDays','dailyCapUsd'])body[k]=Number(d.get(k));
   await api('PUT',`api/platform/workspaces/${w.id}/settings`,body);await refresh();toast('Settings saved');
  },false,true);
 });
 el.querySelectorAll('[data-ws-trial]').forEach(x=>x.onclick=()=>{const w=named(x.dataset.wsTrial);
  dialog(`Extend the trial of ${esc(w.name)}`,field('days','Extra days','number','min="1" max="90" required','14'),'Extend',async d=>{
   await api('POST',`api/platform/workspaces/${w.id}/trial`,{days:+d.get('days')});await refresh();toast('Trial extended');
  });
 });
 el.querySelectorAll('[data-ws-reset]').forEach(x=>x.onclick=()=>{const w=named(x.dataset.wsReset);
  dialog(`Reset the password of ${esc(w.name)}`,field('ownerEmail','Owner email','email','maxlength="200" required autocapitalize="off"',w.owners[0]?.email||''),'Make new password',async d=>{
   const r=await api('POST',`api/platform/workspaces/${w.id}/reset-owner`,{ownerEmail:String(d.get('ownerEmail')||'').trim()});
   dialog('New temporary password',`<p>Send this to ${esc(r.ownerEmail)}. It is shown <b>only once</b>. The old password and all their sessions stopped working.</p><label class="form-label" for="w-pass">Temporary password</label><input class="form-control font-monospace" id="w-pass" readonly value="${esc(r.temporaryPassword)}">`,'Done',async()=>{});
  });
 });
 el.querySelectorAll('[data-ws-off]').forEach(x=>x.onclick=()=>{const w=named(x.dataset.wsOff);
  dialog('Switch this workspace off?',`<p class="mb-0">${esc(w.name)}: everyone is signed out now and cannot sign in. Nothing is deleted.</p>`,'Switch off',async()=>{
   await api('POST',`api/platform/workspaces/${w.id}/suspend`,{});await refresh();toast('Workspace switched off');
  },true);
 });
 el.querySelectorAll('[data-ws-on]').forEach(x=>x.onclick=()=>act(()=>api('POST',`api/platform/workspaces/${x.dataset.wsOn}/reactivate`,{}),'Workspace switched on'));
}
function dash(){
 const items=boardItems(),waiting=inboxItems();
 const count=s=>items.filter(i=>i.stage===s).length;
 const total=items.length+waiting.length;
 const attention=byDue(items.filter(i=>closing(i)||overdue(i)));
 const soon=items.filter(closing).length,late=items.filter(overdue).length;
 const stat=(label,n,note,icon,tone,href)=>{const pct=total?Math.round(n/total*100):0;return `<div class="col-6 col-md-4 col-xl"><div class="card dx-kpi mb-0 ${label==='Closing soon'&&n?'dx-alert':''}"><div class="card-body">
  <div class="d-flex align-items-center justify-content-between mb-3"><span class="dx-ic bg-${tone}-subtle text-${tone}"><i class="bx ${icon}"></i></span><span class="small fw-semibold text-${tone}" title="Share of all opportunities">${pct}%</span></div>
  <div class="dx-num">${n}</div><a class="d-block fw-medium text-body stretched-link" href="${href}">${label}</a><div class="text-muted small">${note}</div>
  <div class="dx-meter bg-${tone}-subtle"><span class="bg-${tone}" style="width:${pct}%"></span></div></div></div></div>`};
 const bar=items.length?`<div class="dx-bar" role="img" aria-label="Opportunities by stage: ${STAGES.map(s=>`${s} ${count(s)}`).join(', ')}">${STAGES.filter(count).map(s=>`<span style="flex:${count(s)};background:${HEX[s]}" title="${s}: ${count(s)}"></span>`).join('')}</div>
  <div class="dx-legend">${STAGES.map(s=>`<div class="dx-lg"><i style="background:${HEX[s]}"></i><div><div class="text-muted small">${s}</div><div><b>${count(s)}</b> <span class="text-muted small">${Math.round(count(s)/items.length*100)}%</span></div></div></div>`).join('')}</div>`:empty('No opportunities yet. Add one, or approve one from your Inbox.');
 const inbox=byDue(waiting).slice(0,5).map(i=>`<li class="list-group-item d-flex justify-content-between align-items-start px-0 gap-2"><div><div class="fw-semibold">${esc(i.title)}</div><div class="text-muted small">${esc(i.organisation)}</div></div>${fitBadge(i)}</li>`).join('');
 const hour=new Date().getHours();
 const need=soon?`<span class="text-danger fw-semibold">${plural(soon,'deadline is','deadlines are')} close</span>`:late?`<span class="text-danger fw-semibold">${plural(late,'deadline has','deadlines have')} passed</span>`:'no deadlines are close';
 return title(`Good ${hour<12?'morning':hour<17?'afternoon':'evening'}, ${esc(ME.name.split(' ')[0])}`,`${new Date().toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric'})} · ${need}`,newButton())
 +started()
 +`<div class="row g-3 mb-3">${stat('Inbox',waiting.length,'waiting for you','bx-envelope','primary','inbox.html')}${stat('Applying',count('Applying'),'being prepared','bx-edit','warning','pipeline.html')}${stat('Submitted',count('Submitted'),'waiting for a result','bx-send','info','pipeline.html')}${stat('Closing soon',soon,`${SOON} days or less`,'bx-alarm-exclamation','danger','pipeline.html?show=soon')}${stat('Won',count('Won'),'successful','bx-check-circle','success','pipeline.html')}</div>
 ${card('<span class="d-flex justify-content-between align-items-center">Pipeline <a href="pipeline.html" class="btn btn-sm btn-soft-primary">Open board</a></span>',bar)}
 <div class="row"><div class="col-xl-8">${card('Needs attention',`<p class="text-muted small">Not submitted yet, and closing within ${SOON} days or already closed</p>`+(attention.length?attention.map(row).join(''):empty('Nothing needs attention.')),'card-h-100')}</div>
 <div class="col-xl-4">${card('Waiting in Inbox',inbox?`<ul class="list-group list-group-flush">${inbox}</ul><a href="inbox.html" class="btn btn-primary mt-3">Review Inbox</a>`:empty('Inbox is clear. Claude will add new opportunities here.'),'card-h-100')}</div></div>`;
}

function inbox(){
 const cards=byDue(inboxItems()).map(i=>card('',`<div class="d-flex justify-content-between flex-wrap gap-2"><div><h5 class="mb-1"><a href="${link(i)}" class="text-body">${esc(i.title)}</a></h5><div class="text-muted">${esc(i.organisation)} · ${esc(amount(i))}${from(i)}</div></div><div>${dueBadge(i.deadline)} ${fitBadge(i)}</div></div>
  ${i.summary||i.fit_reason?`<div class="fd-ai my-3">${i.summary?`<div><b>Summary:</b> ${esc(i.summary)}</div>`:''}${i.fit_reason?`<div class="mt-1"><b>Why it fits:</b> ${esc(i.fit_reason)}</div>`:''}</div>`:'<div class="my-3"></div>'}
  ${canWrite()?`<button type="button" class="btn btn-primary me-2" data-add="${i.id}"><i class="bx bx-plus me-1"></i>Add to pipeline</button><button type="button" class="btn btn-light" data-dismiss="${i.id}">Dismiss</button>`:''}`)).join('');
 const gone=ALL.filter(i=>i.stage==='Dismissed');
 const dismissed=gone.length?card('',`<details><summary class="fw-semibold">Dismissed (${gone.length})</summary><ul class="list-group list-group-flush mt-2">${gone.map(i=>`<li class="list-group-item d-flex justify-content-between align-items-center px-0 gap-2"><a href="${link(i)}" class="text-body">${esc(i.title)}</a>${canWrite()?`<button type="button" class="btn btn-sm btn-light" data-restore="${i.id}">Restore</button>`:''}</li>`).join('')}</ul></details>`):'';
 return title('Inbox','New opportunities wait here. Add the good ones to your pipeline.')+(cards||card('',empty('Inbox is clear. New opportunities will appear here.')))+dismissed;
}

// Board as in BRELA Desk: coloured column tops, filters, a red edge on cards that need attention.
const view={text:'',show:query('show')==='soon'?'soon':'all'};
const SHOW={all:['All',()=>true],soon:['Closing soon',closing],late:['Overdue',overdue]};
function columns(){
 const match=i=>SHOW[view.show][1](i)&&`${i.title} ${i.organisation}`.toLowerCase().includes(view.text.toLowerCase());
 const task=i=>`<div class="task-box bd-card ${closing(i)||overdue(i)?'is-late':''}" data-id="${i.id}">
  ${canWrite()?`<div class="dropdown float-end"><button type="button" class="btn btn-link p-0 text-muted fd-move" data-bs-toggle="dropdown" aria-expanded="false" aria-label="Move ${esc(i.title)}"><i class="mdi mdi-dots-vertical h5 m-0"></i></button>
   <div class="dropdown-menu dropdown-menu-end"><h6 class="dropdown-header">Move to</h6>${STAGES.filter(s=>s!==i.stage).map(s=>`<button type="button" class="dropdown-item" data-move="${i.id}" data-to="${s}">${s}</button>`).join('')}</div></div>`:''}
  <h5 class="font-size-14 mb-1"><a href="${link(i)}" class="bd-name">${esc(i.title)}</a></h5>
  <p class="text-muted small mb-2">${esc(i.organisation)}</p><span class="bd-code">${esc(amount(i))}</span>
  <div class="bd-foot">${i.checklist_total?`<span class="small text-muted" title="Checklist">${i.checklist_done}/${i.checklist_total} ready</span>`:''}<span class="ms-auto">${dueBadge(i.deadline)}</span></div></div>`;
 return STAGES.map(s=>{const all=byDue(ALL.filter(i=>i.stage===s)),list=all.filter(match),soon=all.filter(closing).length;
  return `<section class="bd-col" aria-label="${s}"><div class="bd-head" style="border-top-color:${HEX[s]}"><span class="bd-dot" style="background:${HEX[s]}"></span><h4 class="fw-semibold flex-grow-1 font-size-14 mb-0">${s}</h4>${soon?`<span class="bd-late">${soon} closing</span>`:''}<span class="bd-n">${list.length}</span></div>
  <div class="bd-drop fd-stack" data-stage="${s}">${list.map(task).join('')}<div class="bd-empty">${all.length&&!list.length?'No match':canWrite()?'Drop a card here':'Nothing here'}</div></div></section>`}).join('');
}
function pipeline(){
 return title('Pipeline',canWrite()?'Drag a card, or use its menu, to change the stage':'Every opportunity by stage',newButton())
  +`<div class="bd-bar"><input type="search" class="form-control" id="bd-search" placeholder="Filter by name or organisation" aria-label="Filter the board" value="${esc(view.text)}">
   <div class="bd-seg" role="group" aria-label="Show">${Object.entries(SHOW).map(([k,[label]])=>`<button type="button" data-show="${k}" aria-pressed="${k===view.show}">${label}</button>`).join('')}</div></div>
  <div class="bd-board">${columns()}</div>`;
}

function about(i){
 const part=(label,value)=>value?`<h6 class="mt-3 mb-1">${label}</h6><p class="mb-0 fd-pre">${esc(value)}</p>`:'';
 const terms=i.eligibility?.length?`<h6 class="mt-3 mb-1">Eligibility</h6><ul class="mb-0">${i.eligibility.map(e=>`<li>${esc(e)}</li>`).join('')}</ul>`:'';
 const site=i.application_url?`<div class="mt-3">${outside(i.application_url,'Open application page','btn btn-soft-primary')}<div class="small text-muted mt-1">Goes to <b>${esc(host(i.application_url))}</b>. Check it is the real organiser before you enter anything.</div><div class="small text-muted text-break">${esc(i.application_url)}</div></div>`:'';
 const post=i.source_url?`<p class="mt-3 mb-0">${outside(i.source_url,'View the Instagram post')}</p>`:'';
 const body=part('Summary',i.summary)+part(i.source_url?'Post text':'Description',i.description)+part('Why it fits',i.fit_reason)+terms+site+post;
 return body?card('About',body):'';
}
function detail(){
 const i=ONE,off=canWrite()?'':'disabled';
 if(!i)return title('Not found','This opportunity does not exist')+'<a href="pipeline.html" class="btn btn-primary">Back to pipeline</a>';
 const checks=i.checklist.map(c=>`<div class="d-flex align-items-start gap-2 mb-2"><div class="form-check flex-grow-1 mb-0"><input class="form-check-input" type="checkbox" id="c${c.id}" data-chk="${c.id}" ${c.done?'checked':''} ${off}><label class="form-check-label" for="c${c.id}">${esc(c.label)}</label></div>${canWrite()?`<button type="button" class="btn btn-link p-0 text-muted" data-unchk="${c.id}" aria-label="Remove ${esc(c.label)}"><i class="bx bx-x font-size-18"></i></button>`:''}</div>`).join('')||'<p class="text-muted">No requirements yet.</p>';
 const addCheck=canWrite()?`<form class="d-flex gap-2 mt-3" id="check-form"><input class="form-control" id="new-check" data-keep maxlength="300" placeholder="Add a requirement" aria-label="New requirement" required><button class="btn btn-light">Add</button></form>`:'';
 const notes=i.notes.map(n=>`<div class="border-bottom pb-2 mb-2"><p class="mb-1 fd-pre">${esc(n.body)}</p><div class="d-flex gap-3 small text-muted"><span class="me-auto">${esc(n.author||'Removed user')} · ${fmtDay(new Date(n.created_at))}</span>${mineOrOwner(n.user_id)?`<button type="button" class="btn btn-link btn-sm p-0" data-edit-note="${n.id}">Edit</button><button type="button" class="btn btn-link btn-sm p-0 text-danger" data-del-note="${n.id}">Delete</button>`:''}</div></div>`).join('')||'<p class="text-muted">No notes yet.</p>';
 const addNote=canWrite()?`<form id="note-form"><textarea class="form-control mb-2" id="new-note" data-keep rows="3" maxlength="10000" aria-label="New note" placeholder="Write a note" required></textarea><button class="btn btn-light">Add note</button></form>`:'';
 const stages=['Inbox',...STAGES,'Dismissed'].filter(s=>s!=='Inbox'||i.stage==='Inbox');
 return `<a href="${i.stage==='Inbox'||i.stage==='Dismissed'?'inbox.html':'pipeline.html'}" class="d-inline-block text-muted mb-2"><i class="bx bx-left-arrow-alt"></i> Back</a>`
 +title(esc(i.title),`${esc(i.organisation)} · ${esc(amount(i))} · ${i.deadline?'closes '+fmt(i.deadline):'no deadline'} <span id="due-badge">${dueBadge(i.deadline)}</span>`)
 +`<div class="row"><div class="col-xl-8">
 ${about(i)}
 ${card('Eligibility checklist',checks+addCheck)}
 ${draftCard()}
 ${card('Notes',notes+addNote)}
 </div><div class="col-xl-4">
 ${card('',`<label class="form-label" for="stage">Stage</label><select class="form-select mb-3" id="stage" ${off}>${stages.map(s=>`<option ${s===i.stage?'selected':''}>${s}</option>`).join('')}</select><label class="form-label" for="due">Deadline</label><input type="text" class="form-control" id="due" value="${esc(i.deadline)}" placeholder="No deadline" ${off}>${i.deadline&&left(i.deadline)>=0?'<button type="button" class="btn btn-light w-100 mt-3" id="to-calendar"><i class="bx bx-calendar-plus me-1"></i>Add to my calendar</button><p class="small text-muted mt-2 mb-0">A calendar file with reminders a week and a day before. Some calendar apps use their own reminder times.</p>':''}`)}
 ${card('Manage',`${canWrite()?'<button type="button" class="btn btn-light w-100" id="edit-opp"><i class="bx bx-edit me-1"></i>Edit details</button>':''}${isOwner()?'<button type="button" class="btn btn-outline-danger w-100 mt-2" id="delete-opp"><i class="bx bx-trash me-1"></i>Delete opportunity</button>':canWrite()?'<p class="small text-muted mt-2 mb-0">Only an owner can delete an opportunity.</p>':'<p class="text-muted mb-0">You can read this opportunity but not change it.</p>'}`)}
 ${card('Fit score',i.fit_score==null?'<p class="text-muted mb-0">Not scored.</p>':`<h3 class="mb-0 fd-fit">${i.fit_score}%</h3>`)}
 ${card('Documents',`<div id="files-slot"></div><ul class="list-group list-group-flush" id="doc-list">${fileRows(i.documents)}</ul>`)}
 </div></div>`;
}

// Application drafts: Claude writes, the founder edits, copies and submits.
let shown=null,asking=false,askOpen=false; // version on screen (null = newest), Claude writing, request form open
const ticked=new Set();               // files chosen to send, kept across redraws
const unsaved=new Map();            // edited text not saved yet, by version number
const current=()=>DRAFTS.versions.find(v=>v.version===shown)||DRAFTS.versions[0];
const gaps=body=>(body.match(/\[NEEDED:/g)||[]).length;
const gapText=body=>gaps(body)?`${plural(gaps(body),'place')} marked [NEEDED: …] still to fill in.`:'';
const sendRows=()=>DRAFTS.files.map(f=>`<div class="form-check"><input class="form-check-input" type="checkbox" id="f${f.id}" data-send="${f.id}" ${ticked.has(f.id)?'checked':''} ${f.readable?'':'disabled'}><label class="form-check-label text-break" for="f${f.id}">${esc(f.name)} <span class="text-muted small">${f.library?'library':'this opportunity'}${f.readable?'':' · save as PDF to use it'}</span></label></div>`).join('')||'<p class="text-muted small mb-0">Nothing to send yet. Upload your company profile or pitch deck under Documents for a better draft.</p>';
const wireSend=()=>document.querySelectorAll('[data-send]').forEach(x=>x.onchange=()=>x.checked?ticked.add(+x.dataset.send):ticked.delete(+x.dataset.send));
function draftCard(){
 const d=current(),write=canWrite(),busy=asking||DRAFTS.writing;
 const ask=write?`<details class="mb-3" id="ask-box" ${!d||busy||askOpen?'open':''}><summary class="fw-semibold mb-2">${d?'Ask for a new draft':'Ask for the first draft'}</summary>
  <label class="form-label" for="ask-questions">Application questions (paste them here)</label><textarea class="form-control mb-2" id="ask-questions" data-keep rows="4" maxlength="10000" placeholder="Leave empty for an application letter"></textarea>
  <label class="form-label" for="ask-more">Anything else to keep in mind (optional)</label><input class="form-control mb-2" id="ask-more" data-keep maxlength="2000" placeholder="For example: keep each answer under 150 words">
  <fieldset class="mb-2"><legend class="form-label font-size-13">Files to use</legend><div id="send-files">${sendRows()}</div></fieldset>
  <p class="small text-muted">Your profile, this opportunity, your notes and the ticked files are sent to ${esc(DRAFTS.senders[0]||'the AI')}${DRAFTS.senders[1]?`. If that fails, they are sent to ${esc(DRAFTS.senders[1])} instead`:''}.</p>
  <button type="button" class="btn btn-primary" id="ask-claude" ${busy||!DRAFTS.ready?'disabled':''}><i class="bx ${busy?'bx-loader-alt bx-spin':'bx-bot'} me-1"></i>${busy?`${esc(DRAFTS.writer)} is writing…`:`Ask ${esc(DRAFTS.writer)} to draft`}</button>
  ${DRAFTS.ready?(busy?'<span class="small text-muted ms-2">This can take a minute or two.</span>':''):`<p class="small text-muted mt-2 mb-0">${esc(DRAFTS.setup)}</p>`}</details>`:'';
 const versions=d?`<div class="d-flex align-items-center gap-2 mb-2"><label class="mb-0 small" for="draft-version">Version</label><select class="form-select form-select-sm w-auto" id="draft-version">${DRAFTS.versions.map(v=>`<option value="${v.version}" ${v===d?'selected':''}>${v.version} · ${esc(v.author||'Removed user')} · ${fmtDay(new Date(v.created_at))}</option>`).join('')}</select></div>
  <textarea class="form-control mb-1" id="draft-body" data-draft rows="18" maxlength="100000" aria-label="Draft text" ${write?'':'readonly'}>${esc(unsaved.get(d.version)??d.body)}</textarea>
  <p class="small text-warning mb-2" id="draft-gaps">${gapText(d.body)}</p>
  <div class="d-flex flex-wrap gap-2">${write?'<button type="button" class="btn btn-primary" id="draft-save">Save changes</button>':''}<button type="button" class="btn btn-light" id="draft-copy"><i class="bx bx-copy me-1"></i>Copy</button><button type="button" class="btn btn-light" id="draft-download"><i class="bx bx-download me-1"></i>Download</button></div>
  <p class="small text-muted mt-2 mb-0">Read it carefully before you use it. You submit it yourself on the organiser’s site.</p>`:(write?'':'<p class="text-muted mb-0">No draft yet.</p>');
 return card('Application draft',ask+versions);
}
function draftWidgets(){
 const i=ONE,box=$('[data-draft]'),url=`api/opportunities/${i.id}/drafts`;
 wireSend();
 // remember what the person chose (the click comes before the form opens or closes)
 if($('#ask-box'))$('#ask-box').firstElementChild.onclick=()=>askOpen=!$('#ask-box').open;
 if($('#ask-claude'))$('#ask-claude').onclick=async()=>{
  const sent={questions:$('#ask-questions').value,instructions:$('#ask-more').value,documentIds:DRAFTS.files.filter(f=>ticked.has(f.id)&&f.readable).map(f=>f.id)};
  asking=true;draw();
  let problem;
  let made;
  try{made=await api('POST',url+'/generate',sent);shown=null;askOpen=false}catch(e){problem=e.message}
  asking=false;await refresh();
  if(problem)toast(problem,'error');
  else if(made.backupUsed)toast(`${made.firstWriter} could not write this, so ${made.writer} did. Check it carefully.`,'info');
  else toast('Draft ready. Check it carefully.');
 };
 // someone else (or another tab) is writing: look again shortly
 if(DRAFTS.writing&&!asking)setTimeout(async()=>{try{DRAFTS=await api('GET',url);draw()}catch(e){console.warn(e.message)}},5000);
 if(!box)return;
 $('#draft-version').onchange=e=>{const v=+e.target.value;shown=v===DRAFTS.versions[0].version?null:v;draw();$('#draft-version').focus()};
 box.oninput=()=>{
  const d=current();
  if(canWrite()&&box.value!==d.body)unsaved.set(d.version,box.value);else unsaved.delete(d.version);
  $('#draft-gaps').textContent=gapText(box.value);
 };
 box.oninput();
 if($('#draft-save'))$('#draft-save').onclick=async e=>{
  if(box.value.trim()===current().body)return toast('Nothing has changed','info');
  e.target.disabled=true;
  try{await api('POST',url,{body:box.value,latest:DRAFTS.versions[0].version});unsaved.delete(current().version);shown=null;await refresh();toast('Saved as a new version')}
  catch(x){toast(x.message,'error');e.target.disabled=false} // the text stays on screen
 };
 $('#draft-copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(box.value);toast('Copied')}
  catch(e){box.select();toast('Press Ctrl+C to copy the selected text','info')}
 };
 $('#draft-download').onclick=()=>save(`${fileName(i.title)||'application'} draft v${current().version}.txt`,box.value,'text/plain;charset=utf-8');
}
// Leaving with unsaved edits asks first.
addEventListener('beforeunload',e=>{if(unsaved.size)e.preventDefault()});
// Lock or sign out: the page is cleared at once and nothing holds it open. After a lock, unsaved
// words are kept in this tab only and come back when the same person opens the opportunity again.
const KEEP='fursa.unsaved.';
addEventListener('fursa:leave',e=>{
 try{
  if(e.detail==='logout')Object.keys(sessionStorage).filter(k=>k.startsWith(KEEP)).forEach(k=>sessionStorage.removeItem(k));
  else if(unsaved.size&&ONE&&ME)sessionStorage.setItem(KEEP+ONE.id,JSON.stringify({user:ME.id,edits:[...unsaved]}));
 }catch(x){console.warn('Could not keep the unsaved text')}
 unsaved.clear();
 $('#page').innerHTML='';
});
function bringBack(){
 let kept;try{kept=JSON.parse(sessionStorage.getItem(KEEP+ONE.id));sessionStorage.removeItem(KEEP+ONE.id)}catch(e){return}
 if(kept?.user!==ME.id)return;
 kept.edits.forEach(([version,body])=>unsaved.set(version,body));
 shown=kept.edits.at(-1)[0];
 toast('Your unsaved draft text is back. Save it to keep it.','info');
}

// Documents: the reusable library, and the files of one opportunity.
function fileRows(files){
 return files.map(f=>`<li class="list-group-item d-flex justify-content-between align-items-center px-0 gap-2"><div class="text-break"><a href="api/documents/${f.id}" download>${esc(f.name)}</a><div class="small text-muted">${size(f.size)} · ${fmtDay(new Date(f.created_at))}</div></div>${mineOrOwner(f.uploaded_by)?`<button type="button" class="btn btn-sm btn-light" data-del-file="${f.id}" data-name="${esc(f.name)}" aria-label="Delete ${esc(f.name)}"><i class="bx bx-trash"></i></button>`:''}</li>`).join('')||'<li class="list-group-item px-0 fd-empty">No files yet.</li>';
}
const docs=()=>title('Documents','Reusable files for every application: pitch deck, company profile, certificates')
 +card('',`<div id="files-slot"></div><ul class="list-group list-group-flush" id="doc-list">${fileRows(FILES)}</ul>`);

function search(){
 const q=query('q').trim();
 return title('Search',q?`${plural(FOUND.length,'result')} for “${esc(q)}”`:'Find an opportunity by name or organisation')
 +`<form class="bd-bar" action="search.html" method="get" role="search"><input type="search" class="form-control" name="q" maxlength="100" value="${esc(q)}" aria-label="Search all opportunities" placeholder="Name or organisation"><button class="btn btn-primary">Search</button></form>`
 +card('',FOUND.length?byDue(FOUND).map(row).join(''):empty(q?'Nothing matches.':'Type a word and press Search.'));
}

function calendar(){
 const items=boardItems();
 const list=byDue(items.filter(i=>i.deadline&&left(i.deadline)>=0)).slice(0,5).map(i=>`<li class="list-group-item px-0"><a href="${link(i)}" class="fw-semibold text-body">${esc(i.title)}</a><div class="small text-muted mb-1">${fmt(i.deadline)}</div>${stageBadge(i.stage)} ${dueBadge(i.deadline)}</li>`).join('');
 return title('Calendar','Every deadline by date',newButton())+`<div class="row"><div class="col-xl-3 order-2 order-xl-1">${card('Next deadlines',list?`<ul class="list-group list-group-flush">${list}</ul>`:empty('No upcoming deadlines.'))}</div>
  <div class="col-xl-9 order-1 order-xl-2">${card('',(items.some(i=>i.deadline)?'':empty('No deadlines yet.'))+'<div id="calendar"></div>')}</div></div>`;
}

// Settings: what to watch, who the founder is, and how much to spend.
const isOwner=()=>ME.role==='owner';
const HOURS={0:'Off (only "Run now")',6:'Every 6 hours',12:'Every 12 hours',24:'Once a day',72:'Every 3 days',168:'Once a week'};
const usd=n=>'US$ '+(n>0&&n<0.01?n.toFixed(4):n.toFixed(2));
function collectStatus(){
 const c=COLLECT,last=c.runs[0],going=last?.status==='running';
 const tone={done:'success',running:'info',problems:'warning',failed:'danger',stopped:'secondary'};
 const runs=c.runs.map(r=>`<li class="list-group-item px-0"><div class="d-flex justify-content-between gap-2"><span>${new Date(r.started_at).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</span>${badge(r.status,tone[r.status])}</div><div class="small text-muted">${plural(r.new_posts,'new post')}, ${r.added} added to Inbox</div>${r.message?`<div class="small fd-pre">${esc(r.message)}</div>`:''}</li>`).join('');
 return `<p class="mb-2">${c.canRun?badge('Ready','success'):badge('Not switched on','warning')}</p>
 ${c.canRun?'':`<p class="small text-muted">${esc(c.problem||'Collecting posts is not switched on yet.')} The keys are kept by Odessa Lab, not on this page.</p>`}
 ${c.waiting?`<p class="small text-muted mb-2">${plural(c.waiting,'post is','posts are')} waiting to be read.</p>`:''}
 ${isOwner()?`<button type="button" class="btn btn-primary me-2" id="run-now" ${going||!c.canRun?'disabled':''}>${going?'Running…':'Run now'}</button>${c.failed?`<button type="button" class="btn btn-light" id="run-again">Retry ${plural(c.failed,'failed post')}</button>`:''}`:''}
 <ul class="list-group list-group-flush mt-3">${runs||'<li class="list-group-item px-0 fd-empty">No runs yet.</li>'}</ul>`;
}
// What this workspace has spent. AI cost is counted per call; Apify posts are counted, and the plan limits how many can be collected.
function costsCard(){
 const c=COSTS,meter=(used,cap,label)=>{const pct=cap?Math.min(100,Math.round(used/cap*100)):0;
  return `<div class="mb-3"><div class="d-flex justify-content-between small"><span>${label}</span><span><b>${usd(used)}</b>${cap?` of ${usd(cap)}`:''}</span></div>${cap?`<div class="progress" style="height:8px" role="progressbar" aria-label="${label}" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar ${pct>=90?'bg-danger':pct>=70?'bg-warning':'bg-success'}" style="width:${pct}%"></div></div>`:'<div class="small text-muted">No limit on this</div>'}</div>`};
 // the last 14 days, with days without cost shown as empty bars
 const byDay=Object.fromEntries(c.days.map(d=>[d.day,d.usd])),day=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Dar_es_Salaam'}),
  span=Array.from({length:14},(_,i)=>day.format(new Date(Date.now()-(13-i)*864e5))),top=Math.max(...span.map(d=>byDay[d]||0),0.0001);
 const chart=`<div class="d-flex align-items-end gap-1" style="height:56px" role="img" aria-label="AI cost for each of the last 14 days, highest ${usd(top)}">${span.map(d=>`<span class="flex-fill bg-primary-subtle rounded-top" style="height:${Math.max(4,Math.round((byDay[d]||0)/top*100))}%" title="${d}: ${usd(byDay[d]||0)}"></span>`).join('')}</div><div class="d-flex justify-content-between small text-muted mb-3"><span>14 days ago</span><span>Today</span></div>`;
 const models=c.models.length?`<ul class="list-unstyled small mb-3">${c.models.map(m=>`<li class="d-flex justify-content-between"><span>${esc(m.model)}</span><span>${usd(m.usd)}</span></li>`).join('')}</ul>`:'<p class="small text-muted mb-3">Nothing was spent this month yet.</p>';
 return card('Costs',`${meter(c.todayUsd,c.dailyCapUsd,'AI today')}${meter(c.monthUsd,c.monthlyCapUsd,'AI this month')}${chart}
  <h6 class="small text-uppercase text-muted">By model this month</h6>${models}
  <p class="mb-1">Posts collected this month: <b>${c.postsThisMonth}</b></p>
  <p class="small text-muted mb-2">Collecting costs money too (Apify), so the plan limits it: at most ${plural(c.runsPerDay,'run')} a day and ${c.mostPostsPerDay} posts a day.</p>
  ${planNote(SETTINGS)}`);
}
function settings(){
 const s=SETTINGS,off=isOwner()?'':'disabled';
 const list=SOURCES.map(x=>{const name=(x.kind==='hashtag'?'#':'@')+esc(x.value);return `<li class="list-group-item d-flex align-items-center gap-2 px-0"><span class="flex-grow-1 text-break">${name}</span><div class="form-check form-switch mb-0"><input class="form-check-input" type="checkbox" role="switch" id="src${x.id}" data-watch="${x.id}" aria-label="Watch ${name}" ${x.active?'checked':''} ${off}></div>${isOwner()?`<button type="button" class="btn btn-sm btn-light" data-del-source="${x.id}" data-name="${name}" aria-label="Remove ${name}"><i class="bx bx-trash"></i></button>`:''}</li>`}).join('')||'<li class="list-group-item px-0 fd-empty">Nothing is watched yet.</li>';
 const add=isOwner()?`<form class="d-flex flex-wrap gap-2 mt-3" id="source-form"><select class="form-select w-auto" id="source-kind" data-keep aria-label="Kind"><option value="account">Account</option><option value="hashtag">Hashtag</option></select><input class="form-control flex-grow-1 w-auto" id="source-name" data-keep maxlength="101" placeholder="Name, without @ or #" aria-label="Account or hashtag name" required><button class="btn btn-primary">Add</button></form>`:'';
 const form=`<form id="settings-form" novalidate><label class="form-label visually-hidden" for="s-profile">About you and your ventures</label><textarea class="form-control mb-1" id="s-profile" name="profile" rows="8" maxlength="5000" data-keep ${off}>${esc(s.profile)}</textarea><div class="small text-muted mb-3"><p class="mb-1">The AI judges how well each opportunity fits this. A short profile gives vague scores. Include:</p><ul class="mb-2"><li>You: name, age, gender (some grants need it), citizenship</li><li>Company: what it builds, when it started, BRELA registration and tax (TIN) status</li><li>Where you are, your stage, your traction and team size</li><li>Sector, funding so far, and what you are looking for</li></ul>${isOwner()?'<button type="button" class="btn btn-sm btn-primary" id="setup-open"><i class="bx bx-list-check me-1"></i>Answer questions</button> <button type="button" class="btn btn-sm btn-light" id="profile-template"><i class="bx bx-edit me-1"></i>Use a template</button> <span>It adds lines with [brackets]. Replace each one, or delete the line.</span>':''}</div>
  <p class="small text-muted">Your profile and the posts are sent to the AI provider that Odessa Lab has chosen for your workspace. Models, schedule and keys are managed by Odessa Lab.</p>
  ${isOwner()?'<button class="btn btn-primary">Save profile</button>':'<p class="text-muted mb-0">Only an owner can change this.</p>'}</form>`;
 return title('Settings','What to watch, who you are, what it costs, and how you are told')+`<div class="row"><div class="col-xl-7"><div id="sources">${card('Watched on Instagram',`<p class="text-muted small">Public accounts and hashtags only.</p><ul class="list-group list-group-flush">${list}</ul>${add}`)}</div><div id="profile">${card('About you and your ventures',form)}</div></div>
  <div class="col-xl-5"><div id="costs">${costsCard()}</div><div id="run">${card('Collection',`<div id="ingest-status">${collectStatus()}</div>`)}</div>
  <div id="alerts">${alertsCard()}</div></div></div>`;
}
let poll;
function wireStatus(){
 const run=again=>act(()=>api('POST','api/ingest/run',{retryFailed:again}),'Collection started','info');
 if($('#run-now'))$('#run-now').onclick=()=>run(false);
 if($('#run-again'))$('#run-again').onclick=()=>run(true);
 // while a run is going, only this box is refreshed, so typing elsewhere is not disturbed
 clearTimeout(poll);
 if(COLLECT.runs[0]?.status==='running')poll=setTimeout(async()=>{
  try{COLLECT=await api('GET','api/ingest')}catch(e){console.warn(e.message)}
  $('#ingest-status').innerHTML=collectStatus();wireStatus();
 },3000);
}
const TEMPLATE='Founder: [name, age, gender if relevant, citizenship]\nCompany: [name, what it builds, year started]\nRegistration: [BRELA registered? how long, tax/TIN status]\nLocation: [city, country]\nStage: [idea / prototype / first customers / revenue]\nTraction: [users, customers, revenue range]\nTeam: [number of people, roles]\nSector: [e.g. fintech, agritech, education]\nFunding so far: [none / grants / investors]\nLooking for: [grants, competitions, accelerators, amounts]';
// How this person is told: WhatsApp first (their number is checked with a code), email second.
function alertsCard(){
 const w=ALERTS.whatsapp||{},ch=ALERTS.channel||'whatsapp';
 const wa=!w.configured?'<p class="small text-muted mb-3"><b>WhatsApp is not set up on this server yet.</b> Your alerts come by email.</p>'
  :w.verified?`<p class="mb-3"><i class="bx bxl-whatsapp text-success me-1" aria-hidden="true"></i>WhatsApp: <b>${esc(w.number)}</b> <button type="button" class="btn btn-sm btn-light ms-2" id="wa-remove">Remove</button></p>`
  :w.codeWaiting?`<div class="mb-3"><label class="form-label" for="wa-code">Type the 6-digit code we sent to your WhatsApp</label><div class="input-group"><input class="form-control" id="wa-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"><button type="button" class="btn btn-primary" id="wa-verify">Confirm</button></div><div class="form-text">The code works for 10 minutes. <button type="button" class="btn btn-link p-0 align-baseline" id="wa-again">Use another number or send again</button></div></div>`
  :`<div class="mb-3"><label class="form-label" for="wa-number">Your WhatsApp number</label><div class="input-group"><input class="form-control" id="wa-number" type="tel" placeholder="+255 712 345 678" autocomplete="tel"><button type="button" class="btn btn-primary" id="wa-send">Send code</button></div><div class="form-text">Write it with the country code. We send one code to check that it is your number.</div></div>`;
 return card('My alerts',`<p class="text-muted small">Only you choose these. You are told when something new fits you, and when a deadline is close.</p>${wa}
  <label class="form-label" for="al-channel">How to reach me</label><select class="form-select" id="al-channel">${[['whatsapp','WhatsApp first, email if WhatsApp is not possible'],['both','WhatsApp and email'],['email','Email only']].map(([v,t])=>`<option value="${v}" ${v===ch?'selected':''}>${t}</option>`).join('')}</select>
  <div class="form-text mb-3">Email goes to ${esc(ME.email)}.${ALERTS.emailOn?'':' <b>Email is not set up on this server yet.</b>'}</div>
  <div class="form-check mb-2"><input class="form-check-input" type="checkbox" id="al-fit" ${ALERTS.fit?'checked':''}><label class="form-check-label" for="al-fit">New opportunities that fit me well</label></div>
  <div class="form-check mb-3"><input class="form-check-input" type="checkbox" id="al-deadlines" ${ALERTS.deadlines?'checked':''}><label class="form-check-label" for="al-deadlines">Deadlines in 7 days and in 1 day</label></div>
  ${isOwner()?`<label class="form-label" for="al-min">New-match alerts: fit score of at least</label><input class="form-control mb-1" type="number" id="al-min" min="0" max="100" value="${SETTINGS.alertMinFit}"><div class="form-text mb-3">One number for everyone in this workspace. Only owners can change it.</div>`:''}
  <button type="button" class="btn btn-sm btn-primary" id="alerts-save">Save my alerts</button>`);
}
function settingsWidgets(){
 wireStatus();
 $('#alerts-save').onclick=()=>act(async()=>{ALERTS=await api('PUT','api/me/alerts',{fit:$('#al-fit').checked,deadlines:$('#al-deadlines').checked,channel:$('#al-channel').value});
  if($('#al-min')&&Number($('#al-min').value)!==SETTINGS.alertMinFit)SETTINGS=await api('PUT','api/settings',{alertMinFit:Number($('#al-min').value)})},'Alerts saved');
 if($('#wa-send'))$('#wa-send').onclick=()=>act(async()=>{await api('POST','api/me/whatsapp',{number:$('#wa-number').value});await refresh()},'Code sent to your WhatsApp','info');
 if($('#wa-verify'))$('#wa-verify').onclick=()=>act(async()=>{await api('POST','api/me/whatsapp/verify',{code:$('#wa-code').value});await refresh()},'WhatsApp number confirmed');
 for(const id of ['#wa-remove','#wa-again'])if($(id))$(id).onclick=()=>act(async()=>{await api('DELETE','api/me/whatsapp');await refresh()},'WhatsApp number removed','info');
 if($('#setup-open'))$('#setup-open').onclick=setupGuide;
 if($('#profile-template'))$('#profile-template').onclick=()=>{
  const box=$('#s-profile'),old=box.value.trim();
  const add=()=>{box.value=(old?old+'\n\n':'')+TEMPLATE;box.focus()};
  // never wipe what is already written: the template goes below it
  add();
 };
 // links from the checklist land on the right card
 if(location.hash&&document.getElementById(location.hash.slice(1)))document.getElementById(location.hash.slice(1)).scrollIntoView();
 document.querySelectorAll('[data-watch]').forEach(x=>x.onchange=()=>act(()=>api('PATCH','api/sources/'+x.dataset.watch,{active:x.checked}),'Saved'));
 document.querySelectorAll('[data-del-source]').forEach(x=>x.onclick=()=>confirmDelete('Stop watching?',x.dataset.name+' will be removed from the list.','api/sources/'+x.dataset.delSource));
 if($('#source-form'))$('#source-form').onsubmit=async e=>{
  e.preventDefault();
  try{await api('POST','api/sources',{kind:$('#source-kind').value,value:$('#source-name').value});$('#source-name').value='';await refresh();toast('Added')}
  catch(x){toast(x.message,'error')}
 };
 $('#settings-form').onsubmit=e=>{
  e.preventDefault();
  act(()=>api('PUT','api/settings',{profile:$('#s-profile').value}),'Profile saved');
 };
}
const PAGES={dash,inbox,pipeline,opportunity:detail,calendar,docs,search,settings,platform};

// Toasts and dialogs, as in BRELA Desk.
const TOAST_ICON={success:'bx-check-circle',error:'bx-error-circle',info:'bx-info-circle'};
function toast(message,type='success'){
 let box=$('#toast-box');
 if(!box){document.body.insertAdjacentHTML('beforeend','<div id="toast-box" role="status"></div>');box=$('#toast-box')}
 const t=document.createElement('div');t.className='btoast '+type;
 t.innerHTML=`<i class="bx ${TOAST_ICON[type]}"></i><div class="flex-grow-1">${esc(message)}</div><button type="button" class="bt-x" aria-label="Close message">&times;</button>`;
 box.append(t);requestAnimationFrame(()=>t.classList.add('show'));
 const close=()=>{t.classList.remove('show');setTimeout(()=>t.remove(),300)};
 t.querySelector('.bt-x').onclick=close;setTimeout(close,type==='error'?8000:4200);
}
// A form pop-up, or, when "danger" is set, the centred "are you sure?" box with an icon.
function dialog(heading,body,okText,onOk,danger,wide){
 const fail='<div class="text-danger mt-2" role="alert" data-err></div>',cancel='<button type="button" class="btn btn-light px-4" data-bs-dismiss="modal">Cancel</button>';
 const ok=`<button type="submit" class="btn btn-${danger?'danger':'primary'} px-4">${okText}</button>`;
 document.body.insertAdjacentHTML('beforeend',`<div class="modal fade" tabindex="-1" aria-labelledby="dlg-title"><div class="modal-dialog modal-dialog-centered ${danger?'modal-sm':wide?'modal-lg modal-dialog-scrollable':''}">${danger
  ?`<form class="modal-content confirm-box danger" novalidate><div class="modal-body text-center pt-4"><div class="confirm-ico"><i class="bx ${okText==='Delete'?'bx-trash':'bx-x-circle'}"></i></div><h5 class="mb-2" id="dlg-title">${heading}</h5><div class="text-muted">${body}</div>${fail}</div><div class="modal-footer justify-content-center border-0 pt-0">${cancel}${ok}</div></form>`
  :`<form class="modal-content" novalidate><div class="modal-header"><h5 class="modal-title" id="dlg-title">${heading}</h5><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div><div class="modal-body">${body}${fail}</div><div class="modal-footer">${cancel}${ok}</div></form>`}</div></div>`);
 const el=document.body.lastElementChild,modal=new bootstrap.Modal(el),form=el.querySelector('form'),back=document.activeElement;
 el.addEventListener('shown.bs.modal',()=>(el.querySelector('input,textarea')||el.querySelector('.modal-footer [data-bs-dismiss]')).focus());
 el.addEventListener('hidden.bs.modal',()=>{modal.dispose();el.remove();if(back?.isConnected)back.focus()});
 // onOk returns a message to show, or nothing when it is done
 form.onsubmit=async e=>{
  e.preventDefault();const ok=form.querySelector('[type=submit]'),err=el.querySelector('[data-err]');ok.disabled=true;err.textContent='';
  try{const problem=await onOk(new FormData(form));if(problem)err.textContent=problem;else modal.hide()}
  catch(x){err.textContent=x.message}
  ok.disabled=false;
 };
 modal.show();
}
// The guided setup: a few questions, and the server writes the profile from the answers.
async function setupGuide(){
 const S=await api('GET','api/setup'),a=S.answers||{},O=S.options;
 const box=(name,label,val,{area=false,max=200,hint='',req=false}={})=>`<div class="mb-3"><label class="form-label" for="su-${name}">${label}${req?'':' <span class="text-muted fw-normal">(optional)</span>'}</label>${area
  ?`<textarea class="form-control" id="su-${name}" name="${name}" rows="3" maxlength="${max}">${esc(val||'')}</textarea>`
  :`<input class="form-control" id="su-${name}" name="${name}" maxlength="${max}" value="${esc(val||'')}">`}${hint?`<div class="form-text">${hint}</div>`:''}</div>`;
 const pick=(name,label,list,vals)=>`<fieldset class="mb-3"><legend class="form-label fs-6">${label}</legend>${list.map(([v,t])=>`<div class="form-check form-check-inline"><input class="form-check-input" type="checkbox" name="${name}" value="${esc(v)}" id="su-${name}-${esc(v)}" ${(vals||[]).includes(v)?'checked':''}><label class="form-check-label" for="su-${name}-${esc(v)}">${esc(t)}</label></div>`).join('')}</fieldset>`;
 const one=(name,label,list,val)=>`<div class="mb-3"><label class="form-label" for="su-${name}">${label}</label><select class="form-select" id="su-${name}" name="${name}">${list.map(([v,t])=>`<option value="${esc(v)}" ${v===val?'selected':''}>${esc(t)}</option>`).join('')}</select></div>`;
 dialog('Tell Fursa Desk about you',`<p class="text-muted">Plain answers are best. They become your profile, which the AI uses to judge how well each opportunity fits you. Only your workspace sees them. You can change them any time.</p>
  <h6 class="mt-3">About you</h6>${box('applicant','Who is applying?',a.applicant,{max:200,req:true,hint:'For example: founder, Tanzanian citizen, 27, woman. Some grants need age, gender or citizenship.'})}
  ${box('organisation','Organisation or project name',a.organisation,{max:120,req:true})}
  ${box('about','What you build or do',a.about,{area:true,max:600,req:true,hint:'At least 40 characters. What is it, for whom, and why does it matter?'})}
  ${box('location','Where you are based',a.location,{max:120,req:true,hint:'City and country'})}${box('started','When it started',a.started,{max:40})}
  ${one('registration','Registration',O.registration,a.registration)}${box('registrationNote','Registration details',a.registrationNote,{max:150,hint:'For example: BRELA 2024, has a TIN'})}
  ${one('stage','Stage',O.stages,a.stage)}${box('traction','Traction',a.traction,{area:true,max:600,hint:'Users, customers, revenue, team size, funding so far'})}
  <h6 class="mt-4">What you are looking for</h6>
  ${pick('wants','Kinds of opportunity',O.wants,a.wants)}${box('sectors','Sectors',a.sectors,{max:200,hint:'For example: fintech, agriculture, education, climate'})}
  ${box('amount','Useful size of funding',a.amount,{max:120,hint:'For example: USD 5,000 to 50,000'})}${pick('regions','Where you can apply',O.regions,a.regions)}
  ${box('avoid','Leave out',a.avoid,{area:true,max:500,hint:'For example: only for registered companies older than 3 years, only for students'})}`,
  'Save my profile',async d=>{
   const v=k=>String(d.get(k)||'').trim(),body={};
   for(const k of ['applicant','organisation','about','location','started','registration','registrationNote','stage','traction','sectors','amount','avoid'])body[k]=v(k);
   body.wants=d.getAll('wants');body.regions=d.getAll('regions');
   if(!body.applicant||!body.organisation||!body.about||!body.location)return 'Fill in the first questions that are not marked optional.';
   if(body.about.length<40)return 'Say a little more about what you do (at least 40 characters).';
   if(!body.wants.length||!body.regions.length)return 'Choose at least one kind of opportunity and one place.';
   await api('PUT','api/setup',body);await refresh();toast('Profile saved');
  },false,true);
}
function guide(hidden){return act(async()=>{await api('POST','api/me/guide',{hidden});ONBOARD.hidden=hidden},hidden?'Hidden. Bring it back from the top of the dashboard.':'Checklist is back','info')}
// Reads the page's data again and redraws. Returns false, with a message on screen, when that fails.
async function refresh(){
 try{await load()}
 catch(e){
  $('#page').innerHTML=card('',empty(esc(e.message),'<button type="button" class="btn btn-primary" id="retry">Try again</button>'));
  $('#retry').onclick=start;return false;
 }
 draw();
 if(!ME.seenWelcome&&$('#page').dataset.page==='dash')welcome();
 return true;
}
// One change: send it, then show what the server now holds (also after an error, so the page never lies).
async function act(work,message,type){
 let ok=true;
 try{await work()}catch(e){ok=false;toast(e.message,'error')}
 await refresh();
 if(ok&&message)toast(message,type);
 return ok;
}
const change=(id,data)=>api('PATCH','api/opportunities/'+id,data);
const confirmDelete=(heading,text,url)=>dialog(heading,`<p class="mb-0">${esc(text)}</p>`,'Delete',async()=>{await api('DELETE',url);await refresh();toast('Deleted','info')},true);

function newOpportunity(){
 const field=(name,label,type='text',extra='')=>`<div class="mb-3"><label class="form-label" for="n-${name}">${label}</label><input class="form-control" id="n-${name}" name="${name}" type="${type}" ${extra}></div>`;
 dialog('New opportunity',field('title','Name','text','maxlength="200"')+field('organisation','Organisation','text','maxlength="200"')+field('deadline','Deadline (optional)','date')+field('amount_note','Prize or amount (optional)','text','maxlength="200"')+field('application_url','Application link (optional)','url'),'Add to pipeline',async data=>{
  const v=k=>String(data.get(k)||'').trim();
  if(!v('title'))return 'Enter the name.';
  if(!v('organisation'))return 'Enter the organisation.';
  await api('POST','api/opportunities',Object.fromEntries(data));
  await refresh();toast('Opportunity added to Reviewing');
 });
}

// Change the details of an opportunity (name, deadline, amount, link, text, requirements).
function editOpportunity(i){
 const field=(name,label,type='text',extra='')=>`<div class="mb-3"><label class="form-label" for="e-${name}">${label}</label><input class="form-control" id="e-${name}" name="${name}" type="${type}" value="${esc(i[name]??'')}" ${extra}></div>`;
 const area=(name,label,value,rows,max,hint='')=>`<div class="mb-3"><label class="form-label" for="e-${name}">${label}</label><textarea class="form-control" id="e-${name}" name="${name}" rows="${rows}" maxlength="${max}">${esc(value??'')}</textarea>${hint?`<div class="form-text">${hint}</div>`:''}</div>`;
 dialog('Edit opportunity',
  field('title','Name','text','maxlength="200"')+field('organisation','Organisation','text','maxlength="200"')+field('deadline','Deadline (optional)','date')
  +`<div class="row"><div class="col-sm-4">${field('amount','Amount (optional)','number','min="0" step="any"')}</div><div class="col-sm-3">${field('currency','Currency','text','maxlength="3" placeholder="USD"')}</div><div class="col-sm-5">${field('amount_note','Note (optional)','text','maxlength="200"')}</div></div>`
  +field('application_url','Application link (optional)','url')
  +area('summary','Summary',i.summary,3,5000)+area('description','Description',i.description,5,20000)
  +area('eligibility','Eligibility',(i.eligibility||[]).join('\n'),4,15000,'One requirement per line. The checklist is not changed.'),
  'Save changes',async data=>{
   const v=k=>String(data.get(k)||'').trim();
   if(!v('title'))return 'Enter the name.';
   if(!v('organisation'))return 'Enter the organisation.';
   const body=Object.fromEntries(data);
   body.amount=v('amount')===''?null:Number(v('amount'));
   body.eligibility=String(data.get('eligibility')||'').split('\n').map(x=>x.trim()).filter(Boolean);
   await api('PATCH','api/opportunities/'+i.id,body);
   await refresh();toast('Details saved');
  });
}
function deleteOpportunity(i){
 dialog('Delete this opportunity?',`<p class="mb-0">${esc(i.title)} will be deleted for good, with its checklist, notes, drafts and files. This cannot be undone.${i.stage==='Inbox'||i.stage==='Dismissed'?'':' To keep it but stop working on it, move it to Rejected or Dismissed instead.'}</p>`,'Delete',async()=>{
  await api('DELETE','api/opportunities/'+i.id);
  unsaved.clear(); // nothing is left to save, so leaving is not held back
  location.href=(i.stage==='Inbox'||i.stage==='Dismissed'?'inbox.html':'pipeline.html');
 },true);
}

// Widgets that need the page's HTML to exist first.
function bigCalendar(){
 const el=$('#calendar');if(!el||!window.FullCalendar)return;
 const narrow=matchMedia('(max-width: 767px)').matches;
 new FullCalendar.Calendar(el,{
  initialView:narrow?'deadlines':'dayGridMonth',height:'auto',firstDay:1,
  headerToolbar:narrow?{left:'prev,next',center:'title',right:'deadlines,dayGridMonth'}:{left:'prev,next today',center:'title',right:'dayGridMonth,deadlines'},
  views:{deadlines:{type:'list',duration:{months:3},buttonText:'List'}},
  buttonText:{today:'Today',month:'Month'},noEventsContent:'No deadlines in this period.',
  events:boardItems().filter(i=>i.deadline).map(i=>({title:i.title,start:i.deadline,allDay:true,url:link(i),classNames:['bg-'+TONE[i.stage]+'-subtle','text-'+TONE[i.stage],'border-0','fd-event']}))
 }).render();
}
function board(){
 const wire=()=>{
  drake?.destroy();
  if(!canWrite())return;
  document.querySelectorAll('[data-move]').forEach(x=>x.onclick=()=>move(+x.dataset.move,x.dataset.to));
  if(window.dragula)drake=dragula([...document.querySelectorAll('.fd-stack')],{invalid:el=>!!el.closest('.dropdown,.bd-empty')}).on('drop',(el,target)=>move(+el.dataset.id,target.dataset.stage));
 };
 const filter=()=>{$('.bd-board').innerHTML=columns();wire()};
 $('#bd-search').oninput=e=>{view.text=e.target.value;filter()};
 document.querySelectorAll('[data-show]').forEach(x=>x.onclick=()=>{view.show=x.dataset.show;document.querySelectorAll('[data-show]').forEach(b=>b.setAttribute('aria-pressed',b===x));filter()});
 wire();
}
let drake;
async function move(id,stage){
 const i=ALL.find(x=>x.id===id);
 if(i.stage===stage)return refresh(); // dropped back into its own column
 await act(()=>change(id,{stage}),`${i.title} moved to ${stage}`);
 $(`.task-box[data-id="${id}"] .fd-move`)?.focus();
}

// The drop area survives redraws, so a redraw never cancels an upload in progress.
let drop;
function uploader(){
 const slot=$('#files-slot');if(!slot||!canWrite()||!window.Dropzone)return;
 if(drop)return slot.append(drop.element);
 slot.innerHTML=`<form class="dropzone mb-2" action="api/documents"><div class="dz-message"><i class="display-4 text-muted bx bx-cloud-upload" aria-hidden="true"></i><p class="mb-2">Drop files here, or</p><button type="button" class="btn btn-light">Choose files</button></div></form>`;
 const form=slot.firstElementChild;
 drop=new Dropzone(form,{url:'api/documents',paramName:'file',maxFilesize:15,parallelUploads:1,addRemoveLinks:false,clickable:form.querySelector('button'),dictFileTooBig:'File is larger than 15 MB.',
  params:ONE?{opportunityId:ONE.id}:{}});
 drop.on('error',(file,problem,xhr)=>{
  if(xhr?.status===401)return location.href='login.html';
  toast(`${file.name}: ${problem.error||problem}`,'error');drop.removeFile(file);
 });
 drop.on('success',async file=>{
  drop.removeFile(file);toast('Uploaded '+file.name);
  try{
   FILES=ONE?(await api('GET','api/opportunities/'+ONE.id)).documents:await api('GET','api/documents?library=1');
   if(ONE)ONE.documents=FILES;
   $('#doc-list').innerHTML=fileRows(FILES);wireFiles();
   // the new file can be ticked for Claude at once; the page is not redrawn, so other uploads carry on
   if(ONE&&$('#send-files')){DRAFTS=await api('GET',`api/opportunities/${ONE.id}/drafts`);$('#send-files').innerHTML=sendRows();wireSend()}
  }catch(e){toast(e.message,'error')}
 });
}
function wireFiles(){
 document.querySelectorAll('[data-del-file]').forEach(x=>x.onclick=()=>confirmDelete('Delete this file?',x.dataset.name+' will be deleted.','api/documents/'+x.dataset.delFile));
}

let picker;
function opportunityWidgets(){
 const i=ONE;if(!i)return;
 $('#stage').onchange=async e=>{const stage=e.target.value;await act(()=>change(i.id,{stage}),'Stage changed to '+stage);$('#stage')?.focus()};
 document.querySelectorAll('[data-chk]').forEach(x=>x.onchange=async()=>{const id=x.id,done=x.checked;await act(()=>api('PATCH','api/checklist/'+x.dataset.chk,{done}),'Checklist saved');document.getElementById(id)?.focus()});
 document.querySelectorAll('[data-unchk]').forEach(x=>x.onclick=()=>act(()=>api('DELETE','api/checklist/'+x.dataset.unchk),'Requirement removed','info'));
 const adder=(form,field,url,key,message)=>{if($(form))$(form).onsubmit=async e=>{
  e.preventDefault();const input=$(field),button=e.target.querySelector('button');button.disabled=true;
  try{await api('POST',url,{[key]:input.value});input.value='';await refresh();toast(message)}
  catch(x){toast(x.message,'error')} // the typed text stays
  button.disabled=false;
 }};
 adder('#check-form','#new-check',`api/opportunities/${i.id}/checklist`,'label','Requirement added');
 adder('#note-form','#new-note',`api/opportunities/${i.id}/notes`,'body','Note added');
 document.querySelectorAll('[data-del-note]').forEach(x=>x.onclick=()=>confirmDelete('Delete this note?','The note will be deleted.','api/notes/'+x.dataset.delNote));
 document.querySelectorAll('[data-edit-note]').forEach(x=>x.onclick=()=>{const n=i.notes.find(v=>v.id===+x.dataset.editNote);
  dialog('Edit note',`<textarea class="form-control" name="body" rows="5" maxlength="10000" aria-label="Note">${esc(n.body)}</textarea>`,'Save',async data=>{await api('PATCH','api/notes/'+n.id,{body:data.get('body')});await refresh();toast('Note saved')})});
 draftWidgets();
 if($('#edit-opp'))$('#edit-opp').onclick=()=>editOpportunity(i);
 if($('#delete-opp'))$('#delete-opp').onclick=()=>deleteOpportunity(i);
 if($('#to-calendar'))$('#to-calendar').onclick=()=>save((fileName(i.title)||'deadline')+'.ics',calendarFile(i),'text/calendar;charset=utf-8');
 if(window.flatpickr&&canWrite()){
  picker=flatpickr('#due',{altInput:true,altFormat:'j M Y',dateFormat:'Y-m-d',allowInput:true,disableMobile:true,
   onClose:(dates,value)=>{if(value!==(i.deadline||'')){i.deadline=value||null;act(()=>change(i.id,{deadline:i.deadline}),'Deadline saved')}}});
  // flatpickr hides the original input, so the label must point at the visible one
  picker.altInput.id='due-shown';$('label[for="due"]').htmlFor='due-shown';
 }
}

function draw(){
 const el=$('#page');
 // text typed but not yet added survives a redraw
 const kept=[...el.querySelectorAll('[data-keep]')].map(x=>[x.id,x.value]);
 picker?.destroy();picker=null;
 el.innerHTML=banner()+PAGES[el.dataset.page]();
 kept.forEach(([id,value])=>{const x=document.getElementById(id);if(x)x.value=value});
 bell();
 const count=$('#inbox-count'),waiting=inboxItems().length;if(count){count.textContent=waiting;count.style.display=waiting?'':'none'}
 el.querySelectorAll('[data-add]').forEach(x=>x.onclick=()=>{x.disabled=true;act(()=>change(x.dataset.add,{stage:'Reviewing'}),'Added to Reviewing')});
 el.querySelectorAll('[data-restore]').forEach(x=>x.onclick=()=>{x.disabled=true;act(()=>change(x.dataset.restore,{stage:'Inbox'}),'Restored to Inbox')});
 el.querySelectorAll('[data-dismiss]').forEach(x=>x.onclick=()=>{const o=ALL.find(v=>v.id===+x.dataset.dismiss);
  dialog('Dismiss this opportunity?',`<p class="mb-0">${esc(o.title)} will be removed from your Inbox. You can restore it later.</p>`,'Dismiss',async()=>{await change(o.id,{stage:'Dismissed'});await refresh();toast('Dismissed','info')},true)});
 el.querySelectorAll('[data-new]').forEach(x=>x.onclick=newOpportunity);
 uploader();wireFiles();
 if(el.dataset.page==='platform')platformWidgets();
 if($('#setup-open'))$('#setup-open').onclick=setupGuide;
 if($('#setup-later'))$('#setup-later').onclick=()=>act(async()=>{await api('POST','api/setup/dismiss');ONBOARD.setupNeeded=false},'You can start it later from Settings','info');
 if($('#guide-hide'))$('#guide-hide').onclick=()=>guide(true);
 if($('#guide-show'))$('#guide-show').onclick=()=>guide(false);
 if(el.dataset.page==='settings')settingsWidgets();
 if(el.dataset.page==='calendar')bigCalendar();
 if(el.dataset.page==='pipeline')board();
 if(el.dataset.page==='opportunity')opportunityWidgets();
 if(window.feather)feather.replace();
}
// Search in the top bar with suggestions, as in BRELA Desk. Arrows pick one, Enter opens it.
const mark=(text,q)=>{const i=text.toLowerCase().indexOf(q.toLowerCase());return i<0?esc(text):esc(text.slice(0,i))+'<mark>'+esc(text.slice(i,i+q.length))+'</mark>'+esc(text.slice(i+q.length))};
function topSearch(){
 const form=$('#uniSearch'),input=form.querySelector('input'),box=$('#us-box');
 let chosen=-1,timer;
 const options=()=>[...box.querySelectorAll('.us-item')];
 const close=()=>{clearTimeout(timer);box.classList.remove('open');box.innerHTML='';chosen=-1;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant')};
 const pick=step=>{
  const all=options();if(!all.length)return;
  chosen=chosen<0&&step<0?all.length-1:(chosen+step+all.length)%all.length;
  all.forEach((a,i)=>{a.classList.toggle('sel',i===chosen);a.setAttribute('aria-selected',i===chosen)});
  all[chosen].scrollIntoView({block:'nearest'});input.setAttribute('aria-activedescendant',all[chosen].id);
 };
 input.oninput=()=>{
  close(); // old suggestions must never be opened for new text
  const q=input.value.trim();if(q.length<2)return;
  timer=setTimeout(async()=>{
   let found;try{found=(await api('GET','api/opportunities?limit=8&q='+encodeURIComponent(q))).items}catch(e){return toast(e.message,'error')}
   if(input.value.trim()!==q||document.activeElement!==input)return;
   box.innerHTML=found.length?'<div class="us-head">Opportunities</div>'+found.map(i=>`<a class="us-item" role="option" aria-selected="false" id="us-${i.id}" href="${link(i)}"><i class="bx bx-briefcase"></i><span class="flex-grow-1 text-truncate"><span class="us-t">${mark(i.title,q)}</span><span class="us-s">${mark(i.organisation,q)} · ${i.stage}${i.deadline?' · '+fmt(i.deadline):''}</span></span><i class="bx bx-chevron-right us-go"></i></a>`).join(''):`<div class="us-empty">No matches for “${esc(q)}”</div>`;
   box.classList.add('open');input.setAttribute('aria-expanded','true');
  },220);
 };
 input.onkeydown=e=>{
  if(e.key==='ArrowDown'){e.preventDefault();pick(1)}
  else if(e.key==='ArrowUp'){e.preventDefault();pick(-1)}
  else if(e.key==='Escape'){e.preventDefault();close()}
  else if(e.key==='Enter'){const a=options()[Math.max(chosen,0)];if(a){e.preventDefault();location.href=a.getAttribute('href')}} // otherwise the form opens the results page
 };
 form.addEventListener('focusout',e=>{if(!form.contains(e.relatedTarget))close()});
 box.onmousedown=e=>e.preventDefault(); // keeps the focus while a suggestion is clicked
 if($('#page').dataset.page==='search')input.value=query('q');
}
if(window.Dropzone)Dropzone.autoDiscover=false;
function start(){$('#page').innerHTML=card('',empty('Loading…'));refresh()}
topSearch();
start();
})();
