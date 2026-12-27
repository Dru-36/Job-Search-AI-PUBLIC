import type { Metadata } from "next";
import Link from "next/link";
import { readOwnCompanies } from "@/lib/profile-store";
import { Callout, PageHeader } from "../ui";
import { WatchList } from "./watch-list";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Companies to watch" };

export default async function CompaniesPage() {
  const own = readOwnCompanies();
  const companies = own.exists && "value" in own ? own.value : [];
  return (
    <>
      <PageHeader
        title="Companies to watch"
        lead={<>Every morning the app reads these companies&apos; public job boards for new postings. It works with companies that hire through Greenhouse, Lever, Ashby, Workday or SmartRecruiters (most large employers in India use Workday). For a company on another system, add its jobs one at a time from <Link href="/jobs/new">Add a job</Link>.</>}
      />
      {own.exists && "error" in own && (
        <Callout tone="bad" alert title="Your saved watch list couldn't be read">
          {own.error}. Adding a company here replaces it; the old file is kept as companies.json.bak.
        </Callout>
      )}
      {!own.exists && (
        <Callout title="Using the example companies">
          Until you add a company of your own, discovery uses the example companies that ship with the app.
        </Callout>
      )}
      <WatchList companies={companies} />
    </>
  );
}
