-- Design settings rows that no person ever set go back to the lifecycle (30 Nov 2026).
--
-- 20261019220000_lifecycle_steps.sql added design_brand_settings.source with
-- the default 'person', on the reading that every row then existing had been
-- confirmed by a person. One had not: Bader Law's row, written on 13 Oct with
-- no confirmed_by, so its logo stayed top-center on every design while the
-- design_refs step relearned its look from its live posts (where the logo sits
-- at the bottom of its split-panel posts). The lifecycle never writes a
-- person's row, so the spot was never read again.
--
-- A row from before that migration with no person on it (confirmed_by null)
-- is the lifecycle's, as the column's own comment defines it. Its
-- design_settings step then reads the logo and its spot from the client's
-- posts on its next run, like every other client's. A row a person confirmed
-- (Moburst, 13 Oct) and every row written since stay as they are.
--
-- Idempotent: a second run finds no row to change.

update public.design_brand_settings
   set source = 'lifecycle'
 where source = 'person'
   and confirmed_by is null
   and updated_at < timestamptz '2026-10-19 22:00:00+00';

-- Reversal (for the rows this changed, listed in the release notes):
--   update public.design_brand_settings set source = 'person' where client_id in (<the client ids>);
