import Foundation
import UIKit
import CryptoKit
import UniformTypeIdentifiers
import Capacitor

// Ghost Arcade Pro only: desktop shows (.ghostshow) made by the desktop's Export for iPad.
//
// A show arrives by AirDrop, Files ("Open in Ghost Arcade Pro"), a USB drive or the in-app picker.
// It is a ZIP whose entries are all stored (uncompressed). Importing copies every file the manifest
// lists into Library/Application Support/Shows/<folder>/, hashing each one as it goes, and refuses
// anything the manifest does not list, any compressed entry and any path that leaves the folder.
// The web layer then reads the JSON files and loads media through ghostcapture://show/<folder>/<path>.

/// A show handed to the app waits here until the web layer takes it. One slot; the newest wins.
enum ShowInbox {
    static let arrived = Notification.Name("GhostShowArrived")
    private static let lock = NSLock()
    private static var pending: URL?
    static func accepts(_ url: URL) -> Bool { url.isFileURL && url.pathExtension.lowercased() == "ghostshow" }
    @discardableResult static func receive(_ url: URL) -> Bool {
        guard accepts(url) else { return false }
        lock.lock(); pending = url; lock.unlock()
        DispatchQueue.main.async { NotificationCenter.default.post(name: arrived, object: nil) }
        return true
    }
    static func peek() -> URL? { lock.lock(); defer { lock.unlock() }; return pending }
    static func take() -> URL? { lock.lock(); defer { lock.unlock() }; let url = pending; pending = nil; return url }
}

enum ShowPackageError: LocalizedError {
    case damaged, notShow, newer, space(needed: Int64, free: Int64), cancelled
    var errorDescription: String? {
        switch self {
        case .damaged: return "This show file is damaged or incomplete."
        case .notShow: return "This file is not a Ghost Arcade show."
        case .newer: return "This show was made by a newer version of Ghost Arcade. Update the app to open it."
        case .space(let needed, let free):
            let f = ByteCountFormatter()
            return "This iPad needs \(f.string(fromByteCount: needed - free)) more free space to open this show."
        case .cancelled: return "The show was not opened."
        }
    }
}

/// Reads a stored ZIP (ZIP64 too) from a file handle.
struct StoredZip {
    struct Entry { let name: String; var offset: UInt64; let size: UInt64 }
    let handle: FileHandle
    let size: UInt64

    init(url: URL) throws {
        handle = try FileHandle(forReadingFrom: url)
        size = try handle.seekToEnd()
    }
    func read(_ offset: UInt64, _ count: Int) throws -> Data {
        guard count >= 0, offset + UInt64(count) <= size else { throw ShowPackageError.damaged }
        try handle.seek(toOffset: offset)
        let data = try handle.read(upToCount: count) ?? Data()
        guard data.count == count else { throw ShowPackageError.damaged }
        return data
    }
    private static func u16(_ d: Data, _ at: Int) -> UInt64 { UInt64(d[d.startIndex + at]) | UInt64(d[d.startIndex + at + 1]) << 8 }
    private static func u32(_ d: Data, _ at: Int) -> UInt64 { u16(d, at) | u16(d, at + 2) << 16 }
    private static func u64(_ d: Data, _ at: Int) -> UInt64 { u32(d, at) | u32(d, at + 4) << 32 }

    func entries() throws -> [Entry] {
        let tailLen = Int(min(size, 65557))
        let tail = try read(size - UInt64(tailLen), tailLen)
        var eocd = -1
        var i = tailLen - 22
        while i >= 0 { if Self.u32(tail, i) == 0x06054b50 { eocd = i; break }; i -= 1 }
        guard eocd >= 0 else { throw ShowPackageError.notShow }
        var count = Self.u16(tail, eocd + 10), cdSize = Self.u32(tail, eocd + 12), cdOffset = Self.u32(tail, eocd + 16)
        if count == 0xffff || cdSize == 0xffffffff || cdOffset == 0xffffffff {
            let loc = eocd - 20
            guard loc >= 0, Self.u32(tail, loc) == 0x07064b50 else { throw ShowPackageError.damaged }
            let z = try read(Self.u64(tail, loc + 8), 56)
            guard Self.u32(z, 0) == 0x06064b50 else { throw ShowPackageError.damaged }
            count = Self.u64(z, 32); cdSize = Self.u64(z, 40); cdOffset = Self.u64(z, 48)
        }
        guard count <= 100_000, cdSize <= 64 * 1024 * 1024 else { throw ShowPackageError.damaged }
        let cd = try read(cdOffset, Int(cdSize))
        var out: [Entry] = []
        var p = 0
        for _ in 0..<count {
            guard p + 46 <= cd.count, Self.u32(cd, p) == 0x02014b50 else { throw ShowPackageError.damaged }
            let flags = Self.u16(cd, p + 8), method = Self.u16(cd, p + 10)
            var csize = Self.u32(cd, p + 20), usize = Self.u32(cd, p + 24), local = Self.u32(cd, p + 42)
            let nameLen = Int(Self.u16(cd, p + 28)), extraLen = Int(Self.u16(cd, p + 30)), commentLen = Int(Self.u16(cd, p + 32))
            guard p + 46 + nameLen + extraLen <= cd.count else { throw ShowPackageError.damaged }
            let nameData = cd.subdata(in: cd.startIndex + p + 46 ..< cd.startIndex + p + 46 + nameLen)
            guard let name = String(data: nameData, encoding: .utf8) else { throw ShowPackageError.damaged }
            var e = p + 46 + nameLen
            let end = e + extraLen
            while e + 4 <= end {
                let tag = Self.u16(cd, e), len = Int(Self.u16(cd, e + 2))
                if tag == 0x0001 {
                    var q = e + 4
                    if usize == 0xffffffff { usize = Self.u64(cd, q); q += 8 }
                    if csize == 0xffffffff { csize = Self.u64(cd, q); q += 8 }
                    if local == 0xffffffff { local = Self.u64(cd, q); q += 8 }
                }
                e += 4 + len
            }
            // Stored only, never encrypted.
            guard method == 0, flags & 1 == 0, csize == usize else { throw ShowPackageError.damaged }
            out.append(Entry(name: name, offset: local, size: usize))
            p += 46 + nameLen + extraLen + commentLen
        }
        for k in out.indices {
            let h = try read(out[k].offset, 30)
            guard Self.u32(h, 0) == 0x04034b50 else { throw ShowPackageError.damaged }
            out[k].offset += 30 + Self.u16(h, 26) + Self.u16(h, 28)
            guard out[k].offset + out[k].size <= size else { throw ShowPackageError.damaged }
        }
        return out
    }
}

enum ShowStore {
    static func root() throws -> URL {
        var url = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("Shows", isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        // Shows are copies of files the person still has: keep them out of iCloud backups.
        var values = URLResourceValues(); values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
        return url
    }
    /// The folder a show id is kept in.
    static func folderName(_ id: String) -> String {
        let cleaned = String(id.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) || $0 == "-" || $0 == "_" || $0 == "." ? Character($0) : "-" })
        return String(cleaned.prefix(120)).trimmingCharacters(in: CharacterSet(charactersIn: "."))
    }
    static func folder(_ name: String) throws -> URL {
        guard !name.isEmpty, folderName(name) == name else { throw ShowPackageError.damaged }
        return try root().appendingPathComponent(name, isDirectory: true)
    }
    /// A package path the schema allows: media/, shaders/ or thumbs/, lower case, no `..`; or one of the JSON files.
    static func allowed(_ path: String) -> Bool {
        if ["manifest.json", "show.json", "report.json"].contains(path) { return true }
        return path.range(of: "^(media|shaders|thumbs)/[a-z0-9_-]+(/[a-z0-9_-]+)*\\.[a-z0-9]+$", options: .regularExpression) != nil && !path.contains("..")
    }
    /// A file inside a show's folder, or nil when the path would leave it.
    static func file(_ folderName: String, _ path: String) -> URL? {
        guard allowed(path), let base = try? folder(folderName) else { return nil }
        let url = base.appendingPathComponent(path).standardizedFileURL
        return url.path.hasPrefix(base.standardizedFileURL.path + "/") ? url : nil
    }

    static func list() throws -> [[String: Any]] {
        let base = try root()
        return try FileManager.default.contentsOfDirectory(at: base, includingPropertiesForKeys: [.creationDateKey]).compactMap { dir in
            guard !dir.lastPathComponent.hasSuffix(".partial"),
                  let data = try? Data(contentsOf: dir.appendingPathComponent("manifest.json")),
                  let manifest = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
            return ["folder": dir.lastPathComponent, "name": manifest["name"] as? String ?? "Desktop show", "bytes": manifest["totalBytes"] as? Double ?? 0,
                    "imported": ((try? dir.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? Date()).timeIntervalSince1970 * 1000]
        }
    }

    static func texts(_ folderName: String) throws -> [String: String] {
        let base = try folder(folderName)
        func text(_ name: String) -> String { (try? String(contentsOf: base.appendingPathComponent(name), encoding: .utf8)) ?? "" }
        let manifest = text("manifest.json"), show = text("show.json")
        guard !manifest.isEmpty, !show.isEmpty else { throw ShowPackageError.damaged }
        return ["folder": folderName, "manifest": manifest, "show": show, "report": text("report.json")]
    }

    /// Copies the package in, checking every file. `progress` gets (bytes done, total).
    static func importPackage(_ url: URL, cancelled: () -> Bool, progress: (Int64, Int64) -> Void) throws -> [String: String] {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let zip = try StoredZip(url: url)
        defer { try? zip.handle.close() }
        let entries = try zip.entries()
        guard let first = entries.first, first.name == "manifest.json", first.size < 16 * 1024 * 1024 else { throw ShowPackageError.notShow }
        let manifestData = try zip.read(first.offset, Int(first.size))
        guard let manifest = (try? JSONSerialization.jsonObject(with: manifestData)) as? [String: Any],
              manifest["format"] as? String == "ghost-arcade-show-package" else { throw ShowPackageError.notShow }
        guard let version = manifest["version"] as? Int else { throw ShowPackageError.damaged }
        if version > 1 { throw ShowPackageError.newer }
        guard let id = manifest["id"] as? String, !folderName(id).isEmpty, let files = manifest["files"] as? [[String: Any]] else { throw ShowPackageError.damaged }

        var byName: [String: StoredZip.Entry] = [:]
        for e in entries { guard byName[e.name] == nil else { throw ShowPackageError.damaged }; byName[e.name] = e }
        var listed: [(path: String, bytes: UInt64, sha: String, entry: StoredZip.Entry)] = []
        for f in files {
            guard let path = f["path"] as? String, allowed(path), path != "manifest.json",
                  let bytes = (f["bytes"] as? NSNumber)?.uint64Value, let sha = f["sha256"] as? String, sha.count == 64,
                  let entry = byName[path], entry.size == bytes else { throw ShowPackageError.damaged }
            listed.append((path, bytes, sha.lowercased(), entry))
        }
        // Nothing in the file that the manifest does not list.
        let names = Set(listed.map(\.path))
        guard byName.keys.allSatisfy({ $0 == "manifest.json" || names.contains($0) }), names.contains("show.json") else { throw ShowPackageError.damaged }

        let total = listed.reduce(Int64(0)) { $0 + Int64($1.bytes) }
        let base = try root()
        if let free = try? base.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage {
            let needed = total + total / 10 + 2 * 1024 * 1024 * 1024
            if needed > free { throw ShowPackageError.space(needed: needed, free: free) }
        }
        let name = folderName(id)
        let partial = base.appendingPathComponent(name + ".partial", isDirectory: true)
        try? FileManager.default.removeItem(at: partial)
        try FileManager.default.createDirectory(at: partial, withIntermediateDirectories: true)
        do {
            try manifestData.write(to: partial.appendingPathComponent("manifest.json"))
            var done: Int64 = 0
            let chunk = 4 * 1024 * 1024
            for f in listed {
                let dest = partial.appendingPathComponent(f.path)
                try FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
                FileManager.default.createFile(atPath: dest.path, contents: nil)
                let out = try FileHandle(forWritingTo: dest)
                defer { try? out.close() }
                var hasher = SHA256()
                var left = f.bytes, at = f.entry.offset
                while left > 0 {
                    if cancelled() { throw ShowPackageError.cancelled }
                    let n = Int(min(UInt64(chunk), left))
                    let data = try autoreleasepool { try zip.read(at, n) }
                    hasher.update(data: data)
                    try out.write(contentsOf: data)
                    at += UInt64(n); left -= UInt64(n); done += Int64(n)
                    progress(done, total)
                }
                let hex = hasher.finalize().map { String(format: "%02x", $0) }.joined()
                guard hex == f.sha else { throw ShowPackageError.damaged }
            }
            let final = base.appendingPathComponent(name, isDirectory: true)
            try? FileManager.default.removeItem(at: final)
            try FileManager.default.moveItem(at: partial, to: final)
        } catch {
            try? FileManager.default.removeItem(at: partial)
            throw error
        }
        return try texts(name)
    }

    static func remove(_ folderName: String) throws { try FileManager.default.removeItem(at: folder(folderName)) }

    /// ghostcapture://show/<folder>/<path>, with byte ranges for video and audio.
    static func serve(_ request: URLRequest) -> (status: Int, headers: [String: String], body: Data) {
        let fail = (404, ["Content-Type": "text/plain"], Data("Not found".utf8))
        guard let url = request.url else { return fail }
        var parts = url.path.split(separator: "/").map(String.init)
        guard parts.count >= 2 else { return fail }
        let folderName = parts.removeFirst()
        guard let file = file(folderName, parts.joined(separator: "/")),
              let handle = try? FileHandle(forReadingFrom: file) else { return fail }
        defer { try? handle.close() }
        let size = (try? handle.seekToEnd()) ?? 0
        let types = ["mp4": "video/mp4", "m4v": "video/mp4", "mov": "video/quicktime", "m4a": "audio/mp4", "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "json": "application/json", "fs": "text/plain"]
        let type = types[file.pathExtension.lowercased()] ?? "application/octet-stream"
        var start: UInt64 = 0, end: UInt64 = size == 0 ? 0 : size - 1, partial = false
        if let range = request.value(forHTTPHeaderField: "Range"), range.hasPrefix("bytes="), size > 0 {
            let spec = range.dropFirst(6).split(separator: ",").first.map(String.init) ?? ""
            let bounds = spec.split(separator: "-", omittingEmptySubsequences: false).map { UInt64($0) }
            if bounds.count == 2 {
                if let a = bounds[0] { start = a; if let b = bounds[1] { end = min(b, size - 1) } }
                else if let suffix = bounds[1] { start = size - min(suffix, size) }
                partial = true
            }
        }
        // Large media goes out in parts: the player asks for the next range.
        let maxChunk: UInt64 = 8 * 1024 * 1024
        if !partial && size > maxChunk { partial = true }
        if partial { end = min(end, start + maxChunk - 1) }
        guard start <= end || size == 0 else {
            return (416, ["Content-Range": "bytes */\(size)", "Access-Control-Allow-Origin": "*"], Data())
        }
        let count = size == 0 ? 0 : Int(end - start + 1)
        let body = (try? { () throws -> Data in try handle.seek(toOffset: start); return try handle.read(upToCount: count) ?? Data() }()) ?? Data()
        var headers = ["Content-Type": type, "Content-Length": "\(body.count)", "Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"]
        if partial { headers["Content-Range"] = "bytes \(start)-\(start + UInt64(max(body.count, 1)) - 1)/\(size)" }
        return (partial ? 206 : 200, headers, body)
    }
}

@objc(ShowPackagePlugin)
public final class ShowPackagePlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "ShowPackagePlugin"
    public let jsName = "ShowPackage"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "incoming", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "importIncoming", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelImport", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "statusBar", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "debugAction", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "orientation", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keyCommands", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "textFocus", returnType: CAPPluginReturnPromise),
    ]
    private var observer: NSObjectProtocol?
    private var pickCall: CAPPluginCall?
    private var cancelFlag = false
    private let cancelLock = NSLock()

    /// Debug builds only: `-GhostOpenShow <path>` queues a show at launch, and `-GhostAutoOpen YES`
    /// has the app check, open and start it, so the native import can be tested without taps.
    private var autoOpen = false

    public override func load() {
        #if DEBUG
        if let path = UserDefaults.standard.string(forKey: "GhostOpenShow") {
            autoOpen = UserDefaults.standard.bool(forKey: "GhostAutoOpen")
            ShowInbox.receive(URL(fileURLWithPath: path))
        }
        #endif
        observer = NotificationCenter.default.addObserver(forName: ShowInbox.arrived, object: nil, queue: .main) { [weak self] _ in
            self?.notifyListeners("showArrived", data: [:], retainUntilConsumed: true)
        }
        // Apple Pencil double-tap and squeeze, for the canvas tools.
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let view = self.bridge?.webView else { return }
            let pencil = ProPencil { [weak self] data in self?.notifyListeners("pencil", data: data) }
            self.pencil = pencil
            view.addInteraction(pencil.interaction)
        }
    }
    private var pencil: ProPencil?

    /// The ⌘ shortcuts that apply now (ProKeyCommands.swift); a press comes back as a `key` event.
    @objc func keyCommands(_ call: CAPPluginCall) {
        let list = (call.getArray("commands") as? [[String: Any]]) ?? []
        DispatchQueue.main.async {
            ProKeys.send = { [weak self] c in self?.notifyListeners("key", data: ["key": c.key, "shift": c.shift, "alt": c.alt]) }
            ProKeys.set(list)
            call.resolve()
        }
    }
    /// A text field has focus (or lost it): the ⌘ commands stand aside so the field keeps its keys.
    @objc func textFocus(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async { ProKeys.textFocus = on; call.resolve() }
    }
    deinit { if let observer = observer { NotificationCenter.default.removeObserver(observer) } }

    private func describe(_ url: URL) -> [String: Any] {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let bytes = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        return ["name": url.deletingPathExtension().lastPathComponent, "file": url.lastPathComponent, "bytes": bytes]
    }

    /// The show waiting to be opened, without taking it.
    @objc func incoming(_ call: CAPPluginCall) {
        guard let url = ShowInbox.peek() else { call.resolve([:]); return }
        var out = describe(url)
        if autoOpen { out["auto"] = true; autoOpen = false }
        call.resolve(out)
    }

    @objc func pick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let types = [UTType("live.ghostarcade.show") ?? UTType(filenameExtension: "ghostshow") ?? .data]
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: false)
            picker.delegate = self
            picker.allowsMultipleSelection = false
            self.pickCall = call
            self.bridge?.viewController?.present(picker, animated: true)
        }
    }
    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pickCall else { return }
        pickCall = nil
        guard let url = urls.first, ShowInbox.accepts(url) else { call.resolve([:]); return }
        // Held like a show that arrived from outside; importIncoming takes it.
        ShowInbox.receive(url)
        call.resolve(describe(url))
    }
    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { pickCall?.resolve([:]); pickCall = nil }

    @objc func importIncoming(_ call: CAPPluginCall) {
        guard let url = ShowInbox.take() else { call.reject("No show is waiting to be opened."); return }
        cancelLock.lock(); cancelFlag = false; cancelLock.unlock()
        DispatchQueue.global(qos: .userInitiated).async {
            var last = Date.distantPast
            do {
                let result = try ShowStore.importPackage(url, cancelled: { [weak self] in
                    guard let self = self else { return true }
                    self.cancelLock.lock(); defer { self.cancelLock.unlock() }
                    return self.cancelFlag
                }, progress: { done, total in
                    if Date().timeIntervalSince(last) > 0.1 || done == total {
                        last = Date()
                        self.notifyListeners("importProgress", data: ["done": done, "total": total])
                    }
                })
                call.resolve(result)
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }
    @objc func cancelImport(_ call: CAPPluginCall) { cancelLock.lock(); cancelFlag = true; cancelLock.unlock(); call.resolve() }

    @objc func list(_ call: CAPPluginCall) {
        DispatchQueue.global(qos: .userInitiated).async { do { call.resolve(["shows": try ShowStore.list()]) } catch { call.reject(error.localizedDescription) } }
    }
    @objc func read(_ call: CAPPluginCall) {
        guard let folder = call.getString("folder") else { call.reject("No show."); return }
        DispatchQueue.global(qos: .userInitiated).async { do { call.resolve(try ShowStore.texts(folder)) } catch { call.reject(error.localizedDescription) } }
    }
    @objc func remove(_ call: CAPPluginCall) {
        guard let folder = call.getString("folder") else { call.reject("No show."); return }
        DispatchQueue.global(qos: .userInitiated).async { do { try ShowStore.remove(folder); call.resolve() } catch { call.reject(error.localizedDescription) } }
    }

    /// Debug builds only: `-GhostDebug <action>` at launch (tests on the simulator without taps); once.
    @objc func debugAction(_ call: CAPPluginCall) {
        #if DEBUG
        let action = UserDefaults.standard.string(forKey: "GhostDebug") ?? ""
        UserDefaults.standard.removeObject(forKey: "GhostDebug")
        call.resolve(["action": action])
        #else
        call.resolve(["action": ""])
        #endif
    }

    /// Settings → Screen → Status bar: hide the clock and battery for a clean screen on a stand.
    @objc func statusBar(_ call: CAPPluginCall) {
        let hidden = call.getBool("hidden") ?? false
        DispatchQueue.main.async {
            ProStatusBar.hidden = hidden
            self.bridge?.viewController?.setNeedsStatusBarAppearanceUpdate()
            call.resolve()
        }
    }

    /// Settings → Orientation: 'any', 'landscape' or 'portrait'. Turns the window now if it must.
    @objc func orientation(_ call: CAPPluginCall) {
        let lock = call.getString("lock") ?? "any"
        DispatchQueue.main.async {
            ProOrientation.lock = ["landscape", "portrait"].contains(lock) ? lock : "any"
            guard let controller = self.bridge?.viewController else { call.resolve(); return }
            controller.setNeedsUpdateOfSupportedInterfaceOrientations()
            guard let scene = controller.view.window?.windowScene, ProOrientation.lock != "any" else { call.resolve(["applied": true]); return }
            // iPadOS refuses this while apps run in windows (Stage Manager, windowed apps); it only
            // calls back on a refusal, so no call back in a moment means it was done.
            var answered = false
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: ProOrientation.mask)) { _ in
                DispatchQueue.main.async { if !answered { answered = true; call.resolve(["applied": false]) } }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { if !answered { answered = true; call.resolve(["applied": true]) } }
        }
    }
}

/// Whether Ghost Arcade Pro hides the status bar (Settings → Screen); the bridge view controller reads it.
enum ProStatusBar {
    static var hidden = false
}

/// Apple Pencil's double-tap (2nd generation, Pro) and squeeze (Pro). The web layer gets what the
/// person chose in Settings → Apple Pencil (`action`) and, when the Pencil hovers, where it is (`x`, `y`
/// in the web view's points): Map switches canvas tools, Paint follows the setting (eraser, previous
/// brush, colours, brush settings, or a palette at the tip). A gesture set to Ignore does nothing.
final class ProPencil: NSObject, UIPencilInteractionDelegate {
    let interaction = UIPencilInteraction()
    private let send: ([String: Any]) -> Void
    init(send: @escaping ([String: Any]) -> Void) {
        self.send = send
        super.init()
        interaction.delegate = self
    }
    static func name(_ action: UIPencilPreferredAction) -> String {
        if #available(iOS 17.5, *) {
            if action == .showContextualPalette { return "showContextualPalette" }
            if action == .runSystemShortcut { return "runSystemShortcut" }
        }
        switch action {
        case .ignore: return "ignore"
        case .switchEraser: return "switchEraser"
        case .switchPrevious: return "switchPrevious"
        case .showColorPalette: return "showColorPalette"
        case .showInkAttributes: return "showInkAttributes"
        default: return "other"
        }
    }
    private func emit(_ kind: String, _ action: UIPencilPreferredAction, _ at: CGPoint?) {
        // Ignore does nothing; a system shortcut is run by iPadOS itself.
        let name = ProPencil.name(action)
        if name == "ignore" || name == "runSystemShortcut" { return }
        var data: [String: Any] = ["kind": kind, "action": name]
        if let at = at { data["x"] = at.x; data["y"] = at.y }
        send(data)
    }
    // iPadOS 17.4 and earlier.
    func pencilInteractionDidTap(_ interaction: UIPencilInteraction) {
        emit("tap", UIPencilInteraction.preferredTapAction, nil)
    }
    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
        emit("tap", UIPencilInteraction.preferredTapAction, tap.hoverPose?.location)
    }
    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
        if squeeze.phase == .ended { emit("squeeze", UIPencilInteraction.preferredSqueezeAction, squeeze.hoverPose?.location) }
    }
}

/// The orientation lock from Settings (Ghost Arcade Pro). Every orientation is supported; the lock
/// only narrows it while the person wants it.
enum ProOrientation {
    static var lock = "any"
    static var mask: UIInterfaceOrientationMask {
        switch lock {
        case "landscape": return .landscape
        case "portrait": return [.portrait, .portraitUpsideDown]
        default: return .all
        }
    }
}
