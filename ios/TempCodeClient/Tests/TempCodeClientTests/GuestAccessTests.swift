import Foundation
import Testing
import TempCodeContract
@testable import TempCodeClient

@Suite struct GuestAccessTests {
    struct Fixture: Decodable {
        struct Rule: Decodable {
            let raw: GuestLinkRow.Access
            let refusal: String?
            let normalized: Methods.WorkGuestsCreate.Params.Access
        }
        struct Link: Decodable {
            let row: GuestLinkRow
            let words: String
            let facts: String
            let matches: Bool
        }
        let publicDomains: [String]
        let rules: [Rule]
        let links: [Link]
    }

    @Test func shareFixture() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("Fixtures/share/rules.json")
        let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
        #expect(Set(fixture.publicDomains) == GuestRule.publicDomains)
        for item in fixture.rules {
            var draft = GuestLinkDraft()
            draft.name = "Ana"
            draft.rule = GuestRule(item.raw)
            draft.rule.text = draft.rule.text.replacingOccurrences(of: ", ", with: "\n")
            #expect(draft.rule.refusal == item.refusal)
            #expect(draft.rule.access == item.normalized)
            #expect(draft.rule.createAccess == (draft.rule.kind == .anyone ? nil : item.normalized))
            #expect(draft.canCreate() == (item.refusal == nil))
        }
        let people = fixture.links.flatMap { $0.row.people ?? [] }
        #expect(ShareRules.people(Array(people.reversed())).map(\.removedAt) == [nil, 3])
        for item in fixture.links {
            let link = item.row
            #expect(ShareRules.accessWords(link.access) == item.words)
            let facts = ShareRules.facts(link, roles: 3)
            #expect(facts.hasPrefix(item.facts.replacingOccurrences(of: "Edit, ", with: "Edit · ") + " · made "))
            let mine = PeopleRules.links([link], name: " Ána ", emails: ["other@work.edu", "ANA@PURDUE.EDU"], now: 4)
            #expect(!mine.isEmpty == item.matches)
        }
    }

    @Test func addressAndPeople() throws {
        let domain = GuestLinkRow.Access.domain(.init(domains: ["purdue.edu"]))
        #expect(ShareRules.addressFooter(domain) == "Opens for anyone at purdue.edu, by a mailed code. This address shows once.")
        #expect(ShareRules.addressFooter(nil) == "This address shows once.")
        #expect(ShareRules.emptyPeople(nil) == "No one has proved an email yet.")
        #expect(ShareRules.emptyPeople(0) == "No one is under this link now.")
        #expect(ShareRules.emptyPeople(1).hasPrefix("1 person proved"))
        #expect(ShareRules.emptyPeople(2).hasPrefix("2 people proved"))
        let set = Methods.WorkGuestsSetAccess.Params(linkId: "l", access: GuestRule().setAccess)
        let data = try JSONEncoder().encode(set)
        let decoded = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        #expect(decoded?["access"] as? [String: String] == ["kind": "anyone"])
        let person = Methods.WorkGuestsRemovePerson.Params(linkId: "l", personId: "p")
        let encoded = try JSONEncoder().encode(person)
        let fields = try JSONDecoder().decode([String: String].self, from: encoded)
        #expect(fields == ["linkId": "l", "personId": "p"])
        #expect(Methods.WorkGuestsRemovePerson.name == "work.guests.removePerson")
        #expect(Methods.WorkGuestsAllowPerson.name == "work.guests.allowPerson")
        #expect(Methods.WorkGuestsSetAccess.name == "work.guests.setAccess")
        func seen(_ open: Int, _ last: Int?, _ removed: Int?) -> String {
            ShareRules.seen(.init(id: "p", email: "a@b.edu", name: "A", via: .code, provedAt: 1, lastSeenAt: last, open: open, removedAt: removed))
        }
        #expect(seen(1, 2, nil) == "In it now")
        #expect(seen(0, nil, nil) == "Not opened yet")
        #expect(seen(1, 2, 3).hasPrefix("Removed "))
    }

    @Test func purdueStartsOnItsDomainAndSaysWhatACodeProves() {
        let inside = "Purdue's data: anyone who can read a purdue.edu mailbox can open this. A mailed code is not Purdue's sign-in."
        let outside = "Purdue's data: this shares it outside Purdue."
        #expect(GuestRule.purdue == GuestRule(.domain(.init(domains: ["purdue.edu"]))))
        #expect(GuestRule.purdue.refusal == nil)
        #expect(ShareRules.purdueLine(.purdue) == inside)
        #expect(ShareRules.purdueLine(GuestRule(kind: .domain, text: "@Purdue.edu")) == inside)
        #expect(ShareRules.purdueLine(GuestRule(kind: .emails, text: "ana@purdue.edu, ken@purdue.edu")) ==
            "Purdue's data: anyone who can read one of these purdue.edu mailboxes can open this. A mailed code is not Purdue's sign-in.")
        let many = (0...50).map { "p\($0)@purdue.edu" }.joined(separator: ", ")
        #expect(ShareRules.purdueLine(GuestRule(kind: .emails, text: many)) == outside)
        #expect(ShareRules.purdueLine(GuestRule()) == outside)
        #expect(ShareRules.purdueLine(GuestRule(kind: .domain, text: "purdue.edu, acme.com")) == outside)
        #expect(ShareRules.purdueLine(GuestRule(kind: .domain, text: "mail.purdue.edu")) == outside)
        #expect(ShareRules.purdueLine(GuestRule(kind: .emails, text: "ana@purdue.edu, nope")) == outside)
        #expect(ShareRules.purdueLine(GuestRule(kind: .domain, text: "")) == outside)
    }
}
