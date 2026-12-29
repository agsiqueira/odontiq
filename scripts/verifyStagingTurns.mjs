// Opt-in browser smoke test limited to this one staging service. No test routes.
import { randomUUID } from "node:crypto";
import { createClerkClient } from "@clerk/backend";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const base="https://odontiq-staging-p0q1.onrender.com";
const env=process.env;
const out=data=>console.log("ODUI29 "+JSON.stringify(data));
const check=v=>{if(!v)throw Error("assertion")};
let step="guard", browser, user, page, clerk, dir, signedIn, current;
const phase=(name,fields={})=>{step=name;out({step,...fields})};
const button=name=>page.getByRole("button",{name,exact:true});
const go=async path=>{
  const r=await page.goto(base+path,{waitUntil:"domcontentloaded",timeout:55000});
  check(r.ok()&&new URL(page.url()).origin===base);
};
async function run(){
 if(env.ODONTIQ_REPLAY_ONCE!=="ZGVza3RvcDI5")return;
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
 phase("launch");
 browser=await chromium.launch({executablePath:await headless.executablePath(),args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--mute-audio"],env:minimal,headless:true});
 page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});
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
 for(const [n,width,height] of [[2,1280,720]]){
  current=n;
  try{await encounter(n,width,height)}catch(err){out({issue:step,n,timeout:err.name==="TimeoutError"})}
 }
}
async function encounter(n,width,height){
 const id="case-0"+n;
 phase("open",{n,width,height});
 await page.setViewportSize({width,height});
 await go("/encounter/"+id);
 await button("Begin Consultation").waitFor();
 step="introduction";
 const guide=page.getByText(/Examination on the right/);
 const small=page.getByText(/Select Exam to review/);
 check(await guide.isVisible()&&!await small.isVisible());
 await page.setViewportSize({width:390,height:844});
 await small.waitFor();
 check(!await guide.isVisible());
 await page.setViewportSize({width,height});
 await guide.waitFor();
 phase("instructions-ok");
 await button("Begin Consultation").click();
 const input=page.locator('input[data-encounter-keyboard-input]');
 await input.waitFor();
 const aside=page.locator('aside[aria-labelledby="desktop-examination-title"]');
 const viewer=page.locator("dialog[open]");
 const fits=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
 step="collapsed";
 check(await aside.isVisible()&&await aside.locator("details").count()>0&&await fits());
 check(!await aside.locator("details[open]").count()&&!await viewer.count());
 const draft="Where does it hurt?";
 await input.fill(draft);
 const section=aside.locator("details").filter({has:page.getByText("Images",{exact:true})});
 await section.locator("summary").click();
 const pics=section.locator("button[data-examination-id]");
 const count=await pics.count();
 check(count===(n===1?2:1));
 for(let i=0;i<count;i++){
  step="inline";
  await pics.nth(i).click();
  const enlarge=aside.getByRole("button",{name:/^Enlarge /});
  await enlarge.waitFor();
  await page.waitForFunction(()=>document.querySelector('aside button[aria-haspopup="dialog"] img')?.naturalWidth>0);
  const box=await enlarge.boundingBox();
  check(box&&box.y>=0&&box.y+box.height<=height+1&&box.x>=width/2&&!await viewer.count());
  step="enlarge";
  await enlarge.click();
  await viewer.waitFor();
  await page.waitForFunction(()=>document.querySelector('[aria-label="Zoomable examination image"] img')?.naturalWidth>0);
  check(Math.abs((await viewer.boundingBox()).width-width)<2);
  await button("Zoom in").click();
  await page.locator('[aria-label="Current zoom 125 percent"]').waitFor();
  if(n%2===0)await page.keyboard.press("Escape");else await button("Back").click();
  await viewer.waitFor({state:"hidden"});
  check(await enlarge.evaluate(el=>document.activeElement===el));
  check(await input.inputValue()===draft);
  out({image:n,index:i+1,inline:true,zoom:true,focus:true,draft:true});
 }
 check(await fits());
 phase("images-ok",{n,count});
 if(n!==2)return;
 step="send";
 const replyPromise=page.waitForResponse(r=>r.url()===base+"/api/conversation"&&r.request().method()==="POST",{timeout:90000});
 await input.press("Enter");
 const answer=await (await replyPromise).json();
 check(answer.success&&answer.response?.trim()&&answer.patientMessageId);
 const transcript=page.locator(".conversation-scroll");
 const has=async txt=>{await transcript.getByText(txt,{exact:false}).first().waitFor()};
 await has(draft);await has(answer.response);
 phase("chat-ok",{n,patient:answer.response.slice(0,180)});
 step="pause-cancel";
 await button("Pause").click();
 await button("Continue Consultation").click();
 await has(answer.response);
 step="pause";
 await button("Pause").click();
 await button("Pause & Exit").click();
 await page.waitForURL("**/home");
 // Delay a single real request to make the window after resume observable.
 await page.route(base+"/api/encounters/start",async r=>{
   await new Promise(resolve=>setTimeout(resolve,1200));
   await r.continue();
 },{times:1});
 await page.locator('a[href="/encounter/'+id+'"]').first().click();
 await input.waitFor();
 await has(draft);await has(answer.response);
 check(!await viewer.count()&&!await aside.locator("details[open]").count());
 phase("resume-ok",{heldForSync:await button("Finish Consultation").isDisabled()});
 step="finish";
 let patchOk=false,completed=false;
 page.on("response",r=>{
  if(r.url().includes("/api/encounters/")&&r.request().method()==="PATCH"&&r.ok())patchOk=true;
  if(r.url().endsWith("/complete")&&r.request().method()==="POST")completed=r.ok()&&patchOk;
 });
 await button("Finish Consultation").click();

 await page.waitForURL(u=>u.pathname==="/mentor/"+id,{timeout:60000});
 phase("mentor-screen",{patchOk,completed});
 step="mentor";
 const ready=await page.getByPlaceholder("Ask the mentor a follow-up question...").waitFor({timeout:135000}).then(()=>true).catch(()=>false);
 out({mentor:ready});
 step="report";
 await page.getByRole("link",{name:/View Report/}).click();
 await page.waitForURL(u=>u.pathname==="/reports/"+id,{timeout:45000});
 await page.getByText("Consultation Transcript",{exact:true}).waitFor({timeout:150000});
 await page.getByText(draft,{exact:false}).first().waitFor();
 await page.getByText(answer.response,{exact:false}).first().waitFor();
 out({transcript:true,feedback:await page.getByText("Strengths",{exact:true}).isVisible()});
 step="download";
 const download=page.waitForEvent("download",{timeout:35000}).catch(()=>undefined);
 await button("Download PDF Report").click();
 const pdf=readFileSync(await (await download).path());
 check(pdf.subarray(0,5).toString()==="%PDF-"&&pdf.includes("%%EOF")&&pdf.length>1500);
 phase("pdf-ok",{bytes:pdf.length});
 step="report-reload";
 await page.reload({waitUntil:"domcontentloaded"});
 await page.getByText("Consultation Transcript",{exact:true}).waitFor();
 await page.getByText(answer.response,{exact:false}).first().waitFor();
 phase("reopened",{feedback:await page.getByText("Strengths",{exact:true}).isVisible()});
}
try {await run()}catch(err){out({failed:step,timeout:err.name==="TimeoutError"})}
finally{
 if(browser)await browser.close().catch(()=>{});
 if(signedIn)await clerk.sessions.revokeSession(signedIn).then(()=>out({revoked:true})).catch(()=>out({revoked:false}));
 if(user?.id)await clerk.users.deleteUser(user.id).then(()=>out({removed:true})).catch(()=>out({removed:false}));
 if(dir)rmSync(dir,{recursive:true,force:true});
}
