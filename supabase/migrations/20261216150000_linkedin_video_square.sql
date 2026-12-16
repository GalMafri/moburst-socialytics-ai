-- LinkedIn videos are made square (16 Dec 2026). The 18 Nov seed gave LinkedIn's video row 1080x1920, so every
-- LinkedIn video came out vertical; LinkedIn's feed shows a square, as its image row (1200x1200) already says.
-- Only the seeded row changes: a size someone set by hand stays. Requests already made keep the size they were made in.
update public.platform_sizes set width = 1080, height = 1080
where platform = 'linkedin' and format = 'video' and source = 'seed';
