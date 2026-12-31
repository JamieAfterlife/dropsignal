#!/usr/bin/env node
/**
 * Standalone DropSignal NZ & AU central concert scraper for GitHub Actions.
 *
 * Outputs:
 *   <out>/au-concerts.json
 *   <out>/nz-concerts.json
 *
 * Zero required dependencies: runs all HTTP scrapers with native Node `fetch`,
 * and automatically unlocks JS-rendered AU sites (Oztix, Corner Hotel,
 * Northcote Theatre, 170 Russell, Live Nation AU) when `playwright` is installed.
 *
 * Usage:
 *   node scripts/scrape-concerts.mjs --out=feeds --country=ALL
 */

import fs from 'node:fs/promises';
import path from 'node:path';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v = 'true'] = a.replace(/^--/, '').split('=');
    return [k, v];
  }),
);
const outDir = path.resolve(args.get('out') || 'feeds');
const targetCountry = (args.get('country') || 'ALL').toUpperCase();
const todayIso = new Date().toISOString().slice(0, 10);

const MONTHS = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const AU_SUBURBS = [
  ['Melbourne', /^(?:fitzroy|collingwood|richmond|st\.?\s*kilda|brunswick|footscray|south\s+yarra|northcote|abbotsford|cremorne|thornbury|prahran|windsor|carlton|coburg|flemington|docklands|southbank|kensington)$/i],
  ['Sydney', /^(?:newtown|marrickville|enmore|surry\s+hills|moore\s+park|parramatta|alexandria|chippendale|darlinghurst|redfern|camperdown|potts\s+point|kings\s+cross|bondi|manly|sydney\s+olympic\s+park|homebush|rozelle|balmain|leichhardt|barangaroo|pyrmont)$/i],
  ['Brisbane', /^(?:fortitude\s+valley|west\s+end|south\s+bank|bowen\s+hills|newstead|milton|woolloongabba|paddington|teneriffe)$/i],
  ['Perth', /^(?:fremantle|northbridge|subiaco|leederville|mount\s+lawley|mt\.?\s*lawley|burswood|claremont|scarborough)$/i],
  ['Adelaide', /^(?:hindmarsh|bowden|norwood|thebarton|glenelg|port\s+adelaide)$/i],
  ['Hobart', /^(?:north\s+hobart|moonah|macquarie\s+point|battery\s+point)$/i],
  ['Canberra', /^(?:braddon|fyshwick|belconnen|woden|dickson|civic)$/i],
  ['Gold Coast', /^(?:surfers\s+paradise|broadbeach|burleigh\s+heads|burleigh|miami|coolangatta|southport|robina|carrara)$/i],
  ['Newcastle', /^(?:wickham|hamilton|mayfield|charlestown|newcastle\s+west|islington|merewether)$/i],
  ['Darwin', /^(?:parap|fannie\s+bay|mindil\s+beach)$/i],
];

const AU_STATE_TO_CAPITAL = {
  VIC: 'Melbourne',
  NSW: 'Sydney',
  QLD: 'Brisbane',
  WA: 'Perth',
  SA: 'Adelaide',
  TAS: 'Hobart',
  ACT: 'Canberra',
  NT: 'Darwin',
};

const NZ_ONLY_CITY_RE =
  /\b(?:auckland|wellington|christchurch|dunedin|tauranga|queenstown|napier|nelson|palmerston\s+north|new\s+plymouth|rotorua|whangarei|invercargill)\b/i;

function decode(str = '') {
  return String(str)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function norm(str = '') {
  return String(str)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function makeId(date, venue, title) {
  const v = norm(venue).replace(/^the\s+/, '').split(' ').slice(0, 2).join('-') || 'venue';
  const t = norm(title).split(' ')[0] || 'show';
  return `${date}:${v}:${t}`.slice(0, 120);
}

function normalizeAuCity(raw = '') {
  const cleaned = raw
    .trim()
    .replace(/,?\s+\b(?:NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\b(?:\s+\d{4})?$/i, '')
    .replace(/,?\s+\bAustralia\b$/i, '')
    .replace(/,?\s+\d{4}$/, '')
    .trim();
  if (!cleaned) return 'Sydney';
  for (const [city, re] of AU_SUBURBS) {
    if (re.test(cleaned)) return city;
  }
  return cleaned;
}

function inferAuState(city = '', fallback = '') {
  const blob = `${city} ${fallback}`;
  if (/\b(?:melbourne|geelong|bendigo|ballarat|torquay|fitzroy|collingwood|northcote|st\.?\s*kilda|brunswick|richmond)\b/i.test(blob)) return 'VIC';
  if (/\b(?:sydney|newcastle|wollongong|byron\s+bay|newtown|marrickville|enmore|moore\s+park|surry\s+hills)\b/i.test(blob)) return 'NSW';
  if (/\b(?:brisbane|gold\s+coast|cairns|townsville|fortitude\s+valley|west\s+end|broadbeach)\b/i.test(blob)) return 'QLD';
  if (/\b(?:perth|fremantle|northbridge|subiaco|leederville)\b/i.test(blob)) return 'WA';
  if (/\b(?:adelaide|hindmarsh|bowden|norwood|thebarton)\b/i.test(blob)) return 'SA';
  if (/\b(?:hobart|launceston|north\s+hobart)\b/i.test(blob)) return 'TAS';
  if (/\b(?:canberra|braddon|fyshwick)\b/i.test(blob)) return 'ACT';
  if (/\b(?:darwin|alice\s+springs)\b/i.test(blob)) return 'NT';
  const m = /\b(NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\b/i.exec(blob);
  return m ? m[1].toUpperCase() : 'NSW';
}

function parseHumanDate(raw = '') {
  const m = /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/.exec(raw);
  if (!m) return null;
  const mm = MONTHS[m[2].toLowerCase()];
  return mm ? `${m[3]}-${mm}-${m[1].padStart(2, '0')}` : null;
}

function inferYearDate(day, monthStr) {
  const mm = MONTHS[String(monthStr || '').trim().toLowerCase()];
  if (!mm || day < 1 || day > 31) return null;
  const y = new Date().getUTCFullYear();
  const dd = String(day).padStart(2, '0');
  const ts = Date.parse(`${y}-${mm}-${dd}T00:00:00Z`);
  if (Number.isNaN(ts)) return null;
  const year = ts < Date.now() - 14 * 86400000 ? y + 1 : y;
  return `${year}-${mm}-${dd}`;
}

async function fetchText(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,*/*' } });
    return res.ok ? await res.text() : '';
  } catch {
    return '';
  }
}

async function fetchJson(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

function extractJsonLd(html, source, defaultVenue, defaultCity, baseUrl, country) {
  const out = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let parsed;
    try {
      parsed = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    const nodes = [];
    const walk = (item) => {
      if (!item || typeof item !== 'object') return;
      if (Array.isArray(item)) return item.forEach(walk);
      if (Array.isArray(item['@graph'])) item['@graph'].forEach(walk);
      const types = Array.isArray(item['@type']) ? item['@type'] : [item['@type']];
      if (types.some((t) => typeof t === 'string' && /event/i.test(t))) nodes.push(item);
    };
    walk(parsed);
    for (const ev of nodes) {
      const title = decode(ev.name || '');
      const dm = /^(\d{4}-\d{2}-\d{2})/.exec(String(ev.startDate || ''));
      if (!title || !dm) continue;
      const loc = ev.location || {};
      const addr = loc.address || {};
      const venue = decode(loc.name || defaultVenue);
      const rawCity = decode(addr.addressLocality || addr.addressRegion || defaultCity);
      const city = country === 'AU' ? normalizeAuCity(rawCity) : rawCity || defaultCity;
      const region = country === 'AU' ? inferAuState(city, addr.addressRegion || '') : 'North Island';
      const performers = Array.isArray(ev.performer) ? ev.performer : ev.performer ? [ev.performer] : [];
      const names = performers.map((p) => (typeof p === 'string' ? p : p?.name || '')).filter(Boolean);
      const offer = Array.isArray(ev.offers) ? ev.offers[0] : ev.offers;
      let ticketUrl = String(offer?.url || ev.url || baseUrl).trim();
      if (ticketUrl.startsWith('/')) ticketUrl = new URL(ticketUrl, baseUrl).toString();
      const img =
        typeof ev.image === 'string'
          ? ev.image
          : Array.isArray(ev.image) && typeof ev.image[0] === 'string'
            ? ev.image[0]
            : ev.image?.url || null;
      out.push({
        id: makeId(dm[1], venue, title),
        title,
        lineup_text: [title, ...names].filter(Boolean).join(' · ').slice(0, 2000),
        venue,
        city,
        region,
        event_date: dm[1],
        event_time: (/T(\d{2}:\d{2})/.exec(String(ev.startDate || '')) || [])[1] || null,
        ticket_url: ticketUrl,
        source,
        image_url: img && !img.endsWith('/') ? img : null,
        country,
      });
    }
  }
  return out;
}

function parseEventfinda(html, defaultCity, country) {
  const out = [];
  const baseUrl = country === 'AU' ? 'https://www.eventfinda.com.au' : 'https://www.eventfinda.co.nz';
  for (const block of html.split('class="card h-event').slice(1)) {
    const titleM = /<h2 class="card-title[^"]*">\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    const dateM = /<span class="value-title"[^>]*title="(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/i.exec(block);
    if (!titleM || !dateM) continue;
    const href = titleM[1].trim();
    const title = decode(titleM[2].replace(/<[^>]+>/g, ''));
    const venueM = /<a[^>]*class="location"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    const imgM = /data-src="([^"]+)"/i.exec(block);
    const venue = venueM ? decode(venueM[1]) : `${defaultCity} Venue`;
    const city = country === 'AU' ? normalizeAuCity(defaultCity) : defaultCity;
    out.push({
      id: makeId(dateM[1], venue, title),
      title,
      lineup_text: title,
      venue,
      city,
      region: country === 'AU' ? inferAuState(city, venue) : 'North Island',
      event_date: dateM[1],
      event_time: dateM[2] || null,
      ticket_url: href.startsWith('http') ? href : `${baseUrl}${href}`,
      source: 'eventfinda',
      image_url: imgM ? decode(imgM[1]) : null,
      country,
    });
  }
  return out;
}

function parseDalIndex(html) {
  const out = [];
  const seen = new Set();
  for (const b of html.split('<div role="listitem" class="w-dyn-item">').slice(1)) {
    const hrefM = /href="(\/tours\/[^"#?]+)"/i.exec(b);
    const titleM = /<h5[^>]*class="[^"]*tour-header[^"]*"[^>]*>([\s\S]*?)<\/h5>/i.exec(b);
    const dateM = /fs-list-field="date"[^>]*>([\s\S]*?)<\/h5>/i.exec(b);
    if (!hrefM || !titleM || !dateM) continue;
    const slug = hrefM[1].trim();
    if (seen.has(slug)) continue;
    const title = decode(titleM[1].replace(/<[^>]+>/g, ''));
    const startDate = parseHumanDate(decode(dateM[1].replace(/<[^>]+>/g, '')));
    if (!title || !startDate) continue;
    const imgM = /<img[^>]*src="([^"]+)"[^>]*class="tour-thumb"/i.exec(b);
    seen.add(slug);
    out.push({
      slug,
      url: `https://www.destroyalllines.com${slug}`,
      title,
      startDate,
      imageUrl: imgM ? decode(imgM[1]) : null,
    });
  }
  return out;
}

function parseDalTour(html, tour, country) {
  const out = [];
  for (const item of html.split('class="date-item').slice(1)) {
    const headers = [...item.matchAll(/<div[^>]*class="[^"]*date-header[^"]*"[^>]*>([\s\S]*?)<\/div>/gi)].map((m) =>
      decode(m[1].replace(/<[^>]+>/g, '')),
    );
    const eventDate = headers.map(parseHumanDate).find(Boolean);
    if (!eventDate) continue;
    const showBlock = /class="showname-block"([\s\S]*?)class="venue-block"/i.exec(item);
    const venueBlock = /class="venue-block"([\s\S]*?)<\/div>\s*<\/div>/i.exec(item);
    const rawCity = showBlock
      ? decode((/<div[^>]*class="[^"]*show-name[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(showBlock[1]) || [])[1] || '')
      : '';
    const venue = venueBlock
      ? decode((/<div[^>]*class="[^"]*show-name[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(venueBlock[1]) || [])[1] || '')
      : `${rawCity || country} Venue`;
    const isNz = NZ_ONLY_CITY_RE.test(rawCity);
    if ((isNz ? 'NZ' : 'AU') !== country) continue;
    const city = country === 'AU' ? normalizeAuCity(rawCity || 'Sydney') : rawCity || 'Auckland';
    const supportM = /<div[^>]*class="[^"]*support[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(item);
    const support = supportM
      ? decode(supportM[1].replace(/<br\s*\/?>/gi, ' · ').replace(/<[^>]+>/g, ' '))
          .replace(/\b(?:VENUE\s+UPGRADE|NEW\s+VENUE|ALL\s+TICKETS\s+REMAIN\s+VALID[^·]*|SOLD\s+OUT|SELLING\s+FAST)\b/gi, '')
          .replace(/^with\s+/i, '')
          .trim()
      : '';
    let ticketUrl = tour.url;
    const btns = /class="desktop-buttons"([\s\S]*?)(?:<\/div>\s*<\/div>|$)/i.exec(item)?.[1] || item;
    for (const a of btns.matchAll(/<a[^>]*href="(https?:\/\/[^"]+)"/gi)) {
      if (!/facebook\.com/i.test(a[1])) {
        ticketUrl = decode(a[1]);
        break;
      }
    }
    out.push({
      id: makeId(eventDate, venue, tour.title),
      title: tour.title,
      lineup_text: [tour.title, support].filter(Boolean).join(' · ').slice(0, 2000),
      venue,
      city,
      region: country === 'AU' ? inferAuState(city, venue) : 'North Island',
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl,
      source: 'destroyalllines',
      image_url: tour.imageUrl,
      country,
    });
  }
  return out;
}

async function scrapePlaywrightPages(country) {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    console.log(`[playwright] not installed — skipping JS-rendered ${country} sites`);
    return [];
  }

  const results = [];
  const targets =
    country === 'AU'
      ? [
          { source: 'oztix', url: 'https://www.oztix.com.au/search?category=music', venue: 'AU Venue', city: 'Brisbane' },
          { source: 'cornerhotel', url: 'https://cornerhotel.com/gigs/', venue: 'Corner Hotel', city: 'Melbourne' },
          { source: 'northcotetheatre', url: 'https://northcotetheatre.com/events/', venue: 'Northcote Theatre', city: 'Melbourne' },
          { source: '170russell', url: 'https://170russell.com/events/', venue: '170 Russell', city: 'Melbourne' },
          { source: 'livenation', url: 'https://www.livenation.com.au/event/allevents', venue: 'AU Venue', city: 'Sydney' },
        ]
      : [];

  if (targets.length === 0) return [];
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ userAgent: UA });
    for (const t of targets) {
      try {
        console.log(`[playwright] scraping ${t.source}: ${t.url}`);
        await page.goto(t.url, { waitUntil: 'networkidle', timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(2000);
        const html = await page.content();
        const ld = extractJsonLd(html, t.source, t.venue, t.city, t.url, country);
        console.log(`[playwright] ${t.source} -> ${ld.length} JSON-LD events`);
        results.push(...ld);
      } catch (err) {
        console.warn(`[playwright] ${t.source} failed:`, err.message);
      }
    }
  } finally {
    await browser.close();
  }
  return results;
}

function dedupeConcerts(list) {
  const byId = new Map();
  for (const c of list) {
    if (!c || !c.event_date || c.event_date < todayIso) continue;
    const prev = byId.get(c.id);
    if (!prev) {
      byId.set(c.id, c);
      continue;
    }
    byId.set(c.id, {
      ...prev,
      lineup_text: c.lineup_text.length > prev.lineup_text.length ? c.lineup_text : prev.lineup_text,
      image_url: prev.image_url || c.image_url,
    });
  }
  return [...byId.values()].sort((a, b) => a.event_date.localeCompare(b.event_date));
}

async function scrapeCountry(country) {
  console.log(`\n=== Scraping ${country} concerts ===`);
  const all = [];

  if (country === 'AU') {
    // 1. Moshtix AU (pages 1..8 + festival searches)
    const moshUrls = [
      ...Array.from({ length: 8 }, (_, i) => `https://www.moshtix.com.au/v2/search?country=AU&category=music&Page=${i + 1}`),
      ...Array.from({ length: 4 }, (_, i) => `https://www.moshtix.com.au/v2/search?query=festival&country=AU&Page=${i + 1}`),
    ];
    const moshHtmls = await Promise.all(moshUrls.map(fetchText));
    for (const h of moshHtmls) all.push(...extractJsonLd(h, 'moshtix', 'AU Venue', 'Sydney', 'https://www.moshtix.com.au', 'AU'));

    // 2. Eventfinda AU cities & festivals
    const efCities = [
      ['sydney', 'Sydney'],
      ['sydney/page/2', 'Sydney'],
      ['melbourne', 'Melbourne'],
      ['melbourne/page/2', 'Melbourne'],
      ['brisbane', 'Brisbane'],
      ['perth', 'Perth'],
      ['adelaide', 'Adelaide'],
      ['hobart', 'Hobart'],
      ['canberra', 'Canberra'],
      ['gold-coast', 'Gold Coast'],
    ];
    const efHtmls = await Promise.all(
      efCities.map(([slug]) => fetchText(`https://www.eventfinda.com.au/concerts-gig-guide/events/${slug}`)),
    );
    efHtmls.forEach((h, i) => all.push(...parseEventfinda(h, efCities[i][1], 'AU')));

    // 3. ALL Destroy All Lines tours (no 50-subrequest limit!)
    const dalIndex = await fetchText('https://www.destroyalllines.com/tours');
    const dalTours = parseDalIndex(dalIndex).filter(
      (t) => t.startDate >= new Date(Date.now() - 21 * 86400000).toISOString().slice(0, 10),
    );
    console.log(`[dal] fetching all ${dalTours.length} active tours`);
    for (let i = 0; i < dalTours.length; i += 10) {
      const chunk = dalTours.slice(i, i + 10);
      const htmls = await Promise.all(chunk.map((t) => fetchText(t.url)));
      chunk.forEach((tour, j) => all.push(...parseDalTour(htmls[j], tour, 'AU')));
    }

    // 4. Music Festivals Australia (6 rolling months)
    const now = new Date();
    for (let mOff = 0; mOff < 6; mOff++) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + mOff, 1));
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const items = await fetchJson(
        `https://musicfestivalsaustralia.com/api/open/GetItemsByMonth?month=${mm}-${d.getUTCFullYear()}&collectionId=5d4522775fb5b6000175ac0f`,
      );
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        const startMs = item?.structuredContent?.startDate ?? item?.startDate;
        const title = decode(item?.title || '');
        if (!title || !startMs) continue;
        const eventDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date(startMs));
        const loc = item.location?.addressLine2 || item.location?.addressTitle || 'Australia';
        const city = normalizeAuCity(loc);
        const region = inferAuState(city, loc);
        const asset = typeof item.assetUrl === 'string' && item.assetUrl.startsWith('http') && !item.assetUrl.endsWith('/') ? item.assetUrl : null;
        all.push({
          id: `festival:${eventDate.slice(0, 4)}:${norm(city).replace(/\s+/g, '-')}:${norm(title).replace(/\s+/g, '-').slice(0, 60)}`,
          title,
          lineup_text: title,
          venue: item.location?.addressTitle || `${city} Festival`,
          city,
          region,
          event_date: eventDate,
          event_time: null,
          ticket_url: item.fullUrl?.startsWith('http') ? item.fullUrl : `https://musicfestivalsaustralia.com${item.fullUrl || ''}`,
          source: 'musicfestivalsaustralia',
          image_url: asset,
          country: 'AU',
        });
      }
    }

    // 5. Playwright JS-rendered AU venues/aggregators
    all.push(...(await scrapePlaywrightPages('AU')));
  } else {
    // NZ: Moshtix NZ + Eventfinda NZ + DAL NZ legs
    const moshHtmls = await Promise.all(
      [1, 2, 3, 4].map((p) => fetchText(`https://www.moshtix.co.nz/v2/search?country=NZ&category=music&Page=${p}`)),
    );
    for (const h of moshHtmls) all.push(...extractJsonLd(h, 'moshtix', 'NZ Venue', 'Auckland', 'https://www.moshtix.co.nz', 'NZ'));

    const efRegions = [
      ['auckland', 'Auckland'],
      ['auckland/page/2', 'Auckland'],
      ['wellington', 'Wellington'],
      ['canterbury', 'Christchurch'],
      ['otago', 'Dunedin'],
      ['waikato', 'Hamilton'],
      ['bay-of-plenty', 'Tauranga'],
    ];
    const efHtmls = await Promise.all(
      efRegions.map(([slug]) => fetchText(`https://www.eventfinda.co.nz/concerts-gig-guide/events/${slug}`)),
    );
    efHtmls.forEach((h, i) => all.push(...parseEventfinda(h, efRegions[i][1], 'NZ')));

    const dalIndex = await fetchText('https://www.destroyalllines.com/tours');
    const dalTours = parseDalIndex(dalIndex).filter(
      (t) => t.startDate >= new Date(Date.now() - 21 * 86400000).toISOString().slice(0, 10),
    );
    for (let i = 0; i < dalTours.length; i += 10) {
      const chunk = dalTours.slice(i, i + 10);
      const htmls = await Promise.all(chunk.map((t) => fetchText(t.url)));
      chunk.forEach((tour, j) => all.push(...parseDalTour(htmls[j], tour, 'NZ')));
    }
  }

  const concerts = dedupeConcerts(all);
  await fs.mkdir(outDir, { recursive: true });
  const filePath = path.join(outDir, `${country.toLowerCase()}-concerts.json`);
  const payload = {
    generatedAt: new Date().toISOString(),
    country,
    count: concerts.length,
    concerts,
  };
  await fs.writeFile(filePath, JSON.stringify(payload, null, 2), 'utf8');
  console.log(`Wrote ${concerts.length} ${country} concerts -> ${filePath}`);
}

const countries = targetCountry === 'AU' || targetCountry === 'NZ' ? [targetCountry] : ['NZ', 'AU'];
for (const c of countries) {
  await scrapeCountry(c);
}
