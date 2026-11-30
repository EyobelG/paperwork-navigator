// Keeps sample deadlines realistic relative to whenever the app is actually
// loaded/demoed, instead of a hardcoded date that quietly goes stale (and,
// worse, drifts into the past) the day after it's written.
function daysFromNowSlash(days) {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`
}

export const SAMPLE_BILL = `MERCY GENERAL HOSPITAL - PATIENT STATEMENT
Date of service: 10/14/2026
CPT 99284 Emergency visit, level 4 ................ $1,840.00
CPT 71046 Chest X-ray, 2 views ..................... $420.00
CPT 71046 Chest X-ray, 2 views ..................... $420.00  (duplicate line)
CPT 80053 Comprehensive metabolic panel ............ $310.00
Facility fee ........................................ $950.00
Insurance adjustment ................................ -$0.00
AMOUNT DUE: $3,940.00 — Due within 15 days or sent to collections.`

export const SAMPLE_NOTICE = `U.S. CITIZENSHIP AND IMMIGRATION SERVICES
NOTICE OF ACTION — Form I-797
Re: Request for Additional Evidence (RFE)
We require additional evidence to process your Form I-485. Please submit the
requested documents (see enclosed list) within 30 days of this notice, dated
11/20/2026. Failure to respond by the deadline may result in denial of your
application.`

export const SAMPLE_DEBT_COLLECTION = `APEX RECEIVABLES GROUP LLC
PO Box 4410, Columbus, OH 43216
RE: Account #DC-88213-A — Original Creditor: Horizon Card Services
Balance claimed: $1,275.42

This is an attempt to collect a debt. This communication is from a debt
collector. Unless you notify this office within 30 days after receiving this
notice that you dispute the validity of this debt, or any portion thereof,
this office will assume this debt is valid. If you notify this office in
writing within the 30-day period that the debt, or any portion thereof, is
disputed, this office will obtain verification of the debt and mail you a
copy. Call now to avoid further action: (614) 555-0199.
Payment due within 10 days.`

export const SAMPLE_EVICTION = `NOTICE TO VACATE
Property: 118 Fairview Ave, Unit 3
Landlord: Fairview Properties LLC
Tenant: [Current Resident]

You are hereby notified that your tenancy is being terminated due to unpaid
rent in the amount of $2,150.00 for the months of September and October 2026.
You must pay the amount owed in full or vacate the premises within the notice
period required by law. If you fail to do so, legal proceedings to recover
possession of the premises will be initiated, dated 11/18/2026.`

export const SAMPLE_IRS_NOTICE = `Department of the Treasury
Internal Revenue Service
Austin, TX 73301-0025

Notice: CP2000                                   Notice date: 11/14/2026
Taxpayer ID: XXX-XX-4471                         Tax year: 2025

Jordan R. Alvarez
482 Birchwood Lane
Springdale, OH 45246

PROPOSED CHANGES TO YOUR 2025 FORM 1040

We received information from third parties (payers) that doesn't match the
income reported on your 2025 tax return. This notice isn't a bill, but a
response may be required.

Income reported by payers but not found on your return:
  1099-NEC from Bright Path Consulting LLC .......... $8,400.00
  1099-INT from Horizon Credit Union ................. $212.00

Proposed additional tax ............................. $1,960.00
Proposed penalty ....................................... $392.00
Interest (calculated to 12/15/2026) .................... $104.33
Proposed amount due .................................. $2,456.33

WHAT YOU NEED TO DO
Respond by: 12/14/2026
Complete the enclosed response form indicating whether you agree or
disagree, and return it with any supporting documentation. If you do not
respond by the date above, we may send you another notice and a bill for
the proposed amount.

This notice is not an audit. If you have questions, call the number above
or visit IRS.gov/cp2000.`

export const SAMPLE_SNAP_NOTICE = `STATE DEPARTMENT OF HUMAN SERVICES
SUPPLEMENTAL NUTRITION ASSISTANCE PROGRAM (SNAP)
NOTICE OF ADVERSE ACTION

Case #: SN-552013                                 Notice date: 11/10/2026
Household: Taylor M.

Your SNAP benefits will be reduced from $340/month to $190/month effective
12/01/2026 because your household's gross income exceeds the limit for your
household size.

You have the right to request a fair hearing. If you request a hearing
before 12/01/2026, your benefits will continue unchanged until a decision is
made. Call 1-800-555-0142 or visit your local office to request a hearing.`

export const SAMPLE_WAGE_GARNISHMENT = `SUPERIOR COURT GARNISHMENT DIVISION
WRIT OF GARNISHMENT — EARNINGS

Case #: GC-2026-00417                             Date: 11/12/2026
Judgment Creditor: Meridian Capital Recovery LLC
Judgment Debtor: [Current Employee]

Your employer has been ordered to withhold 25% of your disposable earnings
each pay period, beginning with the next pay date, to satisfy a judgment of
$4,820.00. This withholding will continue until the judgment is paid in full
or the garnishment is released by the court.

You may claim an exemption if any portion of this income is from Social
Security, SSI, or other exempt benefits. Objections must be filed within 10
days of this notice.`

export const SAMPLE_PAROLE_PROBATION = `STATE DEPARTMENT OF CORRECTIONS
DIVISION OF PAROLE — NOTICE OF ALLEGED VIOLATION

Case #: P-77213                                   Date: 11/08/2026
Supervisee: [Current Parolee]

You are alleged to have violated Condition 4 of your parole (failure to
report to your supervising officer on 10/29/2026). A preliminary hearing to
determine whether there is probable cause for this violation will be held on
11/22/2026. You have the right to be present, present evidence, and respond
to the allegation at that hearing.`

export const SAMPLE_CHILD_SUPPORT = `STATE CHILD SUPPORT ENFORCEMENT AGENCY
NOTICE OF INCOME WITHHOLDING

Case #: CS-990214                                 Date: 11/05/2026
Obligor: [Current Parent]

Your employer will begin withholding $410.00 per pay period from your wages
to satisfy your current child support obligation plus arrears, effective
12/01/2026. If you believe this amount is incorrect, or that you are not the
individual named in this order, you may contest this withholding by
contacting the issuing agency within 15 days of this notice.

Note: past-due support over $2,500 may result in denial or revocation of
your U.S. passport.`

export const SAMPLE_FINANCIAL_AID_AWARD = `MERIDIAN STATE UNIVERSITY
OFFICE OF FINANCIAL AID — AWARD NOTIFICATION
Academic Year: 2027-2028                          Date: 11/18/2026
Student: [Current Student]

Your financial aid award for the upcoming year is as follows:
  Federal Pell Grant ........................................ $3,500.00
  Federal Work-Study ......................................... $2,000.00
  Direct Subsidized Loan ..................................... $3,500.00
  Direct Unsubsidized Loan ................................... $2,000.00
TOTAL AWARD .................................................. $11,000.00

You must confirm which portions of this award you wish to accept by
12/15/2026. If you do not meet Satisfactory Academic Progress standards
at the end of this term, your eligibility for this aid may be
suspended.`

export const SAMPLE_JOB_OFFER_LETTER = `BRIGHTPATH CONSULTING LLC
OFFER OF EMPLOYMENT

Date: 11/20/2026                                  Position: Associate Analyst
Candidate: [Current Candidate]

We are pleased to offer you the position of Associate Analyst at an annual
salary of $58,000, classified as exempt under the Fair Labor Standards Act.
This offer is contingent on a background check and is at-will, meaning
either party may end the employment relationship at any time, with or
without cause.

Please sign and return this letter by ${daysFromNowSlash(2)} to confirm your
acceptance. Your start date will be ${daysFromNowSlash(8)}.`
