import { open, type ZipFile } from 'yauzl'
import { noLink } from './files'

// Read only visible runs from the main Word document. No macros, linked files or attachments.
export async function wordText(path: string) {
  if (noLink(path).size > 32 * 1024 * 1024) throw Error('Word 文档超过 32 MB。')
  const archive = await new Promise<ZipFile>((resolve, reject) =>
    open(path, { lazyEntries: true, strictFileNames: true }, (error, z) =>
      error ? reject(error) : resolve(z),
    ),
  )
  try {
    if (archive.entryCount > 5000) throw Error('Word 文档附件过多。')
    const xml = await new Promise<string>((resolve, reject) => {
      archive.on('error', reject)
      archive.on('end', () => reject(Error('没有找到 Word 文档正文。')))
      archive.on('entry', (entry) => {
        if (entry.fileName !== 'word/document.xml') {
          archive.readEntry()
          return
        }
        if (entry.isEncrypted() || entry.uncompressedSize > 6 * 1024 * 1024) {
          reject(Error('不支持加密或正文过大的 Word 文档。'))
          return
        }
        archive.openReadStream(entry, (err, stream) => {
          if (err || !stream) {
            reject(err || Error('无法读取正文。'))
            return
          }
          const chunks: Buffer[] = []
          let size = 0
          stream.on('error', reject)
          stream.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > 6 * 1024 * 1024) {
              stream.destroy(Error('Word 正文过大。'))
              return
            }
            chunks.push(chunk)
          })
          stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        })
      })
      archive.readEntry()
    })
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('请转为普通文本文档。')
    const text: string[] = []
    for (const match of xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<\/w:p>|<w:(?:tab|br)\b[^>]*\/>/g)) {
      text.push(
        match[1] === undefined
          ? match[0].startsWith('<w:tab')
            ? ' '
            : '\n'
          : match[1]
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/&quot;/g, '"')
              .replace(/&apos;/g, "'")
              .replace(/&amp;/g, '&'),
      )
    }
    const result = text.join('').trim()
    if (!result) throw Error('未找到可用正文，请粘贴文字。')
    return result
  } finally {
    archive.close()
  }
}
