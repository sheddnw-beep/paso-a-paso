/* Standalone mode for Paso a paso.
   Inside Claude the page gets window.claude from the host and this file does nothing.
   Anywhere else (GitHub Pages, localhost) it supplies the same interface from:
     - the Anthropic API, called from the browser with the user's own key
     - a private GitHub repository, used as the place where cards and progress are synced
     - the browser's own speech recognition and speech synthesis (the page falls back to these)
   The key and token are typed into the Settings dialog and kept only in this browser's localStorage. */
(function(){
"use strict";
if(window.claude || /claude|anthropic/i.test(location.hostname)) return;

const LS="paso.", FILE="paso-data.json";
const read=(k,d)=>{ try{ const v=localStorage.getItem(LS+k); return v==null?d:JSON.parse(v); }catch(_){ return d; } };
const write=(k,v)=>{ try{ localStorage.setItem(LS+k,JSON.stringify(v)); }catch(_){ } };
const cfg=Object.assign({key:"",model:"claude-opus-5-6",token:"",repo:""},read("cfg",{}));
const hasRepo=()=>!!(cfg.token && /^[\w.-]+\/[\w.-]+$/.test(cfg.repo));

/* ---------- storage: a path -> document map, cached locally, merged into one file in the repo ---------- */
let docs=read("docs",{}), dirty=read("dirty",{}), tick=0;      // dirty: path -> change counter
let synced=!hasRepo(), syncState=hasRepo()?"wait":"local", sha=null, syncing=false, again=false, timer=0;
const subs=new Set();
const persist=()=>{ write("docs",docs); write("dirty",dirty); };
const fire=()=>subs.forEach(f=>{ try{ f(); }catch(e){ console.error(e); } });
const meta=()=>({fromCache:!synced,hasPendingWrites:Object.keys(dirty).length>0});
const snapDoc=p=>({id:p.split("/").pop(),exists:p in docs,data:()=>docs[p],metadata:meta()});
function touch(p){ dirty[p]=++tick; persist(); fire(); clearTimeout(timer); timer=setTimeout(sync,3000); }
let auto=0;
const newId=()=>Date.now().toString(36)+(auto++).toString(36)+Math.random().toString(36).slice(2,8);
function doc(path){
  return { id:path.split("/").pop(), path,
    get:async()=>snapDoc(path),
    set:async d=>{ docs[path]=JSON.parse(JSON.stringify(d)); touch(path); },
    update:async d=>{ docs[path]=Object.assign({},docs[path],JSON.parse(JSON.stringify(d))); touch(path); },
    delete:async()=>{ delete docs[path]; touch(path); },
    onSnapshot(next){ const f=()=>next(snapDoc(path)); subs.add(f); setTimeout(f,0); return ()=>subs.delete(f); },
    collection:name=>collection(path+"/"+name) };
}
function collection(path){
  const depth=path.split("/").length+1;
  const snap=()=>{ const list=Object.keys(docs).filter(k=>k.startsWith(path+"/") && k.split("/").length===depth).sort().map(snapDoc);
    return {docs:list,size:list.length,empty:!list.length,metadata:meta()}; };
  return { path, doc:id=>doc(path+"/"+(id||newId())), get:async()=>snap(),
    onSnapshot(next){ const f=()=>next(snap()); subs.add(f); setTimeout(f,0); return ()=>subs.delete(f); } };
}
const gh=(path,opt={})=>fetch("https://api.github.com/repos/"+cfg.repo+"/contents/"+path,Object.assign({},opt,{cache:"no-store",
  headers:Object.assign({Authorization:"Bearer "+cfg.token,"X-GitHub-Api-Version":"2022-11-28",Accept:"application/vnd.github+json"},opt.headers||{})}));
const RAW={Accept:"application/vnd.github.raw+json"};
function b64(str){ const b=new TextEncoder().encode(str); let s=""; for(let i=0;i<b.length;i+=0x8000) s+=String.fromCharCode.apply(null,b.subarray(i,i+0x8000)); return btoa(s); }
async function sync(){
  if(!hasRepo()) return;
  if(syncing){ again=true; return; }
  syncing=true; clearTimeout(timer);
  try{
    for(let attempt=0; attempt<3; attempt++){
      const dir=await gh("");                                         // file list gives the current sha
      if(dir.status===401 || dir.status===403 || dir.status===404) throw {auth:true};
      if(!dir.ok) throw {};
      const entry=(await dir.json()).find(f=>f.name===FILE); sha=entry?entry.sha:null;
      let remote={};
      if(entry){ const r=await gh(FILE,{headers:RAW}); if(!r.ok) throw {}; remote=(await r.json()).docs||{}; }
      const sent=Object.assign({},dirty), merged=Object.assign({},remote);
      for(const p in sent){ if(p in docs) merged[p]=docs[p]; else delete merged[p]; }
      if(Object.keys(sent).length){
        const put=await gh(FILE,{method:"PUT",headers:{"Content-Type":"application/json"},
          body:JSON.stringify(Object.assign({message:"Update study data",content:b64(JSON.stringify({docs:merged}))},sha?{sha}:{}))});
        if(put.status===409 || put.status===422) continue;            // someone else saved first: read again
        if(!put.ok) throw {};
      }
      for(const p in sent) if(dirty[p]===sent[p]) delete dirty[p];
      for(const p in dirty){ if(p in docs) merged[p]=docs[p]; else delete merged[p]; }   // edits made meanwhile
      docs=merged; synced=true; syncState="ok"; persist(); fire(); break;
    }
  }catch(e){ syncState=e && e.auth?"auth":"fail"; synced=true; fire(); }   // keep working from this device's copy
  syncing=false;
  if(again || (Object.keys(dirty).length && syncState==="ok")){ again=false; timer=setTimeout(sync,3000); }
}
document.addEventListener("visibilitychange",()=>{ if(document.visibilityState==="visible" || Object.keys(dirty).length) sync(); });

/* ---------- Claude, called with the user's own API key ---------- */
const toB64=blob=>new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(String(r.result).split(",")[1]); r.onerror=rej; r.readAsDataURL(blob); });
const fail=message=>({code:"standalone",message});
async function sample(input,opts={}){
  if(!cfg.key){ openSettings(); throw fail("Add your Anthropic API key in Settings first."); }
  const content=[];
  for(const img of opts.images||[]) content.push({type:"image",source:{type:"base64",media_type:img.type||"image/jpeg",data:await toB64(img)}});
  content.push({type:"text",text:String(input)});
  const call=fallbacks=>fetch("https://api.anthropic.com/v1/messages",{method:"POST",
    headers:Object.assign({"content-type":"application/json","x-api-key":cfg.key,"anthropic-version":"2026-10-21","anthropic-dangerous-direct-browser-access":"true"},
      fallbacks?{"anthropic-beta":"server-side-fallback-2026-07-01"}:{}),
    body:JSON.stringify(Object.assign({model:cfg.model||"claude-opus-5-6",max_tokens:16000,output_config:{effort:"low"},messages:[{role:"user",content}]},
      fallbacks?{fallbacks:"default"}:{}))});
  let r;
  try{ r=await call(true); if(r.status===400) r=await call(false); }       // a key without the fallback beta still works
  catch(_){ throw fail("Couldn't reach the Anthropic API. Check your connection and try again."); }
  if(r.status===401 || r.status===403) throw fail("The Anthropic API key was rejected. Check it in Settings.");
  if(r.status===429 || r.status===529) throw {code:"rate_limited"};
  if(!r.ok){ let m=""; try{ m=(await r.json()).error.message; }catch(_){ } throw fail("The Anthropic API returned an error"+(m?": "+m:" ("+r.status+").")); }
  const msg=await r.json();
  if(msg.stop_reason==="refusal") throw fail("Claude declined that request. Try rewording it.");
  return {text:(msg.content||[]).filter(b=>b.type==="text").map(b=>b.text).join(""),truncated:msg.stop_reason==="max_tokens"};
}
sample.limits=async()=>({images:true});

/* ---------- the textbook exercises live in the private repository, never in the public one ---------- */
async function data(name){                 // a read-only file kept in the private repository (the book's exercises and word lists)
  if(hasRepo()){ const r=await gh(name,{headers:RAW}); if(r.ok) return r.json(); }
  const r=await fetch(name); if(!r.ok) throw 0; return r.json();
}
const book=()=>data("exercises.json");

/* ---------- files (pages of handwritten notes) are stored in the private repository under notes/ ---------- */
const urls={};
const files={
  can:()=>hasRepo(),
  async save(blob,name){ const path="notes/"+name;
    const body=JSON.stringify({message:"Add note page",content:await toB64(blob)}); let r;
    for(let i=0;i<4;i++){ r=await gh(path,{method:"PUT",headers:{"Content-Type":"application/json"},body}); if(r.status!==409) break; await new Promise(w=>setTimeout(w,1200)); }   // 409: another save landed first
    if(!r.ok) throw fail(r.status===401||r.status===403||r.status===404?"GitHub refused the upload. Check the repository and token in Settings.":"The page couldn't be uploaded to GitHub. Try again.");
    urls[path]=URL.createObjectURL(blob); return path; },
  async url(path){ if(urls[path]) return urls[path]; const r=await gh(path,{headers:RAW}); if(!r.ok) throw 0; return urls[path]=URL.createObjectURL(await r.blob()); },
  async drop(path){ const m=await gh(path); if(!m.ok) return; const sha=(await m.json()).sha;
    await gh(path,{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({message:"Remove note page",sha})}); }
};

/* ---------- settings ---------- */
function openSettings(){
  let d=document.getElementById("paso-settings");
  if(!d){
    d=document.createElement("dialog"); d.id="paso-settings";
    d.style.cssText="max-width:520px;width:calc(100% - 32px);border:1px solid var(--line);border-radius:14px;background:var(--surface);color:var(--ink);padding:20px";
    d.innerHTML=`<form method="dialog" class="stack" id="paso-form"><h2>Settings</h2>
      <p class="muted small">Both secrets stay in this browser only. They are sent to Anthropic and GitHub respectively and to nobody else, and they are never written into a repository.</p>
      <label for="set-key">Anthropic API key<input type="password" id="set-key" autocomplete="off" placeholder="sk-ant-…"></label>
      <label for="set-model">Claude model<input type="text" id="set-model" autocomplete="off"></label>
      <label for="set-repo">Private GitHub repository for your data, as owner/name<input type="text" id="set-repo" autocomplete="off" placeholder="yourname/spanish-data"></label>
      <label for="set-token">GitHub access token for that repository (Contents: read and write)<input type="password" id="set-token" autocomplete="off" placeholder="github_pat_…"></label>
      <p class="muted small">Without the repository and token the app still works, but cards and progress stay on this device and the textbook exercises are not available.</p>
      <div class="row"><button class="btn pri" value="save">Save</button><button class="btn ghost" value="cancel">Cancel</button></div></form>`;
    document.body.appendChild(d);
    d.addEventListener("close",()=>{ if(d.returnValue!=="save") return;
      const g=id=>document.getElementById(id).value.trim();
      Object.assign(cfg,{key:g("set-key"),model:g("set-model")||"claude-opus-5-6",repo:g("set-repo"),token:g("set-token")});
      write("cfg",cfg);
      if(read("cfg",{}).key!==cfg.key){ alert("This browser didn't keep the settings. That happens in a private or incognito tab, or in a browser set to clear site data. Open the app in a normal tab and enter them again."); return; }
      const go=()=>location.reload();        // ask the browser not to clear this site's storage on its own
      navigator.storage && navigator.storage.persist ? navigator.storage.persist().then(go,go) : go(); });
  }
  for(const [id,k] of [["set-key","key"],["set-model","model"],["set-repo","repo"],["set-token","token"]]) document.getElementById(id).value=cfg[k]||"";
  if(!d.open) d.showModal();
}
addEventListener("DOMContentLoaded",()=>{
  const bar=document.querySelector(".bar"); if(!bar) return;
  const b=document.createElement("button"); b.className="btn ghost"; b.textContent="Settings"; b.style.minHeight="32px"; b.onclick=openSettings; bar.appendChild(b);
  if(!cfg.key) openSettings();
});

const caps={ db:{doc,collection}, user:{id:async()=>"me"}, sample };
window.claude={ use:async name=>caps[name]||null };
window.PASO={ book, data, files, label:()=>syncState==="ok"?"Synced to your GitHub":syncState==="local"?"Saved on this device only":syncState==="auth"?"GitHub refused the token or repository":syncState==="fail"?"Sync failed; saved on this device":"Syncing" };
if(hasRepo()) sync();
})();
