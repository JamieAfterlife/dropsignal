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

const SWD_NZ_CITY_RE =
  /^(?:auckland|wellington|christchurch|dunedin|hamilton|tauranga|napier|new\s+plymouth|palmerston\s+north|queenstown|nelson|invercargill|whangarei|rotorua|wanganui|gisborne|hastings)\b/i;

function normalizeSwdVenue(raw = '') {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return cleaned;
  const isAllUpper = cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned);
  const hasWeirdLower = /\b[a-z][A-Z]/.test(cleaned) || cleaned === cleaned.toLowerCase();
  if (!isAllUpper && !hasWeirdLower) return cleaned;
  return cleaned.toLowerCase().replace(/\b([a-z])([a-z']*)/g, (_m, f, r) => f.toUpperCase() + r);
}

function parseSwdDate(dStr, mStr, yStr) {
  const d = Number.parseInt(dStr, 10);
  const m = Number.parseInt(mStr, 10);
  const ry = Number.parseInt(yStr, 10);
  const y = yStr.length === 2 ? 2000 + ry : ry;
  if (!d || !m || m < 1 || m > 12 || d < 1 || d > 31 || y < 2020) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function stripSwdText(html = '') {
  return decode(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n+/g, '\n')
    .trim();
}

function parseSwdPresents(atomXml, homeHtml, country) {
  if (!atomXml) return [];
  const posters = new Map();
  for (const m of (homeHtml || '').matchAll(/href="(\/blogs\/news\/[^"#?]+)"[\s\S]{0,1400}?<img[^>]+src="([^"]+)"/gi)) {
    const slug = m[1].trim();
    if (posters.has(slug)) continue;
    let src = decode(m[2].trim());
    if (src.startsWith('//')) src = `https:${src}`;
    src = src.replace(/([?&])width=\d+/i, '$1width=800');
    if (src.startsWith('http')) posters.set(slug, src);
  }
  const out = [];
  const seen = new Set();
  for (const em of atomXml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)) {
    const entry = em[1];
    const titleRaw = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(entry) || [])[1] || '';
    const entryUrl = decode((/<link[^>]+href="([^"]+)"/i.exec(entry) || [])[1] || '');
    const contentRaw = (/<content[^>]*>([\s\S]*?)<\/content>/i.exec(entry) || [])[1] || '';
    if (!titleRaw || !contentRaw) continue;
    const contentHtml = decode(contentRaw.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1'));
    const tourTitle = decode(titleRaw)
      .replace(/\s+/g, ' ')
      .replace(/,?\s*(?:Australian(?:\s*(?:&|and)\s*New Zealand)?|New Zealand)\s+Tour\b.*$/i, '')
      .trim();
    if (!tourTitle) continue;
    let pathname = '';
    try {
      pathname = new URL(entryUrl).pathname;
    } catch {
      const mp = /\/blogs\/news\/[^"#?]+/.exec(entryUrl);
      if (mp) pathname = mp[0];
    }
    const imageUrl = (pathname && posters.get(pathname)) || null;

    const pushShow = (eventDate, rawCity, rawVenue, billLine, ticketUrl) => {
      const isNz = SWD_NZ_CITY_RE.test(rawCity.trim());
      if ((isNz ? 'NZ' : 'AU') !== country) return;
      const venue = normalizeSwdVenue(rawVenue.replace(/\s*\((?:Lic\/AA|AA|18\+|All Ages)\)\s*$/i, '').trim());
      if (!venue) return;
      const city = country === 'AU' ? normalizeAuCity(rawCity) : rawCity.trim();
      let showTitle = tourTitle;
      let lineupText = [tourTitle, billLine].filter(Boolean).join(' · ').slice(0, 2000);
      if (/\bnot\s+performing\b/i.test(billLine)) {
        const before = billLine
          .split(/\s*[-–—]?\s*\*?[^-–—]*\bnot\s+performing\b/i)[0]
          .replace(/\s*\((?:UK|US|USA|AU|AUS|NZ|EU|DE|SE|NO|CA|JP|AR)\)\s*/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (before) {
          showTitle = before;
          lineupText = before;
        }
      }
      const id = makeId(eventDate, venue, showTitle);
      if (seen.has(id)) return;
      seen.add(id);
      out.push({
        id,
        title: showTitle,
        lineup_text: lineupText,
        venue,
        city,
        region: country === 'AU' ? inferAuState(city, venue) : 'North Island',
        event_date: eventDate,
        event_time: null,
        ticket_url: ticketUrl || entryUrl,
        source: 'swdpresents',
        image_url: imageUrl,
        country,
      });
    };

    let foundStructured = 0;
    for (const lm of contentHtml.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
      const block = lm[1];
      const h4M = /<h4[^>]*>([\s\S]*?)<\/h4>/i.exec(block);
      if (!h4M) continue;
      const dm = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s*[-–—]\s*(.+)$/.exec(stripSwdText(h4M[1]));
      if (!dm) continue;
      const eventDate = parseSwdDate(dm[1], dm[2], dm[3]);
      if (!eventDate) continue;
      const rest = dm[4].trim();
      const dashM = /^([A-Za-z\s]+?)\s+[-–—]\s+(.+)$/.exec(rest);
      const commaIdx = rest.indexOf(',');
      const rawCity = dashM ? dashM[1].trim() : commaIdx > 0 ? rest.slice(0, commaIdx).trim() : rest;
      const rawVenue = dashM ? dashM[2].trim() : commaIdx > 0 ? rest.slice(commaIdx + 1).trim() : rest;
      const pM = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block);
      const billLine = pM ? stripSwdText(pM[1]) : '';
      const aM = /<a[^>]+href="(https?:\/\/[^"]+)"/i.exec(block);
      pushShow(eventDate, rawCity, rawVenue, billLine, aM ? decode(aM[1].trim()) : entryUrl);
      foundStructured++;
    }
    if (foundStructured === 0) {
      for (const line of stripSwdText(contentHtml).split('\n')) {
        const tm = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s*[-–—]\s*([^@,]+?)\s*(?:@|,)\s*(.+)$/.exec(line.trim());
        if (!tm) continue;
        const eventDate = parseSwdDate(tm[1], tm[2], tm[3]);
        if (eventDate) pushShow(eventDate, tm[4].trim(), tm[5].trim(), '', entryUrl);
      }
    }
  }
  return out;
}

function parseFrontierTouring(html, country) {
  if (!html) return [];
  const out = [];
  const seen = new Set();
  for (const sm of html.matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    let parsed;
    try {
      parsed = JSON.parse(sm[1]);
    } catch {
      continue;
    }
    for (const ev of Array.isArray(parsed) ? parsed : [parsed]) {
      if (!ev || (ev['@type'] !== 'MusicEvent' && ev['@type'] !== 'Event')) continue;
      const startDate = String(ev.startDate || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) continue;
      const rawName = decode(String(ev.name || '')).trim();
      const title = rawName.replace(/\s+202\d$/, '').trim() || rawName;
      const locName = decode(String(ev.location?.name || '')).trim();
      if (!title || !locName) continue;
      const lastComma = locName.lastIndexOf(',');
      const venue = lastComma > 0 ? locName.slice(0, lastComma).trim() : locName;
      const rawCity = lastComma > 0 ? locName.slice(lastComma + 1).trim() : '';
      const isNz = SWD_NZ_CITY_RE.test(rawCity) || /\b(?:powerstation|spark arena|eden park|galatos|tuning fork|meow nui|wolfbrook|tsb arena|sky stadium|go media)\b/i.test(venue);
      if ((isNz ? 'NZ' : 'AU') !== country) continue;
      const city = country === 'AU' ? normalizeAuCity(rawCity) : rawCity || 'Auckland';
      const ticketUrl = String(ev.url || '').replace(/^https?:\/\/frontiertouringcom\.coredna\.site/i, 'https://www.frontiertouring.com') || 'https://www.frontiertouring.com/search/tours';
      const id = makeId(startDate, venue, title);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        title,
        lineup_text: title,
        venue,
        city,
        region: country === 'AU' ? inferAuState(city, venue) : 'North Island',
        event_date: startDate,
        event_time: null,
        ticket_url: ticketUrl,
        source: 'frontiertouring',
        image_url: typeof ev.image === 'string' && ev.image.startsWith('http') ? ev.image : null,
        country,
      });
    }
  }
  return out;
}

function parsePhoenixIndex(html = '') {
  const skip = /^\/(?:archive|sign-up|contact|about|privacy|terms|feed|comments|wp-json|wp-content|event|category|tag)\b/i;
  const urls = new Set();
  for (const m of html.matchAll(/href="(https?:\/\/(?:www\.)?thephoenix\.au(\/[^"#?]+))"/gi)) {
    if (!m[2] || m[2] === '/' || skip.test(m[2])) continue;
    urls.add(m[1].replace(/\/?$/, '/'));
  }
  const list = [...urls];
  return [
    ...list.filter((u) => /202[78]/.test(u)),
    ...list.filter((u) => /2026/.test(u) && !/202[78]/.test(u)),
    ...list.filter((u) => !/202[678]/.test(u)),
  ];
}

function parsePhoenixTour(html, tourUrl, country) {
  if (!html) return [];
  const titleRaw = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '';
  const title = decode(titleRaw).replace(/\s*[-–—|]\s*ThePhoenix\.au.*$/i, '').replace(/\s+202\d$/, '').trim();
  if (!title) return [];
  const imgFm = /src="(https:\/\/thephoenix\.au\/wp-content\/uploads\/202[5-9]\/[^"]+)"/i.exec(html);
  const fallbackImg = imgFm && !/logo|navlogo|icon/i.test(imgFm[1]) ? decode(imgFm[1]) : null;
  const out = [];
  const seen = new Set();
  for (const m of html.matchAll(/itemprop="startDate"\s+content="(\d{4}-\d{2}-\d{2})[^"]*"/gi)) {
    const eventDate = m[1];
    const before = html.slice(Math.max(0, m.index - 700), m.index);
    const after = html.slice(m.index, Math.min(html.length, m.index + 1600));
    const rawCity = stripSwdText((/class="location"[^>]*>([\s\S]*?)<\/span>/i.exec(after) || [])[1] || '');
    const rawVenue = stripSwdText((/class="(?:mobile-)?venue"[^>]*>([\s\S]*?)<\/span>/i.exec(after) || [])[1] || '');
    if (!rawCity || !rawVenue) continue;
    if ((SWD_NZ_CITY_RE.test(rawCity) ? 'NZ' : 'AU') !== country) continue;
    const city = country === 'AU' ? normalizeAuCity(rawCity) : rawCity;
    const venue = normalizeSwdVenue(rawVenue);
    const imgM = /itemprop="image"\s+content="(https?:\/\/[^"]+)"/i.exec(before);
    const offerM = /itemprop="offers"[\s\S]{0,400}?itemprop="url"\s+content="(https?:\/\/[^"]+)"/i.exec(after);
    const id = makeId(eventDate, venue, title);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      title,
      lineup_text: title,
      venue,
      city,
      region: country === 'AU' ? inferAuState(city, venue) : 'North Island',
      event_date: eventDate,
      event_time: null,
      ticket_url: offerM ? decode(offerM[1]) : tourUrl,
      source: 'thephoenix',
      image_url: imgM ? decode(imgM[1]) : fallbackImg,
      country,
    });
  }
  return out;
}

function parseYourMateIndex(html = '') {
  const urls = new Set();
  for (const m of html.matchAll(/href="(https?:\/\/(?:www\.)?yourmatebookings\.com\/tours\/[^"#?]+\/?)"/gi)) {
    urls.add(m[1].replace(/\/?$/, '/'));
  }
  return [...urls];
}

function parseYourMateTour(html, tourUrl, country) {
  if (!html) return [];
  const titleRaw = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '';
  const title = decode(titleRaw)
    .replace(/\s*[–—-]\s*YOURMATEBOOKINGS.*$/i, '')
    .replace(/\s*\((?:USA|US|UK|SWE|SWEDEN|BR|BRA|BRAZIL|NZ|AU|AUS|DE|GER|FR|CA|JP|NO|FI|PL)\)\s*/gi, ' ')
    .replace(/\s*(?:Return\s+to\s+Australia.*|Australian(?:\s*(?:&|and)\s*New Zealand)?\s+Tour.*|[–—-]\s*Summer\s*202\d.*)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!title) return [];
  let imageUrl = null;
  for (const im of html.matchAll(/src="(https:\/\/yourmatebookings\.com\/wp-content\/uploads\/202[5-9]\/[^"]+)"/gi)) {
    if (!/shirt|logo|banner|icon/i.test(im[1])) {
      imageUrl = decode(im[1]);
      break;
    }
  }
  const festCities = [
    [/froth\s*(?:&|and)\s*fury/i, 'Adelaide'],
    [/perth\s+dethfest/i, 'Perth'],
    [/melbourne\s+dethfest/i, 'Melbourne'],
    [/brisbane\s+dethfest/i, 'Brisbane'],
    [/sydney\s+dethfest/i, 'Sydney'],
  ];
  const out = [];
  const seen = new Set();
  for (const lm of html.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
    const block = lm[1];
    const h4M = /<h4[^>]*>([\s\S]*?)<\/h4>/i.exec(block);
    if (!h4M) continue;
    const dm = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s*[-–—]\s*(.+)$/.exec(stripSwdText(h4M[1]));
    if (!dm) continue;
    const eventDate = parseSwdDate(dm[1], dm[2], dm[3]);
    if (!eventDate) continue;
    const locRest = dm[4].trim();
    const lc = locRest.lastIndexOf(',');
    const rawVenue = lc > 0 ? locRest.slice(0, lc).trim() : locRest;
    const rawCity = lc > 0 ? locRest.slice(lc + 1).replace(/\s+(?:NSW|VIC|QLD|WA|SA|TAS|ACT|NT)\s*$/i, '').trim() : (festCities.find(([re]) => re.test(locRest))?.[1] || locRest);
    if ((SWD_NZ_CITY_RE.test(rawCity) ? 'NZ' : 'AU') !== country) continue;
    const city = country === 'AU' ? normalizeAuCity(rawCity) : rawCity;
    const venue = normalizeSwdVenue(rawVenue);
    if (!venue) continue;
    const buyM = /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>\s*Buy\s+Tickets\s*<\/a>/i.exec(block);
    let ticketUrl = buyM ? decode(buyM[1].trim()) : '';
    if (!ticketUrl) {
      for (const am of block.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"/gi)) {
        if (!/facebook\.com/i.test(am[1])) {
          ticketUrl = decode(am[1].trim());
          break;
        }
      }
    }
    const id = makeId(eventDate, venue, title);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      title,
      lineup_text: title,
      venue,
      city,
      region: country === 'AU' ? inferAuState(city, venue) : 'North Island',
      event_date: eventDate,
      event_time: null,
      ticket_url: ticketUrl || tourUrl,
      source: 'yourmate',
      image_url: imageUrl,
      country,
    });
  }
  return out;
}

async function scrapeTegDaintyPlaywright(page, country) {
  const results = [];
  try {
    console.log(`[playwright] scraping tegdainty (${country})`);
    await page.goto('https://www.tegdainty.com/', { waitUntil: 'networkidle', timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const tourUrls = await page.evaluate(() => {
      const seen = new Set();
      for (const a of document.querySelectorAll('a[href*="/tour/"]')) {
        const href = a.href || '';
        if (/^https?:\/\/(?:www\.)?tegdainty\.com\/tour\/[^/?#]+\/?$/i.test(href)) {
          seen.add(href.replace(/\/?$/, '/'));
        }
      }
      return [...seen].slice(0, 16);
    });
    console.log(`[playwright] tegdainty found ${tourUrls.length} tour pages`);
    for (const url of tourUrls) {
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
        await page.waitForTimeout(1500);
        const extracted = await page.evaluate(() => {
          const h1 = document.querySelector('h1')?.textContent?.trim() || '';
          const title = h1 || document.title.replace(/\s*\|\s*Event Tickets.*$/i, '').replace(/\s*[-–—]\s*TEG Dainty.*$/i, '').trim();
          const img =
            document.querySelector('meta[itemprop="image"]')?.getAttribute('content') ||
            document.querySelector('meta[property="og:image"]')?.getAttribute('content') ||
            null;
          const lines = (document.body.innerText || '')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean);
          return { title, img, lines };
        });
        if (!extracted.title) continue;
        for (let i = 0; i < extracted.lines.length - 1; i++) {
          const locLine = extracted.lines[i];
          const dateLine = extracted.lines[i + 1];
          const dm = /^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+(\d{1,2})\s+([A-Za-z]{3,9})\s+'?(\d{2,4})$/i.exec(dateLine);
          if (!dm) continue;
          const commaIdx = locLine.indexOf(',');
          if (commaIdx <= 0) continue;
          const rawCity = locLine.slice(0, commaIdx).trim();
          const rawVenue = locLine.slice(commaIdx + 1).trim();
          if (!rawCity || !rawVenue || rawCity.length > 40) continue;
          const months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
          const month = months[dm[2].slice(0, 3).toLowerCase()];
          if (!month) continue;
          const year = dm[3].length === 2 ? 2000 + Number(dm[3]) : Number(dm[3]);
          const eventDate = `${year}-${String(month).padStart(2, '0')}-${String(Number(dm[1])).padStart(2, '0')}`;
          const isNz = SWD_NZ_CITY_RE.test(rawCity);
          if ((isNz ? 'NZ' : 'AU') !== country) continue;
          const city = country === 'AU' ? normalizeAuCity(rawCity) : rawCity;
          results.push({
            id: makeId(eventDate, rawVenue, extracted.title),
            title: extracted.title,
            lineup_text: extracted.title,
            venue: rawVenue,
            city,
            region: country === 'AU' ? inferAuState(city, rawVenue) : 'North Island',
            event_date: eventDate,
            event_time: null,
            ticket_url: url,
            source: 'tegdainty',
            image_url: extracted.img && extracted.img.startsWith('http') ? extracted.img : null,
            country,
          });
        }
      } catch (err) {
        console.warn(`[playwright] tegdainty tour failed (${url}):`, err.message);
      }
    }
  } catch (err) {
    console.warn('[playwright] tegdainty failed:', err.message);
  }
  return results;
}

async function extractRenderedDomEvents(page, source, defaultVenue, defaultCity, pageUrl, country) {
  const cards = await page.evaluate(() => {
    const out = [];
    const seen = new Set();
    const candidates = document.querySelectorAll('a[href], article, [class*="event-card"], [class*="show-card"], [data-testid*="event"]');
    for (const el of candidates) {
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (text.length < 10 || text.length > 260) continue;
      const dateMatch =
        /(\d{4}-\d{2}-\d{2})/.exec(text) ||
        /(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+202\d)/i.exec(text) ||
        /((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+202\d)/i.exec(text) ||
        /(\d{1,2}\/\d{1,2}\/202\d)/.exec(text);
      if (!dateMatch) continue;
      const linkEl = el.tagName === 'A' ? el : el.querySelector('a[href]');
      const href = linkEl ? linkEl.href : '';
      const heading = el.querySelector('h1, h2, h3, h4, [class*="title"], [class*="name"]')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      const title = heading && heading.length >= 3 && heading.length <= 140 ? heading : text.split(/\s*[|·•]\s*/)[0].trim();
      if (!title || title.length < 3 || /^(?:buy tickets|tickets|learn more|read more|view all)$/i.test(title)) continue;
      const img = el.querySelector('img')?.src || null;
      const key = `${dateMatch[1]}|${title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ title, rawDate: dateMatch[1], href, img });
      if (out.length >= 60) break;
    }
    return out;
  });

  const out = [];
  for (const c of cards) {
    let eventDate = null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(c.rawDate)) {
      eventDate = c.rawDate;
    } else if (/^\d{1,2}\/\d{1,2}\/202\d$/.test(c.rawDate)) {
      const [d, m, y] = c.rawDate.split('/');
      eventDate = parseSwdDate(d, m, y);
    } else {
      eventDate = parseHumanDate(c.rawDate);
    }
    if (!eventDate) continue;
    out.push({
      id: makeId(eventDate, defaultVenue, c.title),
      title: c.title,
      lineup_text: c.title,
      venue: defaultVenue,
      city: defaultCity,
      region: country === 'AU' ? inferAuState(defaultCity, defaultVenue) : 'North Island',
      event_date: eventDate,
      event_time: null,
      ticket_url: c.href && c.href.startsWith('http') ? c.href : pageUrl,
      source,
      image_url: c.img && c.img.startsWith('http') ? c.img : null,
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
      : [
          { source: 'livenation', url: 'https://www.livenation.co.nz/event/allevents', venue: 'NZ Venue', city: 'Auckland' },
          { source: 'trademarklive', url: 'https://www.trademarklive.co.nz/', venue: 'NZ Venue', city: 'Auckland' },
          { source: 'trademarklive', url: 'https://www.rockthebowl.co.nz/', venue: 'Bowl of Brooklands', city: 'New Plymouth' },
          { source: 'trademarklive', url: 'https://www.flw.co.nz/', venue: 'NZ Venue', city: 'Auckland' },
        ];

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
        if (ld.length > 0) {
          console.log(`[playwright] ${t.source} -> ${ld.length} JSON-LD events`);
          results.push(...ld);
        } else {
          const dom = await extractRenderedDomEvents(page, t.source, t.venue, t.city, t.url, country);
          console.log(`[playwright] ${t.source} -> 0 JSON-LD, ${dom.length} DOM events`);
          results.push(...dom);
        }
      } catch (err) {
        console.warn(`[playwright] ${t.source} failed:`, err.message);
      }
    }
    results.push(...(await scrapeTegDaintyPlaywright(page, country)));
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

  const [swdAtom, swdHome, ftHtml, phIndex, ymIndex] = await Promise.all([
    fetchText('https://swdpresents.com/blogs/news.atom'),
    fetchText('https://swdpresents.com/'),
    fetchText('https://www.frontiertouring.com/search/tours?fields.tourType=current&orderBy=fields.startDate'),
    fetchText('https://thephoenix.au/'),
    fetchText('https://yourmatebookings.com/tours/'),
  ]);
  all.push(...parseSwdPresents(swdAtom, swdHome, country));
  all.push(...parseFrontierTouring(ftHtml, country));
  const phUrls = parsePhoenixIndex(phIndex).slice(0, 12);
  const ymUrls = parseYourMateIndex(ymIndex).slice(0, 12);
  const [phPages, ymPages] = await Promise.all([
    Promise.all(phUrls.map((u) => fetchText(u))),
    Promise.all(ymUrls.map((u) => fetchText(u))),
  ]);
  phUrls.forEach((u, i) => all.push(...parsePhoenixTour(phPages[i], u, country)));
  ymUrls.forEach((u, i) => all.push(...parseYourMateTour(ymPages[i], u, country)));
  if (country === 'NZ') {
    const gv = await fetchJson('https://www.goodvibespromotions.com/tours?format=json');
    for (const item of gv?.upcoming || []) {
      const title = decode(item?.title || '').trim();
      const startMs = item?.startDate;
      if (!title || !startMs) continue;
      const eventDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date(startMs));
      const venue = item?.location?.addressTitle || 'NZ Venue';
      all.push({
        id: makeId(eventDate, venue, title),
        title,
        lineup_text: title,
        venue,
        city: 'Auckland',
        region: 'North Island',
        event_date: eventDate,
        event_time: null,
        ticket_url: item.fullUrl ? `https://www.goodvibespromotions.com${item.fullUrl}` : 'https://www.goodvibespromotions.com/tours',
        source: 'goodvibes',
        image_url: typeof item.assetUrl === 'string' && item.assetUrl.startsWith('http') ? item.assetUrl : null,
        country: 'NZ',
      });
    }
    all.push(...(await scrapePlaywrightPages('NZ')));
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
