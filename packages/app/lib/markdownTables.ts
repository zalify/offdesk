/**
 * Wraps every `<table>` in a horizontal scroller so a wide Markdown table scrolls
 * sideways inside its own box instead of squeezing its columns (or widening the
 * page) on a phone. Styled by `.odk-md-table` / `.odk-md-table-scroll` in
 * `global.css`.
 */
export function wrapMarkdownTables(html: string): string {
  return html
    .replace(/<table\b/g, '<div class="odk-md-table"><div class="odk-md-table-scroll"><table')
    .replace(/<\/table>/g, "</table></div></div>");
}
