// 起動時に読み込まないのは、pdf.js が大きく、PDF を扱わないあいだもサーバーのメモリを使うため
/** サーバーで pdf.js を読み込む */
export async function loadPdfjs() {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.mjs')])
  // worker のファイルを pdf.js に探させないのは、サーバーのコードをバンドルしていて、node_modules の場所から読み込めないため
  Object.assign(globalThis, { pdfjsWorker: worker })
  return pdfjs
}
