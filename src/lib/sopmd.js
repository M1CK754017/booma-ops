// Update 78: the small set of formatting SOP wording uses.
// "# " heading, "## " sub-heading, "- " bullet (indent 2+ spaces for a sub-bullet), "1. " numbered step, **bold**.
// Everything else is a paragraph. Text is escaped first, so wording can't inject HTML.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

export function sopHtml(text) {
  const out = [];
  let list = null; // { tag, items: [ {html, sub: []} ] }
  const flush = () => {
    if (!list) return;
    out.push(`<${list.tag}>` + list.items.map((i) => `<li>${i.html}${i.sub.length ? "<ul>" + i.sub.map((s) => `<li>${s}</li>`).join("") + "</ul>" : ""}</li>`).join("") + `</${list.tag}>`);
    list = null;
  };
  for (const raw of String(text || "").split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const sub = /^\s{2,}[-*]\s+(.*)$/.exec(raw);
    if (sub && list && list.items.length) { list.items[list.items.length - 1].sub.push(inline(sub[1])); continue; }
    const l = raw.trim();
    const b = /^[-*]\s+(.*)$/.exec(l), n = /^\d+[.)]\s+(.*)$/.exec(l);
    if (b || n) {
      const tag = b ? "ul" : "ol";
      if (!list || list.tag !== tag) { flush(); list = { tag, items: [] }; }
      list.items.push({ html: inline((b || n)[1]), sub: [] });
      continue;
    }
    flush();
    if (l.startsWith("## ")) out.push(`<h4>${inline(l.slice(3))}</h4>`);
    else if (l.startsWith("# ")) out.push(`<h3>${inline(l.slice(2))}</h3>`);
    else out.push(`<p>${inline(l)}</p>`);
  }
  flush();
  return out.join("\n");
}
