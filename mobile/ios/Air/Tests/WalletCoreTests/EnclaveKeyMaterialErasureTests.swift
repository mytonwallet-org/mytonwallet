import CryptoKit
import Foundation
import Testing
@testable import NativeEnclave

/// Erasing a buffer only erases anything if that buffer owns its allocation alone: `Data` copies on
/// write, so wiping one that someone else still holds writes zeroes over a fresh copy and leaves the
/// key bytes exactly where they were. Every wipe in the enclave rests on that, and it is a property
/// of allocations rather than of code, so it is pinned here instead of assumed.
@Suite("Enclave Key Material Erasure")
struct EnclaveKeyMaterialErasureTests {
    /// Handed out by call rather than held in a `let`, so each test owns its buffer the way the
    /// enclave owns the buffers it wipes - a shared one would make every test below pass vacuously.
    private static func freshKeyBytes() -> Data {
        Data(repeating: 0xAB, count: 32)
    }

    @Test
    func `decrypting does not leave the plaintext shared, so unwrapping a key can erase it`() throws {
        let wrappingKey = SymmetricKey(size: .bits256)
        let sealed = try AES.GCM.seal(Self.freshKeyBytes(), using: wrappingKey)
        var unwrapped = try AES.GCM.open(sealed, using: wrappingKey)

        let allocation = unwrapped.allocationAddress
        unwrapped.resetBytes(in: 0..<unwrapped.count)

        #expect(unwrapped.allocationAddress == allocation)
        #expect(unwrapped.allSatisfy { $0 == 0 })
    }

    @Test
    func `building a key from a buffer erases the buffer it was built from`() throws {
        var rawBytes = Self.freshKeyBytes()
        let allocation = rawBytes.allocationAddress

        let key = SymmetricKey(consuming: &rawBytes)

        #expect(key.withUnsafeBytes { Data($0) } == Self.freshKeyBytes())
        #expect(rawBytes.allocationAddress == allocation)
        #expect(rawBytes.allSatisfy { $0 == 0 })
    }

    @Test
    func `building a key from a slice erases the slice where it lies`() throws {
        var slice = (Data([0x00]) + Self.freshKeyBytes()).dropFirst()
        let allocation = slice.allocationAddress

        let key = SymmetricKey(consuming: &slice)

        #expect(key.withUnsafeBytes { Data($0) } == Self.freshKeyBytes())
        #expect(slice.startIndex == 1)
        #expect(slice.allocationAddress == allocation)
        #expect(slice.allSatisfy { $0 == 0 })
    }

    @Test
    func `a buffer someone else still holds is copied by the wipe rather than erased`() throws {
        let stillHeld = Self.freshKeyBytes()
        var toWipe = stillHeld

        let allocation = toWipe.allocationAddress
        toWipe.resetBytes(in: 0..<toWipe.count)

        #expect(toWipe.allocationAddress != allocation)
        #expect(stillHeld == Self.freshKeyBytes())
    }
}

private extension Data {
    /// Names the allocation the bytes live in, which is what tells a wipe in place apart from a
    /// copy-on-write that zeroed a duplicate and left the original untouched.
    var allocationAddress: UInt {
        withUnsafeBytes { UInt(bitPattern: $0.baseAddress) }
    }
}
