# Clearer reference choice, and one post for Facebook and Instagram

Asked for by Sinéad (December 2026). Designs approved by Lital in chat, 29 Dec 2026 ("Yes, build both").

## A. Keep or leave out (reference posts, Client setup)

Why: a post nobody touched is used in designs and nothing on it says so, and "3 kept means only those" is in a tooltip.

- Every reference says where it stands: **Picked for you**, **Kept** or **Left out**. An upload is **Kept**: it counts as a team pick.
- A line above the posts. Picked automatically: "Designs use the posts below. Keep 3 or more and they use only those." Chosen by the team: "Designs use only the posts marked Kept. With fewer than 3, posts are picked for you again." When 3 or more picks are too old to be used alone, the line says so and how to change it.
- A post left out stays where it is for the rest of the visit, faded, with **Undo**. Undo puts back what it was: kept, or picked. Posts left out on an earlier visit stay in the closed "Left out" list with **Use again**.
- What designs use does not change. No database or server change.

## B. One post for Facebook and Instagram

Why: the same content on both networks is two posts, two designs and two sends today.

- One `calendar_posts` row. `platform` stays its main platform; a new column `also_on` names the other one. Null means a post for one platform, as every post is today.
- Only Facebook with Instagram. Never a Story, in either direction.
- **New post** offers "Facebook and Instagram". A Facebook or Instagram post offers **Also post to Instagram** (or Facebook), which can be undone until the post is sent.
- The calendar shows one card with both icons. Copy, design, comments and client approval are the row's, so they are shared.
- **Send to Sprout** makes one draft for each page in one press. Each page keeps its own send state. When one went through and the other did not, the app names both, and the other can be sent again alone. A page already sent is never sent twice.
- The post counts on both platforms wherever posts are counted or filtered by platform.
- Instagram needs an image or a video, so a shared post without one can be planned and is held at sending with the reason.
- Weekly plans: a switch in Client setup, "Share Facebook and Instagram posts", off by default. On: the planner's Instagram feed posts also go to Facebook and take the place of its Facebook posts. Posts that people made are never merged.

Approaches considered: two linked cards (still two edits and two approvals); adding the second page only when sending (the calendar and the client's approval would not show it). Lital approved the single row.
