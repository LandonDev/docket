import type { TeamsLibrary } from "@shared/contract-work-office";
import { registry } from "../../lib/connection";
import { searchNames } from "../../surfaces/settings/parts/searchNames";

/** A library's name as its Settings row reads it. */
export const libraryTitle = (l: Pick<TeamsLibrary, "kind" | "team" | "library">): string => (l.kind === "mine" ? "My files" : l.library ? `${l.team} ${l.library}` : l.team);

/** Every folder's name on this computer for Settings' search (`useSearchResults`), each opening Work, Files. */
export const folderNames = searchNames("files", "Work, Files", () =>
  registry
    .primary()
    .request<{ libraries: TeamsLibrary[] }>("work.office.filesLibraries", {})
    .then((value) => value.libraries.map(libraryTitle)),
);

/**
 * The reveal's id for one folder's row of Settings → Work → Files (`requestSettings("files", folderRow(id))`), by its
 * library's id, which names its computer too. A place of Files names its library by its own id: a channel's is the
 * library's, then "/" and the channel.
 */
export const folderRow = (libraryId: string): string => `files.folder:${libraryId}`;
export const folderRowOfPlace = (placeId: string): string => folderRow(placeId.split("/")[0]!);
