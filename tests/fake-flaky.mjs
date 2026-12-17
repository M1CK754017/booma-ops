let calls = 0;
export default { async launch() {
  calls++; globalThis.__launches = calls;
  if (calls === 1) throw new Error("Unable to create new browser: code: 429: message: Too many browsers already running");
  return { async newPage() { return { setContent: async () => {}, pdf: async () => new TextEncoder().encode("%PDF-1.4 fake") }; }, close: async () => {} };
} };
