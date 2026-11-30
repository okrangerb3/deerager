// The page now loads /app.js as a separate file. jsdom tests inline it so the script runs at once.
export async function inlineJs(html, base) { const m = html.match(/<script src="(\/app\.js[^"]*)"[^>]*><\/script>/); if (!m) return html; const js = await (await fetch(base + m[1])).text(); return html.replace(m[0], () => '<script>' + js + '</script>'); }
