// scripts/lib/govt.mjs
// Sirf SARKARI (government) bharti ke liye common niyam.
// Scanner aur Telegram dono yahi use karte hain, taaki private / fake / news-site wali post na jaye.

// Sarkari domain: *.gov.in, *.nic.in (CG: *.cg.gov.in, *.cgstate.gov.in bhi gov.in me aate hain)
const GOVT_HOST = /(^|\.)(gov\.in|nic\.in)$/i;

// Ye sites sarkari nahi hain (news / aggregator / social) — kabhi source nahi maani jayengi
const BLOCKED_HOST = /(^|\.)(news\.google\.com|google\.com|facebook\.com|instagram\.com|youtube\.com|youtu\.be|t\.me|telegram\.me|whatsapp\.com|wa\.me|blogspot\.com|wordpress\.com|sarkariresult\.com|freejobalert\.com|naukri\.com|indeed\.com|linkedin\.com)$/i;

export function hostOf(url) {
  try { return new URL(String(url)).hostname.toLowerCase(); } catch { return ""; }
}

export function isGovtUrl(url) {
  const h = hostOf(url);
  return !!h && !BLOCKED_HOST.test(h) && GOVT_HOST.test(h);
}

export function isBlockedSource(url) {
  const h = hostOf(url);
  return !!h && BLOCKED_HOST.test(h);
}

// Link ke text / file-name me "vacancy" jaisa shabd ho
export const VACANCY_SIGNAL =
  /recruitment|vacanc|bharti|advertisement|advt|engagement|walk.?in|apply\s*online|online\s*application|invit(ed|ing)\s*applications?|post\s*of|posts\s*of|भर्ती|रिक्त|विज्ञापन|आवेदन\s*आमंत्रित|पदों?\s*(पर|के)|संविदा|नियुक्ति/i;

// Vacancy nahi — result, admit card, tender, rules, etc.
export const NOT_VACANCY_SIGNAL =
  /result|admit\s*card|hall\s*ticket|answer\s*key|merit\s*list|selection\s*list|cut.?off|syllabus|question\s*paper|tender|quotation|auction|corrigendum|cancel|cancelled|postponed|notice\s*board|circular|gazette|recruitment\s*rules|rules|newsletter|annual\s*report|training|scheme|budget|blacklist|holiday|seniority|transfer|promotion|dpc|परिणाम|रिजल्ट|प्रवेश\s*पत्र|उत्तर\s*कुंजी|निविदा|टेंडर|निरस्त|स्थगित|पदोन्नति|स्थानांतरण|वरिष्ठता/i;

// Title me saal ho aur wo purana ho to chhod do (purani PDF ko "nayi bharti" na dikhaye).
// "2025-26" jaise saal me 2026 maana jata hai. Pichhle saal tak ki bharti rakhi jati hai.
export function isStaleByYear(text, now = new Date()) {
  const s = String(text || "");
  const years = [...s.matchAll(/\b(20[12]\d)\b/g)].map((m) => Number(m[1]));
  for (const m of s.matchAll(/\b(20\d\d)\s*[-–/]\s*(\d\d)\b/g)) years.push(2000 + Number(m[2]));
  if (!years.length) return false;
  return Math.max(...years) < now.getFullYear() - 1;
}

export function looksLikeVacancy(text) {
  const t = String(text || "");
  return VACANCY_SIGNAL.test(t) && !NOT_VACANCY_SIGNAL.test(t);
}
