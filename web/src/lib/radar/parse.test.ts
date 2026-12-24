import { describe, it, expect } from "vitest";
import { decodeEntities, parseAtom, parseHtmlIndex, parseRss, textOf } from "./parse";

describe("text helpers", () => {
  it("decodes entities and strips tags, CDATA and escaped HTML", () => {
    expect(decodeEntities("We&#x27;re &amp; you&#8217;re &hellip; &bogus;")).toBe("We're & you’re … &bogus;");
    expect(textOf("<![CDATA[<p>Agents <b>plan</b></p>]]>")).toBe("Agents plan");
    expect(textOf("&lt;p&gt;Multi-agent &amp;amp; tools&lt;/p&gt;")).toBe("Multi-agent & tools");
  });
});

describe("parseRss", () => {
  it("reads items with link, date and description, skipping broken ones", () => {
    const xml = `<?xml version="1.0"?><rss><channel><title>Blog</title>
      <item><title><![CDATA[Introducing agent evals]]></title><link>https://openai.com/index/agent-evals/</link>
        <pubDate>Mon, 21 Dec 2026 17:00:00 GMT</pubDate><description><![CDATA[<p>How we evaluate <b>agents</b>.</p>]]></description></item>
      <item><title>No link</title></item>
      <item><title>Bad scheme</title><link>javascript:alert(1)</link></item>
      <item><title>Guid only</title><guid>https://example.org/post</guid><pubDate>not a date</pubDate></item>
    </channel></rss>`;
    expect(parseRss(xml)).toEqual([
      { url: "https://openai.com/index/agent-evals/", title: "Introducing agent evals", published: new Date("2026-12-21T17:00:00Z"), snippet: "How we evaluate agents." },
      { url: "https://example.org/post", title: "Guid only", published: null, snippet: "" },
    ]);
  });
});

describe("parseAtom", () => {
  it("reads GitHub release and arXiv entries", () => {
    const github = `<feed><entry><id>tag:github.com,2008:Repository/1/2026-11-25</id><updated>2026-11-25T10:00:00Z</updated>
      <link rel="alternate" type="text/html" href="https://github.com/modelcontextprotocol/modelcontextprotocol/releases/tag/2026-11-25"/>
      <title>2026-11-25</title><content type="html">&lt;p&gt;Adds tasks &amp;amp; elicitation&lt;/p&gt;</content></entry></feed>`;
    expect(parseAtom(github)).toEqual([{
      url: "https://github.com/modelcontextprotocol/modelcontextprotocol/releases/tag/2026-11-25", title: "2026-11-25",
      published: new Date("2026-11-25T10:00:00Z"), snippet: "Adds tasks & elicitation",
    }]);
    const arxiv = `<feed><entry><id>http://arxiv.org/abs/2612.01234v1</id><published>2026-12-20T18:00:00Z</published>
      <title>Orchestrating   Critic Agents</title><summary>  We study critic agents in
      multi-agent pipelines. </summary><link href="http://arxiv.org/abs/2612.01234v1" rel="alternate" type="text/html"/>
      <link title="pdf" href="http://arxiv.org/pdf/2612.01234v1" rel="related" type="application/pdf"/></entry></feed>`;
    expect(parseAtom(arxiv)).toEqual([{
      url: "http://arxiv.org/abs/2612.01234v1", title: "Orchestrating Critic Agents", published: new Date("2026-12-20T18:00:00Z"),
      snippet: "We study critic agents in multi-agent pipelines.",
    }]);
  });
});

describe("parseHtmlIndex", () => {
  it("finds article links by path, titled by their heading, and skips category links", () => {
    const html = `
      <a class="link" href="/news/announcements">Announcements</a>
      <a class="media" tabindex="-1" href="/news/agent-skills"><img alt="x"/></a>
      <a class="tile" href="/news/agent-skills"><h3 class="h">Donating agent skills to the foundation</h3><p class="s">We&#x27;re donating Agent Skills.</p></a>
      <a href="https://www.anthropic.com/research/effective-harnesses">Effective harnesses for long-running agents</a>
      <a href="/research/team/interpretability">Interpretability team page link</a>
      <a href="/news/">News home link text here</a>
      <a href="https://other.example/news/x">Another site's news item title</a>`;
    expect(parseHtmlIndex(html, "https://www.anthropic.com/news", "/news/")).toEqual([
      { url: "https://www.anthropic.com/news/agent-skills", title: "Donating agent skills to the foundation", published: null, snippet: "We're donating Agent Skills." },
      { url: "https://other.example/news/x", title: "Another site's news item title", published: null, snippet: "" },
    ]);
    expect(parseHtmlIndex(html, "https://www.anthropic.com/engineering", "/research/", ["/research/team/"]).map((i) => i.url)).toEqual([
      "https://www.anthropic.com/research/effective-harnesses",
    ]);
  });
});
