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
        NavigationStack {
            Form {
                Section("Controls") {
                    Slider(value: $level)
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
            .navigationTitle("Look")
            .navigationBarTitleDisplayMode(.inline)
            .alert("An alert", isPresented: $alert) {
                Button("Delete", role: .destructive) {}
                Button("Keep") {}
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Its words and buttons under the neutral tint.")
            }
            .onAppear { focused = true }
        }
        .accessibilityIdentifier("look-gallery")
    }
}

extension View {
    /// DEBUG only: the look gallery over the root when the proof's route is `look`.
    func lookGalleryRoute(_ route: String?) -> some View {
        fullScreenCover(isPresented: .constant(route == "look")) { LookGallery() }
    }
}
#endif
