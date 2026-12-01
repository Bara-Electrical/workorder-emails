// Tenant phone numbers: the AI copies them from the work order exactly as written and this
// module does the rest, so a number is never retyped by the model.
//
// Job 111445 (24 Nov 2026): the work order had +61451653665 and the AI, converting +61 to 0
// itself, wrote 04151653665 — an extra 1 that went onto the AroFlo site phone. The old clean-up
// only handled 9 and 10 digit numbers, so the 11-digit result went through untouched.
//
// normaliseTenantPhone turns +61 / 61 / 9-digit-mobile forms into a standard 0 number and spaces
// mobiles as "04xx xxx xxx". checkTenantPhones then confirms every number it writes is one that
// actually appears in the work order, and reports any that don't (or aren't a valid number)
// so the job gets a "Check tenant phone" tag instead of a silently wrong number.

// Canonical digits: an Australian number as its 10-digit 0 form, anything else as "+" and its
// digits. Returns null for text with no digits.
export function canonicalPhone(raw) {
  const text = String(raw ?? "").trim();
  let digits = text.replace(/\D/g, "");
  if (!digits) return null;
  const international = /^\s*(\+|00)/.test(text);
  if (international && digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("61") && (international || digits.length === 11 || digits.length === 12)) {
    let local = digits.slice(2);
    if (local.startsWith("0")) local = local.slice(1); // "+61 (0)4..." written with the trunk 0
    return "0" + local;
  }
  if (international) return "+" + digits;
  if (digits.length === 9 && /^[2-478]/.test(digits)) return "0" + digits;
  // Bara only works in WA: an 8-digit landline written without its area code is an 08 number.
  if (digits.length === 8 && /^[2-9]/.test(digits)) return "08" + digits;
  return digits;
}

export function isValidPhone(canonical) {
  if (!canonical) return false;
  if (canonical.startsWith("+")) return canonical.length >= 9 && canonical.length <= 16;
  return /^0[2-478]\d{8}$/.test(canonical);
}

// How the number is written onto the job: mobiles "0451 653 665", landlines "08 9475 9622",
// overseas numbers "+919592573136". Anything that isn't a valid number is left as written.
export function normaliseTenantPhone(raw) {
  const c = canonicalPhone(raw);
  if (!isValidPhone(c)) return String(raw ?? "").trim();
  if (c.startsWith("+")) return c;
  if (c.startsWith("04")) return `${c.slice(0, 4)} ${c.slice(4, 7)} ${c.slice(7)}`;
  return `${c.slice(0, 2)} ${c.slice(2, 6)} ${c.slice(6)}`;
}

// The digits of every phone-like run in the source text. A run can run into a neighbouring
// date or number ("0433 948 803 24/11/2026"), so numbers are looked for inside each run.
function sourceDigitRuns(texts) {
  const runs = [];
  for (const text of texts) {
    if (!text) continue;
    for (const m of String(text).matchAll(/\+?\(?\d[\d \-().]{6,}\d/g)) runs.push(m[0].replace(/\D/g, ""));
  }
  return runs;
}

// The ways a canonical number can be written in a work order: as is, with +61 instead of the
// 0, without the 0, or (an 08 landline) without its area code.
function writtenForms(canonical) {
  if (canonical.startsWith("+")) return [canonical.slice(1)];
  const forms = [canonical, "61" + canonical.slice(1), canonical.slice(1)];
  if (canonical.startsWith("08")) forms.push(canonical.slice(2));
  return forms;
}

export function inWorkOrder(canonical, ...texts) {
  const runs = sourceDigitRuns(texts);
  return writtenForms(canonical).some(f => runs.some(r => r.includes(f)));
}

// Normalises the comma-separated tenant-contact list and checks each number against the work
// order text. Returns the list to write and any problems, one line per number.
export function checkTenantPhones(contact, ...sourceTexts) {
  if (!contact || !String(contact).trim()) return { contact: contact || null, issues: [] };
  const issues = [];
  const numbers = String(contact).split(",").map(n => n.trim()).filter(Boolean).map(raw => {
    const c = canonicalPhone(raw);
    const written = normaliseTenantPhone(raw);
    if (!isValidPhone(c)) issues.push(`"${raw}" is not a valid phone number`);
    else if (!inWorkOrder(c, ...sourceTexts)) issues.push(`"${written}" is not in the work order`);
    return written;
  });
  return { contact: numbers.join(", ") || null, issues };
}
