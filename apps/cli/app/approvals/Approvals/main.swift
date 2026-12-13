// Keeps the user's approvals of connectors in the data protection keychain,
// in an access group that only programs signed by the team with this group in
// their provisioning profile can read or write. Any program can start this
// helper, so an approval is written only after the user authenticates. A
// revoke only removes access, so it needs no authentication.
import Foundation
import LocalAuthentication
import Security

let usage = "usage: approvals list | approve <name> <sha256 hex> | revoke <name>"

let base: [String: Any] = [
  kSecClass as String: kSecClassGenericPassword,
  kSecUseDataProtectionKeychain as String: true,
  kSecAttrAccessGroup as String: "WM5KTF36L4.com.ezzabuzaid.context-compiler",
  kSecAttrService as String: "com.ezzabuzaid.context-compiler.connector-approvals",
]

func fail(_ message: String, _ code: Int32) -> Never {
  FileHandle.standardError.write(Data("\(message)\n".utf8))
  exit(code)
}

func check(_ status: OSStatus, _ action: String) {
  if status == errSecSuccess { return }
  let reason = SecCopyErrorMessageString(status, nil) as String? ?? "OSStatus \(status)"
  fail("\(action): \(reason)", 1)
}

func matches(_ value: String, _ pattern: String) -> Bool {
  value.wholeMatch(of: try! Regex(pattern)) != nil
}

func name(_ value: String) -> String {
  if !matches(value, "[a-z][a-z0-9-]*") { fail("\(value) is not a connector name.\n\(usage)", 64) }
  return value
}

func hash(_ value: String) -> String {
  if !matches(value, "[0-9a-f]{64}") { fail("\(value) is not a SHA-256 hex digest.\n\(usage)", 64) }
  return value
}

func list() {
  var query = base
  query[kSecMatchLimit as String] = kSecMatchLimitAll
  query[kSecReturnAttributes as String] = true
  query[kSecReturnData as String] = true
  var result: CFTypeRef?
  let status = SecItemCopyMatching(query as CFDictionary, &result)
  var approvals: [String: String] = [:]
  if status != errSecItemNotFound {
    check(status, "read the approvals")
    for item in result as? [[String: Any]] ?? [] {
      guard let account = item[kSecAttrAccount as String] as? String,
        let data = item[kSecValueData as String] as? Data
      else { continue }
      approvals[account] = String(decoding: data, as: UTF8.self)
    }
  }
  let json = try! JSONSerialization.data(withJSONObject: approvals, options: [.sortedKeys])
  FileHandle.standardOutput.write(json + Data("\n".utf8))
}

func approve(_ name: String, _ hash: String) async {
  do {
    _ = try await LAContext().evaluatePolicy(
      .deviceOwnerAuthentication, localizedReason: "approve the connector \(name)")
  } catch {
    fail(error.localizedDescription, 2)
  }
  var item = base
  item[kSecAttrAccount as String] = name
  let value: [String: Any] = [
    kSecValueData as String: Data(hash.utf8),
    // The background watch reads the approvals after login, with the screen locked.
    kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
  ]
  let added = SecItemAdd(item.merging(value) { $1 } as CFDictionary, nil)
  if added == errSecDuplicateItem {
    check(SecItemUpdate(item as CFDictionary, value as CFDictionary), "replace the approval")
  } else {
    check(added, "store the approval")
  }
}

func revoke(_ name: String) {
  var item = base
  item[kSecAttrAccount as String] = name
  let status = SecItemDelete(item as CFDictionary)
  if status != errSecItemNotFound { check(status, "delete the approval") }
}

switch Array(CommandLine.arguments.dropFirst()) {
case ["list"]: list()
case let arguments where arguments.count == 3 && arguments[0] == "approve":
  await approve(name(arguments[1]), hash(arguments[2]))
case let arguments where arguments.count == 2 && arguments[0] == "revoke":
  revoke(name(arguments[1]))
default: fail(usage, 64)
}
