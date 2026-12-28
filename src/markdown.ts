// The Markdown that agents write in questions and messages. The text is escaped first, so nothing in
// it can become markup of the panel.
export interface Block {
  html: string
  size: number
}

export const esc = (text: unknown) =>
  String(text).replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`)

function inline(text: string): string {
  const code: string[] = []
  // A private-use character stands for a code span while the other marks are read.
  const kept = text.replace(/(`+)([^\n]*?[^`])\1(?!`)/g, (_, __, body) => `\uE000${code.push(body) - 1}\uE001`)
  return esc(kept)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="#" data-link="$2">$1</a>')
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![\w*])/g, '<em>$1</em>')
    .replace(/\uE000(\d+)\uE001/g, (_, index) => `<code>${esc(code[Number(index)]!.trim())}</code>`)
    .replace(/\n/g, '<br>')
}

const ITEM = /^( {0,3})([-*+]|\d{1,3}[.)])\s+/
const RULE = /^ {0,3}([-*_])( *\1){2,} *$/
const HEADING = /^ {0,3}(#{1,6})\s+(.+?)\s*#*$/
const FENCE = /^ {0,3}(```+|~~~+)/
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim())
const isTable = (lines: string[], at: number) =>
  lines[at]!.includes('|') && /^[\s|:-]*-[\s|:-]*$/.test(lines[at + 1] ?? '') && lines[at + 1]!.includes('|')
const starts = (lines: string[], at: number) => {
  const line = lines[at]!
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || ITEM.test(line) || /^ {0,3}>/.test(line) || isTable(lines, at)
}

export function markdown(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')
  const blocks: Block[] = []
  let at = 0
  const add = (html: string, from: number) => blocks.push({ html, size: lines.slice(from, at).join('\n').length })

  while (at < lines.length) {
    const from = at
    const line = lines[at]!
    if (!line.trim()) {
      at++
      continue
    }

    const fence = FENCE.exec(line)
    if (fence) {
      while (++at < lines.length && !lines[at]!.trim().startsWith(fence[1]!));
      const body = lines.slice(from + 1, at++).join('\n')
      add(`<pre><code>${esc(body)}</code></pre>`, from)
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      at++
      add(`<h3>${inline(heading[2]!)}</h3>`, from)
      continue
    }
    if (RULE.test(line)) {
      at++
      add('<hr>', from)
      continue
    }
    if (isTable(lines, at)) {
      const row = (one: string, tag: string) => `<tr>${cells(one).map((cell) => `<${tag}>${inline(cell)}</${tag}>`).join('')}</tr>`
      at += 2
      while (at < lines.length && lines[at]!.includes('|')) at++
      const body = lines.slice(from + 2, at).map((one) => row(one, 'td')).join('')
      add(`<div class="wide"><table><thead>${row(line, 'th')}</thead><tbody>${body}</tbody></table></div>`, from)
      continue
    }
    if (/^ {0,3}>/.test(line)) {
      while (at < lines.length && /^ {0,3}>/.test(lines[at]!)) at++
      const inner = lines.slice(from, at).map((one) => one.replace(/^ {0,3}> ?/, '')).join('\n')
      add(`<blockquote>${markdown(inner).map((block) => block.html).join('')}</blockquote>`, from)
      continue
    }
    const first = ITEM.exec(line)
    if (first) {
      const ordered = /\d/.test(first[2]!)
      const items: string[][] = []
      while (at < lines.length) {
        const item = ITEM.exec(lines[at]!)
        if (item && /\d/.test(item[2]!) === ordered) items.push([lines[at++]!.slice(item[0].length)])
        else if (!lines[at]!.trim() ? /^ {2,}\S/.test(lines[at + 1] ?? '') || ITEM.test(lines[at + 1] ?? '') : /^ {2,}/.test(lines[at]!)) {
          items.at(-1)!.push(lines[at++]!)
        } else if (lines[at]!.trim() && lines[at - 1]!.trim() && !starts(lines, at)) items.at(-1)!.push(lines[at++]!)
        else break
      }
      const body = items.map((item) => {
        const indent = Math.min(...item.slice(1).filter((one) => one.trim()).map((one) => one.search(/\S/)))
        const inner = markdown([item[0], ...item.slice(1).map((one) => one.slice(Number.isFinite(indent) ? indent : 0))].join('\n'))
        // A plain item needs no paragraph around it.
        return `<li>${inner.map((block) => block.html.replace(/^<p>(.*)<\/p>$/s, '$1')).join('')}</li>`
      }).join('')
      const start = ordered ? Number.parseInt(first[2]!, 10) : 1
      add(ordered ? `<ol${start === 1 ? '' : ` start="${start}"`}>${body}</ol>` : `<ul>${body}</ul>`, from)
      continue
    }

    while (++at < lines.length && lines[at]!.trim() && !starts(lines, at));
    add(`<p>${inline(lines.slice(from, at).map((one) => one.trim()).join('\n'))}</p>`, from)
  }
  return blocks
}

/**
 * The beginning of a long text and the rest behind a button. A list right after the first paragraph
 * stays in sight: that is where a question names its options.
 */
/** What a text is about, for a line of a list. */
export const firstLine = (text: string): string =>
  text.replace(/[#*`>|]/g, '').split('\n').map((line) => line.trim()).find(Boolean) ?? ''

export function folded(text: string, key: string, more: string, limit: number): string {
  const blocks = markdown(text)
  let shown = 0
  let size = 0
  for (const [index, block] of blocks.entries()) {
    const options = index > 0 && index < 3 && /^<[ou]l/.test(block.html)
    if (index > 0 && size + block.size > limit && !options) break
    size += block.size
    shown++
  }
  const rest = blocks.slice(shown)
  const html = (some: Block[]) => some.map((block) => block.html).join('')
  // A line or two is not worth a button.
  if (rest.reduce((sum, block) => sum + block.size, 0) < 160) return `<div class="md">${html(blocks)}</div>`
  return `<div class="md">${html(blocks.slice(0, shown))}<details data-key="${esc(key)}"><summary>${esc(more)}</summary>${html(rest)}</details></div>`
}
