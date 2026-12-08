# CG Rojgar Update — setup notes

## Ek baar karne wale kaam
1. **Supabase → SQL Editor** me `supabase/question_papers.sql` chalayein (previous year papers ka table banta hai).
2. GitHub → Settings → Secrets me ye maujood hone chahiye: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`.
3. Actions tab me ye workflows ek-ek baar **Run workflow** se chalakar logs dekhein:
   `Auto Fetch Previous Year Question Papers` → `Auto Job Articles (500+ words)` → `Build Job Pages`.

## Kaun sa workflow kya karta hai
| Workflow | Kaam | Kab |
|---|---|---|
| auto-fetch | SIRF sarkari site (gov.in/nic.in) se vacancy jodta hai; news/private/result/admit card nahi | har 3 ghante |
| auto-job-articles | har post me 500+ shabd ka dynamic-format lekh jodta hai (Gemini, fail ho to template) | har 30 min |
| telegram-auto-post | Admin Panel ka "Telegram Auto Post" button: ek click = 5 sarkari vacancy (SHORT message + button) | sirf button se |
| auto-question-papers | CGPSC/Vyapam/SSC/UPSC/RRB/IBPS/NTA/CTET ki official site se PDF links jodta hai | roz 2 baar |
| build-job-pages | har post ka SEO page, `question-papers.html`, sitemap | har 6 ghante |

## Telegram settings (`telegram-auto-post.yml`)
- `TG_STYLE`: `short` (default) ya `compact` (sirf title + button)
- `TG_SHOW_TEASER`: `true/false`
- `TG_WAIT_FOR_ARTICLE_MIN`: lekh banne ka intezaar (default 90 min)
- `MAX_POSTS_PER_RUN`: ek run me kitni post (default 5)
- Private job, result, admit card Telegram par kabhi nahi jate. Admin Panel me Sent / Not Sent ginti dikhti hai.
- Naya sarkari source: workflow me `GOVT_EXTRA_SOURCES` (sirf gov.in/nic.in url chalenge).

## Naya paper-source jodna
`scripts/fetch-question-papers.mjs` ke `OFFICIAL_SOURCES` me ek line jodein, ya workflow me
`PAPER_EXTRA_SOURCES: '[{"org":"CG TET","level":"cg","url":"https://..."}]'` dein.
