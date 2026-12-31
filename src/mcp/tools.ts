import { addTitleTool } from './add-title.ts';
import { checkTitlesTool } from './check-titles.ts';
import { deleteViewingTool } from './delete-viewing.ts';
import { editViewingTool } from './edit-viewing.ts';
import { findTitleTool } from './find-title.ts';
import { getStubTool } from './get-stub.ts';
import { getTasteProfileTool } from './get-taste-profile.ts';
import { listChangesTool } from './list-changes.ts';
import { listNewSeasonsTool } from './list-new-seasons.ts';
import { logViewingsTool } from './log-viewings.ts';
import { orderWatchlistTool } from './order-watchlist.ts';
import { recordSuggestionsTool } from './record-suggestions.ts';
import { resolveSuggestionsTool } from './resolve-suggestions.ts';
import { searchLibraryTool } from './search-library.ts';
import { setTasteRuleTool } from './set-taste-rule.ts';
import { undoChangeTool } from './undo-change.ts';
import { updateStubsTool } from './update-stubs.ts';

/** Every tool there is, in the order of SPEC.md 5.3 and 5.4. A new one is a file of its own and a line here. */
export const tools = [
  findTitleTool,
  checkTitlesTool,
  searchLibraryTool,
  getStubTool,
  getTasteProfileTool,
  listNewSeasonsTool,
  listChangesTool,
  logViewingsTool,
  updateStubsTool,
  orderWatchlistTool,
  addTitleTool,
  recordSuggestionsTool,
  resolveSuggestionsTool,
  setTasteRuleTool,
  editViewingTool,
  deleteViewingTool,
  undoChangeTool,
];
