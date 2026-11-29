import Foundation

struct PiiScrubResult {
    let scrubbedText: String
    let count: Int
}

enum PiiScrubber {
    static func scrub(_ text: String) -> PiiScrubResult {
        var result = text
        var count = 0

        let patterns: [(String, String)] = [
            // Email
            (#"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}"#, "[REDACTED-EMAIL]"),
            // SSN
            (#"\b\d{3}-\d{2}-\d{4}\b"#, "[REDACTED-SSN]"),
            // EIN
            (#"\b\d{2}-\d{7}\b"#, "[REDACTED-EIN]"),
            // US Phone
            (#"(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b"#, "[REDACTED-PHONE]"),
            // Labeled Account / Policy / Case / Receipt / MRN / Claim IDs (5+ chars with at least 1 digit)
            (#"(?i)\b(Account|Acct|Policy|Member|Case|Receipt|MRN|Claim|Reference|Ref)\s*(?:ID|No\.?|Number|#|:)?\s*[:#]?\s*(?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{4,}\b"#, "$1: [REDACTED-ID]")
        ]

        for (pattern, replacement) in patterns {
            guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
                continue
            }
            let range = NSRange(result.startIndex..., in: result)
            let matches = regex.numberOfMatches(in: result, options: [], range: range)
            if matches > 0 {
                count += matches
                result = regex.stringByReplacingMatches(in: result, options: [], range: range, withTemplate: replacement)
            }
        }

        return PiiScrubResult(scrubbedText: result, count: count)
    }
}
