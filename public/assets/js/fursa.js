// Fursa Desk prototype. Sample data lives in localStorage; the backend replaces it in a later phase.
(function(){
const STAGES=['Reviewing','Applying','Submitted','Won','Rejected'];
const TONE={Reviewing:'info',Applying:'warning',Submitted:'primary',Won:'success',Rejected:'danger'};
const KEY='fursa.v3';
const HEX={Reviewing:'#50a5f1',Applying:'#f1b44c',Submitted:'#556ee6',Won:'#34c38f',Rejected:'#f46a6a'};
const SOON=14; // a deadline this many days away, or closer, needs attention

// Dates are plain "YYYY-MM-DD" strings read as local days, never as UTC.
const pad=n=>String(n).padStart(2,'0');
const iso=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const toDate=s=>{const[y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const day=n=>{const d=new Date();d.setDate(d.getDate()+n);return iso(d)};
const left=s=>Math.round((toDate(s)-toDate(iso(new Date())))/864e5);
const fmt=s=>toDate(s).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});

const seed=()=>({items:[
 {id:1,name:'Sample: Tanzania IndabaX 2026 Startup-Developer Challenge',org:'IndabaX Tanzania',due:day(7),stage:'Submitted',amount:'Exhibition slot',fit:92,checks:[['Startup paired with a developer',1],['Working prototype',1],['Based in Tanzania',1]],notes:'Paired with Agrismart. Track B exhibition.'},
 {id:2,name:'Sample: Africa Youth Tech Grant',org:'Sample Foundation',due:day(34),stage:'Applying',amount:'USD 25,000',fit:81,checks:[['Founder under 35',1],['Registered company',0],['Africa-focused product',1]],notes:'Needs company registration certificate and a 2-minute pitch video.'},
 {id:3,name:'Sample: East Africa Agritech Accelerator',org:'Sample Accelerator',due:day(52),stage:'Reviewing',amount:'USD 10,000 + mentorship',fit:74,checks:[['Agriculture focus',0],['Pre-seed or seed stage',0],['Team of 2 or more',0]],notes:''},
 {id:4,name:'Sample: Women in Green Business Award',org:'Sample Climate Fund',due:day(9),stage:'Reviewing',amount:'USD 5,000',fit:68,checks:[['Eco-friendly product',0],['Woman-led',0],['Idea proven elsewhere in Africa',0]],notes:''}],
 inbox:[
 {id:101,name:'Sample: Digital Innovation Challenge 2027',org:'Sample Telco',due:day(60),amount:'TZS 20,000,000',fit:86,src:'@sample_innovation_tz',summary:'Open to Tanzanian tech startups building financial inclusion tools. Apply online with a pitch deck and demo link.',why:'Matches Odessa Lab (software, Tanzania) and the deadline is comfortable.'},
 {id:102,name:'Sample: Youth Entrepreneurs Pitch Day',org:'Sample Youth Council',due:day(10),amount:'Seed grant + training',fit:63,src:'@sample_youth_hub',summary:'Pitch event for youth-led businesses in Dar es Salaam. Register by form; finalists pitch live.',why:'Good location fit, but the prize is small and the deadline is close.'}]});

let S;
try{S=JSON.parse(localStorage.getItem(KEY))}catch(e){}
if(!S||!Array.isArray(S.items)||!Array.isArray(S.inbox))S=seed();
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(S))}catch(e){}};

const $=s=>document.querySelector(s);
const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const param=()=>+new URLSearchParams(location.search).get('id');
const find=id=>S.items.find(x=>x.id===id);
const byDue=list=>[...list].sort((a,b)=>a.due.localeCompare(b.due));
const active=()=>byDue(S.items.filter(i=>['Reviewing','Applying'].includes(i.stage)));
const badge=(text,tone)=>`<span class="badge bg-${tone}-subtle text-${tone}">${text}</span>`;
const dueBadge=d=>{const n=left(d);return badge(n<0?'Closed':n===0?'Due today':n===1?'1 day left':n+' days left',n<0?'secondary':n<=14?'danger':n<=30?'warning':'success')};
const stageBadge=s=>badge(s,TONE[s]);
// Only opportunities not yet submitted can be closing or overdue.
const open=i=>['Reviewing','Applying'].includes(i.stage);
const closing=i=>open(i)&&left(i.due)>=0&&left(i.due)<=SOON;
const overdue=i=>open(i)&&left(i.due)<0;
const plural=(n,word,many=word+'s')=>`${n} ${n===1?word:many}`;
const fitBadge=i=>i.fit==null?'':badge('Fit '+i.fit+'%','primary');
const empty=(text,action='')=>`<div class="fd-empty">${text}${action?`<div class="mt-3">${action}</div>`:''}</div>`;

// Page header: title, one line of context and the page's main action (as in BRELA Desk).
const title=(h,sub,action='')=>`<div class="row"><div class="col-12"><div class="page-title-box d-sm-flex align-items-center justify-content-between gap-3">
 <div><h4 class="mb-1 font-size-18">${h}</h4><p class="text-muted mb-2 mb-sm-0">${sub}</p></div><div class="flex-shrink-0">${action}</div></div></div></div>`;
const newButton='<button type="button" class="btn btn-primary" data-new><i class="bx bx-plus me-1"></i>New opportunity</button>';
const card=(heading,body,cls='')=>`<div class="card ${cls}"><div class="card-body">${heading?`<h5 class="card-title mb-3">${heading}</h5>`:''}${body}</div></div>`;

const row=i=>`<a class="dx-row" href="opportunity.html?id=${i.id}"><span class="dx-stripe" style="background:${HEX[i.stage]}"></span>
 <span class="dx-main"><span class="d-block fw-semibold text-body">${esc(i.name)}</span><span class="d-block text-muted small">${esc(i.org)} · ${esc(i.amount)}</span></span>
 <span class="dx-end">${stageBadge(i.stage)}<span class="dx-due ${left(i.due)<0?'late':'now'}">${left(i.due)<0?'Deadline passed':left(i.due)===0?'Due today':plural(left(i.due),'day')+' left'}</span></span></a>`;

function dash(){
 const count=s=>S.items.filter(i=>i.stage===s).length;
 const total=S.items.length+S.inbox.length;
 const attention=byDue(S.items.filter(i=>closing(i)||overdue(i)));
 const soon=S.items.filter(closing).length,late=S.items.filter(overdue).length;
 const stat=(label,n,note,icon,tone,href)=>{const pct=total?Math.round(n/total*100):0;return `<div class="col-6 col-md-4 col-xl"><div class="card dx-kpi mb-0 ${label==='Closing soon'&&n?'dx-alert':''}"><div class="card-body">
  <div class="d-flex align-items-center justify-content-between mb-3"><span class="dx-ic bg-${tone}-subtle text-${tone}"><i class="bx ${icon}"></i></span><span class="small fw-semibold text-${tone}" title="Share of all opportunities">${pct}%</span></div>
  <div class="dx-num">${n}</div><a class="d-block fw-medium text-body stretched-link" href="${href}">${label}</a><div class="text-muted small">${note}</div>
  <div class="dx-meter bg-${tone}-subtle"><span class="bg-${tone}" style="width:${pct}%"></span></div></div></div></div>`};
 const bar=S.items.length?`<div class="dx-bar" role="img" aria-label="Opportunities by stage: ${STAGES.map(s=>`${s} ${count(s)}`).join(', ')}">${STAGES.filter(count).map(s=>`<span style="flex:${count(s)};background:${HEX[s]}" title="${s}: ${count(s)}"></span>`).join('')}</div>
  <div class="dx-legend">${STAGES.map(s=>`<div class="dx-lg"><i style="background:${HEX[s]}"></i><div><div class="text-muted small">${s}</div><div><b>${count(s)}</b> <span class="text-muted small">${Math.round(count(s)/S.items.length*100)}%</span></div></div></div>`).join('')}</div>`:empty('No opportunities yet. Add one, or approve one from your Inbox.');
 const inbox=S.inbox.map(i=>`<li class="list-group-item d-flex justify-content-between align-items-start px-0 gap-2"><div><div class="fw-semibold">${esc(i.name)}</div><div class="text-muted small">${esc(i.src)}</div></div>${fitBadge(i)}</li>`).join('');
 const hour=new Date().getHours();
 const need=soon?`<span class="text-danger fw-semibold">${plural(soon,'deadline is','deadlines are')} close</span>`:late?`<span class="text-danger fw-semibold">${plural(late,'deadline has','deadlines have')} passed</span>`:'no deadlines are close';
 return title(`Good ${hour<12?'morning':hour<17?'afternoon':'evening'}, Davy`,`${new Date().toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric'})} · ${need}`,newButton)
 +`<div class="row g-3 mb-3">${stat('Inbox',S.inbox.length,'waiting for you','bx-envelope','primary','inbox.html')}${stat('Applying',count('Applying'),'being prepared','bx-edit','warning','pipeline.html')}${stat('Submitted',count('Submitted'),'waiting for a result','bx-send','info','pipeline.html')}${stat('Closing soon',soon,`${SOON} days or less`,'bx-alarm-exclamation','danger','pipeline.html?show=soon')}${stat('Won',count('Won'),'successful','bx-check-circle','success','pipeline.html')}</div>
 ${card('<span class="d-flex justify-content-between align-items-center">Pipeline <a href="pipeline.html" class="btn btn-sm btn-soft-primary">Open board</a></span>',bar)}
 <div class="row"><div class="col-xl-8">${card('Needs attention',`<p class="text-muted small">Not submitted yet, and closing within ${SOON} days or already closed</p>`+(attention.length?attention.map(row).join(''):empty('Nothing needs attention.')),'card-h-100')}</div>
 <div class="col-xl-4">${card('Waiting in Inbox',inbox?`<ul class="list-group list-group-flush">${inbox}</ul><a href="inbox.html" class="btn btn-primary mt-3">Review Inbox</a>`:empty('Inbox is clear. Claude will add new opportunities here.'),'card-h-100')}</div></div>`;
}

function inbox(){
 const cards=byDue(S.inbox).map(i=>card('',`<div class="d-flex justify-content-between flex-wrap gap-2"><div><h5 class="mb-1">${esc(i.name)}</h5><div class="text-muted">${esc(i.org)} · ${esc(i.amount)} · from ${esc(i.src)}</div></div><div>${dueBadge(i.due)} ${fitBadge(i)}</div></div>
  <div class="fd-ai my-3"><div><b>Claude summary:</b> ${esc(i.summary)}</div><div class="mt-1"><b>Why it fits:</b> ${esc(i.why)}</div></div>
  <button type="button" class="btn btn-primary me-2" data-add="${i.id}"><i class="bx bx-plus me-1"></i>Add to pipeline</button><button type="button" class="btn btn-light" data-dismiss="${i.id}">Dismiss</button>`)).join('');
 return title('Inbox','Opportunities Claude found. Add the good ones to your pipeline.')+(cards||card('',empty('Inbox is clear. New opportunities from Instagram will appear here.')));
}

// Board as in BRELA Desk: coloured column tops, filters, a red edge on cards that need attention.
const view={text:'',show:new URLSearchParams(location.search).get('show')==='soon'?'soon':'all'};
const SHOW={all:['All',()=>true],soon:['Closing soon',closing],late:['Overdue',overdue]};
function columns(){
 const match=i=>SHOW[view.show][1](i)&&`${i.name} ${i.org}`.toLowerCase().includes(view.text.toLowerCase());
 const task=i=>{const done=i.checks.filter(c=>c[1]).length;return `<div class="task-box bd-card ${closing(i)||overdue(i)?'is-late':''}" data-id="${i.id}">
  <div class="dropdown float-end"><button type="button" class="btn btn-link p-0 text-muted fd-move" data-bs-toggle="dropdown" aria-expanded="false" aria-label="Move ${esc(i.name)}"><i class="mdi mdi-dots-vertical h5 m-0"></i></button>
   <div class="dropdown-menu dropdown-menu-end"><h6 class="dropdown-header">Move to</h6>${STAGES.filter(s=>s!==i.stage).map(s=>`<button type="button" class="dropdown-item" data-move="${i.id}" data-to="${s}">${s}</button>`).join('')}</div></div>
  <h5 class="font-size-14 mb-1"><a href="opportunity.html?id=${i.id}" class="bd-name">${esc(i.name)}</a></h5>
  <p class="text-muted small mb-2">${esc(i.org)}</p><span class="bd-code">${esc(i.amount)}</span>
  <div class="bd-foot">${i.checks.length?`<span class="small text-muted" title="Checklist">${done}/${i.checks.length} ready</span>`:''}<span class="ms-auto">${dueBadge(i.due)}</span></div></div>`};
 return STAGES.map(s=>{const all=byDue(S.items.filter(i=>i.stage===s)),list=all.filter(match),soon=all.filter(closing).length;
  return `<section class="bd-col" aria-label="${s}"><div class="bd-head" style="border-top-color:${HEX[s]}"><span class="bd-dot" style="background:${HEX[s]}"></span><h4 class="fw-semibold flex-grow-1 font-size-14 mb-0">${s}</h4>${soon?`<span class="bd-late">${soon} closing</span>`:''}<span class="bd-n">${list.length}</span></div>
  <div class="bd-drop fd-stack" data-stage="${s}">${list.map(task).join('')}<div class="bd-empty">${all.length&&!list.length?'No match':'Drop a card here'}</div></div></section>`}).join('');
}
function pipeline(){
 return title('Pipeline','Drag a card, or use its menu, to change the stage',newButton)
  +`<div class="bd-bar"><input type="search" class="form-control" id="bd-search" placeholder="Search name or organisation" aria-label="Search the board" value="${esc(view.text)}">
   <div class="bd-seg" role="group" aria-label="Show">${Object.entries(SHOW).map(([k,[label]])=>`<button type="button" data-show="${k}" aria-pressed="${k===view.show}">${label}</button>`).join('')}</div></div>
  <div class="bd-board">${columns()}</div>`;
}

function detail(){
 const i=find(param());
 if(!i)return title('Not found','This opportunity does not exist')+'<a href="pipeline.html" class="btn btn-primary">Back to pipeline</a>';
 const checks=i.checks.length?i.checks.map((c,k)=>`<div class="form-check mb-2"><input class="form-check-input" type="checkbox" id="c${k}" data-chk="${k}" ${c[1]?'checked':''}><label class="form-check-label" for="c${k}">${esc(c[0])}</label></div>`).join(''):'<p class="text-muted mb-0">No requirements yet. Claude will take them from the call text in a later phase.</p>';
 return `<a href="pipeline.html" class="d-inline-block text-muted mb-2"><i class="bx bx-left-arrow-alt"></i> Pipeline</a>`
 +title(esc(i.name),`${esc(i.org)} · ${esc(i.amount)} · closes <span id="due-text">${fmt(i.due)}</span> <span id="due-badge">${dueBadge(i.due)}</span>`)
 +`<div class="row"><div class="col-xl-8">
 ${card('Eligibility checklist',checks)}
 ${card('<label for="draft" class="mb-0">Application draft</label>','<textarea class="form-control mb-3" id="draft" rows="4" placeholder="Claude drafting is coming later. You will review every draft before you submit it." disabled></textarea><button type="button" class="btn btn-primary" disabled><i class="bx bx-bot me-1"></i>Ask Claude to draft (coming later)</button>')}
 ${card('<label for="notes" class="mb-0">Notes</label>',`<textarea class="form-control" rows="4" id="notes">${esc(i.notes)}</textarea>`)}
 </div><div class="col-xl-4">
 ${card('','<label class="form-label" for="stage">Stage</label><select class="form-select mb-3" id="stage">'+STAGES.map(s=>`<option ${s===i.stage?'selected':''}>${s}</option>`).join('')+`</select><label class="form-label" for="due">Deadline</label><input type="text" class="form-control" id="due" value="${i.due}">`)}
 ${card('Fit score',i.fit==null?'<p class="text-muted mb-0">Not scored. You added this one yourself.</p>':`<h3 class="mb-0 fd-fit">${i.fit}%</h3>`)}
 ${card('Documents',`<form class="dropzone" id="files" action="#"><div class="dz-message"><i class="display-4 text-muted bx bx-cloud-upload" aria-hidden="true"></i><p class="mb-2">Drop files here, or</p><button type="button" class="btn btn-light" id="pick">Choose files</button></div></form><p class="text-muted small mt-2 mb-0">Prototype: files are only listed. Nothing is uploaded or saved.</p>`)}
 </div></div>`;
}

function calendar(){
 const soon=byDue(S.items.filter(i=>left(i.due)>=0)).slice(0,5);
 const list=soon.map(i=>`<li class="list-group-item px-0"><a href="opportunity.html?id=${i.id}" class="fw-semibold text-body">${esc(i.name)}</a><div class="small text-muted mb-1">${fmt(i.due)}</div>${stageBadge(i.stage)} ${dueBadge(i.due)}</li>`).join('');
 return title('Calendar','Every deadline by date',newButton)+`<div class="row"><div class="col-xl-3 order-2 order-xl-1">${card('Next deadlines',list?`<ul class="list-group list-group-flush">${list}</ul>`:empty('No upcoming deadlines.'))}</div>
  <div class="col-xl-9 order-1 order-xl-2">${card('',(S.items.length?'':empty('No deadlines yet. Add an opportunity from your Inbox.'))+'<div id="calendar"></div>')}</div></div>`;
}

const stub=(h,s)=>()=>title(h,s)+card('',empty('Coming in a later phase.'));
const PAGES={dash,inbox,pipeline,opportunity:detail,calendar,
 docs:stub('Documents','Reusable files for every application: pitch deck, company profile, certificates'),
 settings:stub('Settings','Instagram accounts to watch and the filters Claude uses')};

// Toasts and dialogs, as in BRELA Desk.
function toast(message,type='success'){
 let box=$('#toast-box');
 if(!box){document.body.insertAdjacentHTML('beforeend','<div id="toast-box" role="status"></div>');box=$('#toast-box')}
 const t=document.createElement('div');t.className='btoast '+type;
 t.innerHTML=`<i class="bx ${type==='info'?'bx-info-circle':'bx-check-circle'}"></i><span>${esc(message)}</span>`;
 box.append(t);setTimeout(()=>t.remove(),4200);
}
function dialog(heading,body,okText,onOk,danger){
 document.body.insertAdjacentHTML('beforeend',`<div class="modal fade" tabindex="-1" aria-labelledby="dlg-title"><div class="modal-dialog modal-dialog-centered"><form class="modal-content" novalidate>
  <div class="modal-header"><h5 class="modal-title" id="dlg-title">${heading}</h5><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
  <div class="modal-body">${body}<div class="text-danger mt-2" role="alert" data-err></div></div>
  <div class="modal-footer"><button type="button" class="btn btn-light" data-bs-dismiss="modal">Cancel</button><button type="submit" class="btn btn-${danger?'danger':'primary'}">${okText}</button></div></form></div></div>`);
 const el=document.body.lastElementChild,modal=new bootstrap.Modal(el),form=el.querySelector('form'),back=document.activeElement;
 el.addEventListener('shown.bs.modal',()=>(el.querySelector('input')||el.querySelector('.modal-footer [data-bs-dismiss]')).focus());
 el.addEventListener('hidden.bs.modal',()=>{modal.dispose();el.remove();if(back?.isConnected)back.focus()});
 form.onsubmit=e=>{e.preventDefault();const problem=onOk(new FormData(form));if(problem)el.querySelector('[data-err]').textContent=problem;else modal.hide()};
 modal.show();
}
function newOpportunity(){
 const field=(name,label,type='text',extra='')=>`<div class="mb-3"><label class="form-label" for="n-${name}">${label}</label><input class="form-control" id="n-${name}" name="${name}" type="${type}" ${extra}></div>`;
 dialog('New opportunity',field('name','Name')+field('org','Organisation')+field('due','Deadline','date')+field('amount','Prize or amount (optional)'),'Add to pipeline',data=>{
  const v=k=>String(data.get(k)||'').trim();
  if(!v('name'))return 'Enter the name.';
  if(!v('org'))return 'Enter the organisation.';
  if(!v('due'))return 'Choose the deadline.';
  const id=Math.max(0,...S.items.map(i=>i.id),...S.inbox.map(i=>i.id))+1;
  S.items.push({id,name:v('name'),org:v('org'),due:v('due'),stage:'Reviewing',amount:v('amount')||'Amount not stated',fit:null,checks:[],notes:''});
  save();draw();toast('Opportunity added to Reviewing');
 });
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
  events:S.items.map(i=>({title:i.name,start:i.due,allDay:true,url:'opportunity.html?id='+i.id,classNames:['bg-'+TONE[i.stage]+'-subtle','text-'+TONE[i.stage],'border-0','fd-event']}))
 }).render();
}
function board(){
 const wire=()=>{
  const stacks=[...document.querySelectorAll('.fd-stack')];
  document.querySelectorAll('[data-move]').forEach(x=>x.onclick=()=>move(+x.dataset.move,x.dataset.to));
  drake?.destroy();
  if(window.dragula)drake=dragula(stacks,{invalid:el=>!!el.closest('.dropdown,.bd-empty')}).on('drop',(el,target)=>move(+el.dataset.id,target.dataset.stage));
 };
 const refresh=()=>{$('.bd-board').innerHTML=columns();wire()};
 $('#bd-search').oninput=e=>{view.text=e.target.value;refresh()};
 document.querySelectorAll('[data-show]').forEach(x=>x.onclick=()=>{view.show=x.dataset.show;document.querySelectorAll('[data-show]').forEach(b=>b.setAttribute('aria-pressed',b===x));refresh()});
 wire();
}
let drake;
function move(id,stage){
 const i=find(id);i.stage=stage;save();draw();
 toast(`${i.name} moved to ${stage}`);
 $(`.task-box[data-id="${id}"] .fd-move`)?.focus();
}
function opportunityWidgets(){
 const i=find(param());if(!i)return;
 $('#stage').onchange=e=>{i.stage=e.target.value;save();toast('Stage changed to '+i.stage)};
 $('#notes').oninput=e=>{i.notes=e.target.value;save()};
 document.querySelectorAll('[data-chk]').forEach(x=>x.onchange=()=>{i.checks[+x.dataset.chk][1]=x.checked?1:0;save()});
 if(window.flatpickr){
  const picker=flatpickr('#due',{altInput:true,altFormat:'j M Y',dateFormat:'Y-m-d',allowInput:true,disableMobile:true,
   onChange:(dates,value)=>{if(!value)return;i.due=value;save();$('#due-text').textContent=fmt(value);$('#due-badge').innerHTML=dueBadge(value);toast('Deadline saved')}});
  // flatpickr hides the original input, so the label must point at the visible one
  picker.altInput.id='due-shown';$('label[for="due"]').htmlFor='due-shown';
 }
 if(window.Dropzone)new Dropzone('#files',{url:'#',autoProcessQueue:false,maxFilesize:15,addRemoveLinks:true,clickable:'#pick',dictFileTooBig:'File is larger than 15 MB.'});
}

function draw(){
 const el=$('#page');el.innerHTML=PAGES[el.dataset.page]();
 const count=$('#inbox-count');if(count){count.textContent=S.inbox.length;count.style.display=S.inbox.length?'':'none'}
 el.querySelectorAll('[data-add]').forEach(x=>x.onclick=()=>{const o=S.inbox.find(v=>v.id===+x.dataset.add);S.inbox=S.inbox.filter(v=>v!==o);S.items.push({id:o.id,name:o.name,org:o.org,due:o.due,stage:'Reviewing',amount:o.amount,fit:o.fit,checks:[],notes:o.summary});save();draw();toast('Added to Reviewing')});
 el.querySelectorAll('[data-dismiss]').forEach(x=>x.onclick=()=>{const o=S.inbox.find(v=>v.id===+x.dataset.dismiss);
  dialog('Dismiss this opportunity?',`<p class="mb-0">${esc(o.name)} will be removed from your Inbox.</p>`,'Dismiss',()=>{S.inbox=S.inbox.filter(v=>v!==o);save();draw();toast('Dismissed','info')},true)});
 el.querySelectorAll('[data-new]').forEach(x=>x.onclick=newOpportunity);
 if(el.dataset.page==='calendar')bigCalendar();
 if(el.dataset.page==='pipeline')board();
 if(el.dataset.page==='opportunity')opportunityWidgets();
 if(window.feather)feather.replace();
}
if(window.Dropzone)Dropzone.autoDiscover=false;
draw();
document.addEventListener('click',e=>{if(e.target.closest('#fd-reset')){e.preventDefault();try{localStorage.removeItem(KEY)}catch(x){}location.reload()}});
})();
