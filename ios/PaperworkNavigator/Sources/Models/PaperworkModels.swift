import Foundation

struct VoiceLanguage: Identifiable, Hashable, Sendable {
    let name: String
    let langCode: String
    var id: String { langCode }

    static let all: [VoiceLanguage] = [
        VoiceLanguage(name: "English", langCode: "en-US"),
        VoiceLanguage(name: "Spanish", langCode: "es-ES"),
        VoiceLanguage(name: "Mandarin Chinese", langCode: "zh-CN"),
        VoiceLanguage(name: "Vietnamese", langCode: "vi-VN"),
        VoiceLanguage(name: "Arabic", langCode: "ar-SA"),
        VoiceLanguage(name: "Portuguese", langCode: "pt-BR"),
        VoiceLanguage(name: "Russian", langCode: "ru-RU"),
        VoiceLanguage(name: "Hindi", langCode: "hi-IN"),
        VoiceLanguage(name: "Korean", langCode: "ko-KR"),
        VoiceLanguage(name: "French", langCode: "fr-FR")
    ]
}

enum DocType: String, Codable, CaseIterable {
    case medicalBill = "medical_bill"
    case immigrationNotice = "immigration_notice"
    case debtCollection = "debt_collection"
    case evictionNotice = "eviction_notice"
    case irsNotice = "irs_notice"
    case snapNotice = "snap_notice"
    case wageGarnishment = "wage_garnishment"
    case paroleProbation = "parole_probation"
    case childSupport = "child_support"
    case financialAidAward = "financial_aid_award"
    case jobOfferLetter = "job_offer_letter"
    case unknown = "unknown"

    var displayName: String {
        switch self {
        case .medicalBill: return "Medical bill / EOB"
        case .immigrationNotice: return "Immigration notice"
        case .debtCollection: return "Debt collection letter"
        case .evictionNotice: return "Eviction notice"
        case .irsNotice: return "IRS notice"
        case .snapNotice: return "SNAP/benefits notice"
        case .wageGarnishment: return "Wage garnishment notice"
        case .paroleProbation: return "Parole/probation notice"
        case .childSupport: return "Child support notice"
        case .financialAidAward: return "Financial aid award letter"
        case .jobOfferLetter: return "Job offer letter"
        case .unknown: return "Unrecognized document"
        }
    }
}

// Explicit user-facing framing modes (feature #5): the model already infers
// docType silently, but letting the user pick a lens changes which details
// it leads with and flags as urgent, instead of one generic tone for everyone.
enum DecodeMode: String, CaseIterable, Identifiable {
    case auto, tenant, immigrant, student, health

    var id: String { rawValue }

    var label: String {
        switch self {
        case .auto: return "Auto-detect"
        case .tenant: return "Tenant rights"
        case .immigrant: return "Immigration"
        case .student: return "Student finance"
        case .health: return "Medical / health"
        }
    }

    var framing: String {
        switch self {
        case .auto:
            return ""
        case .tenant:
            return " Read this specifically as someone facing a possible eviction or landlord dispute: lead with any eviction/notice-to-vacate language, deadlines to respond or move out, and any landlord conduct that may violate tenant protections."
        case .immigrant:
            return " Read this specifically as someone navigating an immigration case: lead with what the government notice is requesting, the response/filing deadline, and the consequence of missing it."
        case .student:
            return " Read this specifically as a student or family handling financial aid or loan paperwork: lead with what is owed or offered, enrollment/payment deadlines, and anything that looks like a change in aid status."
        case .health:
            return " Read this specifically as a patient handling a medical bill or insurance notice: lead with what is actually owed vs. billed, possible overcharges or duplicate charges, and appeal deadlines."
        }
    }

    // No dedicated corpus/docType exists yet for student finance (see
    // AGENTS.md) -- leave retrieval unfiltered rather than silently pulling
    // unrelated facts into the prompt.
    var docTypeHint: DocType? {
        switch self {
        case .tenant: return .evictionNotice
        case .immigrant: return .immigrationNotice
        case .health: return .medicalBill
        case .auto, .student: return nil
        }
    }
}

struct RagFact: Codable, Identifiable, Hashable {
    let id: String
    let title: String?
    let text: String
    let source: String
    // USPS 2-letter code; nil means the fact is federal/general and applies
    // to every state (feature #4, state-specific eviction law expansion).
    let state: String?
}

// A decoded red flag with its confidence level ("high"|"medium"|"low",
// defaulting to "high"). Mirrors web's {text, confidence} shape so both
// platforms write/read the same Firestore document.
struct RedFlag: Codable, Hashable {
    let text: String
    let confidence: String

    private enum CodingKeys: String, CodingKey { case text, confidence }

    init(text: String, confidence: String) {
        self.text = text
        self.confidence = confidence
    }

    // Tolerates a bare string red flag -- documents saved before this change
    // have redFlags as plain strings, and a model can in principle still
    // return one despite the schema.
    init(from decoder: Decoder) throws {
        if let single = try? decoder.singleValueContainer(), let str = try? single.decode(String.self) {
            text = str
            confidence = "high"
            return
        }
        let obj = try decoder.container(keyedBy: CodingKeys.self)
        text = try obj.decodeIfPresent(String.self, forKey: .text) ?? ""
        confidence = try obj.decodeIfPresent(String.self, forKey: .confidence) ?? "high"
    }
}

struct InferenceTelemetry: Hashable {
    let isLocal: Bool
    let modelName: String
    let modeLabel: String
    let latencyMs: Int
}

struct DecodedResult: Hashable {
    let docType: DocType
    let summary: String
    let redFlags: [RedFlag]
    let deadline: String
    let rawText: String
    let ragMatches: [RagFact]
    let telemetry: InferenceTelemetry
}

// Qualitative urgency badge: a plain label, never a fabricated numeric
// score (that would be exactly the overconfidence the confidence-flagging
// feature exists to avoid). Mirrors web's `urgencyBand` in `src/ai.js`.
extension DecodedResult {
    enum UrgencyLevel {
        case urgent, soon, routine

        var label: String {
            switch self {
            case .urgent: return "Urgent"
            case .soon: return "Due soon"
            case .routine: return "Routine"
            }
        }
    }

    // Pure, local, zero AI calls -- computed from data already in hand
    // (deadline proximity + how many red flags the model was confident
    // about). Reuses CalendarHelper.parseDate rather than re-parsing dates.
    var urgencyLevel: UrgencyLevel {
        if let deadlineDate = CalendarHelper.parseDate(from: deadline) {
            let daysUntil = Calendar.current.dateComponents([.day], from: Date(), to: deadlineDate).day ?? 0
            if daysUntil <= 3 { return .urgent }
            if daysUntil <= 10 { return .soon }
        }
        let highConfidenceFlags = redFlags.filter { $0.confidence == "high" }.count
        if highConfidenceFlags >= 2 { return .urgent }
        if !redFlags.isEmpty { return .soon }
        return .routine
    }
}

struct HistoryEntry: Identifiable, Hashable {
    let id: String
    let docType: DocType
    let summary: String
    let redFlags: [RedFlag]
    let deadline: String
    let deadlineDate: Date?
    let rawText: String
    let draft: String?
    let outcome: String?
    let createdAt: Date?
}

enum SampleDocuments {
    struct Item: Identifiable {
        let id: String
        let label: String
        let text: String
    }

    static let all: [Item] = [
        Item(
            id: "bill",
            label: "Medical bill",
            text: """
            EXPLANATION OF BENEFITS — MERCY GENERAL HOSPITAL
            Patient: Jordan Rivera | Claim #: MGH-882410 | Date of Service: 10/14/2026
            Line 1: 99284 Emergency Dept Visit Level 4 — Billed: $1,840.00 | Plan Paid: $1,200.00 | You Owe: $640.00
            Line 2: J3490 Unclassified Drugs — Billed: $1,970.00 | Denied (Duplicate Line) | You Owe: $1,970.00
            Line 3: J3490 Unclassified Drugs — Billed: $1,970.00 | Plan Paid: $0.00 | You Owe: $1,970.00
            TOTAL PATIENT RESPONSIBILITY: $4,580.00
            Payment or written appeal due by December 15, 2026 to avoid collections referral.
            """
        ),
        Item(
            id: "notice",
            label: "Immigration notice",
            text: """
            U.S. CITIZENSHIP AND IMMIGRATION SERVICES — FORM I-797E
            REQUEST FOR EVIDENCE (RFE) | Receipt #: IOE-09-24819204
            Application: I-485 Application to Register Permanent Residence
            USCIS cannot make a decision without additional evidence:
            1. Submit Form I-864 Affidavit of Support signed by sponsor with 2025 IRS Tax Return Transcript.
            2. Submit certified English translation of birth certificate.
            DEADLINE: Your response must be received by USCIS no later than January 12, 2027. Failure to respond may result in denial.
            """
        ),
        Item(
            id: "debt",
            label: "Debt collection",
            text: """
            APEX RECOVERY ASSOCIATES LLC — INITIAL COLLECTION NOTICE
            Account #: 449102883 | Original Creditor: Summit Wireless | Amount Due: $842.19
            Unless you notify this office within 30 days after receiving this notice that you dispute the validity of this debt, we will assume this debt is valid. Immediate wage garnishment will begin in 10 days if unpaid.
            Respond by December 20, 2026.
            """
        ),
        Item(
            id: "eviction",
            label: "Eviction notice",
            text: """
            THREE-DAY NOTICE TO PAY RENT OR QUIT
            Property: 412 Oakwood Ave, Apt 4B | Past Due Rent: $2,150.00 (November 2026)
            Late Fee Assessed: $450.00 | Total Demanded: $2,600.00
            You must pay in full or vacate the premises within 3 days (by December 2, 2026) or unlawful detainer proceedings will be filed.
            """
        ),
        Item(
            id: "irs",
            label: "IRS notice",
            text: """
            DEPARTMENT OF THE TREASURY — INTERNAL REVENUE SERVICE
            Notice: CP2000 | Tax Year: 2025 | Notice Date: November 10, 2026
            Proposed Amount Due: $3,412.00 (includes $480.00 substantial understatement penalty)
            Information reported by third parties (Form 1099-B) does not match your return.
            If you do not agree, send your signed Response Form and supporting documentation by December 10, 2026.
            """
        ),
        Item(
            id: "snap",
            label: "SNAP/benefits notice",
            text: """
            STATE DEPARTMENT OF HUMAN SERVICES — NOTICE OF ADVERSE ACTION
            Case #: SN-552013 | Notice Date: November 10, 2026
            Your SNAP benefits will be reduced from $340/month to $190/month effective December 1, 2026 because your household's gross income exceeds the limit for your household size.
            You have the right to request a fair hearing. If you request a hearing before December 1, 2026, your benefits will continue unchanged until a decision is made.
            """
        ),
        Item(
            id: "garnishment",
            label: "Wage garnishment",
            text: """
            SUPERIOR COURT GARNISHMENT DIVISION — WRIT OF GARNISHMENT (EARNINGS)
            Case #: GC-2026-00417 | Date: November 12, 2026
            Your employer has been ordered to withhold 25% of your disposable earnings each pay period to satisfy a judgment of $4,820.00.
            You may claim an exemption if any portion of this income is from Social Security, SSI, or other exempt benefits. Objections must be filed by November 22, 2026.
            """
        ),
        Item(
            id: "parole",
            label: "Parole/probation",
            text: """
            STATE DEPARTMENT OF CORRECTIONS — DIVISION OF PAROLE — NOTICE OF ALLEGED VIOLATION
            Case #: P-77213 | Date: November 8, 2026
            You are alleged to have violated Condition 4 of your parole (failure to report to your supervising officer on October 29, 2026).
            A preliminary hearing will be held on November 22, 2026. You have the right to be present, present evidence, and respond to the allegation.
            """
        ),
        Item(
            id: "childsupport",
            label: "Child support",
            text: """
            STATE CHILD SUPPORT ENFORCEMENT AGENCY — NOTICE OF INCOME WITHHOLDING
            Case #: CS-990214 | Date: November 5, 2026
            Your employer will begin withholding $410.00 per pay period effective December 1, 2026. If you believe this amount is incorrect, or you are not the individual named, you may contest this within 15 days.
            Note: past-due support over $2,500 may result in denial or revocation of your U.S. passport.
            """
        ),
        Item(
            id: "finaid",
            label: "Financial aid award",
            text: """
            MERIDIAN STATE UNIVERSITY — OFFICE OF FINANCIAL AID — AWARD NOTIFICATION
            Academic Year: 2027-2028 | Date: November 18, 2026
            Federal Pell Grant: $3,500.00 | Federal Work-Study: $2,000.00 | Direct Subsidized Loan: $3,500.00 | Direct Unsubsidized Loan: $2,000.00 | TOTAL: $11,000.00
            You must confirm which portions of this award you wish to accept by December 15, 2026. If you do not meet Satisfactory Academic Progress standards at the end of this term, your eligibility for this aid may be suspended.
            """
        ),
        Item(
            id: "joboffer",
            label: "Job offer letter",
            text: """
            BRIGHTPATH CONSULTING LLC — OFFER OF EMPLOYMENT
            Date: November 20, 2026 | Position: Associate Analyst
            We are pleased to offer you the position of Associate Analyst at an annual salary of $58,000, classified as exempt under the Fair Labor Standards Act. This offer is contingent on a background check and is at-will, meaning either party may end the employment relationship at any time, with or without cause.
            Please sign and return this letter by November 27, 2026. Your start date will be December 8, 2026.
            """
        )
    ]
}
