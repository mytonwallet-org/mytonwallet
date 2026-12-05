// A page for the in-app browser cases: "Open the link" opens `href` in a new window or, with `open=navigation`,
// navigates the page to it. In the web app's in-app browser, an iframe, a page reaches the app through the bridge,
// as its connector does (`src/util/embeddedDappBridge/connector/connector.ts`)
export function renderLinkPage(href, open) {
  const link = open === 'navigation'
    ? `<button id="link" type="button" onclick="location.href = this.dataset.href" data-href="${escapeAttribute(href)}">`
      + 'Open the link</button>'
    : `<a id="link" href="${escapeAttribute(href)}" target="_blank">Open the link</a>
<script>
if (window.parent !== window) {
  document.getElementById('link').addEventListener('click', (e) => {
    e.preventDefault();
    window.parent.postMessage({
      channel: 'embedded-dapp-bridge',
      messageId: String(Date.now()),
      type: 'callMethod',
      name: 'window:open',
      args: [{ url: e.currentTarget.href }],
    }, '*');
  });
}
</script>`;

  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Link page</title>
<style>body{font:24px system-ui;margin:24px}#link{display:block;width:100%;padding:48px 16px;font:32px system-ui}</style>
${link}`;
}

function escapeAttribute(text) {
  return String(text).replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
}
