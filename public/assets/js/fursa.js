// Fursa Desk prototype. Sample data lives in localStorage; the backend replaces it later.
(function(){
const STAGES=['Reviewing','Applying','Submitted','Won','Rejected'];
const TONE={Reviewing:'info',Applying:'warning',Submitted:'primary',Won:'success',Rejected:'danger'};
const day=n=>{const d=new Date();d.setDate(d.getDate()+n);return d.toISOString().slice(0,10)};
const seed=()=>({items:[
 {id:1,name:'Tanzania IndabaX 2026 Startup-Developer Challenge',org:'IndabaX Tanzania',due:day(7),stage:'Submitted',amount:'Exhibition slot',fit:92,link:'',checks:[['Startup paired with a developer',1],['Working prototype',1],['Based in Tanzania',1]],notes:'Paired with Agrismart. Track B exhibition.'},
 {id:2,name:'Sample: Africa Youth Tech Grant',org:'Sample Foundation',due:day(34),stage:'Applying',amount:'USD 25,000',fit:81,link:'',checks:[['Founder under 35',1],['Registered company',0],['Africa-focused product',1]],notes:'Needs company registration certificate and a 2-minute pitch video.'},
 {id:3,name:'Sample: East Africa Agritech Accelerator',org:'Sample Accelerator',due:day(52),stage:'Reviewing',amount:'USD 10,000 + mentorship',fit:74,link:'',checks:[['Agriculture focus',0],['Pre-seed or seed stage',0],['Team of 2 or more',0]],notes:''},
 {id:4,name:'Sample: Women in Green Business Award',org:'Sample Climate Fund',due:day(21),stage:'Reviewing',amount:'USD 5,000',fit:68,link:'',checks:[['Eco-friendly product',0],['Woman-led',0],['Idea proven elsewhere in Africa',0]],notes:''}],
 inbox:[
 {id:101,name:'Sample: Digital Innovation Challenge 2027',org:'Sample Telco',due:day(60),amount:'TZS 20,000,000',fit:86,src:'@sample_innovation_tz',summary:'Open to Tanzanian tech startups building financial inclusion tools. Apply online with a pitch deck and demo link.',why:'Matches Odessa Lab (software, Tanzania) and the deadline is comfortable.'},
 {id:102,name:'Sample: Youth Entrepreneurs Pitch Day',org:'Sample Youth Council',due:day(10),amount:'Seed grant + training',fit:63,src:'@sample_youth_hub',summary:'Pitch event for youth-led businesses in Dar es Salaam. Register by form; finalists pitch live.',why:'Good location fit, but the prize is small and the deadline is close.'}]});
let S;try{S=JSON.parse(localStorage.getItem('fursa.v1'))}catch(e){}
if(!S)S=seed();
const save=()=>{try{localStorage.setItem('fursa.v1',JSON.stringify(S))}catch(e){}};
const $=s=>document.querySelector(s), esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const left=d=>Math.ceil((new Date(d)-new Date(new Date().toDateString()))/864e5);
const dueBadge=d=>{const n=left(d);const t=n<0?'secondary':n<=14?'danger':n<=30?'warning':'success';return `<span class="badge bg-${t}-subtle text-${t}">${n<0?'Closed':n===0?'Due today':n+' days left'}</span>`};
const stageBadge=s=>`<span class="badge bg-${TONE[s]}-subtle text-${TONE[s]}">${s}</span>`;
const fmt=d=>new Date(d).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
const title=(h,sub,right='')=>`<div class="row"><div class="col-12"><div class="page-title-box d-sm-flex align-items-center justify-content-between"><div><h4 class="mb-1 font-size-18">${h}</h4><p class="text-muted mb-0">${sub}</p></div><div class="page-title-right">${right}</div></div></div></div>`;
const find=id=>S.items.find(x=>x.id===id);
const active=()=>S.items.filter(i=>['Reviewing','Applying'].includes(i.stage)).sort((a,b)=>a.due.localeCompare(b.due));

function dash(){
 const c=s=>S.items.filter(i=>i.stage===s).length;
 const stat=(l,n,ic,t)=>`<div class="col-md-3 col-6"><div class="card"><div class="card-body"><div class="d-flex align-items-center"><div class="flex-grow-1"><p class="text-muted fw-medium mb-2">${l}</p><h4 class="mb-0">${n}</h4></div><div class="avatar-sm"><span class="avatar-title bg-${t}-subtle text-${t} rounded-3 fs-3"><i class="bx ${ic}"></i></span></div></div></div></div></div>`;
 const rows=active().map(i=>`<tr><td><a href="opportunity.html?id=${i.id}" class="fw-semibold text-body">${esc(i.name)}</a><div class="text-muted small">${esc(i.org)} · ${esc(i.amount)}</div></td><td>${stageBadge(i.stage)}</td><td class="text-end">${dueBadge(i.due)}</td></tr>`).join('');
 const inb=S.inbox.map(i=>`<li class="list-group-item d-flex justify-content-between align-items-start px-0"><div><div class="fw-semibold">${esc(i.name)}</div><div class="text-muted small">${esc(i.src)}</div></div><span class="badge bg-primary-subtle text-primary">Fit ${i.fit}%</span></li>`).join('');
 return title('Dashboard','What needs your attention today')+`<div class="row">${stat('New in Inbox',S.inbox.length,'bx-inbox','primary')}${stat('In progress',active().length,'bx-edit','warning')}${stat('Submitted',c('Submitted'),'bx-send','info')}${stat('Won',c('Won'),'bx-trophy','success')}</div>
 <div class="row"><div class="col-xl-8"><div class="card"><div class="card-body"><h5 class="card-title mb-3">Upcoming deadlines</h5>${rows?`<div class="table-responsive"><table class="table align-middle mb-0"><tbody>${rows}</tbody></table></div>`:'<div class="fd-empty">Nothing in progress. Review your Inbox.</div>'}</div></div></div>
 <div class="col-xl-4"><div class="card"><div class="card-body"><h5 class="card-title mb-3">Waiting in Inbox</h5>${inb?`<ul class="list-group list-group-flush">${inb}</ul><a href="inbox.html" class="btn btn-primary w-100 mt-3">Review Inbox</a>`:'<div class="fd-empty">Inbox is clear. Claude will add new opportunities here.</div>'}</div></div></div></div>`;
}
function inbox(){
 const cards=S.inbox.map(i=>`<div class="card"><div class="card-body"><div class="d-flex justify-content-between flex-wrap gap-2"><div><h5 class="mb-1">${esc(i.name)}</h5><div class="text-muted">${esc(i.org)} · ${esc(i.amount)} · from ${esc(i.src)}</div></div><div>${dueBadge(i.due)} <span class="badge bg-primary-subtle text-primary">Fit ${i.fit}%</span></div></div>
 <div class="fd-ai my-3"><div><b>Claude summary:</b> ${esc(i.summary)}</div><div class="mt-1"><b>Why it fits:</b> ${esc(i.why)}</div></div>
 <button class="btn btn-primary me-2" data-add="${i.id}"><i class="bx bx-plus me-1"></i>Add to pipeline</button><button class="btn btn-light" data-dismiss="${i.id}">Dismiss</button></div></div>`).join('');
 return title('Inbox','Opportunities Claude found on Instagram. Add the good ones to your pipeline.')+(cards||'<div class="card"><div class="card-body fd-empty">Inbox is clear. New opportunities from Instagram will appear here.</div></div>');
}
function pipeline(){
 const col=s=>{const l=S.items.filter(i=>i.stage===s);return `<div class="fd-col"><h6>${s}<span class="badge bg-${TONE[s]}-subtle text-${TONE[s]}">${l.length}</span></h6><div class="fd-stack" data-stage="${s}">${l.map(i=>`<div class="card fd-card" data-id="${i.id}"><div class="card-body p-3"><a class="t" href="opportunity.html?id=${i.id}">${esc(i.name)}</a><div class="text-muted small mb-2">${esc(i.org)}</div>${dueBadge(i.due)} <span class="badge bg-light text-body">${esc(i.amount)}</span></div></div>`).join('')}</div></div>`};
 return title('Pipeline','Drag a card to change its stage')+`<div class="fd-board">${STAGES.map(col).join('')}</div>`;
}
function detail(){
 const i=find(+new URLSearchParams(location.search).get('id'));
 if(!i)return title('Not found','This opportunity does not exist')+'<a href="pipeline.html" class="btn btn-primary">Back to pipeline</a>';
 const chk=i.checks.length?i.checks.map((c,k)=>`<div class="form-check mb-2"><input class="form-check-input" type="checkbox" id="c${k}" data-chk="${k}" ${c[1]?'checked':''}><label class="form-check-label" for="c${k}">${esc(c[0])}</label></div>`).join(''):'<p class="text-muted mb-0">No requirements yet. Claude can extract them from the call text.</p>';
 return title(esc(i.name),`${esc(i.org)} · ${esc(i.amount)} · closes ${fmt(i.due)} ${dueBadge(i.due)}`,'<a href="pipeline.html" class="btn btn-light">Back to pipeline</a>')+`<div class="row"><div class="col-xl-8">
 <div class="card"><div class="card-body"><h5 class="card-title mb-3">Eligibility checklist</h5>${chk}</div></div>
 <div class="card"><div class="card-body"><h5 class="card-title mb-3">Application draft</h5><textarea class="form-control mb-3" rows="5" placeholder="Claude will draft answers here from your Odessa Lab profile. You review before anything is sent."></textarea><button class="btn btn-primary"><i class="bx bx-bot me-1"></i>Ask Claude to draft</button></div></div>
 <div class="card"><div class="card-body"><h5 class="card-title mb-3">Notes</h5><textarea class="form-control" rows="4" id="notes">${esc(i.notes)}</textarea></div></div></div>
 <div class="col-xl-4"><div class="card"><div class="card-body"><h5 class="card-title mb-3">Status</h5><select class="form-select" id="stage">${STAGES.map(s=>`<option ${s===i.stage?'selected':''}>${s}</option>`).join('')}</select></div></div>
 <div class="card"><div class="card-body"><h5 class="card-title mb-2">Fit score</h5><h3 class="mb-0 fd-fit">${i.fit}%</h3></div></div>
 <div class="card"><div class="card-body"><h5 class="card-title mb-2">Documents</h5><p class="text-muted">Attach your pitch deck, company profile and certificates.</p><button class="btn btn-light"><i class="bx bx-upload me-1"></i>Upload document</button></div></div></div></div>`;
}
function calendar(){
 const all=[...S.items].sort((a,b)=>a.due.localeCompare(b.due));
 return title('Calendar','Every deadline in order')+`<div class="card"><div class="card-body"><div class="table-responsive"><table class="table align-middle mb-0"><thead><tr><th>Deadline</th><th>Opportunity</th><th>Stage</th><th class="text-end">Time left</th></tr></thead><tbody>${all.map(i=>`<tr><td class="text-nowrap">${fmt(i.due)}</td><td><a href="opportunity.html?id=${i.id}" class="text-body fw-semibold">${esc(i.name)}</a></td><td>${stageBadge(i.stage)}</td><td class="text-end">${dueBadge(i.due)}</td></tr>`).join('')}</tbody></table></div></div></div>`;
}
const stub=(h,s)=>()=>title(h,s)+'<div class="card"><div class="card-body fd-empty">Coming after the prototype is approved.</div></div>';
const PAGES={dash,inbox,pipeline,opportunity:detail,calendar,docs:stub('Documents','Reusable files for every application: pitch deck, company profile, certificates'),settings:stub('Settings','Instagram accounts to watch and the filters Claude uses')};

function draw(){
 const el=$('#page'); el.innerHTML=PAGES[el.dataset.page]();
 const b=$('#inbox-count'); if(b){b.textContent=S.inbox.length;b.style.display=S.inbox.length?'':'none'}
 el.querySelectorAll('[data-add]').forEach(x=>x.onclick=()=>{const id=+x.dataset.add,o=S.inbox.find(v=>v.id===id);S.inbox=S.inbox.filter(v=>v.id!==id);S.items.push({id,name:o.name,org:o.org,due:o.due,stage:'Reviewing',amount:o.amount,fit:o.fit,link:'',checks:[],notes:o.summary});save();draw()});
 el.querySelectorAll('[data-dismiss]').forEach(x=>x.onclick=()=>{S.inbox=S.inbox.filter(v=>v.id!==+x.dataset.dismiss);save();draw()});
 el.querySelectorAll('[data-chk]').forEach(x=>x.onchange=()=>{const i=find(+new URLSearchParams(location.search).get('id'));i.checks[+x.dataset.chk][1]=x.checked?1:0;save()});
 const st=$('#stage'),nt=$('#notes'),id=+new URLSearchParams(location.search).get('id');
 if(st)st.onchange=()=>{find(id).stage=st.value;save()};
 if(nt)nt.oninput=()=>{find(id).notes=nt.value;save()};
 if(el.dataset.page==='pipeline'&&window.dragula)dragula([...el.querySelectorAll('.fd-stack')]).on('drop',(card,target)=>{find(+card.dataset.id).stage=target.dataset.stage;save();draw()});
 if(window.feather)feather.replace();
}
draw();
document.addEventListener('click',e=>{if(e.target.closest('#fd-reset')){e.preventDefault();try{localStorage.removeItem('fursa.v1')}catch(x){}location.reload()}});
})();
