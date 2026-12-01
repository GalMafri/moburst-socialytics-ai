const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const repo=path.resolve(process.env.QA_REPO || path.join(__dirname,'..'));
const ts=require(path.join(repo,'node_modules/typescript'));
const results=[];
const silent={log(){},error(){},warn(){}};
// Loads a TypeScript module from the repo into a sandbox. A relative import is
// resolved against the importing file and loaded from disk (once per call, so
// shared classes keep one identity), unless the test mocks it. Mocks are keyed
// by the specifier as the top-level file writes it, or by an https:// URL,
// and apply to every module the top-level file pulls in. Any other remote
// import, and any outbound fetch, fails the check.
const posix=path.posix;
const resolveFrom=(rel,name)=>name.startsWith('.')?posix.normalize(posix.join(posix.dirname(rel),name)):name;
function moduleFrom(rel,deps={},globals={},transform=x=>x){
 const mocks={};for(const [k,v] of Object.entries(deps))mocks[resolveFrom(rel,k)]=v;
 return loadModule(rel,mocks,globals,transform,new Map());
}
function loadModule(rel,mocks,globals,transform,cache){
 if(cache.has(rel))return cache.get(rel).exports;
 const source=transform(fs.readFileSync(path.join(repo,rel),'utf8'));
 const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const module={exports:{}};cache.set(rel,module);
 const context={exports:module.exports,module,console:silent,setTimeout,clearTimeout,DOMException,AbortSignal,AbortController,TextEncoder,TextDecoder,crypto:require('node:crypto').webcrypto,Response,Request,Headers,URL,URLSearchParams,Date,Error,Number,JSON,Set,Map,fetch:()=>{throw Error('Outbound network forbidden')},...globals,require:name=>{
  const key=resolveFrom(rel,name);
  if(key in mocks)return mocks[key];
  if(name.startsWith('.'))return loadModule(key,mocks,globals,x=>x,cache);
  throw Error('Unmocked dependency: '+name+' (imported by '+rel+')');
 }};
 vm.runInNewContext(js,context,{filename:rel});return module.exports;
}
async function check(id,kind,name,fn){try{const evidence=await fn();results.push({id,kind,name,result:'pass',evidence});}catch(e){results.push({id,kind,name,result:'FAIL',error:String(e),stack:e.stack});}}

async function competitiveWritebackQa({authorized=true,op='report',failedWindows=0,periodTotal=0,stale=false,missingSnapshot=false}={}){
 let handler;const state=database();state.tables.competitive_reports=[{id:'qa-report',client_id:'fixture-client',status:'running',created_at:new Date().toISOString()}];
 const attempt = state.tables.competitive_reports[0].created_at;
 state.tables.rivaliq_snapshots=missingSnapshot?[]:[{attempt_started_at:attempt,report_id:'qa-report',endpoint:'socialposts',fetched_at:new Date().toISOString(),payload:{failed_windows:failedWindows,expected_windows:5}}];
 moduleFrom('supabase/functions/update-competitive-report/index.ts',{'https://esm.sh/@supabase/supabase-js@2':{createClient:()=>state.db},'../_shared/auth/secretEquals.ts':{secretEquals:async()=>authorized}},{Deno:{env:{get:()=> 'fixture'},serve:f=>handler=f}});
 const report_data={aggregates:{companies:[{name:'Fixture',is_client:true,post_count:0,comparison_metrics:{posts:{current:periodTotal}}}]},ai_analysis:{executive_summary:'Unsupported absence claim',gaps_for_client:[{gap:'Missing content'}]}};
 const response=await handler(new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify(op==='snapshot'?{attempt_started_at:stale?'2000-01-01T00:00:00Z':attempt,op,landscape_id:'123',report_id:'qa-report',endpoint:'status',payload:{status:2}}:{attempt_started_at:stale?'2000-01-01T00:00:00Z':attempt,op,report_id:'qa-report',status:'complete',report_data,duration_minutes:1})}));
 return{status:response.status,body:await response.json(),state};
}

// The handler's own gates: staff, a complete request, the client's own profile
// and report, all before Sprout or scheduled_posts is touched. What happens
// once a post is sent (files, the draft, the row every screen reads, Sprout's
// refusals) is send.ts, run against Sprout's documented answers in
// supabase/tests/schedule-sprout-post/send.test.ts and store.test.ts.
async function scheduling({missing=false,denied=false,wrongProfile=false,wrongReport=false,restricted=false,assignmentError=false}={}){
 let handler;const calls=[];
 const query=table=>({select(){return this},eq(){return this},neq(){return this},async maybeSingle(){return{data:table==='sprout_profiles'?(wrongProfile?null:{id:'assigned-profile',network_type:'linkedin_company'}):table==='reports'?(wrongReport?null:{id:'fixture-report'}):null,error:assignmentError?{message:'fixture denied'}:null}},async single(){return{data:{sprout_customer_id:'fixture'}}},insert(){calls.push('record:'+table);return this},update(){calls.push('record:'+table);return this}});
 const deps={
  'https://deno.land/x/xhr@0.1.0/mod.ts':{},
  'https://deno.land/std@0.168.0/http/server.ts':{serve:f=>handler=f},
  'https://esm.sh/@supabase/supabase-js@2':{createClient:()=>({from:query})},
  '../_shared/auth/requireStaff.ts':{...moduleFrom('supabase/functions/_shared/auth/authz.ts'),staffGate:async()=>denied?new Response('{}',{status:401}):null,requireStaff:async()=>{if(restricted)throw new (deps['../_shared/auth/requireStaff.ts'].AuthzError)(403,'Client access denied');return{userId:'fixture-user'}}},
 };
 moduleFrom('supabase/functions/schedule-sprout-post/index.ts',deps,{Deno:{env:{get:()=> 'fixture'}},fetch:async(url)=>{calls.push('sprout:'+url);return new Response('{}',{status:500})}});
 const body=missing?{}:{client_id:'fixture-client',report_id:'fixture-report',sprout_profile_id:1,post_content:'Fixture copy',scheduled_time:'2030-09-21T15:00:00Z'};
 const r=await handler(new Request('https://fixture.invalid/schedule',{method:'POST',body:JSON.stringify(body)}));
 return{status:r.status,body:await r.json(),calls};
}

function gamma(input,analysis={content_calendar:[{posts:[{copy:'Fixture'}]}]}){
 const source=fs.readFileSync(path.join(repo,'n8n/code/social-summary.js'),'utf8');
 return vm.runInNewContext('(function(){'+source+'})()',{
  $input:{first:()=>({json:input})},$:(name)=>({first:()=>({json:name==='AI Synthesis Agent'?{output:analysis}:name==='Workflow Configuration'?{current_month_start:'2026-09-01',current_month_end:'2026-09-17'}:{}})}),console:silent
 })[0].json;
}
function aggregate(start,end,count){
 const source=fs.readFileSync(path.join(repo,'n8n/code/competitive-aggregate.js'),'utf8');
 const nodes={'Run Config':{range_start:start,range_end:end,client_name:'Fixture'},'Resolve Landscape':{focus_company_id:1},'Landscape Companies':{companies:[{id:1,name:'Fixture'}]}};
 nodes['Merge Owned Posts']={socialPosts:Array.from({length:count},(_,i)=>({companyId:1,channel:'instagram',message:'Fixture '+i,publishedAt:start+'T12:00:00Z'}))};
 return vm.runInNewContext('(function(){'+source+'})()', {...moduleFrom('supabase/functions/_shared/competitive/reportMetrics.ts'),...moduleFrom('supabase/functions/_shared/competitive/postSample.ts',{'./reportMetrics.ts':moduleFrom('supabase/functions/_shared/competitive/reportMetrics.ts')}),$:name=>({first:()=>({json:nodes[name]||{}})}),console:silent})[0].json;
}

function database(){
 const client={id:'fixture-client',name:'Fixture',primary_platforms:['instagram'],archived_at:null};
 const old={id:'old-complete',client_id:client.id,status:'complete',created_at:'2026-08-07T07:00:00Z',report_data:{ai_analysis:{executive_summary:'Prior cycle'},aggregates:{companies:[]}}};
 const competitors=[1,2,3].map(i=>({id:'fixture-competitor-'+i,set_id:'fixture-set',client_id:client.id,name:'Fixture competitor '+i,is_selected:true,selected_rank:i}));
 const competitor_handles=competitors.map((c,i)=>({id:'fixture-handle-'+i,competitor_id:c.id,client_id:client.id,platform:'instagram',handle:'fixture'+i,source:'auto',detection_confidence:.9,is_active:true}));
 const tables={reports:[],competitive_reports:[old],app_settings:[{key:'n8n_webhook_url',value:'https://fixture.invalid/social'},{key:'competitive_n8n_webhook_url',value:'https://fixture.invalid/competitive'}],clients:[client],competitor_sets:[{id:'fixture-set',client_id:client.id,status:'confirmed',confirmed_at:'2026-01-01',clients:client}],rivaliq_snapshots:[],scheduled_jobs:[],social_profiles:[{client_id:client.id,competitor_id:null,confirmed:true,last_read_status:'done',active:true}],sprout_profiles:[],competitive_insight_feedback:[],competitors,competitor_handles};
 const operations=[];
 const rpcs={client_strategy_only:()=>false};
 const db={async rpc(name,args){operations.push({rpc:name,args});if(name in rpcs)return{data:rpcs[name](args),error:null};throw Error('Unmocked RPC '+name)},from(table){const filters=[];let mode='select',payload,one=false,limit=Infinity,sort;const q={
  select(){return q},throwOnError(){return q},is(k,v){filters.push(r=>v===null?r[k]==null:r[k]===v);return q},eq(k,v){filters.push(r=>field(r,k)===v);return q},gt(k,v){filters.push(r=>r[k]>v);return q},neq(k,v){filters.push(r=>r[k]!==v);return q},in(k,vs){filters.push(r=>vs.includes(r[k]));return q},lt(k,v){filters.push(r=>r[k]<v);return q},lte(k,v){filters.push(r=>r[k]<=v);return q},gte(k,v){filters.push(r=>r[k]>=v);return q},order(k,opt){sort={k,desc:opt?.ascending===false};return q},limit(v){limit=v;return q},insert(v){mode='insert';payload=v;return q},update(v){mode='update';payload=v;return q},single(){one=true;return q},maybeSingle(){one=true;return q},
  then(resolve,reject){try{
   const data=tables[table]||[];let rows=data.filter(r=>filters.every(fn=>fn(r)));
   if(mode==='insert'){const row={id:'new-'+table+'-'+data.length,created_at:new Date().toISOString(),...payload};data.push(row);rows=[row];operations.push({table,mode,id:row.id});}
   if(mode==='update'){rows.forEach(r=>Object.assign(r,payload));operations.push({table,mode,payload});}
   if(sort)rows.sort((a,b)=>(a[sort.k]<b[sort.k]?-1:a[sort.k]>b[sort.k]?1:0)*(sort.desc?-1:1));rows=rows.slice(0,limit);
   return Promise.resolve({data:one?(rows[0]||null):rows,error:null}).then(resolve,reject);
  }catch(e){return Promise.reject(e).then(resolve,reject)}}};return q}};
 return{db,tables,operations,rpcs};
}
// A column, or a JSON field written as PostgREST does (payload->>run).
const field=(row,k)=>{const [col,key]=k.split('->>');return key===undefined?row[col]:row[col]?.[key]==null?undefined:String(row[col][key]);};
function payloadModule(){return moduleFrom('supabase/functions/_shared/reports/payloads.ts',{'../sprout/customer.ts':{defaultSproutCustomerId:()=> 'fixture'},'../competitive/reportMetrics.ts':moduleFrom('supabase/functions/_shared/competitive/reportMetrics.ts')});}
function actualStaffGuard({staff=true,valid=true,canWrite=true,roleError=false}={}){
 const authz=moduleFrom('supabase/functions/_shared/auth/authz.ts');
 const caller={auth:{getUser:async()=>({data:{user:valid?{id:'fixture-user'}:null},error:null})},rpc:async(name)=>({data:name==='is_moburst_staff'?staff:canWrite,error:roleError?{message:'Fixture role lookup failed'}:null})};
 return moduleFrom('supabase/functions/_shared/auth/requireStaff.ts',{'https://esm.sh/@supabase/supabase-js@2':{createClient:()=>caller},'./authz.ts':authz},{Deno:{env:{get:()=> 'fixture'}}});
}
// run-report no longer sends a workflow request: it queues a manual dispatch
// job, and the scheduled-jobs worker makes the report, sends the request with
// the workflow secret and runs it again when it does not finish (Vitest:
// supabase/tests/run-scheduled-jobs/dispatch.test.ts). The only outbound call
// run-report may make is the best-effort kick that wakes the worker.
async function runManual(kick='accept', options={}){
 const state=options.state || database();let handler;const calls=[];
 class AuthzError extends Error{constructor(status,message){super(message);this.status=status;}}
 moduleFrom('supabase/functions/run-report/index.ts',{'https://esm.sh/@supabase/supabase-js@2':{createClient:()=>state.db},'../_shared/auth/requireStaff.ts':{AuthzError,requireStaff:async()=>({userId:'fixture-user'})}},{Deno:{env:{get:n=>n==='SOCIALYTICS_N8N_SECRET'&&options.missingSecret?undefined:'fixture'},serve:f=>handler=f},fetch:async(url,opts)=>{calls.push({url,headers:opts.headers});if(kick==='throw')throw new Error('Fixture network failure');return new Response('{}',{status:kick==='reject'?503:200})}});
 const response=await handler(new Request('https://fixture.invalid/run',{method:'POST',body:JSON.stringify(options.body || {client_id:'fixture-client',kind:'social',date_range_start:'2026-09-01',date_range_end:'2026-09-15'})}));
 const body=await response.json();await new Promise(r=>setTimeout(r,0));
 return{state,calls,status:response.status,body,jobs:state.tables.scheduled_jobs};
}
// The last 30 complete UTC days, a period every competitive run accepts.
function lastDays(){const end=new Date(Date.now()-86400000);const start=new Date(end.getTime()-29*86400000);return{date_range_start:start.toISOString().slice(0,10),date_range_end:end.toISOString().slice(0,10)};}

async function runCallback(state,kind,status,reportId,{authorized=true,resume=true}={}){
 let handler;const requests=[];
 const attempt = state.tables.competitive_reports.find(r=>r.id===reportId)?.created_at;
 if(kind==='competitive') state.tables.rivaliq_snapshots.push({report_id:reportId,attempt_started_at:attempt,endpoint:'socialposts',fetched_at:new Date().toISOString(),payload:{expected_windows:5,failed_windows:0}});
 moduleFrom('supabase/functions/update-'+(kind==='competitive'?'competitive-':'')+'report/index.ts',{'https://esm.sh/@supabase/supabase-js@2':{createClient:()=>state.db},'../_shared/auth/secretEquals.ts':{secretEquals:async()=>authorized}},{Deno:{env:{get:()=> 'https://fixture.invalid'},serve:f=>handler=f},fetch:async(url,opts)=>{requests.push({url,body:JSON.parse(opts.body)});throw Error('Unexpected outbound call');}});
 const response=await handler(new Request('https://fixture.invalid/callback',{method:'POST',body:JSON.stringify({op:'report',report_id:reportId,attempt_started_at:attempt,status,report_data:{ai_analysis:{executive_summary:'Completed fixture'}}})}));
 return{status:response.status,body:await response.json(),requests};
}
async function detectHandlesQa({html='',existing=[],readError=false,fetchMode='ok',writeError=false}={}) {
 // writes: competitor_handles only; costs: the cost rows the paying desk records for each Firecrawl read.
 let handler;const writes=[],requests=[],costs=[];
 const db={from(table){const q={select(){return q},update(){return q},eq(){return q},in(){return q},async upsert(value){if(table!=='competitor_handles'){costs.push(value);return{error:null}}writes.push(value);return{error:writeError?{message:'fixture save failed'}:null}},then(resolve,reject){return Promise.resolve(table==='competitors'?{data:[{id:'rival',client_id:'client',name:'Acme',website_url:'https://acme.example'}],error:null}:{data:existing,error:readError?{message:'fixture read error'}:null}).then(resolve,reject)}};return q}};
 moduleFrom('supabase/functions/detect-competitor-handles/index.ts',{
  'https://esm.sh/@supabase/supabase-js@2':{createClient:()=>db},
  '../_shared/auth/requireStaff.ts':{AuthzError:class extends Error{},requireStaff:async()=>({asCaller:{rpc:async()=>({data:true,error:null})}})},
  '../_shared/competitive/extractSocialHandles.ts':moduleFrom('supabase/functions/_shared/competitive/extractSocialHandles.ts'),
 },{Deno:{env:{get:()=> 'fixture'},serve:f=>handler=f},AbortSignal,fetch:async(url,opts)=>{requests.push(url);assert.ok(opts.signal,'Every website request has a deadline');if(fetchMode==='failed')return new Response('',{status:403});if(fetchMode==='partial'&&url.includes('firecrawl'))return new Response('',{status:503});if(url.includes('/search'))return new Response(JSON.stringify({data:[{url:'https://instagram.com/popular/'},{url:'https://tiktok.com/@unrelated'}]}));if(url.includes('firecrawl'))return new Response(JSON.stringify({data:{rawHtml:'',links:[]}}));return new Response(html);}});
 const r=await handler(new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify({competitor_id:'rival',refresh:true})}));return{status:r.status,body:await r.json(),writes,requests,costs};
}

async function identifySitesQa(validCount) {
 let handler;const writes=[];
 const proposed=Array.from({length:4},(_,i)=>({name:'Company '+i,website_url:'https://site'+i+'.example',rationale:'Fixture',similarity_score:.8}));
 const db={from(table){let payload;const q={select(){return q},eq(){return q},insert(v){payload=v;writes.push({table,payload:v});return q},async maybeSingle(){return{data:{id:'client',name:'Client'},error:null}},async single(){return{data:{id:'set'},error:null}},then(resolve,reject){return Promise.resolve({data:payload,error:null}).then(resolve,reject)}};return q}};
 moduleFrom('supabase/functions/identify-competitors/index.ts',{
  'https://esm.sh/@supabase/supabase-js@2':{createClient:()=>db},
  '../_shared/auth/requireStaff.ts':{AuthzError:class extends Error{},requireStaff:async()=>({})},
  '../_shared/anthropic.ts':{anthropicMessages:async()=>({text:JSON.stringify({competitors:proposed}),stopReason:'end_turn'})},
  '../_shared/competitive/validateCompetitorWebsites.ts':moduleFrom('supabase/functions/_shared/competitive/validateCompetitorWebsites.ts',{}, {AbortSignal,fetch:async(url)=>{if(Number(url.match(/site(\d+)/)[1])>=validCount)throw new TypeError('DNS');return new Response('<html><title>Company</title><body>'+('Company information '.repeat(20))+'</body></html>')}}),
 },{Deno:{env:{get:()=> 'fixture'},serve:f=>handler=f},AbortSignal});
 const response=await handler(new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify({client_id:'client'})}));
 return{status:response.status,body:await response.json(),writes};
}

// Confirming a set needs exactly three competitors ranked 1, 2 and 3 and no
// social handles: the competitive report reads the profiles itself
// (_shared/competitive/confirmSet.ts).
async function confirmCompetitorsQa({selected=[1,2,3].map(i=>({id:'competitor-'+i,name:'Competitor '+i,selected_rank:i,set_id:'set'})),selectionError=false,setStatus='draft',canWrite=true}={}) {
 let handler,updated=false;
 const db={from(table){let mode='select';const q={
  select(){return q},eq(){return q},order(){return q},maybeSingle(){return q},update(){mode='update';return q},
  then(resolve,reject){let response;
   if(table==='competitor_sets'&&mode==='select')response={data:{id:'set',client_id:'client',status:setStatus},error:null};
   else if(table==='competitors')response=selectionError?{data:null,error:{message:'fixture selection read failed'}}:{data:selected,error:null};
   else if(table==='competitor_sets'&&mode==='update'){updated=true;response={data:[{id:'set'}],error:null};}
   else response={data:null,error:null};
   return Promise.resolve(response).then(resolve,reject);
  }};return q}};
 class AuthzError extends Error {}
 moduleFrom('supabase/functions/confirm-competitor-set/index.ts',{
  'https://esm.sh/@supabase/supabase-js@2':{createClient:()=>db},
  '../_shared/auth/requireStaff.ts':{AuthzError,requireStaff:async()=>({userId:'staff',asCaller:{rpc:async()=>({data:canWrite,error:null})}})},
 },{Deno:{env:{get:()=> 'fixture'},serve:f=>handler=f}});
 const response=await handler(new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify({set_id:'set'})}));
 return{status:response.status,body:await response.json(),updated};
}

(async()=>{
 for(const [name,options,header,expected] of [['client rejected',{staff:false},'Bearer fixture',403],['staff allowed',{},'Bearer fixture',null],['expired session rejected',{valid:false},'Bearer fixture',401],['missing session rejected',{},null,401],['role error fails closed',{roleError:true},'Bearer fixture',500]])await check('QA-13','control','actual staff guard: '+name,async()=>{const g=actualStaffGuard(options);const response=await g.staffGate(new Request('https://fixture.invalid',{headers:header?{Authorization:header}:{}}),{});assert.equal(response?.status??null,expected);});
 for(const options of [{wrongProfile:true},{wrongReport:true},{restricted:true},{assignmentError:true}])await check('QA-PUBLISH-SCOPE','regression','reject before provider side effects '+JSON.stringify(options),async()=>{const r=await scheduling(options);assert.equal(r.status,options.assignmentError?500:403);assert.deepEqual(r.calls,[]);});
 for(const options of [{missing:true},{denied:true}])await check('QA-01','regression','publishing refused before Sprout or the record is touched '+JSON.stringify(options),async()=>{const r=await scheduling(options);assert.equal(r.status,options.denied?401:400);assert.deepEqual(r.calls,[]);});
 for(const status of ['pending','failed','completed'])await check('QA-07','regression',status+' never fabricates a presentation URL',()=>{const r=gamma({status,generationId:'fixture-job'});assert.equal(r.gamma_url,null);assert.equal(r.gamma_status,'failed');assert.equal(r.status,'success');assert.equal(r.warnings.length,1);});
 await check('QA-07','control','completed uses real document URL',()=>{const r=gamma({status:'completed',gammaUrl:'https://gamma.app/docs/fixture-document'});assert.equal(r.gamma_url,'https://gamma.app/docs/fixture-document');assert.equal(r.gamma_status,'success');assert.equal(r.warnings.length,0);});
 await check('QA-07','control','missing analysis is a report failure',()=>assert.equal(gamma({status:'failed'},{}).status,'failed'));
 await check('QA-07','regression','timeout retains usable analysis with warning',()=>{const r=gamma({status:'pending',_gamma_timeout:true});assert.equal(r.status,'success');assert.equal(r.gamma_status,'timed_out');assert.match(r.warnings[0],/timed out/);});
 for(const [start,end,count,days,cadence] of [['2026-09-09','2026-09-15',16,7,16],['2024-02-01','2024-02-29',29,29,7],['2026-09-09','2026-09-09',7,1,49],['2026-09-09','2026-09-15',0,7,0]])await check('QA-08','regression','inclusive cadence '+start+' '+end,()=>{const r=aggregate(start,end,count);assert.equal(r.period.days,days);assert.equal(r.companies[0].cadence_per_week,cadence);});
 await check('QA-10','control','explicit dependency cannot use another client report',async()=>{const state=database();state.tables.competitive_reports[0].client_id='other';await assert.rejects(()=>payloadModule().buildSocialPayload({supabase:state.db,client:state.tables.clients[0],reportId:'fixture',range:{},competitiveReportId:'old-complete'}),/required competitive/);});
 await check('QA-04','regression','a manual run is queued for the worker and sends no workflow request itself',async()=>{const r=await runManual();assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.queued,true);assert.equal(r.jobs.length,1);assert.equal(r.jobs[0].kind,'dispatch');assert.deepEqual([r.jobs[0].payload.run,r.jobs[0].payload.kind],['manual','social']);assert.equal(JSON.stringify(r.jobs[0].payload.range),JSON.stringify({start:'2026-09-01',end:'2026-09-15'}));assert.equal(r.state.tables.reports.length,0);assert.deepEqual(r.calls.map(c=>c.url),['fixture/functions/v1/run-scheduled-jobs']);assert.equal(r.calls[0].headers['X-Socialytics-Secret'],'fixture');});
 await check('QA-04','regression','without the workflow secret the run is queued and no unauthenticated worker call is made',async()=>{const r=await runManual('accept',{missingSecret:true});assert.equal(r.status,200);assert.equal(r.jobs.length,1);assert.equal(r.calls.length,0);});
 for(const kick of ['throw','reject'])await check('QA-11','regression','a failed worker call ('+kick+') never fails the request or leaves a report row',async()=>{const r=await runManual(kick);assert.equal(r.calls.length,1);assert.equal(r.status,200);assert.equal(r.body.queued,true);assert.equal(r.jobs.length,1);assert.equal(r.state.tables.reports.length,0);});
 await check('QA-11','regression','a second request while one is open answers with the open one and queues nothing',async()=>{const state=database();const first=await runManual('accept',{state});state.tables.scheduled_jobs[0].status='queued';state.tables.scheduled_jobs[0].schedule_id=null;const again=await runManual('accept',{state});assert.equal(again.status,200);assert.equal(again.body.resumed,true);assert.equal(again.body.job_id,first.body.job_id);assert.equal(state.tables.scheduled_jobs.length,1);});

 await check('QA-10','regression','completed competitive callback leaves the held social report to the scheduled-jobs worker',async()=>{const state=database();state.tables.competitive_reports.push({id:'comp-new',client_id:'fixture-client',status:'running',set_id:'fixture-set',created_at:new Date().toISOString()});const callback=await runCallback(state,'competitive','complete','comp-new');assert.equal(callback.status,200);assert.equal(callback.body.warning,undefined);assert.equal(callback.requests.length,0);assert.equal(state.operations.filter(o=>o.rpc).length,0);assert.equal(state.tables.competitive_reports.at(-1).status,'complete');});
 await check('QA-11','regression','social failure callback closes running row',async()=>{const state=database();state.tables.reports.push({id:'fixture',status:'running'});const callback=await runCallback(state,'social','failed','fixture');assert.equal(callback.status,200);assert.equal(state.tables.reports[0].status,'failed');});
 await check('QA-11','regression','late social failure cannot erase a completed report',async()=>{const state=database();state.tables.reports.push({id:'fixture',status:'completed',report_data:{keep:'original'}});const callback=await runCallback(state,'social','failed','fixture');assert.equal(callback.status,200);assert.equal(state.tables.reports[0].status,'completed');assert.equal(state.tables.reports[0].report_data.keep,'original');});
 await check('QA-11','control','unauthorized callback cannot change report',async()=>{const state=database();state.tables.reports.push({id:'fixture',status:'running'});const callback=await runCallback(state,'social','failed','fixture',{authorized:false});assert.equal(callback.status,401);assert.equal(state.tables.reports[0].status,'running');});
 for (const kind of ['social','competitive']) {
  const table=kind==='social'?'reports':'competitive_reports';
  for (const age of [10,45,89]) await check('QA-90','regression',kind+' retry of a report running for '+age+' minutes answers that run and queues nothing',async()=>{
    const state=database(); state.tables[table].push({id:'retry-fixture',client_id:'fixture-client',status:'running',created_at:new Date(Date.now()-age*60000).toISOString(),...(kind==='competitive'?lastDays():{date_range_start:'2026-09-01',date_range_end:'2026-09-15'})});
    const r=await runManual('accept',{state,body:{report_id:'retry-fixture'}});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.report_id,'retry-fixture');assert.equal(r.body.resumed,true);assert.equal(r.jobs.length,0);assert.equal(r.calls.length,0);assert.equal(state.tables[table].at(-1).status,'running');
  });
  await check('QA-90','regression',kind+' fresh start resumes active run without queuing',async()=>{
    const state=database();state.tables[table].push({id:'active-fixture',client_id:'fixture-client',status:'running',created_at:new Date().toISOString()});
    const r=await runManual('accept',{state,body:{client_id:'fixture-client',kind,...(kind==='competitive'?lastDays():{})}});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.report_id,'active-fixture');assert.equal(r.body.resumed,true);assert.equal(r.jobs.length,0);
  });
  await check('QA-90','control',kind+' retry of a report running past 90 minutes is queued again for its period',async()=>{
    const range=kind==='competitive'?lastDays():{date_range_start:'2026-09-01',date_range_end:'2026-09-15'};
    const state=database();state.tables[table].push({id:'old-fixture',client_id:'fixture-client',status:'running',created_at:new Date(Date.now()-91*60000).toISOString(),...range});
    const r=await runManual('accept',{state,body:{report_id:'old-fixture'}});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.jobs.length,1);assert.equal(r.jobs[0].payload.kind,kind);assert.equal(JSON.stringify(r.jobs[0].payload.range),JSON.stringify({start:range.date_range_start,end:range.date_range_end}));
  });
 }
 await check('QA-90','control','a failed social report is queued again for its period',async()=>{
  const state=database();state.tables.reports.push({id:'failed-fixture',client_id:'fixture-client',status:'failed',created_at:new Date(Date.now()-5*60000).toISOString(),date_range_start:'2026-09-01',date_range_end:'2026-09-15'});
  const r=await runManual('accept',{state,body:{report_id:'failed-fixture'}});assert.equal(r.status,200);assert.equal(r.jobs.length,1);assert.equal(r.jobs[0].payload.kind,'social');
 });
 await check('QA-HANDLES','regression','identification preserves existing drafts when fewer than three sites are reachable',async()=>{const r=await identifySitesQa(2);assert.equal(r.status,422);assert.equal(r.writes.length,0,JSON.stringify(r.writes));assert.equal(r.body.rejected.length,2);});
 await check('QA-HANDLES','control','identification saves reachable candidates and excludes failed AI domains',async()=>{const r=await identifySitesQa(3);assert.equal(r.status,200);assert.equal(r.writes.find(w=>w.table==='competitors').payload.length,3);assert.equal(r.body.rejected.length,1);});
 for (const op of ['report','snapshot']) await check('QA-ATTEMPT','regression','old '+op+' callback cannot overwrite a retry',async()=>{const r=await competitiveWritebackQa({op,stale:true});assert.equal(r.status,200);assert.equal(r.body.skipped,'superseded report attempt');assert.equal(r.state.operations.length,0);});
 await check('QA-ATTEMPT','regression','completion requires source coverage from this attempt',async()=>{const r=await competitiveWritebackQa({missingSnapshot:true});assert.equal(r.status,409);assert.equal(r.state.operations.length,0);});
 await check('QA-EVIDENCE','regression','report callback withholds unsupported absence claims while preserving provider measurements',async()=>{const r=await competitiveWritebackQa();assert.equal(r.status,200);const rd=r.state.tables.competitive_reports[0].report_data;assert.equal(rd.ai_analysis.gaps_for_client.length,0);assert.equal(rd.aggregates.companies[0].comparison_metrics.posts.current,0);assert.doesNotMatch(rd.schema_note,/does not establish/);});
 await check('QA-EVIDENCE','regression','partial windows are held instead of released as complete',async()=>{const r=await competitiveWritebackQa({failedWindows:1});const rd=r.state.tables.competitive_reports[0].report_data;assert.match(rd.schema_note,/1 of 5/);assert.equal(r.state.tables.competitive_reports[0].status,'failed');assert.equal(rd.quality_check.state,'needs_review');assert.doesNotMatch(rd.schema_note,/does not establish/);assert.equal(rd.ai_analysis.gaps_for_client.length,0);});
 await check('QA-EVIDENCE','regression','mismatched post totals cannot be released or linked to a presentation',async()=>{const r=await competitiveWritebackQa({periodTotal:5});const row=r.state.tables.competitive_reports[0];assert.equal(row.status,'failed');assert.equal(row.gamma_url,null);assert.equal(row.report_data.quality_check.state,'needs_review');});
 await check('QA-EVIDENCE','control','callback secret rejection and raw snapshot storage remain intact',async()=>{const denied=await competitiveWritebackQa({authorized:false});assert.equal(denied.status,401);assert.equal(denied.state.operations.length,0);const snap=await competitiveWritebackQa({op:'snapshot'});assert.equal(snap.status,200);assert.deepEqual(snap.state.tables.rivaliq_snapshots.at(-1).payload,{status:2});});
 await check('QA-HANDLES','regression','failed website lookup is not reported as a completed empty search',async()=>{const r=await detectHandlesQa({fetchMode:'failed'});assert.equal(r.body.results[0].status,'failed');assert.match(r.body.results[0].warnings.join(' '),/403/);assert.equal(r.writes.length,0,JSON.stringify(r.writes));});
 await check('QA-HANDLES','regression','rendered lookup failure is disclosed as partial when direct pages worked',async()=>{const r=await detectHandlesQa({fetchMode:'partial'});assert.equal(r.body.results[0].status,'partial');assert.match(r.body.results[0].warnings.join(' '),/503/);});
 await check('QA-HANDLES','control','completed empty lookup is distinguished from provider failure',async()=>{const r=await detectHandlesQa();assert.equal(r.body.results[0].status,'not_found');assert.equal(r.body.results[0].warnings.length,0);});
 await check('QA-HANDLES','regression','save failure returns write errors instead of a false found result',async()=>{const r=await detectHandlesQa({html:'<footer><a href="https://instagram.com/acme">Acme</a></footer>',writeError:true});assert.equal(r.body.results[0].detected.length,0);assert.equal(r.body.write_errors.length,1);});
 await check('QA-HANDLES','regression','empty company site cannot adopt unrelated search profiles',async()=>{const r=await detectHandlesQa();assert.equal(r.status,200);assert.equal(r.writes.length,0,JSON.stringify(r.writes));assert.equal(r.requests.some(url=>url.includes('/search')),true);});
 for(const source of ['manual','rivaliq','rejected']) await check('QA-HANDLES','regression','refresh preserves '+source+' decisions',async()=>{const r=await detectHandlesQa({html:'<footer><a href="https://instagram.com/acme">Acme</a></footer>',existing:[{competitor_id:'rival',platform:'instagram',source}]});assert.equal(r.status,200);assert.equal(r.writes.length,0,JSON.stringify(r.writes));});
 await check('QA-HANDLES','regression','failed protection lookup aborts before overwriting handles',async()=>{const r=await detectHandlesQa({html:'https://instagram.com/acme',readError:true});assert.equal(r.status,500);assert.equal(r.writes.length,0,JSON.stringify(r.writes));assert.equal(r.requests.length,0);});
 await check('QA-HANDLES','control','company site profile still saves after discovery-page rejection',async()=>{const r=await detectHandlesQa({html:'<footer><a href="https://instagram.com/popular/">Popular</a><a href="https://instagram.com/acme/">Acme</a></footer>'});assert.equal(r.status,200);assert.equal(r.writes.length,1,JSON.stringify(r.writes));assert.equal(r.writes[0].handle,'acme');});
 for(const [name,selected] of [['two selected',[1,2].map(i=>({id:'competitor-'+i,name:'Competitor '+i,selected_rank:i}))],['ranks 1, 2 and 4',[1,2,4].map(i=>({id:'competitor-'+i,name:'Competitor '+i,selected_rank:i}))]]) await check('QA-HANDLES','regression','confirmation refuses a selection that is not three competitors ranked 1, 2 and 3 ('+name+')',async()=>{const r=await confirmCompetitorsQa({selected});assert.equal(r.status,422);assert.equal(r.updated,false);});
 await check('QA-HANDLES','control','confirmation accepts three competitors ranked 1, 2 and 3',async()=>{const r=await confirmCompetitorsQa();assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.updated,true);});
 await check('QA-HANDLES','regression','confirmation fails closed when the selection cannot be read',async()=>{const r=await confirmCompetitorsQa({selectionError:true});assert.equal(r.status,500);assert.equal(r.updated,false);});
 await check('QA-HANDLES','regression','a set that is no longer a draft is not confirmed again',async()=>{const r=await confirmCompetitorsQa({setStatus:'confirmed'});assert.equal(r.status,409);assert.equal(r.updated,false);});
 await check('QA-HANDLES','regression','staff without access to the client cannot confirm its set',async()=>{const r=await confirmCompetitorsQa({canWrite:false});assert.equal(r.status,403);assert.equal(r.updated,false);});
 await check('QA-READS','regression','a competitive run before the client profiles are read is queued as a waiting run',async()=>{const state=database();state.tables.social_profiles[0].last_read_status=null;const before=state.tables.competitive_reports.length;const r=await runManual('accept',{state,body:{client_id:'fixture-client',kind:'competitive',...lastDays()}});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.waiting_for,'profile_reads');assert.equal(r.jobs.length,1);assert.equal(state.tables.competitive_reports.length,before);});
 await check('QA-READS','control','a client with no confirmed competitors cannot start a competitive run',async()=>{const state=database();state.tables.competitor_sets[0].status='draft';const r=await runManual('accept',{state,body:{client_id:'fixture-client',kind:'competitive',...lastDays()}});assert.equal(r.status,422);assert.match(r.body.error,/no confirmed competitors/);assert.equal(r.jobs.length,0);assert.equal(r.calls.length,0);});
 await check('QA-STRATEGY','regression','a strategy-only client monthly report is refused before anything is queued',async()=>{const state=database();state.rpcs.client_strategy_only=()=>true;const r=await runManual('accept',{state});assert.equal(r.status,422);assert.match(r.body.error,/no social accounts connected/);assert.equal(r.jobs.length,0);assert.equal(r.calls.length,0);});
 for (const [start,end] of [['2026-08-31','2026-08-01'],['2026-02-30','2026-03-02'],['2026-01-01','2099-01-01'],['2024-01-01','2026-01-01'],['2026-01-01','']]) await check('QA-DATE','regression','reject invalid competitive dates '+start+' / '+end,async()=>{
  const r=await runManual('accept',{body:{client_id:'fixture-client',kind:'competitive',date_range_start:start,date_range_end:end}});assert.equal(r.status,400);assert.equal(r.calls.length,0);assert.equal(r.jobs.length,0);assert.equal(r.state.operations.filter(x=>x.mode==='insert').length,0);
 });
 const report={checks:results.length,passed:results.filter(x=>x.result==='pass').length,failed:results.filter(x=>x.result==='FAIL')};
 console.log(JSON.stringify(report,null,2));if(report.failed.length)process.exitCode=1;
})();
