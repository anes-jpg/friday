import { extractMockupArchive, inspectMockupPsd, MAX_TEMPLATE_COUNT, MAX_TEMPLATE_TOTAL, type LocalMockupFile } from "../lib/mockup-template-files"

self.onmessage = async (event: MessageEvent<{ files: File[] }>) => {
  try {
    const results: LocalMockupFile[] = []
    let total = 0
    for (const file of event.data.files) {
      if (/\.zip$/i.test(file.name) && file.size > 256 * 1024 * 1024) throw new Error("Keep each template ZIP under 256 MiB.")
      const originals = /\.zip$/i.test(file.name) ? extractMockupArchive(new Uint8Array(await file.arrayBuffer())) : [{ name: file.name, blob: file, license: undefined }]
      for (const original of originals) {
        total += original.blob.size
        if (results.length >= MAX_TEMPLATE_COUNT || total > MAX_TEMPLATE_TOTAL) throw new Error("Import at most 24 templates and 512 MiB at a time.")
        self.postMessage({ type: "progress", name: original.name.split(/[\\/]/).at(-1) })
        const checked = await inspectMockupPsd(original.blob, original.name)
        results.push({ ...checked, license: original.license })
      }
    }
    self.postMessage({ type: "complete", files: results })
  } catch (failure) {
    self.postMessage({ type: "error", message: failure instanceof Error ? failure.message : String(failure) })
  }
}
