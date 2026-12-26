import { html, raw } from 'hono/html';
import type { PrivacyWording } from './wording.ts';

/*
 * The page as plain HTML, readable with no script. It takes from the built app the tags that load
 * the styles, the font
 * and the icons, so that it looks like the rest. `html` escapes every value.
 */

const LINKS = /<link\b[^>]*\brel="(?:stylesheet|preload|icon|apple-touch-icon)"[^>]*>/g;

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** A mail address without its scheme, which is how a person would write it. */
function labelOf(contactUrl: string): string {
  const { protocol, pathname } = new URL(contactUrl);
  return protocol === 'mailto:' ? decoded(pathname) : contactUrl;
}

export async function renderPrivacyPage(
  appPage: string,
  wording: PrivacyWording,
  contactUrl: string,
): Promise<string> {
  const { title, heading, intro, contact, sections, back } = wording;
  const address = new URL(contactUrl).href;
  // Written by the build, not by anyone who could choose what is in them.
  const links = (appPage.match(LINKS) ?? []).join('');
  const paragraphs = (texts: readonly string[]) => texts.map((text) => html`<p>${text}</p>`);
  return String(
    await html`<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<!-- Puts a chosen light or dark look on the page, which reads the same without it. -->
<script src="/theme.js"></script>
${raw(links)}
</head>
<body>
<main data-privacy>
<p><a href="/">${back}</a></p>
<h1>${heading}</h1>
${paragraphs(intro)}
<p>${contact} <a href="${address}">${labelOf(address)}</a></p>
${sections.map(
  (section) => html`<section>
<h2>${section.heading}</h2>
${paragraphs(section.paragraphs)}
</section>
`,
)}
<p><a href="/">${back}</a></p>
</main>
</body>
</html>`,
  );
}
