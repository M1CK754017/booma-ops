// Update 120: a small year of Xero transactions for the Finance stand-in (used by server.mjs /__test/u120-seed).
export function u120Ledger() {
const xd = (iso) => "/Date(" + Date.parse(iso + "T00:00:00Z") + "+0000)/";
const T = (opt) => [{ Name: "Business", Option: opt }];
const line = (acc, net, tax, opt, extra = {}) => ({ AccountCode: acc, LineAmount: net, TaxAmount: tax, TaxType: tax ? "OUTPUT" : "EXEMPTOUTPUT", Tracking: opt ? T(opt) : [], Description: "line", ...extra });
const BPC = "Booma Pest Control", BES = "Booma Environmental Services";
return {
  org: { Name: "Booma Strategic Holdings", SalesTaxBasis: "ACCRUALS", SalesTaxPeriod: "QUARTERLY1", FinancialYearEndDay: 30, FinancialYearEndMonth: 6 },
  categories: [{ Name: "Business", Status: "ACTIVE", Options: [{ Name: BPC, Status: "ACTIVE" }, { Name: BES, Status: "ACTIVE" }, { Name: "Booma Strategic Holdings", Status: "ACTIVE" }] }],
  accounts: [["1000", "General Pest Control Revenue", "REVENUE", "REVENUE"], ["1100", "Environmental Consulting", "REVENUE", "REVENUE"], ["200", "Sales Booma Environmental", "REVENUE", "REVENUE"],
    ["400", "Advertising", "EXPENSE", "EXPENSE"], ["449", "Motor Vehicle Expenses", "EXPENSE", "EXPENSE"], ["710", "Equipment", "FIXED", "ASSET"], ["820", "GST", "CURRLIAB", "LIABILITY"]]
    .map(([Code, Name, Type, Class]) => ({ Code, Name, Type, Class, Status: "ACTIVE" })),
  sales: [
    { InvoiceID: "s1", Type: "ACCREC", InvoiceNumber: "BPC-INV2700", Status: "PAID", Date: xd("2026-11-10"), Contact: { Name: "Jasmin" }, LineAmountTypes: "Exclusive", Total: 1100, AmountDue: 0, LineItems: [line("1000", 1000, 100, BPC)], Payments: [{ Date: xd("2026-11-20"), Amount: 1100 }] },
    { InvoiceID: "s2", Type: "ACCREC", InvoiceNumber: "BES-INV0090", Status: "AUTHORISED", Date: xd("2026-11-12"), Contact: { Name: "Council" }, LineAmountTypes: "Exclusive", Total: 2200, AmountDue: 2200, LineItems: [line("1100", 2000, 200, BES)] },
    { InvoiceID: "s3", Type: "ACCREC", InvoiceNumber: "BPC-INV2650", Status: "AUTHORISED", Date: xd("2026-10-05"), Contact: { Name: "Kim" }, LineAmountTypes: "Exclusive", Total: 330, AmountDue: 330, LineItems: [line("200", 300, 30, null)] },
    { InvoiceID: "s4", Type: "ACCREC", InvoiceNumber: "INV-9", Status: "AUTHORISED", Date: xd("2026-08-01"), Contact: { Name: "Mystery" }, LineAmountTypes: "Exclusive", Total: 550, AmountDue: 550, LineItems: [line("200", 500, 50, null)] },
    { InvoiceID: "s5", Type: "ACCREC", InvoiceNumber: "BPC-INV2701", Status: "PAID", Date: xd("2026-11-15"), Contact: { Name: "Free one" }, LineAmountTypes: "Exclusive", Total: 80, AmountDue: 0, LineItems: [line("1000", 80, 0, BPC)], Payments: [{ Date: xd("2026-11-16"), Amount: 80 }] }
  ],
  bills: [
    { InvoiceID: "b1", Type: "ACCPAY", InvoiceNumber: "G-1", Status: "AUTHORISED", Date: xd("2026-11-03"), DueDate: xd("2026-11-30"), Contact: { Name: "Google" }, LineAmountTypes: "Exclusive", Total: 220, AmountDue: 220, LineItems: [line("400", 200, 20, BPC)] },
    { InvoiceID: "b2", Type: "ACCPAY", InvoiceNumber: "F-2", Status: "AUTHORISED", Date: xd("2026-12-01"), DueDate: xd("2026-12-31"), Contact: { Name: "Fuel Co" }, LineAmountTypes: "Exclusive", Total: 110, AmountDue: 110, LineItems: [line("449", 100, 10, BES)] },
    { InvoiceID: "b3", Type: "ACCPAY", InvoiceNumber: "U-3", Status: "AUTHORISED", Date: xd("2026-09-15"), DueDate: xd("2027-01-10"), Contact: { Name: "Unknown Supplies" }, LineAmountTypes: "Exclusive", Total: 55, AmountDue: 55, LineItems: [line("449", 50, 5, null)] },
    { InvoiceID: "b4", Type: "ACCPAY", InvoiceNumber: "E-4", Status: "PAID", Date: xd("2026-10-02"), DueDate: xd("2026-10-02"), Contact: { Name: "Sprayer Shop" }, LineAmountTypes: "Exclusive", Total: 1100, AmountDue: 0, LineItems: [line("710", 1000, 100, BPC)], Payments: [{ Date: xd("2026-10-02"), Amount: 1100 }] }
  ],
  credits: [{ CreditNoteID: "c1", Type: "ACCRECCREDIT", CreditNoteNumber: "CN-1", Status: "AUTHORISED", Date: xd("2026-12-02"), Contact: { Name: "Jasmin" }, LineAmountTypes: "Exclusive", Total: 110, LineItems: [line("1000", 100, 10, BPC)] }],
  bank: [
    { BankTransactionID: "t1", Type: "SPEND", Status: "AUTHORISED", Date: xd("2026-12-05"), Contact: { Name: "Shell" }, LineAmountTypes: "Inclusive", Total: 110, LineItems: [line("449", 110, 10, BPC)] },
    { BankTransactionID: "t2", Type: "SPEND", Status: "AUTHORISED", Date: xd("2026-12-06"), Contact: { Name: "ATO" }, LineAmountTypes: "NoTax", Total: 500, LineItems: [line("820", 500, 0, null)] }
  ]
};
}
