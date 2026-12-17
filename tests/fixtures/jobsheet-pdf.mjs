// Update 126: made-up ServicePRO "Technician job sheet" PDFs (same layout as Conquest's, invented people), and a made-up invoice.
import { need } from "../need.mjs";
const { PDFDocument, StandardFonts } = need("pdf-lib");

export async function makeJobSheets(jobs, { company = "Conquest Pest and Termite Control", tech = "Michael JOHNSON", day = "FRI", date = "18/12/26" } = {}) {
  const pdf = await PDFDocument.create();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold), reg = await pdf.embedFont(StandardFonts.Helvetica);
  for (const [i, j] of jobs.entries()) {
    const p = pdf.addPage([612, 792]);
    const t = (x, y, s, size = 7.15, f = reg) => { if (s) p.drawText(String(s), { x, y, size, font: f }); };
    const L = (x, y, s) => t(x, y, s, 7.8, bold);
    t(18, 766, "Date:  12/16/2026   1:30:14PM", 6.95, bold); t(522, 766, "Page:" + (i + 1));
    t(206, 761, company, 12.25, bold); t(18, 754, "User:  Brad.d", 6.95, bold);
    t(250, 747, "TECHNICIAN JOB SHEET", 8.95);
    t(205, 733, `${j.tech || tech}  FOR  ${j.day || day}  ${j.date || date}`, 10.5, bold);
    L(204, 717, "Start :"); L(306, 717, "Finish:");
    L(378, 683, "T'MT FEE    +"); L(445, 683, "G.S.T    :"); L(495, 683, "TOTAL T'MT FEE");
    t(384, 672, `    ${j.fee[0]}    +`); t(437, 672, `     ${j.fee[1]}     :`); t(522, 672, `$     ${j.fee[2]}`);
    L(30, 655, "T'MT TIME :"); t(114, 655, j.time); L(206, 655, "DURATION :"); t(258, 655, j.duration); L(394, 655, "CHEQUE :");
    L(30, 643, "JOB NUMBER:"); t(114, 643, j.number + " / ", 6.95, bold); t(139, 643, "1"); L(203, 643, "CONTRACT :"); t(258, 643, "No"); L(392, 643, "MAP REF :");
    L(387, 631, "T'MT TYPE :"); t(438, 631, j.type);
    L(30, 619, "SITE ADDRESS: "); t(114, 619, j.name); L(405, 611, "AREA :"); t(114, 607, j.address);
    L(367, 593, "CREDIT CARD # :"); L(375, 581, "EXPIRY DATE :");
    L(30, 577, "CONTACT:"); t(114, 577, j.name.split(" ")[0]); L(390, 569, "AUTH NO. :");
    L(30, 565, "HOME PHONE:"); t(114, 565, j.phone); L(405, 557, "Route :");
    L(30, 551, "WORK PHONE:"); L(30, 539, "MOBILE PHONE:"); L(341, 539, "PROPERTY "); L(30, 528, "FAX:"); L(328, 528, "DESCRIPTION:");
    L(30, 516, "SERVICE:"); L(306, 516, "INSTRUCTIONS:");
    j.service.forEach((s, k) => t(114, 516 - 11 * k, s)); (j.instructions || []).forEach((s, k) => t(384, 516 - 11 * k, s));
    L(30, 473, "A/C ADDRESS:"); t(114, 473, j.name); t(306, 473, j.name.split(" ")[0]); t(114, 461, j.address);
    L(30, 449, "HOME PHONE:"); t(114, 449, j.phone); L(30, 437, "WORK PHONE:"); t(114, 437, j.work || ""); L(30, 423, "MOBILE:"); L(30, 411, "FAX:");
    L(30, 401, "EMAIL ADDRESS:"); t(114, 401, j.email || "");
    L(24, 129, "RECEIPTING DETAILS :"); L(24, 105, "RECIEPT CLERK SIGNOFF  :"); L(354, 105, "DATE:"); L(24, 75, "TECHNICIAN SIGNOFF         :"); L(354, 75, "DATE:");
    t(271, 44, `JOB ${i + 1}  OF  ${jobs.length}`, 8, bold);
    t(18, 22, "© TEMISOFT PTY LTD 1997 - 2026 . All Rights Reserved. ServicePRO® Licenced to (Site: Bray Park): " + company, 6);
  }
  return new Uint8Array(await pdf.save());
}

export async function makeInvoice(lines) {
  const pdf = await PDFDocument.create();
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  for (const page of lines) {
    const p = pdf.addPage([595, 842]);
    page.forEach((s, i) => p.drawText(s, { x: 40, y: 800 - i * 16, size: 10, font: f }));
  }
  return new Uint8Array(await pdf.save());
}

// Four invented jobs in the same shapes as a real sheet (people, phones and addresses are made up; 0491 57x numbers are kept for fiction).
export const SAMPLE = [
  { name: "Harriet MOCKINGTON", address: "4 Example Crescent, Albany Creek, 4035", phone: "0491570006", work: "34050000", email: "harriet@example.com", time: "07:30 - 10:00", duration: "2.5 Hours",
    number: "26345", type: "Special", fee: ["431.82", "43.18", "475.00"], service: ["Termite inspection and works deal (Ant, ", "cockroach, silverfish, spider, rodent and wasp ", "service) to premises"],
    instructions: ["@ 16/12/26 in the afternoon Side gate will be ", "open. Nick will be home by 12.30"] },
  { name: "Rosa TESTER", address: "5 Sample Ct, Bray Park, 4500", phone: "0491570110", time: "10:30 - 13:00", duration: "2.5 Hours", number: "26443", type: "Special", fee: ["431.82", "43.18", "475.00"],
    service: ["Termite inspection and works deal (Ant, ", "cockroach, silverfish, spider, rodent and wasp ", "service) to premises"], instructions: ["@ 1030 to 1230"] },
  { name: "Leo RUDDOCK SMITH", address: "61 DEMO STREET, FERNY GROVE, 4055", phone: "0491570313", email: "leo@example.com", time: "13:30 - 14:30", duration: "1 Hour", number: "27332", type: "Redo",
    fee: ["0.00", "0.00", "0.00"], service: ["Redo service for Cockroaches."], instructions: ["@ 18/12/26 12 to 2"] },
  { name: "Annie PLACEHOLDER", address: "6 MOCK COURT, EATONS HILL, 4037", phone: "0491570737", work: "34800000", email: "annie@example.com", time: "15:30 - 17:00", duration: "1.5 Hours", number: "27320",
    type: "Term", fee: ["250.00", "25.00", "275.00"], service: ["Termite Inspection to premises"], instructions: ["@ 18/12/26 3 to 4"] }
];
