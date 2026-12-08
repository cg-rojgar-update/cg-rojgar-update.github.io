// scripts/fetch-jobs.mjs
// SIRF SARKARI SITE se vacancy uthata hai (CG + Central). Google News / blog / private site ka koi source nahi.
// Niyam:
//   1. Source page sarkari ho (gov.in / nic.in) aur har link bhi sarkari domain ka ho.
//   2. Link ka text / file-name vacancy jaisa ho (bharti, recruitment, vacancy, advertisement...).
//   3. Result, admit card, tender, rules, corrigendum jaisi cheezein chhod di jati hain.
//   4. Purani saal (2 saal pehle ya usse purani) ki PDF chhod di jati hai.
// Naye row me koi tareekh / pad / yogyata andaaze se nahi bhari jati — "Not Available" rehta hai.

import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { isGovtUrl, looksLikeVacancy, isStaleByYear } from "./lib/govt.mjs";

// Direct website par live karne ke liye "published"; review ke baad live karna ho to "pending"
const DEFAULT_JOB_STATUS = process.env.DEFAULT_JOB_STATUS || "published";
const MAX_NEW_PER_SOURCE = Number(process.env.MAX_NEW_PER_SOURCE || 8);
const FETCH_TIMEOUT_MS = Number(process.env.FETCH_TIMEOUT_MS || 45000);
const FETCH_RETRIES = Number(process.env.FETCH_RETRIES || 3);
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Sirf official sarkari pages. Naya source jodna ho to workflow me
// GOVT_EXTRA_SOURCES='[{"name":"CG ...","url":"https://xxx.cg.gov.in/recruitment","board":"cg_govt"}]' dein.
export const GOVT_SOURCES = [
  // ---- Chhattisgarh ----
  { name: "CGPSC", url: "https://psc.cg.gov.in/", board: "cg_govt", district: "All Chhattisgarh" },
  { name: "CG Vyapam", url: "https://vyapam.cgstate.gov.in/", board: "cg_govt", district: "All Chhattisgarh" },
  { name: "CG High Court", url: "https://highcourt.cg.gov.in/", board: "cg_govt", district: "Bilaspur" },
  { name: "CG Health Dept / NHM", url: "https://govthealth.cg.gov.in/", board: "samvida", district: "All Chhattisgarh" },
  { name: "CG Tribal Welfare Dept", url: "https://tribal.cg.gov.in/en/recruitment", board: "cg_govt", district: "All Chhattisgarh" },
  { name: "CG Forest Dept", url: "https://forest.cg.gov.in/", board: "cg_govt", district: "All Chhattisgarh" },
  // ---- Central ----
  { name: "SSC", url: "https://ssc.gov.in/", board: "central", district: "All India" },
  { name: "UPSC", url: "https://upsc.gov.in/", board: "central", district: "All India" },
  { name: "India Post (GDS)", url: "https://indiapostgdsonline.gov.in/", board: "central", district: "All India" },
  { name: "Indian Railways RRB", url: "https://www.rrbcdg.gov.in/", board: "central", district: "All India" },
];

function extraSources() {
  try {
    const list = JSON.parse(process.env.GOVT_EXTRA_SOURCES || "[]");
    return Array.isArray(list) ? list.filter((s) => s?.url && isGovtUrl(s.url)) : [];
  } catch { return []; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function decodeEntities(value = "") {
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#039;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

const cleanText = (html = "") => decodeEntities(String(html).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const normTitle = (t) => String(t).toLowerCase().replace(/[^a-z0-9ऀ-ॿ]+/g, " ").trim();

function makeSlug(title, url) {
  const base = String(title || "recruitment").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 45) || "recruitment";
  return `${base}-${crypto.createHash("sha256").update(String(url)).digest("hex").slice(0, 6)}`;
}

function inferCgDistrict(text = "", fallback = "All Chhattisgarh") {
  const t = String(text).toLowerCase();
  const map = [["bhilai", "Durg"], ["durg", "Durg"], ["raipur", "Raipur"], ["bilaspur", "Bilaspur"], ["korba", "Korba"], ["raigarh", "Raigarh"], ["jagdalpur", "Bastar"], ["bastar", "Bastar"], ["sukma", "Sukma"], ["kanker", "Kanker"], ["kondagaon", "Kondagaon"], ["dhamtari", "Dhamtari"], ["mahasamund", "Mahasamund"], ["rajnandgaon", "Rajnandgaon"], ["balod", "Balod"], ["bemetara", "Bemetara"], ["kabirdham", "Kabirdham"], ["mungeli", "Mungeli"], ["janjgir", "Janjgir-Champa"], ["surajpur", "Surajpur"], ["surguja", "Surguja"], ["ambikapur", "Surguja"], ["jashpur", "Jashpur"], ["gariaband", "Gariaband"], ["baloda bazar", "Baloda Bazar"]];
  for (const [k, d] of map) if (t.includes(k)) return d;
  return fallback;
}

// Page ke <a> links me se sirf sarkari vacancy links nikalo
export function extractGovtVacancies(html, baseUrl, now = new Date()) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let href;
    try { href = new URL(decodeEntities(m[1]).trim(), baseUrl).href; } catch { continue; }
    if (!/^https?:\/\//i.test(href) || seen.has(href)) continue;
    if (!isGovtUrl(href)) continue; // sarkari domain nahi → seedha reject
    const label = cleanText(m[2]);
    const file = (() => { try { return decodeURIComponent(href.split("?")[0].split("/").pop()).replace(/\.(pdf|aspx?|php|html?)$/i, "").replace(/[_\-+]+/g, " "); } catch { return ""; } })();
    const title = (label.length >= 8 ? label : file).slice(0, 180).trim();
    if (title.length < 8) continue;
    const combined = `${title} ${file}`;
    if (!looksLikeVacancy(combined)) continue;
    if (isStaleByYear(combined, now)) continue;
    seen.add(href);
    out.push({ title, url: href, isPdf: /\.pdf(\?|$)/i.test(href) });
  }
  return out;
}

async function fetchHtml(url) {
  let lastError = "Fetch error";
  for (let attempt = 0; attempt <= FETCH_RETRIES; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,*/*;q=0.8", "Accept-Language": "en-IN,en;q=0.9,hi;q=0.8" }, redirect: "follow", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.ok) {
        // redirect ke baad bhi sarkari domain par hi hona chahiye
        if (res.url && !isGovtUrl(res.url)) return { ok: false, error: `non-govt redirect: ${res.url}` };
        return { ok: true, text: await res.text() };
      }
      lastError = `HTTP ${res.status}`;
    } catch (e) {
      // Node ka "fetch failed" asli wajah e.cause me chhupata hai (timeout / certificate / DNS / connection reset)
      const c = e?.cause;
      lastError = `${e.message || "Fetch error"}${c ? ` [${c.code || c.name || ""} ${c.message || ""}]`.replace(/\s+\]/, "]") : ""}`;
    }
    if (attempt < FETCH_RETRIES) await sleep(1500 * (attempt + 1));
  }
  return { ok: false, error: lastError };
}

async function runScanner() {
  const SUPABASE_URL = process.env.SUPABASE_URL;
  const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!SUPABASE_URL || !KEY) { console.error("Missing SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY / SUPABASE_ANON_KEY."); process.exit(1); }
  const headers = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", Prefer: "return=representation" };

  console.log("Govt-only vacancy scanner (official gov.in / nic.in sites)...");
  const ex = await fetch(`${SUPABASE_URL}/rest/v1/jobs?select=title,source_url,official_url,notification_pdf_url&order=created_at.desc&limit=3000`, { headers });
  if (!ex.ok) throw new Error(`Supabase GET jobs failed (${ex.status})`);
  const urls = new Set(), titles = new Set();
  for (const r of await ex.json()) {
    for (const u of [r.source_url, r.official_url, r.notification_pdf_url]) if (u) urls.add(String(u).trim());
    if (r.title) titles.add(normTitle(r.title));
  }

  const today = new Date().toISOString().slice(0, 10);
  const sources = [...GOVT_SOURCES, ...extraSources()];
  let inserted = 0, duplicates = 0, skippedNonGovt = 0;
  const errors = [];

  for (const src of sources) {
    const page = await fetchHtml(src.url);
    if (!page.ok) { errors.push(`${src.name}: ${page.error}`); continue; }
    const items = extractGovtVacancies(page.text, src.url);
    console.log(`✅ ${src.name}: ${items.length} vacancy link mile.`);
    let added = 0;
    for (const item of items) {
      if (added >= MAX_NEW_PER_SOURCE) break;
      if (!isGovtUrl(item.url)) { skippedNonGovt++; continue; }
      const nt = normTitle(item.title);
      if (urls.has(item.url) || titles.has(nt)) { duplicates++; continue; }

      const district = src.board === "central" ? "All India" : inferCgDistrict(item.title, src.district);
      const record = {
        title: item.title,
        slug: makeSlug(item.title, item.url),
        department: src.name,
        district,
        board: src.board,
        post_type: "job",
        writing_style: "detailed_professional",
        posts: "Not Available", qualification: "Not Available", salary: "Not Available", age_limit: "Not Available",
        application_fee: "Not Available", selection_process: "Not Available", required_documents: "Not Available",
        application_start: today,
        last_date: null,
        summary: `${item.title} — ${src.name} की आधिकारिक वेबसाइट से प्राप्त भर्ती सूचना। पद, योग्यता और अंतिम तिथि के लिए आधिकारिक नोटिफिकेशन जरूर देखें।`,
        details: `${item.title}\n\nस्रोत (आधिकारिक सरकारी वेबसाइट): ${src.name}\nलिंक: ${item.url}\n\nआवेदन से पहले आधिकारिक नोटिफिकेशन से सभी तिथियाँ और योग्यता की पुष्टि जरूर करें।`,
        official_url: item.url,
        notification_pdf_url: item.isPdf ? item.url : null,
        source_name: src.name,
        source_url: item.url,
        status: DEFAULT_JOB_STATUS,
        published_at: DEFAULT_JOB_STATUS === "published" ? new Date().toISOString() : null,
      };
      const res = await fetch(`${SUPABASE_URL}/rest/v1/jobs`, { method: "POST", headers, body: JSON.stringify([record]) });
      if (res.ok) { urls.add(item.url); titles.add(nt); inserted++; added++; continue; }
      const err = await res.text();
      if (/23505|duplicate key/i.test(err)) duplicates++;
      else errors.push(`${src.name}: ${err.slice(0, 200)}`);
    }
    await sleep(400);
  }

  console.log(`Done! New govt jobs=${inserted}, duplicates=${duplicates}, non-govt rejected=${skippedNonGovt}, errors=${errors.length}`);
  await fetch(`${SUPABASE_URL}/rest/v1/scanner_logs`, {
    method: "POST", headers,
    body: JSON.stringify([{
      run_source: "govt_only_scanner", ran_at: new Date().toISOString(),
      status: inserted > 0 || errors.length === 0 ? "success" : "partial_or_failed",
      sources_checked: sources.length, new_pending_count: inserted, updated_jobs_count: 0, duplicates_skipped: duplicates,
      error_message: errors.length ? errors.join(" | ").slice(0, 1500) : null,
    }]),
  }).catch(() => {});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runScanner().catch((e) => { console.error("Fatal scanner error:", e); process.exit(1); });
}
