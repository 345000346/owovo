<?xml version="1.0" encoding="utf-8"?>
<xsl:stylesheet version="3.0"
  xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns:atom="http://www.w3.org/2005/Atom">
  <xsl:output method="html" version="1.0" encoding="UTF-8" indent="yes"/>
  <xsl:template match="/">
    <html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN">
      <head>
        <meta charset="utf-8"/>
        <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
        <title><xsl:value-of select="/rss/channel/title"/> — RSS 订阅</title>
        <style>
          :root {
            color-scheme: light dark;
            --bg: light-dark(hsl(69, 16%, 92%), hsl(105, 10%, 8%));
            --lower: light-dark(hsl(73, 15%, 88%), hsl(100, 10%, 11%));
            --border: light-dark(hsl(80, 11%, 78%), hsl(100, 9%, 19%));
            --muted: light-dark(hsl(90, 5%, 38%), hsl(84, 7%, 60%));
            --text: light-dark(hsl(86, 10%, 14%), hsl(71, 15%, 86%));
            --accent: light-dark(hsl(8, 58%, 40%), hsl(13, 62%, 66%));
          }
          * { box-sizing: border-box; }
          body {
            margin: 0;
            padding: 3rem 1.25rem 4rem;
            background: var(--bg);
            color: var(--text);
            font-family: "Iowan Old Style", Georgia, "Songti SC", "Noto Serif CJK SC", system-ui, "PingFang SC", "Microsoft YaHei UI", serif;
            line-height: 1.8;
          }
          .wrap { max-width: 44rem; margin: 0 auto; }
          .banner {
            padding-bottom: 1.5rem;
            margin-bottom: 2rem;
            border-bottom: 1px solid var(--border);
          }
          .banner h1 { margin: 0 0 0.4rem; font-size: 1.5rem; font-weight: 600; }
          .banner p { margin: 0.35rem 0; color: var(--muted); font-size: 0.95rem; }
          .feed-url {
            display: inline-block;
            margin-top: 0.5rem;
            padding: 0.2rem 0.5rem;
            border: 1px solid var(--border);
            background: var(--lower);
            font-family: ui-monospace, Menlo, Consolas, monospace;
            font-size: 0.85rem;
            color: var(--accent);
          }
          .items { list-style: none; margin: 0; padding: 0; }
          .item {
            display: flex;
            align-items: baseline;
            justify-content: space-between;
            gap: 1rem;
            padding: 0.75rem 0;
            border-bottom: 1px solid var(--border);
          }
          .item a { color: var(--text); text-decoration: none; font-size: 1rem; }
          .item a:hover { color: var(--accent); }
          .meta { font-size: 0.8rem; color: var(--muted); white-space: nowrap; }
          .back { display: inline-block; margin-top: 0.75rem; color: var(--accent); text-decoration: underline; text-underline-offset: 0.2em; font-size: 0.9rem; }
        </style>
      </head>
      <body>
        <main class="wrap">
          <section class="banner">
            <h1><xsl:value-of select="/rss/channel/title"/> · RSS 订阅源</h1>
            <p><xsl:value-of select="/rss/channel/description"/></p>
            <p>复制下方订阅地址添加到任意 RSS 阅读器即可接收全文更新：</p>
            <code class="feed-url"><xsl:value-of select="/rss/channel/atom:link/@href"/></code>
            <div>
              <a class="back">
                <xsl:attribute name="href"><xsl:value-of select="/rss/channel/link"/></xsl:attribute>
                返回博客首页
              </a>
            </div>
          </section>
          <ul class="items">
            <xsl:for-each select="/rss/channel/item">
              <li class="item">
                <a>
                  <xsl:attribute name="href"><xsl:value-of select="link"/></xsl:attribute>
                  <xsl:value-of select="title"/>
                </a>
                <span class="meta">
                  <xsl:value-of select="substring(pubDate, 1, 16)"/>
                </span>
              </li>
            </xsl:for-each>
          </ul>
        </main>
      </body>
    </html>
  </xsl:template>
</xsl:stylesheet>
