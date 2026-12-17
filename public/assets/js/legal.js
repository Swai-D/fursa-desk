// The draft notice stays until the server says a lawyer has reviewed the text (LEGAL_REVIEWED=true).
fetch('/legal-status').then(r=>r.json()).then(s=>{if(s.reviewed)document.getElementById('draft').remove()}).catch(()=>{});
