import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// One-time staging exercise. No credentials, routes or source transcripts are included.
import { createClerkClient } from "@clerk/backend";
import { randomUUID } from "node:crypto";
const env=process.env;
if(env.ODONTIQ_ENV==="staging" && env.RENDER_GIT_BRANCH==="codex/odontiq-staging" &&
   env.RENDER_SERVICE_ID==="srv-dcpvb7sipgvc73c2it0g"){
 await checkMyCases();
}
async function checkMyCases(){
let fixture,db;
const base="https://odontiq-staging-p0q1.onrender.com";
const env=process.env;
const out=data=>console.log("ODCASE95 "+JSON.stringify(data));
const check=v=>{if(!v)throw Error("assertion")};
let step="guard", browser, user, page, clerk, dir, signedIn;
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
 fixture=user.id;
 const {PrismaClient}=createRequire(import.meta.url)("@prisma/client");
 db=new PrismaClient();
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

 const link=name=>page.getByRole("link",{name,exact:true});
 const getText=t=>page.getByText(t,{exact:true}).first();
 const list=page.locator('[id^="open-case-"]');
 const title=page.locator("#selected-patient");
 const panel=page.locator("#selected-case");
 const progress=async()=>page.evaluate(async()=> (await fetch("/api/home/progression",{cache:"no-store"})).json());
 const n=2,id="case-02";
 phase("cards");
 await getText("0 of 5 cases passed").waitFor();
 check(await list.count()===5&&!await panel.count());
 for(const path of ["/cases","/reports"]){
  await go(path);
  await getText("0 of 5 cases passed").waitFor();
  check(new URL(page.url()).pathname==="/home"&&await list.count()===5);
 }
 for(const [key,name] of [["02","Marcus Lee"],["01","Amara Johnson"],["02","Marcus Lee"]]){
  await page.locator("#open-case-"+key).click();
  await title.filter({hasText:name}).waitFor();
  check(await list.count()===4);
  if(key==="01"){
    await page.locator("#case-collapse").click();
    check(!await panel.count()&&await list.count()===5);
  }
 }
 const before=await progress();
 check(before.activeEncounters.length===0&&before.caseProgress.length===5&&before.caseProgress.every(c=>!c.activeAt&&!c.attempts.length));
 phase("start",{cards:5,redirects:2,expandSwitchCollapse:true,noUnrequestedStart:true});
 await link("Start consultation").click();
 await button("Begin Consultation").click();
 await page.locator("input[data-encounter-keyboard-input]").waitFor();
 const req=[];
 const listen=r=>{
  if(r.url()===base+"/api/conversation"&&r.method()==="POST")req.push(r.postDataJSON().message)
 };
 page.on("request",listen);
 try{
  const field=page.locator("input[data-encounter-keyboard-input]");
  await page.waitForFunction(()=>!!document.querySelector("[data-server-encounter-id]"));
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

  phase("question");
  const question="Where does it hurt?";
  await field.fill(question);
  const dialog=page.waitForResponse(r=>r.url()===base+"/api/conversation"&&r.request().method()==="POST",{timeout:90000});
  await button("Send question").click();
  const result=await dialog;
  check(result.ok()&&req.length===1&&req[0]===question);
  const answer=await result.json();
  check(typeof answer.response==="string"&&!!answer.response.trim());
  const responseInChat=page.locator(".conversation-scroll").getByText(answer.response,{exact:false}).first();
  await responseInChat.waitFor();
  out({submitted:1,matched:true,location:/upper|right|molar|back tooth/i.test(answer.response)});
  step="readback";
  await page.waitForFunction(async ({ids,response})=>{
    const key=document.querySelector("[data-server-encounter-id]").dataset.serverEncounterId;
    const d=(await(await fetch("/api/encounters/"+key,{cache:"no-store"})).json()).document;
    return d?.messages?.length===2&&d.messages[1].text===response&&d.examinations.length===ids.length&&ids.every(i=>d.examinations.includes(i)&&d.lifecycleEvents.filter(e=>e.type==="examination_viewed"&&e.payload.examinationId===i).length===1);
  },{ids:examIds,response:answer.response},{polling:800,timeout:18000});
  out({n,saved:true});

  phase("pause");
  await button("Pause").click();
  await button("Pause & Exit").click();
  await page.waitForURL(base+"/home");
  await link("Resume consultation").waitFor();
  check(await title.textContent()==="Marcus Lee");
  const paused=await progress();
  check(paused.activeEncounters.length===1&&paused.activeEncounters[0].caseId===id);
  phase("resume",{pauseSaved:true});
  await link("Resume consultation").click();
  await field.waitFor();
  await responseInChat.waitFor();
  await page.waitForFunction(id=>document.querySelector("[data-server-encounter-id]")?.dataset.serverEncounterId===id,paused.activeEncounters[0].id);
  check(!await page.locator("aside img").count()&&req.length===1);
  phase("finish",{sameEncounter:true,imagesClosed:true,turns:1});
  const deb=page.waitForResponse(r=>r.url()===base+"/api/debrief"&&r.request().method()==="POST",{timeout:100000}).catch(()=>null);
  await button("Finish Consultation").click();
  await link("View Report").waitFor({timeout:65000});
  const attempt=new URL(page.url()).searchParams.get("attemptId");
  check(!!attempt);
  const debrief=await deb;
  const mentor=debrief?.ok()&&!!(await debrief.json()).success;
  const rec=await progress();
  check(!rec.activeEncounters.length&&rec.caseProgress.find(row=>row.caseId===id)?.attempts[0]?.attemptId===attempt);
  phase("grade",{mentor:!!mentor,savedAttempt:true});
  await link("View Report").click();
  const transcript=getText("Consultation Transcript");
  await transcript.waitFor({timeout:225000});
  check(new URL(page.url()).searchParams.get("attemptId")===attempt);
  await getText(question).waitFor();
  await getText(answer.response).waitFor();
  const strengths=getText("Strengths");
  if(!await strengths.isVisible()){
    await strengths.or(button("Retry personalized feedback")).first().waitFor({timeout:160000});
    if(await button("Retry personalized feedback").isVisible()){
      phase("retryFeedback");
      await button("Retry personalized feedback").click();
    }
  }
  await strengths.waitFor({timeout:150000});
  await getText("Areas for Improvement").waitFor();
  const graded=await progress();
  const row=graded.caseProgress.find(c=>c.caseId===id);
  out({grade:row.attempts[0]?.status,feedback:true,transcript:true});
  check(row.attempts.length===1&&row.attempts[0].status==="not-passed"&&graded.completedCases.length===0);
  phase("pdf");
  const pending=page.waitForEvent("download",{timeout:30000});
  await button("Download PDF Report").click();
  const download=await pending;
  const pdf=readFileSync(await download.path());
  check(download.suggestedFilename().endsWith(".pdf")&&pdf.length>500&&pdf.subarray(0,5).toString()==="%PDF-");
  phase("return",{pdf:true});
  const back=page.locator('nav[aria-label="Report actions"] a');
  await back.click();
  await title.filter({hasText:"Marcus Lee"}).waitFor();
  await panel.getByText("Not passed",{exact:true}).first().waitFor();
  await getText("0 of 5 cases passed").waitFor();
  check(await link("Try again").getAttribute("href")==="/encounter/case-02"&&!await panel.locator("details[open]").count());
  await panel.locator("summary").click();
  const history=panel.locator("details li");
  check(await history.count()===1&&(await history.innerText()).includes("Not passed"));
  phase("history",{notPassed:true,zeroPassed:true,collapsedByDefault:true});
  await history.locator("a").click();
  await strengths.waitFor({timeout:55000});
  await getText(question).waitFor();
  check(new URL(page.url()).searchParams.get("attemptId")===attempt);
  await back.click();
  phase("retry",{reopened:true});
  const draft=await page.evaluate(()=>Object.entries(localStorage).filter(([key])=>key.endsWith(":encounterSnapshots")).some(([,value])=>!!JSON.parse(value)["case-02"]));
  out({draftAfterFinish:draft});
  check(!draft);
  await link("Try again").click();
  await button("Begin Consultation").waitFor();
  check((await progress()).activeEncounters.length===0&&req.length===1);
  phase("fresh",{retryOnboarding:true});
  await button("Begin Consultation").click();
  await field.waitFor();
  await page.waitForFunction(prev=>{
    const id=document.querySelector("[data-server-encounter-id]")?.dataset.serverEncounterId;
    return id&&id!==prev;
  },paused.activeEncounters[0].id);
  const again=await progress();
  check(again.activeEncounters.length===1&&again.activeEncounters[0].caseId===id);
  const retained=again.caseProgress.find(r=>r.caseId===id);
  check(retained.attempts.length===1&&retained.attempts[0].attemptId===attempt&&retained.attempts[0].status==="not-passed");
  check(!await page.getByTestId("patient-message").count()&&!await page.locator("aside img").count()&&await field.inputValue()==="");
  const empty=await page.evaluate(async freshId=>{
    const data=await(await fetch("/api/encounters/"+freshId,{cache:"no-store"})).json();
    return data.id===freshId&&!data.document?.messages?.length&&!data.document?.examinations?.length;
  },again.activeEncounters[0].id);
  check(empty&&req.length===1);
  out({newEncounter:true,blank:true,retained:true,requests:req.length,workflowPassed:!!mentor});
 }finally{page.off("request",listen)}
}
try {await run()}catch(err){out({failed:step,timeout:err.name==="TimeoutError",line:Number(err.stack?.match(/verifyStagingCases\.mjs:(\d+)/)?.[1])||null})}
finally{
 if(browser)await browser.close().catch(()=>{});
 if(signedIn)await clerk.sessions.revokeSession(signedIn).then(()=>out({revoked:true})).catch(()=>out({revoked:false}));
 if(user?.id)await clerk.users.deleteUser(user.id).then(()=>out({removed:true})).catch(()=>out({removed:false}));
 if(user?.id)await clerk.users.getUserList({userId:[user.id],limit:1}).then(r=>out({remaining:r.totalCount})).catch(()=>out({lookup:false}));
 if(db&&fixture&&user?.id===fixture){
  try{
   const where={clerkUserId:fixture};
   const result=await db.user.deleteMany({where});
   out({fixtureRemoved:result.count,dbRemaining:await db.user.count({where})});
  }catch{out({cleanupFailed:true})}
  finally{await db.$disconnect().catch(()=>{})}
 }
 if(dir)rmSync(dir,{recursive:true,force:true});
 out({done:true});
}

}
