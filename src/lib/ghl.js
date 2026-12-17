/* One place for every HighLevel API call: auth headers, versions and error handling. */

import { HttpError } from "./http.js";
import { applySignature } from "./signature.js";

const GHL_BASE = "https://services.leadconnectorhq.com";

export async function ghlFetch(env, path, { method = "GET", body, version = "2021-07-28" } = {}) {
  const response = await fetch(GHL_BASE + path, {
    method,
    headers: {
      Authorization: "Bearer " + env.GHL_API_TOKEN,
      Version: version,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });

  const text = await response.text();
  let data = {};
  if (text) {
    try { data = JSON.parse(text); } catch { data = { message: text }; }
  }

  if (!response.ok) {
    console.error("HighLevel error", method, path, response.status, data);
    throw new HttpError(
      response.status === 401 ? 502 : response.status,
      "HighLevel: " + (data.message || data.msg || "request failed (" + response.status + ")")
    );
  }
  return data;
}

function firstText(...values) {
  for (const v of values) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

export async function getContact(env, contactId) {
  const data = await ghlFetch(env, "/contacts/" + encodeURIComponent(contactId));
  const c = data.contact || data;
  const name = firstText(c.contactName, c.name, [c.firstName, c.lastName].filter(Boolean).join(" ")) || "Unnamed Customer";
  // HighLevel uses different field names depending on API version and how the contact was created.
  const street = firstText(c.address1, c.address, c.streetAddress);
  const suburb = firstText(c.city, c.suburb);
  const address = [street, suburb, firstText(c.state), firstText(c.postalCode, c.postcode)].filter(Boolean).join(" ");
  const phone = firstText(c.phone, c.phoneNumber, Array.isArray(c.phones) && c.phones[0] && c.phones[0].phone,
    Array.isArray(c.additionalPhones) && c.additionalPhones[0] && c.additionalPhones[0].phone);
  if (!address || !phone) {
    // Field names only (no customer details) so `wrangler tail` shows what HighLevel sent.
    console.log("HighLevel contact missing address/phone; fields present:", Object.keys(c).join(", "));
  }
  return { id: c.id || contactId, name, phone, email: firstText(c.email), address, suburb };
}

export async function addContactNote(env, contactId, body) {
  return ghlFetch(env, "/contacts/" + encodeURIComponent(contactId) + "/notes", {
    method: "POST",
    body: { body }
  });
}

/** type: "Email" | "SMS" */
export async function sendConversationMessage(env, { contactId, type, subject, html, message, attachments, signature = true }) {
  const payload = { type, contactId };
  if (type === "Email") {
    payload.subject = subject;
    payload.html = signature ? await applySignature(env, html) : html;   // update 50: sender + business signature
    if (attachments && attachments.length) payload.attachments = attachments; // public file URLs HighLevel downloads and attaches
  } else {
    payload.message = message;
  }
  return ghlFetch(env, "/conversations/messages", { method: "POST", body: payload, version: "2021-04-15" });
}
