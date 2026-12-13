// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { featuredImageUrl, readWpPost } from "../../../functions/_shared/satellite/wordpress";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("WordPress reader", () => {
  it("turns a post's rendered HTML into plain text of at most 4000 characters", async () => {
    const f = vi.fn(async () => json({
      id: 7, featured_media: 55,
      excerpt: { rendered: "<p>Vets&#8217; guide &amp; more&hellip;</p>" },
      content: { rendered: `<p>It&#x2019;s <strong>big</strong>&nbsp;news &lt;now&gt; &quot;ok&quot; &#39;x&#39;</p>\n\n<p>${"word ".repeat(2000)}</p>` },
    }));
    const post = await readWpPost("news.example.com", 7, f as unknown as typeof fetch);
    expect(post?.excerpt).toBe("Vets’ guide & more…");
    expect(post?.text.startsWith("It’s big news <now> \"ok\" 'x' word word")).toBe(true);
    expect(post?.text.length).toBe(4000);
    expect(post?.featuredMediaId).toBe(55);
    expect(f.mock.calls[0][0]).toBe("https://news.example.com/wp-json/wp/v2/posts/7?_fields=id,link,title,excerpt,featured_media,content");
  });

  it("maps featured_media 0 to null", async () => {
    const post = await readWpPost("news.example.com", 7, (async () => json({ featured_media: 0, excerpt: { rendered: "" }, content: { rendered: "<p>a</p>" } })) as unknown as typeof fetch);
    expect(post).toEqual({ excerpt: "", text: "a", featuredMediaId: null });
  });

  it("answers null for a post WordPress does not have", async () => {
    expect(await readWpPost("news.example.com", 9, (async () => json({ code: "rest_post_invalid_id" }, 404)) as unknown as typeof fetch)).toBeNull();
    expect(await readWpPost("news.example.com", 9, (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch)).toBeNull();
    expect(await readWpPost("news.example.com", 9, (async () => { throw new Error("down"); }) as unknown as typeof fetch)).toBeNull();
  });

  it("refuses a site address that is private", async () => {
    const f = vi.fn();
    expect(await readWpPost("127.0.0.1", 1, f as unknown as typeof fetch)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("reads a featured image's source_url", async () => {
    const f = vi.fn(async () => json({ source_url: "https://news.example.com/wp-content/uploads/a.jpg", mime_type: "image/jpeg" }));
    expect(await featuredImageUrl("news.example.com", 55, f as unknown as typeof fetch)).toBe("https://news.example.com/wp-content/uploads/a.jpg");
    expect(f.mock.calls[0][0]).toBe("https://news.example.com/wp-json/wp/v2/media/55?_fields=source_url,mime_type");
    expect(await featuredImageUrl("news.example.com", 56, (async () => json({}, 404)) as unknown as typeof fetch)).toBeNull();
  });
});
