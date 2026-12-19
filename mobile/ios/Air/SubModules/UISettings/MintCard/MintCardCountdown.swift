import Foundation
import WalletContext

/// Time left until a mint starts, in Gregorian calendar units counted in UTC
struct MintCardCountdown: Equatable {
    var years = 0
    var months = 0
    var days = 0
    var hours = 0
    var minutes = 0
    var seconds = 0
}

extension MintCardCountdown {
    /// Which units the text shows, from the largest unit that is not zero
    enum Stage: Equatable {
        case years, months, days, time
    }

    var stage: Stage {
        years > 0 ? .years : months > 0 ? .months : days > 0 ? .days : .time
    }

    /// The longest text of each stage, with two digits wherever a count can have them
    static let longestOfEachStage = [
        MintCardCountdown(years: 99, months: 11),
        MintCardCountdown(months: 11, days: 30),
        MintCardCountdown(days: 30, hours: 23, minutes: 59),
        MintCardCountdown(hours: 23, minutes: 59, seconds: 59),
    ]

    private static let utcCalendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        return calendar
    }()

    /// Rounds the time left up to whole seconds. Months are added to the start all at once, keeping the time of day
    /// and clamping the day to the end of a shorter month, so January 31 plus one month is February 28.
    init(now: Date, startsAt: Date) {
        let remaining = max(0, ceil(startsAt.timeIntervalSince(now)))
        let start = startsAt.addingTimeInterval(-remaining)
        var totalMonths = Self.monthIndex(of: startsAt) - Self.monthIndex(of: start)
        var rest = Int(remaining)
        while totalMonths > 0 {
            if let monthsLater = Self.utcCalendar.date(byAdding: .month, value: totalMonths, to: start) {
                let secondsLeft = Int(startsAt.timeIntervalSince(monthsLater).rounded())
                if secondsLeft >= 0 {
                    rest = secondsLeft
                    break
                }
            }
            totalMonths -= 1
        }
        self.init(
            years: totalMonths / 12,
            months: totalMonths % 12,
            days: rest / 86_400,
            hours: rest / 3_600 % 24,
            minutes: rest / 60 % 60,
            seconds: rest % 60
        )
    }

    /// The two largest units, so the text keeps its units and its length while it counts down: years and months from a
    /// year on (`1y 0mo`), months and days from a month on (`2mo 3d`), days, hours and minutes from a day on
    /// (`3d 05h 04m`, hours and minutes in two digits), and `HH:MM:SS` under a day. A unit's label comes from the locale
    /// and follows its number, with a no-break space in the languages that put one there. All in the digits of `locale`.
    func text(locale: Locale = LocalizationSupport.shared.locale) -> String {
        let latin: String
        switch stage {
        case .years:
            latin = [unit(years, "$mint_countdown_years"), unit(months, "$mint_countdown_months")].joined(separator: " ")
        case .months:
            latin = [unit(months, "$mint_countdown_months"), unit(days, "$mint_countdown_days")].joined(separator: " ")
        case .days:
            latin = [
                unit(days, "$mint_countdown_days"),
                unit(hours, "$mint_countdown_hours", minimumDigits: 2),
                unit(minutes, "$mint_countdown_minutes", minimumDigits: 2),
            ].joined(separator: " ")
        case .time:
            latin = String(format: "%02lld:%02lld:%02lld", Int64(hours), Int64(minutes), Int64(seconds))
        }
        return localizedIntegerDigits(in: latin, locale: locale)
    }

    private func unit(_ value: Int, _ key: String, minimumDigits: Int = 1) -> String {
        String(format: "%0\(minimumDigits)lld", Int64(value)) + lang(key)
    }

    private static func monthIndex(of date: Date) -> Int {
        12 * utcCalendar.component(.year, from: date) + utcCalendar.component(.month, from: date)
    }
}
