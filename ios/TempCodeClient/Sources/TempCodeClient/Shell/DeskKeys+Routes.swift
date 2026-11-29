import Foundation

// The routes as the key rules read them (Shell/DeskKeys.swift): plain facts, so the rules are tested without routes.

extension Route {
    /// This route at the sidebar's top is Files, or one of its folders.
    public var isFilesList: Bool {
        switch self {
        case .place(.files, _), .folder: true
        default: false
        }
    }

    /// This route at the detail's root, to Files.
    public var filesSpot: DeskKeys.FilesSpot {
        switch self {
        case .workView(_, _, let view) where view == "files": .files
        case .filesFile: .file
        default: .other
        }
    }
}
