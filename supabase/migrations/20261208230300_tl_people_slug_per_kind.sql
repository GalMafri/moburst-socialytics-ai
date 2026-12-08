-- A company page and a person may share a LinkedIn slug (/company/acme and /in/acme): the slug is unique per
-- company and kind, not per company alone. QA 8 Dec 2026, B8-02. Safe to apply twice.
alter table public.tl_people drop constraint if exists tl_people_client_id_linkedin_slug_key;
create unique index if not exists tl_people_client_kind_slug on public.tl_people (client_id, kind, linkedin_slug);
