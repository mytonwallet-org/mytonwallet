
import Foundation
import WalletContext

/// Double represented as number or string
public struct MDouble: Equatable, Hashable, Codable, Sendable, Comparable, ExpressibleByFloatLiteral, ExpressibleByIntegerLiteral, CustomStringConvertible {
    
    public var value: Double
    private var exactStringValue: String?
    
    public var stringValue: String { exactStringValue ?? String(value) }
    
    public init(_ value: Double) {
        self.value = value
        self.exactStringValue = nil
    }
    
    public init(floatLiteral value: Double) {
        self.value = value
        self.exactStringValue = nil
    }
    
    public init(integerLiteral value: Int) {
        self.value = Double(value)
        self.exactStringValue = nil
    }
    
    public init?(_ stringValue: String) {
        if let value = Double(stringValue) {
            self.value = value
            self.exactStringValue = stringValue
        } else {
            return nil
        }
    }
    
    public static func forBigInt(_ amount: BigInt, decimals: Int) -> MDouble? {
        let string = bigIntToDoubleString(amount, decimals: decimals)
        return MDouble(string)
    }
    
    public static let zero = MDouble(0)
    
    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let stringValue = try? container.decode(String.self) {
            self.value = try Double(stringValue).orThrow()
            self.exactStringValue = stringValue
        } else {
            self.value = try container.decode(Double.self)
            self.exactStringValue = nil
        }
    }
    
    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(self.stringValue)
    }

    public func bigintAmount(decimals: Int) -> BigInt {
        if let exactStringValue {
            return amountValue(exactStringValue, digits: decimals)
        }
        return doubleToBigInt(value, decimals: decimals)
    }

    /// Amount in token units, truncated to `decimals`: from the exact string when it is a plain decimal, otherwise
    /// from the shortest decimal form of the Double.
    public func exactBigintAmount(decimals: Int) -> BigInt {
        guard value.isFinite,
              let digits = plainDecimalDigits ?? Decimal(string: String(abs(value)), locale: Locale(identifier: "en_US_POSIX")).map({ NSDecimalNumber(decimal: $0).stringValue })
        else {
            return 0
        }
        let amount = normalizedAmountValue(digits, digits: decimals)
        return value < 0 ? -amount : amount
    }

    private var plainDecimalDigits: String? {
        guard let exactStringValue else { return nil }
        let unsigned = exactStringValue.hasPrefix("-") ? String(exactStringValue.dropFirst()) : exactStringValue
        guard unsigned.contains(where: \.isNumber),
              unsigned.allSatisfy({ $0.isASCII && ($0.isNumber || $0 == ".") }),
              unsigned.filter({ $0 == "." }).count <= 1 else {
            return nil
        }
        return unsigned
    }

    public static func == (lhs: MDouble, rhs: MDouble) -> Bool {
        lhs.value == rhs.value
    }
    
    public func hash(into hasher: inout Hasher) {
        hasher.combine(value)
    }
    
    public static func < (lhs: MDouble, rhs: MDouble) -> Bool {
        lhs.value < rhs.value
    }
    
    public var description: String { stringValue }
}
