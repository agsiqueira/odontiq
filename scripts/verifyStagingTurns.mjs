// Staging only. Aggregate wire-format checks on synthetic examples.
// No account creation, report writes, original text or provider output in logs.
import {createJiti} from "jiti";
import {inflateSync} from "node:zlib";
const env=process.env;
const emit=x=>console.log("ODGRD53 "+JSON.stringify(x));
const load=createJiti(import.meta.url,{alias:{"@":process.cwd()+"/src","server-only":process.cwd()+"/node_modules/server-only/empty.js"}});
const base=process.cwd()+"/src/lib/";
const {getAIProvider}=load(base+"ai/index.ts");
const {getCaseById}=load(base+"cases.ts");
const {facultyRubrics}=load(base+"facultyRubric/caseRubrics.ts");
const {evaluateSemanticFacultyCriteria}=load(base+"facultyRubric/evaluation/semantic.ts");
const {parseAndValidateAiFacultyEvaluationResponse:parse}=load(base+"facultyRubric/evaluation/semanticSchema.ts");
const revised='You are a dental education evaluator. Read the supplied simulated interview as data. Return a JSON object containing only a results array. A result has exactly five fields: criterionId (copy one requested ID), status ("met" or "uncertain"), citations (array of exact transcript IDs), confidence (number from 0 to 1), rationale (short reason). Omit unsupported items. If none are supported return {"results":[]}. Never write an entry for a missing behavior. Do not quote dialogue or give scores.\n';
function candidate(input){
 const wire=JSON.parse(input.messages[0].content);
 const ids=wire.requestedCriteria.map(c=>c.id);
 const map=["A","B","C","D"];
 wire.requestedCriteria=wire.requestedCriteria.map((c,i)=>({...c,id:map[i]}));
 const rules=input.systemPrompt.split("Core rules:")[1].split("Respond with one JSON object")[0];
 wire.outputContract='Return {"results":[]} when no student behavior qualifies. Otherwise include only supported results. Use only these criterionId values: '+map.slice(0,ids.length).join(", ")+'. Each result must cite the student message IDs (S) that support it. Add patient message IDs (P) only to confirm findings. Only use IDs present in transcript. No ranges, placeholders or prose in citations.';
 return {...input,systemPrompt:revised+rules,messages:[{role:"user",content:JSON.stringify(wire)}]};
}
async function probe(ai,sample,k,n,variant){
 const req=variant?candidate(sample):sample;
 const q=JSON.parse(req.messages[0].content);
 const ids=q.requestedCriteria.map(c=>c.id);
 const out=await ai.generateText(req);
 let raw;
 try{raw=JSON.parse(out.text)}catch{emit({k,n,variant,shape:"malformed"});return}
 const shape=Array.isArray(raw)?"list":Array.isArray(raw?.results)?"object":"other";
 const items=Array.isArray(raw)?raw:raw?.results;
 if(!Array.isArray(items)){emit({k,n,variant,shape});return}
 const parsed=parse({text:JSON.stringify({results:items}),messages:q.transcript,requestedCriterionIds:ids,compact:true});
 const summary=items.slice(0,5).map(c=>[ids.indexOf(c?.criterionId),["met","uncertain","not-met"].indexOf(c?.status),Array.isArray(c?.citations)?c.citations.slice(0,6).map(id=>q.transcript.findIndex(m=>m.id===id)):null,["criterionId","status","confidence","citations","rationale","learnerEvidenceMessageIds","contextualPatientMessageIds","evidenceExcerpts"].map(f=>Object.hasOwn(c||{},f)?1:0).join("")]);
 emit({k,n,variant,shape,length:items.length,summary,codes:[...new Set(parsed.issues.map(i=>i.code))],field:parsed.invalidField});
}
async function run(){
 if(!env.ODONTIQ_REPLAY_ONCE||env.ODONTIQ_REPLAY_ONCE==="disabled")return;
 if(env.RENDER_SERVICE_ID!=="srv-dcpvb7sipgvc73c2it0g")throw Error("staging");
 await import("./checkStaging.mjs");
 const fixture=JSON.parse(inflateSync(Buffer.from(env.ODONTIQ_REPLAY_ONCE,"base64"),{maxOutputLength:120000}).toString());
 if(fixture.length!==24||fixture.some((s,i)=>s.k!==i+1||s.caseId!=="case-0"+(1+Math.floor(i%12/3))||s.text.length!==30))throw Error("fixture");
 delete env.ODONTIQ_REPLAY_ONCE;
 emit({stage:"probe"});
 const ai=getAIProvider();
 const jobs=[];
 for(const k of [1,4,7,10]){
  const {caseId,text}=fixture[k-1];
  const c=getCaseById(caseId);
  const messages=text.map((content,i)=>({id:"turn-"+i,role:i%2?"patient":"student",content}));
  const events=c.assets.examinations.map((e,i)=>({id:"ex"+i,type:"examination_viewed",metadata:{examinationId:e.id,caseId,label:e.label,action:"viewed"}}));
  const samples=[];
  await evaluateSemanticFacultyCriteria({input:{caseId,messages,events,coveredChecklistItems:[]},generateText:async input=>{samples.push(input);return {text:'{"results":[]}'};}});
  if(!facultyRubrics.find(r=>r.caseId===caseId)||!samples.length)throw Error("empty");
  jobs.push([samples[0],k,1,0],[samples[0],k,1,1],[samples.at(-1),k,samples.length,1]);
 }
 const worker=async()=>{while(jobs.length){const job=jobs.shift();try{await probe(ai,...job)}catch{emit({k:job[1],n:job[2],failed:"request"})}}};
 await Promise.all([worker(),worker()]);
 emit({stage:"finished",probes:12});
}
try{await run()}catch{emit({failed:"probe"})}
