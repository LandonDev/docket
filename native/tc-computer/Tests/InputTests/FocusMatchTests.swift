import ComputerProtocol
import Input
import Testing

/// An AX element as the focus check reads it; `===` is CFEqual.
private final class Node: FocusNode {
    let role: String?
    let frame: ComputerProtocol.Rect?
    let parent: Node?
    var reportsFocused: Bool
    init(_ role: String, _ frame: ComputerProtocol.Rect?, in parent: Node?, focused: Bool = false) {
        self.role = role
        self.frame = frame
        self.parent = parent
        reportsFocused = focused
    }
    func isSame(_ other: Node) -> Bool { self === other }
}

/// The keyboard is in the named field, or no key is sent (§25.9). Safari's code field on Google's sign-in
/// page (Mac mini, 2026-12-17): the read's [130] said focused, and the same-object check refused it.
@Suite struct FocusMatchTests {
    private let fieldFrame = Rect(x: 400, y: 300, w: 320, h: 44)
    private let window = Node("AXWindow", Rect(x: 0, y: 0, w: 1200, h: 900), in: nil)
    private var page: Node { Node("AXWebArea", Rect(x: 0, y: 80, w: 1200, h: 820), in: window) }

    @Test func theSameObjectHoldsIt() {
        let field = Node("AXTextField", fieldFrame, in: page)
        #expect(FocusMatch.holds(named: field, focused: .element(field)))
    }

    @Test func aChildOfTheNamedFieldHoldsIt() {
        let field = Node("AXTextField", fieldFrame, in: page, focused: true)
        let inner = Node("AXGroup", Rect(x: 402, y: 302, w: 280, h: 40), in: field)
        #expect(FocusMatch.holds(named: field, focused: .element(inner)))
        field.reportsFocused = false
        #expect(FocusMatch.holds(named: field, focused: .element(inner)))
    }

    @Test func aTwinInTheSameWebAreaHoldsIt() {
        let page = page
        let field = Node("AXTextField", fieldFrame, in: page, focused: true)
        let twin = Node("AXTextField", fieldFrame, in: page)
        #expect(FocusMatch.holds(named: field, focused: .element(twin)))
        // the twin alone: role and frame, whatever the named field says
        field.reportsFocused = false
        #expect(FocusMatch.holds(named: field, focused: .element(twin)))
        // the web area itself handed out again
        let pageAgain = Node("AXWebArea", page.frame, in: window)
        #expect(FocusMatch.holds(named: field, focused: .element(Node("AXTextField", fieldFrame, in: pageAgain))))
    }

    @Test func aFieldThatSaysItIsFocusedHoldsItWhenTheKeyboardIsInItsPage() {
        let page = page
        let field = Node("AXTextField", fieldFrame, in: page, focused: true)
        // AutoFill's button narrowed the object the app hands out
        let decorated = Node("AXTextField", Rect(x: 400, y: 300, w: 288, h: 44), in: page)
        #expect(FocusMatch.holds(named: field, focused: .element(decorated)))
        #expect(FocusMatch.holds(named: field, focused: .element(page)))
    }

    @Test func focusElsewhereIsRefused() {
        let page = page
        let field = Node("AXTextField", fieldFrame, in: page, focused: true)
        // the address bar: Safari names it, and the page's field still says focused (seen on the MacBook Pro);
        // keys posted then went to the bar
        let addressBar = Node("AXTextField", Rect(x: 300, y: 40, w: 600, h: 30), in: window)
        #expect(!FocusMatch.holds(named: field, focused: .element(addressBar)))
        #expect(!FocusMatch.holds(named: field, focused: .unknown))
        // another field of the page, while the named one does not say focused
        field.reportsFocused = false
        let other = Node("AXTextField", Rect(x: 400, y: 360, w: 320, h: 44), in: page)
        #expect(!FocusMatch.holds(named: field, focused: .element(other)))
        #expect(!FocusMatch.holds(named: field, focused: .element(page)))
        // a twin by frame in another page is not the field
        let otherPage = Node("AXWebArea", Rect(x: 0, y: 0, w: 600, h: 400), in: window)
        #expect(!FocusMatch.holds(named: field, focused: .element(Node("AXTextField", fieldFrame, in: otherPage))))
    }

    /// What Safari 27.2 really answers, read on the MacBook Pro: in the background, a page field that took
    /// AXFocused says focused while the app has no focused element (kAXErrorNoValue), and posted keys land in it.
    @Test func safarisNoFocusedElementHoldsAPageFieldThatSaysItIsFocused() {
        let field = Node("AXTextField", fieldFrame, in: page, focused: true)
        #expect(FocusMatch.holds(named: field, focused: .none))
        field.reportsFocused = false
        #expect(!FocusMatch.holds(named: field, focused: .none))
        // an app's own field: none is no answer for it
        #expect(!FocusMatch.holds(named: Node("AXTextField", fieldFrame, in: window, focused: true), focused: .none))
        // no answer at all is never focus
        #expect(!FocusMatch.holds(named: Node("AXTextField", fieldFrame, in: page, focused: true), focused: .unknown))
    }

    @Test func anAppsOwnFieldStillNeedsTheSameObjectOrAChild() {
        let field = Node("AXTextField", fieldFrame, in: window, focused: true)
        #expect(!FocusMatch.holds(named: field, focused: .element(Node("AXTextField", fieldFrame, in: window))))
        #expect(FocusMatch.holds(named: field, focused: .element(Node("AXStaticText", nil, in: field))))
    }

    @Test func thePastesSecondCheckKnowsATwin() {
        let page = page
        let field = Node("AXTextField", fieldFrame, in: page)
        #expect(FocusMatch.sameField(field, Node("AXTextField", fieldFrame, in: page)))
        #expect(!FocusMatch.sameField(field, Node("AXTextField", Rect(x: 400, y: 360, w: 320, h: 44), in: page)))
        #expect(!FocusMatch.sameField(field, Node("AXTextArea", fieldFrame, in: page)))
    }
}
