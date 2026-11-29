#if DEBUG
import SwiftUI

/// DEBUG only: the look gallery, opened over everything with
/// `TC_TEST_ROUTE=look`. Its first page holds the system's own controls
/// under the neutral tint (a slider, a stepper, the two date pickers, a
/// switch, a field's caret, a menu with its tick, an alert), the buttons the
/// tint fills, and the spinner beside the system's at each control size, so
/// one shot in each theme shows what the palette does to the parts the
/// system draws. UITests/LookTests.swift opens the menu and the alert.
struct LookGallery: View {
    @State private var level = 0.4
    @State private var count = 3
    @State private var day = Date(timeIntervalSince1970: 1_795_000_000)
    @State private var on = true
    @State private var text = "Caret here"
    @State private var choice = "Two"
    @State private var alert = false
    @FocusState private var focused: Bool

    var body: some View {
        TabView {
            Tab("Look", systemImage: "paintpalette") {
                NavigationStack {
                    page
                        .navigationTitle("Look")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar {
                            ToolbarItem(placement: .topBarTrailing) {
                                Button("Settings", systemImage: "gearshape") {}
                            }
                        }
                }
            }
            Tab("Other", systemImage: "tray") {
                Text("Other")
            }
        }
        .modifier(LookTintProbe())
        .accessibilityIdentifier("look-gallery")
    }

    private var page: some View {
        Form {
            Section("Controls") {
                Slider(value: $level)
                Slider(value: $level).tint(Tint.accent)
                Stepper("Count \(count)", value: $count)
                DatePicker("Day", selection: $day, displayedComponents: .date)
                Toggle("Switch", isOn: $on)
                TextField("Field", text: $text).focused($focused)
                Picker("Menu", selection: $choice) {
                    ForEach(["One", "Two", "Three"], id: \.self) { Text($0) }
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("look-menu")
                Button("Show an alert") { alert = true }
                    .accessibilityIdentifier("look-alert")
            }
            Section("Filled by the tint") {
                HStack {
                    Button("Prominent") {}.buttonStyle(.borderedProminent)
                    Button("Glass") {}.buttonStyle(.glassProminent)
                    Button("Bordered") {}.buttonStyle(.bordered)
                }
                HStack {
                    Button("Prominent") {}.buttonStyle(.borderedProminent).foregroundStyle(Tint.primaryInk)
                    Button("Glass") {}.buttonStyle(.glassProminent).foregroundStyle(Tint.primaryInk)
                    Button("Kit") {}.tcGlassButton(prominent: true)
                }
                HStack {
                    Button("Warning") {}.tcGlassButton(prominent: true).tint(Tint.warning)
                    Button("Delete") {}.tcGlassButton(prominent: true).tint(Tint.destructive)
                }
                HStack {
                    PillButton("Accent pill", tint: .accentColor) {}
                    PillButton("Plain pill") {}
                }
                Text("Accent words").foregroundStyle(Color.accentColor)
            }
            Section("Spinner beside the system's") {
                ForEach([ControlSize.mini, .small, .regular, .large], id: \.self) { size in
                    HStack(spacing: 16) {
                        ProgressView().controlSize(size).border(Edge.input)
                        ProgressView().progressViewStyle(.circular).controlSize(size).border(Edge.input)
                        ProgressView().controlSize(size).tint(Tint.success)
                        Text(String(describing: size)).textStep(.meta)
                    }
                }
                ProgressView(value: 0.4)
            }
            Section("Graphical date") {
                DatePicker("Day", selection: $day, displayedComponents: .date).datePickerStyle(.graphical)
            }
        }
        .alert("An alert", isPresented: $alert) {
            Button("Delete", role: .destructive) {}
            Button("Keep") {}
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Its words and buttons under the neutral tint.")
        }
        .onAppear { focused = true }
    }
}

/// `TC_TEST_LOOK_TINT=asset` tints the gallery with the AccentColor asset in
/// place of the root's `Tint.primary`, to compare how the system's bars take each.
private struct LookTintProbe: ViewModifier {
    func body(content: Content) -> some View {
        if ProcessInfo.processInfo.environment["TC_TEST_LOOK_TINT"] == "asset" {
            content.tint(Color.accentColor)
        } else {
            content
        }
    }
}

extension View {
    /// DEBUG only: the look gallery over the root when the proof's route is `look`.
    func lookGalleryRoute(_ route: String?) -> some View {
        // A presentation starts its own styles (the spinner's among them): the cover sets the root look again.
        fullScreenCover(isPresented: .constant(route == "look")) { LookGallery().rootLook() }
    }
}
#endif
