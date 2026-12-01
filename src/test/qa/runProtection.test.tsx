import React from 'react';
import { afterEach,beforeEach,describe,it,expect,vi } from 'vitest';
import { render,screen,act,cleanup,fireEvent } from '@testing-library/react';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter,Routes,Route } from 'react-router-dom';
import RunAnalysis from '@/pages/RunAnalysis';
import CompetitiveRun from '@/pages/CompetitiveRun';

// A person's report run (self-serve design, rule 7, 19 Oct 2026): asking
// queues a manual dispatch through run-report, the scheduled path makes the
// report and runs it again quietly, and the page shows the run from the
// request until the report exists. It never shows a failure or a retry.

type Request = { job_id: string; status: string; requested_at: string; range_start: string; range_end: string; report_id: string | null; open: boolean; runs: number; next_at: string };
const f=vi.hoisted(()=>({running:false,started:'',request:null as null | Request,invokes:vi.fn(),profiles:'ready',setsError:false,zone:'UTC',past:[] as Array<Record<string,unknown>>}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({canRunAnalysis:true})}));
vi.mock('@/hooks/useRealtimeReport',()=>({useRealtimeReports:()=>{}}));
vi.mock('@/lib/telemetry',()=>({track:vi.fn()}));
vi.mock('@/components/layout/AppLayout',()=>({AppLayout:({children}:any)=><main>{children}</main>}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{
 functions:{invoke:f.invokes},
 rpc:async()=>({data:f.request?[f.request]:[],error:null}),
 from:(table:string)=>{
 const filters:any={};let one=false;
 const q:any={select:()=>q,eq(k:string,v:any){filters[k]=v;return q},gt:()=>q,in:()=>q,order:()=>q,limit:()=>q,maybeSingle(){one=true;return q},then(resolve:any){
  const report={id:'existing',status:'running',created_at:f.started,date_range_start:'2026-09-01',date_range_end:'2026-09-17'};
  let data:any=table==='clients'?{id:'client',name:'Fixture',social_keywords:['test'],timezone:f.zone}
   :table==='competitor_sets'?[{id:'set',status:'confirmed',created_at:'2026-09-01',confirmed_at:'2026-09-01',confirmed_by:null,rivaliq_landscape_id:'612909',tracked_since:'2026-09-02T00:00:00Z'}]
   :table==='sprout_profiles'?[{id:'profile'}]
   // The confirmed set's profiles, read by Socialytics (every set since 1 Dec 2026).
   :table==='social_profiles'?[{client_id:'client',competitor_id:null,platform:'instagram',handle:'fixture',active:true,confirmed:true,last_read_at:'2026-09-16T06:00:00Z',last_read_status:'done'},{client_id:'client',competitor_id:'0',platform:'instagram',handle:'one',active:true,confirmed:true,last_read_at:'2026-09-16T06:00:00Z',last_read_status:'done'}]
   :table==='competitors'?['One','Two','Three'].map((name,i)=>({id:String(i),name,selected_rank:i+1,competitor_handles:f.profiles==='missing'&&i===0?[]:[{is_active:true,source:f.profiles==='weak'&&i===0?'auto':'rivaliq',detection_confidence:0.4}]}))
   :table==='reports'&&!one?f.past
   :one?(filters.status==='running'?(f.running?report:null):null):[];
  return Promise.resolve({data,error:(f.setsError&&table==='competitor_sets')?new Error('offline'):null}).then(resolve);
 }};return q;
}}}));
const clients:QueryClient[]=[];
function mount(kind:string){const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});clients.push(client);return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/client']}><Routes><Route path='/:id' element={kind==='social'?<RunAnalysis/>:<CompetitiveRun/>}/></Routes></MemoryRouter></QueryClientProvider>);}
async function tick(ms=20){await act(async()=>{await vi.advanceTimersByTimeAsync(ms)});}
const request=(over:Partial<Request>={}):Request=>({job_id:'job',status:'queued',requested_at:new Date().toISOString(),range_start:'2026-09-01',range_end:'2026-09-17',report_id:null,open:true,runs:0,next_at:new Date().toISOString(),...over});
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-09-17T12:00:00Z'));f.started=new Date().toISOString();f.running=false;f.request=null;f.profiles='ready';f.setsError=false;f.zone='UTC';f.past=[];f.invokes.mockReset();});
afterEach(()=>{cleanup();clients.splice(0).forEach(c=>c.clear());vi.useRealTimers();});

for(const kind of ['social','competitive']) describe(kind+' run screen',()=>{
 const noun=kind==='social'?'Analysis':'Competitive analysis';
 it('shows the run from the request until its report exists, and never a retry',async()=>{
  f.request=request();mount(kind);await tick();await tick();
  expect(screen.getByText(`Starting the ${noun.toLowerCase()}`)).toBeInTheDocument();
  f.running=true;f.request=request({report_id:'existing'});await tick(8000);
  expect(screen.getByText(`${noun} in progress`)).toBeInTheDocument();
  await tick(95*60000);
  expect(screen.queryByRole('button',{name:/run now|retry/i})).toBeNull();expect(screen.queryByText(/failed|did not finish|taking longer/i)).toBeNull();expect(f.invokes).not.toHaveBeenCalled();
 });
 it('resumes a running report after a refresh',async()=>{
  f.running=true;const first=mount(kind);await tick();await tick(16*60000);first.unmount();mount(kind);await tick();
  expect(screen.getByText('Elapsed: 16 minutes. This page updates when the report is ready.')).toBeInTheDocument();
 });
 it('says when a run that did not finish runs again on its own',async()=>{
  f.request=request({runs:1,next_at:new Date(Date.now()+30*60000).toISOString()});mount(kind);await tick();await tick();
  expect(screen.getByText(`${noun} runs again on its own`)).toBeInTheDocument();expect(screen.queryByText(/failed|error/i)).toBeNull();
 });
 it('says the run is complete once the report it watched exists',async()=>{
  f.request=request();mount(kind);await tick();
  f.request=request({status:'done',open:false,report_id:'made'});await tick(8000);
  expect(screen.getByText(kind==='social'?'Monthly report complete. Opening the report.':'Analysis complete')).toBeInTheDocument();
 });
 it('asks quietly, and says only that it has not started when the request is not taken',async()=>{
  f.invokes.mockResolvedValue({data:null,error:{message:'Edge Function returned a non-2xx status code',context:{status:409}}});
  mount(kind);await tick();await tick();
  fireEvent.click(screen.getByRole('button',{name:kind==='social'?'Run monthly report':'Run competitive analysis'}));await tick();await tick();
  expect(screen.getByText(kind==='social'?'The monthly report has not started yet.':'The analysis has not started yet.')).toBeInTheDocument();expect(screen.queryByRole('alert')).toBeNull();
 });
});

it('asks for the monthly report with no trend switch: trends come from the stored weeks',async()=>{
 f.invokes.mockResolvedValue({data:{job_id:'job',queued:true},error:null});mount('social');await tick();await tick();
 expect(screen.queryByRole('switch')).toBeNull();expect(screen.queryByText(/include trend|trend analysis|trend settings/i)).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Run monthly report'}));await tick();
 expect(f.invokes).toHaveBeenCalledTimes(1);
 expect(f.invokes).toHaveBeenCalledWith('run-report',{body:{client_id:'client',kind:'social',date_range_start:'2026-08-01',date_range_end:'2026-08-31'}});
});

for (const state of ['missing','weak']) it(`runs a confirmed competitive selection whose saved handles are ${state}: the run reads the profiles Socialytics has read`,async()=>{
 f.profiles=state;f.invokes.mockResolvedValue({data:{job_id:'job',queued:true},error:null});mount('competitive');await tick();await tick();
 const button=screen.getByRole('button',{name:'Run competitive analysis'});expect(button).toBeEnabled();
 expect(screen.queryByText(/needs a verified|no active social profiles|Review profiles|RivalIQ|Tracked since/)).toBeNull();
});
it('distinguishes a failed selection request from having no confirmed selection',async()=>{
 f.setsError=true;mount('competitive');await tick();await tick();expect(screen.getByText(/Loading the competitor selection/)).toBeInTheDocument();expect(screen.queryByRole('alert')).toBeNull();expect(screen.queryByRole('button',{name:'Run competitive analysis'})).toBeNull();expect(f.invokes).not.toHaveBeenCalled();
});
it('asks for a ready competitive selection to run with the chosen period',async()=>{
 f.invokes.mockResolvedValue({data:{job_id:'job',queued:true},error:null});mount('competitive');await tick();await tick();const button=screen.getByRole('button',{name:'Run competitive analysis'});expect(button).toBeEnabled();fireEvent.click(button);await tick();expect(f.invokes).toHaveBeenCalledWith('run-report',expect.objectContaining({body:expect.objectContaining({kind:'competitive',client_id:'client',date_range_start:'2026-08-18',date_range_end:'2026-09-16'})}));
});

it('custom periods reject reversed/future dates and accept a single complete day',async()=>{
 mount('competitive');await tick();await tick();fireEvent.click(screen.getByRole('button',{name:'Custom'}));
 const start=screen.getByLabelText('Start'),end=screen.getByLabelText('End'),run=screen.getByRole('button',{name:'Run competitive analysis'});
 fireEvent.change(start,{target:{value:'2026-09-16'}});fireEvent.change(end,{target:{value:'2026-09-15'}});expect(run).toBeDisabled();
 fireEvent.change(end,{target:{value:'2026-09-18'}});expect(run).toBeDisabled();
 fireEvent.change(end,{target:{value:'2026-09-16'}});expect(run).toBeEnabled();expect(screen.getByText(/1 days of posts/)).toBeInTheDocument();expect(f.invokes).not.toHaveBeenCalled();
});

describe('the monthly report run page',()=>{
 it('names the monthly report in its title, list and button, states the usual time, and lists no keywords or rules',async()=>{
  f.past=[{id:'r1',client_id:'client',status:'completed',created_at:'2026-09-01T08:00:00Z',date_range_start:'2026-08-01',date_range_end:'2026-08-31',duration_minutes:8}];
  mount('social');await tick();await tick();
  expect(screen.getByText('Recent monthly reports')).toBeInTheDocument();
  expect(screen.getByText('This usually takes about 10 minutes.')).toBeInTheDocument();
  expect(screen.queryByText('Keywords')).toBeNull();
  expect(screen.queryByText(/90 minutes|comparison period|Sprout/)).toBeNull();
  expect(screen.queryByText(/Recent analyses|Run full analysis/)).toBeNull();
 });
 it('lists one ready report for a month that was run again',async()=>{
  const row=(id:string,at:string)=>({id,client_id:'client',status:'completed',created_at:at,date_range_start:'2026-08-01',date_range_end:'2026-08-31',duration_minutes:8});
  f.past=[row('new','2026-09-03T08:00:00Z'),row('old','2026-09-01T08:00:00Z')];
  mount('social');await tick();await tick();
  expect(screen.getAllByText('Ready')).toHaveLength(1);
 });
 it('defaults to the last complete month and takes today from the client\'s zone, not the browser\'s',async()=>{
  // 22:30 UTC on 12 Nov is already 13 Nov in Israel and still 12 Nov in New York.
  vi.setSystemTime(new Date('2026-11-12T22:30:00Z'));f.zone='America/New_York';
  mount('social');await tick();await tick();
  const start=screen.getByLabelText('Start date') as HTMLInputElement,end=screen.getByLabelText('End date') as HTMLInputElement;
  expect([start.value,end.value]).toEqual(['2026-10-01','2026-10-31']);
  expect(end.max).toBe('2026-11-12');
 });
 it('rolls to the new month when the client\'s zone has already crossed it',async()=>{
  vi.setSystemTime(new Date('2026-11-30T22:30:00Z'));f.zone='Asia/Jerusalem';
  mount('social');await tick();await tick();
  expect([(screen.getByLabelText('Start date') as HTMLInputElement).value,(screen.getByLabelText('End date') as HTMLInputElement).value]).toEqual(['2026-11-01','2026-11-30']);
  expect((screen.getByLabelText('End date') as HTMLInputElement).max).toBe('2026-12-01');
 });
 it('does not ask for a reversed or future period',async()=>{
  mount('social');await tick();await tick();
  const run=screen.getByRole('button',{name:'Run monthly report'});expect(run).toBeEnabled();
  fireEvent.change(screen.getByLabelText('End date'),{target:{value:'2026-09-18'}});expect(run).toBeDisabled();
  fireEvent.change(screen.getByLabelText('End date'),{target:{value:'2026-07-31'}});expect(run).toBeDisabled();
  fireEvent.change(screen.getByLabelText('End date'),{target:{value:'2026-08-31'}});expect(run).toBeEnabled();
 });
});
