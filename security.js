// Response headers, same-origin check and password rules (from BRELA Desk).
// secure cookies and HSTS unless this is clearly a local or test run
const PROD=!['development','test'].includes(process.env.NODE_ENV);
// Only this site, plus Google Fonts for the typeface. The pages still use a few inline scripts and styles.
const CSP=["default-src 'self'","script-src 'self' 'unsafe-inline'","style-src 'self' 'unsafe-inline' https://fonts.googleapis.com","font-src 'self' data: https://fonts.gstatic.com","img-src 'self' data: blob:","connect-src 'self'","object-src 'none'","base-uri 'self'","form-action 'self'","frame-ancestors 'none'"].join('; ');
const headers=(req,res,next)=>{
 res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'same-origin','Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Resource-Policy':'same-origin','Permissions-Policy':'camera=(), geolocation=(), microphone=(), payment=(), usb=()','Content-Security-Policy':CSP});
 if(PROD)res.set('Strict-Transport-Security','max-age=31536000; includeSubDomains');
 if(req.path.startsWith('/api/'))res.set('Cache-Control','no-store');
 next()};
// A browser that sends an Origin on a state-changing request must send this site's own.
const sameOrigin=(req,res,next)=>{
 if(/^(GET|HEAD|OPTIONS)$/.test(req.method))return next();
 const origin=req.get('origin');if(!origin)return next();
 let host;try{host=new URL(origin).host}catch{return res.status(403).json({error:'Request blocked: unknown origin'})}
 const mine=[req.get('x-forwarded-host'),req.get('host')].filter(Boolean).map(h=>h.split(',')[0].trim());
 if(mine.includes(host))return next();
 res.status(403).json({error:'Request blocked: it came from another site'})};
const COMMON=['password','qwerty','letmein','welcome','admin','12345678','123456789','1234567890','iloveyou','fursa','changeme'];
const passwordProblem=(password,email='')=>{
 const p=String(password||'');
 if(p.length<10)return 'Password must be at least 10 characters';
 // bcrypt only reads the first 72 bytes
 if(Buffer.byteLength(p)>72)return 'Password must be at most 72 characters';
 const l=p.toLowerCase(),name=String(email).split('@')[0].toLowerCase();
 if(COMMON.some(c=>l.includes(c)))return 'Choose a password without common words or number patterns';
 if(name.length>=4&&l.includes(name))return 'The password must not contain your email name';
 if(/^(.)\1+$/.test(p)||/^\d+$/.test(p))return 'Use letters and other characters, not only numbers or one repeated character';
 return null};
module.exports={headers,sameOrigin,passwordProblem,CSP};
