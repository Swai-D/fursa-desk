// Welcome page: someone who is already signed in sees "Open your dashboard" instead of the sign-up buttons.
(function(){
document.querySelectorAll('[data-year]').forEach(x=>x.textContent=new Date().getFullYear());
fetch('/api/signup-info').then(r=>r.json()).then(me=>{
 if(!me.signedIn)return;
 document.querySelectorAll('[data-guest]').forEach(x=>{x.hidden=true});
 document.querySelectorAll('[data-member]').forEach(x=>{x.hidden=false;if(me.platformAdmin)x.setAttribute('href','platform.html')});
}).catch(()=>{});
})();
