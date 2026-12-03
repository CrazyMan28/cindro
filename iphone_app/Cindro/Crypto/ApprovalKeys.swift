import Foundation
import Security
import LocalAuthentication

/// Non-exportable Secure Enclave keys. Every signature requires fresh system authentication.
/// Hardware unavailable (including Simulator) fails closed; never substitute a software key.
enum ApprovalKeys {
    enum KeyError: LocalizedError {
        case unavailable(String)
        case biometricUnavailable(String)
        var errorDescription: String? {
            switch self { case let .unavailable(reason), let .biometricUnavailable(reason): return reason }
        }
    }
    private static func tag(_ slot: String) -> Data { Data("com.cindro.approval.\(slot).p256".utf8) }

    private static func key(_ slot: String, create: Bool, reason: String) throws -> SecKey {
        let context = LAContext()
        context.touchIDAuthenticationAllowableReuseDuration = 0
        let query: [String: Any] = [kSecClass as String: kSecClassKey, kSecAttrApplicationTag as String: tag(slot),
                                   kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom, kSecReturnRef as String: true,
                                   kSecUseAuthenticationContext as String: context, kSecUseOperationPrompt as String: reason]
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecSuccess, let result { return result as! SecKey }
        guard status == errSecItemNotFound, create else {
            if slot == "bio" && (status == errSecItemNotFound || status == errSecAuthFailed) {
                throw KeyError.biometricUnavailable("The biometric approval key is unavailable. Use the enrolled device passcode key or recover approval enrollment in Core.")
            }
            throw KeyError.unavailable("Approval key unavailable. Set up signed approvals, or use Core's recovery process if Face ID or the device passcode changed. (\(status))")
        }
        var error: Unmanaged<CFError>?
        let flags: SecAccessControlCreateFlags = slot == "bio" ? [.privateKeyUsage, .biometryCurrentSet] : [.privateKeyUsage, .devicePasscode]
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, flags, &error) else {
            throw KeyError.unavailable("A device passcode and enrolled biometrics are required for signed approvals.")
        }
        let attributes: [String: Any] = [kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
            kSecAttrKeySizeInBits as String: 256, kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
            kSecPrivateKeyAttrs as String: [kSecAttrIsPermanent as String: true, kSecAttrApplicationTag as String: tag(slot), kSecAttrAccessControl as String: access]]
        guard let made = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
            throw KeyError.unavailable("This device could not create a Secure Enclave approval key. Signed approvals require supported hardware, a passcode and biometrics.")
        }
        return made
    }

    static func publicKey(_ slot: String) throws -> String {
        let privateKey = try key(slot, create: true, reason: "Set up Cindro signed approvals")
        var error: Unmanaged<CFError>?
        guard let publicKey = SecKeyCopyPublicKey(privateKey), let point = SecKeyCopyExternalRepresentation(publicKey, &error) as Data?, point.count == 65, point.first == 4 else {
            throw KeyError.unavailable("Could not export the approval public key.")
        }
        // RFC 5480 SubjectPublicKeyInfo for id-ecPublicKey / prime256v1 + X9.63 point.
        var spki = Data([0x30,0x59,0x30,0x13,0x06,0x07,0x2a,0x86,0x48,0xce,0x3d,0x02,0x01,0x06,0x08,0x2a,0x86,0x48,0xce,0x3d,0x03,0x01,0x07,0x03,0x42,0x00])
        spki.append(point)
        return spki.base64EncodedString()
    }

    static func sign(_ message: Data, slot: String = "bio", reason: String) throws -> String {
        let key = try key(slot, create: false, reason: reason)
        var error: Unmanaged<CFError>?
        guard let signature = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, message as CFData, &error) as Data? else {
            let failure: NSError? = error.map { $0.takeRetainedValue() as Error as NSError }
            let detail = failure?.localizedDescription ?? "Authentication was cancelled or the approval key is unavailable."
            if slot == "bio", let failure, (failure.domain == LAErrorDomain && [LAError.Code.biometryNotAvailable.rawValue, LAError.Code.biometryNotEnrolled.rawValue, LAError.Code.biometryLockout.rawValue].contains(failure.code)) || (failure.domain == NSOSStatusErrorDomain && failure.code == Int(errSecAuthFailed)) {
                throw KeyError.biometricUnavailable(detail)
            }
            throw KeyError.unavailable(detail)
        }
        return signature.base64EncodedString()
    }
}
