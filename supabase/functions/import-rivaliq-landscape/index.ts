// RivalIQ was taken out of Socialytics on 1 Dec 2026: competitor sets come
// from identification and their profiles are read by the app itself. This
// function no longer reads RivalIQ; it answers every call 410 so a page or
// script that still calls it learns why. It stays only while the public
// API's INTERNAL_ONLY list (api/internal-only.ts) still names it; once that
// entry goes, this folder goes with it.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve((req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  return new Response(JSON.stringify({ error: "RivalIQ landscapes are no longer used. Competitors are identified and their profiles read by Socialytics." }), {
    status: 410,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
