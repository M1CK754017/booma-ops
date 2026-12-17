/*
 * Print / Save PDF (update 72). One helper for every PDF button in the app, the report bar and the job sheet page.
 *
 * Phones (touch screen that can share files): the PDF is made, then the phone's share sheet opens – Print, Save to Files,
 * AirDrop, Mail. This works inside the home-screen app, where download links and print buttons do nothing on an iPhone.
 * If the phone says the tap was too long ago to share (making a PDF can take a few seconds), the button changes to
 * "PDF ready – tap to print or save" and the next tap opens the share sheet straight away.
 * Computers: the PDF opens in a new tab, ready to print or save. If the browser blocks the new tab, it downloads.
 *
 * Use: <button data-print-pdf="/url/of.pdf" data-name="File name.pdf">Print / Save PDF</button>
 * (data-share-pdf is still understood, for pages written before update 72.)
 * Errors are shown on the button and sent as a "printpdf:error" event (the app shows them as a toast).
 */
(function () {
  if (window.printPdf) return;
  var READY = "PDF ready – tap to print or save";

  function canShareFiles() {
    try {
      return Boolean(navigator.canShare && navigator.share &&
        navigator.canShare({ files: [new File(["%PDF-"], "test.pdf", { type: "application/pdf" })] }));
    } catch (e) { return false; }
  }
  function usePhoneWay() {
    var touch = window.matchMedia ? window.matchMedia("(pointer: coarse)").matches : ("ontouchstart" in window);
    return touch && canShareFiles();
  }
  function fail(b, label, err) {
    var msg = (err && err.message) || "The PDF couldn't be made just now. Try again in a minute.";
    if (b) { b.disabled = false; b.textContent = label; b.removeAttribute("aria-busy"); }
    try { document.dispatchEvent(new CustomEvent("printpdf:error", { detail: { message: msg } })); } catch (e) {}
    if (b && !document.documentElement.hasAttribute("data-printpdf-toasts")) b.textContent = "Couldn't make the PDF – tap to try again";
  }
  async function fetchPdf(url) {
    var r = await fetch(url, { credentials: "same-origin" });
    if (!r.ok) {
      var m = "The PDF couldn't be made just now. Try again in a minute.";
      try { m = (await r.json()).error || m; } catch (e) {}
      throw new Error(m);
    }
    return r.blob();
  }
  function download(blob, name) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  async function share(b, file, label) {
    try {
      await navigator.share({ files: [file], title: file.name });
    } catch (e) {
      if (e && e.name === "AbortError") return; // they closed the share sheet
      if (e && e.name === "NotAllowedError" && b) { // the tap is "too old" after waiting for the PDF: ask for one more tap
        b._printPdfFile = file; b._printPdfLabel = label; b.textContent = READY; b.disabled = false; b.removeAttribute("aria-busy");
        return "again";
      }
      throw e;
    }
  }

  async function printPdf(b, url, name) {
    name = name || "Document.pdf";
    if (b && b._printPdfFile) { // second tap after "PDF ready"
      var f = b._printPdfFile, lab = b._printPdfLabel; b._printPdfFile = null; b.textContent = lab;
      try { await share(b, f, lab); } catch (e) { fail(b, lab, e); }
      return;
    }
    if (b && b.disabled) return;
    var label = b ? b.textContent : "";
    if (b) { b.disabled = true; b.textContent = "Preparing PDF…"; b.setAttribute("aria-busy", "true"); }
    var phone = usePhoneWay(), tab = null;
    if (!phone) { // open the tab now, while the click still counts, so it isn't blocked as a pop-up
      try { tab = window.open("", "_blank"); if (tab) tab.document.write("<title>Preparing PDF…</title><p style=\"font:16px sans-serif;margin:2em\">Preparing PDF…</p>"); } catch (e) { tab = null; }
    }
    try {
      var blob = await fetchPdf(url);
      blob = blob.type === "application/pdf" ? blob : new Blob([blob], { type: "application/pdf" });
      if (phone) {
        var again = await share(b, new File([blob], name, { type: "application/pdf" }), label);
        if (again) return;
      } else if (tab && !tab.closed) {
        var href = URL.createObjectURL(blob);
        tab.location.href = href;
        setTimeout(function () { URL.revokeObjectURL(href); }, 120000);
      } else {
        download(blob, name);
      }
      if (b) { b.disabled = false; b.textContent = label; b.removeAttribute("aria-busy"); }
    } catch (e) {
      try { if (tab) tab.close(); } catch (x) {}
      fail(b, label, e);
    }
  }

  window.printPdf = printPdf;
  document.addEventListener("click", function (ev) {
    var b = ev.target.closest && ev.target.closest("[data-print-pdf],[data-share-pdf]");
    if (!b) return;
    ev.preventDefault();
    printPdf(b, b.getAttribute("data-print-pdf") || b.getAttribute("data-share-pdf"), b.getAttribute("data-name"));
  });
})();
