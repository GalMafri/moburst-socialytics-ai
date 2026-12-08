-- Thought leadership: company pages (8 Dec 2026, docs/superpowers/specs/2026-12-08-tl-company-pages-design.md).
-- A LinkedIn company page is a voice next to the company's people: tl_people.kind 'page', read from the page's posts,
-- written as the company ("we"). Existing rows are people.
alter table public.tl_people add column if not exists kind text not null default 'person';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tl_people_kind_check') then
    alter table public.tl_people add constraint tl_people_kind_check check (kind in ('person', 'page'));
  end if;
end $$;
comment on column public.tl_people.kind is 'person: a LinkedIn profile, written in the first person. page: a LinkedIn company page, written as the company ("we").';
