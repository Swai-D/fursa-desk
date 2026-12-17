// The signed-in person: name in the topbar, sign out, lock screen, and locking after 15 idle minutes.
(function(){
const IDLE=15*60*1000,BEAT=15*1000,SHARED='fursa.lastActive';
const $=id=>document.getElementById(id);
let me=null,lastSent=0,lastActive=Date.now(),leaving=false;
// the reply is always read to the end, so no request is left open
const post=async url=>{const r=await fetch(url,{method:'POST'});await r.text();return r};
// all open tabs share the time of the last activity, so one quiet tab does not lock a busy one
const seen=()=>{let t=0;try{t=+localStorage.getItem(SHARED)||0}catch(e){}return Math.max(t,lastActive)};
// lets the page put unsaved text aside and clear itself before it is left
const leave=why=>dispatchEvent(new CustomEvent('fursa:leave',{detail:why}));
const go=page=>{leaving=true;leave(page==='lock.html'?'lock':'logout');location.href=page};
// tells every other open tab to leave the page too
const SIGNAL='fursa.signal';
const tell=what=>{try{localStorage.setItem(SIGNAL,what+':'+Date.now())}catch(e){}};
const remember=()=>{if(me)sessionStorage.setItem('fursa.lock',JSON.stringify({name:me.name,email:me.email}))};
async function lock(){
 if(leaving)return;leaving=true;remember();tell('lock');leave('lock');
 try{await post('/api/session/lock')}catch(e){console.warn('Could not reach the server to lock the session')}
 location.href='lock.html';
}
async function beat(){
 lastSent=Date.now();
 try{const r=await post('/api/session/activity');if(r.status===401&&!leaving){remember();go('lock.html')}}
 catch(e){console.warn('Could not reach the server')}
}
function activity(){
 if(leaving)return;
 lastActive=Date.now();
 try{localStorage.setItem(SHARED,lastActive)}catch(e){}
 if(lastActive-lastSent>=BEAT)beat();
}
const check=()=>{if(Date.now()-seen()>=IDLE)lock()};
addEventListener('storage',e=>{
 if(e.key!==SIGNAL||!e.newValue||leaving)return;
 if(e.newValue.startsWith('lock')){remember();go('lock.html')}else{sessionStorage.removeItem('fursa.lock');go('login.html')}
});
fetch('/api/me').then(async r=>{
 if(!r.ok)return go('login.html');
 me=await r.json();
 $('me-name').textContent=me.name;$('me-initial').textContent=me.name.charAt(0).toUpperCase();
 $('me-role').textContent=me.platformAdmin?'Odessa Lab admin':me.role.charAt(0).toUpperCase()+me.role.slice(1);
 activity();
 ['pointerdown','pointermove','keydown','scroll','touchstart','wheel'].forEach(n=>document.addEventListener(n,activity,{passive:true}));
 setInterval(check,BEAT);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)check()});
}).catch(()=>console.warn('Could not reach the server'));
$('fd-lock').onclick=e=>{e.preventDefault();lock()};
$('fd-logout').onclick=async e=>{e.preventDefault();leaving=true;leave('logout');sessionStorage.removeItem('fursa.lock');tell('logout');try{await post('/api/logout')}catch(x){}location.href='login.html'};
})();
