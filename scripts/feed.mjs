// Hugo 构建后仅处理 RSS 条目的 HTML，保留频道、GUID 与样式表。
import { readFile, writeFile } from "node:fs/promises";
import { load } from "cheerio";
import parseSrcset from "parse-srcset";

function clean(html, base) {
  const $ = load(html, {}, false);
  $("a.heading-anchor,.code-block-header,pre span.ln,pre span.lnt").remove();
  $(".code-block").each((_, block) => {
    const pre = $(block).find("pre");
    if (pre.length !== 1) throw new Error(`Unexpected code block in ${base}`);
    $(block).replaceWith(pre);
  });
  $("[data-pagefind-ignore]").removeAttr("data-pagefind-ignore");
  $("[data-lightbox-src]").removeAttr("data-lightbox-src");
  $("a.lightbox-trigger").removeClass("lightbox-trigger");
  $("[tabindex]").removeAttr("tabindex");
  const absolute = (value) => new URL(value, base).href;
  for (const name of ["href", "src", "poster"]) {
    $(`[${name}]`).attr(name, (_, value) => absolute(value));
  }
  $("[srcset]").attr("srcset", (_, value) => parseSrcset(value).map(({ url, w, h, d }) => {
    const parts = [absolute(url)];
    if (w) parts.push(`${w}w`);
    if (h) parts.push(`${h}h`);
    if (d !== undefined) parts.push(`${d}x`);
    return parts.join(" ");
  }).join(", "));
  return $.html();
}

const path = process.argv[2] || "public/rss.xml";
const xml = load(await readFile(path, "utf8"), { xml: true });
for (const item of xml("channel > item")) {
  const base = xml(item).children("link").text();
  xml(item).children("description,content\\:encoded").each((_, field) => {
    xml(field).text(clean(xml(field).text(), base));
  });
}
await writeFile(path, xml.xml());
