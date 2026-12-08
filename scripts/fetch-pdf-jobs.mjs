import crypto from "node:crypto";
import { isGovtUrl, looksLikeVacancy, isStaleByYear } from "./lib/govt.mjs";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

const OFFICIAL_PDF_PAGES = [
  { name: "CGPSC Notifications", url: "https://psc.cg.gov.in/", board: "cg_govt", district: "All Chhattisgarh" },
  { name: "CG Vyapam Notifications", url: "https://vyapam.cgstate.gov.in/", board: "cg_govt", district: "All Chhattisgarh" },
  { name: "CG High Court Recruitment", url: "https://highcourt.cg.gov.in/", board: "cg_govt", district: "Bilaspur" },
  { name: "CG Health / NHM", url: "https://govthealth.cg.gov.in/", board: "samvida", district: "All Chhattisgarh" },
  { name: "CG Tribal Welfare", url: "https://tribal.cg.gov.in/en/recruitment", board: "cg_govt", district: "All Chhattisgarh" },
  { name: "CG Forest Dept", url: "https://forest.cg.gov.in/", board: "cg_govt", district: "All Chhattisgarh" }
];

const headers = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  "Content-Type": "application/json",
  Prefer: "return=representation"
};

const RECRUITMENT_SIGNAL = /recruitment|vacancy|vacancies|bharti|advertisement|notification|appointment|walk.?in|selection|merit.?list|admit.?card|answer.?key|result|भर्ती|रिक्ति|विज्ञापन|नियुक्ति|मेरिट|प्रवेश.?पत्र|उत्तर.?कुंजी|परिणाम/i;
const EXCLUDE_SIGNAL = /tender|security|audit|newsletter|competition|gazette|rulebook|recruitment.?rules|question.?paper|annual.?report|training|blacklist|scheme|budget/i;

function makeSlug(title, url) {
  const base = String(title || "official-notification").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 42) || "official-notification";
  const hash = crypto.createHash("sha256").update(url).digest("hex").slice(0, 8);
  return `${base}-${hash}`;
}

function getPostType(text) {
  if (/answer.?key|उत्तर.?कुंजी/i.test(text)) return "answer_key";
  if (/admit.?card|hall.?ticket|प्रवेश.?पत्र/i.test(text)) return "admit_card";
  if (/result|merit.?list|परिणाम|मेरिट/i.test(text)) return "result";
  return "job";
}

function extractQualifiedPdfs(html, baseUrl) {
  const output = [];
  const seen = new Set();
  const regex = /<a\b[^>]*href=["']([^"']+\.pdf(?:\?[^"']*)?)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    try {
      const pdfUrl = new URL(match[1].replace(/&amp;/g, "&"), baseUrl).href;
      if (!/^https?:\/\//i.test(pdfUrl) || seen.has(pdfUrl)) continue;
      const label = (match[2] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      const filename = decodeURIComponent(pdfUrl.split("/").pop().split("?")[0])
        .replace(/\.pdf$/i, "").replace(/[_-]+/g, " ");
      const title = (label.length >= 5 ? label : filename).slice(0, 180);
      const combined = `${title} ${filename}`;
      if (!RECRUITMENT_SIGNAL.test(combined) || EXCLUDE_SIGNAL.test(combined)) continue;
      // Sirf sarkari domain + sirf vacancy (result / admit card nahi) + purani saal ki nahi
      if (!isGovtUrl(pdfUrl) || !looksLikeVacancy(combined) || isStaleByYear(combined)) continue;
      seen.add(pdfUrl);
      output.push({ title, pdfUrl, postType: getPostType(combined) });
    } catch (_) {}
  }
  return output.slice(0, 12);
}

async function run() {
  const errors = [];
  const existing = await fetch(
    `${SUPABASE_URL}/rest/v1/jobs?select=title,source_url,official_url,notification_pdf_url&limit=5000`,
    { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }
  );
  if (!existing.ok) throw new Error(`Could not read existing jobs: ${existing.status} ${(await existing.text()).slice(0, 200)}`);
  const rows = await existing.json();
  const knownUrls = new Set();
  const knownTitles = new Set();
  for (const row of rows) {
    for (const url of [row.source_url, row.official_url, row.notification_pdf_url]) if (url) knownUrls.add(String(url).trim());
    if (row.title) knownTitles.add(String(row.title).toLowerCase().replace(/\s+/g, " ").trim());
  }

  const pending = [];
  let duplicates = 0;
  for (const page of OFFICIAL_PDF_PAGES) {
    try {
      const response = await fetch(page.url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; CGRojgarUpdateBot/1.0)" },
        redirect: "follow",
        signal: AbortSignal.timeout(18000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const type = response.headers.get("content-type") || "";
      if (!/text\/html|application\/xhtml\+xml/i.test(type)) throw new Error(`Not an HTML page: ${type}`);
      const html = await response.text();
      const pdfs = extractQualifiedPdfs(html, page.url);

      for (const item of pdfs) {
        const normalizedTitle = item.title.toLowerCase().replace(/\s+/g, " ").trim();
        if (knownUrls.has(item.pdfUrl) || knownTitles.has(normalizedTitle)) {
          duplicates++;
          continue;
        }
        const postType = item.postType;
        pending.push({
          title: item.title,
          slug: makeSlug(item.title, item.pdfUrl),
          board: postType === "job" ? page.board : "admit_result",
          post_type: postType,
          district: page.district,
          department: page.name,
          posts: "Not Verified",
          qualification: "Not Verified",
          salary: "Not Verified",
          age_limit: "Not Verified",
          application_fee: "Not Verified",
          exam_date: "Not Verified",
          required_documents: "Not Verified",
          selection_process: "Not Verified",
          last_date: null,
          notification_pdf_url: item.pdfUrl,
          official_url: page.url,
          source_name: page.name,
          source_url: item.pdfUrl,
          status: "pending",
          summary: `${item.title} — ${page.name} से प्राप्त संभावित आधिकारिक PDF सूचना। Admin सत्यापन बाकी है।`,
          details: `आधिकारिक स्रोत पेज: ${page.url}\nPDF लिंक: ${item.pdfUrl}\nScanner ने कोई तारीख, पद संख्या या पात्रता अनुमान से नहीं भरी है। प्रकाशित करने से पहले PDF की सामग्री और वर्तमानता जाँचना आवश्यक है।`
        });
        knownUrls.add(item.pdfUrl);
        knownTitles.add(normalizedTitle);
      }
    } catch (error) {
      errors.push(`${page.name}: ${error.message}`);
      console.error(`${page.name}: ${error.message}`);
    }
  }

  let inserted = 0;
  // Ek-ek karke insert, taaki ek kharab row baaki jobs ko na roke. Existing jobs kabhi PATCH nahi hote.
  for (const record of pending) {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/jobs`, { method: "POST", headers, body: JSON.stringify([record]) });
    if (response.ok) { inserted++; continue; }
    const text = await response.text();
    if (/23505|duplicate key/i.test(text)) duplicates++;
    else errors.push(`Supabase insert failed: ${text.slice(0, 200)}`);
  }

  const log = {
    run_source: "auto_pdf_link_scanner",
    status: errors.length === 0 ? "success" : (inserted > 0 ? "partial" : "failed"),
    sources_checked: OFFICIAL_PDF_PAGES.length,
    new_pending_count: inserted,
    updated_jobs_count: 0,
    duplicates_skipped: duplicates,
    error_message: errors.length ? errors.join(" | ").slice(0, 1000) : null,
    details: { errors, note: "Existing jobs are never modified by this scanner." }
  };
  const logResponse = await fetch(`${SUPABASE_URL}/rest/v1/scanner_logs`, {
    method: "POST",
    headers,
    body: JSON.stringify([log])
  });
  if (!logResponse.ok) console.warn("Scanner log write failed:", (await logResponse.text()).slice(0, 200));

  console.log(`PDF scanner complete. Pending inserted=${inserted}; duplicates=${duplicates}; errors=${errors.length}.`);
  if (errors.length && !inserted && !duplicates) process.exitCode = 1;
}

run().catch(error => {
  console.error("Fatal PDF scanner error:", error);
  process.exit(1);
});
