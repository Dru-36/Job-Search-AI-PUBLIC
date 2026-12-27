import type { Profile } from "../types";
import { userRoot } from "../paths";
import { loadAllBoards, loadBoards, saveBoards, type BoardConfig } from "./boards";
import { isEnabled, loadSearches, saveSearches } from "./jobspy";
import { planBoards, planJobspySearches, type JobspySearch } from "./plan";

/**
 * Switches on every source your profile calls for in one go: portal searches (LinkedIn, Indeed, Naukri) and the
 * remote and abroad job boards. Adds what is missing and never changes or removes what you already have.
 */

const searchKey = (s: JobspySearch) => `${s.term.toLowerCase()}|${s.location.toLowerCase()}`;

export interface SourcePlan {
  searches: JobspySearch[];
  boards: BoardConfig[];
}

/** What the profile calls for that isn't in your files yet. */
export function missingSources(profile: Profile, root = userRoot()): SourcePlan {
  const searches = new Set(loadSearches(root).map(searchKey));
  const boards = new Set(loadAllBoards(root).map((b) => b.source));
  return {
    searches: planJobspySearches(profile).filter((s) => !searches.has(searchKey(s))),
    boards: planBoards(profile).filter((b) => !boards.has(b.source)),
  };
}

export function turnOnSources(profile: Profile, root = userRoot()): SourcePlan {
  const add = missingSources(profile, root);
  if (add.searches.length) saveSearches([...loadSearches(root), ...add.searches], root);
  if (add.boards.length) saveBoards([...loadAllBoards(root), ...add.boards], root);
  return add;
}

/** How many sources beyond the watch list are switched on. A file that can't be read counts as none. */
export function sourcesOn(root = userRoot()): { searches: number; boards: number } {
  let boards = 0;
  try {
    boards = loadBoards(root).length;
  } catch {
    // The Sources page shows what is wrong with the file.
  }
  return { searches: loadSearches(root).filter(isEnabled).length, boards };
}
