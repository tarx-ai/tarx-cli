import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createBrowserBridge} from './tarx-browser-bridge.ts'
import {createFilePairStore,createPairingChallenge,approvePairingChallenge,claimPairing} from './tarx-browser-pairing.ts'
import {createFileOwnerStore} from './tarx-eve-listener.ts'
import {createPairedSessionListener} from './tarx-runtime-http.ts'
import {canonicalAllowedOrigin,canonicalBrowserOrigin,createBrowserOriginAllowlist,credentialedCorsOrigin,isAllowedBrowserOrigin,originAllowed,PRODUCTION_BROWSER_ORIGINS} from './tarx-origin-allowlist.ts'
import {runRuntimeEntry} from './tarx-runtime-entry.ts'

const preview='https://tarx-agent-ux-git-computer-use-tarx.vercel.app'
const deploy='https://tarx-agent-ux-abc123.vercel.app'
const localhost='http://localhost:3000'
const keys=['NODE_ENV','TARX_BUILD_ENV','TARX_DEV_ALLOW_ORIGINS','TARX_DEV_LOCALHOST_PORTS'] as const

async function withEnv(patch:Record<string,string|undefined>,run:()=>Promise<void>|void){
 const saved:Record<string,string|undefined>={}
 for(const key of keys)saved[key]=process.env[key]
 try{
  for(const key of keys){
   if(patch[key]===undefined)delete process.env[key]
   else process.env[key]=patch[key]
  }
  await run()
 }finally{
  for(const key of keys){
   if(saved[key]===undefined)delete process.env[key]
   else process.env[key]=saved[key]
  }
 }
}

test('production origins stay allowed when the dev flag is unset',()=>{
 assert.equal(isAllowedBrowserOrigin('https://www.tarx.com',{}),true)
 assert.equal(isAllowedBrowserOrigin('https://tarx.com',{}),true)
 assert.equal(canonicalBrowserOrigin('https://www.tarx.com',{}),PRODUCTION_BROWSER_ORIGINS[0])
 assert.equal(canonicalBrowserOrigin('https://tarx.com',{}),PRODUCTION_BROWSER_ORIGINS[1])
 assert.equal(isAllowedBrowserOrigin(localhost,{}),false)
 assert.equal(isAllowedBrowserOrigin(preview,{}),false)
 assert.equal(originAllowed(localhost,new Set(['https://www.tarx.com']),{}),false)
 assert.equal(canonicalAllowedOrigin('https://www.tarx.com',new Set(['https://www.tarx.com']),{}),'https://www.tarx.com')
 assert.equal(credentialedCorsOrigin('https://www.tarx.com',{}),'https://www.tarx.com')
})

test('dev origins are accepted only with the explicit flag outside production builds',async()=>{
 await withEnv({TARX_DEV_ALLOW_ORIGINS:'1',NODE_ENV:'development'},()=>{
  assert.equal(isAllowedBrowserOrigin(localhost),true)
  assert.equal(isAllowedBrowserOrigin('http://localhost:3001'),true)
  assert.equal(isAllowedBrowserOrigin('http://localhost:5173'),true)
  assert.equal(isAllowedBrowserOrigin(preview),true)
  assert.equal(isAllowedBrowserOrigin(deploy),true)
  assert.equal(canonicalBrowserOrigin(localhost),'http://localhost:3000')
  assert.equal(canonicalBrowserOrigin(preview),'https://tarx-agent-ux-git-computer-use-tarx.vercel.app')
  assert.equal(canonicalBrowserOrigin(deploy),'https://tarx-agent-ux-abc123.vercel.app')
  assert.equal(isAllowedBrowserOrigin('https://www.tarx.com'),true)
 })
 await withEnv({TARX_DEV_ALLOW_ORIGINS:'1',TARX_DEV_LOCALHOST_PORTS:'4000'},()=>{
  assert.equal(isAllowedBrowserOrigin('http://localhost:4000'),true)
  assert.equal(isAllowedBrowserOrigin(localhost),false)
 })
})

test('bare vercel.app hosts stay rejected even when the dev flag is on',async()=>{
 await withEnv({TARX_DEV_ALLOW_ORIGINS:'1',NODE_ENV:'test'},()=>{
  for(const origin of ['https://evil.vercel.app','https://tarx-agent-ux.vercel.app','http://tarx-agent-ux-abc123.vercel.app','https://tarx-agent-ux-abc123.vercel.app.evil.test','https://other-tarx-agent-ux-abc.vercel.app'])
   assert.equal(isAllowedBrowserOrigin(origin),false,origin)
 })
})

test('dev origins are rejected in production builds even if the flag is set',async()=>{
 for(const patch of [{NODE_ENV:'production',TARX_DEV_ALLOW_ORIGINS:'1'},{TARX_BUILD_ENV:'production',TARX_DEV_ALLOW_ORIGINS:'1',NODE_ENV:'development'}]){
  await withEnv(patch,()=>{
   assert.equal(isAllowedBrowserOrigin(localhost),false)
   assert.equal(isAllowedBrowserOrigin(preview),false)
   assert.equal(isAllowedBrowserOrigin('https://www.tarx.com'),true)
  })
 }
})

test('bridge, pairing claim, and listener share the same origin helper',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'tarx-origin-share-'));t.after(()=>rm(dir,{recursive:true,force:true}))
 await withEnv({TARX_DEV_ALLOW_ORIGINS:'1',NODE_ENV:'test'},async()=>{
  const allowlist=createBrowserOriginAllowlist()
  assert.equal(allowlist.has(localhost),true)
  assert.equal(allowlist.has('https://evil.vercel.app'),false)
  const bridge=createBrowserBridge({port:0,corePort:9})
  const address=await bridge.listen()
  try{
   const page=await fetch('http://127.0.0.1:'+address.port+'/bridge?origin='+encodeURIComponent(localhost))
   assert.equal(page.status,200)
   const denied=await fetch('http://127.0.0.1:'+address.port+'/bridge?origin='+encodeURIComponent('https://evil.vercel.app'))
   assert.equal(denied.status,403)
   const host=await fetch('http://127.0.0.1:'+address.port+'/v1/host',{headers:{origin:preview}})
   assert.equal(host.status,200)
   assert.equal(host.headers.get('access-control-allow-origin'),canonicalBrowserOrigin(preview))
  }finally{await bridge.close()}
  const store=createFilePairStore(join(dir,'pairs.json'))
  const challenge=await createPairingChallenge({loadCredential:async()=>'tarx_cli_'+'f'.repeat(64),install_id:'fixture_install',store,fetcher:async()=>new Response(JSON.stringify({ok:true,subject_id:'tvs_'+'a'.repeat(32)}))})
  assert.ok(challenge.ok);if(!challenge.ok)throw Error('fixture pairing')
  assert.equal(await approvePairingChallenge(challenge.challenge,store),true)
  const claimed=await claimPairing({challenge:challenge.challenge,origin:localhost,allowedOrigins:allowlist,store})
  assert.equal(claimed.ok,true)
  const replay=await claimPairing({challenge:challenge.challenge,origin:localhost,allowedOrigins:allowlist,store})
  assert.deepEqual(replay,{ok:false,error:'already_claimed'})
  const expiredChallenge=await createPairingChallenge({loadCredential:async()=>'tarx_cli_'+'f'.repeat(64),install_id:'fixture_install',store,fetcher:async()=>new Response(JSON.stringify({ok:true,subject_id:'tvs_'+'a'.repeat(32)})),now:Date.now()-180000})
  assert.ok(expiredChallenge.ok);if(!expiredChallenge.ok)throw Error('fixture pairing')
  assert.equal(await approvePairingChallenge(expiredChallenge.challenge,store,Date.now()-180000),true)
  const expired=await claimPairing({challenge:expiredChallenge.challenge,origin:localhost,allowedOrigins:allowlist,store})
  assert.deepEqual(expired,{ok:false,error:'expired'})
  const rejected=await claimPairing({challenge:challenge.challenge,origin:'https://evil.vercel.app',allowedOrigins:allowlist,store})
  assert.deepEqual(rejected,{ok:false,error:'untrusted_origin'})
  const listener=createPairedSessionListener({host:'127.0.0.1',port:0,allowedOrigins:allowlist,pairStore:store,ownerStore:createFileOwnerStore(join(dir,'owners.json')),eveClient:()=>({attach:()=>({async *stream(){}})}),readiness:async()=>({config_valid:true,worker_reachable:false,model_responsive:false,tools:[],healthy:false})})
  const {port}=await listener.listen()
  try{
   const foreign=await fetch('http://127.0.0.1:'+port+'/pairing/claim',{method:'POST',headers:{origin:'https://evil.vercel.app','content-type':'application/json'},body:JSON.stringify({challenge:challenge.challenge})})
   assert.equal(foreign.status,403)
   const cors=await fetch('http://127.0.0.1:'+port+'/readiness',{headers:{origin:preview}})
   assert.equal(cors.headers.get('access-control-allow-origin'),null)
   const prod=await fetch('http://127.0.0.1:'+port+'/readiness',{headers:{origin:'https://www.tarx.com'}})
   assert.equal(prod.headers.get('access-control-allow-origin'),'https://www.tarx.com')
   assert.equal(prod.headers.get('access-control-allow-credentials'),'true')
   const local=await fetch('http://127.0.0.1:'+port+'/readiness',{headers:{origin:localhost}})
   assert.equal(local.headers.get('access-control-allow-origin'),'http://localhost:3000')
   assert.equal(local.headers.get('access-control-allow-credentials'),'true')
  }finally{await listener.close()}
 })
})

test('runtime entry uses the shared allowlist and still rejects localhost when the flag is off',async()=>{
 await withEnv({TARX_DEV_ALLOW_ORIGINS:undefined,NODE_ENV:'test'},async()=>{
  const result=await runRuntimeEntry(['serve-browser','--port','0']);assert.ok('listener' in result&&result.listener)
  try{
   assert.equal((await fetch('http://127.0.0.1:'+result.address.port+'/bridge?origin='+encodeURIComponent(localhost))).status,403)
   assert.equal((await fetch('http://127.0.0.1:'+result.address.port+'/bridge?origin='+encodeURIComponent('https://www.tarx.com'))).status,200)
  }finally{await result.listener.close()}
 })
})
