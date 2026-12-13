// Fursa Desk prototype. Sample data lives in localStorage; the backend replaces it in a later phase.
(function(){
const STAGES=['Reviewing','Applying','Submitted','Won','Rejected'];
const TONE={Reviewing:'info',Applying:'warning',Submitted:'primary',Won:'success',Rejected:'danger'};
const KEY='fursa.v2';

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
 {id:4,name:'Sample: Women in Green Business Award',org:'Sample Climate Fund',due:day(21),stage:'Reviewing',amount:'USD 5,000',fit:68,checks:[['Eco-friendly product',0],['Woman-led',0],['Idea proven elsewhere in Africa',0]],notes:''}],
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
const empty=(text,action='')=>`<div class="fd-empty">${text}${action?`<div class="mt-3">${action}</div>`:''}</div>`;
const color=name=>getComputedStyle(document.documentElement).getPropertyValue('--bs-'+name).trim();

// Page title and breadcrumb, as in the Dason pages.
const title=(h,sub)=>`<div class="row"><div class="col-12"><div class="page-title-box d-sm-flex align-items-center justify-content-between">
 <div><h4 class="mb-1 font-size-18">${h}</h4><p class="text-muted mb-sm-0">${sub}</p></div>
 <div class="page-title-right"><ol class="breadcrumb m-0"><li class="breadcrumb-item"><a href="index.html">Fursa Desk</a></li><li class="breadcrumb-item active">${h}</li></ol></div></div></div></div>`;
const card=(heading,body,cls='')=>`<div class="card ${cls}"><div class="card-body">${heading?`<h5 class="card-title mb-3">${heading}</h5>`:''}${body}</div></div>`;

function dash(){
 const count=s=>S.items.filter(i=>i.stage===s).length;
 const stat=(label,n,icon,tone,href)=>`<div class="col-xl-3 col-6"><div class="card card-h-100"><div class="card-body"><div class="d-flex align-items-center">
  <div class="flex-grow-1"><span class="text-muted mb-3 lh-1 d-block text-truncate">${label}</span><h4 class="mb-0"><a class="text-body stretched-link" href="${href}" aria-label="${label}: ${n}">${n}</a></h4></div>
  <div class="avatar-sm d-none d-sm-block"><span class="avatar-title bg-${tone}-subtle text-${tone} rounded-3 fs-3"><i class="bx ${icon}"></i></span></div></div></div></div></div>`;
 const rows=active().map(i=>`<tr><td><a href="opportunity.html?id=${i.id}" class="fw-semibold text-body">${esc(i.name)}</a><div class="text-muted small">${esc(i.org)} · ${esc(i.amount)}</div></td><td>${stageBadge(i.stage)}</td><td class="text-end">${dueBadge(i.due)}</td></tr>`).join('');
 const inbox=S.inbox.map(i=>`<li class="list-group-item d-flex justify-content-between align-items-start px-0 gap-2"><div><div class="fw-semibold">${esc(i.name)}</div><div class="text-muted small">${esc(i.src)}</div></div>${badge('Fit '+i.fit+'%','primary')}</li>`).join('');
 return title('Dashboard','What needs your attention today')
 +`<div class="row">${stat('New in Inbox',S.inbox.length,'bx-envelope','primary','inbox.html')}${stat('In progress',active().length,'bx-edit','warning','pipeline.html')}${stat('Submitted',count('Submitted'),'bx-send','info','pipeline.html')}${stat('Won',count('Won'),'bx-trophy','success','pipeline.html')}</div>
 <div class="row"><div class="col-xl-4">${card('Opportunities by stage',S.items.length?'<div id="stage-chart" class="apex-charts"></div>':empty('No opportunities yet. Add one from your Inbox.'),'card-h-100')}</div>
 <div class="col-xl-8">${card('Upcoming deadlines',rows?`<div class="table-responsive"><table class="table align-middle mb-0"><thead class="visually-hidden"><tr><th>Opportunity</th><th>Stage</th><th>Time left</th></tr></thead><tbody>${rows}</tbody></table></div>`:empty('Nothing in progress. Review your Inbox.'),'card-h-100')}</div></div>
 <div class="row"><div class="col-12">${card('Waiting in Inbox',inbox?`<ul class="list-group list-group-flush">${inbox}</ul><a href="inbox.html" class="btn btn-primary mt-3">Review Inbox</a>`:empty('Inbox is clear. Claude will add new opportunities here.'))}</div></div>`;
}

function inbox(){
 const cards=byDue(S.inbox).map(i=>card('',`<div class="d-flex justify-content-between flex-wrap gap-2"><div><h5 class="mb-1">${esc(i.name)}</h5><div class="text-muted">${esc(i.org)} · ${esc(i.amount)} · from ${esc(i.src)}</div></div><div>${dueBadge(i.due)} ${badge('Fit '+i.fit+'%','primary')}</div></div>
  <div class="fd-ai my-3"><div><b>Claude summary:</b> ${esc(i.summary)}</div><div class="mt-1"><b>Why it fits:</b> ${esc(i.why)}</div></div>
  <button type="button" class="btn btn-primary me-2" data-add="${i.id}"><i class="bx bx-plus me-1"></i>Add to pipeline</button><button type="button" class="btn btn-light" data-dismiss="${i.id}">Dismiss</button>`)).join('');
 return title('Inbox','Opportunities Claude found. Add the good ones to your pipeline.')+(cards||card('',empty('Inbox is clear. New opportunities from Instagram will appear here.')));
}

// Kanban laid out like Dason tasks-kanban. Each card also has a "Move to" menu for keyboard and touch users.
function pipeline(){
 const task=i=>`<div class="card task-box" data-id="${i.id}"><div class="card-body">
  <div class="dropdown float-end"><button type="button" class="btn btn-link p-0 text-muted fd-move" data-bs-toggle="dropdown" aria-expanded="false" aria-label="Move ${esc(i.name)}"><i class="mdi mdi-dots-vertical h5 m-0"></i></button>
   <div class="dropdown-menu dropdown-menu-end"><h6 class="dropdown-header">Move to</h6>${STAGES.filter(s=>s!==i.stage).map(s=>`<button type="button" class="dropdown-item" data-move="${i.id}" data-to="${s}">${s}</button>`).join('')}</div></div>
  <h5 class="font-size-14"><a href="opportunity.html?id=${i.id}" class="text-body">${esc(i.name)}</a></h5>
  <p class="text-muted mb-3">${esc(i.org)} · ${fmt(i.due)}</p>
  ${dueBadge(i.due)} <span class="badge bg-light text-body">${esc(i.amount)}</span></div></div>`;
 const column=s=>{const list=byDue(S.items.filter(i=>i.stage===s));return `<section class="fd-col border rounded p-3" aria-label="${s}">
  <h4 class="card-title mb-3 d-flex justify-content-between">${s}${badge(list.length,TONE[s])}</h4>
  <div class="task-list fd-stack" data-stage="${s}">${list.map(task).join('')}</div></section>`};
 return title('Pipeline','Drag a card, or use its menu, to change the stage')
  +(S.items.length?'':card('',empty('No opportunities yet.','<a href="inbox.html" class="btn btn-primary">Review Inbox</a>')))
  +`<div class="fd-board">${STAGES.map(column).join('')}</div><div class="visually-hidden" role="status" id="fd-live"></div>`;
}

function detail(){
 const i=find(param());
 if(!i)return title('Not found','This opportunity does not exist')+'<a href="pipeline.html" class="btn btn-primary">Back to pipeline</a>';
 const checks=i.checks.length?i.checks.map((c,k)=>`<div class="form-check mb-2"><input class="form-check-input" type="checkbox" id="c${k}" data-chk="${k}" ${c[1]?'checked':''}><label class="form-check-label" for="c${k}">${esc(c[0])}</label></div>`).join(''):'<p class="text-muted mb-0">No requirements yet. Claude will take them from the call text in a later phase.</p>';
 return title(esc(i.name),`${esc(i.org)} · ${esc(i.amount)} · closes <span id="due-text">${fmt(i.due)}</span> <span id="due-badge">${dueBadge(i.due)}</span>`)
 +`<div class="row"><div class="col-xl-8">
 ${card('Eligibility checklist',checks)}
 ${card('<label for="draft" class="mb-0">Application draft</label>','<textarea class="form-control mb-3" id="draft" rows="4" placeholder="Claude drafting is coming later. You will review every draft before you submit it." disabled></textarea><button type="button" class="btn btn-primary" disabled><i class="bx bx-bot me-1"></i>Ask Claude to draft (coming later)</button>')}
 ${card('<label for="notes" class="mb-0">Notes</label>',`<textarea class="form-control" rows="4" id="notes">${esc(i.notes)}</textarea>`)}
 </div><div class="col-xl-4">
 ${card('','<label class="form-label" for="stage">Stage</label><select class="form-select mb-3" id="stage">'+STAGES.map(s=>`<option ${s===i.stage?'selected':''}>${s}</option>`).join('')+`</select><label class="form-label" for="due">Deadline</label><input type="text" class="form-control" id="due" value="${i.due}">`)}
 ${card('Fit score',`<h3 class="mb-0 fd-fit">${i.fit}%</h3>`)}
 ${card('Documents',`<form class="dropzone" id="files" action="#"><div class="dz-message"><i class="display-4 text-muted bx bx-cloud-upload" aria-hidden="true"></i><p class="mb-2">Drop files here, or</p><button type="button" class="btn btn-light" id="pick">Choose files</button></div></form><p class="text-muted small mt-2 mb-0">Prototype: files are only listed. Nothing is uploaded or saved.</p>`)}
 <a href="pipeline.html" class="btn btn-light mb-4">Back to pipeline</a></div></div>`;
}

function calendar(){
 const soon=byDue(S.items.filter(i=>left(i.due)>=0)).slice(0,5);
 const list=soon.map(i=>`<li class="list-group-item px-0"><a href="opportunity.html?id=${i.id}" class="fw-semibold text-body">${esc(i.name)}</a><div class="small text-muted mb-1">${fmt(i.due)}</div>${stageBadge(i.stage)} ${dueBadge(i.due)}</li>`).join('');
 return title('Calendar','Every deadline by date')+`<div class="row"><div class="col-xl-3 order-2 order-xl-1">${card('Next deadlines',list?`<ul class="list-group list-group-flush">${list}</ul>`:empty('No upcoming deadlines.'))}</div>
  <div class="col-xl-9 order-1 order-xl-2">${card('',(S.items.length?'':empty('No deadlines yet. Add an opportunity from your Inbox.'))+'<div id="calendar"></div>')}</div></div>`;
}

const stub=(h,s)=>()=>title(h,s)+card('',empty('Coming in a later phase.'));
const PAGES={dash,inbox,pipeline,opportunity:detail,calendar,
 docs:stub('Documents','Reusable files for every application: pitch deck, company profile, certificates'),
 settings:stub('Settings','Instagram accounts to watch and the filters Claude uses')};

// Widgets that need the page's HTML to exist first.
function stageChart(){
 const el=$('#stage-chart');if(!el||!window.ApexCharts)return;
 const used=STAGES.filter(s=>S.items.some(i=>i.stage===s));
 new ApexCharts(el,{chart:{type:'donut',height:280,foreColor:color('body-color')},labels:used,series:used.map(s=>S.items.filter(i=>i.stage===s).length),colors:used.map(s=>color(TONE[s])),legend:{position:'bottom'},dataLabels:{enabled:false},plotOptions:{pie:{donut:{labels:{show:true,value:{color:color('body-color')},total:{show:true,label:'Total',color:color('body-color')}}}}}}).render();
}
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
 const stacks=[...document.querySelectorAll('.fd-stack')];
 if(stacks.length&&window.dragula)dragula(stacks,{invalid:el=>!!el.closest('.dropdown')}).on('drop',(el,target)=>move(+el.dataset.id,target.dataset.stage));
}
function move(id,stage){
 const i=find(id);i.stage=stage;save();draw();
 $('#fd-live').textContent=`${i.name} moved to ${stage}`;
 $(`.task-box[data-id="${id}"] .fd-move`)?.focus();
}
function opportunityWidgets(){
 const i=find(param());if(!i)return;
 $('#stage').onchange=e=>{i.stage=e.target.value;save()};
 $('#notes').oninput=e=>{i.notes=e.target.value;save()};
 document.querySelectorAll('[data-chk]').forEach(x=>x.onchange=()=>{i.checks[+x.dataset.chk][1]=x.checked?1:0;save()});
 if(window.flatpickr){
  const picker=flatpickr('#due',{altInput:true,altFormat:'j M Y',dateFormat:'Y-m-d',allowInput:true,disableMobile:true,
   onChange:(dates,value)=>{if(!value)return;i.due=value;save();$('#due-text').textContent=fmt(value);$('#due-badge').innerHTML=dueBadge(value)}});
  // flatpickr hides the original input, so the label must point at the visible one
  picker.altInput.id='due-shown';$('label[for="due"]').htmlFor='due-shown';
 }
 if(window.Dropzone)new Dropzone('#files',{url:'#',autoProcessQueue:false,maxFilesize:15,addRemoveLinks:true,clickable:'#pick',dictFileTooBig:'File is larger than 15 MB.'});
}

function draw(){
 const el=$('#page');el.innerHTML=PAGES[el.dataset.page]();
 const count=$('#inbox-count');if(count){count.textContent=S.inbox.length;count.style.display=S.inbox.length?'':'none'}
 el.querySelectorAll('[data-add]').forEach(x=>x.onclick=()=>{const o=S.inbox.find(v=>v.id===+x.dataset.add);S.inbox=S.inbox.filter(v=>v!==o);S.items.push({id:o.id,name:o.name,org:o.org,due:o.due,stage:'Reviewing',amount:o.amount,fit:o.fit,checks:[],notes:o.summary});save();draw()});
 el.querySelectorAll('[data-dismiss]').forEach(x=>x.onclick=()=>{S.inbox=S.inbox.filter(v=>v.id!==+x.dataset.dismiss);save();draw()});
 el.querySelectorAll('[data-move]').forEach(x=>x.onclick=()=>move(+x.dataset.move,x.dataset.to));
 if(el.dataset.page==='dash')stageChart();
 if(el.dataset.page==='calendar')bigCalendar();
 if(el.dataset.page==='pipeline')board();
 if(el.dataset.page==='opportunity')opportunityWidgets();
 if(window.feather)feather.replace();
}
if(window.Dropzone)Dropzone.autoDiscover=false;
draw();
document.addEventListener('click',e=>{if(e.target.closest('#fd-reset')){e.preventDefault();try{localStorage.removeItem(KEY)}catch(x){}location.reload()}});
})();
