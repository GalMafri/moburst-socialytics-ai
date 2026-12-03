-- Thought leadership: a person's real profile photo (owner, 3 Dec 2026: "their
-- logo should also be their real profile pic").
--
-- tl_people.photo_path: where the read keeps its copy of the person's LinkedIn
-- profile photo, in the public generated-media bucket
-- (<client_id>/people/<person_id>/photo.<ext>). LinkedIn's photo address
-- expires, so the screens show the copy. Null until a read finds a photo.
--
-- Additive, and safe to run twice.

alter table public.tl_people add column if not exists photo_path text;
