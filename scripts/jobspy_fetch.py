#!/usr/bin/env python3
"""Portal discovery (LinkedIn, Indeed, Naukri, and optionally Glassdoor and Google) through JobSpy (MIT).

Needs python-jobspy 1.4.x on Python 3.10+. The app installs it for you into <data folder>/python
(Job searches page); by hand: pip install python-jobspy==1.4.1

Usage:
  jobspy_fetch.py config/search.json                      every enabled search and site, JSON array on stdout
  jobspy_fetch.py config/search.json --only N --site S    one search (index N) on one site, JSON object on stdout:
                                                          {"rows": [...], "error": null | "text", "warnings": [...]}

Discovery only: the app never auto-submits on these sites. One site failing (rate limit, block) never stops the others.
"""
import json
import math
import sys
from datetime import date, timedelta

# Locations that mean India, so Indeed and Glassdoor use their Indian sites without being told.
INDIA_PLACES = (
    "india", "bengaluru", "bangalore", "mumbai", "pune", "hyderabad", "delhi", "new delhi", "gurugram", "gurgaon",
    "noida", "chennai", "kolkata", "ahmedabad", "kochi", "jaipur", "chandigarh", "indore", "coimbatore",
)

FIELDS = (
    "site", "id", "title", "company", "location", "job_url", "job_url_direct", "description", "date_posted",
    "min_amount", "max_amount", "currency", "interval", "salary_source", "experience_range", "skills",
    "company_rating", "company_reviews_count", "job_level", "job_function", "job_type", "is_remote",
    "work_from_home_type", "company_industry", "vacancy_count",
)


def clean(value):
    if value is None:
        return None
    if isinstance(value, float) and math.isnan(value):
        return None
    try:
        import pandas as pd  # NaT and NA are not JSON
        if value is pd.NaT or value is pd.NA:
            return None
    except ImportError:
        pass
    if isinstance(value, bool):
        return value
    if isinstance(value, (str, int, float)):
        return value
    if isinstance(value, (list, tuple)):
        return [clean(v) for v in value]
    return str(value)


def india(location):
    low = (location or "").lower()
    return any(p in low for p in INDIA_PLACES)


def build_kwargs(search, site):
    location = search.get("location")
    remote = bool(location) and location.strip().lower() == "remote"
    country = search.get("countryIndeed") or ("India" if india(location) else None)
    kwargs = {
        "site_name": [site],
        "search_term": search["term"],
        "results_wanted": int(search.get("results", 20)),
        "hours_old": int(search.get("hoursOld", 72)),
        # Without this LinkedIn and Naukri return no description at all; the scorer needs the full text.
        "fetch_description": True,
        "verbose": 0,
    }
    if remote:
        kwargs["is_remote"] = True
        if country:
            kwargs["location"] = country
    elif location:
        kwargs["location"] = location
    if country:
        kwargs["country_indeed"] = country
    if site == "naukri":
        # With hours_old, Naukri sorts by freshness and its keyword match is loose (a "product manager" search
        # returned designers and developers). Without it the results are ranked by relevance, so ask for
        # more than wanted, and apply the age limit afterwards (see run_site).
        kwargs.pop("hours_old")
        kwargs["results_wanted"] = min(max(kwargs["results_wanted"] * 2, 20), 60)
    if site == "google":
        kwargs["google_search_term"] = search.get("googleTerm") or "{} jobs {}{}".format(
            search["term"], "near " + location if location and not remote else "", " since yesterday" if kwargs["hours_old"] <= 48 else ""
        ).strip()
    return kwargs


def run_site(scrape_jobs, search, site):
    """One search on one site. Returns (rows, error, warnings); never raises."""
    try:
        frame = scrape_jobs(**build_kwargs(search, site))
    except Exception as exc:  # a blocked or rate-limited site must not stop the others
        return [], "{}: {}".format(type(exc).__name__, exc), []
    attrs = getattr(frame, "attrs", {}) or {}
    error = (attrs.get("errors") or {}).get(site)
    warnings = list((attrs.get("warnings") or {}).get(site) or [])
    rows = []
    for record in frame.to_dict(orient="records"):
        row = {name: clean(record.get(name)) for name in FIELDS}
        row["site"] = row["site"] or site
        rows.append(row)
    if site == "naukri":
        cutoff = date.today() - timedelta(days=math.ceil(int(search.get("hoursOld", 72)) / 24))
        rows = [r for r in rows if not r["date_posted"] or str(r["date_posted"]) >= cutoff.isoformat()]
        rows = rows[: int(search.get("results", 20))]
    return rows, error, warnings


def main(argv) -> int:
    if len(argv) < 2:
        print(json.dumps({"error": "usage: jobspy_fetch.py config/search.json [--only N --site S]"}), file=sys.stderr)
        return 64
    try:
        from jobspy import scrape_jobs
    except ImportError:
        print(json.dumps({"error": "python-jobspy is not installed. Open Job searches in the app and press Install."}), file=sys.stderr)
        return 2

    try:
        with open(argv[1], encoding="utf-8") as fh:
            config = json.load(fh)
    except (OSError, ValueError) as exc:
        print(json.dumps({"error": "Could not read the search file: {}".format(exc)}), file=sys.stderr)
        return 3
    searches = config.get("searches", [])

    def opt(name):
        return argv[argv.index(name) + 1] if name in argv and argv.index(name) + 1 < len(argv) else None

    only, site = opt("--only"), opt("--site")
    if only is not None:
        if not site or not only.isdigit() or int(only) >= len(searches):
            print(json.dumps({"error": "--only needs a valid search index and --site"}), file=sys.stderr)
            return 64
        rows, error, warnings = run_site(scrape_jobs, searches[int(only)], site)
        json.dump({"rows": rows, "error": error, "warnings": warnings}, sys.stdout)
        return 0

    out = []
    for search in searches:
        if search.get("enabled") is False:
            continue
        for s in search.get("sites") or ["linkedin", "indeed"]:
            rows, error, _ = run_site(scrape_jobs, search, s)
            if error:
                print(json.dumps({"search": search["term"], "site": s, "error": error}), file=sys.stderr)
            out.extend(rows)
    json.dump(out, sys.stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
