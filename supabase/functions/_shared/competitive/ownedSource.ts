import { defaultSproutCustomerId } from '../sprout/customer.ts';
import { isEmptyWindowRow } from '../sprout/emptyWindow.ts';
import { readLeavingOutRefused, refusedProfiles } from '../sprout/refused.ts';
import { listOwnedPostRows, MAX_POST_PAGES } from '../sprout/posts.ts';

type Period = {start:string;end:string};
export type OwnedProfile = {sprout_profile_id:number;network_type:string;native_name?:string;profile_name?:string;native_link?:string};
const DAY=86400000;
const day=(value:unknown)=>String(value || '').slice(0,10);
const number=(value:unknown):number|null=>value!==null && value!==undefined && value!=='' && Number.isFinite(Number(value)) && Number(value)>=0 ? Number(value) : null;
import {ownedNetwork} from './ownedMerge.ts';
import {engagementsOf,isPublishedPost} from './reportMetrics.ts';
export {mergeOwnedCompetitivePosts} from './ownedMerge.ts';
const metric=(row:any,...keys:string[])=>keys.map(key=>number(row.metrics?.[key])).find(n=>n!==null) ?? null;
const sum=(values:(number|null)[])=>values.length && values.every(n=>n!==null) ? values.reduce<number>((a,b)=>a+b!,0) : null;
const previousPeriod=(period:Period)=>{
  if(![period.start,period.end].every(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d)) throw new Error('Invalid competitive source dates');
  const days=Math.round((Date.parse(period.end)-Date.parse(period.start))/DAY)+1;
  if(!Number.isInteger(days)||days<1||days>366) throw new Error('Invalid competitive source period');
  return {start:new Date(Date.parse(period.start)-days*DAY).toISOString().slice(0,10),end:new Date(Date.parse(period.start)-DAY).toISOString().slice(0,10)};
};

// Ads are not posts (isPublishedPost), and engagements are the one public
// count (engagementsOf): both shared with every screen in reportMetrics.ts.
export { isPublishedPost } from './reportMetrics.ts';

/** A Sprout post's reach: its impressions, or on YouTube, where Sprout has none, its views. */
export function ownedPostReach(p:{channel?:unknown;ownedImpressions?:unknown;views?:unknown}):number|null {
  return number(p?.ownedImpressions) ?? (String(p?.channel||'').toLowerCase()==='youtube' ? number(p?.views) : null);
}

/**
 * A platform's period totals from its published Sprout posts: the posts, their
 * engagements, and their reach. A post Sprout reports no reach for (a YouTube
 * video with no view count yet) counts as none observed, as a missing action
 * does; a platform none of whose posts reports one has no impressions.
 */
export function ownedPostTotals(posts:Array<{channel?:unknown;engagementTotal?:unknown;ownedImpressions?:unknown;views?:unknown}>) {
  const reach=posts.map(ownedPostReach);
  return {posts:posts.length,
    engagement:posts.reduce((n,p)=>n+(number(p.engagementTotal)??0),0),
    impressions:!posts.length?0:reach.some(r=>r!==null)?reach.reduce<number>((n,r)=>n+(r??0),0):null};
}

/** A row of Sprout's profile analytics: its dimensions (the profile and the day) and its metrics. */
type AudienceRow={dimensions?:Record<string,unknown>;metrics?:Record<string,unknown>};

/** Each assigned profile's follower readings by day, from Sprout's profile analytics rows. */
function audienceReadings(ids:Map<string,OwnedProfile>,profileRows:AudienceRow[]) {
  const observations=new Map<string,{date:string;followers:number|null}[]>();
  for(const row of profileRows) {
    const id=String(row.dimensions?.customer_profile_id || '');
    if(!ids.has(id)) throw new Error('Sprout audience belongs to an unassigned profile');
    // A page with no reading in the window: Sprout names it with no day (sprout/emptyWindow.ts).
    if(isEmptyWindowRow(row)) continue;
    const key=Object.keys(row.dimensions || {}).find(k=>k.startsWith('reporting_period'));
    const date=day(row.dimensions?.[key!]);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Sprout audience date is missing');
    const rows=observations.get(id)||[]; rows.push({date,followers:metric(row,'lifetime_snapshot.followers_count')});observations.set(id,rows);
  }
  return observations;
}

/**
 * The client's followers per network: each assigned profile's newest reading
 * in the rows, added up across the network's profiles. A network with a
 * profile that has no reading has none (a total over fewer profiles would
 * understate it), as the audience snapshot does.
 */
export function newestFollowers(profiles:OwnedProfile[],profileRows:AudienceRow[]):Record<string,number|null> {
  const ids=new Map(profiles.map(p=>[String(p.sprout_profile_id),p]));
  const observations=audienceReadings(ids,profileRows);
  const newest=(id:string)=>[...(observations.get(id)||[])].filter(r=>r.followers!==null).sort((a,b)=>b.date.localeCompare(a.date))[0]?.followers??null;
  const out:Record<string,number|null>={};
  for(const network of new Set(profiles.map(p=>ownedNetwork(p.network_type)))) out[network]=sum(profiles.filter(p=>ownedNetwork(p.network_type)===network).map(p=>newest(String(p.sprout_profile_id))));
  return out;
}

/** Normalize all assigned owned profiles, never an agency-wide name search.
 * Engagements are the one public count (engagementsOf): no clicks, saves,
 * Instagram or YouTube shares, the same actions competitor sources count. */
export function normalizeOwnedCompetitive(profiles:OwnedProfile[],period:Period,postRows:any[],profileRows:any[],collectedAt:string) {
  const previous=previousPeriod(period);
  const ids=new Map(profiles.map(p=>[String(p.sprout_profile_id),p]));
  if(ids.size!==profiles.length) throw new Error('Duplicate assigned client profiles');
  const observations=audienceReadings(ids,profileRows);
  // Sprout does not report a follower count every day for every network
  // (LinkedIn and YouTube can go a week without one). A profile with no
  // reading in the window still contributes its posts; its followers and
  // rate stay null for the network rather than failing the client.
  const followers=(id:string,start:string,end:string)=>[...(observations.get(id)||[])].filter(r=>r.date>=start&&r.date<=end&&r.followers!==null).sort((a,b)=>b.date.localeCompare(a.date))[0];
  const seen=new Set<string>(); const all:any[]=[];
  for(const row of postRows) {
    const id=String(row.customer_profile_id || row.dimensions?.customer_profile_id || '');
    const profile=ids.get(id);
    if(!profile) throw new Error('Sprout post belongs to an unassigned profile');
    const network=ownedNetwork(profile.network_type);
    if(row.network && ownedNetwork(row.network)!==network) throw new Error('Sprout post network does not match its assigned profile');
    if(row.sent===false) continue;
    if(!isPublishedPost(row)) continue;
    const date=day(row.created_time);
    if(!date || !Number.isFinite(Date.parse(row.created_time)) || date<previous.start || date>period.end) throw new Error('Sprout post is outside the requested source period');
    const key=String(row.guid || row.perma_link || '');
    if(!key) throw new Error('Sprout post identity is missing');
    if(seen.has(key)) continue; seen.add(key);
    // Sprout reports a missing public action as null (for example no reactions
    // on a shared link). Missing means none observed, so it counts as 0 rather
    // than invalidating the whole client collection; the same reading the
    // monthly Sprout report applies.
    const applause=(network==='instagram'||network==='youtube'||network==='twitter' ? metric(row,'lifetime.likes','lifetime.reactions') : metric(row,'lifetime.reactions','lifetime.likes')) ?? 0;
    const conversation=metric(row,'lifetime.comments_count') ?? 0;
    const shares=metric(row,'lifetime.shares_count','lifetime.post_shares_count') ?? 0;
    const engagement=engagementsOf(network,{applause,conversation,amplification:shares}) ?? 0;
    const amplification=engagement-applause-conversation;
    const audience=followers(id,previous.start,date);
    const media=(row.visual_media||[]).find((m:any)=>m.thumbnail_url||m.media_url);
    const category=String(row.content_category||'').toLowerCase();
    all.push({postId:'sprout:'+key,source:'sprout',source_profile_id:id,source_profile_name:profile.profile_name||profile.native_name,
      channel:network,publishedAt:row.created_time,message:String(row.text||''),postLink:row.perma_link||null,
      image:media?.thumbnail_url || (String(media?.media_type||'').toLowerCase().includes('video')?null:media?.media_url) || null,
      engagementTotal:engagement,applause,conversation,amplification,
      presenceReach:audience?.followers??null,
      // YouTube reports views, not impressions; views are YouTube's impressions here, as RivalIQ counts them for every company.
      ownedImpressions:metric(row,'lifetime.impressions') ?? (network==='youtube' ? metric(row,'lifetime.video_views') : null),views:metric(row,'lifetime.video_views'),
      type:category==='album'||category==='document'?'carousel':category==='photo'?'image':category||'unknown',authorship:'company',
      // Sprout's is_boosted (Facebook and TikTok), present only when the caller asked for it.
      boosted:row.is_boosted===true});
  }
  const networks=[...new Set(profiles.map(p=>ownedNetwork(p.network_type)))];
  const summarize=(network:string,range:Period)=>{
    const selected=profiles.filter(p=>ownedNetwork(p.network_type)===network);
    const posts=all.filter(p=>p.channel===network&&day(p.publishedAt)>=range.start&&day(p.publishedAt)<=range.end);
    return {...ownedPostTotals(posts),
      followers:sum(selected.map(p=>followers(String(p.sprout_profile_id),range.start,range.end)?.followers??null))};
  };
  const by_network:Record<string,any>=Object.fromEntries(networks.map(network=>{
    const current=summarize(network,period),before=summarize(network,previous);
    return [network,{...Object.fromEntries(Object.keys(current).map(k=>[k,{current:current[k as keyof typeof current],previous:before[k as keyof typeof before]}])),source:'sprout',impressions_kind:'actual',profiles:profiles.filter(p=>ownedNetwork(p.network_type)===network).map(p=>({id:String(p.sprout_profile_id),name:p.profile_name||p.native_name}))}];
  }));
  const snapshotDay=day(collectedAt);
  const audience_snapshot={by_network:Object.fromEntries(networks.map(network=>{
    // Each profile's latest reading inside the window; Sprout dates them a
    // day apart for different profiles, so the snapshot is dated by the
    // most recent reading rather than requiring every profile to share a day.
    const rows=profiles.filter(p=>ownedNetwork(p.network_type)===network).map(p=>followers(String(p.sprout_profile_id),new Date(Date.parse(snapshotDay)-2*DAY).toISOString().slice(0,10),snapshotDay));
    const complete=rows.length>0 && rows.every(Boolean);
    return [network,{followers:complete?sum(rows.map(r=>r!.followers)):null,as_of:complete?rows.map(r=>r!.date).sort().slice(-1)[0]:null}];
  }))};
  return {provider:'sprout',coverage:'complete',period,previous_period:previous,collected_at:collectedAt,
    profiles:profiles.map(p=>({id:String(p.sprout_profile_id),name:p.profile_name||p.native_name,network:ownedNetwork(p.network_type)})),
    // published_posts_only: counted under the rules above (no ads), so a stored report never needs them counted again.
    posts:all.filter(p=>day(p.publishedAt)>=period.start),metrics:{provider:'sprout',coverage:'complete',published_posts_only:true,period,previous_period:previous,by_network,audience_snapshot}};
}

/**
 * The client's Instagram Stories in the period, from the INSTAGRAM_STORY rows
 * the posts read already returns (Sprout's Post Types; it has no Facebook
 * Story type). Stories are not posts (isPublishedPost): this is only their
 * history, for the weekly planner's Story suggestions. Each Story once, from
 * an assigned profile, sent.
 */
export function ownedStories(profiles:OwnedProfile[],period:Period,postRows:any[]):Array<{channel:'instagram';publishedAt:string}> {
  const ids=new Set(profiles.map(p=>String(p.sprout_profile_id)));
  const seen=new Set<string>(); const out:Array<{channel:'instagram';publishedAt:string}>=[];
  for(const row of postRows) {
    if(String(row.post_type||'').toUpperCase()!=='INSTAGRAM_STORY' || row.sent===false) continue;
    if(!ids.has(String(row.customer_profile_id || row.dimensions?.customer_profile_id || ''))) continue;
    const date=day(row.created_time); const key=String(row.guid || row.perma_link || '');
    if(!key || seen.has(key) || !Number.isFinite(Date.parse(row.created_time)) || date<period.start || date>period.end) continue;
    seen.add(key); out.push({channel:'instagram',publishedAt:String(row.created_time)});
  }
  return out;
}

// The Supabase admin client and the client's row, typed loosely as every reader of them here is.
/** Sprout, opened for a client's assigned profiles: the profiles, the filter on them, and a reader of an analytics endpoint's every page. Null when none of the client's profiles is on a network Sprout covers. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function openSprout(db:any,client:any) {
  const {data:profiles,error}=await db.from('sprout_profiles').select('sprout_profile_id,network_type,native_name,profile_name,native_link').eq('client_id',client.id).neq('is_active',false);
  if(error) throw new Error('Could not read assigned client profiles');
  // Sprout does not expose X consistently; RivalIQ remains the X source.
  const selected=(profiles||[]).filter((p:OwnedProfile)=>['facebook','instagram','linkedin','youtube','tiktok'].includes(ownedNetwork(p.network_type)));
  if(!selected.length) return null;
  if(selected.length>100) throw new Error('More than 100 profiles assigned to this client');
  const tokenResponse=await fetch('https://identity.sproutsocial.com/oauth2/84e39c75-d770-45d9-90a9-7b79e3037d2c/v1/token',{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:(globalThis as any).Deno.env.get('SPROUT_CLIENT_ID')||'',client_secret:(globalThis as any).Deno.env.get('SPROUT_CLIENT_SECRET')||'',grant_type:'client_credentials',scope:'organization_id'}),signal:AbortSignal.timeout(15000),
  });
  if(!tokenResponse.ok) throw new Error('Sprout connection failed ['+tokenResponse.status+']');
  const {access_token:token}=await tokenResponse.json();
  if(!token) throw new Error('Sprout connection did not return a token');
  const customer=String(client.sprout_customer_id||defaultSproutCustomerId());
  const filterFor=(ids:(string|number)[])=>`customer_profile_id.eq(${ids.join(',')})`;
  const filter=filterFor(selected.map((p:OwnedProfile)=>p.sprout_profile_id));
  // Pages Sprout no longer has (it refuses every read that names one): left out of every read, the rest read.
  const refused=new Set<string>();
  const live=()=>selected.filter((p:OwnedProfile)=>!refused.has(String(p.sprout_profile_id)));
  const pages=async(path:string,body:any)=>{
    const read=await readLeavingOutRefused(selected.map((p:OwnedProfile)=>p.sprout_profile_id),async(ids)=>{
      // The request names the pages still read; its filters are those the caller built on the full list.
      const filters=(body.filters as string[]).map(f=>f===filter?filterFor(ids):f);
      const rows:any[]=[];
      for(let page=1;page<=100;page++) {
        const response=await fetch(`https://api.sproutsocial.com/v1/${encodeURIComponent(customer)}/analytics/${path}`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({...body,filters,page}),signal:AbortSignal.timeout(20000)});
        if(!response.ok) {
          const detail=(await response.text()).split(token).join('[redacted]').slice(0,600);
          const message=`Sprout ${path} collection failed [${response.status}]: ${detail}`;
          throw refusedProfiles(response.status,detail,message) ?? new Error(message);
        }
        const data=await response.json();
        if(!Array.isArray(data.data)||data.paging&&Number(data.paging.current_page)!==page) throw new Error('Sprout pagination response is incomplete');
        rows.push(...data.data);
        if(page>=Number(data.paging?.total_pages||1)) return rows;
      }
      throw new Error('Sprout source pagination limit exceeded');
    },refused);
    for(const id of read.refused) refused.add(id);
    return read.result ?? [];
  };
  const audience=async(range:Period)=>pages('profiles',{filters:[filter,`reporting_period.in(${range.start}...${range.end})`],metrics:['lifetime_snapshot.followers_count'],limit:1000});
  return {selected,filter,pages,audience,live,refused};
}

/** Days back the newest follower reading may be: Sprout can go a week without one for LinkedIn and YouTube. */
export const FOLLOWERS_LOOKBACK_DAYS=14;

/** The client's followers per Sprout network (lowercase: instagram, linkedin...), each from the profile's newest reading in the last two weeks; {} when Sprout does not cover the client. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function collectOwnedFollowers(db:any,client:any,now:Date=new Date()):Promise<Record<string,number|null>> {
  const sprout=await openSprout(db,client);
  if(!sprout) return {};
  const end=day(now.toISOString());
  const rows=await sprout.audience({start:new Date(Date.parse(end)-FOLLOWERS_LOOKBACK_DAYS*DAY).toISOString().slice(0,10),end});
  return newestFollowers(sprout.live(),rows);
}

/**
 * The client's own posts from before the period collectOwnedCompetitive read, for a look-back longer than 90 days:
 * the posts only, of the profiles that read answered with, at most MAX_POST_PAGES pages, newest first.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function olderOwnedPosts(client:any,profiles:Array<{id:string;name?:string;network:string}>,period:Period,read=listOwnedPostRows) {
  if(!profiles.length) return [];
  const rows=await read(profiles.map(p=>p.id),{since:new Date(period.start+'T00:00:00Z'),until:new Date(period.end+'T00:00:00Z'),customerId:String(client.sprout_customer_id||defaultSproutCustomerId()),pages:MAX_POST_PAGES});
  const owned=profiles.map(p=>({sprout_profile_id:Number(p.id),network_type:p.network,profile_name:p.name}));
  return normalizeOwnedCompetitive(owned,period,rows,[],new Date().toISOString()).posts;
}

/**
 * opts.fields: extra Sprout post fields to request (the weekly calendar asks for is_boosted).
 * opts.stories: also answer the period's Instagram Stories (ownedStories); the weekly calendar asks for them.
 */
export async function collectOwnedCompetitive(db:any,client:any,period:Period,opts:{fields?:string[];stories?:boolean}={}) {
  const sprout=await openSprout(db,client);
  if(!sprout) return {provider:'sprout',coverage:'not_connected',profiles:[],posts:[],metrics:null,period,...(opts.stories?{stories:[]}:{})};
  const {filter,pages,audience}=sprout;
  const previous=previousPeriod(period);
  const collectedAt=new Date().toISOString(); const latest=day(collectedAt);
  const [postRows,currentRows,previousRows,latestRows]=await Promise.all([
    pages('posts',{timezone:'UTC',filters:[filter,`created_time.in(${previous.start}T00:00:00...${period.end}T23:59:59)`],fields:['guid','customer_profile_id','network','created_time','perma_link','text','post_type','content_category','visual_media',...(opts.fields||[])],metrics:['lifetime.reactions','lifetime.likes','lifetime.comments_count','lifetime.shares_count','lifetime.impressions','lifetime.video_views'],limit:50}),
    audience(period),audience(previous),audience({start:new Date(Date.parse(latest)-2*DAY).toISOString().slice(0,10),end:latest}),
  ]);
  // None of the client's pages is left: it reads as a client with no pages Sprout covers.
  const selected=sprout.live();
  if(!selected.length) return {provider:'sprout',coverage:'not_connected',profiles:[],posts:[],metrics:null,period,...(opts.stories?{stories:[]}:{})};
  const owned=normalizeOwnedCompetitive(selected,period,postRows,[...currentRows,...previousRows,...latestRows],collectedAt);
  return opts.stories ? {...owned,stories:ownedStories(selected,period,postRows)} : owned;
}

