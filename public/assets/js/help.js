// Help page: search that filters the articles, and the contact line from the server.
(function(){
document.querySelectorAll('[data-year]').forEach(x=>x.textContent=new Date().getFullYear());
const q=document.getElementById('q'),arts=[...document.querySelectorAll('.wl-article[data-keywords]')],toc=[...document.querySelectorAll('#toc li')],none=document.getElementById('none'),count=document.getElementById('count');
const plain=new Map(arts.map(a=>[a,(a.textContent+' '+a.dataset.keywords).toLowerCase()]));
function filter(){
 const words=q.value.toLowerCase().split(/\s+/).filter(Boolean);
 let shown=0;
 arts.forEach((a,i)=>{const ok=words.every(w=>plain.get(a).includes(w));a.hidden=!ok;toc[i].hidden=!ok;if(ok)shown++});
 none.hidden=shown>0;
 count.textContent=words.length?(shown?`${shown} ${shown===1?'topic matches':'topics match'} "${q.value.trim()}"`:''):'';
}
q.addEventListener('input',filter);
// the contact line comes from the server, where Odessa Lab keeps it
fetch('/api/signup-info').then(r=>r.json()).then(me=>{
 if(me.contact){const c=document.getElementById('contact');if(c)c.textContent='Contact: '+me.contact}
 if(!me.signedIn)return;
 document.querySelectorAll('[data-guest]').forEach(x=>{x.hidden=true});
 document.querySelectorAll('[data-member]').forEach(x=>{x.hidden=false;if(me.platformAdmin)x.setAttribute('href','platform.html')});
}).catch(()=>{});
})();
