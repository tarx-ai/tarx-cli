/** Loopback browser-to-local governed computer flow. Fixture adapter only.
 * Zero live OS clicks, no hosted spend, no production pairing grant. */
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,realpath,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {createLoopbackPlannerClient} from './tarx-computer-planner.ts'
import {createComputerApprovalGate,createGovernedComputerHost} from './tarx-computer-host.ts'
import {runRuntimeEntry} from './tarx-runtime-entry.ts'
import {COMPUTER_TASK} from './tarx-computer-task.ts'
import type {ComputerArtifacts,NativeScope} from './tarx-computer-executor.ts'

const origin='https://www.tarx.com',subject='tvs_'+'a'.repeat(32),core='c'.repeat(40)
const hash=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex')
const action={command:'click' as const,role:'button',name:'Fixture action'}
const second={command:'click' as const,role:'button',name:'Fixture next'}
const check={kind:'enabled' as const,role:'button',name:'Fixture result'}
const goal='Open the fixture control'
const typed='TYPED_SECRET_CONTENT_MUST_NOT_APPEAR'
const screen='SCREEN_TEXT_MUST_NOT_APPEAR'

function oneStep():NativeScope{return {app:'Fixture',window:{id:'w-1',pid:123,title_sha256:hash('Fixture')},actions:[action],success:[check],mode:'deterministic_actuator',steps:[{action,expect:[check]}]}}
function twoStep():NativeScope{return {app:'Fixture',window:{id:'w-1',pid:123,title_sha256:hash('Fixture')},actions:[action,second],success:[check],mode:'deterministic_actuator',steps:[{action,expect:[check]},{action:second,expect:[check]}]}}

async function artifacts(t:any,clickLog:string,hangSecond=false){
 const dir=await realpath(await mkdtemp(join(tmpdir(),'tarx-governed-e2e-')));t.after(()=>rm(dir,{recursive:true,force:true}))
 const files:Record<string,string>={
  'package.json':JSON.stringify({type:'module'}),
  'fixture.json':JSON.stringify({clickLog,hangSecond}),
  'adapter.js':'import {writeFileSync,readFileSync} from \'node:fs\';import {dirname,join} from \'node:path\';import {fileURLToPath} from \'node:url\';const fixture=JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)),\'fixture.json\'),\'utf8\'));export class AgentDesktop {constructor(){if(!process.env.HOME.includes(\'tarx-cu-\'))throw Error(\'ambient home\')}async exec(argv){if(argv[0]===\'click\'){let n=0;try{n=readFileSync(fixture.clickLog,\'utf8\').trim().split(\'\\n\').filter(Boolean).length}catch{}if(fixture.hangSecond===true&&n>=1)return new Promise(()=>{});writeFileSync(fixture.clickLog,\'click\\n\',{flag:\'a\'});return {data:{}}}if(argv[0]===\'list-windows\')return {data:[{id:\'w-1\',pid:123,title:\'Fixture\'}]};throw Error(\'unexpected native command \'+argv[0])}async snapshot(){return {tree:{ref_id:\'@fixture:e1\',role:\'button\',name:(()=>{try{return readFileSync(fixture.clickLog,\'utf8\').includes(\'click\')?\'Fixture next\':\'Fixture action\'}catch{return \'Fixture action\'}})()}}}}',
  'refs.js':`export const indexRefs=tree=>new Map([[tree.ref_id,tree]])`,
  'policy.js':`export const buildActionArgv=(action)=>({ok:true,argv:['click',action.ref],risk:{level:'low'}})`,
  'loop.js':`export const verifyAll=async()=>({passed:true});export const runTask=async()=>{throw Error('fixture is not a planner')}`,
  'model.js':`export const createLoopbackClient=()=>{throw Error('no model in fixture')}`,
 }
 const coreDir=join(dir,'core');await mkdir(coreDir)
 for(const [name,body] of Object.entries(files))await writeFile(join(coreDir,name),body)
 const node=await realpath(process.execPath),sha256=hash(await readFile(node))
 const built:ComputerArtifacts={coreSource:core,coreDirectory:coreDir,files:Object.fromEntries(Object.entries(files).map(([n,b])=>[n,hash(b)])),node:{path:node,sha256},adapter:{path:node,sha256}}
 return {dir,built}
}
async function clicks(file:string){return readFile(file,'utf8').then(v=>v.length?v.trim().split('\n').length:0,()=>0)}
async function waitStatus(base:string,headers:Record<string,string>,id:string,states:string[]){
 let result:any
 for(let i=0;i<120;i++){result=await(await fetch(base+'/computer-tasks/'+id,{headers})).json();if(states.includes(result.status))return result;await new Promise(r=>setTimeout(r,25))}
 throw Error('task did not reach '+states.join(','))
}

test('serve-computer fails closed without a verified driver and starts with the governed host factory',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'tarx-governed-start-')));t.after(()=>rm(root,{recursive:true,force:true}))
 await assert.rejects(runRuntimeEntry(['serve-computer','--state-dir',join(root,'state'),'--port','0']),/computer_driver_unavailable/)
 const clickLog=join(root,'clicks.log')
 const {built}=await artifacts(t,clickLog)
 const gate=createComputerApprovalGate()
 const running:any=await runRuntimeEntry(['serve-computer','--state-dir',join(root,'state'),'--port','0'],{computerArtifacts:built,resolveComputerScope:async()=>oneStep(),decideComputerApproval:gate.decide})
 try{
  assert.ok(running.address.port>0);assert.ok(running.browser_bridge.port>0)
  const health=await(await fetch('http://127.0.0.1:'+running.address.port+'/readiness')).json()
  assert.deepEqual(health.tools,['computer_use'])
 }finally{await running.listener.close()}
})

test('browser pairing, deny/allow approval, content-free receipt, stop, and loopback planner refusal',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'tarx-governed-flow-')));t.after(()=>rm(root,{recursive:true,force:true}))
 const clickLog=join(root,'clicks.log')
 const {built}=await artifacts(t,clickLog,false)
 const state=join(root,'state'),key=join(root,'cli')
 await writeFile(key,'tarx_cli_'+'f'.repeat(64),{mode:0o600})
 const fetcher=(async()=>new Response(JSON.stringify({ok:true,subject_id:subject}))) as typeof fetch
 const first:any=await runRuntimeEntry(['challenge','--state-dir',state,'--credential-file',key],{fetcher})
 assert.equal(first.ok,true)
 assert.deepEqual(await runRuntimeEntry(['approve','--state-dir',state,'--challenge',first.challenge,'--task',COMPUTER_TASK]),{ok:true})
 const gate=createComputerApprovalGate()
 let current=oneStep()
 const running:any=await runRuntimeEntry(['serve-computer','--state-dir',state,'--port','0'],{computerArtifacts:built,resolveComputerScope:async()=>current,decideComputerApproval:gate.decide})
 try{
  const base='http://127.0.0.1:'+running.address.port
  const claim=await fetch(base+'/pairing/claim',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({challenge:first.challenge})})
  assert.equal(claim.status,200)
  const bearer=(await claim.json()).pairing_credential
  const replay=await fetch(base+'/pairing/claim',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({challenge:first.challenge})})
  assert.equal(replay.status,403)
  assert.equal((await replay.json()).error,'already_claimed')
  const expired:any=await runRuntimeEntry(['challenge','--state-dir',state,'--credential-file',key],{fetcher})
  assert.equal(expired.ok,true)
  assert.deepEqual(await runRuntimeEntry(['approve','--state-dir',state,'--challenge',expired.challenge,'--task',COMPUTER_TASK]),{ok:true})
  const pairs=JSON.parse(await readFile(join(state,'pairs.json'),'utf8'))
  const expiredHash=createHash('sha256').update(expired.challenge).digest('hex')
  pairs[expiredHash].expires_at=Date.now()-1
  await writeFile(join(state,'pairs.json'),JSON.stringify(pairs),{mode:0o600})
  const expiredClaim=await fetch(base+'/pairing/claim',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({challenge:expired.challenge})})
  assert.equal(expiredClaim.status,403)
  assert.equal((await expiredClaim.json()).error,'expired')

  const headers={origin,'content-type':'application/json',authorization:'Bearer '+bearer}
  const deniedTask={request_id:'governed_deny_0001',task:COMPUTER_TASK,session_id:null,channel_id:'qa-pass',agent_id:'channel-agent:qa-pass',goal,context:typed}
  const denying=fetch(base+'/computer-tasks',{method:'POST',headers,body:JSON.stringify(deniedTask)})
  const denyReview=await gate.waitForPending()
  assert.equal(denyReview.request_id,deniedTask.request_id)
  gate.deny()
  const denied=await denying
  assert.equal(denied.status,403)
  assert.equal((await denied.json()).error,'computer_session_approval_required')
  assert.equal(await clicks(clickLog),0)

  const allowedTask={...deniedTask,request_id:'governed_allow_0001'}
  const allowing=fetch(base+'/computer-tasks',{method:'POST',headers,body:JSON.stringify(allowedTask)})
  const allowReview=await gate.waitForPending()
  assert.equal(allowReview.goal,goal)
  gate.allow()
  const accepted=await allowing
  assert.equal(accepted.status,202)
  const done=await waitStatus(base,headers,allowedTask.request_id,['completed','failed','cancelled','uncertain'])
  assert.equal(done.status,'completed')
  assert.equal(done.receipt.independent_verified,true)
  assert.equal(done.receipt.native_actions,1)
  assert.equal(done.receipt.model_calls,0)
  assert.equal(done.receipt.billing_truth,'not_a_charge')
  assert.deepEqual(Object.keys(done.receipt).sort(),['agent_id','billing_truth','channel_id','core_source','execution_mode','independent_verified','kind','model_calls','native_actions','session_id'])
  const receiptText=JSON.stringify(done.receipt)
  assert.equal(receiptText.includes(goal),false)
  assert.equal(receiptText.includes(typed),false)
  assert.equal(receiptText.includes(screen),false)
  assert.equal(receiptText.includes('Fixture'),false)
  assert.doesNotMatch(await readFile(join(state,'computer-tasks.json'),'utf8'),new RegExp(goal+'|'+typed+'|'+screen))
  assert.equal(await clicks(clickLog),1)
 }finally{await running.listener.close()}

 for(const baseURL of ['https://foreign.test','http://example.com','http://8.8.8.8','https://127.0.0.1:9'])
  assert.throws(()=>createLoopbackPlannerClient({baseURL,model:'tarx-local'}),/invalid_local_planner/)
})

test('Stop mid-run halts before the next fixture action',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'tarx-governed-stop-')));t.after(()=>rm(root,{recursive:true,force:true}))
 const clickLog=join(root,'clicks.log')
 const {built}=await artifacts(t,clickLog,true)
 const state=join(root,'state'),key=join(root,'cli')
 await writeFile(key,'tarx_cli_'+'f'.repeat(64),{mode:0o600})
 const fetcher=(async()=>new Response(JSON.stringify({ok:true,subject_id:subject}))) as typeof fetch
 const challenge:any=await runRuntimeEntry(['challenge','--state-dir',state,'--credential-file',key],{fetcher})
 assert.equal(challenge.ok,true)
 assert.deepEqual(await runRuntimeEntry(['approve','--state-dir',state,'--challenge',challenge.challenge,'--task',COMPUTER_TASK]),{ok:true})
 const gate=createComputerApprovalGate()
 const running:any=await runRuntimeEntry(['serve-computer','--state-dir',state,'--port','0'],{computerArtifacts:built,resolveComputerScope:async()=>twoStep(),decideComputerApproval:gate.decide})
 try{
  const base='http://127.0.0.1:'+running.address.port
  const claim=await fetch(base+'/pairing/claim',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({challenge:challenge.challenge})})
  assert.equal(claim.status,200)
  const headers={origin,'content-type':'application/json',authorization:'Bearer '+(await claim.json()).pairing_credential}
  const stopTask={request_id:'governed_stop_0001',task:COMPUTER_TASK,session_id:null,channel_id:'qa-pass',agent_id:'channel-agent:qa-pass',goal:'Stop before the next fixture action'}
  const stopping=fetch(base+'/computer-tasks',{method:'POST',headers,body:JSON.stringify(stopTask)})
  await gate.waitForPending();gate.allow()
  assert.equal((await stopping).status,202)
  for(let i=0;i<80&&await clicks(clickLog)<1;i++)await new Promise(r=>setTimeout(r,25))
  assert.equal(await clicks(clickLog),1)
  const stop=await fetch(base+'/computer-tasks/'+stopTask.request_id+'/cancel',{method:'POST',headers})
  assert.ok([200,202].includes(stop.status))
  const stopped=await waitStatus(base,headers,stopTask.request_id,['cancelled','cancelling','uncertain','failed'])
  assert.equal(['cancelled','cancelling'].includes(stopped.status),true)
  assert.equal(stopped.receipt,null)
  await new Promise(r=>setTimeout(r,80))
  assert.equal(await clicks(clickLog),1,'Stop must halt before the next action')
 }finally{await running.listener.close()}
})

test('governed host factory refuses a missing driver before any listener starts',async t=>{
 const {built}=await artifacts(t,join(tmpdir(),'tarx-governed-unused'))
 await assert.rejects(createGovernedComputerHost({artifacts:{...built,adapter:{...built.adapter,sha256:'0'.repeat(64)}},resolveScope:async()=>oneStep()}),/computer_driver_unavailable/)
 await assert.rejects(createGovernedComputerHost({artifacts:built}),/computer_driver_unavailable/)
})
