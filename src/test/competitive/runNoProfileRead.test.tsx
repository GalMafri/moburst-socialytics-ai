import React from 'react';
import { afterEach,beforeEach,describe,it,expect,vi } from 'vitest';
import { render,screen,act,cleanup } from '@testing-library/react';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter,Routes,Route } from 'react-router-dom';
import CompetitiveRun from '@/pages/CompetitiveRun';

// QA 15 Dec 2026, C-R1: a publicly read set with no profile read yet showed nothing where the Period and Run section would be.

type Request = { job_id: string; status: string; requested_at: string; range_start: string; range_end: string; report_id: string | null; open: boolean; runs: number; next_at: string };
const f=vi.hoisted(()=>({running:false,started:'',request:null as null | Request,invokes:vi.fn(),profiles:"ready",noRead:false,readsError:false,setsError:false,zone:'UTC',past:[] as Array<Record<string,unknown>>}));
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
   :table==='social_profiles'?f.noRead?[]:[{client_id:'client',competitor_id:null,platform:'instagram',handle:'fixture',active:true,confirmed:true,last_read_at:'2026-09-16T06:00:00Z',last_read_status:'done'},{client_id:'client',competitor_id:'0',platform:'instagram',handle:'one',active:true,confirmed:true,last_read_at:'2026-09-16T06:00:00Z',last_read_status:'done'}]
   :table==='competitors'?['One','Two','Three'].map((name,i)=>({id:String(i),name,selected_rank:i+1,competitor_handles:f.profiles==='missing'&&i===0?[]:[{is_active:true,source:f.profiles==='weak'&&i===0?'auto':'rivaliq',detection_confidence:0.4}]}))
   :table==='reports'&&!one?f.past
   :one?(filters.status==='running'?(f.running?report:null):null):[];
  return Promise.resolve({data,error:((f.setsError&&table==='competitor_sets')||(f.readsError&&table==='social_profiles'))?new Error('offline'):null}).then(resolve);
 }};return q;
}}}));
const clients:QueryClient[]=[];
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  clients.push(client);
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/client']}><Routes><Route path='/:id' element={<CompetitiveRun />} /></Routes></MemoryRouter></QueryClientProvider>);
}
async function tick(ms = 20) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-17T12:00:00Z')); f.started = new Date().toISOString(); f.running = false; f.request = null; f.profiles = 'ready'; f.noRead = false; f.readsError = false; f.setsError = false; f.zone = 'UTC'; f.past = []; f.invokes.mockReset(); });
afterEach(() => { cleanup(); clients.splice(0).forEach((c) => c.clear()); vi.useRealTimers(); });

describe('the Run page of a publicly read set', () => {
  it('says the analysis runs once a profile has been read, when none has', async () => {
    f.noRead = true;
    mount(); await tick(); await tick();
    expect(screen.getByText(/once one of these profiles has been read/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Run competitive analysis/ })).toBeNull();
  });
  it('shows the Run button and no such line once a profile is read', async () => {
    mount(); await tick(); await tick();
    expect(screen.queryByText(/once one of these profiles has been read/)).toBeNull();
    expect(screen.getByRole('button', { name: /Run competitive analysis/ })).toBeInTheDocument();
  });
  it('says nothing about profiles not being read when the read of them failed', async () => {
    f.noRead = true; f.readsError = true;
    mount(); await tick(); await tick();
    expect(screen.queryByText(/once one of these profiles has been read/)).toBeNull();
  });
});
