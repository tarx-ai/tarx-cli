#!/usr/bin/env node
import {createPersonalContextResolver} from './tarx-context-runtime.ts'
import {createBrowserBridge} from './tarx-browser-bridge.ts'
import {loadPersonalClient,loadLearningController} from './tarx-personal-config.ts'
/** Explicit local commands. No model startup or OS service registration.
 * serve-check alone explicitly starts its owned Eve check worker. */
import {readFile,writeFile,mkdir,open,realpath,link,unlink} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {homedir} from 'node:os'
import {randomBytes,createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {createFilePairStore,createPairingChallenge,approvePairingChallenge,revokePairing} from './tarx-browser-pairing.ts'
import {createPairedSessionListener} from './tarx-runtime-http.ts'
import {connectComputerHost,createComputerHostConsent} from './tarx-computer-consent.ts'
import type {PrepareBrowserTask} from './tarx-computer-task.ts'
import {verifyComputerArtifacts,type ComputerArtifacts} from './tarx-computer-executor.ts'
import {createBrowserOriginAllowlist} from './tarx-origin-allowlist.ts'
import {createGovernedComputerHost,type ComputerApprovalDecision} from './tarx-computer-host.ts'
import type {NativeScope} from './tarx-computer-executor.ts'
import type {ComputerSubmission} from './tarx-computer-task.ts'
import {createOwnedPublicWorker} from './tarx-owned-worker.ts'
import {createBoundedTaskController,createEveReadNoteExecutor} from './tarx-bounded-task.ts'
import {createFileOwnerStore} from './tarx-eve-listener.ts'

export async function installIdentity(stateDir:string):Promise<string>{
 await mkdir(stateDir,{recursive:true,mode:0o700})
 const file=join(stateDir,'install-id')
 const readIdentity=async()=>{
  const id=(await readFile(file,'utf8')).trim()
  if(!/^install_[a-f0-9]{48}$/.test(id))throw Error('invalid_install_identity')
  return id
 }
 try{return await readIdentity()}catch(error:any){if(error.code!=='ENOENT')throw error}
 // Publish only complete bytes, without replacing another installation owner.
 const temporary=join(stateDir,'.install-id-'+randomBytes(16).toString('hex')+'.tmp')
 let handle:Awaited<ReturnType<typeof open>>|undefined,owned=false
 try{
  handle=await open(temporary,'wx',0o600);owned=true
  await handle.writeFile('install_'+randomBytes(24).toString('hex'))
  await handle.sync();await handle.close();handle=undefined
  try{await link(temporary,file)}catch(error:any){if(error.code!=='EEXIST')throw error}
 }finally{
  try{if(handle)await handle.close()}
  finally{if(owned)try{await unlink(temporary)}catch(error:any){if(error.code!=='ENOENT')throw error}}
 }
 return readIdentity()
}
function localURL(value:string){const u=new URL(value);if(u.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.username||u.password||u.search||u.hash||u.pathname!=='/')throw Error('loopback_worker_required');return u.origin}
type ComputerHostAttachment={resolveAccountAccess?:import('./tarx-computer-executor.ts').NativeAccountAccess;prepareBrowser?:PrepareBrowserTask;onCursorState?:(rendered:boolean)=>void;artifacts:ComputerArtifacts;consent:ReturnType<typeof createComputerHostConsent>}
/** Host consent reaches the paired listener only through this attachment.
 * No session is minted here. Without a host, computer execution stays unavailable. */
function attachComputerHost(state:string,host?:ComputerHostAttachment){
 if(!host)return {computerTasks:undefined,close:async()=>{}}
 const computerTasks=connectComputerHost({file:join(state,'computer-tasks.json'),coreSource:host.artifacts.coreSource,artifacts:host.artifacts,consent:host.consent,resolveAccountAccess:host.resolveAccountAccess,prepareBrowser:host.prepareBrowser,onCursorState:host.onCursorState})
 return {computerTasks,close:()=>computerTasks.close()}
}
export async function runRuntimeEntry(args:string[],testDeps:{fetcher?:typeof fetch;clientFactory?:(url:string)=>any;personalHome?:string;personalEnv?:NodeJS.ProcessEnv;computerHost?:ComputerHostAttachment;computerArtifacts?:ComputerArtifacts;resolveComputerScope?:(request:Readonly<ComputerSubmission>)=>NativeScope|Promise<NativeScope>;decideComputerApproval?:ComputerApprovalDecision}={}){
 const command=args[0]??'help',options:Record<string,string>={}
 for(let i=1;i<args.length;i+=2){if(!/^--(state-dir|credential-file|eve-root|worker-url|port|challenge|task|worker-root|model-url|model-id|worker-port|resume)$/.test(args[i])||!args[i+1]||args[i+1].startsWith('--'))throw Error('invalid_arguments');options[args[i].slice(2)]=args[i+1]}
 if(command==='help')return {command:'runtime',commands:['challenge','approve','revoke','serve','serve-check','serve-personal','serve-computer','serve-browser'],requires:'Node >=24 and pinned Eve 0.83.2 for serve; serve-computer starts a governed host and fails closed without a verified driver; no service or worker installed'}
 if(!['challenge','approve','revoke','serve','serve-check','serve-personal','serve-computer','serve-browser'].includes(command))throw Error('unknown_command')
 const state=resolve(options['state-dir']??join(homedir(),'.tarx','state','eve'))
 const store=createFilePairStore(join(state,'pairs.json'))
 if(command==='challenge'){
  const install_id=await installIdentity(state)
  const credentialFile=resolve(options['credential-file']??join(homedir(),'.tarx','state','chat-key'))
  return createPairingChallenge({loadCredential:()=>readFile(credentialFile,'utf8'),install_id,store,fetcher:testDeps.fetcher})
 }
 if(command==='approve'||command==='revoke'){
  const challenge=options.challenge??'';if(!/^[a-f0-9]{64}$/.test(challenge))throw Error('invalid_challenge')
  if(command==='approve')return {ok:await approvePairingChallenge(challenge,store,Date.now(),options.task?options.task.split(','):undefined)}
  await revokePairing(createHash('sha256').update(challenge).digest('hex'),store);return {ok:true}
 }
 if(Number(process.versions.node.split('.')[0])<24)throw Error('node_24_required')
 if(command==='serve-browser'){const listener=createBrowserBridge({port:Number(options.port??3271)});return {listener,address:await listener.listen()}}
 if(command==='serve-computer'){
  // Native-owned attachment, or the default governed host factory. Fail closed
  // when artifacts, native scope, or the accessibility/driver probe is missing.
  const host=testDeps.computerHost??await createGovernedComputerHost({artifacts:testDeps.computerArtifacts,resolveScope:testDeps.resolveComputerScope,decideApproval:testDeps.decideComputerApproval})
  await verifyComputerArtifacts(host.artifacts)
  const port=Number(options.port??3270);if(!Number.isInteger(port)||port<0||port>65535)throw Error('invalid_port')
  const computer=attachComputerHost(state,host)
  let browser:ReturnType<typeof createBrowserBridge>|undefined
  let closeCore=async()=>{}
  let closing:Promise<void>|undefined
  const close=()=>closing??=(async()=>{
   try{await computer.close()}
   finally{try{if(browser?.server.listening)await browser.close()}finally{await closeCore()}}
  })()
  try{
   const listener=createPairedSessionListener({host:'127.0.0.1',port,allowedOrigins:createBrowserOriginAllowlist(),pairStore:store,ownerStore:createFileOwnerStore(join(state,'owners.json')),computerTasks:computer.computerTasks,eveClient:()=>({attach:()=>({async *stream(){throw Error('eve_worker_not_attached')}})}),readiness:async()=>({config_valid:true,worker_reachable:true,model_responsive:true,tools:['computer_use'],healthy:true})})
   closeCore=listener.close.bind(listener)
   const address=await listener.listen()
   browser=createBrowserBridge({port:port===0?0:3271,corePort:address.port})
   const browser_bridge=await browser.listen()
   return {listener:{close},address,browser_bridge,cancelComputerTask:computer.computerTasks?.cancel}
  }catch(error){await close();throw error}
 }
 const personalClient=await loadPersonalClient(testDeps.personalHome??homedir(),testDeps.personalEnv??process.env)
 const personalContext=createPersonalContextResolver(testDeps.personalHome??homedir())
 const learning=await loadLearningController(testDeps.personalHome??homedir())
 if(command==='serve-personal'){
  const port=Number(options.port??3270);if(!Number.isInteger(port)||port<0||port>65535)throw Error('invalid_port')
  const computer=attachComputerHost(state,testDeps.computerHost)
  const listener=createPairedSessionListener({host:'127.0.0.1',port,allowedOrigins:createBrowserOriginAllowlist(),pairStore:store,ownerStore:createFileOwnerStore(join(state,'owners.json')),personalClient,personalContext,learning,computerTasks:computer.computerTasks,eveClient:()=>({attach:()=>({async *stream(){throw Error('eve_worker_not_attached')}})}),readiness:async()=>({config_valid:true,worker_reachable:false,model_responsive:false,tools:[],healthy:false,personal_configured:Boolean(personalClient)})})
  const closeListener=listener.close.bind(listener);listener.close=async()=>{try{await closeListener()}finally{await computer.close()}}
  const address=await listener.listen()
  const browser=createBrowserBridge({port:options.port==='0'?0:3271,corePort:address.port})
  try{const browser_bridge=await browser.listen();return {listener:{close:async()=>{await browser.close();await listener.close()}},address,browser_bridge,personal_configured:Boolean(personalClient)}}
  catch(error){await listener.close();throw error}
 }
 if(command==='serve-check'){
  if(!options['worker-root']||!options['eve-root']||!options['model-url']||!options['model-id']||!options['worker-port'])throw Error('owned_worker_options_required')
  const listenerPort=Number(options.port??3270);if(!Number.isInteger(listenerPort)||listenerPort<0||listenerPort>65535)throw Error('invalid_port')
  const root=resolve(options['worker-root'])
  const worker=await createOwnedPublicWorker({root,home:root+'-home',eveRoot:resolve(options['eve-root']),modelBaseURL:options['model-url'],modelId:options['model-id'],port:Number(options['worker-port']),resume:options.resume==='true'})
  let release=async()=>{}
  try{await worker.start()
   const owners=createFileOwnerStore(join(state,'owners.json'))
   const tasks=createBoundedTaskController({file:join(state,'tasks.json'),owners,executor:createEveReadNoteExecutor(worker.client,worker.verify)})
   const computer=attachComputerHost(state,testDeps.computerHost);release=()=>computer.close()
   const listener=createPairedSessionListener({host:'127.0.0.1',port:listenerPort,allowedOrigins:createBrowserOriginAllowlist(),pairStore:store,personalClient,personalContext,learning,ownerStore:owners,tasks,taskDiscovery:worker.tools,computerTasks:computer.computerTasks,eveClient:()=>({attach:(id:string)=>worker.client.sessions.attach(id)}),readiness:async()=>({config_valid:true,worker_reachable:await worker.verify(),model_responsive:false,tools:await worker.tools(),healthy:false})})
   const closeListener=listener.close.bind(listener);listener.close=async()=>{try{await closeListener()}finally{await computer.close()}}
   const address=await listener.listen()
   return {listener:{close:async()=>{try{await listener.close()}finally{await worker.stop()}}},address,task_submission:true}
  }catch(e){await release();await worker.stop();throw e}
 }
 if(!options['worker-url'])throw Error('existing_worker_required')
 const workerURL=localURL(options['worker-url'])
 const port=Number(options.port??3270);if(!Number.isInteger(port)||port<0||port>65535)throw Error('invalid_port')
 let client:any
 if(testDeps.clientFactory)client=testDeps.clientFactory(workerURL)
 else{
  if(!options['eve-root'])throw Error('pinned_eve_package_required')
  const root=resolve(options['eve-root']),require=createRequire(join(root,'package.json'))
  const packageFile=require.resolve('eve/package.json')
  if(JSON.parse(await readFile(packageFile,'utf8')).version!=='0.83.2')throw Error('eve_version_mismatch')
  const {Client}=await import(pathToFileURL(require.resolve('eve/client')).href)
  client=new Client({host:workerURL})
 }
 const computer=attachComputerHost(state,testDeps.computerHost)
 const listener=createPairedSessionListener({host:'127.0.0.1',port,allowedOrigins:createBrowserOriginAllowlist(),pairStore:store,personalClient,personalContext,learning,ownerStore:createFileOwnerStore(join(state,'owners.json')),computerTasks:computer.computerTasks,eveClient:()=>({attach:(id:string)=>client.sessions.attach(id)}),readiness:async()=>{
  let reachable=false
  let timeout:ReturnType<typeof setTimeout>|undefined
  try{const h=await Promise.race([client.health(),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('health_timeout')),1500)})]);reachable=h?.ok===true&&h?.status==='ready'}catch{}finally{if(timeout)clearTimeout(timeout)}
  // A worker health reply is not model inference or tool discovery.
  return {config_valid:true,worker_reachable:reachable,model_responsive:false,tools:[],healthy:false}
 }})
 const closeListener=listener.close.bind(listener);listener.close=async()=>{try{await closeListener()}finally{await computer.close()}}
 try{const address=await listener.listen();return {listener,address}}
 catch(error){await computer.close();throw error}
}
const invokedEntry=process.argv[1]?await realpath(resolve(process.argv[1])).catch(()=>null):null
if(invokedEntry&&import.meta.url===pathToFileURL(invokedEntry).href){
 try{
  const result=await runRuntimeEntry(process.argv.slice(2))
  if('listener' in result&&result.listener){const listener=result.listener;console.log(JSON.stringify({listening:result.address,mode:'paired_runtime',browser_bridge:'browser_bridge' in result?result.browser_bridge:undefined,task_submission:'task_submission' in result&&result.task_submission===true}));for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>{void listener.close().then(()=>process.exit(0))})}
  else {console.log(JSON.stringify(result));if('ok' in result&&result.ok===false)process.exitCode=1}
 }catch{console.error(JSON.stringify({ok:false,error:'runtime_command_failed',hint:'Check command arguments, saved CLI sign-in and pinned runtime dependencies.'}));process.exitCode=1}
}
