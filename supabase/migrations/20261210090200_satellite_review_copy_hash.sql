-- A Satellite approval is for the copy and design it saw, and only a copy edit or a new design sets it aside
-- (docs/superpowers/specs/2026-12-09-satellite-publisher-design.md, section 5: "An approval is for the design and
-- copy it saw: a new design or a copy edit puts the post back to needs_review").
--
-- satellite_post_reviews.copy_at holds the post's updated_at when the decision was made, but calendar_posts.updated_at
-- moves on every write (trigger calendar_posts_fill_key): a move, a posting-time edit or a backfill would set every
-- approval aside. copy_hash holds the SHA-256 (hex) of the post's copy, hashtags and CTA as the reviewer saw them
-- (_shared/satellite/status.ts copyHash); the status compares it with the copy as it is now. copy_at stays, for
-- information. A review with no hash (none exist before this migration goes live) counts for nothing.
--
-- Additive, and safe to run twice.

alter table public.satellite_post_reviews add column if not exists copy_hash text;

comment on column public.satellite_post_reviews.copy_hash is
  'SHA-256 hex of the post''s copy, hashtags and CTA the decision was made on (_shared/satellite/status.ts copyHash).';
