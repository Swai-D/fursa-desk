// Sign-in page, lock screen and the forced change of a temporary password.
(function(){
const $=id=>document.getElementById(id);
const locked=document.body.dataset.page==='lock';
let saved=null;try{saved=JSON.parse(sessionStorage.getItem('fursa.lock'))}catch(e){}
if(locked){
 if(!saved){location.replace('login.html');return}
 $('email').value=saved.email;
 $('intro').textContent=`${saved.name}, enter your password to continue`;
 $('other').onclick=()=>sessionStorage.removeItem('fursa.lock');
}
async function send(url,body){
 let res;
 try{res=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:undefined)}
 catch(e){throw new Error('Cannot reach the server. Check your connection and try again.')}
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw new Error(data.error||'The server could not complete the request. Try again.');
 return data;
}
const done=()=>{sessionStorage.removeItem('fursa.lock');try{localStorage.setItem('fursa.lastActive',Date.now())}catch(e){}location.href='index.html'};
function askNewPassword(current){
 $('signin').hidden=true;$('change').hidden=false;
 $('intro').textContent='Your password is temporary. Set your own to continue.';
 $('current').value=current;(current?$('next'):$('current')).focus();
}
const submit=(form,work)=>{if(form)form.onsubmit=async e=>{
 e.preventDefault();const button=form.querySelector('button');$('error').textContent='';button.disabled=true;
 try{await work()}catch(err){$('error').textContent=err.message}
 button.disabled=false;
}};
submit($('signin'),async()=>{
 const me=await send('/api/login',{email:$('email').value,password:$('password').value});
 if(me.mustChangePassword)askNewPassword($('password').value);else done();
});
submit($('change'),async()=>{await send('/api/me/password',{currentPassword:$('current').value,password:$('next').value});done()});
(locked?$('password'):$('email')).focus();
// someone already signed in with a temporary password was sent back here by the server
if(!locked)fetch('/api/me').then(r=>r.json()).then(me=>{if(me.mustChangePassword)askNewPassword('')}).catch(()=>{});
})();
