// The LinkedIn source's shapes and checks, shared by the LinkedIn source
// pipeline and its tests. The competitor feed's own LinkedIn collection (an
// n8n workflow over RivalIQ's companies) was taken out with RivalIQ on 1 Dec
// 2026: the feed reads LinkedIn pages through the profile reads.


export type LinkedInSource = {company_id: string; name: string; profile_url: string};
export function linkedInProfile(value: unknown): string {
  const match = String(value || '').trim().match(/^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/company\/([a-z0-9_-]+)(?:\/|\?|$)/i);
  return match ? 'https://www.linkedin.com/company/' + match[1].toLowerCase() : '';
}

/**
 * The checks every LinkedIn source answer passes before a feed uses it,
 * whichever engine made it (the n8n workflow, or the in-app pipeline):
 * complete coverage of each requested page, for exactly the requested days.
 */
export function checkLinkedInAnswer(result: any, sources: LinkedInSource[], period: {start:string;end:string}) {
  if (!result || !Array.isArray(result.socialPosts) || !result.additional_metrics) throw new Error('LinkedIn source response was incomplete.');
  for (const s of sources) {
    const m = result.additional_metrics[s.company_id];
    if (m?.coverage !== 'complete' || m.profile_url !== s.profile_url || m.period?.start !== period.start || m.period?.end !== period.end) throw new Error('LinkedIn source coverage did not match the requested feed.');
  }
  return result;
}
