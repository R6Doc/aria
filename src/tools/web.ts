import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { truncate, type Tool } from './registry.js';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const MAX_BYTES = 5 * 1024 * 1024;
const PAGE_CHARS = 20_000;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Readable text from HTML: drops scripts/styles/navigation chrome, keeps headings, list items and links. */
export function htmlToText(html: string, base?: string): { title: string; text: string } {
  const title = decodeEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim());
  let body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html;
  // Prefer the main content when the page marks it.
  const main = body.match(/<(main|article)[^>]*>([\s\S]*?)<\/\1>/i)?.[2];
  if (main && main.length > 500) body = main;
  body = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe|template)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, t) => `\n\n${'#'.repeat(Number(n))} ${t}\n\n`)
    .replace(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, t: string) => {
      const label = t.replace(/<[^>]+>/g, '').trim();
      if (!label || href.startsWith('#') || href.startsWith('javascript:')) return label;
      let abs = href;
      try {
        abs = base ? new URL(href, base).toString() : href;
      } catch {}
      return `[${label}](${abs})`;
    })
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|tr|table|ul|ol|blockquote|pre|dd|dt)>/gi, '\n')
    .replace(/<t[dh][^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, '');
  const text = decodeEntities(body)
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text };
}

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

/** Parse DuckDuckGo Lite results (no API key needed). */
export function parseDuckDuckGoLite(html: string): SearchResult[] {
  const out: SearchResult[] = [];
  const re = /<a[^>]*href="([^"]+)"[^>]*class='result-link'[^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=class='result-link'|$)/g;
  for (const m of html.matchAll(re)) {
    let url = decodeEntities(m[1]);
    const redirect = url.match(/[?&]uddg=([^&]+)/);
    if (redirect) url = decodeURIComponent(redirect[1]);
    if (url.startsWith('//')) url = 'https:' + url;
    if (/duckduckgo\.com\/y\.js|ad_domain=/.test(url)) continue; // sponsored
    const snippet = m[3].match(/class='result-snippet'[^>]*>([\s\S]*?)<\/td>/)?.[1] ?? '';
    const clean = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    out.push({ title: clean(m[2]), url, snippet: clean(snippet) });
  }
  return out;
}

async function braveSearch(query: string, key: string, count: number, signal?: AbortSignal): Promise<SearchResult[]> {
  const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${count}`, {
    headers: { Accept: 'application/json', 'X-Subscription-Token': key },
    signal,
  });
  if (!res.ok) throw new Error(`Brave Search returned ${res.status}`);
  const body = (await res.json()) as { web?: { results?: { title: string; url: string; description?: string }[] } };
  return (body.web?.results ?? []).map((r) => ({ title: r.title, url: r.url, snippet: decodeEntities((r.description ?? '').replace(/<[^>]+>/g, '')) }));
}

export const webSearchTool: Tool<{ query: string; count?: number }> = {
  name: 'web_search',
  description:
    'Search the web. Returns titles, URLs and snippets. Use it for anything current or that you are not sure about ' +
    '(news, prices, releases, documentation, facts). Then open the most relevant results with web_fetch. ' +
    'Write specific queries; include the year for recent topics.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string' },
      count: { type: 'number', description: 'Number of results (default 8, max 15).' },
    },
    required: ['query'],
  },
  permission: 'safe',
  summary: (a) => `Search the web: ${a.query}`,
  async execute(a, ctx) {
    const query = String(a.query ?? '').trim();
    if (!query) return { ok: false, output: 'query is empty' };
    const count = Math.min(15, Math.max(1, Number(a.count) || 8));
    const signal = AbortSignal.any([AbortSignal.timeout(20_000), ...(ctx.signal ? [ctx.signal] : [])]);
    try {
      let results: SearchResult[];
      if (ctx.config.braveApiKey) {
        results = await braveSearch(query, ctx.config.braveApiKey, count, signal);
      } else {
        const res = await fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, { headers: { 'User-Agent': UA }, signal });
        const html = await res.text();
        // DuckDuckGo answers automated traffic with a 202 "anomaly" challenge page instead of results.
        if (!res.ok || res.status === 202 || /anomaly/i.test(html)) {
          return {
            ok: false,
            output:
              'Web search is unavailable right now: DuckDuckGo is rate-limiting automated searches. Do not retry the search. ' +
              'If you know a reliable source for the answer (official site, docs, Wikipedia), open it directly with web_fetch; otherwise tell the user. ' +
              '(The user can set braveApiKey in ~/.aria/settings.json for reliable search.)',
          };
        }
        results = parseDuckDuckGoLite(html);
      }
      if (!results.length) return { ok: true, output: `No results for "${query}".` };
      const lines = results.slice(0, count).map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? `\n   ${r.snippet}` : ''}`);
      return { ok: true, output: lines.join('\n\n') };
    } catch (e) {
      return { ok: false, output: `Search failed: ${(e as Error).message}` };
    }
  },
};

export const webFetchTool: Tool<{ url: string; offset?: number }> = {
  name: 'web_fetch',
  description:
    'Open a web page (or plain-text/JSON URL) and return its readable text with links. Long pages are returned in ' +
    `chunks of ${PAGE_CHARS} characters; pass offset to read further. Image URLs are shown to you as images.`,
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Full http(s) URL.' },
      offset: { type: 'number', description: 'Character offset to continue reading a long page (default 0).' },
    },
    required: ['url'],
  },
  permission: 'confirm',
  summary: (a) => `Fetch ${a.url}${a.offset ? ` (from ${a.offset})` : ''}`,
  async execute(a, ctx) {
    let url: URL;
    try {
      url = new URL(String(a.url));
    } catch {
      return { ok: false, output: `Not a valid URL: ${a.url}` };
    }
    if (!/^https?:$/.test(url.protocol)) return { ok: false, output: 'Only http and https URLs are supported.' };
    const signal = AbortSignal.any([AbortSignal.timeout(30_000), ...(ctx.signal ? [ctx.signal] : [])]);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.8' }, signal, redirect: 'follow' });
      const type = res.headers.get('content-type') ?? '';
      const len = Number(res.headers.get('content-length') ?? 0);
      if (len > MAX_BYTES) return { ok: false, output: `Response is too large (${Math.round(len / 1024 / 1024)} MB).` };
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_BYTES) return { ok: false, output: `Response is too large (${Math.round(buf.length / 1024 / 1024)} MB).` };
      const status = res.ok ? '' : ` (HTTP ${res.status})`;

      if (/^image\/(png|jpeg|gif|webp)/.test(type)) {
        const ext = type.split('/')[1].replace('jpeg', 'jpg').split(';')[0];
        const file = path.join(os.tmpdir(), `aria-web-${Date.now()}.${ext}`);
        fs.writeFileSync(file, buf);
        return { ok: res.ok, output: `Image from ${res.url}${status} is attached in the next message.`, images: [file] };
      }
      if (/application\/pdf/.test(type)) return { ok: false, output: 'This URL is a PDF, which web_fetch cannot read. Download it with bash (curl) and extract its text instead.' };

      const raw = buf.toString('utf8');
      let title = '';
      let text = raw;
      if (/html|xml/.test(type) || /^\s*<(!doctype|html)/i.test(raw)) ({ title, text } = htmlToText(raw, res.url));
      const offset = Math.max(0, Number(a.offset) || 0);
      const chunk = text.slice(offset, offset + PAGE_CHARS);
      const more = offset + PAGE_CHARS < text.length ? `\n\n[${text.length - offset - PAGE_CHARS} more characters; call web_fetch with offset ${offset + PAGE_CHARS} to continue]` : '';
      const head = `${res.url}${status}${title ? `\nTitle: ${title}` : ''}\n\n`;
      return { ok: res.ok, output: truncate(head + (chunk || '(no readable text on this page)') + more) };
    } catch (e) {
      return { ok: false, output: `Could not fetch ${url}: ${(e as Error).message}` };
    }
  },
};
