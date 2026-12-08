import { ConnectionError, ReadTransport, id, limit, object, parseJson } from './http.ts';

export type Stock = { code: string; market: 'SH' | 'SZ' };
const QUOTE = 'https://d.10jqka.com.cn';
const COMMUNITY = 'https://c.10jqka.com.cn';

function stockKey(stock: Stock) {
  if (!/^\d{6}$/.test(stock.code) || !['SH', 'SZ'].includes(stock.market)) throw new ConnectionError('invalid_stock');
  // First version covers SH/SZ A-shares only; indexes and other exchanges are not guessed.
  if (!(stock.market === 'SH' ? /^6\d{5}$/ : /^(00|30)\d{4}$/).test(stock.code)) throw new ConnectionError('stock_market_mismatch');
  return `${stock.market}:${stock.code}`;
}
function number(value: unknown): number | null {
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value)) return null;
  const n = Number(value); return Number.isFinite(n) ? n : null;
}
function plain(value: unknown): string {
  return typeof value === 'string' ? value.replace(/<br\s*\/?\s*>/gi, '\n').replace(/<[^>]*>/g, '') : '';
}

export function parseQuote(body: string, stock: Stock, fetchedAt = new Date().toISOString()) {
  stockKey(stock);
  const prefix = `quotebridge_v2_realhead_hs_${stock.code}_last(`;
  const value = body.trim().replace(/;$/, '');
  if (!value.startsWith(prefix) || !value.endsWith(')')) throw new ConnectionError('unexpected_quote_wrapper');
  const data = object(object(parseJson(value.slice(prefix.length, -1))).items);
  if (data['5'] !== stock.code || data.marketid !== (stock.market === 'SH' ? '17' : '33')) throw new ConnectionError('quote_stock_mismatch');
  // `time` is the page's server clock and advances even after the close.
  const time = typeof data.updateTime === 'string' ? data.updateTime.trim().match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})(:\d{2})?$/) : null;
  const sourceTime = time ? `${time[1]}T${time[2]}${time[3]??':00'}+08:00` : null;
  const last = number(data['10']);
  if (last === null || last <= 0) throw new ConnectionError('quote_price_missing');
  return { source: 'tonghuashun', stock: stockKey(stock), name: String(data.name ?? ''),
    last, previousClose: number(data['6']), open: number(data['7']), high: number(data['8']), low: number(data['9']),
    sourceTime, fetchedAt, marketStatus: String(data.stockStatus ?? ''),
    freshness: sourceTime && !/闭市|休市|停牌|未开市/.test(String(data.stockStatus)) && Date.parse(fetchedAt) - Date.parse(sourceTime) >= -60_000 &&
      Date.parse(fetchedAt) - Date.parse(sourceTime) <= 120_000 ? 'recent' : 'unknown_or_delayed',
  };
}

export class TonghuashunConnection {
  #http: ReadTransport;
  constructor(options: { maxRequests?: number; fetcher?: typeof fetch } = {}) {
    this.#http = new ReadTransport({ origins: [QUOTE, COMMUNITY], ...options,
      headers: { Referer: 'https://t.10jqka.com.cn/' } });
  }
  get usage() { return this.#http.usage; }
  stop() { this.#http.stop(); }
  async quote(stock: Stock) {
    stockKey(stock);
    return parseQuote(await this.#http.text(new URL(`/v2/realhead/hs_${stock.code}/last.js`, QUOTE)), stock);
  }
  async community(stock: Stock, count = 5, page = 1) {
    stockKey(stock); limit(count);
    if(!Number.isSafeInteger(page)||page<1||page>100)throw new ConnectionError('community_page_invalid');
    if(count>15)throw new ConnectionError('community_page_limit');
    const url = new URL('/lgt/post/open/api/forum/content/v1/hot_feed', COMMUNITY);
    const marketId = stock.market === 'SH' ? '17' : '33';
    url.search = new URLSearchParams({ code: stock.code, market_id: marketId, page: String(page), page_size: String(count) }).toString();
    const response = await this.#http.json(url);
    if (response.status_code !== 0) throw new ConnectionError(`tonghuashun_${response.status_code ?? 'bad_status'}`);
    const data = object(response.data);
    if (!Array.isArray(data.feed)) throw new ConnectionError('unexpected_schema');
    // The endpoint mixes unrelated recommendations with the requested stock. Only an explicit
    // publication tag binds a post to this stock's discussion area.
    const matched = data.feed.filter((raw: any) => Array.isArray(raw.tag?.tags) && raw.tag.tags.some((tag: any) =>
      tag.code === stock.code && String(tag.market) === marketId && tag.publish_forum === true));
    return { source: 'tonghuashun', stock: stockKey(stock), ranking: 'hot', page, coverage:{returned:data.feed.length,nextPage:data.feed.length===count?page+1:null,onlyExplicitStockTags:true}, fetchedAt: new Date().toISOString(),
      received: data.feed.length, excludedUnbound: data.feed.length - matched.length,
      items: matched.slice(0, count).map((raw: any) => ({
        postId: id(raw.info.id), authorId: id(raw.author.id), timestamp: raw.info.ctime, url:raw.info.jump_url,
        text: plain(raw.abstract?.content || raw.title?.content), untrusted: true,
        comments: (Array.isArray(raw.comment?.comments) ? raw.comment.comments : []).slice(0, 3).map((c: any) => ({
          authorId: id(c.uid), text: plain(c.content), untrusted: true,
        })),
      })) };
  }
}
