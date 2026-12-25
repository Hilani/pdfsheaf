import { PDF, PdfError } from "pdfsheaf";

const byId = (id) => document.getElementById(id);

byId("go").addEventListener("click", async () => {
  const [file] = byId("file").files;
  const query = byId("query").value.trim();
  if (!file || !query) return;
  byId("hits").replaceChildren();
  try {
    const doc = await PDF.open(file);
    const hits = doc.search(query);
    for (const hit of hits) {
      doc.page(hit.page).highlight(hit.rects);
      const item = document.createElement("li");
      item.textContent = `Page ${hit.page + 1}: ${hit.text}`; // Text from a file goes in as text, never as HTML.
      byId("hits").append(item);
    }
    byId("status").textContent = `${hits.length} found`;
    if (hits.length > 0) {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([doc.save()], { type: "application/pdf" }));
      link.download = "marked.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    }
    doc.close();
  } catch (error) {
    if (!(error instanceof PdfError)) throw error;
    byId("status").textContent = error.message;
  }
});
