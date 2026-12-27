import type { Metadata } from "next";
import { findPlaceholders, readOwnProfile } from "@/lib/profile-store";
import { PERSONAL_FILES, userPath } from "@/lib/paths";
import { saveProfileSectionsAction } from "./actions";
import { ProfileEditor } from "./editor";
import { SECTION_FIELDS, type SectionId } from "./sections";
import { ButtonLink, Callout, EmptyState, PageHeader } from "../ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your profile" };

const ALL: SectionId[] = ["about", "experience", "skills", "answers", "targeting", "tracks", "mobility"];

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const own = readOwnProfile();

  if (!own.exists) {
    return (
      <>
        <PageHeader title="Your profile" />
        <EmptyState title="You don't have a profile yet" action={<ButtonLink href="/setup" variant="primary">Start setup</ButtonLink>}>
          Setup drafts one from your CV in a couple of minutes, or lets you type it in.
        </EmptyState>
      </>
    );
  }
  if ("error" in own) {
    return (
      <>
        <PageHeader title="Your profile" />
        <Callout tone="bad" alert title="Your saved profile can't be opened in the editor">
          {own.error}
          <div className="small" style={{ marginTop: 6 }}>
            The file is <code>{userPath(PERSONAL_FILES.profile)}</code>. The version before your last save is next to it, as <code>profile.json.bak</code>.
          </div>
        </Callout>
        {own.raw !== undefined && (
          <details>
            <summary>Advanced: view JSON</summary>
            <pre className="jd small">{JSON.stringify(own.raw, null, 2)}</pre>
          </details>
        )}
      </>
    );
  }

  const profile = own.value;
  const placeholders = findPlaceholders(profile);
  return (
    <>
      <PageHeader
        title="Your profile"
        lead="Everything the app knows about you. Scoring checks each job against your roles, points and skills; tailoring may only use those same facts."
        actions={
          <>
            <ButtonLink href="/cv" size="sm">Master CV</ButtonLink>
            {profile.tracks.map((t) => <ButtonLink key={t.id} href={`/cv/${encodeURIComponent(t.id)}`} external size="sm">{t.name}</ButtonLink>)}
          </>
        }
      />
      {placeholders.length > 0 && (
        <Callout tone="warn" title="Still example text in your profile">
          {placeholders.slice(0, 6).join("; ")}
          {placeholders.length > 6 ? ` and ${placeholders.length - 6} more` : ""}. Replace it before tailoring anything.
        </Callout>
      )}
      <ProfileEditor initial={profile} sections={ALL} save={saveProfileSectionsAction} layout="tabs" initialTab={tab && tab in SECTION_FIELDS ? (tab as SectionId) : undefined} cvLinks />
      <details className="small" style={{ marginTop: 32 }}>
        <summary>Advanced: view JSON</summary>
        <p className="muted">Saved at <code>{userPath(PERSONAL_FILES.profile)}</code>. The previous version is kept as <code>profile.json.bak</code>.</p>
        <pre className="jd">{JSON.stringify(profile, null, 2)}</pre>
      </details>
    </>
  );
}
