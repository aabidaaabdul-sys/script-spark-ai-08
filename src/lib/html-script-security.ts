/** Match HTML parsing before hashing; preserve serialized router IDs as JS escapes. */
export async function secureHtmlScripts(html: string): Promise<{ html: string; hashes: string[] }> {
  const hashes: string[] = [];
  const scripts = /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi;
  let result = "";
  let end = 0;
  for (const match of html.matchAll(scripts)) {
    const content = match[2].replace(/\r\n?/g, "\n").replace(/\u0000/g, "\\u0000");
    result += html.slice(end, match.index) + match[1] + content + match[3];
    end = match.index + match[0].length;
    if (content) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
      hashes.push(`'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`);
    }
  }
  return { html: result + html.slice(end), hashes };
}