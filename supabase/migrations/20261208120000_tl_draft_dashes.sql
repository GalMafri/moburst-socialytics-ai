-- Thought leadership: the drafts saved before the writer's dash rule.
--
-- Since 8 Dec 2026 the writer is told never to use an em or en dash, and what
-- it sends back is cleaned of them (thought-leadership-jobs/draft/prompt.ts,
-- by withoutDashes in _shared/trends/text.ts, line by line). Two drafts written
-- before still carry one (Wendover, 8 and 15 Dec, 8 Dec 2026). This cleans the
-- title, hook and body of unposted drafts once, by the same rule as
-- 20261111100100_trend_theme_dashes.sql, applied to each line so line breaks
-- stay. No draft's article sections carried a dash. Safe to apply twice.

create or replace function pg_temp.tl_line_without_dashes(t text)
returns text
language plpgsql immutable as $$
declare
  d constant text := '[' || chr(8211) || chr(8212) || ']';
  s text := t;
begin
  if s is null or s !~ d then return s; end if;
  s := regexp_replace(s, '(\d)\s*' || d || '\s*(?=\d)', '\1 to ', 'g');
  s := regexp_replace(s, '^\s*' || d || '+\s*', '');
  s := regexp_replace(s, '\s*' || d || '+\s*$', '');
  s := regexp_replace(s, '\s*' || d || '+\s*(?=[A-Z])', '. ', 'g');
  s := regexp_replace(s, '\s*' || d || '+\s*', ', ', 'g');
  s := regexp_replace(s, '([.,!?;:])[.,]\s', '\1 ', 'g');
  s := regexp_replace(s, '[ \t]{2,}', ' ', 'g');
  return regexp_replace(s, '^\s+|\s+$', '', 'g');
end $$;

create or replace function pg_temp.tl_text_without_dashes(t text)
returns text
language sql immutable as $$
  select case when t is null then null else
    (select string_agg(pg_temp.tl_line_without_dashes(l), E'\n' order by n)
       from regexp_split_to_table(t, E'\n') with ordinality as x(l, n)) end
$$;

update public.tl_pieces
   set title = pg_temp.tl_text_without_dashes(title),
       hook = pg_temp.tl_text_without_dashes(hook),
       body = pg_temp.tl_text_without_dashes(body),
       updated_at = now()
 where status in ('idea', 'draft')
   and concat_ws(' ', title, hook, body) ~ ('[' || chr(8211) || chr(8212) || ']');
