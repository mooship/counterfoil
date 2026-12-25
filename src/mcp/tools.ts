import { checkTitlesTool } from './check-titles.ts';
import { findTitleTool } from './find-title.ts';
import { getStubTool } from './get-stub.ts';
import { getTasteProfileTool } from './get-taste-profile.ts';
import { listChangesTool } from './list-changes.ts';
import { listNewSeasonsTool } from './list-new-seasons.ts';
import { searchLibraryTool } from './search-library.ts';

/** Every tool there is, in the order of SPEC.md 5.3. A new one is a file of its own and a line here. */
export const tools = [
  findTitleTool,
  checkTitlesTool,
  searchLibraryTool,
  getStubTool,
  getTasteProfileTool,
  listNewSeasonsTool,
  listChangesTool,
];
