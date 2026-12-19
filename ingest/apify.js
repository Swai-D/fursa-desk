// Reads public Instagram posts through Apify. Nothing else in the app knows about Apify:
// to use another service, write a module with the same ready() and fetchPosts().
const BASE=()=>process.env.APIFY_BASE_URL||'https://api.apify.com';
const ACTOR='apify~instagram-scraper';
const secrets=require('../secrets');
const ready=()=>!!secrets.get('APIFY_TOKEN');
const pageOf=source=>source.kind==='hashtag'
 ?`https://www.instagram.com/explore/tags/${encodeURIComponent(source.value)}/`
 :`https://www.instagram.com/${encodeURIComponent(source.value)}/`;

// -> [{url, caption, imageUrls, postedAt, author}]
async function fetchPosts(source,{limit,maxAgeDays}){
 const res=await fetch(`${BASE()}/v2/actors/${ACTOR}/run-sync-get-dataset-items?timeout=280&maxItems=${limit}`,{
  method:'POST',signal:AbortSignal.timeout(300000),
  headers:{Authorization:'Bearer '+secrets.get('APIFY_TOKEN'),'Content-Type':'application/json'},
  body:JSON.stringify({directUrls:[pageOf(source)],resultsType:'posts',resultsLimit:limit,onlyPostsNewerThan:`${maxAgeDays} days`,addParentData:false})});
 if(!res.ok){
  const why={401:'the Apify token was refused',402:'the Apify plan limit is reached',408:'the run took too long',429:'too many requests'}[res.status]||'error '+res.status;
  throw new Error('Apify: '+why);
 }
 const items=await res.json();
 if(!Array.isArray(items))throw new Error('Apify: unexpected reply');
 return items.filter(i=>i&&!i.error&&(i.shortCode||i.url)).slice(0,limit).map(i=>({
  url:/^[\w-]+$/.test(i.shortCode||'')?`https://www.instagram.com/p/${i.shortCode}/`:String(i.url),
  caption:String(i.caption||''),
  imageUrls:[i.displayUrl,...(Array.isArray(i.images)?i.images:[])].filter(u=>typeof u==='string').slice(0,5),
  postedAt:Number.isNaN(Date.parse(i.timestamp))?null:new Date(i.timestamp).toISOString(),
  author:String(i.ownerUsername||'').slice(0,100)||null}));
}
module.exports={name:'Apify',ready,fetchPosts,pageOf};
