import AdmZip from 'adm-zip';

export interface DocxContent {
  /** The document's text: one line per paragraph (tabs and line breaks kept). */
  text: string;
  /** External links: hyperlink targets from the relationships file, then URLs written in the text. */
  links: string[];
}

const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)[^\s<>"'()\]]+/gi;

/**
 * Reads a Word document (.docx, a zip of XML files) without Word: the text of the main document,
 * headers, footers and footnotes, and every external link. Throws for a file that isn't a docx.
 */
export function readDocx(file: string | Buffer): DocxContent {
  const zip = new AdmZip(file);
  const parts = zip
    .getEntries()
    .filter((e) => /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/i.test(e.entryName))
    .sort((a, b) => Number(!/document\.xml$/i.test(a.entryName)) - Number(!/document\.xml$/i.test(b.entryName)));
  if (!parts.some((e) => /^word\/document\.xml$/i.test(e.entryName))) throw new Error('not a Word document (word/document.xml is missing)');
  const text = parts.map((e) => xmlText(e.getData().toString('utf8'))).join('\n');

  const links: string[] = [];
  for (const rels of zip.getEntries().filter((e) => /^word\/_rels\/[^/]+\.rels$/i.test(e.entryName))) {
    const xml = rels.getData().toString('utf8');
    for (const m of xml.matchAll(/<Relationship\b[^>]*>/g)) {
      const tag = m[0];
      if (!/TargetMode="External"/i.test(tag) || !/\/hyperlink"/i.test(tag)) continue;
      const target = /Target="([^"]*)"/.exec(tag)?.[1];
      if (target) links.push(decodeEntities(target));
    }
  }
  links.push(...Array.from(text.matchAll(URL_IN_TEXT), (m) => m[0].replace(/[.,;:]+$/, '')));
  return { text, links: [...new Set(links)] };
}

/** Text of a WordprocessingML part: <w:t> runs, a new line per paragraph. */
function xmlText(xml: string): string {
  return xml
    .split(/<\/w:p>/)
    .map((paragraph) =>
      Array.from(paragraph.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br)\b[^>]*\/>/g), (m) => (m[2] === 'tab' ? '\t' : m[2] === 'br' ? '\n' : decodeEntities(m[1]))).join(''),
    )
    .filter((line) => line.trim() !== '')
    .join('\n');
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

/** Writes a minimal .docx (one paragraph per line; `links` become real hyperlinks). Used by the self-tests. */
export function writeDocx(file: string, paragraphs: string[], links: { text: string; url: string }[] = []) {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const run = (t: string) => `<w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
  const body = [
    ...paragraphs.map((p) => `<w:p>${run(p)}</w:p>`),
    ...links.map((l, i) => `<w:p><w:hyperlink r:id="rIdLink${i + 1}">${run(l.text)}</w:hyperlink></w:p>`),
  ].join('');
  const zip = new AdmZip();
  zip.addFile(
    '[Content_Types].xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
  );
  zip.addFile(
    '_rels/.rels',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
  );
  zip.addFile(
    'word/_rels/document.xml.rels',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        links
          .map((l, i) => `<Relationship Id="rIdLink${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(l.url)}" TargetMode="External"/>`)
          .join('') +
        '</Relationships>',
    ),
  );
  zip.addFile(
    'word/document.xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
        `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}</w:body></w:document>`,
    ),
  );
  zip.writeZip(file);
}
