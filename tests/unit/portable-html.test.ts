import { describe, expect, test } from 'vitest';
import {
  escapeScriptText,
  escapeStyleText,
  inspectPortableHtml,
  portableCsp,
  renderPortableHtml,
} from '../../scripts/lib/portable-html.mjs';

// TECH_SPEC §1.2 / SECURITY §5: the portable file must stay one self-contained
// document; validation parses HTML instead of trusting string replacement.

function buildHtml(code: string, css = 'body{margin:0}') {
  const scriptText = escapeScriptText(code);
  const styleText = escapeStyleText(css);
  const csp = portableCsp(scriptText, styleText);
  return { html: renderPortableHtml({ scriptText, styleText, csp }), expected: { scriptText, styleText, csp } };
}

describe('portable HTML assembly', () => {
  test('a "</script>" string inside the bundle does not end the inline script', () => {
    const { html, expected } = buildHtml('var s="</script><script>alert(1)</script>";console.log(s);');
    expect(inspectPortableHtml(html, expected)).toEqual([]);
  });

  test('an unescaped "</script>" is detected by the parser check', () => {
    const scriptText = 'var s="</script><script>alert(1)</script>";';
    const styleText = 'body{margin:0}';
    const csp = portableCsp(scriptText, styleText);
    const html = renderPortableHtml({ scriptText, styleText, csp });
    expect(inspectPortableHtml(html, { scriptText, styleText, csp })).not.toEqual([]);
  });

  test('a "</style>" sequence inside CSS does not end the inline style', () => {
    const { html, expected } = buildHtml('void 0;', 'a::after{content:"</style>"}');
    expect(inspectPortableHtml(html, expected)).toEqual([]);
  });

  test('bundle containing "<!--" is rejected instead of silently emitted', () => {
    expect(() => escapeScriptText('var a="<!--";')).toThrow(/PORTABLE_SCRIPT_UNSAFE/);
  });
});

describe('portable HTML self-containment check', () => {
  test('external script src is reported', () => {
    const { html } = buildHtml('void 0;');
    const tampered = html.replace('<script>', '<script src="https://cdn.example.com/app.js">');
    expect(inspectPortableHtml(tampered).join('\n')).toMatch(/src="https:\/\/cdn\.example\.com\/app\.js"/);
  });

  test('linked stylesheet is reported', () => {
    const { html } = buildHtml('void 0;');
    const tampered = html.replace('</head>', '<link rel="stylesheet" href="app.css"></head>');
    expect(inspectPortableHtml(tampered).join('\n')).toMatch(/<link>/);
  });

  test('second script element (split chunk) is reported', () => {
    const { html } = buildHtml('void 0;');
    const tampered = html.replace('</body>', '<script>void 1;</script></body>');
    expect(inspectPortableHtml(tampered).join('\n')).toMatch(/exactly 1 <script>, found 2/);
  });

  test('CSP without connect-src none is reported', () => {
    const { html } = buildHtml('void 0;');
    const tampered = html.replace("connect-src 'none'", "connect-src 'self'");
    expect(inspectPortableHtml(tampered).join('\n')).toMatch(/CSP connect-src must be exactly 'none', got: 'self'/);
  });

  test('module script type is reported because file URLs need a classic script', () => {
    const { html } = buildHtml('void 0;');
    const tampered = html.replace('<script>', '<script type="module">');
    expect(inspectPortableHtml(tampered).join('\n')).toMatch(/classic script/);
  });
});
