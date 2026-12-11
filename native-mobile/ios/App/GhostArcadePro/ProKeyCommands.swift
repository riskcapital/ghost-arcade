import UIKit

/// The ⌘ shortcuts iPadOS shows while ⌘ is held (and in the iPadOS 26 menu bar). The web layer says
/// which apply right now (`ShowPackage.keyCommands`); pressing one sends the same key press back to
/// it (`key` event), so the web's own handlers still do the work and nothing is handled twice.
/// While a text field has focus every command stands aside, so the field keeps ⌘Z and the rest.
enum ProKeys {
    struct Command {
        let group: String
        let title: String
        let input: String
        let modifiers: UIKeyModifierFlags
        /// What the web layer receives: its own key name and modifiers.
        let key: String
        let shift: Bool
        let alt: Bool
    }

    static private(set) var commands: [Command] = []
    static var textFocus = false
    static var send: ((Command) -> Void)?

    /// From the web layer: `[{group, title, key, shift?, alt?}]`, always with ⌘.
    static func set(_ list: [[String: Any]]) {
        commands = list.prefix(48).compactMap { d in
            guard let group = d["group"] as? String, let title = d["title"] as? String,
                  let key = d["key"] as? String, !key.isEmpty, key.count <= 12 else { return nil }
            let shift = d["shift"] as? Bool ?? false, alt = d["alt"] as? Bool ?? false
            var flags: UIKeyModifierFlags = .command
            if shift { flags.insert(.shift) }
            if alt { flags.insert(.alternate) }
            let input: String
            switch key {
            case "ArrowLeft": input = UIKeyCommand.inputLeftArrow
            case "ArrowRight": input = UIKeyCommand.inputRightArrow
            case "ArrowUp": input = UIKeyCommand.inputUpArrow
            case "ArrowDown": input = UIKeyCommand.inputDownArrow
            case "Enter": input = "\r"
            case "Backspace": input = "\u{8}"
            default: input = key.lowercased()
            }
            return Command(group: group, title: title, input: input, modifiers: flags, key: key, shift: shift, alt: alt)
        }
        #if DEBUG
        NSLog("[ProKeys] %d commands: %@", commands.count, commands.map { $0.title }.joined(separator: ", "))
        #endif
        UIMenuSystem.main.setNeedsRebuild()
    }

    /// One menu per group, after View (iPadOS lists them under the app while ⌘ is held). The system's
    /// own Undo and Redo give way to ours, since the web layer keeps its own history.
    static func build(_ builder: UIMenuBuilder) {
        guard builder.system == .main, !commands.isEmpty else { return }
        var groups: [String] = []
        for c in commands where !groups.contains(c.group) { groups.append(c.group) }
        let taken = Set(commands.map { "\($0.input)|\($0.modifiers.rawValue)" })
        if taken.contains("z|\(UIKeyModifierFlags.command.rawValue)") || taken.contains("z|\(UIKeyModifierFlags([.command, .shift]).rawValue)") {
            builder.remove(menu: .undoRedo)
        }
        var after: UIMenu.Identifier = .view
        for (i, g) in groups.enumerated() {
            let children: [UIMenuElement] = commands.enumerated().filter { $0.element.group == g }.map { n, c in
                let k = UIKeyCommand(title: c.title, action: #selector(AppDelegate.ghostProKey(_:)), input: c.input, modifierFlags: c.modifiers, propertyList: n)
                k.wantsPriorityOverSystemBehavior = true
                return k
            }
            let id = UIMenu.Identifier("live.ghostarcade.pro.keys.\(i)")
            builder.insertSibling(UIMenu(title: g, identifier: id, children: children), afterMenu: after)
            after = id
        }
    }

    static func perform(_ sender: UIKeyCommand) {
        guard let n = sender.propertyList as? Int, commands.indices.contains(n) else { return }
        send?(commands[n])
    }
}

extension AppDelegate {
    override func buildMenu(with builder: UIMenuBuilder) {
        super.buildMenu(with: builder)
        ProKeys.build(builder)
    }

    @objc func ghostProKey(_ sender: UIKeyCommand) { ProKeys.perform(sender) }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(ghostProKey(_:)) { return !ProKeys.textFocus }
        return super.canPerformAction(action, withSender: sender)
    }
}
