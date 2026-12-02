-- A logo spot chosen for one design on Regenerate (team sync, 2 Dec 2026).
--
-- Sinéad asked to move the logo on one design (from the bottom to the top) by
-- writing it in the Regenerate note, and nothing moved: every design job put
-- the logo at the client's own spot (design_brand_settings.placement), and
-- the search for the logo the image model drew looked only near that spot.
-- The Regenerate box now offers "Logo spot for this design"; the request keeps
-- the choice here, and each of its design jobs puts the logo there instead
-- (_shared/canva/jobs.ts startOption). Client setup's own spot is never
-- changed by it.
--
-- Additive and safe to run twice. Null is the client's own spot, as every
-- request made before this has. The column takes the table's existing row
-- level security: design-request writes it with the service role after a
-- membership check.

alter table public.design_requests add column if not exists logo_spot text;

alter table public.design_requests drop constraint if exists design_requests_logo_spot_check;
alter table public.design_requests add constraint design_requests_logo_spot_check
  check (logo_spot is null or logo_spot in ('top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'));

comment on column public.design_requests.logo_spot is
  'The logo spot chosen for this design on Regenerate (top-left, top-center, top-right, bottom-left, bottom-center, bottom-right), used by its design jobs in place of the client''s own spot. Null: the client''s own spot (design_brand_settings.placement).';
