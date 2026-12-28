import { assert, test } from 'orca/testing'
import { folded, markdown } from './markdown'

const html = (text: string) => markdown(text).map((block) => block.html).join('')

test('reads what agents write', () => {
  assert.equal(html('Keep **both** in `a*b*c`?\nYes.'), '<p>Keep <strong>both</strong> in <code>a*b*c</code>?<br>Yes.</p>')
  assert.equal(html('1. One\n2. Two\n   - nested\n\n3. Three'), '<ol><li>One</li><li>Two<ul><li>nested</li></ul></li><li>Three</li></ol>')
  assert.equal(html('## Why\n\n> quoted'), '<h3>Why</h3><blockquote><p>quoted</p></blockquote>')
  assert.equal(html('| A | B |\n|---|---|\n| 1 | `x` |'),
    '<div class="wide"><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td><code>x</code></td></tr></tbody></table></div>')
  assert.equal(html('```sh\nap run # **not bold**\n```'), '<pre><code>ap run # **not bold**</code></pre>')
  assert.equal(html('src/a_b_c.ts and 2 * 3 * 4'), '<p>src/a_b_c.ts and 2 * 3 * 4</p>')
})

test('never turns a text into markup of the panel', () => {
  for (const text of ['<img src=x onerror=alert(1)>', '`<b>`', '[x](javascript:alert(1))', '[a](https://x.y/"onclick="z)', '```\n</code><script>\n```', '| <i> |\n|---|\n| <i> |']) {
    assert.ok(!/<(img|b|i|script)\b|javascript:[^<]*"|"onclick/.test(html(text)), html(text))
  }
})

test('folds a long text and keeps the options in sight', () => {
  const options = '- CSV only, no new dependency\n- CSV and Excel'
  const long = `Import CSV only?\n\n${options}\n\n${'Background. '.repeat(40)}`
  const [before, after] = folded(long, 'q', 'More', 40).split('<details')
  assert.match(before!, /CSV and Excel/)
  assert.match(after!, /Background/)
  assert.ok(!folded('A short question?', 'q', 'More', 40).includes('details'))
})
