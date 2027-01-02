/** Pagefind 查询与分批取数：按需加载索引，加载失败可重试。 */
export const BATCH_SIZE = 12;

let pagefindPromise = null;

function loadPagefind() {
  if (!pagefindPromise) {
    pagefindPromise = import("/pagefind/pagefind.js").catch((error) => {
      pagefindPromise = null;
      throw error;
    });
  }
  return pagefindPromise;
}

export async function searchArticles(query) {
  const pagefind = await loadPagefind();
  const { results } = await pagefind.search(query);
  return results;
}

export function fetchResultBatch(results, start, count = BATCH_SIZE) {
  const batch = results.slice(start, start + count);
  return Promise.all(batch.map((entry) => entry.data()));
}
