import SwiftUI
import UIKit

/// The system's camera over the app for one photo, handed back as a JPEG. A device with none offers no way in.
@MainActor
enum CameraPicker {
    static var isOffered: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }

    static func present(_ took: @escaping (Data) -> Void) {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        let delegate = Delegate(took: took)
        picker.delegate = delegate
        // The picker holds its delegate weakly: this ties the one to the other.
        objc_setAssociatedObject(picker, &Delegate.key, delegate, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        AppCover.present(picker)
    }

    private final class Delegate: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        static var key: UInt8 = 0
        let took: (Data) -> Void

        init(took: @escaping (Data) -> Void) { self.took = took }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            let photo = info[.originalImage] as? UIImage
            picker.dismiss(animated: true)
            guard let photo else { return }
            Task { if let data = await Self.jpeg(photo) { took(data) } }
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { picker.dismiss(animated: true) }

        @concurrent private static func jpeg(_ photo: UIImage) async -> Data? { photo.jpegData(compressionQuality: 0.85) }
    }
}
