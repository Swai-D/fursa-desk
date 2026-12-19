// Register page: opens a workspace with a free trial, then goes to the dashboard.
(function(){
const $=id=>document.getElementById(id);
document.querySelectorAll('[data-year]').forEach(x=>x.textContent=new Date().getFullYear());
fetch('/api/signup-info').then(r=>r.json()).then(info=>{
 if(info.open)return;
 $('closed').hidden=false;if(info.contact)$('closed-contact').textContent='Contact: '+info.contact;
 $('register').querySelectorAll('input,button').forEach(x=>{x.disabled=true});
}).catch(()=>{});
$('register').onsubmit=async e=>{
 e.preventDefault();
 const button=$('go'),err=$('error');err.textContent='';
 const body={workspaceName:$('workspaceName').value,name:$('name').value,email:$('email').value,password:$('password').value,passwordAgain:$('passwordAgain').value,website:$('website').value,terms:$('terms').checked};
 // checked here too, so the usual mistakes get an answer at once
 const first=[[!body.workspaceName.trim(),'Enter the name of your company or project','workspaceName'],[!body.name.trim(),'Enter your name','name'],[!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()),'Enter a valid email address','email'],[body.password.length<10,'The password needs at least 10 characters','password'],[body.password!==body.passwordAgain,'The two passwords are not the same','passwordAgain'],[!body.terms,'Accept the terms and the privacy notice to continue','terms']].find(x=>x[0]);
 if(first){err.textContent=first[1];$(first[2]).focus();return}
 button.disabled=true;button.textContent='Creating your workspace…';
 try{
  let res;try{res=await fetch('/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})}
  catch{throw new Error('Cannot reach the server. Check your connection and try again.')}
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(data.error||'The server could not complete the request. Try again.');
  try{localStorage.setItem('fursa.lastActive',Date.now())}catch{}
  location.href='index.html';
 }catch(x){err.textContent=x.message;button.disabled=false;button.textContent='Create my workspace'}
};
})();
