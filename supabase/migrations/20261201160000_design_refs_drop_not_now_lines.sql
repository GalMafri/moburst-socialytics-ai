-- A platform the strategy marks "not now" has no per-platform line in the
-- design references (brand-references/corpus.ts: it lends its posts to the
-- library, but designs are never made for it). The lines already stored were
-- written before that rule (1 Dec 2026: Moburst's Client setup showed "X 0/4"
-- from its unused, connected X account), so they are dropped here, from the
-- not now list each step recorded in its inputs_key ("...|not_now:TikTok,X|...").
-- The step is not run again for this: no paid call. Safe to run twice.

update public.client_lifecycle_steps s
set result = jsonb_set(
  s.result,
  '{platforms}',
  (s.result -> 'platforms') - string_to_array(substring(s.inputs_key from 'not_now:([^|]+)'), ',')
)
where s.step = 'design_refs'
  and s.inputs_key ~ 'not_now:[^|]+'
  and jsonb_typeof(s.result -> 'platforms') = 'object';
