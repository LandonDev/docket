#if DEBUG
import SwiftUI

/// DEBUG only: the look gallery, opened over everything with
/// `TC_TEST_ROUTE=look`. Its first page holds the system's own controls
/// under the neutral tint (a slider, a stepper, the two date pickers, a
/// switch, a field's caret, a menu with its tick, an alert, a tab bar and bar
/// buttons), the buttons the tint fills, and the spinner beside the system's
/// at each control size, so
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
                            // The system's bar buttons draw their symbols monochrome (RootLook.swift).
                            ToolbarItem(placement: .topBarLeading) {
                                Button("Settings", systemImage: "gearshape") {}
                            }
                            ToolbarItem(placement: .topBarTrailing) {
                                Button("Flag", systemImage: "flag") {}
                            }
                        }
                }
            }
            Tab("Other", systemImage: "tray") {
                Text("Other")
            }
        }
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
                TextField("Field", text: $text).focused($focused).accessibilityIdentifier("look-field")
                Picker("Menu", selection: $choice) {
                    ForEach(["One", "Two", "Three"], id: \.self) { Text($0) }
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("look-menu")
                Button("Show an alert") { alert = true }
                    .accessibilityIdentifier("look-alert")
            }
            Section("Filled by the tint") {
                // The system writes white on a prominent fill; on the near-white primary the call sites write its ink.
                HStack {
                    Button("Prominent") {}.foregroundStyle(Tint.primaryInk).buttonStyle(.borderedProminent)
                    Button("Glass") {}.foregroundStyle(Tint.primaryInk).buttonStyle(.glassProminent)
                    Button("Bordered") {}.buttonStyle(.bordered)
                }
                HStack {
                    Button("Kit") {}.tcGlassButton(prominent: true)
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
