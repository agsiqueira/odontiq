import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// One-time staging exercise. No credentials, routes or source transcripts are included.
import { createClerkClient } from "@clerk/backend";
import { randomUUID } from "node:crypto";
import { inflateSync } from "node:zlib";
const env=process.env;
if(env.ODONTIQ_REPLAY_BUILD && env.RENDER_GIT_COMMIT===env.ODONTIQ_REPLAY_BUILD
   && env.ODONTIQ_REPLAY_ONCE && env.ODONTIQ_REPLAY_ONCE!=="disabled"){
 const clip=inflateSync(Buffer.from(env.ODONTIQ_REPLAY_ONCE,"base64"),{maxOutputLength:10320}).toString("base64");
 delete env.ODONTIQ_REPLAY_ONCE;
 await audioCheck(clip);
}
async function audioCheck(clip){
const base="https://odontiq-staging-p0q1.onrender.com";
const env=process.env;
const out=data=>console.log("ODMIC73 "+JSON.stringify(data));
const check=v=>{if(!v)throw Error("assertion")};
let step="guard", browser, user, page, clerk, dir, signedIn, current;
const phase=(name,fields={})=>{step=name;out({step,...fields})};
const button=name=>page.getByRole("button",{name,exact:true});
const go=async path=>{
  const r=await page.goto(base+path,{waitUntil:"domcontentloaded",timeout:55000});
  check(r.ok()&&new URL(page.url()).origin===base);
};
async function run(){

 check(env.RENDER_SERVICE_ID==="srv-dcpvb7sipgvc73c2it0g");
 check(!env.RENDER_EXTERNAL_URL || env.RENDER_EXTERNAL_URL===base);
 await import("./checkStaging.mjs");
 phase("setup");
 dir=mkdtempSync(join(tmpdir(),"od-smoke-"));
 const minimal={HOME:dir,PATH:env.PATH,TMPDIR:dir,LANG:"en_US.UTF-8"};
 execFileSync("npm",["install","--no-fund","--no-audit","--ignore-scripts","--prefix",dir,"playwright-core@1.55.0","@sparticuz/chromium@140.0.0"],
   {cwd:dir,timeout:120000,env:minimal,stdio:"ignore"});
 const get=createRequire(join(dir,"package.json"));
 const headless=get("@sparticuz/chromium");
 const {chromium}=get("playwright-core");
 const short=Buffer.from(clip,"base64");
 const raw=Buffer.alloc(short.length*2);
 for(let i=0;i<short.length;i++)raw[2*i+1]=short[i];
 check(raw.length===20640);
 const data=Buffer.concat([Buffer.alloc(6400),raw,Buffer.alloc(22000)]);
 const head=Buffer.from("524946460000000057415645666d74201000000001000100401f0000803e0000020010006461746100000000","hex");
 head.writeUInt32LE(36+data.length,4);head.writeUInt32LE(data.length,40);
 const audio=join(dir,"input.wav");
 writeFileSync(audio,Buffer.concat([head,data]));
 phase("launch");
 browser=await chromium.launch({executablePath:await headless.executablePath(),args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--mute-audio","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--use-file-for-fake-audio-capture="+audio],env:minimal,headless:true});
 page=await browser.newPage({viewport:{width:1440,height:900},permissions:["microphone"]});
 page.setDefaultTimeout(20000);
 page.on("pageerror",()=>out({pageError:true,step}));
 page.on("response",r=>{
  const path=new URL(r.url()).pathname;
  if(r.url().startsWith(base+"/api/")&&r.status()>=400)out({step,httpError:r.status(),service:path.split("/")[2]});
 });
 phase("login");
 await go("/login");
 await page.waitForFunction(()=>window.Clerk?.loaded&&window.Clerk.client?.signIn);
 check(new URL(page.url()).origin===base);
 phase("account");
 clerk=createClerkClient({secretKey:env.CLERK_SECRET_KEY});
 const email="odq-ui-"+randomUUID()+"+clerk_test@example.com";
 user=await clerk.users.createUser({emailAddress:[email],password:"Aa9!"+randomUUID()});
 check(user.id&&user.emailAddresses.some(e=>e.emailAddress===email));
 const ticket=await clerk.signInTokens.createSignInToken({userId:user.id,expiresInSeconds:60});
 phase("session");
 const ok=await page.evaluate(async t=>{
  try{
   const si=await window.Clerk.client.signIn.create({strategy:"ticket",ticket:t});
   if(si.status!=="complete")return false;
   await window.Clerk.setActive({session:si.createdSessionId});
   return true;
  }catch{return false}
 },ticket.token).catch(()=>false);
 await page.waitForFunction(()=>window.Clerk?.session?.id);
 signedIn=await page.evaluate(()=>window.Clerk.session.id);
 phase("home",{activated:ok});
 await go("/home");
 check(await page.evaluate(async id=>(await (await fetch("/api/me")).json()).clerkUserId===id,user.id));
 await page.locator('a[href*="/encounter/"]').first().waitFor();
 phase("authenticated");
 step="device";
 const mic=await page.evaluate(async()=>{
  const result={engine:!!(window.SpeechRecognition||window.webkitSpeechRecognition)};
  try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:true});
   const ac=new AudioContext();await ac.resume();
   const an=ac.createAnalyser(),d=new Float32Array(1024);
   ac.createMediaStreamSource(stream).connect(an);
   let peak=0;
   for(let t=0;t<38;t++){
    await new Promise(r=>setTimeout(r,55));an.getFloatTimeDomainData(d);peak=Math.max(peak,...d)
   }
   stream.getTracks().forEach(t=>t.stop());await ac.close();
   result.peak=peak;
  }catch(e){result.error=e.name}
  return result;
 });
 out({mic});
 // Browser events are simulated below, separately from the native microphone probe.
 await page.addInitScript(()=>{
  window.probe={started:0,ended:0,failed:0,duration:0};
  const existing=HTMLMediaElement.prototype.play,seen=new WeakSet();
  HTMLMediaElement.prototype.play=function(){
   if(this.tagName==="AUDIO"&&!seen.has(this)){
    seen.add(this);
    this.addEventListener("playing",()=>{if(this.src.startsWith("blob:"))window.probe.started++});
    this.addEventListener("ended",()=>{if(this.src.startsWith("blob:")){window.probe.ended++;window.probe.duration+=this.duration}},true);
    this.addEventListener("error",()=>{if(this.src.startsWith("blob:"))window.probe.failed++},true);
   }
   return existing.apply(this,arguments);
  };
  window.SpeechRecognition=class {
   start(){window.listening=this}
   stop(){this.onend?.()}
   abort(){window.listening=null}
  }
 });
 for(let n=1;n<=5;n++){
  try{await voice(n)}catch(e){out({failed:step,n,timeout:e.name==="TimeoutError"})}
 }
}
async function voice(n){
 const id="case-0"+n;phase("enter",{n});
 await go("/encounter/"+id);
 await button("Begin Consultation").click();
 await page.locator("input[data-encounter-keyboard-input]").waitFor();
 const req=[];
 const listen=r=>{
  if(r.url()===base+"/api/conversation"&&r.method()==="POST")req.push(r.postDataJSON().message)
 };
 page.on("request",listen);
 try{
  const field=page.locator("input[data-encounter-keyboard-input]");
  const pics=page.locator("aside button[data-examination-id]");
  await pics.first().waitFor({state:"attached"});
  const examIds=await pics.evaluateAll(nodes=>nodes.map(node=>node.dataset.examinationId));
  step="closed";
  check(examIds.length===(n===1?2:1)&&!await page.locator("aside img").count());
  await page.locator("aside summary").filter({hasText:/^Images$/}).click();
  check(!await page.locator("aside img").count());
  const opened=await page.evaluate(async()=>{
    const key=document.querySelector("[data-server-encounter-id]").dataset.serverEncounterId;
    const data=await(await fetch("/api/encounters/"+key)).json();
    return data.document?.examinations?.length||0;
  });
  check(opened===0);
  for(let i=0;i<examIds.length;i++){
    step="preview";
    await pics.nth(i).click();
    const target=page.locator('aside button[aria-haspopup="dialog"]');
    await page.waitForFunction(()=>document.querySelector('aside button[aria-haspopup="dialog"] img')?.naturalWidth>0);
    check((await target.boundingBox()).x>800&&!await page.locator('dialog[open]').count());
    step="enlarge";
    await target.click();
    await page.waitForFunction(()=>document.querySelector('dialog[open] img')?.naturalWidth>0);
    await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({state:'hidden'});
    check(await target.isVisible());
  }
  out({n,images:examIds.length,closed:true,enlarged:true});
  if(n===2){
   step="permission";
   await button("Start voice input").click();
   await page.evaluate(()=>{const s=window.listening,late=s.onend;s.onerror({error:"not-allowed"});late()});
   await page.getByText(/Allow microphone access/).first().waitFor();
   await field.fill("Checking text input");
   out({permissionError:true,canType:await field.inputValue()==="Checking text input",sent:req.length});await field.fill("");
  }
  step="cancel";
  await button("Start voice input").click();
  await page.evaluate(()=>{const s=window.listening;window.stale=s.onend;s.onresult({results:[{isFinal:true,0:{transcript:"Discard this"}}]})});
  await button("Cancel voice input").click();
  await page.evaluate(()=>window.stale());
  check(!req.length);
  step="start";
  await button("Start voice input").click();await button("Stop listening").waitFor();
  const settings=await page.evaluate(()=>{
   const s=window.listening;
   s.onresult({resultIndex:0,results:[{isFinal:false,0:{transcript:"Where does"}}]});
   return [s.lang,s.continuous,s.interimResults]
  });
  await page.getByText("Where does",{exact:true}).first().waitFor();check(!req.length);
  step="final";
  const dialog=page.waitForResponse(r=>r.url()===base+"/api/conversation",{timeout:60000}).catch(()=>null);
  const speech=page.waitForResponse(r=>r.url()===base+"/api/voice/speak",{timeout:80000}).catch(()=>null);
  await page.evaluate(()=>{
   const s=window.listening;
   const r1={isFinal:true,0:{transcript:"Where does"}},r2={isFinal:true,0:{transcript:"it hurt?"}};
   s.onresult({resultIndex:0,results:[r1]});s.onresult({resultIndex:1,results:[r1,r2]});s.onresult({resultIndex:0,results:[r1,r2]});
  });
  await button("Stop listening").click();
  const result=await dialog;
  check(result?.ok()&&req.length===1&&req[0]==="Where does it hurt?");
  const answer=await result.json();
  await page.locator(".conversation-scroll").getByText(answer.response,{exact:false}).first().waitFor();
  out({n,submitted:1,settings,matched:true,cancel:true,preview:true});
  step="readback";
  await page.waitForFunction(async ({ids,response})=>{
    const key=document.querySelector("[data-server-encounter-id]").dataset.serverEncounterId;
    const d=(await(await fetch("/api/encounters/"+key,{cache:"no-store"})).json()).document;
    return d?.messages?.length===2&&d.messages[1].text===response&&d.examinations.length===ids.length&&ids.every(i=>d.examinations.includes(i)&&d.lifecycleEvents.filter(e=>e.type==="examination_viewed"&&e.payload.examinationId===i).length===1);
  },{ids:examIds,response:answer.response},{polling:800,timeout:18000});
  out({n,saved:true});
  step="audio";
  const tts=await speech;
  const data=await tts?.json();
  if(!tts?.ok()||!data?.success){out({n,tts:tts?.status(),reason:data?.reason});return}
  const posted=tts.request().postDataJSON();
  check(posted.caseId===id&&posted.text===answer.response.trim());
  const plan=data.audioPlan;
  const decoded=await page.evaluate(async plan=>{
   let duration=0,peak=0;
   const ac=new AudioContext();
   try{
    for(const x of plan){
     if(x.type!=="speech")continue;
     const a=Uint8Array.from(atob(x.audioBase64),c=>c.charCodeAt(0));
     const track=await ac.decodeAudioData(a.buffer);duration+=track.duration;
     for(const amp of track.getChannelData(0))peak=Math.max(peak,Math.abs(amp));
    }
    return {duration,peak}
   }finally{await ac.close()}
  },plan).catch(()=>null);
  await page.waitForFunction(len=>window.probe.ended>=len||window.probe.failed>0,plan.length,{timeout:23000}).catch(()=>{});
  const play=await page.evaluate(()=>window.probe);
  out({n,tts:tts.status(),plan:plan.map(a=>a.type),decoded,play,requests:req.length});
  step="pause";
  await button("Start voice input").click();
  await page.evaluate(()=>{const s=window.listening;window.stale=s.onend;s.onresult({results:[{isFinal:true,0:{transcript:"Do not send"}}]})});
  await button("Pause").click();await page.evaluate(()=>window.stale());
  await button("Pause & Exit").click();await page.waitForURL(base+"/home");
  step="resume";
  await go("/encounter/"+id);
  await field.waitFor();
  await page.locator(".conversation-scroll").getByText(answer.response,{exact:false}).first().waitFor();
  await page.waitForFunction(()=>!!document.querySelector("[data-server-encounter-id]"));
  check(req.length===1&&!await page.locator("aside img").count());
  out({n,resume:true,requests:req.length});
 }finally{page.off("request",listen)}
}
try {await run()}catch(err){out({failed:step,timeout:err.name==="TimeoutError"})}
finally{
 if(browser)await browser.close().catch(()=>{});
 if(signedIn)await clerk.sessions.revokeSession(signedIn).then(()=>out({revoked:true})).catch(()=>out({revoked:false}));
 if(user?.id)await clerk.users.deleteUser(user.id).then(()=>out({removed:true})).catch(()=>out({removed:false}));
 if(user?.id)await clerk.users.getUserList({userId:[user.id],limit:1}).then(r=>out({remaining:r.totalCount})).catch(()=>out({lookup:false}));
 if(dir)rmSync(dir,{recursive:true,force:true});
 out({done:true});
}

}
