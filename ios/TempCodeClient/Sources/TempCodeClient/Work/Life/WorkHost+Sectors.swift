import Foundation
import TempCodeContract

private enum ReadSectors: ContractMethod {
    static let name = "work.lifeos.sectors"
    struct Params: Codable, Hashable, Sendable { let version: Int }
    struct Output: Codable, Hashable, Sendable {
        let ok: Bool
        let code: String?
        let value: SectorDirectory?
    }
}

extension WorkHost {
    /// Called by a visible sector picker. Status changes and a new connection restart its task.
    public func readSectors() async -> SectorRead {
        let generation = linkUps
        guard isOn, linked, !keyRevoked else { return .offline }
        let hello = await socket.status.lastHello
        guard !environment.isRelayed, hello?.features?.contains("lifeos.sectors.v1") == true else { return .legacy }
        guard may(.sectorDirectory), case .connected(let session)? = lifeos?.lifeos else { return .denied }
        let status = lifeos
        do {
            let reply = try await socket.request(ReadSectors.self, .init(version: 1))
            guard !Task.isCancelled, generation == linkUps, isOn, linked, !keyRevoked, lifeos == status else { return .denied }
            return SectorRead.resolve(reply.ok ? reply.value : nil, code: reply.code, owner: session.ownerId)
        } catch {
            return .offline
        }
    }

    public func createJob(name: String, sector: String, directory: SectorDirectory, operation: String) async throws -> WorkspaceMeta {
        guard case .ready(let current) = await readSectors(), current.canManage, current.accepts(sector, from: directory) else {
            throw ActionError.refused(message: "Review the LifeOS sector and try again.", forbidden: false)
        }
        let epoch = linkUps
        let status = lifeos
        let made = try await socket.request(Methods.WorkspaceCreate.self, .init(
            name: name, kind: .work, sector: .set(sector),
            sectorAccount: .init(issuer: current.issuer, ownerId: current.ownerId, session: current.session),
            sectorOperation: operation))
        guard epoch == linkUps, isOn, linked, !keyRevoked, lifeos?.lifeos == status?.lifeos,
              made.kind == .work, made.sector == sector else { throw CancellationError() }
        return made
    }
}
