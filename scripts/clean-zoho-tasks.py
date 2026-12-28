"""Classify the Zoho Projects task report: keep web work, set aside the rest.
Usage: python -I scripts/clean-zoho-tasks.py docs/zoho-task-report.xlsx docs/zoho-task-report-web.xlsx
Every row is kept in "All rows" with its category + reason, so nothing is lost.
Also writes one CSV per reference candidate to docs/zoho-references/ (gitignored), for
Settings -> Workspace -> Esther's past estimates. Project #6 (internal training / R&D) is left out.
Decided 2026-12-22: technical SEO is web work, ongoing off-site SEO is not; custom software is kept but
tagged "Custom software" (feeds custom estimates only); Create/Test Application is call-campaign setup;
videos / brochures / social posts are not web work.
"""
import re, sys
import pandas as pd

src, out = sys.argv[1], sys.argv[2]
df = pd.read_excel(src, dtype=str).fillna("")
df["Task"] = df["Task Name"].str.replace(r"\s+", " ", regex=True).str.strip()

def hrs(x):
    try:
        a, b = x.split(":"); return round(int(a) + int(b) / 60, 2)
    except Exception:
        return 0.0

df["Planned h"] = df["Work hours"].map(hrs)
df["Logged h"] = df["Actual Hours"].map(hrs)
MARK = "Hours Logged for this Project"
df["Project #"] = (df["Task"] == MARK).cumsum()

# People who do web work (from who logged web tasks). App usernames are first initial + surname.
WEB_PEOPLE = {
    "Ronel Bestudio": "Dev", "Francis Jan Idio": "Dev", "Arvin Cortez": "Dev",
    "Mark Jeffrey Ramos": "Dev", "Michael Durana": "Dev", "Roberto Picato": "Dev",
    "Daniel Paragas": "Dev", "Patrick Kroon": "QA", "Aljohn Saayo": "SEO",
    "Liza Royales": "SEO", "Syville Jane Gacutan": "SEO", "Arvin Libradilla": "Dev",
    "Amanda Blades": "Design",
}

def owners(s):
    return [o.strip() for o in s.split(",") if o.strip() and o.strip() != "Unassigned User"]

def rx(*words):
    return re.compile(r"\b(" + "|".join(words) + r")", re.I)

MONTH = r"(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?"
PERIOD = re.compile(
    rf"^(({MONTH}( \d{{1,2}})?,? ?(\d{{4}})?)|(\d{{4}} {MONTH} \d+)|({MONTH} \d{{4}} ?- ?{MONTH} \d{{4}})"
    r"|(week( of)? [\d./ -]+.*)|(wk [\d./]+.*)|(month of \w+)|(\d{1,2}\.\d{1,2}(\.\d{2,4})?))$", re.I)

RULES = [  # (category, kept?, regex) — first match wins
    ("Training", "exclude", rx("training", "udemy", "certif", "study", "elementor training", "log training")),
    ("Admin & billing", "exclude", rx(
        "billing", "invoice", "payment made", "deposit", "commission", "sow\\b", "change order",
        "client communication", "internal communication", "daily communication", "zhp", "zoho project meeting",
        "record .*meeting", "final report", "reports? uploaded", "80% checkpoint", "accounting", "fee\\b",
        "submission of hours", "log labor", "logged hours", "hours posted", "budget", "contract",
        "send deliverable", "complete meeting", "kick ?off", "monthly report", "reporting requirements",
        "summary notes", "^reporting$", "^report$", "client approvals?$", "^review$", "no question")),
    ("Call center & data", "exclude", rx(
        "dial", "sdr", "train(ing)? reps", "script", "lead list", "data load", "loading data", "list pass",
        "calling", "first hour", "cell numbers", "texting", "text\\b", "obtain lead", "reps\\b", "agents?\\b",
        "procurat", "data \\(", "unload of data", "verification from google", "monitoring$", "daily monitoring",
        "determination of", "provide information to operations", "approved script", "opt.?out", "voicemail", "leads?\\b",
        "call forwarding", "ivr", "call outline", "pbs", "wfc", "bdr")),
    ("Ongoing SEO & marketing", "exclude", rx(
        "social bookmarking", "haro", "citation", "backlink", "outreach", "link building", "link submission",
        "webmaster", "directory submission", "disavow", "back ?linking", "gbp", "bookmarking",
        "write and design posts", "captions", "mailchimp", "quarterly seo", "google my business", "gmb", "off.?page", "seo monthly",
        "ongoing seo", "content calendar", "blog post \\d", "blog topics", "email batch", "social media",
        "golf outing", "newsletter", "email blast", "local seo", "post-show", "trade show", "booth")),
    ("Creative (not web)", "exclude", rx(
        "video", "brochure", "flyer", "postcard", "print", "banner stand", "tri-fold", "business card",
        "email template", "build email", "creating the email", "scheduling the email", "recording", "photo shoot")),
    ("Campaign app (Create/Test Application)", "exclude", re.compile(r"^(create|test|creation of|open pbs) application$", re.I)),
    ("Website maintenance", "keep", rx("plugin update", "backup", "back-up", "technical support", "security monitoring",
                                     "make secure", "on going it changes", "litespeed", "caching$")),
    ("QA & testing", "keep", rx("test(s|ing|ed)?\\b", "uat\\b", "qa\\b", "quality assurance testing", "debug", "troubleshoot",
                                "bug", "fixes\\b", "re-test", "run-through", "adjustments? based")),
    ("Technical SEO", "keep", rx(
        "meta", "title tag", "h1", "alt.?text", "schema", "404", "5xx", "4xx", "broken", "index", "sitemap",
        "redirect", "canonical", "duplicat", "keyword", "site audit", "seo audit", "technical audit", "technical seo",
        "semrush", "page speed", "image optimization", "content optimization", "do.?follow", "no.?follow",
        "too long", "url", "mixed content", "competitor", "page title", "grammar", "spelling", "up to date",
        "cannibal", "h2", "internal link", "anchor", "gsc", "search console", "analytics", "ga ?4",
        "image", "w3c", "speed", "rendering", "on page seo", "search intent", "published posts", "seo performance",
        "geo.?tag", "number of links", "lost domains", "mobile.?friendly", "is mobile", "mobile optimized",
        "navigation working", "tag manager", "seo set.?up", "seo implementation", "seo issues", "rankings",
        "semantic", "secure website")),
    ("Custom software", "keep", rx(
        "api", "php", "flat ?file", "integration", "authentication", "user management", "role management",
        "profile management", "dashboard", "white-label", "message service", "sub-client", "sub-account",
        "gateway", "webhook", "schema implementation", "base code", "deletion", "soft delete", "job for",
        "create scripts", "database", "nutshell", "osticket", "jive", "n8n", "automation", "proc application",
        "error handling", "performance & security", "widget", "avatar", "running totals",
        "count comparison", "stats", "today$", "weekly$", "monthly$", "billing$", "timeline generation",
        "^tasks$", "order download", "email notification", "forget password", "file generation", "laravel", "eloquent", "back-end", "backend", "access rights",
        "audit logs", "validation rules", "registration", "login", "entity", "airtable", "requirements analysis",
        "database design", "caching strategy", "user interface", "ui enhancements", "ux/ui", "ui/ux", "^ui$",
        "input ui", "ui for", "dashboards? ui", "main module", "whitelabel")),
    ("Web build", "keep", rx("design tool", "design functionality", "design viewing", "design created", "redesign")),
    ("Admin & billing", "exclude", rx("graphic designer attending", "assignment of graphic designer")),
    ("Design", "keep", rx("mock.?up", "wireframe", "ui\\b", "ux\\b", "user interface", "design", "style guide",
                          "creative brief", "voice/tone", "graphic", "logo", "color", "colour", "aesthetic")),
    ("E-commerce email & store flows", "decide", rx("welcome series", "post-purchase", "win-back", "abandoned cart",
        "carrier tracking", "returns setup", "customer reviews", "email campaign automation")),
    ("Web build", "keep", rx(
        "page", "header", "footer", "home", "nav", "menu", "responsive", "mobile", "wordpress", "word press",
        "elementor", "shopify", "woo", "theme", "plugin", "app install", "app setup", "product", "collection",
        "cart", "checkout", "shipping", "search", "form", "contact", "blog", "gallery", "landing", "staging",
        "live", "launch", "deploy", "publish", "domain", "dns", "ssl", "hosting", "migrat", "html", "css",
        "java ?script", "pop.?up", "carousel", "template", "image", "section", "slider", "about", "faq",
        "policy", "terms", "pattern", "configurator", "design tool", "calculator", "court", "sample",
        "attribute", "second shelf", "tile", "website", "site\\b", "code", "security", "performance",
        "technical support", "seasonal", "judge.me", "optimization", "text\\b", "stats", "update", "add\\b",
        "remove", "replace", "adjust", "delete", "insert", "placement", "option", "checkbox", "border",
        "divider", "alignment", "drop shadow", "documentation", "rotate", "redesign")),
    ("Content (web)", "keep", rx("content creation", "content publishing", "client provided content", "approved content",
                               "content writing", "copy")),
    ("Project management (web)", "keep", rx(
        "project brief", "discovery meeting", "launch process", "project timeline", "work hours estimate",
        "gathering information", "client provided content", "approved content", "client requests",
        "client revisions", "revisions", "assignment of", "initial submission", "final approval",
        "research \\(custom\\)", "perform a location", "launch process", "brainstorming", "planning session",
        "create a timeline", "project timeline")),
]

TEMPLATE = {"research", "developer", "review", "code", "test", "content", "complex", "medium", "easy",
            "tasks", "logged hours"}

def classify(r):
    t = r["Task"]
    if t == MARK:
        return "Project marker", "exclude", "Zoho's per-project total row"
    if PERIOD.match(t):
        return "Recurring time bucket", "exclude", "A month / week, not a piece of work"
    ows = owners(r["Owner"])
    web_owner = any(o in WEB_PEOPLE for o in ows)
    for cat, act, pat in RULES:
        m = pat.search(t)
        if m:
            # A web keyword on a task nobody worked and nobody owns is still a template placeholder.
            if act == "keep" and not ows and r["Logged h"] == 0 and t.lower() in TEMPLATE:
                break
            return cat, act, f'matched "{m.group(0)}"'
    if not ows and r["Logged h"] == 0:
        return "Template placeholder", "exclude", "Unowned, no time logged"
    if web_owner:
        return "Web (unclear)", "decide", "Owned by a web person, no rule matched"
    return "Other", "exclude", "No web signal"

res = df.apply(classify, axis=1, result_type="expand")
df["Category"], df["Use"], df["Why"] = res[0], res[1], res[2]

def app_user(name):
    p = name.split()
    return (p[0][0] + p[-1]).lower() if len(p) > 1 else name.lower()

GROUP = {"Web build": "Website", "Design": "Website", "QA & testing": "Website", "Content (web)": "Website",
         "Project management (web)": "Website", "Website maintenance": "Website",
         "E-commerce email & store flows": "Website", "Technical SEO": "SEO", "Ongoing SEO & marketing": "SEO",
         "Custom software": "Custom software", "Call center & data": "Call campaign",
         "Campaign app (Create/Test Application)": "Call campaign", "Creative (not web)": "Creative"}
def ptype(g):
    g = g.assign(G=g["Category"].map(GROUP)).dropna(subset=["G"])  # assign BEFORE filtering (empty-frame index trap)
    if g.empty: return "Unknown"
    w = g[g["Logged h"] > 0].groupby("G")["Logged h"].sum()
    if w.empty:  # nothing logged: go by owned rows
        w = g.loc[g["Owner"].map(lambda o: bool(owners(o))).astype(bool)].groupby("G").size()
    if w.empty: return "Unknown"
    w = w / w.sum()
    return " + ".join(k for k, v in w.sort_values(ascending=False).items() if v >= 0.25)
types = df.groupby("Project #").apply(ptype)
df["Project type"] = df["Project #"].map(types)
df["Signal"] = df.apply(lambda r: "time logged" if r["Logged h"] > 0 else ("owned" if owners(r["Owner"]) else "template only"), axis=1)

df["Web people"] = df["Owner"].map(lambda s: ", ".join(o for o in owners(s) if o in WEB_PEOPLE))
df["Usable for history"] = (
    (df["Use"] == "keep") & (df["Logged h"] > 0) & (df["Web people"] != "")
    & df["Project type"].str.contains("Website|SEO|Custom")
).map({True: "yes", False: ""})

cols = ["Project #", "Project type", "Task", "Category", "Use", "Why", "Owner", "Web people", "Associated Team", "Custom Status",
        "Start Date", "Due Date", "Planned h", "Logged h", "Signal", "Usable for history", "Billing Type", "Priority"]
allrows = df[cols]
keep = allrows[allrows["Use"] == "keep"]
decide = allrows[allrows["Use"] == "decide"]

summary = (allrows.groupby(["Use", "Category"])
           .agg(Rows=("Task", "size"), Logged_h=("Logged h", "sum"), Planned_h=("Planned h", "sum"),
                With_time=("Logged h", lambda s: int((s > 0).sum())))
           .reset_index().sort_values(["Use", "Rows"], ascending=[False, False]))
summary["Logged_h"] = summary["Logged_h"].round(1)

# Per person, web work only: what the planner / Esther could learn.
k = keep.assign(Person=keep["Web people"].str.split(", ")).explode("Person")
k = k[k["Person"].fillna("") != ""]
# A shared task's hours are split between its web owners, not credited to each in full.
k["Logged h"] = k["Logged h"] / k["Web people"].str.count(",").add(1)
k["Planned h"] = k["Planned h"] / k["Web people"].str.count(",").add(1)
people = (k.groupby(["Person", "Category"])
          .agg(Tasks=("Task", "size"), With_time=("Logged h", lambda s: int((s > 0).sum())),
               Logged_h=("Logged h", "sum"), Planned_h=("Planned h", "sum"))
          .reset_index())
people["App user (guess)"] = people["Person"].map(app_user)
people["Logged_h"] = people["Logged_h"].round(1)

projects = (allrows.groupby("Project #")
            .agg(Rows=("Task", "size"),
                 Web_rows=("Use", lambda s: int((s == "keep").sum())),
                 Web_logged_h=("Logged h", lambda s: round(s[allrows.loc[s.index, "Use"] == "keep"].sum(), 1)),
                 Start=("Start Date", "first"), Due=("Due Date", "first"), Type=("Project type", "first"))
            .reset_index())

# Work keys the app could give each web person: the catalog's role for each kind of work
# (technical SEO is IT in the catalog). Level is Abby's call — this data can't tell L1 from L2.
ROLE = {"Web build": "IT", "Custom software": "IT", "Technical SEO": "IT", "Website maintenance": "IT",
        "QA & testing": "QA Tester", "Design": "Creative",
        "Project management (web)": "Project Manager", "Content (web)": "Project Coordinator"}
kr = k.assign(Role=k["Category"].map(ROLE))
def examples(g):
    g = g.sort_values("Logged h", ascending=False)
    return "; ".join(f"{t[:40]} ({h:g} h)" for t, h in zip(g["Task"], g["Logged h"].round(1)) if h > 0)[:300]
keys = (kr.groupby(["Person", "Role"])
        .apply(lambda g: pd.Series({"Tasks owned": len(g), "Tasks with time": int((g["Logged h"] > 0).sum()),
                                    "Logged h": round(g["Logged h"].sum(), 1), "Examples": examples(g)}))
        .reset_index())
keys["Suggest key?"] = ((keys["Tasks with time"] >= 2) | (keys["Tasks owned"] >= 5)).map({True: "yes", False: "maybe"})
keys["App user (guess)"] = keys["Person"].map(app_user)
keys = keys.sort_values(["Person", "Logged h"], ascending=[True, False])

# Projects worth turning into Esther "past estimates": 3+ web tasks with real time (>= 15 min).
PLAT = {"shopify": r"shopify|collection|judge\.me|shipping zone|app install|app setup|sample box|\bcart\b|checkout",
        "wordpress": r"wordpress|word press|elementor|plugin|litespeed|\bwp\b",
        "custom": r"laravel|\bphp\b|\bapi\b|react|next\.?js|dashboard|flat ?file"}
real = keep[keep["Logged h"] >= 0.25]
cand = []
for pnum, g in real.groupby("Project #"):
    if len(g) < 3: continue
    text = " ".join(allrows.loc[allrows["Project #"] == pnum, "Task"]).lower()
    hits = {n: len(re.findall(r, text)) for n, r in PLAT.items()}
    best = max(hits, key=hits.get)
    cand.append({"Project #": pnum, "Project type": g["Project type"].iloc[0],
                 "Platform (guess)": best if hits[best] else "unknown",
                 "Tasks with time": len(g), "Logged h": round(g["Logged h"].sum(), 1),
                 "Top tasks": examples(g)})
cand = pd.DataFrame(cand)

with pd.ExcelWriter(out) as w:
    summary.to_excel(w, sheet_name="Summary", index=False)
    keep.to_excel(w, sheet_name="Web tasks", index=False)
    decide.to_excel(w, sheet_name="Needs a decision", index=False)
    keys.to_excel(w, sheet_name="Suggested work keys", index=False)
    cand.to_excel(w, sheet_name="Esther reference candidates", index=False)
    people.to_excel(w, sheet_name="Web work by person", index=False)
    projects.to_excel(w, sheet_name="Projects", index=False)
    allrows.to_excel(w, sheet_name="All rows", index=False)

# One CSV per candidate: the web tasks with real time. Client names stay in; Esther removes
# them when she reads the upload. Platform is left out — she marks it unknown rather than guess.
import os
refdir = os.path.join(os.path.dirname(src), "zoho-references")
os.makedirs(refdir, exist_ok=True)
for pnum in cand["Project #"]:
    if pnum == 6: continue
    g = real[real["Project #"] == pnum].sort_values(["Category", "Logged h"], ascending=[True, False])
    rows = pd.DataFrame({"Phase": g["Category"], "Task": g["Task"], "Role": g["Category"].map(ROLE),
                         "Quantity": 1, "Hours": g["Logged h"].round(2)})
    with open(os.path.join(refdir, f"past-project-{pnum:02d}.csv"), "w", encoding="utf-8-sig", newline="") as f:
        f.write(f"# Past project {pnum} - ACTUAL hours logged in Zoho Projects (not a quote). "
                f"{g['Project type'].iloc[0]}. Total {g['Logged h'].sum():.1f} h.\n")
        rows.to_csv(f, index=False)

pd.set_option("display.width", 200)
print(summary.to_string(index=False))
print(projects["Type"].value_counts().to_string())
print("\nweb rows usable for history:", (keep["Usable for history"] == "yes").sum())
